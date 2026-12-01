import { useMemo } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Activity } from "lucide-react";
import type { TelemetryLog } from "../types/telemetry";

interface LiveFlowChartProps {
  data: TelemetryLog[];
}

export function LiveFlowChart({ data }: LiveFlowChartProps) {
  const chartData = useMemo(() => {
    const points = data
      .map((point) => ({ ...point, epoch: new Date(point.timestamp).getTime() }))
      .filter((point) => Number.isFinite(point.epoch))
      .sort((left, right) => left.epoch - right.epoch);
    const latest = points.at(-1)?.epoch;
    return points
      .filter((point) => latest === undefined || point.epoch >= latest - 60_000)
      .slice(-600)
      .map((point) => ({
        ...point,
        time: new Date(point.timestamp).toLocaleTimeString([], { minute: "2-digit", second: "2-digit" }),
      }));
  }, [data]);
  const hasFlow = chartData.some((point) => typeof point.flow_rate_lpm === "number");
  const hasPulse = chartData.some((point) => typeof point.pulse_frequency_hz === "number");

  return (
    <section className="panel chart-panel">
      <div className="panel-heading chart-heading">
        <div><h2>Live flow telemetry</h2><p>Rolling 60-second view · flow rate and pulse frequency</p></div>
        <div className="chart-live"><span className="heartbeat-dot" /> Live stream</div>
      </div>
      {hasFlow ? (
        <div className="chart-canvas">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={chartData} margin={{ top: 8, right: 12, bottom: 0, left: -12 }}>
              <defs>
                <linearGradient id="flowFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#06B6D4" stopOpacity={0.14} />
                  <stop offset="100%" stopColor="#06B6D4" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="#253044" strokeDasharray="3 5" vertical={false} />
              <XAxis dataKey="time" tick={{ fill: "#8290a4", fontSize: 11 }} tickLine={false} axisLine={{ stroke: "#253044" }} minTickGap={45} />
              <YAxis yAxisId="flow" tick={{ fill: "#8290a4", fontSize: 11 }} tickLine={false} axisLine={false} width={44} tickFormatter={(value: number) => value.toFixed(1)} />
              {hasPulse && <YAxis yAxisId="pulse" orientation="right" tick={{ fill: "#8290a4", fontSize: 11 }} tickLine={false} axisLine={false} width={38} tickFormatter={(value: number) => value.toFixed(0)} />}
              <Tooltip
                contentStyle={{ background: "#111827", border: "1px solid #2a3549", borderRadius: 8, color: "#e5edf7" }}
                labelStyle={{ color: "#94a3b8", marginBottom: 4 }}
                formatter={(value: unknown, name: string | undefined) => [
                  `${typeof value === "number" ? value.toFixed(2) : "—"} ${name === "Pulse frequency" ? "Hz" : "L/min"}`,
                  name ?? "Telemetry",
                ]}
              />
              <Area yAxisId="flow" type="linear" dataKey="flow_rate_lpm" name="Flow rate" stroke="#06B6D4" strokeWidth={2} fill="url(#flowFill)" connectNulls={false} isAnimationActive />
              {hasPulse && <Line yAxisId="pulse" type="linear" dataKey="pulse_frequency_hz" name="Pulse frequency" stroke="#a9b5c5" strokeWidth={1.5} dot={false} connectNulls={false} isAnimationActive />}
            </AreaChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="chart-empty">
          <Activity size={21} />
          <strong>Waiting for flow readings</strong>
          <span>Telemetry points will appear here as soon as the node reports them.</span>
        </div>
      )}
      <div className="chart-legend"><span className="legend-line" /> Flow rate <span className="chart-unit">L/min</span>{hasPulse && <><span className="legend-line legend-pulse" /> Pulse frequency <span className="chart-unit">Hz</span></>}</div>
    </section>
  );
}
