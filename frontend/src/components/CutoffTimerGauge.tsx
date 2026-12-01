import { Clock3 } from "lucide-react";

interface Props {
  continuousSec: number | null;
  limitSec: number | null;
  faultLocked: boolean;
}

function formatDuration(seconds: number | null) {
  if (seconds == null || !Number.isFinite(seconds)) return "—";
  const safe = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(safe / 60);
  const remainder = safe % 60;
  return minutes ? `${minutes}m ${remainder.toString().padStart(2, "0")}s` : `${remainder}s`;
}

export function CutoffTimerGauge({ continuousSec, limitSec, faultLocked }: Props) {
  const ratio = continuousSec != null && limitSec != null && limitSec > 0
    ? Math.max(0, Math.min(1, continuousSec / limitSec))
    : 0;
  const remaining = continuousSec == null || limitSec == null ? null : Math.max(0, limitSec - continuousSec);
  const tone = faultLocked ? "fault" : ratio >= 0.8 ? "warning" : "normal";
  const circumference = 2 * Math.PI * 45;
  return (
    <section className="panel timer-panel">
      <div className="panel-heading">
        <div><h2>Continuous-flow cutoff</h2><p>Time until automatic isolation</p></div><Clock3 size={17} />
      </div>
      <div className="gauge-layout">
        <div className={`gauge gauge-${tone}`} role="img" aria-label={`${formatDuration(continuousSec)} flow time of ${formatDuration(limitSec)} cutoff limit`}>
          <svg viewBox="0 0 112 112" aria-hidden="true">
            <circle className="gauge-track" cx="56" cy="56" r="45" />
            <circle className="gauge-progress" cx="56" cy="56" r="45" strokeDasharray={circumference} strokeDashoffset={circumference * (1 - ratio)} />
          </svg>
          <div className="gauge-center"><strong className="num">{formatDuration(continuousSec)}</strong><span>continuous</span></div>
        </div>
        <div className="gauge-metrics">
          <div><span>Configured limit</span><strong className="num">{formatDuration(limitSec)}</strong></div>
          <div className="remaining"><span>{faultLocked ? "Isolation state" : "Time remaining"}</span><strong className="num">{faultLocked ? "TRIPPED" : formatDuration(remaining)}</strong></div>
          <div className="gauge-trackbar"><span style={{ width: `${ratio * 100}%` }} /></div>
          <small>{limitSec == null ? "Limit unavailable" : `${Math.round(ratio * 100)}% elapsed`}</small>
        </div>
      </div>
    </section>
  );
}
