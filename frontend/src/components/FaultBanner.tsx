import { AlertTriangle, RotateCcw } from "lucide-react";

interface Props {
  visible: boolean;
  pending: boolean;
  disabled: boolean;
  onReset: () => void;
}

export function FaultBanner({ visible, pending, disabled, onReset }: Props) {
  if (!visible) return null;
  return (
    <div className="fault-banner" role="alert" aria-live="assertive">
      <AlertTriangle size={20} />
      <div><strong>Leak fault · isolation engaged</strong><span>Continuous flow exceeded the configured cutoff. The solenoid is locked closed.</span></div>
      <button className="fault-action" onClick={onReset} disabled={disabled || pending}>
        <RotateCcw size={15} />{pending ? "Queued for ESP32…" : "Remote Unlock"}
      </button>
    </div>
  );
}
