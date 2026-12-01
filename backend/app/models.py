from __future__ import annotations

from datetime import datetime, timezone
from enum import Enum

from sqlalchemy import Boolean, DateTime, Enum as SAEnum, Float, ForeignKey, Integer, String
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


class DeviceState(str, Enum):
    IDLE = "IDLE"
    FLOWING = "FLOWING"
    FAULT_LOCKED = "FAULT_LOCKED"


class CommandStatus(str, Enum):
    QUEUED = "QUEUED"
    DELIVERED = "DELIVERED"
    ACKED = "ACKED"


class Base(DeclarativeBase):
    pass


class Device(Base):
    __tablename__ = "devices"

    device_id: Mapped[str] = mapped_column(String(100), primary_key=True)
    location_name: Mapped[str] = mapped_column(String(240), nullable=False)
    api_key: Mapped[str] = mapped_column(String(128), unique=True, nullable=False)
    current_state: Mapped[DeviceState] = mapped_column(
        SAEnum(DeviceState, native_enum=False, values_callable=lambda enum: [item.value for item in enum]),
        nullable=False,
        default=DeviceState.IDLE,
    )
    valve_open: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    fault_limit_sec: Mapped[float] = mapped_column(Float, nullable=False, default=300)
    min_flow_threshold: Mapped[float] = mapped_column(Float, nullable=False, default=0.1)
    calibration_factor: Mapped[float] = mapped_column(Float, nullable=False, default=1.0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False)
    last_seen: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    telemetry: Mapped[list[TelemetryLog]] = relationship(
        back_populates="device", cascade="all, delete-orphan", order_by="TelemetryLog.recorded_at"
    )
    faults: Mapped[list[FaultEvent]] = relationship(
        back_populates="device", cascade="all, delete-orphan", order_by="FaultEvent.triggered_at"
    )
    cycles: Mapped[list[UsageCycle]] = relationship(
        back_populates="device", cascade="all, delete-orphan", order_by="UsageCycle.started_at"
    )
    commands: Mapped[list[DeviceCommand]] = relationship(
        back_populates="device", cascade="all, delete-orphan", order_by="DeviceCommand.id"
    )

    @property
    def state(self) -> DeviceState:
        return DeviceState(self.current_state)

    @property
    def online(self) -> bool:
        if self.last_seen is None:
            return False
        last_seen = self.last_seen.replace(tzinfo=timezone.utc) if self.last_seen.tzinfo is None else self.last_seen
        return (utc_now() - last_seen).total_seconds() <= 90


class TelemetryLog(Base):
    __tablename__ = "telemetry_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    device_id: Mapped[str] = mapped_column(ForeignKey("devices.device_id"), index=True, nullable=False)
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, index=True, nullable=False)
    state: Mapped[DeviceState] = mapped_column(
        SAEnum(DeviceState, native_enum=False, values_callable=lambda enum: [item.value for item in enum]),
        nullable=False,
    )
    pulses_per_sec: Mapped[float] = mapped_column(Float, nullable=False)
    frequency_hz: Mapped[float] = mapped_column(Float, nullable=False)
    flow_rate_lpm: Mapped[float] = mapped_column(Float, nullable=False)
    session_litres: Mapped[float] = mapped_column(Float, nullable=False)
    lifetime_litres: Mapped[float] = mapped_column(Float, nullable=False)
    continuous_flow_sec: Mapped[float] = mapped_column(Float, nullable=False)
    valve_open: Mapped[bool] = mapped_column(Boolean, nullable=False)
    fault_limit_sec: Mapped[float] = mapped_column(Float, nullable=False)
    min_flow_threshold: Mapped[float] = mapped_column(Float, nullable=False)

    device: Mapped[Device] = relationship(back_populates="telemetry")


class FaultEvent(Base):
    __tablename__ = "fault_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    device_id: Mapped[str] = mapped_column(ForeignKey("devices.device_id"), index=True, nullable=False)
    triggered_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    duration_sec: Mapped[float | None] = mapped_column(Float, nullable=True)
    water_dispensed_l: Mapped[float | None] = mapped_column(Float, nullable=True)
    water_saved_l: Mapped[float | None] = mapped_column(Float, nullable=True)
    resolved_by: Mapped[str | None] = mapped_column(String(80), nullable=True)

    device: Mapped[Device] = relationship(back_populates="faults")


class UsageCycle(Base):
    __tablename__ = "usage_cycles"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    device_id: Mapped[str] = mapped_column(ForeignKey("devices.device_id"), index=True, nullable=False)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    duration_sec: Mapped[float | None] = mapped_column(Float, nullable=True)
    volume_l: Mapped[float | None] = mapped_column(Float, nullable=True)
    flow_rate_lpm: Mapped[float | None] = mapped_column(Float, nullable=True)
    outcome: Mapped[str] = mapped_column(String(80), nullable=False, default="Normal use")
    is_fault: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)

    device: Mapped[Device] = relationship(back_populates="cycles")


class DeviceCommand(Base):
    __tablename__ = "device_commands"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    device_id: Mapped[str] = mapped_column(ForeignKey("devices.device_id"), index=True, nullable=False)
    command_type: Mapped[str] = mapped_column(String(48), nullable=False)
    status: Mapped[CommandStatus] = mapped_column(
        SAEnum(CommandStatus, native_enum=False, values_callable=lambda enum: [item.value for item in enum]),
        nullable=False,
        default=CommandStatus.QUEUED,
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False)
    delivered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    acked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    device: Mapped[Device] = relationship(back_populates="commands")
