export type ValveState =
  | "OPEN"
  | "CLOSED"
  | "FAULT_LOCKED"
  | "UNKNOWN"
  | (string & {});

export interface Device {
  device_id: string;
  name?: string;
  state?: ValveState;
  valve_open?: boolean;
  online?: boolean;
  led_on?: boolean;
  buzzer_on?: boolean;
  continuous_flow_sec?: number;
  fault_limit_sec?: number;
  min_flow_threshold?: number;
  calibration_factor?: number;
  last_seen?: string;
  [key: string]: unknown;
}

export interface TelemetryLog {
  device_id?: string;
  timestamp: string;
  flow_rate_lpm?: number | null;
  pulse_frequency_hz?: number | null;
  session_volume_l?: number | null;
  lifetime_dispensed_l?: number | null;
  water_saved_l?: number | null;
  continuous_flow_sec?: number | null;
  fault_limit_sec?: number | null;
  valve_state?: ValveState;
  valve_open?: boolean;
  led_on?: boolean;
  buzzer_on?: boolean;
  [key: string]: unknown;
}

export interface UsageCycle {
  id?: string | number;
  device_id?: string;
  started_at: string;
  ended_at?: string | null;
  duration_sec?: number | null;
  volume_l?: number | null;
  flow_rate_lpm?: number | null;
  outcome?: string;
  is_fault?: boolean;
}

export interface FaultEvent {
  id?: string | number;
  device_id?: string;
  triggered_at: string;
  resolved_at?: string | null;
  duration_sec?: number | null;
  water_dispensed_l?: number | null;
  water_saved_l?: number | null;
  resolved_by?: string | null;
  status?: string;
}

export interface AnalyticsSummary {
  live_flow_lpm?: number | null;
  session_volume_l?: number | null;
  lifetime_dispensed_l?: number | null;
  estimated_water_saved_l?: number | null;
  continuous_flow_sec?: number | null;
  fault_limit_sec?: number | null;
}

export interface DeviceConfig {
  fault_limit_sec: number;
  min_flow_threshold: number;
  calibration_factor: number;
}

export type ConnectionStatus = "connecting" | "connected" | "reconnecting" | "offline";
