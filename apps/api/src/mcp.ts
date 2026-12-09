import readline from 'node:readline';

const API_BASE = (process.env.IM_API_URL ?? 'http://localhost:4000').replace(/\/+$/, '');

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

const TOOLS = [
  {
    name: 'list_cities',
    description:
      'List all transit cities available in Inclusive Mobility with currency, stop counts, and route counts.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'plan_accessible_trip',
    description:
      'Plan an accessible transit trip between an origin and destination stop/corridor in a city, filtering for accessibility profiles (voice_first, visual_haptic, step_free, simplified).',
    inputSchema: {
      type: 'object',
      properties: {
        cityId: { type: 'string', description: 'City ID (e.g. addis-central-spine, kigali)' },
        originQuery: { type: 'string', description: 'Origin stop or neighborhood name' },
        destinationQuery: { type: 'string', description: 'Destination stop or neighborhood name' },
        profiles: {
          type: 'array',
          items: { type: 'string', enum: ['voice_first', 'visual_haptic', 'step_free', 'simplified'] },
          description: 'Accessibility profiles to enforce',
        },
        preference: {
          type: 'string',
          enum: ['balanced', 'accessibility', 'safety', 'affordability', 'less_walk', 'fastest'],
          description: 'Routing optimization preference',
        },
      },
      required: ['cityId', 'originQuery', 'destinationQuery'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_live_approaching_buses',
    description:
      'Get real-time GPS bus positions for a city, sorted with buses heading toward the rider first, including distanceMeters, etaMinutes, and headingTowardRider.',
    inputSchema: {
      type: 'object',
      properties: {
        cityId: { type: 'string', description: 'City ID (e.g. addis-central-spine, kigali)' },
        lat: { type: 'number', description: 'Rider latitude' },
        lon: { type: 'number', description: 'Rider longitude' },
        routeCode: { type: 'string', description: 'Optional route code filter (e.g. SH016, 103)' },
      },
      required: ['cityId'],
      additionalProperties: false,
    },
  },
  {
    name: 'find_nearby_stops',
    description:
      'Find transit stops near given coordinates within a radius, including wheelchair boarding status and serving routes.',
    inputSchema: {
      type: 'object',
      properties: {
        cityId: { type: 'string', description: 'City ID' },
        lat: { type: 'number', description: 'Latitude' },
        lon: { type: 'number', description: 'Longitude' },
        radiusMeters: { type: 'number', description: 'Search radius in meters (default 800)' },
      },
      required: ['cityId', 'lat', 'lon'],
      additionalProperties: false,
    },
  },
  {
    name: 'report_accessibility_hazard',
    description:
      'Report an accessibility or safety barrier (broken ramp, degraded tactile paving, missing lighting, driver refusal) for OPD verification.',
    inputSchema: {
      type: 'object',
      properties: {
        cityId: { type: 'string', description: 'City ID' },
        stopId: { type: 'string', description: 'Optional stop ID' },
        category: {
          type: 'string',
          enum: [
            'broken_ramp',
            'degraded_tactile',
            'missing_lighting',
            'dangerous_crossing',
            'missing_sidewalk',
            'unsafe_transfer',
            'overcrowding',
            'driver_refusal',
          ],
        },
        description: { type: 'string', description: 'Short description of the barrier' },
      },
      required: ['cityId', 'category', 'description'],
      additionalProperties: false,
    },
  },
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
  switch (name) {
    case 'list_cities': {
      return await callApi('/v1/cities');
    }
    case 'plan_accessible_trip': {
      const cityId = String(args.cityId ?? '');
      const originQuery = String(args.originQuery ?? '');
      const destinationQuery = String(args.destinationQuery ?? '');
      const profiles = Array.isArray(args.profiles) ? args.profiles : ['voice_first'];
      const preference = typeof args.preference === 'string' ? args.preference : 'balanced';
      return await callApi(`/v1/cities/${encodeURIComponent(cityId)}/trips/plan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ originQuery, destinationQuery, profiles, preference }),
      });
    }
    case 'get_live_approaching_buses': {
      const cityId = String(args.cityId ?? '');
      const params = new URLSearchParams();
      if (typeof args.lat === 'number' && Number.isFinite(args.lat)) {
        params.set('lat', String(args.lat));
      }
      if (typeof args.lon === 'number' && Number.isFinite(args.lon)) {
        params.set('lon', String(args.lon));
      }
      const qs = params.toString();
      const data = (await callApi(
        `/v1/cities/${encodeURIComponent(cityId)}/drivers${qs ? `?${qs}` : ''}`,
      )) as { cityId: string; drivers: Array<{ routeCode?: string }> };
      const routeFilter =
        typeof args.routeCode === 'string' ? args.routeCode.trim().toLowerCase() : '';
      if (routeFilter) {
        return {
          cityId: data.cityId,
          drivers: (data.drivers ?? []).filter(
            (d) => (d.routeCode ?? '').toLowerCase() === routeFilter,
          ),
        };
      }
      return data;
    }
    case 'find_nearby_stops': {
      const cityId = String(args.cityId ?? '');
      const lat = Number(args.lat);
      const lon = Number(args.lon);
      const radiusMeters =
        typeof args.radiusMeters === 'number' ? args.radiusMeters : 800;
      return await callApi(
        `/v1/cities/${encodeURIComponent(cityId)}/stops/nearby?lat=${lat}&lon=${lon}&radiusMeters=${radiusMeters}`,
      );
    }
    case 'report_accessibility_hazard': {
      return await callApi('/v1/hazards', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cityId: String(args.cityId ?? ''),
          stopId: typeof args.stopId === 'string' ? args.stopId : undefined,
          category: String(args.category ?? 'broken_ramp'),
          description: String(args.description ?? ''),
        }),
      });
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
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
