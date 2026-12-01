import { useCallback, useEffect, useRef, useState } from "react";
import { api, deviceSocketUrl } from "./client";
import type { ConnectionStatus, Device, TelemetryLog } from "../types/telemetry";

const MAX_POINTS = 600;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function numeric(
  source: Record<string, unknown>,
  ...keys: string[]
): number | undefined {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) {
      return Number(value);
    }
  }
  return undefined;
}

export function normalizeTelemetry(raw: Record<string, unknown>, deviceId: string): TelemetryLog {
  const envelope = isRecord(raw.data) ? raw.data : isRecord(raw.payload) ? raw.payload : raw;
  const nested = isRecord(envelope.telemetry) ? envelope.telemetry : envelope;
  const timestamp =
    typeof nested.timestamp === "string"
      ? nested.timestamp
      : typeof nested.created_at === "string"
        ? nested.created_at
        : new Date().toISOString();
  const state =
    typeof nested.valve_state === "string"
      ? nested.valve_state
      : typeof nested.state === "string"
        ? nested.state
        : undefined;

  return {
    ...nested,
    device_id: deviceId,
    timestamp,
    flow_rate_lpm: numeric(nested, "flow_rate_lpm", "flow_rate", "flow_lpm"),
    pulse_frequency_hz: numeric(nested, "pulse_frequency_hz", "pulse_frequency", "frequency_hz"),
    session_volume_l: numeric(nested, "session_volume_l", "session_volume", "volume_l"),
    lifetime_dispensed_l: numeric(nested, "lifetime_dispensed_l", "total_volume_l"),
    water_saved_l: numeric(nested, "water_saved_l", "estimated_water_saved_l"),
    continuous_flow_sec: numeric(nested, "continuous_flow_sec", "continuous_flow_seconds"),
    fault_limit_sec: numeric(nested, "fault_limit_sec"),
    valve_state: state,
    valve_open: typeof nested.valve_open === "boolean" ? nested.valve_open : undefined,
    led_on: typeof nested.led_on === "boolean" ? nested.led_on : undefined,
    buzzer_on: typeof nested.buzzer_on === "boolean" ? nested.buzzer_on : undefined,
  };
}

function normalizeDevice(raw: Record<string, unknown>, deviceId: string): Device {
  const envelope = isRecord(raw.data) ? raw.data : isRecord(raw.payload) ? raw.payload : raw;
  const nested = isRecord(envelope.device) ? envelope.device : envelope;
  return {
    ...nested,
    device_id:
      typeof nested.device_id === "string"
        ? nested.device_id
        : typeof nested.id === "string"
          ? nested.id
          : deviceId,
    state:
      typeof nested.state === "string"
        ? nested.state
        : typeof nested.valve_state === "string"
          ? nested.valve_state
          : undefined,
    online: typeof nested.online === "boolean" ? nested.online : undefined,
    valve_open: typeof nested.valve_open === "boolean" ? nested.valve_open : undefined,
    led_on: typeof nested.led_on === "boolean" ? nested.led_on : undefined,
    buzzer_on: typeof nested.buzzer_on === "boolean" ? nested.buzzer_on : undefined,
    continuous_flow_sec: numeric(nested, "continuous_flow_sec", "continuous_flow_seconds"),
    fault_limit_sec: numeric(nested, "fault_limit_sec"),
  };
}

export function useDeviceSocket(deviceId: string) {
  const [device, setDevice] = useState<Device | null>(null);
  const [telemetry, setTelemetry] = useState<TelemetryLog[]>([]);
  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  const [lastError, setLastError] = useState<string | null>(null);
  const [lastSeen, setLastSeen] = useState<Date | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const retryDelayRef = useRef(1000);

  const acceptSnapshot = useCallback(
    (raw: unknown) => {
      if (!isRecord(raw)) return;
      const payload = isRecord(raw.data) ? raw.data : isRecord(raw.payload) ? raw.payload : raw;
      const devicePayload = isRecord(payload.device) ? payload.device : payload;
      if (
        isRecord(payload.device) ||
        typeof payload.device_id === "string" ||
        typeof payload.state === "string" ||
        typeof payload.valve_state === "string"
      ) {
        setDevice(normalizeDevice(devicePayload, deviceId));
      }

      const hasTelemetry =
        isRecord(payload.telemetry) ||
        "flow_rate_lpm" in payload ||
        "flow_rate" in payload ||
        "pulse_frequency_hz" in payload;
      if (hasTelemetry) {
        const point = normalizeTelemetry(payload, deviceId);
        setTelemetry((current) => [...current, point].slice(-MAX_POINTS));
      }
      setLastSeen(new Date());
      setLastError(null);
    },
    [deviceId],
  );

  useEffect(() => {
    let active = true;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let pollTimer: ReturnType<typeof setInterval> | undefined;
    let socket: WebSocket | null = null;
    setDevice(null);
    setTelemetry([]);
    setLastSeen(null);
    setLastError(null);
    setStatus("connecting");

    const poll = async () => {
      const [deviceResult, telemetryResult] = await Promise.allSettled([
        api.getDevice(deviceId),
        api.getTelemetry(deviceId),
      ]);
      if (!active) return;
      if (deviceResult.status === "fulfilled") {
        setDevice(normalizeDevice(deviceResult.value, deviceId));
      }
      if (telemetryResult.status === "fulfilled" && Array.isArray(telemetryResult.value)) {
        const points = telemetryResult.value
          .filter(isRecord)
          .map((point) => normalizeTelemetry(point, deviceId));
        setTelemetry(points.slice(-MAX_POINTS));
      }
      if (deviceResult.status === "fulfilled" || telemetryResult.status === "fulfilled") {
        setLastSeen(new Date());
        setLastError(null);
      } else {
        setLastError("REST polling is unavailable. Check the FastAPI endpoint configuration.");
      }
    };

    const connect = () => {
      if (!active) return;
      setStatus((current) => (current === "connecting" ? current : "reconnecting"));
      try {
        socket = new WebSocket(deviceSocketUrl(deviceId));
        socketRef.current = socket;
      } catch {
        setStatus("offline");
        retryTimer = setTimeout(connect, retryDelayRef.current);
        retryDelayRef.current = Math.min(retryDelayRef.current * 2, 30000);
        return;
      }

      socket.onopen = () => {
        if (!active) return;
        retryDelayRef.current = 1000;
        setStatus("connected");
        setLastError(null);
        if (pollTimer) clearInterval(pollTimer);
        void poll();
      };
      socket.onmessage = (event) => {
        try {
          acceptSnapshot(JSON.parse(String(event.data)) as unknown);
        } catch {
          setLastError("Received an unreadable message from the device stream.");
        }
      };
      socket.onerror = () => {
        if (active) setLastError("WebSocket connection error; HTTP polling will continue.");
      };
      socket.onclose = () => {
        if (!active) return;
        setStatus("reconnecting");
        void poll();
        if (!pollTimer) pollTimer = setInterval(() => void poll(), 5000);
        retryTimer = setTimeout(connect, retryDelayRef.current);
        retryDelayRef.current = Math.min(retryDelayRef.current * 2, 30000);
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
  }, [acceptSnapshot, deviceId]);

  const refresh = useCallback(async () => {
    setLastError(null);
    const [deviceResult, telemetryResult] = await Promise.allSettled([
      api.getDevice(deviceId),
      api.getTelemetry(deviceId),
    ]);
    if (deviceResult.status === "fulfilled") {
      setDevice(normalizeDevice(deviceResult.value, deviceId));
    }
    if (telemetryResult.status === "fulfilled" && Array.isArray(telemetryResult.value)) {
      setTelemetry(
        telemetryResult.value.filter(isRecord).map((point) => normalizeTelemetry(point, deviceId)).slice(-MAX_POINTS),
      );
    }
    if (deviceResult.status === "rejected" && telemetryResult.status === "rejected") {
      setLastError("Could not refresh device data from the FastAPI service.");
    } else {
      setLastSeen(new Date());
    }
  }, [deviceId]);

  return { device, telemetry, status, lastError, lastSeen, refresh };
}
