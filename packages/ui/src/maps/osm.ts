/**
 * OpenStreetMap service endpoints and shared geo helpers.
 *
 * Replaces the former Google Maps JS API loader. Leaflet ships as an npm
 * dependency rather than an injected <script>, so there is no async load step
 * and no API key — hence no `loading`/`no-key` gate anywhere in the map stack.
 *
 * Both endpoints default to the public community instances, which are free but
 * rate-limited and explicitly not intended for heavy production traffic. Point
 * the two env vars at self-hosted instances to lift that ceiling; no code
 * change is required.
 *
 *   VITE_NOMINATIM_URL   default https://nominatim.openstreetmap.org
 *   VITE_OSRM_URL        default https://router.project-osrm.org
 */

const env = (key: string): string =>
  ((import.meta as any).env?.[key] as string | undefined) ?? "";

export const NOMINATIM_URL =
  env("VITE_NOMINATIM_URL") || "https://nominatim.openstreetmap.org";

export const OSRM_URL = env("VITE_OSRM_URL") || "https://router.project-osrm.org";

/** OSM tile server. Attribution is required by the ODbL licence — see MAP_ATTRIBUTION. */
export const TILE_URL = "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";

export const MAP_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

/** Metres between two lat/lng pairs — used to throttle route requests. */
export function distanceMetres(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number }
): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** "12 min" / "1 hr 5 min" — mirrors the phrasing the Directions API used to return. */
export function formatDuration(seconds: number): string {
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${mins} min`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem ? `${hrs} hr ${rem} min` : `${hrs} hr`;
}

/** "850 m" / "4.2 km" — mirrors the Directions API's distance strings. */
export function formatDistance(metres: number): string {
  if (metres < 1000) return `${Math.round(metres)} m`;
  return `${(metres / 1000).toFixed(1)} km`;
}
