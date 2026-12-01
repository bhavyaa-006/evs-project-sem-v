import { AlertTriangle, RotateCcw } from "lucide-react";

interface FaultBannerProps {
  visible: boolean;
  busy?: boolean;
  onReset: () => void;
}

export function FaultBanner({ visible, busy = false, onReset }: FaultBannerProps) {
  if (!visible) return null;
  return (
    <section className="fault-banner" role="alert" aria-live="assertive">
      <div className="fault-banner-icon"><AlertTriangle size={20} /></div>
      <div className="fault-copy">
        <strong>Leak isolation active</strong>
        <span>Continuous flow exceeded the configured safety limit. The valve is locked closed.</span>
      </div>
      <button className="fault-reset" type="button" onClick={onReset} disabled={busy}>
        <RotateCcw size={15} /> {busy ? "Sending reset…" : "Remote reset"}
      </button>
    </section>
  );
}
