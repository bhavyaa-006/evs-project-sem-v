from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import Device, FaultEvent, TelemetryLog, UsageCycle
from ..schemas import AnalyticsSummary, FaultEventRead, TelemetryPacket, UsageCycleRead

router = APIRouter(prefix="/api/v1/analytics/{device_id}", tags=["analytics"])


def require_device(db: Session, device_id: str) -> Device:
    device = db.get(Device, device_id)
    if device is None:
        raise HTTPException(status_code=404, detail=f"Device '{device_id}' was not found.")
    return device


@router.get("/summary", response_model=AnalyticsSummary)
def fetch_summary(device_id: str, db: Session = Depends(get_db)) -> AnalyticsSummary:
    device = require_device(db, device_id)
    latest = db.scalar(
        select(TelemetryLog)
        .where(TelemetryLog.device_id == device_id)
        .order_by(TelemetryLog.recorded_at.desc(), TelemetryLog.id.desc())
        .limit(1)
    )
    saved = db.scalar(select(func.sum(FaultEvent.water_saved_l)).where(FaultEvent.device_id == device_id))
    return AnalyticsSummary(
        device_id=device_id,
        live_flow_lpm=latest.flow_rate_lpm if latest else None,
        session_volume_l=latest.session_litres if latest else None,
        lifetime_dispensed_l=latest.lifetime_litres if latest else None,
        estimated_water_saved_l=float(saved or 0),
        continuous_flow_sec=latest.continuous_flow_sec if latest else None,
        fault_limit_sec=device.fault_limit_sec,
    )


@router.get("/telemetry", response_model=list[TelemetryPacket])
def fetch_telemetry_history(
    device_id: str,
    limit: int = Query(default=60, ge=1, le=500),
    db: Session = Depends(get_db),
) -> list[TelemetryPacket]:
    require_device(db, device_id)
    records = db.scalars(
        select(TelemetryLog)
        .where(TelemetryLog.device_id == device_id)
        .order_by(TelemetryLog.recorded_at.desc(), TelemetryLog.id.desc())
        .limit(limit)
    ).all()
    return [TelemetryPacket.model_validate(record) for record in reversed(records)]


@router.get("/faults", response_model=list[FaultEventRead])
def fetch_fault_history(
    device_id: str,
    limit: int = Query(default=8, ge=1, le=500),
    db: Session = Depends(get_db),
) -> list[FaultEventRead]:
    require_device(db, device_id)
    records = db.scalars(
        select(FaultEvent)
        .where(FaultEvent.device_id == device_id)
        .order_by(FaultEvent.triggered_at.desc(), FaultEvent.id.desc())
        .limit(limit)
    ).all()
    return [FaultEventRead.model_validate(record) for record in records]


@router.get("/cycles", response_model=list[UsageCycleRead])
def fetch_usage_cycles(
    device_id: str,
    limit: int = Query(default=8, ge=1, le=500),
    db: Session = Depends(get_db),
) -> list[UsageCycleRead]:
    require_device(db, device_id)
    records = db.scalars(
        select(UsageCycle)
        .where(UsageCycle.device_id == device_id)
        .order_by(UsageCycle.started_at.desc(), UsageCycle.id.desc())
        .limit(limit)
    ).all()
    return [UsageCycleRead.model_validate(record) for record in records]
