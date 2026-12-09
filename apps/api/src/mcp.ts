import readline from 'node:readline';
import { AGENT_TOOL_DEFINITIONS } from './agent/tools/registry.js';

const API_BASE = (process.env.IM_API_URL ?? 'http://localhost:4000').replace(/\/+$/, '');

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

/**
 * Tools come from the same registry the in-app Ollama agent uses, so OpenClaw and
 * the rider app can never drift apart. `cityId` is required here because an
 * external agent has no rider context; `lat`/`lon` (rider GPS) and `profiles` are optional.
 */
const TOOLS = [
  {
    name: 'list_cities',
    description:
      'List all transit cities available in Inclusive Mobility with currency, stop counts, and route counts.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  ...AGENT_TOOL_DEFINITIONS.map((def) => ({
    name: def.name,
    description: def.description,
    inputSchema: {
      type: 'object',
      properties: {
        ...def.parameters.properties,
        cityId: { type: 'string', description: 'City ID from list_cities (e.g. addis-piassa-corridor)' },
      },
      required: Array.from(new Set(['cityId', ...def.parameters.required])),
    },
  })),
] as const;

async function callApi(path: string, init?: RequestInit): Promise<unknown> {
  const res = await fetch(`${API_BASE}${path}`, init);
  const text = await res.text();
  let parsed: unknown = text;
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    // keep raw text
  }
  if (!res.ok) {
    throw new Error(`API ${res.status} on ${path}: ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`);
  }
  return parsed;
}

async function executeTool(name: string, args: Record<string, unknown>): Promise<unknown> {
  if (name === 'list_cities') {
    return await callApi('/v1/cities');
  }
  if (!AGENT_TOOL_DEFINITIONS.some((d) => d.name === name)) {
    throw new Error(`Unknown tool: ${name}`);
  }
  const { cityId, lat, lon, profiles, ...toolArgs } = args;
  // Rider GPS and profile ride along as request context, exactly as the app sends them.
  const body = {
    cityId: typeof cityId === 'string' ? cityId : '',
    args: toolArgs,
    ...(typeof lat === 'number' ? { lat } : {}),
    ...(typeof lon === 'number' ? { lon } : {}),
    ...(Array.isArray(profiles) ? { profiles } : {}),
  };
  const res = await fetch(`${API_BASE}/v1/agent/tools/${encodeURIComponent(name)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  // Tool-level errors (validation, not found) are returned to the agent as data so it can self-correct.
  return text ? JSON.parse(text) : {};
}

function sendResponse(payload: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

async function handleRequest(req: JsonRpcRequest): Promise<void> {
  if (req.id === undefined || req.method.startsWith('notifications/')) {
    return;
  }

  try {
    if (req.method === 'initialize') {
      sendResponse({
        jsonrpc: '2.0',
        id: req.id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: {
            name: 'inclusive-mobility-mcp',
            version: '0.1.0',
          },
        },
      });
      return;
    }

    if (req.method === 'tools/list') {
      sendResponse({
        jsonrpc: '2.0',
        id: req.id,
        result: { tools: TOOLS },
      });
      return;
    }

    if (req.method === 'tools/call') {
      const params = req.params ?? {};
      const toolName = String(params.name ?? '');
      const toolArgs = (params.arguments ?? {}) as Record<string, unknown>;
      const data = await executeTool(toolName, toolArgs);
      sendResponse({
        jsonrpc: '2.0',
        id: req.id,
        result: {
          content: [
            {
              type: 'text',
              text: JSON.stringify(data, null, 2),
            },
          ],
        },
      });
      return;
    }

    sendResponse({
      jsonrpc: '2.0',
      id: req.id,
      error: { code: -32601, message: `Method not found: ${req.method}` },
    });
  } catch (err) {
    sendResponse({
      jsonrpc: '2.0',
      id: req.id,
      result: {
        isError: true,
        content: [
          {
            type: 'text',
            text: err instanceof Error ? err.message : String(err),
          },
        ],
      },
    });
  }
}

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const req = JSON.parse(trimmed) as JsonRpcRequest;
    void handleRequest(req);
  } catch {
    sendResponse({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32700, message: 'Parse error' },
    });
  }
});
