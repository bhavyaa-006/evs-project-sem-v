import type { AnalyticsSummary, TelemetryPacket } from "../types/telemetry";

interface Props {
  telemetry: TelemetryPacket | null;
  summary: AnalyticsSummary | null;
}

const format = (value: number | null | undefined, decimals = 2) =>
  value == null || !Number.isFinite(value)
    ? "—"
    : value.toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals });

export function KpiSummaryRow({ telemetry, summary }: Props) {
  const items = [
    { label: "Live flow", value: telemetry?.flow_rate_lpm ?? summary?.live_flow_lpm, unit: "L/min", digits: 2 },
    { label: "Session volume", value: telemetry?.session_litres ?? summary?.session_volume_l, unit: "L", digits: 2 },
    { label: "Lifetime dispensed", value: telemetry?.lifetime_litres ?? summary?.lifetime_dispensed_l, unit: "L", digits: 1 },
    { label: "Estimated water saved", value: summary?.estimated_water_saved_l, unit: "L", digits: 2 },
  ];
  return (
    <section className="kpi-strip" aria-label="Current water telemetry">
      {items.map((item) => (
        <div className="kpi-item" key={item.label}>
          <span>{item.label}</span>
          <strong className="num">{format(item.value, item.digits)} <small>{item.unit}</small></strong>
        </div>
      ))}
    </section>
  );
}
