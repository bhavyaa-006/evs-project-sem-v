export type DeviceState = "IDLE" | "FLOWING" | "FAULT_LOCKED";

export interface Device {
  device_id: string;
  location_name: string;
  state: DeviceState;
  valve_open: boolean;
  fault_limit_sec: number;
  min_flow_threshold: number;
  calibration_factor: number;
  last_seen: string | null;
  online: boolean;
}

export interface TelemetryPacket {
  device_id: string;
  recorded_at: string;
  state: DeviceState;
  pulses_per_sec: number;
  frequency_hz: number;
  flow_rate_lpm: number;
  session_litres: number;
  lifetime_litres: number;
  continuous_flow_sec: number;
  valve_open: boolean;
  fault_limit_sec: number;
  min_flow_threshold: number;
}

export interface FaultEvent {
  id: number;
  device_id: string;
  triggered_at: string;
  resolved_at: string | null;
  duration_sec: number | null;
  water_dispensed_l: number | null;
  water_saved_l: number | null;
  resolved_by: string | null;
}

export interface UsageCycle {
  id: number;
  device_id: string;
  started_at: string;
  ended_at: string | null;
  duration_sec: number | null;
  volume_l: number | null;
  flow_rate_lpm: number | null;
  outcome: string;
  is_fault: boolean;
}

export interface AnalyticsSummary {
  device_id: string;
  live_flow_lpm: number | null;
  session_volume_l: number | null;
  lifetime_dispensed_l: number | null;
  estimated_water_saved_l: number | null;
  continuous_flow_sec: number | null;
  fault_limit_sec: number;
}

export interface DeviceCommand {
  command_id: number;
  device_id: string;
  command_type: string;
  status: "QUEUED" | "DELIVERED" | "ACKED";
  created_at: string;
  acked_at: string | null;
}

export interface CommandAck {
  device_id: string;
  command_id: number;
  command_type: string;
  status: "ACKED";
  acked_at: string;
}

export type DeviceEvent =
  | { type: "TELEMETRY"; data: TelemetryPacket }
  | {
      type: "STATE_CHANGE";
      data: {
        device_id: string;
        state: DeviceState;
        valve_open: boolean;
        fault_event?: FaultEvent;
      };
    }
  | { type: "COMMAND_ACK"; data: CommandAck }
  | {
      type: "CONFIG_UPDATED";
      data: {
        device_id: string;
        fault_limit_sec: number;
        min_flow_threshold: number;
        calibration_factor: number;
      };
    }
  | { type: "PING" }
  | { type: "PONG" };

export interface DeviceConfig {
  fault_limit_sec: number;
  min_flow_threshold: number;
  calibration_factor: number;
}

export type ConnectionStatus = "connecting" | "connected" | "reconnecting" | "offline" | "paused";
