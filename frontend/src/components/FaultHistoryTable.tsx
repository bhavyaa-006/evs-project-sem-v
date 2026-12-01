import { AlertCircle, RefreshCw } from "lucide-react";
import type { FaultEvent } from "../types/telemetry";

interface Props {
  faults: FaultEvent[];
  error?: string | null;
  onRetry: () => void;
}

const duration = (value: number | null) => value == null ? "—" : `${Math.floor(value / 60)}m ${Math.floor(value % 60)}s`;
const displayTime = (value: string) => new Date(value).toLocaleString();

export function FaultHistoryTable({ faults, error, onRetry }: Props) {
  return (
    <section className="panel table-panel fault-history-table">
      <div className="panel-heading"><div><h2>Leak isolation events</h2><p>{faults.length} recorded fault{faults.length === 1 ? "" : "s"}</p></div><span className="table-count">Recent</span></div>
      {error ? <div className="table-empty table-error"><AlertCircle size={16} />{error}<button onClick={onRetry}><RefreshCw size={13} />Retry</button></div>
        : faults.length === 0 ? <div className="table-empty">No leak cutoffs have been recorded.</div>
          : <div className="table-wrap"><table><thead><tr><th>Triggered</th><th className="numeric">Duration</th><th className="numeric">Dispensed</th><th className="numeric">Saved</th><th>Resolved by</th></tr></thead><tbody>
            {faults.slice(0, 5).map((fault) => <tr key={fault.id}>
              <td className="primary-cell">{displayTime(fault.triggered_at)}</td>
              <td className="numeric num">{duration(fault.duration_sec)}</td>
              <td className="numeric num">{fault.water_dispensed_l == null ? "—" : `${fault.water_dispensed_l.toFixed(2)} L`}</td>
              <td className="numeric num saved-cell">{fault.water_saved_l == null ? "—" : `${fault.water_saved_l.toFixed(2)} L`}</td>
              <td><span className="resolved-tag">{fault.resolved_by ?? "Unresolved"}</span></td>
            </tr>)}
          </tbody></table></div>}
    </section>
  );
}
