import hashlib
import hmac
from typing import Annotated

from fastapi import Depends, Header, HTTPException, status
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import get_db
from app.models import Device
from app.schemas import DeviceId


def hash_device_key(key: str) -> str:
    return hashlib.sha256(key.encode("utf-8")).hexdigest()


def require_admin(authorization: Annotated[str | None, Header()] = None) -> None:
    configured = get_settings().admin_token.get_secret_value()
    scheme, _, supplied = (authorization or "").partition(" ")
    if scheme.lower() != "bearer" or not hmac.compare_digest(supplied, configured):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid admin token")


def require_device(
    device_id: Annotated[DeviceId, Header(alias="X-Device-ID")],
    device_key: Annotated[str, Header(alias="X-Device-Key")],
    db: Annotated[Session, Depends(get_db)],
) -> Device:
    device = db.get(Device, device_id)
    candidate_hash = hash_device_key(device_key)
    if (
        device is None
        or not device.is_active
        or not hmac.compare_digest(device.api_key_hash, candidate_hash)
    ):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid device credentials")
    return device
