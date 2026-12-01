import { AlertCircle, RefreshCw } from "lucide-react";
import type { FaultEvent } from "../types/telemetry";

interface FaultHistoryTableProps {
  faults: FaultEvent[];
  error?: string | null;
  loading?: boolean;
  onRetry: () => void;
}

const duration = (value?: number | null) => {
  if (value == null || !Number.isFinite(value)) return "—";
  const mins = Math.floor(value / 60);
  const secs = Math.floor(value % 60);
  return mins ? `${mins}m ${secs}s` : `${secs}s`;
};

const date = (value: string) => {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString();
};

export function FaultHistoryTable({ faults, error, loading, onRetry }: FaultHistoryTableProps) {
  return (
    <section className="panel table-panel fault-history-table">
      <div className="panel-heading table-heading">
        <div><h2>Leak isolation events</h2><p>{faults.length} recent event{faults.length === 1 ? "" : "s"}</p></div>
        <a className="quiet-link" href="#fault-history">View history</a>
      </div>
      {error ? (
        <div className="table-state table-error"><AlertCircle size={16} /><span>{error}</span><button type="button" onClick={onRetry}><RefreshCw size={14} /> Retry</button></div>
      ) : loading ? (
        <div className="table-state">Loading isolation history…</div>
      ) : faults.length === 0 ? (
        <div className="table-state">No leak cutoffs have been recorded for this node.</div>
      ) : (
        <div className="table-scroll">
          <table>
            <thead><tr><th>Triggered</th><th className="numeric">Duration</th><th className="numeric">Dispensed</th><th className="numeric">Saved</th><th>Resolved by</th></tr></thead>
            <tbody>{faults.slice(0, 5).map((fault, index) => (
              <tr key={fault.id ?? `${fault.triggered_at}-${index}`}>
                <td className="primary-cell">{date(fault.triggered_at)}</td>
                <td className="numeric num">{duration(fault.duration_sec)}</td>
                <td className="numeric num">{fault.water_dispensed_l == null ? "—" : `${fault.water_dispensed_l.toFixed(2)} L`}</td>
                <td className="numeric num saving-cell">{fault.water_saved_l == null ? "—" : `${fault.water_saved_l.toFixed(2)} L`}</td>
                <td><span className={`resolved-tag ${fault.resolved_by?.toLowerCase().includes("remote") || fault.resolved_by?.toLowerCase().includes("api") ? "resolved-remote" : "resolved-local"}`}>{fault.resolved_by ?? "Unresolved"}</span></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}
