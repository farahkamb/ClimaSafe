"""Unit tests for the deterministic ClimaSafe RiskEngine."""

from datetime import datetime, timezone
from pathlib import Path
import re
import pytest

from app.core.config import RiskThresholds, Settings
from app.engines.risk_engine import PROTOTYPE_DISCLAIMER, RiskEngine
from app.models.weather import CityMetadata, CurrentWeather, WeatherResponse

FIXED_TS = datetime(2026, 11, 25, 12, 0, tzinfo=timezone.utc)


def _sample_city() -> CityMetadata:
    return CityMetadata(
        slug="rabat",
        name="Rabat",
        region="Rabat-Salé-Kénitra",
        latitude=34.0209,
        longitude=-6.8416,
    )


def _sample_weather(
    *,
    temperature_c: float = 22.0,
    wind_speed_kmh: float = 15.0,
    precipitation_mm: float = 0.0,
) -> WeatherResponse:
    return WeatherResponse(
        city=_sample_city(),
        current=CurrentWeather(
            temperature_c=temperature_c,
            apparent_temperature_c=temperature_c,
            precipitation_mm=precipitation_mm,
            wind_speed_kmh=wind_speed_kmh,
            relative_humidity_percent=60.0,
            weather_code=0,
            condition="Clear sky",
            observed_at="2026-11-25T12:00",
        ),
        hourly=[],
        daily=[],
        timezone="Africa/Casablanca",
        retrieved_at=FIXED_TS,
    )


@pytest.mark.parametrize(
    ("wind_kmh", "expected_level"),
    [
        (0.0, "low"),
        (49.9, "low"),
        (50.0, "moderate"),
        (69.0, "moderate"),
        (69.9, "moderate"),
        (70.0, "high"),
        (105.0, "high"),
    ],
)
def test_wind_thresholds(wind_kmh: float, expected_level: str) -> None:
    engine = RiskEngine()
    item = engine.evaluate_wind(wind_kmh, FIXED_TS)
    assert item.risk_type == "wind"
    assert item.risk_level == expected_level
    assert item.unit == "km/h"
    assert item.measured_value == round(wind_kmh, 2)
    assert item.timestamp == FIXED_TS


@pytest.mark.parametrize(
    ("rain_mm", "expected_level"),
    [
        (0.0, "low"),
        (19.9, "low"),
        (20.0, "moderate"),
        (49.0, "moderate"),
        (49.9, "moderate"),
        (50.0, "high"),
        (82.5, "high"),
    ],
)
def test_rain_thresholds(rain_mm: float, expected_level: str) -> None:
    engine = RiskEngine()
    item = engine.evaluate_rain(rain_mm, FIXED_TS)
    assert item.risk_type == "rain"
    assert item.risk_level == expected_level
    assert item.unit == "mm"
    assert item.measured_value == round(rain_mm, 2)


@pytest.mark.parametrize(
    ("temp_c", "expected_level"),
    [
        (20.0, "low"),
        (37.9, "low"),
        (38.0, "moderate"),
        (42.0, "moderate"),
        (42.9, "moderate"),
        (43.0, "high"),
        (47.2, "high"),
    ],
)
def test_heat_thresholds(temp_c: float, expected_level: str) -> None:
    engine = RiskEngine()
    item = engine.evaluate_heat(temp_c, FIXED_TS)
    assert item.risk_type == "heat"
    assert item.risk_level == expected_level
    assert item.unit == "°C"


@pytest.mark.parametrize(
    ("temp_c", "expected_level"),
    [
        (12.0, "low"),
        (2.1, "low"),
        (2.0, "moderate"),
        (1.0, "moderate"),
        (0.0, "moderate"),
        (-0.1, "high"),
        (-5.0, "high"),
    ],
)
def test_frost_thresholds(temp_c: float, expected_level: str) -> None:
    engine = RiskEngine()
    item = engine.evaluate_frost(temp_c, FIXED_TS)
    assert item.risk_type == "frost"
    assert item.risk_level == expected_level
    assert item.unit == "°C"


def test_overall_risk_uses_highest_individual_risk() -> None:
    engine = RiskEngine()

    low_assessment = engine.assess_weather(
        _sample_weather(temperature_c=24.0, wind_speed_kmh=20.0, precipitation_mm=2.0),
        assessed_at=FIXED_TS,
    )
    assert low_assessment.overall_risk == "low"
    assert len(low_assessment.risks) == 4
    assert {r.risk_type for r in low_assessment.risks} == {"wind", "rain", "heat", "frost"}
    assert low_assessment.is_mock is False
    assert low_assessment.is_official_warning is False
    assert low_assessment.disclaimer == PROTOTYPE_DISCLAIMER

    moderate_assessment = engine.assess_weather(
        _sample_weather(temperature_c=39.0, wind_speed_kmh=10.0, precipitation_mm=0.0),
        assessed_at=FIXED_TS,
    )
    assert moderate_assessment.overall_risk == "moderate"

    high_frost_assessment = engine.assess_weather(
        _sample_weather(temperature_c=-1.5, wind_speed_kmh=12.0, precipitation_mm=0.0),
        assessed_at=FIXED_TS,
    )
    assert high_frost_assessment.overall_risk == "high"
    frost_item = next(r for r in high_frost_assessment.risks if r.risk_type == "frost")
    assert frost_item.risk_level == "high"


def test_configurable_thresholds_override_defaults() -> None:
    custom = RiskThresholds(
        wind_moderate_kmh=25.0,
        wind_high_kmh=40.0,
        rain_moderate_mm=10.0,
        rain_high_mm=25.0,
        heat_moderate_c=30.0,
        heat_high_c=35.0,
        frost_moderate_max_c=4.0,
        frost_high_below_c=1.0,
    )
    engine = RiskEngine(custom)
    assessment = engine.assess_weather(
        _sample_weather(temperature_c=31.0, wind_speed_kmh=42.0, precipitation_mm=12.0),
        assessed_at=FIXED_TS,
    )
    by_type = {item.risk_type: item for item in assessment.risks}
    assert by_type["wind"].risk_level == "high"
    assert by_type["rain"].risk_level == "moderate"
    assert by_type["heat"].risk_level == "moderate"
    assert by_type["frost"].risk_level == "low"
    assert assessment.overall_risk == "high"


def _extract_displayed_value(explanation: str) -> float:
    match = re.search(r"is (-?\d+(?:\.\d+)?) ", explanation)
    assert match is not None, f"Could not extract numeric value from: {explanation}"
    return float(match.group(1))


def _assert_upper_explanation_consistent(
    explanation: str,
    level: str,
    moderate_min: float,
    high_min: float,
) -> None:
    displayed = _extract_displayed_value(explanation)
    if level == "low":
        assert displayed < moderate_min
        assert "below the moderate-risk" in explanation
    elif level == "moderate":
        assert moderate_min <= displayed < high_min
        assert "within the moderate-risk" in explanation
    else:
        assert displayed >= high_min
        assert "meeting or exceeding the high-risk" in explanation


def _assert_frost_explanation_consistent(
    explanation: str,
    level: str,
    high_below: float,
    moderate_max: float,
) -> None:
    displayed = _extract_displayed_value(explanation)
    if level == "high":
        assert displayed < high_below
        assert "below the high-risk frost threshold" in explanation
    elif level == "moderate":
        assert high_below <= displayed <= moderate_max
        assert "within the moderate frost prototype range" in explanation
    else:
        assert displayed > moderate_max
        assert "above the " in explanation
        assert "frost prototype threshold" in explanation


@pytest.mark.parametrize(
    ("wind_kmh", "expected_level", "expected_text"),
    [
        (49.96, "low", "49.96 km/h"),
        (49.996, "low", "49.996 km/h"),
        (50.0, "moderate", "50.0 km/h"),
        (69.96, "moderate", "69.96 km/h"),
        (70.0, "high", "70.0 km/h"),
    ],
)
def test_wind_explanation_never_contradicts_classification(
    wind_kmh: float,
    expected_level: str,
    expected_text: str,
) -> None:
    engine = RiskEngine()
    item = engine.evaluate_wind(wind_kmh, FIXED_TS)
    assert item.risk_level == expected_level
    assert expected_text in item.explanation
    _assert_upper_explanation_consistent(
        item.explanation,
        item.risk_level,
        engine.thresholds.wind_moderate_kmh,
        engine.thresholds.wind_high_kmh,
    )


@pytest.mark.parametrize(
    ("rain_mm", "expected_level", "expected_text"),
    [
        (19.96, "low", "19.96 mm"),
        (19.996, "low", "19.996 mm"),
        (20.0, "moderate", "20.0 mm"),
        (49.96, "moderate", "49.96 mm"),
        (50.0, "high", "50.0 mm"),
    ],
)
def test_rain_explanation_never_contradicts_classification(
    rain_mm: float,
    expected_level: str,
    expected_text: str,
) -> None:
    engine = RiskEngine()
    item = engine.evaluate_rain(rain_mm, FIXED_TS)
    assert item.risk_level == expected_level
    assert expected_text in item.explanation
    _assert_upper_explanation_consistent(
        item.explanation,
        item.risk_level,
        engine.thresholds.rain_moderate_mm,
        engine.thresholds.rain_high_mm,
    )


@pytest.mark.parametrize(
    ("temp_c", "expected_level", "expected_text"),
    [
        (37.96, "low", "37.96 °C"),
        (37.996, "low", "37.996 °C"),
        (38.0, "moderate", "38.0 °C"),
        (42.96, "moderate", "42.96 °C"),
        (43.0, "high", "43.0 °C"),
    ],
)
def test_heat_explanation_never_contradicts_classification(
    temp_c: float,
    expected_level: str,
    expected_text: str,
) -> None:
    engine = RiskEngine()
    item = engine.evaluate_heat(temp_c, FIXED_TS)
    assert item.risk_level == expected_level
    assert expected_text in item.explanation
    _assert_upper_explanation_consistent(
        item.explanation,
        item.risk_level,
        engine.thresholds.heat_moderate_c,
        engine.thresholds.heat_high_c,
    )


@pytest.mark.parametrize(
    ("temp_c", "expected_level", "expected_text"),
    [
        (-0.04, "high", "-0.04 °C"),
        (-0.004, "high", "-0.004 °C"),
        (0.0, "moderate", "0.0 °C"),
        (0.04, "moderate", "0.04 °C"),
        (1.96, "moderate", "1.96 °C"),
        (2.0, "moderate", "2.0 °C"),
        (2.04, "low", "2.04 °C"),
        (2.004, "low", "2.004 °C"),
    ],
)
def test_frost_explanation_never_contradicts_classification(
    temp_c: float,
    expected_level: str,
    expected_text: str,
) -> None:
    engine = RiskEngine()
    item = engine.evaluate_frost(temp_c, FIXED_TS)
    assert item.risk_level == expected_level
    assert expected_text in item.explanation
    _assert_frost_explanation_consistent(
        item.explanation,
        item.risk_level,
        engine.thresholds.frost_high_below_c,
        engine.thresholds.frost_moderate_max_c,
    )


def test_explanations_consistent_with_custom_fractional_thresholds() -> None:
    custom = RiskThresholds(
        wind_moderate_kmh=50.25,
        wind_high_kmh=70.75,
        rain_moderate_mm=20.25,
        rain_high_mm=50.75,
        heat_moderate_c=38.25,
        heat_high_c=43.75,
        frost_moderate_max_c=2.25,
        frost_high_below_c=-0.25,
    )
    engine = RiskEngine(custom)

    wind = engine.evaluate_wind(50.249, FIXED_TS)
    assert wind.risk_level == "low"
    assert "50.249 km/h" in wind.explanation
    assert "50.25 km/h" in wind.explanation
    _assert_upper_explanation_consistent(wind.explanation, wind.risk_level, 50.25, 70.75)

    frost_high = engine.evaluate_frost(-0.254, FIXED_TS)
    assert frost_high.risk_level == "high"
    assert "-0.254 °C" in frost_high.explanation
    assert "-0.25 °C" in frost_high.explanation
    _assert_frost_explanation_consistent(frost_high.explanation, frost_high.risk_level, -0.25, 2.25)

    frost_low = engine.evaluate_frost(2.254, FIXED_TS)
    assert frost_low.risk_level == "low"
    assert "2.254 °C" in frost_low.explanation
    assert "2.25 °C" in frost_low.explanation
    _assert_frost_explanation_consistent(frost_low.explanation, frost_low.risk_level, -0.25, 2.25)


def test_default_thresholds_exposed_on_risk_items() -> None:
    engine = RiskEngine()
    assessment = engine.assess_weather(_sample_weather(), assessed_at=FIXED_TS)
    by_type = {item.risk_type: item for item in assessment.risks}

    assert by_type["wind"].thresholds.model_dump() == {
        "direction": "upper",
        "moderate": 50.0,
        "high": 70.0,
    }
    assert by_type["rain"].thresholds.model_dump() == {
        "direction": "upper",
        "moderate": 20.0,
        "high": 50.0,
    }
    assert by_type["heat"].thresholds.model_dump() == {
        "direction": "upper",
        "moderate": 38.0,
        "high": 43.0,
    }
    assert by_type["frost"].thresholds.model_dump() == {
        "direction": "lower",
        "moderate": 2.0,
        "high": 0.0,
    }


def test_custom_thresholds_exposed_on_risk_items() -> None:
    custom = RiskThresholds(
        wind_moderate_kmh=35.5,
        wind_high_kmh=60.5,
        rain_moderate_mm=12.5,
        rain_high_mm=30.5,
        heat_moderate_c=34.5,
        heat_high_c=40.5,
        frost_moderate_max_c=3.5,
        frost_high_below_c=0.5,
    )
    engine = RiskEngine(custom)
    assessment = engine.assess_weather(
        _sample_weather(temperature_c=34.5, wind_speed_kmh=60.5, precipitation_mm=12.4),
        assessed_at=FIXED_TS,
    )
    by_type = {item.risk_type: item for item in assessment.risks}

    assert by_type["wind"].risk_level == "high"
    assert by_type["wind"].thresholds.model_dump() == {
        "direction": "upper",
        "moderate": 35.5,
        "high": 60.5,
    }
    assert by_type["rain"].risk_level == "low"
    assert by_type["rain"].thresholds.model_dump() == {
        "direction": "upper",
        "moderate": 12.5,
        "high": 30.5,
    }
    assert by_type["heat"].risk_level == "moderate"
    assert by_type["heat"].thresholds.model_dump() == {
        "direction": "upper",
        "moderate": 34.5,
        "high": 40.5,
    }
    assert by_type["frost"].risk_level == "low"
    assert by_type["frost"].thresholds.model_dump() == {
        "direction": "lower",
        "moderate": 3.5,
        "high": 0.5,
    }


@pytest.mark.parametrize(
    ("temp_c", "high_below", "mod_max", "expected_level"),
    [
        (-0.001, 0.0, 2.0, "high"),
        (0.0, 0.0, 2.0, "moderate"),
        (2.0, 0.0, 2.0, "moderate"),
        (2.001, 0.0, 2.0, "low"),
        (0.999, 1.0, 4.0, "high"),
        (1.0, 1.0, 4.0, "moderate"),
        (4.0, 1.0, 4.0, "moderate"),
        (4.001, 1.0, 4.0, "low"),
    ],
)
def test_frost_exact_bounds_and_exposed_thresholds(
    temp_c: float,
    high_below: float,
    mod_max: float,
    expected_level: str,
) -> None:
    engine = RiskEngine(
        RiskThresholds(
            frost_high_below_c=high_below,
            frost_moderate_max_c=mod_max,
        )
    )
    item = engine.evaluate_frost(temp_c, FIXED_TS)
    assert item.risk_level == expected_level
    assert item.thresholds.direction == "lower"
    assert item.thresholds.high == high_below
    assert item.thresholds.moderate == mod_max


def test_settings_loads_custom_thresholds_from_env_file(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    for key in (
        "RISK_WIND_MODERATE_KMH",
        "RISK_WIND_HIGH_KMH",
        "RISK_RAIN_MODERATE_MM",
        "RISK_RAIN_HIGH_MM",
        "RISK_HEAT_MODERATE_C",
        "RISK_HEAT_HIGH_C",
        "RISK_FROST_MODERATE_MAX_C",
        "RISK_FROST_HIGH_BELOW_C",
    ):
        monkeypatch.delenv(key, raising=False)

    env_file = tmp_path / ".env"
    env_file.write_text(
        "\n".join(
            [
                "RISK_WIND_MODERATE_KMH=42.5",
                "RISK_WIND_HIGH_KMH=65.0",
                "RISK_RAIN_MODERATE_MM=15.0",
                "RISK_RAIN_HIGH_MM=40.0",
                "RISK_HEAT_MODERATE_C=36.0",
                "RISK_HEAT_HIGH_C=41.5",
                "RISK_FROST_MODERATE_MAX_C=3.0",
                "RISK_FROST_HIGH_BELOW_C=0.5",
            ]
        ),
        encoding="utf-8",
    )

    settings = Settings(_env_file=env_file)
    engine = RiskEngine(settings.risk_thresholds)
    assessment = engine.assess_weather(
        _sample_weather(temperature_c=0.5, wind_speed_kmh=42.5, precipitation_mm=40.0),
        assessed_at=FIXED_TS,
    )
    by_type = {item.risk_type: item for item in assessment.risks}

    assert by_type["wind"].risk_level == "moderate"
    assert by_type["wind"].thresholds.moderate == 42.5
    assert by_type["wind"].thresholds.high == 65.0
    assert by_type["rain"].risk_level == "high"
    assert by_type["rain"].thresholds.moderate == 15.0
    assert by_type["rain"].thresholds.high == 40.0
    assert by_type["heat"].thresholds.moderate == 36.0
    assert by_type["heat"].thresholds.high == 41.5
    assert by_type["frost"].risk_level == "moderate"
    assert by_type["frost"].thresholds.moderate == 3.0
    assert by_type["frost"].thresholds.high == 0.5
