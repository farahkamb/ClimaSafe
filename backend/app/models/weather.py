"""Pydantic schemas for Open-Meteo validation and weather API responses."""

from datetime import datetime
from typing import Literal
from pydantic import BaseModel, model_validator


class CityMetadata(BaseModel):
    """City metadata returned alongside weather and risk responses."""

    slug: str
    name: str
    region: str
    latitude: float
    longitude: float


class OpenMeteoCurrentRaw(BaseModel):
    """Validated current-weather block from Open-Meteo."""

    time: str
    temperature_2m: float
    apparent_temperature: float | None = None
    precipitation: float
    wind_speed_10m: float
    weather_code: int
    relative_humidity_2m: float | None = None


class OpenMeteoHourlyRaw(BaseModel):
    """Validated hourly forecast arrays from Open-Meteo."""

    time: list[str]
    temperature_2m: list[float]
    apparent_temperature: list[float | None] | None = None
    precipitation: list[float]
    wind_speed_10m: list[float]
    weather_code: list[int]

    @model_validator(mode="after")
    def check_matching_lengths(self) -> "OpenMeteoHourlyRaw":
        """Ensure all hourly series arrays share the same length as time."""
        expected = len(self.time)
        series = [
            self.temperature_2m,
            self.precipitation,
            self.wind_speed_10m,
            self.weather_code,
        ]
        if self.apparent_temperature is not None:
            series.append(self.apparent_temperature)
        if any(len(arr) != expected for arr in series):
            raise ValueError("Mismatched array lengths in Open-Meteo hourly forecast payload.")
        return self


class OpenMeteoDailyRaw(BaseModel):
    """Validated daily forecast arrays from Open-Meteo."""

    time: list[str]
    weather_code: list[int]
    temperature_2m_max: list[float]
    temperature_2m_min: list[float]
    precipitation_sum: list[float]
    wind_speed_10m_max: list[float]

    @model_validator(mode="after")
    def check_matching_lengths(self) -> "OpenMeteoDailyRaw":
        """Ensure all daily series arrays share the same length as time."""
        expected = len(self.time)
        series = [
            self.weather_code,
            self.temperature_2m_max,
            self.temperature_2m_min,
            self.precipitation_sum,
            self.wind_speed_10m_max,
        ]
        if any(len(arr) != expected for arr in series):
            raise ValueError("Mismatched array lengths in Open-Meteo daily forecast payload.")
        return self


class OpenMeteoRawResponse(BaseModel):
    """Top-level validated Open-Meteo forecast API response."""

    latitude: float
    longitude: float
    timezone: str
    current: OpenMeteoCurrentRaw
    hourly: OpenMeteoHourlyRaw | None = None
    daily: OpenMeteoDailyRaw | None = None


class CurrentWeather(BaseModel):
    """Normalized current weather observation."""

    temperature_c: float
    apparent_temperature_c: float | None = None
    precipitation_mm: float
    wind_speed_kmh: float
    relative_humidity_percent: float | None = None
    weather_code: int
    condition: str
    observed_at: str


class HourlyForecastPoint(BaseModel):
    """Single hourly forecast entry."""

    time: str
    temperature_c: float
    apparent_temperature_c: float | None = None
    precipitation_mm: float
    wind_speed_kmh: float
    weather_code: int
    condition: str


class DailyForecastPoint(BaseModel):
    """Single daily forecast summary entry."""

    date: str
    temperature_max_c: float
    temperature_min_c: float
    precipitation_sum_mm: float
    wind_speed_max_kmh: float
    weather_code: int
    condition: str


class WeatherResponse(BaseModel):
    """Public response model for GET /api/weather/{city}."""

    city: CityMetadata
    current: CurrentWeather
    hourly: list[HourlyForecastPoint]
    daily: list[DailyForecastPoint]
    timezone: str
    source: Literal["open-meteo"] = "open-meteo"
    is_mock: Literal[False] = False
    retrieved_at: datetime
