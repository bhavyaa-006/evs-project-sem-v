import { useCallback, useEffect, useRef, useState } from "react";
import { api, deviceSocketUrl } from "./client";
import type {
  ConnectionStatus,
  Device,
  DeviceEvent,
  TelemetryPacket,
} from "../types/telemetry";

const HISTORY_LIMIT = 60;
const RETRY_MAX_MS = 30_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isState(value: unknown): value is Device["state"] {
  return value === "IDLE" || value === "FLOWING" || value === "FAULT_LOCKED";
}

function isTelemetry(value: unknown): value is TelemetryPacket {
  if (!isRecord(value)) return false;
  return (
    typeof value.device_id === "string" &&
    typeof value.recorded_at === "string" &&
    isState(value.state) &&
    typeof value.pulses_per_sec === "number" &&
    typeof value.frequency_hz === "number" &&
    typeof value.flow_rate_lpm === "number" &&
    typeof value.session_litres === "number" &&
    typeof value.lifetime_litres === "number" &&
    typeof value.continuous_flow_sec === "number" &&
    typeof value.valve_open === "boolean" &&
    typeof value.fault_limit_sec === "number" &&
    typeof value.min_flow_threshold === "number"
  );
}

function isDeviceEvent(value: unknown): value is DeviceEvent {
  if (!isRecord(value) || typeof value.type !== "string") return false;
  if (value.type === "PING" || value.type === "PONG") return true;
  if (!isRecord(value.data)) return false;
  if (value.type === "TELEMETRY") return isTelemetry(value.data);
  if (value.type === "STATE_CHANGE") {
    return (
      typeof value.data.device_id === "string" &&
      isState(value.data.state) &&
      typeof value.data.valve_open === "boolean"
    );
  }
  if (value.type === "COMMAND_ACK") {
    return (
      typeof value.data.device_id === "string" &&
      typeof value.data.command_id === "number" &&
      typeof value.data.command_type === "string" &&
      value.data.status === "ACKED" &&
      typeof value.data.acked_at === "string"
    );
  }
  if (value.type === "CONFIG_UPDATED") {
    return (
      typeof value.data.device_id === "string" &&
      typeof value.data.fault_limit_sec === "number" &&
      typeof value.data.min_flow_threshold === "number" &&
      typeof value.data.calibration_factor === "number"
    );
  }
  return false;
}

export function useDeviceSocket(deviceId: string, enabled = true) {
  const [device, setDevice] = useState<Device | null>(null);
  const [telemetry, setTelemetry] = useState<TelemetryPacket[]>([]);
  const [status, setStatus] = useState<ConnectionStatus>(enabled ? "connecting" : "paused");
  const [lastEvent, setLastEvent] = useState<DeviceEvent | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);
  const [lastSeen, setLastSeen] = useState<string | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const previousDeviceId = useRef(deviceId);

  const replaceHistory = useCallback((points: TelemetryPacket[]) => {
    setTelemetry(points.slice(-HISTORY_LIMIT));
    if (points.length) setLastSeen(points[points.length - 1].recorded_at);
  }, []);

  const appendTelemetry = useCallback((point: TelemetryPacket) => {
    setTelemetry((current) => [...current.filter((item) => item.recorded_at !== point.recorded_at), point].slice(-HISTORY_LIMIT));
    setLastSeen(point.recorded_at);
  }, []);

  const mergeDevice = useCallback((next: Partial<Device> & { device_id: string }) => {
    setDevice((current) => ({
      device_id: next.device_id,
      location_name: next.location_name ?? current?.location_name ?? next.device_id,
      state: next.state ?? current?.state ?? "IDLE",
      valve_open: next.valve_open ?? current?.valve_open ?? true,
      fault_limit_sec: next.fault_limit_sec ?? current?.fault_limit_sec ?? 300,
      min_flow_threshold: next.min_flow_threshold ?? current?.min_flow_threshold ?? 0,
      calibration_factor: next.calibration_factor ?? current?.calibration_factor ?? 1,
      last_seen: next.last_seen ?? current?.last_seen ?? null,
      online: next.online ?? current?.online ?? false,
    }));
    setLastSeen(next.last_seen ?? new Date().toISOString());
  }, []);

  const refresh = useCallback(async () => {
    const [deviceResult, telemetryResult] = await Promise.allSettled([
      api.fetchDevice(deviceId),
      api.fetchTelemetryHistory(deviceId, HISTORY_LIMIT),
    ]);
    if (deviceResult.status === "fulfilled") mergeDevice(deviceResult.value);
    if (telemetryResult.status === "fulfilled") replaceHistory(telemetryResult.value);
    if (deviceResult.status === "rejected" && telemetryResult.status === "rejected") {
      setLastError("Could not reach the FastAPI device and telemetry endpoints.");
    } else {
      setLastError(null);
    }
  }, [deviceId, mergeDevice, replaceHistory]);

  useEffect(() => {
    if (previousDeviceId.current !== deviceId) {
      previousDeviceId.current = deviceId;
      setDevice(null);
      setTelemetry([]);
      setLastEvent(null);
      setLastSeen(null);
      setLastError(null);
    }
    if (!enabled) {
      socketRef.current?.close();
      socketRef.current = null;
      setStatus("paused");
      return;
    }

    let active = true;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let pollTimer: ReturnType<typeof setInterval> | undefined;
    let retryMs = 1000;
    let socket: WebSocket | null = null;
    setStatus("connecting");

    const poll = async () => {
      if (!active || socket?.readyState === WebSocket.OPEN) return;
      const [deviceResult, telemetryResult] = await Promise.allSettled([
        api.fetchDevice(deviceId),
        api.fetchTelemetryHistory(deviceId, HISTORY_LIMIT),
      ]);
      if (!active) return;
      if (deviceResult.status === "fulfilled") mergeDevice(deviceResult.value);
      if (telemetryResult.status === "fulfilled") replaceHistory(telemetryResult.value);
      if (deviceResult.status === "rejected" && telemetryResult.status === "rejected") {
        setLastError("WebSocket is reconnecting and HTTP polling could not reach the API.");
      } else {
        setLastError(null);
      }
    };

    const accept = (event: DeviceEvent) => {
      if (event.type === "PING") {
        socket?.send(JSON.stringify({ type: "PONG" }));
        return;
      }
      if (event.type === "PONG") return;
      setLastEvent(event);
      if (event.type === "TELEMETRY") {
        appendTelemetry(event.data);
        mergeDevice({
          device_id: event.data.device_id,
          state: event.data.state,
          valve_open: event.data.valve_open,
          fault_limit_sec: event.data.fault_limit_sec,
          min_flow_threshold: event.data.min_flow_threshold,
          online: true,
          last_seen: event.data.recorded_at,
        });
      } else if (event.type === "STATE_CHANGE") {
        mergeDevice({
          device_id: event.data.device_id,
          state: event.data.state,
          valve_open: event.data.valve_open,
          online: true,
          last_seen: new Date().toISOString(),
        });
      } else if (event.type === "CONFIG_UPDATED") {
        mergeDevice({ ...event.data, online: true });
      }
    };

    const connect = () => {
      if (!active) return;
      setStatus(retryMs === 1000 ? "connecting" : "reconnecting");
      try {
        socket = new WebSocket(deviceSocketUrl(deviceId));
        socketRef.current = socket;
      } catch {
        setStatus("offline");
        retryTimer = setTimeout(connect, retryMs);
        retryMs = Math.min(retryMs * 2, RETRY_MAX_MS);
        return;
      }
      socket.onopen = () => {
        if (!active) return;
        retryMs = 1000;
        setStatus("connected");
        setLastError(null);
        if (pollTimer) clearInterval(pollTimer);
      };
      socket.onmessage = (message) => {
        try {
          const parsed: unknown = JSON.parse(String(message.data));
          if (!isDeviceEvent(parsed)) {
            setLastError("Received a WebSocket frame that does not match the device event contract.");
            return;
          }
          accept(parsed);
        } catch {
          setLastError("Received an unreadable WebSocket frame.");
        }
      };
      socket.onerror = () => {
        if (active) setLastError("Device WebSocket error; HTTP polling will continue.");
      };
      socket.onclose = () => {
        if (!active) return;
        setStatus("reconnecting");
        void poll();
        if (!pollTimer) pollTimer = setInterval(() => void poll(), 5000);
        retryTimer = setTimeout(connect, retryMs);
        retryMs = Math.min(retryMs * 2, RETRY_MAX_MS);
      };
    };

    void poll();
    pollTimer = setInterval(() => {
      if (socket?.readyState !== WebSocket.OPEN) void poll();
    }, 5000);
    connect();

    return () => {
      active = false;
      if (retryTimer) clearTimeout(retryTimer);
      if (pollTimer) clearInterval(pollTimer);
      socket?.close();
      socketRef.current = null;
    };
  }, [appendTelemetry, deviceId, enabled, mergeDevice, replaceHistory]);

  return {
    device,
    telemetry,
    status,
    lastEvent,
    lastError,
    lastSeen,
    mergeDevice,
    replaceHistory,
    appendTelemetry,
    refresh,
  };
}
