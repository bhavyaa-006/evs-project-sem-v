from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import Device
from ..schemas import DeviceRead

router = APIRouter(prefix="/api/v1/devices", tags=["devices"])


def device_read(device: Device, request: Request) -> DeviceRead:
    result = DeviceRead.model_validate(device)
    if device.last_seen is None:
        result.online = False
    else:
        result.online = (request.app.state.now() - request.app.state.as_utc(device.last_seen)).total_seconds() <= request.app.state.heartbeat_timeout_sec
    return result


@router.get("", response_model=list[DeviceRead])
def fetch_devices(request: Request, db: Session = Depends(get_db)) -> list[DeviceRead]:
    devices = db.scalars(select(Device).order_by(Device.device_id)).all()
    return [device_read(device, request) for device in devices]


@router.get("/{device_id}", response_model=DeviceRead)
def fetch_device(device_id: str, request: Request, db: Session = Depends(get_db)) -> DeviceRead:
    device = db.get(Device, device_id)
    if device is None:
        raise HTTPException(status_code=404, detail=f"Device '{device_id}' was not found.")
    return device_read(device, request)
