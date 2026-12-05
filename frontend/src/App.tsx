import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  Droplets,
  RefreshCw,
  Settings,
  Wifi,
} from "lucide-react";
import { api, ApiError } from "./api/client";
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
import type {
  AnalyticsSummary,
  Device,
  DeviceConfig,
  DeviceState,
  FaultEvent,
  TelemetryPacket,
  UsageCycle,
} from "./types/telemetry";
import "./index.css";

const initialDeviceId = "tap-node-01";

function errorText(error: unknown): string {
  if (error instanceof ApiError) {
    return error.status ? `${error.message} (${error.status})` : error.message;
  }
  return error instanceof Error ? error.message : "The request could not be completed.";
}

function App() {
  const [selectedDeviceId, setSelectedDeviceId] = useState(initialDeviceId);
  const [deviceList, setDeviceList] = useState<Device[]>([]);
  const [summary, setSummary] = useState<AnalyticsSummary | null>(null);
  const [faults, setFaults] = useState<FaultEvent[]>([]);
  const [cycles, setCycles] = useState<UsageCycle[]>([]);
  const [historyErrors, setHistoryErrors] = useState<{ faults: string | null; cycles: string | null }>({ faults: null, cycles: null });
  const [simulated, setSimulated] = useState(false);
  const [configOpen, setConfigOpen] = useState(false);
  const [configSaving, setConfigSaving] = useState(false);
  const [commandSending, setCommandSending] = useState(false);
  const [pendingCommand, setPendingCommand] = useState<{
    commandId: number;
    commandType: string;
    valveTarget: boolean;
  } | null>(null);
  const [toast, setToast] = useState<{ text: string; tone: "success" | "error" } | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const { device, telemetry, status, lastEvent, lastError, lastSeen, mergeDevice, replaceHistory, appendTelemetry, refresh } =
    useDeviceSocket(selectedDeviceId, !simulated);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>();
  const hydrationId = useRef(0);
  const previousState = useRef<DeviceState | null>(null);
  const simCounter = useRef(0);

  const currentTelemetry = telemetry.at(-1) ?? null;
  const state = device?.state ?? currentTelemetry?.state ?? null;
  const faultLocked = state === "FAULT_LOCKED";

  const notify = useCallback((text: string, tone: "success" | "error" = "success") => {
    setToast({ text, tone });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4200);
  }, []);

  const hydrate = useCallback(async () => {
    const requestId = ++hydrationId.current;
    setPageError(null);
    try {
      const [devices, selectedDevice, analytics, history, faultHistory, usageCycles] = await Promise.all([
        api.fetchDevices(),
        api.fetchDevice(selectedDeviceId),
        api.fetchSummary(selectedDeviceId),
        api.fetchTelemetryHistory(selectedDeviceId, 60),
        api.fetchFaultHistory(selectedDeviceId),
        api.fetchUsageCycles(selectedDeviceId),
      ]);
      if (requestId !== hydrationId.current) return;
      setDeviceList(devices);
      mergeDevice(selectedDevice);
      setSummary(analytics);
      replaceHistory(history);
      setFaults(faultHistory);
      setCycles(usageCycles);
      setHistoryErrors({ faults: null, cycles: null });
    } catch (error) {
      if (requestId !== hydrationId.current) return;
      setPageError(errorText(error));
    }
  }, [mergeDevice, replaceHistory, selectedDeviceId]);

  useEffect(() => {
    if (!simulated) void hydrate();
  }, [hydrate, simulated]);

  useEffect(() => {
    previousState.current = null;
  }, [selectedDeviceId]);

  useEffect(() => {
    if (!state) return;
    if (previousState.current && previousState.current !== state) {
      notify(`Device state: ${previousState.current} → ${state}`, state === "FAULT_LOCKED" ? "error" : "success");
    }
    previousState.current = state;
  }, [notify, state]);

  useEffect(() => {
    if (!lastEvent || lastEvent.type === "PING" || lastEvent.type === "PONG") return;
    if (lastEvent.type === "STATE_CHANGE" && lastEvent.data.fault_event) {
      const fault = lastEvent.data.fault_event;
      setFaults((current) => [fault, ...current.filter((item) => item.id !== fault.id)]);
      void api.fetchUsageCycles(selectedDeviceId).then(setCycles).catch((error: unknown) =>
        setHistoryErrors((current) => ({ ...current, cycles: errorText(error) })),
      );
    }
    if (
      lastEvent.type === "COMMAND_ACK" &&
      pendingCommand?.commandId === lastEvent.data.command_id
    ) {
      setPendingCommand(null);
      notify(`${lastEvent.data.command_type} acknowledged by ESP32.`);
    }
    if (
      lastEvent.type === "STATE_CHANGE" &&
      pendingCommand &&
      lastEvent.data.valve_open === pendingCommand.valveTarget
    ) {
      setPendingCommand(null);
      notify(`${pendingCommand.commandType} confirmed by device state.`);
    }
  }, [lastEvent, notify, pendingCommand, selectedDeviceId]);

  useEffect(() => {
    if (!pendingCommand || simulated) return;
    let active = true;
    const pollState = async () => {
      try {
        const latest = await api.fetchDevice(selectedDeviceId);
        if (!active) return;
        mergeDevice(latest);
        if (latest.valve_open === pendingCommand.valveTarget) {
          setPendingCommand(null);
          notify(`${pendingCommand.commandType} confirmed by HTTP status polling.`);
        }
      } catch {
        // The WebSocket remains the primary acknowledgment channel.
      }
    };
    const timer = setInterval(() => void pollState(), 2500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [mergeDevice, notify, pendingCommand, selectedDeviceId, simulated]);

  useEffect(() => {
    if (!simulated) return;
    simCounter.current = 0;
    const timer = setInterval(() => {
      const step = ++simCounter.current;
      const flowing = Math.floor(step / 8) % 2 === 1;
      const recordedAt = new Date().toISOString();
      const packet: TelemetryPacket = {
        device_id: selectedDeviceId,
        recorded_at: recordedAt,
        state: flowing ? "FLOWING" : "IDLE",
        pulses_per_sec: flowing ? 13 + (step % 4) : 0,
        frequency_hz: flowing ? 13 + (step % 4) : 0,
        flow_rate_lpm: flowing ? 1.1 + (step % 5) * 0.12 : 0,
        session_litres: flowing ? (step % 8) * 0.018 : 0,
        lifetime_litres: 0,
        continuous_flow_sec: flowing ? step % 8 : 0,
        valve_open: true,
        fault_limit_sec: device?.fault_limit_sec ?? 10,
        min_flow_threshold: device?.min_flow_threshold ?? 0.1,
      };
      appendTelemetry(packet);
      mergeDevice({
        device_id: selectedDeviceId,
        location_name: device?.location_name ?? `${selectedDeviceId} · simulation`,
        state: packet.state,
        valve_open: true,
        fault_limit_sec: packet.fault_limit_sec,
        min_flow_threshold: packet.min_flow_threshold,
        calibration_factor: device?.calibration_factor ?? 1,
        last_seen: recordedAt,
        online: true,
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [appendTelemetry, device?.calibration_factor, device?.fault_limit_sec, device?.location_name, device?.min_flow_threshold, mergeDevice, selectedDeviceId, simulated]);

  useEffect(() => () => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
  }, []);

  const sendCommand = async (commandType: "RESET_FAULT" | "FORCE_CLOSE") => {
    if (simulated || commandSending || pendingCommand) return;
    setCommandSending(true);
    try {
      const command = commandType === "RESET_FAULT"
        ? await api.sendRemoteReset(selectedDeviceId)
        : await api.sendForceClose(selectedDeviceId);
      const valveTarget = commandType === "RESET_FAULT";
      setPendingCommand({ commandId: command.command_id, commandType, valveTarget });
      notify(`Queued for ESP32… ${commandType === "RESET_FAULT" ? (faultLocked ? "Remote unlock" : "Reopen valve") : "Force close"} command #${command.command_id}.`);
    } catch (error) {
      notify(errorText(error), "error");
    } finally {
      setCommandSending(false);
    }
  };

  const forceClose = () => {
    if (!window.confirm(`Queue a force-close command for ${selectedDeviceId}?`)) return;
    void sendCommand("FORCE_CLOSE");
  };

  const saveConfig = async (payload: DeviceConfig) => {
    setConfigSaving(true);
    try {
      const updated = await api.updateDeviceConfig(selectedDeviceId, payload);
      mergeDevice({ ...device, ...updated, device_id: selectedDeviceId });
      setConfigOpen(false);
      notify("Device configuration updated.");
    } catch (error) {
      notify(errorText(error), "error");
    } finally {
      setConfigSaving(false);
    }
  };

  const currentFlowSec = currentTelemetry?.continuous_flow_sec ?? summary?.continuous_flow_sec ?? null;
  const limitSec = currentTelemetry?.fault_limit_sec ?? summary?.fault_limit_sec ?? device?.fault_limit_sec ?? null;
  const updatedLabel = lastSeen
    ? new Date(lastSeen).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })
    : "Waiting for device data";
  const topDevices = useMemo(() => deviceList, [deviceList]);

  return (
    <div className="app-shell">
      <TopNavbar
        devices={topDevices}
        selectedDeviceId={selectedDeviceId}
        device={device}
        status={status}
        onSelect={setSelectedDeviceId}
        simulated={simulated}
      />
      <div className="workspace">
        <aside className="icon-rail" aria-label="Dashboard navigation">
          <a className="rail-item selected" href="#overview" aria-label="Overview" title="Overview"><Droplets size={18} /></a>
          <a className="rail-item" href="#telemetry" aria-label="Telemetry" title="Telemetry"><Wifi size={18} /></a>
          <a className="rail-item" href="#fault-history" aria-label="Fault history" title="Fault history"><AlertCircle size={18} /></a>
          <span className="rail-spacer" />
          <button className="rail-item" onClick={() => setConfigOpen(true)} aria-label="Configuration" title="Configuration"><Settings size={18} /></button>
        </aside>
        <main className="main-content" id="overview">
          <div className="content-frame">
            <FaultBanner visible={faultLocked} pending={pendingCommand?.commandType === "RESET_FAULT"} disabled={simulated || commandSending} onReset={() => void sendCommand("RESET_FAULT")} />
            <div className="page-heading">
              <div><h1>{device?.location_name ?? "Tap node overview"}</h1><p><i className={`status-mark ${device?.online ? "online" : ""}`} />{selectedDeviceId}<span>·</span>{simulated ? "Simulation mode" : `Last heartbeat ${updatedLabel}`}</p></div>
              <div className="heading-actions">
                <label className="simulation-toggle"><input type="checkbox" checked={simulated} disabled={Boolean(pendingCommand) || commandSending} onChange={(event) => {
                  setSimulated(event.target.checked);
                  if (event.target.checked) notify("Simulation enabled. Live backend updates are paused.");
                }} /><span>Simulate ESP32 Stream</span></label>
                <button className="button secondary" onClick={() => { void hydrate(); void refresh(); }} disabled={simulated}><RefreshCw size={14} />Refresh</button>
                <button className="button primary" onClick={() => setConfigOpen(true)}><Settings size={14} />Configure</button>
              </div>
            </div>

            {pageError && <div className="notice error-notice" role="alert"><AlertCircle size={16} /><span>{pageError}</span><button onClick={() => void hydrate()}>Retry</button></div>}
            {lastError && !pageError && !simulated && <div className="notice warning-notice" role="status"><AlertCircle size={16} /><span>{lastError}</span></div>}
            {simulated && <div className="notice sim-notice" role="status"><ActivityIcon />Simulation data is synthetic; REST and WebSocket traffic are paused.</div>}

            <KpiSummaryRow telemetry={currentTelemetry} summary={summary} />
            <div className="command-grid">
              <div className="span-5"><ValveStatusCard device={device} state={state} actionPending={Boolean(pendingCommand) || commandSending} disabled={simulated} onReset={() => void sendCommand("RESET_FAULT")} onForceClose={forceClose} /></div>
              <div className="span-7"><CutoffTimerGauge continuousSec={currentFlowSec} limitSec={limitSec} faultLocked={faultLocked} /></div>
              <div className="span-7" id="fault-history"><FaultHistoryTable faults={faults} error={historyErrors.faults} onRetry={() => void hydrate()} /></div>
              <div className="span-5"><UsageCyclesTable cycles={cycles} error={historyErrors.cycles} onRetry={() => void hydrate()} /></div>
              <div className="span-12"><LiveFlowChart data={telemetry} /></div>
            </div>
            <footer className="dashboard-footer"><span><Droplets size={14} />ZEN Control · Public tap isolation</span><span>Device state and sensor values are sourced from the selected node.</span></footer>
          </div>
        </main>
      </div>

      <nav className="mobile-nav" aria-label="Dashboard sections">
        <a href="#overview"><Droplets size={17} /><span>Overview</span></a>
        <a href="#telemetry"><Wifi size={17} /><span>Telemetry</span></a>
        <a href="#fault-history"><AlertCircle size={17} /><span>Faults</span></a>
        <button onClick={() => setConfigOpen(true)}><Settings size={17} /><span>Config</span></button>
      </nav>
      <ConfigModal open={configOpen} device={device} saving={configSaving} onClose={() => setConfigOpen(false)} onSave={saveConfig} />
      {toast && <div className={`toast toast-${toast.tone}`} role={toast.tone === "error" ? "alert" : "status"}>{toast.tone === "success" ? <Check size={16} /> : <AlertCircle size={16} />}<span>{toast.text}</span><button onClick={() => setToast(null)} aria-label="Dismiss notification">×</button></div>}
    </div>
  );
}

function ActivityIcon() {
  return <span className="simulation-dot" aria-hidden="true" />;
}

export default App;
