from functools import lru_cache

from pydantic import Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    app_name: str = "Public Drinking Water Tap Leakage Isolation API"
    environment: str = "development"
    api_prefix: str = "/api/v1"
    database_url: str = "sqlite:///./water_tap.db"
    admin_token: SecretStr = SecretStr("change-me-before-deploying")
    bootstrap_device_id: str | None = None
    bootstrap_device_key: SecretStr | None = None
    cors_origins: list[str] = Field(default_factory=list)
    estimated_post_fault_flow_lpm: float = Field(default=5.0, gt=0)
    estimated_unattended_minutes: float = Field(default=30.0, gt=0)
    command_lease_seconds: int = Field(default=60, ge=5, le=3600)

    @model_validator(mode="after")
    def validate_deployment_settings(self):
        if bool(self.bootstrap_device_id) != bool(self.bootstrap_device_key):
            raise ValueError("BOOTSTRAP_DEVICE_ID and BOOTSTRAP_DEVICE_KEY must be configured together")
        if self.bootstrap_device_key and len(self.bootstrap_device_key.get_secret_value()) < 32:
            raise ValueError("BOOTSTRAP_DEVICE_KEY must be at least 32 characters")
        if self.environment.lower() != "development":
            admin_token = self.admin_token.get_secret_value()
            if len(admin_token) < 32 or admin_token == "change-me-before-deploying":
                raise ValueError("ADMIN_TOKEN must be at least 32 characters outside development")
            if self.database_url.startswith("sqlite"):
                raise ValueError("PostgreSQL is required outside development")
        if "*" in self.cors_origins:
            raise ValueError("CORS_ORIGINS must not contain a wildcard")
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()
