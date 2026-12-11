export interface OllamaToolCall {
  function: {
    name: string;
    arguments: Record<string, unknown> | string;
  };
}

export interface OllamaMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  tool_calls?: OllamaToolCall[];
}

export type AgentFallbackReason =
  | 'budget_exceeded'
  | 'pool_exhausted'
  | 'all_nodes_degraded'
  | 'upstream_error';

export interface AgentFallbackSignal {
  kind: 'agent_fallback';
  reason: AgentFallbackReason;
  elapsedMs: number;
  attemptedNodes: string[];
  detail?: string;
}

export interface OllamaNodeStatus {
  url: string;
  healthy: boolean;
  consecutiveFailures: number;
  degradedUntilMs: number;
  lastError?: string;
}

export interface OllamaPoolConfig {
  nodeUrls?: string[];
  model?: string;
  keepAlive?: string;
  temperature?: number;
  numPredict?: number;
  cooldownMs?: number;
  failureThreshold?: number;
  fetchImpl?: typeof fetch;
}

export function isAgentFallbackSignal(value: unknown): value is AgentFallbackSignal {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { kind?: unknown }).kind === 'agent_fallback'
  );
}

function parseNodeUrlsFromEnv(): string[] {
  const poolRaw = process.env.OLLAMA_POOL_URLS ?? '';
  const urls = poolRaw
    .split(',')
    .map((u) => u.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  if (urls.length > 0) return Array.from(new Set(urls));
  const primary = (process.env.OLLAMA_URL ?? 'http://localhost:11434').trim().replace(/\/+$/, '');
  return [primary || 'http://localhost:11434'];
}

function isOomOrTransientError(status: number, bodyText: string): boolean {
  if (status >= 500) return true;
  return /out of memory|oom|cuda error|insufficient memory|model.*load/i.test(bodyText);
}

/**
 * Multi-node regional Ollama pool with circuit-breaker health tracking,
 * model keep-alive, deterministic inference options, and failover.
 */
export class OllamaPool {
  readonly model: string;
  readonly keepAlive: string;
  readonly temperature: number;
  readonly numPredict: number;
  readonly cooldownMs: number;
  readonly failureThreshold: number;
  private readonly fetchImpl: typeof fetch;
  private readonly nodes: Map<string, OllamaNodeStatus> = new Map();

  constructor(config: OllamaPoolConfig = {}) {
    const urls = (config.nodeUrls && config.nodeUrls.length > 0
      ? config.nodeUrls
      : parseNodeUrlsFromEnv()
    ).map((u) => u.trim().replace(/\/+$/, ''));

    for (const url of urls) {
      if (!this.nodes.has(url)) {
        this.nodes.set(url, {
          url,
          healthy: true,
          consecutiveFailures: 0,
          degradedUntilMs: 0,
        });
      }
    }

    this.model = config.model ?? process.env.OLLAMA_MODEL ?? 'qwen2.5:3b';
    this.keepAlive = config.keepAlive ?? process.env.OLLAMA_KEEP_ALIVE ?? '10m';
    this.temperature = config.temperature ?? Number(process.env.OLLAMA_TEMPERATURE ?? 0.1);
    this.numPredict = config.numPredict ?? Number(process.env.OLLAMA_NUM_PREDICT ?? 384);
    this.cooldownMs = config.cooldownMs ?? Number(process.env.OLLAMA_COOLDOWN_MS ?? 30_000);
    this.failureThreshold = config.failureThreshold ?? 2;
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  getNodeStatuses(nowMs: number = Date.now()): OllamaNodeStatus[] {
    for (const node of this.nodes.values()) {
      if (!node.healthy && nowMs >= node.degradedUntilMs) {
        node.healthy = true;
        node.consecutiveFailures = 0;
      }
    }
    return Array.from(this.nodes.values()).map((n) => ({ ...n }));
  }

  getHealthyNodes(nowMs: number = Date.now()): OllamaNodeStatus[] {
    return this.getNodeStatuses(nowMs).filter((n) => n.healthy);
  }

  recordSuccess(url: string): void {
    const node = this.nodes.get(url);
    if (!node) return;
    node.healthy = true;
    node.consecutiveFailures = 0;
    node.degradedUntilMs = 0;
    node.lastError = undefined;
  }

  recordFailure(url: string, errorMessage: string, nowMs: number = Date.now()): void {
    const node = this.nodes.get(url);
    if (!node) return;
    node.consecutiveFailures += 1;
    node.lastError = errorMessage;
    if (node.consecutiveFailures >= this.failureThreshold) {
      node.healthy = false;
      node.degradedUntilMs = nowMs + this.cooldownMs;
    }
  }

  async chatWithFailover(params: {
    messages: OllamaMessage[];
    tools: unknown[];
    signal: AbortSignal;
    startedAtMs: number;
  }): Promise<
    | { ok: true; message: OllamaMessage; nodeUrl: string; model: string }
    | { ok: false; fallback: AgentFallbackSignal }
  > {
    const { messages, tools, signal, startedAtMs } = params;
    const healthyNodes = this.getHealthyNodes();
    if (healthyNodes.length === 0) {
      return {
        ok: false,
        fallback: {
          kind: 'agent_fallback',
          reason: 'all_nodes_degraded',
          elapsedMs: Date.now() - startedAtMs,
          attemptedNodes: [],
          detail: 'All regional Ollama nodes are currently degraded.',
        },
      };
    }

    const attemptedNodes: string[] = [];
    let lastDetail = '';

    for (const node of healthyNodes) {
      if (signal.aborted) {
        return {
          ok: false,
          fallback: {
            kind: 'agent_fallback',
            reason: 'budget_exceeded',
            elapsedMs: Date.now() - startedAtMs,
            attemptedNodes,
            detail: '16s execution budget expired before completing Ollama request.',
          },
        };
      }

      attemptedNodes.push(node.url);
      try {
        const res = await this.fetchImpl(`${node.url}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal,
          body: JSON.stringify({
            model: this.model,
            messages,
            tools,
            stream: false,
            keep_alive: this.keepAlive,
            options: {
              temperature: this.temperature,
              num_predict: this.numPredict,
            },
          }),
        });

        if (!res.ok) {
          const errBody = await res.text().catch(() => '');
          lastDetail = `HTTP ${res.status}${errBody ? `: ${errBody.slice(0, 120)}` : ''}`;
          if (isOomOrTransientError(res.status, errBody)) {
            this.recordFailure(node.url, lastDetail);
          }
          continue;
        }

        const body = (await res.json()) as { message?: OllamaMessage; error?: string };
        if (body.error && isOomOrTransientError(500, body.error)) {
          lastDetail = body.error;
          this.recordFailure(node.url, body.error);
          continue;
        }

        if (body.message) {
          this.recordSuccess(node.url);
          return {
            ok: true,
            message: body.message,
            nodeUrl: node.url,
            model: this.model,
          };
        }
        lastDetail = 'Empty message payload from Ollama node';
      } catch (err) {
        if (signal.aborted) {
          return {
            ok: false,
            fallback: {
              kind: 'agent_fallback',
              reason: 'budget_exceeded',
              elapsedMs: Date.now() - startedAtMs,
              attemptedNodes,
              detail: '16s execution budget expired during Ollama request.',
            },
          };
        }
        lastDetail = err instanceof Error ? err.message : String(err);
        this.recordFailure(node.url, lastDetail);
      }
    }

    return {
      ok: false,
      fallback: {
        kind: 'agent_fallback',
        reason: 'pool_exhausted',
        elapsedMs: Date.now() - startedAtMs,
        attemptedNodes,
        detail: lastDetail || 'All healthy Ollama nodes failed during failover.',
      },
    };
  }
}

export const defaultOllamaPool = new OllamaPool();
