import { describe, expect, it } from "vitest";
import { normalizeTelemetry } from "./useDeviceSocket";

describe("normalizeTelemetry", () => {
  it("maps backend aliases while preserving actual zero readings", () => {
    const point = normalizeTelemetry(
      { flow_rate: 0, pulse_frequency: 4.25, session_volume: 0, state: "OPEN" },
      "tap-node-01",
    );

    expect(point).toMatchObject({
      device_id: "tap-node-01",
      flow_rate_lpm: 0,
      pulse_frequency_hz: 4.25,
      session_volume_l: 0,
      valve_state: "OPEN",
    });
  });

  it("keeps unavailable measurements missing instead of inventing zeros", () => {
    const point = normalizeTelemetry({ temperature_c: 20 }, "tap-node-01");

    expect(point.flow_rate_lpm).toBeUndefined();
    expect(point.pulse_frequency_hz).toBeUndefined();
    expect(point.timestamp).toEqual(expect.any(String));
  });

  it("normalizes nested telemetry payloads", () => {
    const point = normalizeTelemetry(
      { telemetry: { timestamp: "2026-01-02T03:04:05Z", flow_lpm: "1.5" } },
      "tap-node-01",
    );

    expect(point.timestamp).toBe("2026-01-02T03:04:05Z");
    expect(point.flow_rate_lpm).toBe(1.5);
  });
});
