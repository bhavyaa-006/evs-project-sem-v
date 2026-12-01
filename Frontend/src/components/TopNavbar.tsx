import { Activity, ChevronDown, Droplets, Radio, Wifi, WifiOff } from "lucide-react";
import type { ConnectionStatus, Device } from "../types/telemetry";

interface TopNavbarProps {
  deviceId: string;
  devices: string[];
  device: Device | null;
  connectionStatus: ConnectionStatus;
  onDeviceChange: (deviceId: string) => void;
}

const connectionLabel: Record<ConnectionStatus, string> = {
  connected: "Stream connected",
  connecting: "Connecting",
  reconnecting: "Reconnecting",
  offline: "Offline",
};

export function TopNavbar({
  deviceId,
  devices,
  device,
  connectionStatus,
  onDeviceChange,
}: TopNavbarProps) {
  const online = device?.online ?? connectionStatus === "connected";

  return (
    <header className="topbar">
      <a className="brand" href="#overview" aria-label="ZEN Control home">
        <span className="brand-mark"><Droplets size={18} strokeWidth={2.2} /></span>
        <span className="brand-name">ZEN <span>Control</span></span>
      </a>
      <div className="topbar-divider" />
      <div className="system-title">
        <strong>Drinking water network</strong>
        <span>Leakage isolation console</span>
      </div>
      <div className="topbar-actions">
        <label className="node-select">
          <span className="node-select-label">Monitoring node</span>
          <span className="select-wrap">
            <Activity size={14} aria-hidden="true" />
            <select value={deviceId} onChange={(event) => onDeviceChange(event.target.value)} aria-label="Select monitoring node">
              {devices.map((id) => <option key={id} value={id}>{id}</option>)}
            </select>
            <ChevronDown size={14} aria-hidden="true" />
          </span>
        </label>
        <div className={`connection-pill ${online ? "is-online" : "is-offline"}`}>
          {online ? <Wifi size={14} /> : <WifiOff size={14} />}
          <span>{online ? "Node online" : "Node offline"}</span>
        </div>
        <div className={`stream-status stream-${connectionStatus}`}>
          <Radio size={14} />
          <span>{connectionLabel[connectionStatus]}</span>
          <span className="heartbeat-dot" />
        </div>
      </div>
    </header>
  );
}
