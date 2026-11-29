"""Pydantic schemas for deterministic climate risk assessments."""

from datetime import datetime
from typing import Literal
from pydantic import BaseModel

from app.models.weather import CityMetadata, CurrentWeather

RiskType = Literal["wind", "rain", "heat", "frost"]
RiskLevel = Literal["low", "moderate", "high"]
ThresholdDirection = Literal["upper", "lower"]


class RiskThresholdSpec(BaseModel):
    """Thresholds applied by RiskEngine to evaluate a climate hazard."""

    direction: ThresholdDirection
    moderate: float
    high: float


class RiskItem(BaseModel):
    """Deterministic assessment for a single climate hazard."""

    risk_type: RiskType
    risk_level: RiskLevel
    measured_value: float
    unit: str
    thresholds: RiskThresholdSpec
    explanation: str
    timestamp: datetime


class CityRiskResponse(BaseModel):
    """Public response model for GET /api/risk/{city}."""

    city: CityMetadata
    overall_risk: RiskLevel
    risks: list[RiskItem]
    weather_summary: CurrentWeather
    assessed_at: datetime
    source: Literal["open-meteo"] = "open-meteo"
    is_mock: Literal[False] = False
    is_official_warning: Literal[False] = False
    disclaimer: str
