import { Activity } from "lucide-react";
import {
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { TelemetryPacket } from "../types/telemetry";

export function LiveFlowChart({ data }: { data: TelemetryPacket[] }) {
  const points = data.slice(-60).map((point) => ({
    ...point,
    time: new Date(point.recorded_at).toLocaleTimeString([], { minute: "2-digit", second: "2-digit" }),
  }));
  const hasData = points.length > 0;
  return (
    <section className="panel chart-panel" id="telemetry">
      <div className="panel-heading chart-heading">
        <div><h2>Live flow telemetry</h2><p>Recent 60 samples · flow rate and pulse frequency</p></div>
        <span className="chart-live"><i /> Live data</span>
      </div>
      {hasData ? (
        <div className="chart-canvas">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={points} margin={{ top: 8, right: 12, bottom: 0, left: -12 }}>
              <CartesianGrid stroke="#253044" strokeDasharray="3 5" vertical={false} />
              <XAxis dataKey="time" tick={{ fill: "#8290a4", fontSize: 10 }} tickLine={false} axisLine={{ stroke: "#253044" }} minTickGap={45} />
              <YAxis yAxisId="flow" tick={{ fill: "#8290a4", fontSize: 10 }} tickLine={false} axisLine={false} width={43} />
              <YAxis yAxisId="pulse" orientation="right" tick={{ fill: "#8290a4", fontSize: 10 }} tickLine={false} axisLine={false} width={38} />
              <Tooltip
                contentStyle={{ background: "#111827", border: "1px solid #2a3549", borderRadius: 7 }}
                labelStyle={{ color: "#a6b3c5" }}
                formatter={(value: unknown, name: string | undefined) => [
                  `${typeof value === "number" ? value.toFixed(2) : "—"} ${name === "Pulse frequency" ? "Hz" : "L/min"}`,
                  name ?? "Telemetry",
                ]}
              />
              <Line yAxisId="flow" type="linear" dataKey="flow_rate_lpm" name="Flow rate" stroke="#06B6D4" strokeWidth={2} dot={false} isAnimationActive />
              <Line yAxisId="pulse" type="linear" dataKey="frequency_hz" name="Pulse frequency" stroke="#98A7BB" strokeWidth={1.5} dot={false} isAnimationActive />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="chart-empty"><Activity size={20} /><strong>Waiting for telemetry</strong><span>Live flow and pulse samples will appear as the tap node reports them.</span></div>
      )}
      <div className="chart-legend"><i className="flow-line" />Flow rate <small>L/min</small><i className="pulse-line" />Pulse frequency <small>Hz</small></div>
    </section>
  );
}
