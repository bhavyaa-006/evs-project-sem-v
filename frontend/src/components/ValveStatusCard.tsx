import { CircleStop, RotateCcw, ShieldCheck, Siren, Volume2, VolumeX, X } from "lucide-react";
import type { Device, DeviceState } from "../types/telemetry";

interface Props {
  device: Device | null;
  state: DeviceState | null;
  actionPending: boolean;
  disabled: boolean;
  onReset: () => void;
  onForceClose: () => void;
}

export function ValveStatusCard({ device, state, actionPending, disabled, onReset, onForceClose }: Props) {
  const fault = state === "FAULT_LOCKED";
  const open = device?.valve_open ?? false;
  const known = device !== null;
  const canReopen = fault || (known && !open);
  return (
    <section className={`panel valve-panel ${fault ? "fault-active" : ""}`}>
      <div className="panel-heading">
        <div><h2>Solenoid valve</h2><p>Remote isolation and hardware indicators</p></div>
        <span className={`state-pill ${fault ? "state-fault" : open ? "state-open" : "state-idle"}`}><i />{fault ? "Fault locked" : open ? "Open" : known ? "Closed" : "Awaiting data"}</span>
      </div>
      <div className="valve-readout">
        <div className={`valve-symbol ${fault ? "symbol-fault" : open ? "symbol-open" : "symbol-closed"}`}>
          {fault ? <CircleStop size={30} /> : open ? <span className="valve-glyph" /> : <X size={29} />}
        </div>
        <div><strong className={fault ? "fault-ink" : ""}>{fault ? "FAULT_LOCKED" : state ?? "UNKNOWN"}</strong><span>{fault ? "Safety cutoff engaged" : known ? "Position from selected node" : "Waiting for device heartbeat"}</span></div>
      </div>
      <div className="indicator-row">
        <Indicator icon={<Siren size={15} />} label="Red LED" active={fault} danger />
        <Indicator icon={fault ? <Volume2 size={15} /> : <VolumeX size={15} />} label="Buzzer" active={fault} warning />
        <Indicator icon={<ShieldCheck size={15} />} label="Interlock" active={known} />
      </div>
      <div className="valve-actions">
        <button className="button secondary" onClick={onReset} disabled={disabled || actionPending || !canReopen}>
          <RotateCcw size={14} />{actionPending && canReopen ? "Queued…" : fault ? "Remote Unlock" : "Reopen Valve"}
        </button>
        <button className="button danger-quiet" onClick={onForceClose} disabled={disabled || actionPending || !open}>
          <X size={14} />Force Close
        </button>
      </div>
    </section>
  );
}

function Indicator({ icon, label, active, danger, warning }: {
  icon: React.ReactNode;
  label: string;
  active: boolean;
  danger?: boolean;
  warning?: boolean;
}) {
  return (
    <div className={`indicator ${active ? danger ? "indicator-danger" : warning ? "indicator-warning" : "indicator-safe" : "indicator-off"}`}>
      {icon}<span>{label}</span><b>{active ? "Active" : "Off"}</b>
    </div>
  );
}
