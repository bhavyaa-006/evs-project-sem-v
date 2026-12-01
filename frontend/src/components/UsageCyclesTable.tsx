import { AlertCircle, RefreshCw } from "lucide-react";
import type { UsageCycle } from "../types/telemetry";

interface Props {
  cycles: UsageCycle[];
  error?: string | null;
  onRetry: () => void;
}

const duration = (value: number | null) => value == null ? "—" : `${Math.floor(value / 60)}m ${Math.floor(value % 60)}s`;

export function UsageCyclesTable({ cycles, error, onRetry }: Props) {
  return (
    <section className="panel table-panel usage-history-table">
      <div className="panel-heading"><div><h2>Recent tap usage</h2><p>Normal draw and safety cutoffs</p></div><span className="table-count">{cycles.length} cycles</span></div>
      {error ? <div className="table-empty table-error"><AlertCircle size={16} />{error}<button onClick={onRetry}><RefreshCw size={13} />Retry</button></div>
        : cycles.length === 0 ? <div className="table-empty">No tap-use cycles are available.</div>
          : <div className="table-wrap"><table><thead><tr><th>Started</th><th>Outcome</th><th className="numeric">Duration</th><th className="numeric">Volume</th><th className="numeric">Avg. flow</th></tr></thead><tbody>
            {cycles.slice(0, 5).map((cycle) => <tr key={cycle.id}>
              <td className="primary-cell">{new Date(cycle.started_at).toLocaleString()}</td>
              <td><span className={`cycle-tag ${cycle.is_fault ? "cycle-fault" : "cycle-normal"}`}>{cycle.outcome}</span></td>
              <td className="numeric num">{duration(cycle.duration_sec)}</td>
              <td className="numeric num">{cycle.volume_l == null ? "—" : `${cycle.volume_l.toFixed(2)} L`}</td>
              <td className="numeric num">{cycle.flow_rate_lpm == null ? "—" : `${cycle.flow_rate_lpm.toFixed(2)} L/min`}</td>
            </tr>)}
          </tbody></table></div>}
    </section>
  );
}
