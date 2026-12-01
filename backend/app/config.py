from __future__ import annotations

import json
import os
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parents[1] / ".env")

DEFAULT_ORIGINS = (
    "http://localhost:5173",
    "http://127.0.0.1:5173",
)


def parse_cors_origins(value: str | None) -> list[str]:
    if not value:
        return list(DEFAULT_ORIGINS)
    stripped = value.strip()
    if stripped.startswith("["):
        parsed = json.loads(stripped)
        if not isinstance(parsed, list) or not all(isinstance(item, str) for item in parsed):
            raise ValueError("CORS_ORIGINS must be a JSON string array or comma-separated origins.")
        return list(dict.fromkeys([*DEFAULT_ORIGINS, *parsed]))
    return list(dict.fromkeys([*DEFAULT_ORIGINS, *(item.strip() for item in stripped.split(",") if item.strip())]))


@dataclass(frozen=True)
class Settings:
    database_url: str
    cors_origins: list[str]
    default_fault_limit_sec: int
    heartbeat_timeout_sec: int

    @classmethod
    def from_env(cls) -> Settings:
        database_url = os.getenv("DATABASE_URL", "sqlite:///./water_tap.db")
        fault_limit = int(os.getenv("DEFAULT_FAULT_LIMIT_SEC", "300"))
        if fault_limit not in (10, 300):
            raise ValueError("DEFAULT_FAULT_LIMIT_SEC must be 10 or 300.")
        return cls(
            database_url=database_url,
            cors_origins=parse_cors_origins(os.getenv("CORS_ORIGINS")),
            default_fault_limit_sec=fault_limit,
            heartbeat_timeout_sec=int(os.getenv("HEARTBEAT_TIMEOUT_SEC", "90")),
        )


settings = Settings.from_env()
