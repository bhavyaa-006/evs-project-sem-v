from __future__ import annotations

from datetime import datetime, timezone
from enum import Enum
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def as_utc(value: datetime | str) -> datetime:
    parsed = value if isinstance(value, datetime) else datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


PositiveFloat = Annotated[float, Field(ge=0)]


class DeviceState(str, Enum):
    IDLE = "IDLE"
    FLOWING = "FLOWING"
    FAULT_LOCKED = "FAULT_LOCKED"


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True, use_enum_values=True)


class TelemetryPacket(ORMModel):
    device_id: str
    recorded_at: datetime = Field(default_factory=utc_now)
    state: DeviceState
    pulses_per_sec: PositiveFloat
    frequency_hz: PositiveFloat
    flow_rate_lpm: PositiveFloat
    session_litres: PositiveFloat
    lifetime_litres: PositiveFloat
    continuous_flow_sec: PositiveFloat
    valve_open: bool
    fault_limit_sec: PositiveFloat
    min_flow_threshold: PositiveFloat

    @field_validator("recorded_at", mode="before")
    @classmethod
    def normalize_recorded_at(cls, value: datetime | str) -> datetime:
        return as_utc(value)


class DeviceRead(ORMModel):
    device_id: str
    location_name: str
    state: DeviceState
    valve_open: bool
    fault_limit_sec: float
    min_flow_threshold: float
    calibration_factor: float
    last_seen: datetime | None
    online: bool

    @field_validator("last_seen", mode="before")
    @classmethod
    def normalize_last_seen(cls, value: datetime | None) -> datetime | None:
        return as_utc(value) if value is not None else None


class FaultEventCreate(BaseModel):
    triggered_at: datetime = Field(default_factory=utc_now)
    duration_sec: PositiveFloat | None = None
    water_dispensed_l: PositiveFloat | None = None
    water_saved_l: PositiveFloat | None = None

    @field_validator("triggered_at", mode="before")
    @classmethod
    def normalize_triggered_at(cls, value: datetime | str) -> datetime:
        return as_utc(value)


class FaultEventRead(ORMModel):
    id: int
    device_id: str
    triggered_at: datetime
    resolved_at: datetime | None
    duration_sec: float | None
    water_dispensed_l: float | None
    water_saved_l: float | None
    resolved_by: str | None

    @field_validator("triggered_at", "resolved_at", mode="before")
    @classmethod
    def normalize_fault_timestamps(cls, value: datetime | None) -> datetime | None:
        return as_utc(value) if value is not None else None


class ResetEventRequest(BaseModel):
    resolved_by: str = Field(default="ESP32", min_length=1, max_length=80)
    recorded_at: datetime = Field(default_factory=utc_now)

    @field_validator("recorded_at", mode="before")
    @classmethod
    def normalize_reset_time(cls, value: datetime | str) -> datetime:
        return as_utc(value)


class UsageCycleRead(ORMModel):
    id: int
    device_id: str
    started_at: datetime
    ended_at: datetime | None
    duration_sec: float | None
    volume_l: float | None
    flow_rate_lpm: float | None
    outcome: str
    is_fault: bool

    @field_validator("started_at", "ended_at", mode="before")
    @classmethod
    def normalize_cycle_timestamps(cls, value: datetime | None) -> datetime | None:
        return as_utc(value) if value is not None else None


class DeviceConfigUpdate(BaseModel):
    fault_limit_sec: float = Field(gt=0)
    min_flow_threshold: float = Field(ge=0)
    calibration_factor: float = Field(gt=0)


class ConfigUpdatedData(DeviceConfigUpdate):
    device_id: str


class CommandRead(ORMModel):
    command_id: int = Field(validation_alias="id")
    device_id: str
    command_type: str
    status: Literal["QUEUED", "DELIVERED", "ACKED"]
    created_at: datetime
    acked_at: datetime | None

    @field_validator("created_at", "acked_at", mode="before")
    @classmethod
    def normalize_command_timestamps(cls, value: datetime | None) -> datetime | None:
        return as_utc(value) if value is not None else None


class CommandPollItem(BaseModel):
    command_id: int
    command_type: str


class CommandPollResponse(BaseModel):
    device_id: str
    commands: list[CommandPollItem]


class CommandAckData(BaseModel):
    device_id: str
    command_id: int
    command_type: str
    status: Literal["ACKED"] = "ACKED"
    acked_at: datetime

    @field_validator("acked_at", mode="before")
    @classmethod
    def normalize_acked_at(cls, value: datetime | str) -> datetime:
        return as_utc(value)


class CommandAckRequest(BaseModel):
    command_type: str | None = None


class StateChangeData(BaseModel):
    device_id: str
    state: DeviceState
    valve_open: bool
    fault_event: FaultEventRead | None = None


class AnalyticsSummary(BaseModel):
    device_id: str
    live_flow_lpm: float | None
    session_volume_l: float | None
    lifetime_dispensed_l: float | None
    estimated_water_saved_l: float | None
    continuous_flow_sec: float | None
    fault_limit_sec: float


class TelemetryEnvelope(BaseModel):
    type: str = "TELEMETRY"
    data: TelemetryPacket


class StateChangeEnvelope(BaseModel):
    type: str = "STATE_CHANGE"
    data: StateChangeData


class CommandAckEnvelope(BaseModel):
    type: str = "COMMAND_ACK"
    data: CommandAckData


class ConfigUpdatedEnvelope(BaseModel):
    type: str = "CONFIG_UPDATED"
    data: ConfigUpdatedData


class KeepaliveEnvelope(BaseModel):
    type: str
