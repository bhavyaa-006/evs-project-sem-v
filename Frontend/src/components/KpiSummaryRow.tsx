import type { AnalyticsSummary, TelemetryLog } from "../types/telemetry";

interface KpiSummaryRowProps {
  telemetry: TelemetryLog | null;
  summary: AnalyticsSummary | null;
}

const format = (value: number | null | undefined, decimals = 2) =>
  value === null || value === undefined || !Number.isFinite(value)
    ? "—"
    : value.toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals });

export function KpiSummaryRow({ telemetry, summary }: KpiSummaryRowProps) {
  const items = [
    { label: "Live flow", value: telemetry?.flow_rate_lpm ?? summary?.live_flow_lpm, unit: "L/min", decimals: 2 },
    { label: "Session volume", value: telemetry?.session_volume_l ?? summary?.session_volume_l, unit: "L", decimals: 2 },
    { label: "Lifetime dispensed", value: telemetry?.lifetime_dispensed_l ?? summary?.lifetime_dispensed_l, unit: "L", decimals: 1 },
    { label: "Estimated water saved", value: telemetry?.water_saved_l ?? summary?.estimated_water_saved_l, unit: "L", decimals: 2 },
  ];

  return (
    <section className="kpi-strip" aria-label="Water telemetry summary">
      {items.map((item) => (
        <div className="kpi-item" key={item.label}>
          <span className="kpi-label">{item.label}</span>
          <div className="kpi-value"><strong className="num">{format(item.value, item.decimals)}</strong><span>{item.unit}</span></div>
        </div>
      ))}
    </section>
  );
}
