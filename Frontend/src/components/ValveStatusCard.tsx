import { CircleStop, RotateCcw, ShieldCheck, Siren, Volume2, VolumeX, X } from "lucide-react";
import type { Device } from "../types/telemetry";

interface ValveStatusCardProps {
  device: Device | null;
  faultLocked: boolean;
  busy: boolean;
  onReset: () => void;
  onForceClose: () => void;
}

export function ValveStatusCard({
  device,
  faultLocked,
  busy,
  onReset,
  onForceClose,
}: ValveStatusCardProps) {
  const valveOpen = device?.valve_open ?? (!faultLocked && device?.state === "OPEN");
  const known = typeof device?.state === "string" || typeof device?.valve_open === "boolean";
  const led = device?.led_on;
  const buzzer = device?.buzzer_on;

  return (
    <section className={`panel valve-panel ${faultLocked ? "valve-fault" : ""}`}>
      <div className="panel-heading">
        <div>
          <h2>Solenoid valve</h2>
          <p>Remote isolation and hardware indicators</p>
        </div>
        {faultLocked
          ? <span className="state-tag tag-fault"><span /> Fault locked</span>
          : <span className={`state-tag ${valveOpen ? "tag-open" : "tag-neutral"}`}><span /> {known ? (valveOpen ? "Open" : "Closed") : "Awaiting state"}</span>}
      </div>
      <div className="valve-readout">
        <div className={`valve-symbol ${faultLocked ? "symbol-fault" : valveOpen ? "symbol-open" : "symbol-closed"}`}>
          {faultLocked ? <CircleStop size={30} /> : valveOpen ? <DropletShape /> : <X size={29} />}
        </div>
        <div>
          <div className="valve-state-text">{faultLocked ? "LOCKED CLOSED" : known ? (valveOpen ? "OPEN" : "CLOSED") : "NO DEVICE DATA"}</div>
          <div className="valve-state-sub">{faultLocked ? "Safety cutoff engaged" : known ? "Valve position reported by node" : "Waiting for a device heartbeat"}</div>
        </div>
      </div>
      <div className="indicator-row">
        <Indicator icon={<Siren size={15} />} label="Red LED" active={led} kind="danger" />
        <Indicator icon={buzzer ? <Volume2 size={15} /> : <VolumeX size={15} />} label="Buzzer" active={buzzer} kind="warning" />
        <Indicator icon={<ShieldCheck size={15} />} label="Interlock" active={known} kind="safe" />
      </div>
      <div className="valve-actions">
        <button type="button" className="button button-secondary" onClick={onReset} disabled={busy || !faultLocked}>
          <RotateCcw size={15} /> Reset fault
        </button>
        <button type="button" className="button button-danger-quiet" onClick={onForceClose} disabled={busy || !known || !valveOpen}>
          <X size={15} /> Force close
        </button>
      </div>
    </section>
  );
}

function Indicator({
  icon,
  label,
  active,
  kind,
}: {
  icon: React.ReactNode;
  label: string;
  active: boolean | undefined;
  kind: "danger" | "warning" | "safe";
}) {
  return (
    <span className={`indicator ${active ? `indicator-${kind}` : "indicator-off"}`} title={`${label}: ${active === undefined ? "unknown" : active ? "active" : "inactive"}`}>
      {icon}<span>{label}</span><b>{active === undefined ? "—" : active ? "Active" : "Off"}</b>
    </span>
  );
}

function DropletShape() {
  return <span className="valve-open-glyph" aria-hidden="true" />;
}
