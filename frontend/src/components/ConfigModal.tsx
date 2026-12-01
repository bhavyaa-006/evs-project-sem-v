import { FormEvent, useEffect, useState } from "react";
import { Check, Settings2, X } from "lucide-react";
import type { Device, DeviceConfig } from "../types/telemetry";

interface Props {
  open: boolean;
  device: Device | null;
  saving: boolean;
  onClose: () => void;
  onSave: (config: DeviceConfig) => Promise<void>;
}

export function ConfigModal({ open, device, saving, onClose, onSave }: Props) {
  const [faultLimit, setFaultLimit] = useState("");
  const [flowThreshold, setFlowThreshold] = useState("");
  const [calibration, setCalibration] = useState("");

  useEffect(() => {
    if (!open) return;
    setFaultLimit(device ? String(device.fault_limit_sec) : "");
    setFlowThreshold(device ? String(device.min_flow_threshold) : "");
    setCalibration(device ? String(device.calibration_factor) : "");
  }, [device, open]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving) onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [onClose, open, saving]);

  if (!open) return null;
  const values = [faultLimit, flowThreshold, calibration].map(Number);
  const valid = values.every(Number.isFinite) && values[0] > 0 && values[1] >= 0 && values[2] > 0;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!valid) return;
    void onSave({
      fault_limit_sec: values[0],
      min_flow_threshold: values[1],
      calibration_factor: values[2],
    });
  };
  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && !saving && onClose()}>
      <section className="config-modal" role="dialog" aria-modal="true" aria-labelledby="config-title">
        <div className="modal-heading"><Settings2 size={19} /><div><h2 id="config-title">Device configuration</h2><p>{device?.device_id ?? "Selected node"}</p></div><button className="icon-button" onClick={onClose} disabled={saving} aria-label="Close"><X size={18} /></button></div>
        <form onSubmit={submit}>
          <div className="preset-row"><span>Fault limit presets</span><button type="button" onClick={() => setFaultLimit("10")}>10s Bench Test</button><button type="button" onClick={() => setFaultLimit("300")}>300s / 5m Production</button></div>
          <Field label="Fault limit" value={faultLimit} unit="seconds" min="1" step="1" onChange={setFaultLimit} />
          <Field label="Minimum flow threshold" value={flowThreshold} unit="L/min" min="0" step="0.01" onChange={setFlowThreshold} />
          <Field label="Calibration factor" value={calibration} unit="×" min="0.0001" step="0.0001" onChange={setCalibration} />
          <div className="modal-footer"><span>Changes are applied through the device API.</span><button className="button secondary" type="button" onClick={onClose} disabled={saving}>Cancel</button><button className="button primary" type="submit" disabled={!valid || saving}><Check size={14} />{saving ? "Saving…" : "Save configuration"}</button></div>
        </form>
      </section>
    </div>
  );
}

function Field({ label, value, unit, min, step, onChange }: {
  label: string;
  value: string;
  unit: string;
  min: string;
  step: string;
  onChange: (value: string) => void;
}) {
  return <label className="config-field"><span>{label}</span><div><input required type="number" value={value} min={min} step={step} onChange={(event) => onChange(event.target.value)} /><small>{unit}</small></div></label>;
}
