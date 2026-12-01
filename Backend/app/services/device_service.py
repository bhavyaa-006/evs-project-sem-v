from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models import Device, FaultEvent, PendingCommand, TelemetryLog, UsageCycle
from app.schemas import TelemetryIn


def now_utc() -> datetime:
    return datetime.now(UTC)


def record_telemetry(db: Session, device: Device, sample: TelemetryIn) -> tuple[str | None, bool]:
    previous_state = device.current_state
    event_time = sample.recorded_at or now_utc()
    if event_time.tzinfo is None:
        event_time = event_time.replace(tzinfo=UTC)

    if previous_state == "FAULT_LOCKED" and sample.manual_reset:
        fault = db.scalar(
            select(FaultEvent)
            .where(FaultEvent.device_id == device.id, FaultEvent.cleared_at.is_(None))
            .order_by(FaultEvent.occurred_at.desc())
        )
        if fault is not None:
            fault.cleared_at = event_time
        device.current_state = "IDLE"
        device.valve_open = True
        device.continuous_flow_sec = 0
        previous_state = "IDLE"

    flow_present = sample.flow_rate_lpm >= device.flow_threshold_lpm
    if previous_state == "FAULT_LOCKED":
        state = "FAULT_LOCKED"
        valve_open = False
    elif not device.valve_open:
        state = "VALVE_CLOSED"
        valve_open = False
    elif sample.continuous_flow_sec >= device.fault_limit_sec:
        state = "FAULT_LOCKED"
        valve_open = False
    elif flow_present:
        state = "FLOWING"
        valve_open = True
    else:
        state = "IDLE"
        valve_open = True

    if previous_state == "FLOWING" and state == "IDLE":
        db.add(
            UsageCycle(
                device_id=device.id,
                started_at=event_time - timedelta(seconds=device.continuous_flow_sec),
                ended_at=event_time,
                duration_sec=device.continuous_flow_sec,
                volume_l=sample.session_volume_l,
                result="NORMAL_USE",
            )
        )

    new_fault = previous_state != "FAULT_LOCKED" and state == "FAULT_LOCKED"
    if new_fault:
        settings = get_settings()
        db.add(
            FaultEvent(
                device_id=device.id,
                occurred_at=event_time,
                flow_rate_lpm=sample.flow_rate_lpm,
                continuous_flow_sec=sample.continuous_flow_sec,
                estimated_saved_l=(
                    settings.estimated_post_fault_flow_lpm
                    * settings.estimated_unattended_minutes
                ),
                details="Continuous flow reached configured fault limit; valve locked closed.",
            )
        )

    device.current_state = state
    device.valve_open = valve_open
    device.flow_rate_lpm = sample.flow_rate_lpm
    device.continuous_flow_sec = sample.continuous_flow_sec if flow_present else 0
    device.last_seen_at = event_time
    db.add(
        TelemetryLog(
            device_id=device.id,
            recorded_at=event_time,
            flow_rate_lpm=sample.flow_rate_lpm,
            continuous_flow_sec=sample.continuous_flow_sec,
            valve_open=valve_open,
            state=state,
            session_volume_l=sample.session_volume_l,
        )
    )
    db.flush()
    return (state if new_fault else None), valve_open


def queue_command(
    db: Session, device: Device, command: str, payload: dict | None = None
) -> PendingCommand:
    item = PendingCommand(device_id=device.id, command=command, payload=payload or {})
    db.add(item)
    db.flush()
    return item


def claim_command(db: Session, device: Device) -> PendingCommand | None:
    lease_time = now_utc() - timedelta(seconds=get_settings().command_lease_seconds)
    item = db.scalar(
        select(PendingCommand)
        .where(
            PendingCommand.device_id == device.id,
            PendingCommand.status.in_(("PENDING", "DELIVERED")),
            (PendingCommand.status == "PENDING") | (PendingCommand.delivered_at < lease_time),
        )
        .order_by(PendingCommand.created_at)
        .with_for_update(skip_locked=True)
        .limit(1)
    )
    if item is None:
        return None
    item.status = "DELIVERED"
    item.delivered_at = now_utc()
    item.attempts += 1
    db.flush()
    return item
