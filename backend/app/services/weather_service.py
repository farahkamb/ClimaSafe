"""Open-Meteo weather integration service isolated from FastAPI route handlers."""

import asyncio
from datetime import datetime, timezone
import time
import httpx
from pydantic import ValidationError

from app.core.config import CityConfig, Settings, resolve_city
from app.models.weather import (
    CityMetadata,
    CurrentWeather,
    DailyForecastPoint,
    HourlyForecastPoint,
    OpenMeteoRawResponse,
    WeatherResponse,
)

WMO_WEATHER_CODES: dict[int, str] = {
    0: "Clear sky",
    1: "Mainly clear",
    2: "Partly cloudy",
    3: "Overcast",
    45: "Fog",
    48: "Depositing rime fog",
    51: "Light drizzle",
    53: "Moderate drizzle",
    55: "Dense drizzle",
    56: "Light freezing drizzle",
    57: "Dense freezing drizzle",
    61: "Slight rain",
    63: "Moderate rain",
    65: "Heavy rain",
    66: "Light freezing rain",
    67: "Heavy freezing rain",
    71: "Slight snowfall",
    73: "Moderate snowfall",
    75: "Heavy snowfall",
    77: "Snow grains",
    80: "Slight rain showers",
    81: "Moderate rain showers",
    82: "Violent rain showers",
    85: "Slight snow showers",
    86: "Heavy snow showers",
    95: "Thunderstorm",
    96: "Thunderstorm with slight hail",
    99: "Thunderstorm with heavy hail",
}


def describe_weather_code(code: int) -> str:
    """Translate a WMO weather code into a concise English weather description."""
    return WMO_WEATHER_CODES.get(code, f"Weather code {code}")


class CityNotFoundError(Exception):
    """Raised when a requested city is not in the supported Moroccan city registry."""

    def __init__(self, city_query: str) -> None:
        self.city_query = city_query
        super().__init__(f"Unsupported city '{city_query}'.")


class WeatherServiceError(Exception):
    """Raised when upstream Open-Meteo data cannot be fetched or validated."""

    def __init__(self, message: str, status_code: int = 502) -> None:
        self.message = message
        self.status_code = status_code
        super().__init__(message)


class WeatherService:
    """Fetches and validates live weather forecasts from Open-Meteo."""

    def __init__(
        self,
        settings: Settings,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        self.settings = settings
        self._external_client = client
        self._cache: dict[str, tuple[float, WeatherResponse]] = {}
        self._city_locks: dict[str, asyncio.Lock] = {}

    def clear_cache(self) -> None:
        """Clear all cached weather responses."""
        self._cache.clear()

    def _get_cached_weather(self, city_slug: str) -> WeatherResponse | None:
        ttl = self.settings.weather_cache_ttl_seconds
        if ttl <= 0:
            return None
        cached = self._cache.get(city_slug)
        if cached is None:
            return None
        cached_at, cached_response = cached
        if (time.monotonic() - cached_at) < ttl:
            return cached_response
        return None

    @staticmethod
    def _to_city_metadata(city: CityConfig) -> CityMetadata:
        return CityMetadata(
            slug=city.slug,
            name=city.name,
            region=city.region,
            latitude=city.latitude,
            longitude=city.longitude,
        )

    def _build_query_params(self, city: CityConfig) -> dict[str, str | float | int]:
        return {
            "latitude": city.latitude,
            "longitude": city.longitude,
            "current": (
                "temperature_2m,apparent_temperature,precipitation,"
                "wind_speed_10m,weather_code,relative_humidity_2m"
            ),
            "hourly": (
                "temperature_2m,apparent_temperature,precipitation,"
                "wind_speed_10m,weather_code"
            ),
            "daily": (
                "weather_code,temperature_2m_max,temperature_2m_min,"
                "precipitation_sum,wind_speed_10m_max"
            ),
            "temperature_unit": "celsius",
            "wind_speed_unit": "kmh",
            "precipitation_unit": "mm",
            "timezone": "Africa/Casablanca",
            "forecast_days": 5,
        }

    async def _fetch_open_meteo_payload(self, city: CityConfig) -> dict:
        params = self._build_query_params(city)
        timeout = httpx.Timeout(self.settings.weather_api_timeout_seconds)

        try:
            if self._external_client is not None:
                response = await self._external_client.get(
                    self.settings.open_meteo_base_url,
                    params=params,
                    timeout=timeout,
                )
            else:
                async with httpx.AsyncClient(timeout=timeout) as client:
                    response = await client.get(
                        self.settings.open_meteo_base_url,
                        params=params,
                    )
        except httpx.TimeoutException as exc:
            raise WeatherServiceError(
                f"Timed out fetching weather data for {city.name} from Open-Meteo.",
                status_code=504,
            ) from exc
        except httpx.RequestError as exc:
            raise WeatherServiceError(
                f"Network error contacting Open-Meteo for {city.name}: {exc}",
                status_code=503,
            ) from exc

        if response.status_code != 200:
            raise WeatherServiceError(
                f"Open-Meteo returned HTTP {response.status_code} for {city.name}.",
                status_code=502,
            )

        try:
            payload = response.json()
        except ValueError as exc:
            raise WeatherServiceError(
                f"Invalid JSON returned by Open-Meteo for {city.name}.",
                status_code=502,
            ) from exc

        if not isinstance(payload, dict):
            raise WeatherServiceError(
                f"Unexpected Open-Meteo payload type for {city.name}.",
                status_code=502,
            )
        return payload

    @staticmethod
    def _transform_response(
        city: CityConfig,
        raw: OpenMeteoRawResponse,
    ) -> WeatherResponse:
        current = CurrentWeather(
            temperature_c=raw.current.temperature_2m,
            apparent_temperature_c=raw.current.apparent_temperature,
            precipitation_mm=raw.current.precipitation,
            wind_speed_kmh=raw.current.wind_speed_10m,
            relative_humidity_percent=raw.current.relative_humidity_2m,
            weather_code=raw.current.weather_code,
            condition=describe_weather_code(raw.current.weather_code),
            observed_at=raw.current.time,
        )

        hourly_points: list[HourlyForecastPoint] = []
        if raw.hourly is not None and raw.hourly.time:
            current_hour_key = raw.current.time[:13]
            start_idx = next(
                (i for i, ts in enumerate(raw.hourly.time) if ts[:13] >= current_hour_key),
                0,
            )
            end_idx = min(start_idx + 24, len(raw.hourly.time))
            apparent_series = raw.hourly.apparent_temperature
            for i in range(start_idx, end_idx):
                code = raw.hourly.weather_code[i]
                hourly_points.append(
                    HourlyForecastPoint(
                        time=raw.hourly.time[i],
                        temperature_c=raw.hourly.temperature_2m[i],
                        apparent_temperature_c=(
                            apparent_series[i] if apparent_series is not None else None
                        ),
                        precipitation_mm=raw.hourly.precipitation[i],
                        wind_speed_kmh=raw.hourly.wind_speed_10m[i],
                        weather_code=code,
                        condition=describe_weather_code(code),
                    )
                )

        daily_points: list[DailyForecastPoint] = []
        if raw.daily is not None:
            for i, day_str in enumerate(raw.daily.time):
                code = raw.daily.weather_code[i]
                daily_points.append(
                    DailyForecastPoint(
                        date=day_str,
                        temperature_max_c=raw.daily.temperature_2m_max[i],
                        temperature_min_c=raw.daily.temperature_2m_min[i],
                        precipitation_sum_mm=raw.daily.precipitation_sum[i],
                        wind_speed_max_kmh=raw.daily.wind_speed_10m_max[i],
                        weather_code=code,
                        condition=describe_weather_code(code),
                    )
                )

        return WeatherResponse(
            city=WeatherService._to_city_metadata(city),
            current=current,
            hourly=hourly_points,
            daily=daily_points,
            timezone=raw.timezone,
            retrieved_at=datetime.now(timezone.utc),
        )

    async def get_weather_for_city(
        self,
        city_query: str,
        *,
        bypass_cache: bool = False,
    ) -> WeatherResponse:
        """Retrieve validated live weather data for a supported Moroccan city."""
        city = resolve_city(city_query)
        if city is None:
            raise CityNotFoundError(city_query)

        if not bypass_cache:
            cached_response = self._get_cached_weather(city.slug)
            if cached_response is not None:
                return cached_response

        lock = self._city_locks.setdefault(city.slug, asyncio.Lock())
        async with lock:
            if not bypass_cache:
                cached_response = self._get_cached_weather(city.slug)
                if cached_response is not None:
                    return cached_response

            payload = await self._fetch_open_meteo_payload(city)
            try:
                validated_raw = OpenMeteoRawResponse.model_validate(payload)
            except ValidationError as exc:
                raise WeatherServiceError(
                    f"Invalid Open-Meteo response structure for {city.name}: {exc.errors()[0]['msg']}",
                    status_code=502,
                ) from exc

            weather_response = self._transform_response(city, validated_raw)
            if self.settings.weather_cache_ttl_seconds > 0:
                self._cache[city.slug] = (time.monotonic(), weather_response)
            return weather_response
