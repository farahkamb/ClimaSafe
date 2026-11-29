"""Weather API endpoints."""

from fastapi import APIRouter, Depends, HTTPException, Request

from app.models.weather import WeatherResponse
from app.services.weather_service import CityNotFoundError, WeatherService, WeatherServiceError

router = APIRouter(tags=["weather"])


def get_weather_service(request: Request) -> WeatherService:
    """Resolve the shared WeatherService instance from application state."""
    return request.app.state.weather_service


@router.get("/weather/{city}", response_model=WeatherResponse)
async def get_city_weather(
    city: str,
    weather_service: WeatherService = Depends(get_weather_service),
) -> WeatherResponse:
    """Return live Open-Meteo weather and forecasts for a supported Moroccan city."""
    try:
        return await weather_service.get_weather_for_city(city)
    except CityNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except WeatherServiceError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc
