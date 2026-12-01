import { FormEvent, useEffect, useState } from "react";
import { Check, Settings2, X } from "lucide-react";
import type { Device, DeviceConfig } from "../types/telemetry";

interface ConfigModalProps {
  open: boolean;
  device: Device | null;
  saving: boolean;
  onClose: () => void;
  onSave: (config: DeviceConfig) => Promise<void>;
}

export function ConfigModal({ open, device, saving, onClose, onSave }: ConfigModalProps) {
  const [faultLimit, setFaultLimit] = useState("");
  const [minimumFlow, setMinimumFlow] = useState("");
  const [calibration, setCalibration] = useState("");

  useEffect(() => {
    if (!open) return;
    setFaultLimit(device?.fault_limit_sec == null ? "" : String(device.fault_limit_sec));
    setMinimumFlow(device?.min_flow_threshold == null ? "" : String(device.min_flow_threshold));
    setCalibration(device?.calibration_factor == null ? "" : String(device.calibration_factor));
  }, [device, open]);

  if (!open) return null;

  const valid =
    Number(faultLimit) > 0 &&
    Number(minimumFlow) >= 0 &&
    Number(calibration) > 0 &&
    [faultLimit, minimumFlow, calibration].every((value) => value.trim() !== "" && Number.isFinite(Number(value)));

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!valid) return;
    void onSave({
      fault_limit_sec: Number(faultLimit),
      min_flow_threshold: Number(minimumFlow),
      calibration_factor: Number(calibration),
    });
  };

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget && !saving) onClose();
    }}>
      <section className="config-modal" role="dialog" aria-modal="true" aria-labelledby="config-title">
        <div className="modal-heading">
          <div className="modal-title-mark"><Settings2 size={18} /></div>
          <div><h2 id="config-title">Device configuration</h2><p>Safety parameters for {device?.device_id ?? "this node"}</p></div>
          <button className="icon-button" onClick={onClose} disabled={saving} aria-label="Close configuration"><X size={18} /></button>
        </div>
        <form onSubmit={submit}>
          <div className="preset-row">
            <span>Cutoff presets</span>
            <button type="button" className="preset-button" onClick={() => setFaultLimit("10")}>10s Bench Test</button>
            <button type="button" className="preset-button" onClick={() => setFaultLimit("300")}>300s / 5m Production</button>
          </div>
          <label className="config-field">
            <span>Fault limit</span>
            <span className="field-control"><input type="number" min="1" step="1" value={faultLimit} onChange={(event) => setFaultLimit(event.target.value)} placeholder="Current value unavailable" required /><b>seconds</b></span>
            <small>Continuous flow duration before the valve is isolated.</small>
          </label>
          <label className="config-field">
            <span>Minimum flow threshold</span>
            <span className="field-control"><input type="number" min="0" step="0.01" value={minimumFlow} onChange={(event) => setMinimumFlow(event.target.value)} placeholder="Current value unavailable" required /><b>L/min</b></span>
          </label>
          <label className="config-field">
            <span>Calibration factor</span>
            <span className="field-control"><input type="number" min="0.0001" step="0.0001" value={calibration} onChange={(event) => setCalibration(event.target.value)} placeholder="Current value unavailable" required /><b>×</b></span>
          </label>
          <div className="modal-footer">
            <span>Values are applied by the device API.</span>
            <button type="button" className="button button-secondary" onClick={onClose} disabled={saving}>Cancel</button>
            <button type="submit" className="button button-primary" disabled={saving || !valid}>
              <Check size={15} /> {saving ? "Saving…" : "Save configuration"}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
