import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { HourlyForecastPoint } from "../types/climate";

interface ForecastChartsProps {
  hourly: HourlyForecastPoint[];
}

const CASABLANCA_TIMEZONE = "Africa/Casablanca";

const CASABLANCA_PARTS_FORMATTER = new Intl.DateTimeFormat("en-GB", {
  timeZone: CASABLANCA_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

const CASABLANCA_SHORT_DATE_FORMATTER = new Intl.DateTimeFormat("en-GB", {
  timeZone: CASABLANCA_TIMEZONE,
  day: "2-digit",
  month: "short",
});

interface CasablancaTimeParts {
  dateKey: string;
  shortDate: string;
  dayMonthLabel: string;
  hourLabel: string;
}

function formatDayMonthFromYmd(year: number, month: number, day: number): string {
  const noonUtc = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  return CASABLANCA_SHORT_DATE_FORMATTER.format(noonUtc);
}

function parseCasablancaTimeParts(isoTime: string): CasablancaTimeParts {
  const hasExplicitOffset = /(?:Z|[+-]\d{2}:\d{2})$/i.test(isoTime);
  if (hasExplicitOffset) {
    const parsed = new Date(isoTime);
    if (!Number.isNaN(parsed.getTime())) {
      const parts = CASABLANCA_PARTS_FORMATTER.formatToParts(parsed);
      const map = new Map(parts.map((part) => [part.type, part.value]));
      const year = Number(map.get("year"));
      const month = Number(map.get("month"));
      const day = Number(map.get("day"));
      const hour = map.get("hour") ?? "00";
      const minute = map.get("minute") ?? "00";
      const mm = String(month).padStart(2, "0");
      const dd = String(day).padStart(2, "0");
      return {
        dateKey: `${year}-${mm}-${dd}`,
        shortDate: `${dd}/${mm}`,
        dayMonthLabel: formatDayMonthFromYmd(year, month, day),
        hourLabel: `${hour}:${minute}`,
      };
    }
  }

  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})/.exec(isoTime);
  if (match) {
    const [, yearStr, monthStr, dayStr, hourLabel] = match;
    return {
      dateKey: `${yearStr}-${monthStr}-${dayStr}`,
      shortDate: `${dayStr}/${monthStr}`,
      dayMonthLabel: formatDayMonthFromYmd(
        Number(yearStr),
        Number(monthStr),
        Number(dayStr),
      ),
      hourLabel,
    };
  }

  return {
    dateKey: isoTime,
    shortDate: isoTime,
    dayMonthLabel: isoTime,
    hourLabel: isoTime,
  };
}

export function ForecastCharts({ hourly }: ForecastChartsProps) {
  if (hourly.length === 0) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500">
        No hourly forecast points were returned by Open-Meteo for this city.
      </div>
    );
  }

  const parsedTimes = hourly.map((pt) => parseCasablancaTimeParts(pt.time));
  const baseDateKey = parsedTimes[0].dateKey;
  const tickLabelByTime = new Map<string, string>();
  const tooltipLabelByTime = new Map<string, string>();

  const chartData = hourly.map((pt, index) => {
    const parts = parsedTimes[index];
    const isNextDay = parts.dateKey !== baseDateKey;
    const tickLabel = isNextDay
      ? `${parts.hourLabel} (${parts.shortDate})`
      : parts.hourLabel;
    const tooltipLabel = `${parts.dayMonthLabel} · ${parts.hourLabel} (${CASABLANCA_TIMEZONE})`;

    tickLabelByTime.set(pt.time, tickLabel);
    tooltipLabelByTime.set(pt.time, tooltipLabel);

    return {
      time: pt.time,
      temperature: pt.temperature_c,
      apparent: pt.apparent_temperature_c,
      wind: pt.wind_speed_kmh,
      rain: pt.precipitation_mm,
    };
  });

  const formatXAxisTick = (value: string) =>
    tickLabelByTime.get(String(value)) ?? String(value);
  const formatTooltipLabel = (label: unknown) =>
    tooltipLabelByTime.get(String(label)) ?? String(label);

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="mb-4">
          <h3 className="text-base font-bold text-[#0F2744]">
            24-Hour Temperature Trend (°C)
          </h3>
          <p className="text-xs text-slate-500">
            Air temperature and apparent temperature from Open-Meteo (Africa/Casablanca)
          </p>
        </div>
        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={chartData}>
              <defs>
                <linearGradient id="tempGradient" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#0284c7" stopOpacity={0.25} />
                  <stop offset="95%" stopColor="#0284c7" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis
                dataKey="time"
                tickFormatter={formatXAxisTick}
                tick={{ fontSize: 11, fill: "#64748b" }}
                minTickGap={22}
              />
              <YAxis tick={{ fontSize: 11, fill: "#64748b" }} unit="°" />
              <Tooltip labelFormatter={formatTooltipLabel} />
              <Legend />
              <Area
                type="monotone"
                dataKey="temperature"
                name="Temperature (°C)"
                stroke="#0284c7"
                strokeWidth={2}
                fill="url(#tempGradient)"
              />
              <Area
                type="monotone"
                dataKey="apparent"
                name="Feels Like (°C)"
                stroke="#0f2744"
                strokeWidth={1.75}
                strokeDasharray="4 4"
                fillOpacity={0}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="mb-4">
          <h3 className="text-base font-bold text-[#0F2744]">
            24-Hour Wind & Precipitation
          </h3>
          <p className="text-xs text-slate-500">
            Hourly wind speed (km/h) and rainfall (mm) forecast (Africa/Casablanca)
          </p>
        </div>
        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis
                dataKey="time"
                tickFormatter={formatXAxisTick}
                tick={{ fontSize: 11, fill: "#64748b" }}
                minTickGap={22}
              />
              <YAxis tick={{ fontSize: 11, fill: "#64748b" }} />
              <Tooltip labelFormatter={formatTooltipLabel} />
              <Legend />
              <Bar
                dataKey="wind"
                name="Wind (km/h)"
                fill="#0f2744"
                radius={[4, 4, 0, 0]}
              />
              <Bar
                dataKey="rain"
                name="Rain (mm)"
                fill="#38bdf8"
                radius={[4, 4, 0, 0]}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}
