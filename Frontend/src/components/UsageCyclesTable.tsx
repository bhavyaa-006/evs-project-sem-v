import { AlertCircle, RefreshCw } from "lucide-react";
import type { UsageCycle } from "../types/telemetry";

interface UsageCyclesTableProps {
  cycles: UsageCycle[];
  error?: string | null;
  loading?: boolean;
  onRetry: () => void;
}

const duration = (value?: number | null) => {
  if (value == null || !Number.isFinite(value)) return "—";
  const minutes = Math.floor(value / 60);
  const seconds = Math.floor(value % 60);
  return minutes ? `${minutes}m ${seconds}s` : `${seconds}s`;
};

export function UsageCyclesTable({ cycles, error, loading, onRetry }: UsageCyclesTableProps) {
  return (
    <section className="panel table-panel usage-panel">
      <div className="panel-heading table-heading">
        <div><h2>Recent tap usage</h2><p>Normal draw and safety cutoffs</p></div>
        <span className="table-total">{cycles.length} cycles</span>
      </div>
      {error ? (
        <div className="table-state table-error"><AlertCircle size={16} /><span>{error}</span><button type="button" onClick={onRetry}><RefreshCw size={14} /> Retry</button></div>
      ) : loading ? (
        <div className="table-state">Loading usage cycles…</div>
      ) : cycles.length === 0 ? (
        <div className="table-state">No tap-use cycles are available yet.</div>
      ) : (
        <div className="table-scroll">
          <table>
            <thead><tr><th>Started</th><th>Outcome</th><th className="numeric">Duration</th><th className="numeric">Volume</th><th className="numeric">Avg. flow</th></tr></thead>
            <tbody>{cycles.slice(0, 5).map((cycle, index) => {
              const isFault = cycle.is_fault || cycle.outcome?.toLowerCase().includes("fault") || cycle.outcome?.toLowerCase().includes("cutoff");
              const started = new Date(cycle.started_at);
              return (
                <tr key={cycle.id ?? `${cycle.started_at}-${index}`}>
                  <td className="primary-cell">{Number.isNaN(started.getTime()) ? cycle.started_at : started.toLocaleString()}</td>
                  <td><span className={`cycle-tag ${isFault ? "cycle-fault" : "cycle-normal"}`}><span />{cycle.outcome ?? (isFault ? "Fault cutoff" : "Normal use")}</span></td>
                  <td className="numeric num">{duration(cycle.duration_sec)}</td>
                  <td className="numeric num">{cycle.volume_l == null ? "—" : `${cycle.volume_l.toFixed(2)} L`}</td>
                  <td className="numeric num">{cycle.flow_rate_lpm == null ? "—" : `${cycle.flow_rate_lpm.toFixed(2)} L/min`}</td>
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}
