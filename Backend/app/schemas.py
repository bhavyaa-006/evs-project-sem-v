from datetime import datetime
from enum import StrEnum
from typing import Annotated, Any

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

DeviceId = Annotated[str, StringConstraints(min_length=1, max_length=64, pattern=r"^[A-Za-z0-9._-]+$")]


class StrictSchema(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        str_strip_whitespace=True,
        from_attributes=True,
        strict=True,
    )


class ResponseSchema(StrictSchema):
    model_config = ConfigDict(
        extra="forbid",
        str_strip_whitespace=True,
        from_attributes=True,
        strict=False,
    )


class DeviceState(StrEnum):
    IDLE = "IDLE"
    FLOWING = "FLOWING"
    FAULT_LOCKED = "FAULT_LOCKED"
    VALVE_CLOSED = "VALVE_CLOSED"


class TelemetryIn(StrictSchema):
    flow_rate_lpm: float = Field(ge=0, le=1000, allow_inf_nan=False)
    continuous_flow_sec: int = Field(ge=0, le=86400)
    valve_open: bool
    manual_reset: bool = False
    session_volume_l: float = Field(default=0, ge=0, le=1_000_000, allow_inf_nan=False)
    recorded_at: datetime | None = None


class TelemetryOut(ResponseSchema):
    device_id: DeviceId
    state: DeviceState
    valve_open: bool
    flow_threshold_lpm: float
    fault_limit_sec: int
    command: str | None = None
    server_time: datetime


class HeartbeatIn(StrictSchema):
    firmware_version: str | None = Field(default=None, max_length=40)


class HeartbeatOut(ResponseSchema):
    device_id: DeviceId
    is_active: bool
    server_time: datetime


class CycleIn(StrictSchema):
    started_at: datetime
    ended_at: datetime
    duration_sec: int = Field(ge=0, le=86400)
    volume_l: float = Field(ge=0, le=1_000_000, allow_inf_nan=False)


class CycleOut(ResponseSchema):
    id: str
    device_id: DeviceId
    started_at: datetime
    ended_at: datetime
    duration_sec: int
    volume_l: float
    result: str


class FaultIn(StrictSchema):
    occurred_at: datetime | None = None
    flow_rate_lpm: float = Field(ge=0, le=1000, allow_inf_nan=False)
    continuous_flow_sec: int = Field(ge=0, le=86400)
    details: str | None = Field(default=None, max_length=1000)


class FaultOut(ResponseSchema):
    id: str
    device_id: DeviceId
    occurred_at: datetime
    fault_type: str
    continuous_flow_sec: int
    estimated_saved_l: float


class CommandType(StrEnum):
    RESET = "RESET"
    VALVE_OPEN = "VALVE_OPEN"
    VALVE_CLOSE = "VALVE_CLOSE"


class CommandOut(ResponseSchema):
    id: str
    command: CommandType
    payload: dict[str, Any]


class CommandAckIn(StrictSchema):
    success: bool
    message: str | None = Field(default=None, max_length=500)


class CommandAckOut(ResponseSchema):
    id: str
    status: str
    acknowledged_at: datetime


class CommandCreated(ResponseSchema):
    id: str
    device_id: DeviceId
    command: CommandType
    status: str
    created_at: datetime


class DeviceConfigUpdate(StrictSchema):
    flow_threshold_lpm: float | None = Field(default=None, gt=0, le=100, allow_inf_nan=False)
    fault_limit_sec: int | None = Field(default=None, ge=1, le=86400)


class DeviceCreate(StrictSchema):
    id: DeviceId
    name: str = Field(min_length=1, max_length=120)
    device_key: str = Field(min_length=32, max_length=256)


class DeviceOut(ResponseSchema):
    id: DeviceId
    name: str
    is_active: bool
    current_state: DeviceState
    valve_open: bool
    flow_rate_lpm: float
    continuous_flow_sec: int
    flow_threshold_lpm: float
    fault_limit_sec: int
    last_seen_at: datetime | None


class SummaryOut(ResponseSchema):
    device_count: int
    online_devices: int
    fault_count: int
    normal_cycles: int
    water_dispensed_l: float
    estimated_water_saved_l: float


class HistoryOut(ResponseSchema):
    telemetry: list[dict[str, Any]]
    cycles: list[CycleOut]
    faults: list[FaultOut]
