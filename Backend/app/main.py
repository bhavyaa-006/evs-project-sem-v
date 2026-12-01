import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text

from app.auth import hash_device_key
from app.config import get_settings
from app.database import Base, SessionLocal, engine
from app.models import Device
from app.routers import analytics, control, telemetry

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(_: FastAPI):
    Base.metadata.create_all(bind=engine)
    settings = get_settings()
    if settings.bootstrap_device_id and settings.bootstrap_device_key:
        with SessionLocal() as db:
            device = db.get(Device, settings.bootstrap_device_id)
            if device is None:
                db.add(
                    Device(
                        id=settings.bootstrap_device_id,
                        name="Bootstrap water tap",
                        api_key_hash=hash_device_key(
                            settings.bootstrap_device_key.get_secret_value()
                        ),
                    )
                )
                db.commit()
    yield


app = FastAPI(title=get_settings().app_name, version="1.0.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=get_settings().cors_origins,
    allow_credentials=bool(get_settings().cors_origins),
    allow_methods=["GET", "POST", "PATCH", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Device-ID", "X-Device-Key"],
)


@app.get("/health", tags=["health"])
def health():
    with engine.connect() as connection:
        connection.execute(text("SELECT 1"))
    return {"status": "ok"}


@app.exception_handler(Exception)
async def unexpected_error_handler(request: Request, exc: Exception):
    logger.exception("Unhandled API error for %s", request.url.path, exc_info=exc)
    return JSONResponse(status_code=500, content={"detail": "Internal server error"})


prefix = get_settings().api_prefix

app.include_router(telemetry.router, prefix=prefix)
app.include_router(control.router, prefix=prefix)
app.include_router(analytics.router, prefix=prefix)
