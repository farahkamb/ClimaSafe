"""Deterministic climate risk engine using configurable prototype thresholds."""

from datetime import datetime, timezone
import math

from app.core.config import RiskThresholds
from app.models.risk import (
    CityRiskResponse,
    RiskItem,
    RiskLevel,
    RiskThresholdSpec,
    RiskType,
)
from app.models.weather import CityMetadata, CurrentWeather, WeatherResponse

PROTOTYPE_DISCLAIMER = (
    "Experimental prototype thresholds, not official Moroccan warning thresholds. "
    "ClimaSafe is not an official emergency alert system."
)

RISK_SEVERITY_ORDER: dict[RiskLevel, int] = {
    "low": 0,
    "moderate": 1,
    "high": 2,
}


class RiskEngine:
    """Calculates deterministic Wind, Rain, Heat, and Frost risk levels."""

    def __init__(self, thresholds: RiskThresholds | None = None) -> None:
        self.thresholds = thresholds or RiskThresholds()

    @staticmethod
    def _classify_upper_threshold(
        value: float,
        moderate_min: float,
        high_min: float,
    ) -> RiskLevel:
        """Classify risks where higher measured values correspond to higher risk."""
        if value >= high_min:
            return "high"
        if value >= moderate_min:
            return "moderate"
        return "low"

    def _classify_frost(self, temperature_c: float) -> RiskLevel:
        """Classify frost risk where lower temperatures correspond to higher risk."""
        if temperature_c < self.thresholds.frost_high_below_c:
            return "high"
        if temperature_c <= self.thresholds.frost_moderate_max_c:
            return "moderate"
        return "low"

    @staticmethod
    def _preserves_threshold_order(
        candidate: float,
        value: float,
        thresholds: tuple[float, ...],
    ) -> bool:
        """Verify that formatted rounding preserves comparisons against all thresholds."""
        return all(
            (candidate < threshold) == (value < threshold)
            and (candidate > threshold) == (value > threshold)
            and (candidate == threshold) == (value == threshold)
            for threshold in thresholds
        )

    @classmethod
    def _format_value(
        cls,
        value: float,
        thresholds: tuple[float, ...] = (),
    ) -> str:
        """Format a measurement or threshold without contradicting risk boundaries."""
        if not math.isfinite(value):
            return str(value)

        normalized = 0.0 if value == 0.0 else value
        for decimals in range(1, 10):
            formatted = f"{normalized:.{decimals}f}"
            candidate = float(formatted)
            if not thresholds:
                if abs(candidate - normalized) < 1e-9:
                    return formatted
                continue
            if decimals == 1 and abs(candidate - normalized) >= 1e-9:
                continue
            if cls._preserves_threshold_order(candidate, normalized, thresholds):
                return formatted

        return str(normalized)

    def _build_upper_risk_item(
        self,
        *,
        risk_type: RiskType,
        label: str,
        value: float,
        unit: str,
        moderate_min: float,
        high_min: float,
        timestamp: datetime,
    ) -> RiskItem:
        """Evaluate an upper-bounded risk type and construct its RiskItem."""
        level = self._classify_upper_threshold(value, moderate_min, high_min)
        formatted_value = self._format_value(value, (moderate_min, high_min))
        formatted_mod = self._format_value(moderate_min)
        formatted_high = self._format_value(high_min)

        if level == "high":
            explanation = (
                f"{label} is {formatted_value} {unit}, meeting or exceeding the high-risk "
                f"prototype threshold of {formatted_high} {unit}."
            )
        elif level == "moderate":
            explanation = (
                f"{label} is {formatted_value} {unit}, within the moderate-risk prototype "
                f"range ({formatted_mod} to below {formatted_high} {unit})."
            )
        else:
            explanation = (
                f"{label} is {formatted_value} {unit}, below the moderate-risk prototype "
                f"threshold of {formatted_mod} {unit}."
            )
        return RiskItem(
            risk_type=risk_type,
            risk_level=level,
            measured_value=round(value, 2),
            unit=unit,
            thresholds=RiskThresholdSpec(
                direction="upper",
                moderate=moderate_min,
                high=high_min,
            ),
            explanation=explanation,
            timestamp=timestamp,
        )

    def evaluate_wind(self, wind_speed_kmh: float, timestamp: datetime) -> RiskItem:
        """Evaluate deterministic wind risk from wind speed in km/h."""
        return self._build_upper_risk_item(
            risk_type="wind",
            label="Wind speed",
            value=wind_speed_kmh,
            unit="km/h",
            moderate_min=self.thresholds.wind_moderate_kmh,
            high_min=self.thresholds.wind_high_kmh,
            timestamp=timestamp,
        )

    def evaluate_rain(self, precipitation_mm: float, timestamp: datetime) -> RiskItem:
        """Evaluate deterministic rain risk from precipitation in mm."""
        return self._build_upper_risk_item(
            risk_type="rain",
            label="Precipitation",
            value=precipitation_mm,
            unit="mm",
            moderate_min=self.thresholds.rain_moderate_mm,
            high_min=self.thresholds.rain_high_mm,
            timestamp=timestamp,
        )

    def evaluate_heat(self, temperature_c: float, timestamp: datetime) -> RiskItem:
        """Evaluate deterministic extreme heat risk from temperature in °C."""
        return self._build_upper_risk_item(
            risk_type="heat",
            label="Air temperature",
            value=temperature_c,
            unit="°C",
            moderate_min=self.thresholds.heat_moderate_c,
            high_min=self.thresholds.heat_high_c,
            timestamp=timestamp,
        )

    def evaluate_frost(self, temperature_c: float, timestamp: datetime) -> RiskItem:
        """Evaluate deterministic frost risk from temperature in °C."""
        level = self._classify_frost(temperature_c)
        mod_max = self.thresholds.frost_moderate_max_c
        high_below = self.thresholds.frost_high_below_c
        formatted_temp = self._format_value(temperature_c, (high_below, mod_max))
        formatted_high_below = self._format_value(high_below)
        formatted_mod_max = self._format_value(mod_max)

        if level == "high":
            explanation = (
                f"Air temperature is {formatted_temp} °C, below the high-risk "
                f"frost threshold of {formatted_high_below} °C."
            )
        elif level == "moderate":
            explanation = (
                f"Air temperature is {formatted_temp} °C, within the moderate frost "
                f"prototype range ({formatted_high_below} to {formatted_mod_max} °C)."
            )
        else:
            explanation = (
                f"Air temperature is {formatted_temp} °C, above the {formatted_mod_max} °C "
                "frost prototype threshold."
            )

        return RiskItem(
            risk_type="frost",
            risk_level=level,
            measured_value=round(temperature_c, 2),
            unit="°C",
            thresholds=RiskThresholdSpec(
                direction="lower",
                moderate=mod_max,
                high=high_below,
            ),
            explanation=explanation,
            timestamp=timestamp,
        )

    @staticmethod
    def compute_overall_risk(risks: list[RiskItem]) -> RiskLevel:
        """Return the highest risk level present across all evaluated hazards."""
        if not risks:
            return "low"
        return max(risks, key=lambda item: RISK_SEVERITY_ORDER[item.risk_level]).risk_level

    def assess_measurements(
        self,
        *,
        city: CityMetadata,
        weather_summary: CurrentWeather,
        assessed_at: datetime | None = None,
    ) -> CityRiskResponse:
        """Compute full deterministic risk response from current weather measurements."""
        timestamp = assessed_at or datetime.now(timezone.utc)
        risks = [
            self.evaluate_wind(weather_summary.wind_speed_kmh, timestamp),
            self.evaluate_rain(weather_summary.precipitation_mm, timestamp),
            self.evaluate_heat(weather_summary.temperature_c, timestamp),
            self.evaluate_frost(weather_summary.temperature_c, timestamp),
        ]
        return CityRiskResponse(
            city=city,
            overall_risk=self.compute_overall_risk(risks),
            risks=risks,
            weather_summary=weather_summary,
            assessed_at=timestamp,
            disclaimer=PROTOTYPE_DISCLAIMER,
        )

    def assess_weather(
        self,
        weather: WeatherResponse,
        assessed_at: datetime | None = None,
    ) -> CityRiskResponse:
        """Compute deterministic risk assessment from a WeatherResponse."""
        return self.assess_measurements(
            city=weather.city,
            weather_summary=weather.current,
            assessed_at=assessed_at,
        )
