from __future__ import annotations

import asyncio
import logging
import secrets
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Any

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from .config import settings
from .models import Base, Device, DeviceState, TelemetryLog
from .realtime import SocketConnection, hub
from .routers import analytics, control, devices, telemetry
from .schemas import ConfigUpdatedData, StateChangeData, TelemetryPacket

logger = logging.getLogger("water-tap")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")


def as_utc(value: datetime) -> datetime:
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def create_database(database_url: str):
    kwargs: dict[str, Any] = {}
    if database_url.startswith("sqlite"):
        kwargs["connect_args"] = {"check_same_thread": False}
        if database_url.endswith(":memory:"):
            kwargs["poolclass"] = StaticPool
    engine = create_engine(database_url, **kwargs)
    return engine, sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


def create_app(database_url: str | None = None) -> FastAPI:
    db_url = database_url or settings.database_url
    engine, session_factory = create_database(db_url)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        Base.metadata.create_all(bind=engine)
        with session_factory() as session:
            device = session.get(Device, "tap-node-01")
            if device is None:
                api_key = secrets.token_urlsafe(32)
                device = Device(
                    device_id="tap-node-01",
                    location_name="Public Drinking Water Tap - Node 01",
                    api_key=api_key,
                    fault_limit_sec=settings.default_fault_limit_sec,
                    min_flow_threshold=0.1,
                    calibration_factor=1.0,
                    valve_open=True,
                    current_state=DeviceState.IDLE,
                )
                session.add(device)
                session.commit()
                logger.info("Seeded device device_id=%s api_key=%s", device.device_id, api_key)
            else:
                logger.info("Seed device available device_id=%s", device.device_id)
        yield
        engine.dispose()

    app = FastAPI(
        title="Public Drinking Water Tap Leakage Isolation API",
        version="1.0.0",
        lifespan=lifespan,
    )
    app.state.engine = engine
    app.state.session_factory = session_factory
    app.state.now = lambda: datetime.now(timezone.utc)
    app.state.as_utc = as_utc
    app.state.heartbeat_timeout_sec = settings.heartbeat_timeout_sec

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.include_router(devices.router)
    app.include_router(telemetry.router)
    app.include_router(control.router)
    app.include_router(analytics.router)

    @app.get("/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    @app.websocket("/ws/devices/{device_id}")
    async def device_websocket(websocket: WebSocket, device_id: str) -> None:
        connection: SocketConnection | None = None
        keepalive_task: asyncio.Task[None] | None = None
        try:
            connection = await hub.connect(device_id, websocket)
            with session_factory() as session:
                device = session.get(Device, device_id)
                if device is None:
                    await connection.websocket.close(code=1008, reason="Unknown device.")
                    return

                latest = session.scalar(
                    select(TelemetryLog)
                    .where(TelemetryLog.device_id == device_id)
                    .order_by(TelemetryLog.recorded_at.desc(), TelemetryLog.id.desc())
                    .limit(1)
                )
                if latest is not None:
                    packet = TelemetryPacket.model_validate(latest)
                    await hub.send(
                        connection,
                        {"type": "TELEMETRY", "data": packet.model_dump(mode="json")},
                    )
                state = StateChangeData(
                    device_id=device.device_id,
                    state=DeviceState(device.current_state),
                    valve_open=device.valve_open,
                )
                config = ConfigUpdatedData(
                    device_id=device.device_id,
                    fault_limit_sec=device.fault_limit_sec,
                    min_flow_threshold=device.min_flow_threshold,
                    calibration_factor=device.calibration_factor,
                )
                await hub.send(connection, {"type": "STATE_CHANGE", "data": state.model_dump(mode="json")})
                await hub.send(connection, {"type": "CONFIG_UPDATED", "data": config.model_dump(mode="json")})

            async def keepalive() -> None:
                while True:
                    await asyncio.sleep(20)
                    await hub.send(connection, {"type": "PING"})

            keepalive_task = asyncio.create_task(keepalive())
            while True:
                message = await websocket.receive_json()
                if not isinstance(message, dict):
                    continue
                if message.get("type") == "PING":
                    await hub.send(connection, {"type": "PONG"})
        except WebSocketDisconnect:
            pass
        finally:
            if keepalive_task:
                keepalive_task.cancel()
            if connection:
                await hub.disconnect(device_id, connection)

    return app


app = create_app()
