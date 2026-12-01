import type {
  AnalyticsSummary,
  Device,
  DeviceConfig,
  FaultEvent,
  TelemetryLog,
  UsageCycle,
} from "../types/telemetry";

const apiBaseUrl = (import.meta.env.VITE_API_URL || "http://localhost:8000").replace(/\/+$/, "");
const wsBaseUrl = (import.meta.env.VITE_WS_URL || apiBaseUrl.replace(/^http/, "ws")).replace(
  /\/+$/,
  "",
);

export const deviceSocketUrl = (deviceId: string) =>
  `${wsBaseUrl}/ws/devices/${encodeURIComponent(deviceId)}`;

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function request<T>(path: string, init?: RequestInit, allowTextResponse = false): Promise<T> {
  const response = await fetch(`${apiBaseUrl}${path}`, {
    ...init,
    headers: {
      Accept: "application/json",
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new ApiError(
      body || `${response.status} ${response.statusText}`,
      response.status,
    );
  }

  if (response.status === 204) return undefined as T;
  const body = await response.text();
  if (!body) return undefined as T;
  if (response.headers.get("content-type")?.includes("application/json")) {
    try {
      return JSON.parse(body) as T;
    } catch {
      throw new ApiError(`The API returned invalid JSON for ${path}.`, response.status);
    }
  }
  try {
    return JSON.parse(body) as T;
  } catch {
    if (allowTextResponse) return body as T;
    throw new ApiError(`The API returned a non-JSON response for ${path}.`, response.status);
  }
}

const devicePath = (deviceId: string) => `/devices/${encodeURIComponent(deviceId)}`;

function arrayResponse<T>(response: unknown, resource: string): T[] {
  if (Array.isArray(response)) return response as T[];
  if (typeof response === "object" && response !== null) {
    const record = response as Record<string, unknown>;
    if (Array.isArray(record.data)) return record.data as T[];
    if (Array.isArray(record.items)) return record.items as T[];
  }
  throw new ApiError(`The API returned an unexpected ${resource} response.`, 502);
}

export const api = {
  getDevice: (deviceId: string) => request<Device>(devicePath(deviceId)),
  getTelemetry: async (deviceId: string, limit = 60) =>
    arrayResponse<TelemetryLog>(await request<unknown>(`${devicePath(deviceId)}/telemetry?limit=${limit}`), "telemetry"),
  getFaults: async (deviceId: string, limit = 8) =>
    arrayResponse<FaultEvent>(await request<unknown>(`${devicePath(deviceId)}/faults?limit=${limit}`), "fault history"),
  getUsageCycles: async (deviceId: string, limit = 8) =>
    arrayResponse<UsageCycle>(await request<unknown>(`${devicePath(deviceId)}/cycles?limit=${limit}`), "usage cycles"),
  getAnalytics: (deviceId: string) =>
    request<AnalyticsSummary>(`${devicePath(deviceId)}/analytics`),
  updateConfig: (deviceId: string, config: DeviceConfig) =>
    request<unknown>(`${devicePath(deviceId)}/config`, {
      method: "PATCH",
      body: JSON.stringify(config),
    }, true),
  resetFault: (deviceId: string) =>
    request<unknown>(`${devicePath(deviceId)}/reset`, { method: "POST" }, true),
  forceClose: (deviceId: string) =>
    request<unknown>(`${devicePath(deviceId)}/close`, { method: "POST" }, true),
};

export function isNotFound(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 404 || error.status === 405);
}
