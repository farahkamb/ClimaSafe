"""Centralized backend configuration, Moroccan city registry, and risk thresholds."""

from functools import lru_cache
import unicodedata
from pydantic import BaseModel, Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class CityConfig(BaseModel):
    """Geographic metadata for a supported Moroccan city."""

    slug: str
    name: str
    region: str
    latitude: float
    longitude: float


MOROCCAN_CITIES: dict[str, CityConfig] = {
    "rabat": CityConfig(
        slug="rabat",
        name="Rabat",
        region="Rabat-Salé-Kénitra",
        latitude=34.0209,
        longitude=-6.8416,
    ),
    "casablanca": CityConfig(
        slug="casablanca",
        name="Casablanca",
        region="Casablanca-Settat",
        latitude=33.5731,
        longitude=-7.5898,
    ),
    "marrakech": CityConfig(
        slug="marrakech",
        name="Marrakech",
        region="Marrakech-Safi",
        latitude=31.6295,
        longitude=-7.9811,
    ),
    "fes": CityConfig(
        slug="fes",
        name="Fes",
        region="Fès-Meknès",
        latitude=34.0181,
        longitude=-5.0078,
    ),
    "tangier": CityConfig(
        slug="tangier",
        name="Tangier",
        region="Tanger-Tétouan-Al Hoceïma",
        latitude=35.7595,
        longitude=-5.8340,
    ),
    "agadir": CityConfig(
        slug="agadir",
        name="Agadir",
        region="Souss-Massa",
        latitude=30.4278,
        longitude=-9.5981,
    ),
    "ifrane": CityConfig(
        slug="ifrane",
        name="Ifrane",
        region="Fès-Meknès",
        latitude=33.5228,
        longitude=-5.1110,
    ),
    "oujda": CityConfig(
        slug="oujda",
        name="Oujda",
        region="Oriental",
        latitude=34.6814,
        longitude=-1.9086,
    ),
    "errachidia": CityConfig(
        slug="errachidia",
        name="Errachidia",
        region="Drâa-Tafilalet",
        latitude=31.9314,
        longitude=-4.4266,
    ),
    "laayoune": CityConfig(
        slug="laayoune",
        name="Laayoune",
        region="Laâyoune-Sakia El Hamra",
        latitude=27.1536,
        longitude=-13.2033,
    ),
}

CITY_ALIASES: dict[str, str] = {
    "fez": "fes",
    "tanger": "tangier",
    "marrakesh": "marrakech",
}


def resolve_city(city_query: str) -> CityConfig | None:
    """Resolve a city slug, display name, or common alias case-insensitively."""
    normalized = unicodedata.normalize("NFKD", city_query.strip())
    ascii_slug = "".join(ch for ch in normalized if not unicodedata.combining(ch)).lower()
    canonical_slug = CITY_ALIASES.get(ascii_slug, ascii_slug)
    return MOROCCAN_CITIES.get(canonical_slug)


class RiskThresholds(BaseModel):
    """Configurable deterministic thresholds for climate risk evaluation."""

    wind_moderate_kmh: float = 50.0
    wind_high_kmh: float = 70.0
    rain_moderate_mm: float = 20.0
    rain_high_mm: float = 50.0
    heat_moderate_c: float = 38.0
    heat_high_c: float = 43.0
    frost_moderate_max_c: float = 2.0
    frost_high_below_c: float = 0.0


class Settings(BaseSettings):
    """Application settings loaded from environment variables."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "ClimaSafe API"
    app_version: str = "0.1.0"
    environment: str = "development"
    host: str = "0.0.0.0"
    port: int = 8000
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    open_meteo_base_url: str = "https://api.open-meteo.com/v1/forecast"
    weather_api_timeout_seconds: float = Field(default=10.0, gt=0.0)
    weather_cache_ttl_seconds: int = Field(default=120, ge=0)

    risk_wind_moderate_kmh: float = 50.0
    risk_wind_high_kmh: float = 70.0
    risk_rain_moderate_mm: float = 20.0
    risk_rain_high_mm: float = 50.0
    risk_heat_moderate_c: float = 38.0
    risk_heat_high_c: float = 43.0
    risk_frost_moderate_max_c: float = 2.0
    risk_frost_high_below_c: float = 0.0

    @property
    def cors_origins_list(self) -> list[str]:
        """Parse comma-separated CORS origins into a clean list."""
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def risk_thresholds(self) -> RiskThresholds:
        """Build RiskThresholds from configured environment settings."""
        return RiskThresholds(
            wind_moderate_kmh=self.risk_wind_moderate_kmh,
            wind_high_kmh=self.risk_wind_high_kmh,
            rain_moderate_mm=self.risk_rain_moderate_mm,
            rain_high_mm=self.risk_rain_high_mm,
            heat_moderate_c=self.risk_heat_moderate_c,
            heat_high_c=self.risk_heat_high_c,
            frost_moderate_max_c=self.risk_frost_moderate_max_c,
            frost_high_below_c=self.risk_frost_high_below_c,
        )


@lru_cache
def get_settings() -> Settings:
    """Return cached application settings instance."""
    return Settings()
