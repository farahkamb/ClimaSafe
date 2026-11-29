"""Deterministic risk assessment API endpoints."""

from fastapi import APIRouter, Depends, HTTPException, Request

from app.api.weather import get_weather_service
from app.engines.risk_engine import RiskEngine
from app.models.risk import CityRiskResponse
from app.services.weather_service import CityNotFoundError, WeatherService, WeatherServiceError

router = APIRouter(tags=["risk"])


def get_risk_engine(request: Request) -> RiskEngine:
    """Resolve the deterministic RiskEngine instance from application state."""
    return request.app.state.risk_engine


@router.get("/risk/{city}", response_model=CityRiskResponse)
async def get_city_risk(
    city: str,
    weather_service: WeatherService = Depends(get_weather_service),
    risk_engine: RiskEngine = Depends(get_risk_engine),
) -> CityRiskResponse:
    """Return deterministic climate risk assessments for a supported Moroccan city."""
    try:
        weather = await weather_service.get_weather_for_city(city)
    except CityNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except WeatherServiceError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    return risk_engine.assess_weather(weather)
