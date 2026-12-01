from datetime import UTC, datetime

from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from app.database import Base
from app.models import Device, FaultEvent, UsageCycle
from app.schemas import TelemetryIn
from app.services.device_service import record_telemetry


def create_session():
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    return Session(engine)


def test_fault_threshold_latches_closed_until_reset():
    with create_session() as db:
        device = Device(
            id="tap-1",
            name="Tap",
            api_key_hash="a" * 64,
            fault_limit_sec=10,
        )
        db.add(device)
        db.flush()

        record_telemetry(
            db,
            device,
            TelemetryIn(flow_rate_lpm=0.3, continuous_flow_sec=10, valve_open=True),
        )
        assert device.current_state == "FAULT_LOCKED"
        assert device.valve_open is False
        assert len(db.scalars(select(FaultEvent)).all()) == 1

        record_telemetry(
            db,
            device,
            TelemetryIn(
                flow_rate_lpm=0,
                continuous_flow_sec=0,
                valve_open=True,
            ),
        )
        assert device.current_state == "FAULT_LOCKED"
        assert device.valve_open is False
        assert len(db.scalars(select(FaultEvent)).all()) == 1

        record_telemetry(
            db,
            device,
            TelemetryIn(
                flow_rate_lpm=0,
                continuous_flow_sec=0,
                valve_open=True,
                manual_reset=True,
            ),
        )
        assert device.current_state == "IDLE"
        assert device.valve_open is True
        assert db.scalar(select(FaultEvent)).cleared_at is not None
        assert len(db.scalars(select(FaultEvent)).all()) == 1


def test_clean_stop_records_normal_usage_cycle():
    with create_session() as db:
        device = Device(id="tap-2", name="Tap", api_key_hash="b" * 64)
        db.add(device)
        db.flush()
        started = datetime(2026, 1, 1, tzinfo=UTC)

        record_telemetry(
            db,
            device,
            TelemetryIn(
                flow_rate_lpm=1.2,
                continuous_flow_sec=4,
                valve_open=True,
                session_volume_l=0.08,
                recorded_at=started,
            ),
        )
        record_telemetry(
            db,
            device,
            TelemetryIn(
                flow_rate_lpm=0,
                continuous_flow_sec=0,
                valve_open=True,
                session_volume_l=0.08,
                recorded_at=started.replace(second=5),
            ),
        )
        cycle = db.scalar(select(UsageCycle))
        assert cycle is not None
        assert cycle.result == "NORMAL_USE"
        assert cycle.duration_sec == 4
        assert cycle.volume_l == 0.08
