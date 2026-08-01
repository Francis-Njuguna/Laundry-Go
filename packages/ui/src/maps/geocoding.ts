/**
 * Nominatim geocoding — the replacement for google.maps.places.Autocomplete.
 *
 * Nominatim has no autocomplete endpoint; `/search` is a full-text geocoder.
 * Callers must therefore debounce, which also keeps us inside the public
 * instance's 1 request/second usage policy.
 *
 * That policy also asks for an identifying User-Agent. Browsers forbid setting
 * that header from fetch(), but they send Referer automatically, which Nominatim
 * accepts as the identifier for browser traffic. Self-host (VITE_NOMINATIM_URL)
 * for anything beyond light use.
 */

import { NOMINATIM_URL } from "./osm";

export interface GeocodeSuggestion {
  /** Nominatim's place_id — stable enough to use as a React key. */
  id: string;
  /** Full formatted address, e.g. "12 Ngong Road, Nairobi, Kenya". */
  address: string;
  /** [lng, lat] — GeoJSON order, matching what the API stores. */
  coordinates: [number, number];
}

/**
 * Search for addresses matching `query`.
 *
 * @param countryCode ISO 3166-1 alpha-2 filter, e.g. "KE". Nominatim's
 *   `countrycodes` is a hard filter rather than Google's soft bias, which is the
 *   stricter behaviour but the right one for a single-market app.
 */
export async function searchAddress(
  query: string,
  countryCode?: string,
  signal?: AbortSignal
): Promise<GeocodeSuggestion[]> {
  const params = new URLSearchParams({
    q: query,
    format: "jsonv2",
    addressdetails: "1",
    limit: "6",
  });
  if (countryCode) params.set("countrycodes", countryCode.toLowerCase());

  const res = await fetch(`${NOMINATIM_URL}/search?${params.toString()}`, {
    signal,
    headers: { Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`Address lookup failed (${res.status})`);

  const data = await res.json();
  if (!Array.isArray(data)) return [];

  return data.map((item: any, idx: number) => ({
    id: String(item.place_id ?? idx),
    address: item.display_name ?? "",
    // Nominatim returns lat/lon as strings.
    coordinates: [Number(item.lon), Number(item.lat)] as [number, number],
  }));
}

/** Coordinates → address. Used where a map pin or GPS fix needs a label. */
export async function reverseGeocode(
  lat: number,
  lng: number,
  signal?: AbortSignal
): Promise<string | null> {
  const params = new URLSearchParams({
    lat: String(lat),
    lon: String(lng),
    format: "jsonv2",
  });

  const res = await fetch(`${NOMINATIM_URL}/reverse?${params.toString()}`, {
    signal,
    headers: { Accept: "application/json" },
  });
  if (!res.ok) return null;

  const data = await res.json();
  return data?.display_name ?? null;
}
