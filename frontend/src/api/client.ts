import type {
  AnalyticsSummary,
  Device,
  DeviceCommand,
  DeviceConfig,
  FaultEvent,
  TelemetryPacket,
  UsageCycle,
} from "../types/telemetry";

const apiBaseUrl = (import.meta.env.VITE_API_URL ?? "").replace(/\/+$/, "");
const configuredWsUrl = (import.meta.env.VITE_WS_URL ?? "").replace(/\/+$/, "");
const wsBaseUrl =
  configuredWsUrl ||
  `${window.location.protocol === "https:" ? "wss:" : "ws:"}//${window.location.host}`;

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${apiBaseUrl}${path}`, {
      ...init,
      headers: {
        Accept: "application/json",
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        ...init?.headers,
      },
    });
  } catch (error) {
    throw new ApiError(error instanceof Error ? error.message : "The API could not be reached.", 0);
  }

  const body = await response.text();
  let parsed: unknown;
  if (body) {
    try {
      parsed = JSON.parse(body);
    } catch {
      parsed = body;
    }
  }
  if (!response.ok) {
    const detail =
      typeof parsed === "object" && parsed !== null && "detail" in parsed
        ? String((parsed as { detail: unknown }).detail)
        : typeof parsed === "string" && parsed
          ? parsed
          : `${response.status} ${response.statusText}`;
    throw new ApiError(detail, response.status);
  }
  return parsed as T;
}

const devicePath = (deviceId: string) => `/api/v1/devices/${encodeURIComponent(deviceId)}`;
export const deviceSocketUrl = (deviceId: string) =>
  `${wsBaseUrl}/ws/devices/${encodeURIComponent(deviceId)}`;

export const api = {
  fetchDevices: () => request<Device[]>("/api/v1/devices"),
  fetchDevice: (deviceId: string) => request<Device>(devicePath(deviceId)),
  fetchSummary: (deviceId: string) =>
    request<AnalyticsSummary>(`/api/v1/analytics/${encodeURIComponent(deviceId)}/summary`),
  fetchTelemetryHistory: (deviceId: string, limit = 60) =>
    request<TelemetryPacket[]>(`/api/v1/analytics/${encodeURIComponent(deviceId)}/telemetry?limit=${limit}`),
  fetchFaultHistory: (deviceId: string) =>
    request<FaultEvent[]>(`/api/v1/analytics/${encodeURIComponent(deviceId)}/faults`),
  fetchUsageCycles: (deviceId: string) =>
    request<UsageCycle[]>(`/api/v1/analytics/${encodeURIComponent(deviceId)}/cycles`),
  pollDeviceCommands: (deviceId: string) =>
    request<{ device_id: string; commands: Array<{ command_id: number; command_type: string }> }>(
      `${devicePath(deviceId)}/telemetry`,
    ),
  sendRemoteReset: (deviceId: string) =>
    request<DeviceCommand>(`${devicePath(deviceId)}/reset`, { method: "POST" }),
  sendForceClose: (deviceId: string) =>
    request<DeviceCommand>(`${devicePath(deviceId)}/force-close`, { method: "POST" }),
  updateDeviceConfig: (deviceId: string, payload: DeviceConfig) =>
    request<DeviceConfig & { device_id: string }>(`${devicePath(deviceId)}/config`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  acknowledgeCommand: (deviceId: string, commandId: number, commandType: string) =>
    request(`/api/v1/devices/${encodeURIComponent(deviceId)}/commands/${commandId}/ack`, {
      method: "POST",
      body: JSON.stringify({ command_type: commandType }),
    }),
};
