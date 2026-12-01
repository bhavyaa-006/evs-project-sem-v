import { Clock3 } from "lucide-react";

interface CutoffTimerGaugeProps {
  continuousFlowSec: number | null;
  faultLimitSec: number | null;
  faultLocked: boolean;
}

function formatDuration(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return "—";
  const safe = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(safe / 60);
  const remainder = safe % 60;
  return minutes ? `${minutes}m ${remainder.toString().padStart(2, "0")}s` : `${remainder}s`;
}

export function CutoffTimerGauge({
  continuousFlowSec,
  faultLimitSec,
  faultLocked,
}: CutoffTimerGaugeProps) {
  const progress = continuousFlowSec !== null && faultLimitSec && faultLimitSec > 0
    ? Math.min(1, Math.max(0, continuousFlowSec / faultLimitSec))
    : 0;
  const remaining = continuousFlowSec !== null && faultLimitSec !== null
    ? Math.max(0, faultLimitSec - continuousFlowSec)
    : null;
  const circumference = 2 * Math.PI * 45;
  const tone = faultLocked ? "danger" : progress >= 0.8 ? "warning" : "normal";

  return (
    <section className="panel timer-panel">
      <div className="panel-heading">
        <div><h2>Continuous-flow cutoff</h2><p>Time before automatic isolation</p></div>
        <Clock3 size={17} className="heading-icon" />
      </div>
      <div className="gauge-layout">
        <div className={`gauge gauge-${tone}`} role="img" aria-label={`Continuous flow ${formatDuration(continuousFlowSec)} of ${formatDuration(faultLimitSec)} limit`}>
          <svg viewBox="0 0 112 112" aria-hidden="true">
            <circle className="gauge-track" cx="56" cy="56" r="45" />
            <circle
              className="gauge-progress"
              cx="56" cy="56" r="45"
              strokeDasharray={circumference}
              strokeDashoffset={circumference * (1 - progress)}
            />
          </svg>
          <div className="gauge-center">
            <strong className="num">{formatDuration(continuousFlowSec)}</strong>
            <span>continuous</span>
          </div>
        </div>
        <div className="gauge-details">
          <div className="gauge-limit">
            <span>Cutoff limit</span><strong className="num">{formatDuration(faultLimitSec)}</strong>
          </div>
          <div className={`gauge-remaining ${tone === "warning" ? "remaining-warning" : ""} ${faultLocked ? "remaining-danger" : ""}`}>
            <span>{faultLocked ? "Isolation state" : "Time remaining"}</span>
            <strong className="num">{faultLocked ? "TRIPPED" : formatDuration(remaining)}</strong>
          </div>
          <div className="gauge-bar" aria-hidden="true"><span style={{ width: `${progress * 100}%` }} /></div>
          <div className="gauge-foot">
            <span>{faultLimitSec === null ? "Limit unavailable" : `${Math.round(progress * 100)}% of limit elapsed`}</span>
            <span className="num">{faultLimitSec === null ? "—" : `${faultLimitSec}s`}</span>
          </div>
        </div>
      </div>
    </section>
  );
}
