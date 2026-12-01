import { Activity, ChevronDown, Droplets, Radio, Wifi, WifiOff } from "lucide-react";
import type { ConnectionStatus, Device } from "../types/telemetry";

interface Props {
  devices: Device[];
  selectedDeviceId: string;
  device: Device | null;
  status: ConnectionStatus;
  onSelect: (deviceId: string) => void;
  simulated: boolean;
}

export function TopNavbar({ devices, selectedDeviceId, device, status, onSelect, simulated }: Props) {
  const online = device?.online ?? status === "connected";
  return (
    <header className="topbar">
      <a className="brand" href="#overview" aria-label="ZEN Control home">
        <Droplets size={21} />
        <span>ZEN <b>Control</b></span>
      </a>
      <div className="topbar-title"><strong>Public water tap network</strong><span>Leakage isolation console</span></div>
      <div className="topbar-right">
        <label className="node-picker">
          <span>Monitoring node</span>
          <div className="select-shell">
            <Activity size={14} />
            <select value={selectedDeviceId} onChange={(event) => onSelect(event.target.value)} aria-label="Select monitoring node">
              {!devices.some((item) => item.device_id === selectedDeviceId) && <option value={selectedDeviceId}>{selectedDeviceId}</option>}
              {devices.map((item) => <option value={item.device_id} key={item.device_id}>{item.device_id}</option>)}
            </select>
            <ChevronDown size={14} />
          </div>
        </label>
        <span className={`connection-pill ${online ? "online" : "offline"}`}>
          {online ? <Wifi size={14} /> : <WifiOff size={14} />}
          {online ? "Node online" : "Node offline"}
        </span>
        <span className={`stream-pill stream-${simulated ? "paused" : status}`}>
          <Radio size={14} />
          {simulated ? "Backend paused" : status === "connected" ? "WS connected" : status === "connecting" ? "Connecting" : status === "paused" ? "Paused" : "WS reconnecting"}
          <i className="heartbeat-dot" />
        </span>
      </div>
    </header>
  );
}
