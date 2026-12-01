from datetime import UTC, datetime
from uuid import uuid4

from sqlalchemy import (
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.types import JSON

from app.database import Base


def utc_now() -> datetime:
    return datetime.now(UTC)


class Device(Base):
    __tablename__ = "devices"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(120), default="Public water tap")
    api_key_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    current_state: Mapped[str] = mapped_column(String(24), default="IDLE", nullable=False)
    valve_open: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    flow_rate_lpm: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    continuous_flow_sec: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    flow_threshold_lpm: Mapped[float] = mapped_column(Float, default=0.25, nullable=False)
    fault_limit_sec: Mapped[int] = mapped_column(Integer, default=300, nullable=False)
    last_seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, onupdate=utc_now, nullable=False
    )

    telemetry: Mapped[list["TelemetryLog"]] = relationship(back_populates="device")
    usage_cycles: Mapped[list["UsageCycle"]] = relationship(back_populates="device")
    faults: Mapped[list["FaultEvent"]] = relationship(back_populates="device")
    commands: Mapped[list["PendingCommand"]] = relationship(back_populates="device")


class TelemetryLog(Base):
    __tablename__ = "telemetry_logs"
    __table_args__ = (Index("ix_telemetry_device_recorded", "device_id", "recorded_at"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    device_id: Mapped[str] = mapped_column(ForeignKey("devices.id", ondelete="CASCADE"), nullable=False)
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False)
    flow_rate_lpm: Mapped[float] = mapped_column(Float, nullable=False)
    continuous_flow_sec: Mapped[int] = mapped_column(Integer, nullable=False)
    valve_open: Mapped[bool] = mapped_column(Boolean, nullable=False)
    state: Mapped[str] = mapped_column(String(24), nullable=False)
    session_volume_l: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)

    device: Mapped[Device] = relationship(back_populates="telemetry")


class UsageCycle(Base):
    __tablename__ = "usage_cycles"
    __table_args__ = (Index("ix_cycles_device_started", "device_id", "started_at"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    device_id: Mapped[str] = mapped_column(ForeignKey("devices.id", ondelete="CASCADE"), nullable=False)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    ended_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False)
    duration_sec: Mapped[int] = mapped_column(Integer, nullable=False)
    volume_l: Mapped[float] = mapped_column(Float, nullable=False)
    result: Mapped[str] = mapped_column(String(24), default="NORMAL_USE", nullable=False)

    device: Mapped[Device] = relationship(back_populates="usage_cycles")


class FaultEvent(Base):
    __tablename__ = "fault_events"
    __table_args__ = (Index("ix_faults_device_occurred", "device_id", "occurred_at"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    device_id: Mapped[str] = mapped_column(ForeignKey("devices.id", ondelete="CASCADE"), nullable=False)
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False)
    cleared_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    fault_type: Mapped[str] = mapped_column(String(40), default="CONTINUOUS_FLOW", nullable=False)
    flow_rate_lpm: Mapped[float] = mapped_column(Float, nullable=False)
    continuous_flow_sec: Mapped[int] = mapped_column(Integer, nullable=False)
    estimated_saved_l: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    details: Mapped[str | None] = mapped_column(Text)

    device: Mapped[Device] = relationship(back_populates="faults")


class PendingCommand(Base):
    __tablename__ = "pending_commands"
    __table_args__ = (Index("ix_commands_device_status_created", "device_id", "status", "created_at"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    device_id: Mapped[str] = mapped_column(ForeignKey("devices.id", ondelete="CASCADE"), nullable=False)
    command: Mapped[str] = mapped_column(String(24), nullable=False)
    payload: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="PENDING", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now, nullable=False)
    delivered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    acknowledged_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    attempts: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    result_message: Mapped[str | None] = mapped_column(Text)

    device: Mapped[Device] = relationship(back_populates="commands")
