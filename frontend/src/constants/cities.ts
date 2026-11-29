import type { CityMetadata } from "../types/climate";

export const MOROCCAN_CITIES: CityMetadata[] = [
  {
    slug: "rabat",
    name: "Rabat",
    region: "Rabat-Salé-Kénitra",
    latitude: 34.0209,
    longitude: -6.8416,
  },
  {
    slug: "casablanca",
    name: "Casablanca",
    region: "Casablanca-Settat",
    latitude: 33.5731,
    longitude: -7.5898,
  },
  {
    slug: "marrakech",
    name: "Marrakech",
    region: "Marrakech-Safi",
    latitude: 31.6295,
    longitude: -7.9811,
  },
  {
    slug: "fes",
    name: "Fes",
    region: "Fès-Meknès",
    latitude: 34.0181,
    longitude: -5.0078,
  },
  {
    slug: "tangier",
    name: "Tangier",
    region: "Tanger-Tétouan-Al Hoceïma",
    latitude: 35.7595,
    longitude: -5.834,
  },
  {
    slug: "agadir",
    name: "Agadir",
    region: "Souss-Massa",
    latitude: 30.4278,
    longitude: -9.5981,
  },
  {
    slug: "ifrane",
    name: "Ifrane",
    region: "Fès-Meknès",
    latitude: 33.5228,
    longitude: -5.111,
  },
  {
    slug: "oujda",
    name: "Oujda",
    region: "Oriental",
    latitude: 34.6814,
    longitude: -1.9086,
  },
  {
    slug: "errachidia",
    name: "Errachidia",
    region: "Drâa-Tafilalet",
    latitude: 31.9314,
    longitude: -4.4266,
  },
  {
    slug: "laayoune",
    name: "Laayoune",
    region: "Laâyoune-Sakia El Hamra",
    latitude: 27.1536,
    longitude: -13.2033,
  },
];

export const MOROCCO_MAP_CENTER: [number, number] = [31.6, -6.8];

export const CITY_ALIASES: Readonly<Record<string, string>> = {
  fez: "fes",
  tanger: "tangier",
  marrakesh: "marrakech",
};

const CITY_BY_SLUG: ReadonlyMap<string, CityMetadata> = new Map(
  MOROCCAN_CITIES.map((city) => [city.slug, city]),
);

export function normalizeCityQuery(cityQuery: string): string {
  return cityQuery
    .trim()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export function resolveCity(cityQuery: string): CityMetadata | undefined {
  const normalized = normalizeCityQuery(cityQuery);
  if (!normalized) {
    return undefined;
  }
  const canonicalSlug = CITY_ALIASES[normalized] ?? normalized;
  return CITY_BY_SLUG.get(canonicalSlug);
}

export function resolveCitySlug(cityQuery: string): string | undefined {
  return resolveCity(cityQuery)?.slug;
}

export function matchesCitySearch(city: CityMetadata, rawQuery: string): boolean {
  const normalizedQuery = normalizeCityQuery(rawQuery);
  if (!normalizedQuery) {
    return true;
  }

  const resolved = resolveCity(rawQuery);
  if (resolved?.slug === city.slug) {
    return true;
  }

  if (
    normalizeCityQuery(city.name).includes(normalizedQuery) ||
    normalizeCityQuery(city.region).includes(normalizedQuery)
  ) {
    return true;
  }

  return Object.entries(CITY_ALIASES).some(
    ([alias, canonicalSlug]) =>
      canonicalSlug === city.slug && alias.includes(normalizedQuery),
  );
}
