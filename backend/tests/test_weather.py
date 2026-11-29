"""Unit and API integration tests for WeatherService and FastAPI endpoints."""

import asyncio
from datetime import datetime, timedelta
import json
from typing import Any
from fastapi.testclient import TestClient
import httpx
import pytest

from app.core.config import MOROCCAN_CITIES, Settings, resolve_city
from app.main import create_app
from app.services.weather_service import (
    CityNotFoundError,
    WeatherService,
    WeatherServiceError,
)


def _sample_open_meteo_payload() -> dict[str, Any]:
    return {
        "latitude": 34.0,
        "longitude": -6.875,
        "timezone": "Africa/Casablanca",
        "current": {
            "time": "2026-11-25T13:00",
            "temperature_2m": 21.4,
            "apparent_temperature": 20.8,
            "precipitation": 1.2,
            "wind_speed_10m": 54.0,
            "weather_code": 61,
            "relative_humidity_2m": 74.0,
        },
        "hourly": {
            "time": [
                "2026-11-25T12:00",
                "2026-11-25T13:00",
                "2026-11-25T14:00",
            ],
            "temperature_2m": [20.5, 21.4, 22.0],
            "apparent_temperature": [19.9, 20.8, 21.3],
            "precipitation": [0.4, 1.2, 0.0],
            "wind_speed_10m": [48.0, 54.0, 40.0],
            "weather_code": [3, 61, 2],
        },
        "daily": {
            "time": ["2026-11-25", "2026-11-26"],
            "weather_code": [61, 2],
            "temperature_2m_max": [23.1, 24.5],
            "temperature_2m_min": [14.2, 13.8],
            "precipitation_sum": [6.5, 0.0],
            "wind_speed_10m_max": [56.0, 28.0],
        },
    }


def test_supported_moroccan_cities_registry() -> None:
    expected = {
        "rabat",
        "casablanca",
        "marrakech",
        "fes",
        "tangier",
        "agadir",
        "ifrane",
        "oujda",
        "errachidia",
        "laayoune",
    }
    assert set(MOROCCAN_CITIES.keys()) == expected
    assert resolve_city("Rabat") is not None
    assert resolve_city("Fès") is not None
    assert resolve_city("Laâyoune") is not None
    assert resolve_city("nonexistent-city") is None


@pytest.mark.asyncio
async def test_weather_service_parses_open_meteo_payload() -> None:
    call_count = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal call_count
        call_count += 1
        assert "api.open-meteo.com" in str(request.url)
        return httpx.Response(200, json=_sample_open_meteo_payload())

    settings = Settings(weather_cache_ttl_seconds=60)
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        service = WeatherService(settings, client=client)
        weather = await service.get_weather_for_city("rabat")
        cached_weather = await service.get_weather_for_city("Rabat")

    assert call_count == 1
    assert weather.city.slug == "rabat"
    assert weather.source == "open-meteo"
    assert weather.is_mock is False
    assert weather.current.temperature_c == 21.4
    assert weather.current.condition == "Slight rain"
    assert [pt.time for pt in weather.hourly] == ["2026-11-25T13:00", "2026-11-25T14:00"]
    assert len(weather.daily) == 2
    assert cached_weather.current.temperature_c == 21.4


@pytest.mark.asyncio
async def test_weather_service_rejects_unknown_city() -> None:
    settings = Settings()
    service = WeatherService(settings)
    with pytest.raises(CityNotFoundError):
        await service.get_weather_for_city("unknown-place")


@pytest.mark.asyncio
async def test_weather_service_handles_http_and_network_errors() -> None:
    def failing_status(request: httpx.Request) -> httpx.Response:
        return httpx.Response(503, text="Upstream busy")

    settings = Settings(weather_cache_ttl_seconds=0)
    async with httpx.AsyncClient(transport=httpx.MockTransport(failing_status)) as client:
        service = WeatherService(settings, client=client)
        with pytest.raises(WeatherServiceError) as exc_info:
            await service.get_weather_for_city("rabat")
        assert exc_info.value.status_code == 502

    def timeout_handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("timeout", request=request)

    async with httpx.AsyncClient(transport=httpx.MockTransport(timeout_handler)) as client:
        service = WeatherService(settings, client=client)
        with pytest.raises(WeatherServiceError) as exc_info:
            await service.get_weather_for_city("rabat")
        assert exc_info.value.status_code == 504

    def network_error_handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("network down", request=request)

    async with httpx.AsyncClient(transport=httpx.MockTransport(network_error_handler)) as client:
        service = WeatherService(settings, client=client)
        with pytest.raises(WeatherServiceError) as exc_info:
            await service.get_weather_for_city("rabat")
        assert exc_info.value.status_code == 503


@pytest.mark.asyncio
async def test_weather_service_validates_malformed_payloads() -> None:
    bad_payload = _sample_open_meteo_payload()
    bad_payload["hourly"]["temperature_2m"] = [20.5]  # length mismatch

    def bad_handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=json.dumps(bad_payload))

    settings = Settings(weather_cache_ttl_seconds=0)
    async with httpx.AsyncClient(transport=httpx.MockTransport(bad_handler)) as client:
        service = WeatherService(settings, client=client)
        with pytest.raises(WeatherServiceError) as exc_info:
            await service.get_weather_for_city("casablanca")
        assert exc_info.value.status_code == 502


def test_fastapi_endpoints_with_mocked_transport() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json=_sample_open_meteo_payload())

    transport = httpx.MockTransport(handler)
    async_client = httpx.AsyncClient(transport=transport)
    app = create_app(Settings(weather_cache_ttl_seconds=60), http_client=async_client)

    with TestClient(app) as client:
        health = client.get("/api/health")
        assert health.status_code == 200
        health_body = health.json()
        assert health_body["status"] == "ok"
        assert health_body["supported_cities"] == 10

        weather = client.get("/api/weather/rabat")
        assert weather.status_code == 200
        weather_body = weather.json()
        assert weather_body["city"]["slug"] == "rabat"
        assert weather_body["source"] == "open-meteo"
        assert weather_body["is_mock"] is False

        risk = client.get("/api/risk/rabat")
        assert risk.status_code == 200
        risk_body = risk.json()
        assert risk_body["overall_risk"] == "moderate"
        wind_item = next(item for item in risk_body["risks"] if item["risk_type"] == "wind")
        assert wind_item["risk_level"] == "moderate"
        assert wind_item["measured_value"] == 54.0

        not_found = client.get("/api/weather/atlantis")
        assert not_found.status_code == 404


def test_risk_endpoint_exposes_configured_thresholds() -> None:
    payload = _sample_open_meteo_payload()
    payload["current"]["temperature_2m"] = 1.5
    payload["current"]["wind_speed_10m"] = 45.0
    payload["current"]["precipitation"] = 18.0

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json=payload)

    settings = Settings(
        weather_cache_ttl_seconds=60,
        risk_wind_moderate_kmh=40.0,
        risk_wind_high_kmh=60.0,
        risk_rain_moderate_mm=15.0,
        risk_rain_high_mm=35.0,
        risk_heat_moderate_c=35.0,
        risk_heat_high_c=41.0,
        risk_frost_moderate_max_c=2.5,
        risk_frost_high_below_c=0.5,
    )
    async_client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    app = create_app(settings, http_client=async_client)

    with TestClient(app) as client:
        response = client.get("/api/risk/tanger")
        assert response.status_code == 200
        body = response.json()
        assert body["city"]["slug"] == "tangier"

        by_type = {item["risk_type"]: item for item in body["risks"]}
        assert by_type["wind"]["risk_level"] == "moderate"
        assert by_type["wind"]["thresholds"] == {
            "direction": "upper",
            "moderate": 40.0,
            "high": 60.0,
        }
        assert by_type["rain"]["risk_level"] == "moderate"
        assert by_type["rain"]["thresholds"] == {
            "direction": "upper",
            "moderate": 15.0,
            "high": 35.0,
        }
        assert by_type["heat"]["risk_level"] == "low"
        assert by_type["heat"]["thresholds"] == {
            "direction": "upper",
            "moderate": 35.0,
            "high": 41.0,
        }
        assert by_type["frost"]["risk_level"] == "moderate"
        assert by_type["frost"]["thresholds"] == {
            "direction": "lower",
            "moderate": 2.5,
            "high": 0.5,
        }


@pytest.mark.asyncio
async def test_weather_service_deduplicates_concurrent_cold_cache_requests() -> None:
    call_count = 0

    async def handler(request: httpx.Request) -> httpx.Response:
        nonlocal call_count
        call_count += 1
        await asyncio.sleep(0.05)
        return httpx.Response(200, json=_sample_open_meteo_payload())

    settings = Settings(weather_cache_ttl_seconds=60)
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        service = WeatherService(settings, client=client)
        first, second = await asyncio.gather(
            service.get_weather_for_city("rabat"),
            service.get_weather_for_city("Rabat"),
        )

    assert call_count == 1
    assert first == second
    assert first.retrieved_at == second.retrieved_at


@pytest.mark.asyncio
async def test_concurrent_weather_and_risk_endpoints_share_single_open_meteo_call() -> None:
    call_count = 0

    async def handler(request: httpx.Request) -> httpx.Response:
        nonlocal call_count
        call_count += 1
        await asyncio.sleep(0.05)
        return httpx.Response(200, json=_sample_open_meteo_payload())

    async_client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    app = create_app(Settings(weather_cache_ttl_seconds=60), http_client=async_client)

    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="http://testserver",
        ) as api_client:
            weather_resp, risk_resp = await asyncio.gather(
                api_client.get("/api/weather/tangier"),
                api_client.get("/api/risk/tanger"),
            )

    assert call_count == 1
    assert weather_resp.status_code == 200
    assert risk_resp.status_code == 200
    weather_body = weather_resp.json()
    risk_body = risk_resp.json()
    assert weather_body["city"]["slug"] == "tangier"
    assert risk_body["city"]["slug"] == "tangier"
    assert risk_body["weather_summary"] == weather_body["current"]


@pytest.mark.asyncio
async def test_weather_service_releases_lock_after_upstream_error() -> None:
    call_count = 0

    async def handler(request: httpx.Request) -> httpx.Response:
        nonlocal call_count
        call_count += 1
        if call_count == 1:
            return httpx.Response(503, text="Temporary failure")
        return httpx.Response(200, json=_sample_open_meteo_payload())

    settings = Settings(weather_cache_ttl_seconds=60)
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        service = WeatherService(settings, client=client)
        with pytest.raises(WeatherServiceError) as exc_info:
            await service.get_weather_for_city("rabat")
        assert exc_info.value.status_code == 502

        recovered = await service.get_weather_for_city("rabat")

    assert call_count == 2
    assert recovered.city.slug == "rabat"


def _full_120h_open_meteo_payload(current_time: str = "2026-11-26T14:15") -> dict[str, Any]:
    start = datetime(2026, 11, 26, 0, 0)
    hourly_times = [(start + timedelta(hours=idx)).strftime("%Y-%m-%dT%H:%M") for idx in range(120)]
    daily_times = [(start + timedelta(days=day)).strftime("%Y-%m-%d") for day in range(5)]

    return {
        "latitude": 34.0209,
        "longitude": -6.8416,
        "timezone": "Africa/Casablanca",
        "current": {
            "time": current_time,
            "temperature_2m": 20.0,
            "apparent_temperature": 19.5,
            "precipitation": 0.0,
            "wind_speed_10m": 12.0,
            "weather_code": 1,
            "relative_humidity_2m": 65.0,
        },
        "hourly": {
            "time": hourly_times,
            "temperature_2m": [15.0 + (idx % 24) * 0.2 for idx in range(120)],
            "apparent_temperature": [14.5 + (idx % 24) * 0.2 for idx in range(120)],
            "precipitation": [0.0 for _ in range(120)],
            "wind_speed_10m": [10.0 + (idx % 10) for idx in range(120)],
            "weather_code": [1 for _ in range(120)],
        },
        "daily": {
            "time": daily_times,
            "weather_code": [1, 2, 3, 61, 0],
            "temperature_2m_max": [22.0, 23.0, 21.0, 19.0, 24.0],
            "temperature_2m_min": [12.0, 13.0, 11.0, 10.0, 12.5],
            "precipitation_sum": [0.0, 0.0, 1.2, 8.5, 0.0],
            "wind_speed_10m_max": [20.0, 25.0, 18.0, 35.0, 15.0],
        },
    }


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("current_time", "expected_first", "expected_last"),
    [
        ("2026-11-26T14:15", "2026-11-26T14:00", "2026-11-27T13:00"),
        ("2026-11-26T22:30", "2026-11-26T22:00", "2026-11-27T21:00"),
    ],
)
async def test_weather_service_slices_24_hours_from_120_hour_payload(
    current_time: str,
    expected_first: str,
    expected_last: str,
) -> None:
    payload = _full_120h_open_meteo_payload(current_time=current_time)

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json=payload)

    settings = Settings(weather_cache_ttl_seconds=0)
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        service = WeatherService(settings, client=client)
        weather = await service.get_weather_for_city("rabat")

    assert len(weather.hourly) == 24
    assert weather.hourly[0].time == expected_first
    assert weather.hourly[-1].time == expected_last
    assert len(weather.daily) == 5


@pytest.mark.asyncio
async def test_weather_service_rejects_malformed_daily_payload() -> None:
    bad_payload = _sample_open_meteo_payload()
    bad_payload["daily"]["temperature_2m_max"] = [23.1]  # length mismatch vs daily.time

    def bad_handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=json.dumps(bad_payload))

    settings = Settings(weather_cache_ttl_seconds=0)
    async with httpx.AsyncClient(transport=httpx.MockTransport(bad_handler)) as client:
        service = WeatherService(settings, client=client)
        with pytest.raises(WeatherServiceError) as exc_info:
            await service.get_weather_for_city("rabat")
        assert exc_info.value.status_code == 502


@pytest.mark.parametrize(
    ("scenario", "expected_status"),
    [
        ("upstream_503", 502),
        ("invalid_json", 502),
        ("network_error", 503),
        ("timeout", 504),
    ],
)
def test_weather_and_risk_endpoints_map_service_errors(
    scenario: str,
    expected_status: int,
) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if scenario == "upstream_503":
            return httpx.Response(503, text="Upstream busy")
        if scenario == "invalid_json":
            return httpx.Response(200, content=b"{invalid-json")
        if scenario == "network_error":
            raise httpx.ConnectError("network down", request=request)
        raise httpx.ReadTimeout("timeout", request=request)

    async_client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    app = create_app(Settings(weather_cache_ttl_seconds=0), http_client=async_client)

    with TestClient(app) as client:
        weather_resp = client.get("/api/weather/rabat")
        risk_resp = client.get("/api/risk/rabat")

    assert weather_resp.status_code == expected_status
    assert risk_resp.status_code == expected_status
    assert weather_resp.json()["detail"]
    assert risk_resp.json()["detail"]


@pytest.mark.asyncio
async def test_weather_service_cache_ttl_expiration_and_bypass_cache(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    call_count = 0
    current_temp = 21.0
    now = 100.0

    monkeypatch.setattr("app.services.weather_service.time.monotonic", lambda: now)

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal call_count
        call_count += 1
        payload = _sample_open_meteo_payload()
        payload["current"]["temperature_2m"] = current_temp
        return httpx.Response(200, json=payload)

    settings = Settings(weather_cache_ttl_seconds=10)
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        service = WeatherService(settings, client=client)

        first = await service.get_weather_for_city("rabat")
        assert call_count == 1
        assert first.current.temperature_c == 21.0

        # Within TTL: cache hit
        now = 105.0
        current_temp = 25.0
        cached = await service.get_weather_for_city("rabat")
        assert call_count == 1
        assert cached.current.temperature_c == 21.0

        # bypass_cache=True forces upstream fetch and updates cache
        bypassed = await service.get_weather_for_city("rabat", bypass_cache=True)
        assert call_count == 2
        assert bypassed.current.temperature_c == 25.0

        # After TTL expires: fresh fetch
        now = 116.0
        current_temp = 27.5
        expired = await service.get_weather_for_city("rabat")
        assert call_count == 3
        assert expired.current.temperature_c == 27.5
