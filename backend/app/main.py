"""FastAPI application entry point for ClimaSafe."""

from contextlib import asynccontextmanager
from datetime import datetime, timezone
import httpx
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.risk import router as risk_router
from app.api.weather import router as weather_router
from app.core.config import MOROCCAN_CITIES, Settings, get_settings
from app.engines.risk_engine import RiskEngine
from app.services.weather_service import WeatherService


def create_app(
    settings: Settings | None = None,
    http_client: httpx.AsyncClient | None = None,
) -> FastAPI:
    """Construct and configure the FastAPI application instance."""
    resolved_settings = settings or get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        owns_client = http_client is None
        client = http_client or httpx.AsyncClient(
            timeout=httpx.Timeout(resolved_settings.weather_api_timeout_seconds)
        )
        app.state.settings = resolved_settings
        app.state.http_client = client
        app.state.weather_service = WeatherService(resolved_settings, client=client)
        app.state.risk_engine = RiskEngine(resolved_settings.risk_thresholds)
        try:
            yield
        finally:
            if owns_client:
                await client.aclose()

    application = FastAPI(
        title=resolved_settings.app_name,
        version=resolved_settings.app_version,
        description=(
            "Offline-first climate safety prototype backend for Morocco. "
            "Provides real Open-Meteo weather data and deterministic risk assessments."
        ),
        lifespan=lifespan,
    )

    application.add_middleware(
        CORSMiddleware,
        allow_origins=resolved_settings.cors_origins_list,
        allow_credentials=True,
        allow_methods=["GET", "OPTIONS"],
        allow_headers=["*"],
    )

    @application.get("/api/health", tags=["health"])
    async def health_check() -> dict[str, object]:
        """Confirm that the ClimaSafe backend API is operational."""
        return {
            "status": "ok",
            "service": resolved_settings.app_name,
            "version": resolved_settings.app_version,
            "environment": resolved_settings.environment,
            "supported_cities": len(MOROCCAN_CITIES),
            "timestamp": datetime.now(timezone.utc).isoformat(),
        }

    application.include_router(weather_router, prefix="/api")
    application.include_router(risk_router, prefix="/api")

    return application


app = create_app()
