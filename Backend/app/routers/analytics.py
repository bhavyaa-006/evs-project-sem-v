from datetime import UTC, datetime, timedelta
from typing import Annotated

from fastapi import APIRouter, Depends, Query, WebSocket, WebSocketDisconnect
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.auth import require_admin
from app.database import get_db
from app.models import Device, FaultEvent, TelemetryLog, UsageCycle
from app.schemas import CycleOut, FaultOut, HistoryOut, SummaryOut
from app.services.live_manager import manager

router = APIRouter(prefix="/analytics", tags=["analytics"])


@router.get("/summary", response_model=SummaryOut)
def summary(
    _: Annotated[None, Depends(require_admin)],
    db: Annotated[Session, Depends(get_db)],
):
    online_since = datetime.now(UTC) - timedelta(seconds=120)
    return SummaryOut(
        device_count=db.query(func.count(Device.id)).scalar() or 0,
        online_devices=db.query(func.count(Device.id)).filter(Device.last_seen_at >= online_since).scalar() or 0,
        fault_count=db.query(func.count(FaultEvent.id)).scalar() or 0,
        normal_cycles=db.query(func.count(UsageCycle.id)).filter(UsageCycle.result == "NORMAL_USE").scalar() or 0,
        water_dispensed_l=db.query(func.coalesce(func.sum(UsageCycle.volume_l), 0)).scalar() or 0.0,
        estimated_water_saved_l=(
            db.query(func.coalesce(func.sum(FaultEvent.estimated_saved_l), 0)).scalar() or 0.0
        ),
    )


@router.get("/history", response_model=HistoryOut)
def history(
    db: Annotated[Session, Depends(get_db)],
    _: Annotated[None, Depends(require_admin)],
    device_id: str | None = None,
    limit: Annotated[int, Query(ge=1, le=1000)] = 100,
):
    telemetry_query = db.query(TelemetryLog).order_by(TelemetryLog.recorded_at.desc())
    cycles_query = db.query(UsageCycle).order_by(UsageCycle.ended_at.desc())
    faults_query = db.query(FaultEvent).order_by(FaultEvent.occurred_at.desc())
    if device_id:
        telemetry_query = telemetry_query.filter(TelemetryLog.device_id == device_id)
        cycles_query = cycles_query.filter(UsageCycle.device_id == device_id)
        faults_query = faults_query.filter(FaultEvent.device_id == device_id)
    telemetry = telemetry_query.limit(limit).all()
    cycles = cycles_query.limit(limit).all()
    faults = faults_query.limit(limit).all()
    return HistoryOut(
        telemetry=[
            {
                "id": row.id,
                "device_id": row.device_id,
                "recorded_at": row.recorded_at,
                "flow_rate_lpm": row.flow_rate_lpm,
                "continuous_flow_sec": row.continuous_flow_sec,
                "valve_open": row.valve_open,
                "state": row.state,
                "session_volume_l": row.session_volume_l,
            }
            for row in telemetry
        ],
        cycles=[CycleOut.model_validate(row) for row in cycles],
        faults=[FaultOut.model_validate(row) for row in faults],
    )


@router.websocket("/live")
async def live_stream(websocket: WebSocket):
    import hmac

    from app.config import get_settings

    auth = websocket.headers.get("authorization", "")
    scheme, _, token = auth.partition(" ")
    expected = get_settings().admin_token.get_secret_value()
    if scheme.lower() != "bearer" or not hmac.compare_digest(token, expected):
        await websocket.close(code=4401, reason="Unauthorized")
        return
    await manager.connect(websocket)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        manager.disconnect(websocket)
