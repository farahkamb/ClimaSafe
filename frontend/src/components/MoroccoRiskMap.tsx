import { Link } from "react-router-dom";
import { CircleMarker, MapContainer, Popup, TileLayer, Tooltip } from "react-leaflet";
import { MOROCCO_MAP_CENTER } from "../constants/cities";
import { computeClimateDataAge } from "../services/aiPromptGuard";
import type { CityClimateSnapshot } from "../types/climate";
import { RiskBadge, formatClimateNumber, getRiskColorHex } from "./RiskBadge";

interface MoroccoRiskMapProps {
  snapshots: CityClimateSnapshot[];
}

export function MoroccoRiskMap({ snapshots }: MoroccoRiskMapProps) {
  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
      <div className="h-[520px] w-full">
        <MapContainer
          center={MOROCCO_MAP_CENTER}
          zoom={5}
          scrollWheelZoom
          className="h-full w-full"
        >
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />

          {snapshots.map((snapshot) => {
            const { city, riskData, loading, error, origin, cachedAt, isStale } = snapshot;
            const hasVerifiedRisk =
              riskData !== null && !loading && !error && riskData.is_mock === false;
            const markerColor = getRiskColorHex(
              hasVerifiedRisk ? riskData.overall_risk : null,
            );
            const dataAge =
              hasVerifiedRisk && (riskData.assessed_at || cachedAt)
                ? computeClimateDataAge(
                    { assessedAt: riskData.assessed_at ?? cachedAt ?? undefined },
                    Date.now(),
                    "fr",
                  )
                : null;
            const effectiveIsStale = Boolean(isStale || dataAge?.isStale);

            return (
              <CircleMarker
                key={city.slug}
                center={[city.latitude, city.longitude]}
                radius={11}
                pathOptions={{
                  color: "#ffffff",
                  weight: 2.5,
                  fillColor: markerColor,
                  fillOpacity: 0.92,
                }}
              >
                <Tooltip direction="top" offset={[0, -8]}>
                  <span className="font-semibold">{city.name}</span>
                  {hasVerifiedRisk
                    ? ` · ${formatClimateNumber(riskData.weather_summary.temperature_c)}°C (${riskData.overall_risk.toUpperCase()})${
                        origin === "cache" ? " [Cache local]" : ""
                      }${effectiveIsStale ? " [Ancien]" : ""}`
                    : loading
                      ? " · Loading..."
                      : " · Indisponible"}
                </Tooltip>

                <Popup>
                  <div className="min-w-[220px] space-y-2.5 p-0.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h4 className="text-sm font-bold text-[#0F2744]">
                          {city.name}
                        </h4>
                        <p className="text-xs text-slate-500">{city.region}</p>
                      </div>
                      <RiskBadge
                        level={hasVerifiedRisk ? riskData.overall_risk : null}
                        size="sm"
                      />
                    </div>

                    {hasVerifiedRisk ? (
                      <>
                        <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-semibold">
                          <span
                            className={`rounded-full px-2 py-0.5 ${
                              origin === "cache"
                                ? "bg-amber-100 text-amber-900"
                                : "bg-emerald-100 text-emerald-800"
                            }`}
                          >
                            {origin === "cache" ? "Cache local (IndexedDB)" : "Actualisé (Live)"}
                          </span>
                          {dataAge && (
                            <span
                              className={`rounded-full px-2 py-0.5 ${
                                effectiveIsStale
                                  ? "bg-orange-100 text-orange-900"
                                  : "bg-slate-100 text-slate-700"
                              }`}
                            >
                              {dataAge.label}
                              {effectiveIsStale ? " (ancien)" : ""}
                            </span>
                          )}
                        </div>

                        <div className="grid grid-cols-3 gap-1.5 rounded-lg bg-slate-50 p-2 text-xs">
                          <div>
                            <div className="text-[10px] text-slate-500">Temp</div>
                            <div className="font-semibold text-slate-900">
                              {formatClimateNumber(riskData.weather_summary.temperature_c)}°C
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] text-slate-500">Wind</div>
                            <div className="font-semibold text-slate-900">
                              {formatClimateNumber(riskData.weather_summary.wind_speed_kmh)} km/h
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] text-slate-500">Rain</div>
                            <div className="font-semibold text-slate-900">
                              {formatClimateNumber(riskData.weather_summary.precipitation_mm)} mm
                            </div>
                          </div>
                        </div>
                      </>
                    ) : (
                      <p className="rounded-lg bg-slate-100 px-2.5 py-2 text-xs text-slate-600">
                        {loading
                          ? "Chargement des données climatiques..."
                          : error || "Données de risque actuellement indisponibles."}
                      </p>
                    )}

                    <Link
                      to={`/cities/${city.slug}`}
                      className="inline-flex w-full items-center justify-center rounded-lg bg-[#0F2744] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#163a63]"
                    >
                      Open City Details
                    </Link>
                  </div>
                </Popup>
              </CircleMarker>
            );
          })}
        </MapContainer>
      </div>
    </div>
  );
}
