import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertCircle,
  Check,
  Droplets,
  Gauge,
  History,
  LayoutDashboard,
  RefreshCw,
  Settings,
  Waves,
} from "lucide-react";
import { api, ApiError, isNotFound } from "./api/client";
import { useDeviceSocket } from "./api/useDeviceSocket";
import { ConfigModal } from "./components/ConfigModal";
import { CutoffTimerGauge } from "./components/CutoffTimerGauge";
import { FaultBanner } from "./components/FaultBanner";
import { FaultHistoryTable } from "./components/FaultHistoryTable";
import { KpiSummaryRow } from "./components/KpiSummaryRow";
import { LiveFlowChart } from "./components/LiveFlowChart";
import { TopNavbar } from "./components/TopNavbar";
import { UsageCyclesTable } from "./components/UsageCyclesTable";
import { ValveStatusCard } from "./components/ValveStatusCard";
import type { AnalyticsSummary, DeviceConfig, FaultEvent, UsageCycle } from "./types/telemetry";
import "./index.css";

const initialDevice = "tap-node-01";
const configuredDevices = (import.meta.env.VITE_DEVICE_IDS || initialDevice)
  .split(",")
  .map((id: string) => id.trim())
  .filter(Boolean);

function messageFor(error: unknown, area: string): string {
  if (isNotFound(error)) return `The ${area} endpoint is not available on this FastAPI service.`;
  if (error instanceof ApiError) return `${area} request failed (${error.status}): ${error.message}`;
  if (error instanceof Error) return `${area} request failed: ${error.message}`;
  return `Could not load ${area}.`;
}

function newest<T extends { timestamp?: string }>(items: T[]): T | null {
  return items.length ? items[items.length - 1] : null;
}

function App() {
  const [deviceId, setDeviceId] = useState(initialDevice);
  const { device, telemetry, status, lastError, lastSeen, refresh } = useDeviceSocket(deviceId);
  const [faults, setFaults] = useState<FaultEvent[]>([]);
  const [cycles, setCycles] = useState<UsageCycle[]>([]);
  const [summary, setSummary] = useState<AnalyticsSummary | null>(null);
  const [faultError, setFaultError] = useState<string | null>(null);
  const [cycleError, setCycleError] = useState<string | null>(null);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [actionBusy, setActionBusy] = useState(false);
  const [configOpen, setConfigOpen] = useState(false);
  const [configSaving, setConfigSaving] = useState(false);
  const [toast, setToast] = useState<{ message: string; tone: "success" | "error" } | null>(null);
  const previousState = useRef<string | undefined>();
  const historyRequestId = useRef(0);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>();

  const currentTelemetry = useMemo(() => newest(telemetry), [telemetry]);
  const reportedState = currentTelemetry?.valve_state ?? device?.state;
  const faultLocked = reportedState === "FAULT_LOCKED";
  const devices = useMemo(
    () => Array.from(new Set([...configuredDevices, deviceId])),
    [deviceId],
  );

  const notify = useCallback((message: string, tone: "success" | "error" = "success") => {
    setToast({ message, tone });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4200);
  }, []);

  const loadHistory = useCallback(async () => {
    const requestId = ++historyRequestId.current;
    setHistoryLoading(true);
    setFaultError(null);
    setCycleError(null);
    setSummaryError(null);
    const [faultResult, cycleResult, summaryResult] = await Promise.allSettled([
      api.getFaults(deviceId),
      api.getUsageCycles(deviceId),
      api.getAnalytics(deviceId),
    ]);
    if (requestId !== historyRequestId.current) return;
    if (faultResult.status === "fulfilled" && Array.isArray(faultResult.value)) {
      setFaults(faultResult.value);
    } else if (faultResult.status === "rejected") {
      setFaultError(messageFor(faultResult.reason, "fault history"));
    } else {
      setFaults([]);
    }
    if (cycleResult.status === "fulfilled" && Array.isArray(cycleResult.value)) {
      setCycles(cycleResult.value);
    } else if (cycleResult.status === "rejected") {
      setCycleError(messageFor(cycleResult.reason, "usage cycles"));
    } else {
      setCycles([]);
    }
    if (summaryResult.status === "fulfilled") {
      setSummary(summaryResult.value);
    } else {
      setSummary(null);
      setSummaryError(messageFor(summaryResult.reason, "analytics summary"));
    }
    setHistoryLoading(false);
  }, [deviceId]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  useEffect(() => {
    previousState.current = undefined;
  }, [deviceId]);

  useEffect(() => {
    if (!reportedState) return;
    if (previousState.current && previousState.current !== reportedState) {
      notify(`Valve state changed: ${previousState.current} → ${reportedState}`, reportedState === "FAULT_LOCKED" ? "error" : "success");
    }
    previousState.current = reportedState;
  }, [notify, reportedState]);

  useEffect(() => () => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
  }, []);

  const performAction = async (label: string, action: () => Promise<unknown>) => {
    setActionBusy(true);
    try {
      await action();
      await refresh();
      notify(`${label} command acknowledged.`);
    } catch (error) {
      notify(messageFor(error, label.toLowerCase()), "error");
    } finally {
      setActionBusy(false);
    }
  };

  const resetFault = () => performAction("Reset", () => api.resetFault(deviceId));
  const forceClose = () => {
    if (!window.confirm(`Force close the solenoid valve on ${deviceId}?`)) return;
    return performAction("Force close", () => api.forceClose(deviceId));
  };

  const saveConfig = async (config: DeviceConfig) => {
    setConfigSaving(true);
    try {
      await api.updateConfig(deviceId, config);
      setConfigOpen(false);
      await refresh();
      notify("Device configuration saved.");
    } catch (error) {
      notify(messageFor(error, "configuration"), "error");
    } finally {
      setConfigSaving(false);
    }
  };

  const flowSeconds = summary?.continuous_flow_sec ?? currentTelemetry?.continuous_flow_sec ?? device?.continuous_flow_sec ?? null;
  const cutoffLimit = summary?.fault_limit_sec ?? currentTelemetry?.fault_limit_sec ?? device?.fault_limit_sec ?? null;
  const updatedLabel = lastSeen
    ? `Updated ${lastSeen.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`
    : "Waiting for first device update";

  return (
    <div className="app-shell">
      <TopNavbar
        deviceId={deviceId}
        devices={devices}
        device={device}
        connectionStatus={status}
        onDeviceChange={setDeviceId}
      />
      <div className="workspace">
        <aside className="icon-rail" aria-label="Dashboard navigation">
          <a className="rail-link rail-active" href="#overview" aria-label="Overview" title="Overview"><LayoutDashboard size={18} /></a>
          <a className="rail-link" href="#telemetry" aria-label="Live telemetry" title="Live telemetry"><Waves size={18} /></a>
          <a className="rail-link" href="#fault-history" aria-label="Fault history" title="Fault history"><History size={18} /></a>
          <span className="rail-spacer" />
          <button className="rail-link" type="button" onClick={() => setConfigOpen(true)} aria-label="Device configuration" title="Device configuration"><Settings size={18} /></button>
        </aside>

        <main className="main-content" id="overview">
          <div className="content-frame">
            <FaultBanner visible={faultLocked} busy={actionBusy} onReset={() => void resetFault()} />
            <div className="page-heading">
              <div>
                <h1>Tap node overview</h1>
                <p className="page-subtitle"><span className={`status-mark ${device?.online ?? status === "connected" ? "status-live" : "status-muted"}`} />{deviceId} <span className="subtitle-divider">·</span> {updatedLabel}</p>
              </div>
              <div className="heading-actions">
                <span className="data-source-note"><Activity size={14} /> Live device telemetry</span>
                <button className="button button-secondary refresh-button" type="button" onClick={() => { void refresh(); void loadHistory(); }} aria-label="Refresh dashboard data">
                  <RefreshCw size={15} /> Refresh
                </button>
                <button className="button button-primary config-button" type="button" onClick={() => setConfigOpen(true)}>
                  <Settings size={15} /> Configure
                </button>
              </div>
            </div>

            {lastError && (
              <div className="connection-notice" role="status"><AlertCircle size={16} /><span>{lastError}</span><button type="button" onClick={() => void refresh()}>Retry</button></div>
            )}

            <KpiSummaryRow telemetry={currentTelemetry} summary={summary} />
            {summaryError && <p className="subtle-warning" role="status">{summaryError} KPI values use the latest telemetry point when available.</p>}

            <div className="command-grid">
              <div className="grid-span-5"><ValveStatusCard device={device} faultLocked={faultLocked} busy={actionBusy} onReset={() => void resetFault()} onForceClose={() => void forceClose()} /></div>
              <div className="grid-span-7"><CutoffTimerGauge continuousFlowSec={flowSeconds} faultLimitSec={cutoffLimit} faultLocked={faultLocked} /></div>
              <div className="grid-span-7" id="fault-history">
                <FaultHistoryTable faults={faults} error={faultError} loading={historyLoading} onRetry={() => void loadHistory()} />
              </div>
              <div className="grid-span-5">
                <UsageCyclesTable cycles={cycles} error={cycleError} loading={historyLoading} onRetry={() => void loadHistory()} />
              </div>
              <div className="grid-span-12" id="telemetry"><LiveFlowChart data={telemetry} /></div>
            </div>

            <footer className="dashboard-footer">
              <span><Droplets size={14} /> ZEN Control · Public tap isolation</span>
              <span><Gauge size={14} /> Safety state is reported by the selected device</span>
            </footer>
          </div>
        </main>
      </div>

      <nav className="mobile-nav" aria-label="Dashboard sections">
        <a href="#overview" aria-label="Overview"><LayoutDashboard size={18} /><span>Overview</span></a>
        <a href="#telemetry" aria-label="Telemetry"><Waves size={18} /><span>Telemetry</span></a>
        <a href="#fault-history" aria-label="Events"><History size={18} /><span>Events</span></a>
        <button type="button" onClick={() => setConfigOpen(true)} aria-label="Configuration"><Settings size={18} /><span>Config</span></button>
      </nav>

      <ConfigModal open={configOpen} device={device} saving={configSaving} onClose={() => setConfigOpen(false)} onSave={saveConfig} />
      {toast && (
        <div className={`toast toast-${toast.tone}`} role={toast.tone === "error" ? "alert" : "status"}>
          {toast.tone === "success" ? <Check size={17} /> : <AlertCircle size={17} />}
          <span>{toast.message}</span>
          <button type="button" onClick={() => setToast(null)} aria-label="Dismiss notification">×</button>
        </div>
      )}
      <span className="sr-only" aria-live="polite">{status === "connected" ? "WebSocket live" : "Using HTTP polling while stream reconnects"}</span>
    </div>
  );
}

export default App;
