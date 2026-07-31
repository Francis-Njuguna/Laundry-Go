/**
 * Singleton loader for the Google Maps JavaScript API.
 *
 * The API can only be injected once per page, so every caller shares one promise.
 * A missing key resolves to a distinct `no-key` failure rather than hanging, which
 * lets the UI degrade to a non-map fallback instead of rendering an empty panel.
 */

export type MapsLoadStatus = "loading" | "ready" | "error" | "no-key";

export class MissingMapsKeyError extends Error {
  constructor() {
    super("VITE_GOOGLE_MAPS_API_KEY is not set");
    this.name = "MissingMapsKeyError";
  }
}

const CALLBACK_NAME = "__laundrygoMapsReady";
const DEFAULT_LIBRARIES = ["places"];

let loadPromise: Promise<void> | null = null;

/** Reads the key from Vite's env. Apps load it from the monorepo-root .env. */
export function getMapsApiKey(): string {
  return (import.meta as any).env?.VITE_GOOGLE_MAPS_API_KEY ?? "";
}

export function loadGoogleMaps(libraries: string[] = DEFAULT_LIBRARIES): Promise<void> {
  if (loadPromise) return loadPromise;

  const apiKey = getMapsApiKey();
  if (!apiKey) {
    loadPromise = Promise.reject(new MissingMapsKeyError());
    // Swallow the unhandled-rejection warning; callers still see it via .catch
    loadPromise.catch(() => {});
    return loadPromise;
  }

  // Already present (e.g. a second app mounted in the same document).
  if (typeof window !== "undefined" && (window as any).google?.maps) {
    loadPromise = Promise.resolve();
    return loadPromise;
  }

  loadPromise = new Promise<void>((resolve, reject) => {
    (window as any)[CALLBACK_NAME] = () => {
      delete (window as any)[CALLBACK_NAME];
      resolve();
    };

    const params = new URLSearchParams({
      key: apiKey,
      callback: CALLBACK_NAME,
      loading: "async",
    });
    if (libraries.length) params.set("libraries", libraries.join(","));

    const script = document.createElement("script");
    script.src = `https://maps.googleapis.com/maps/api/js?${params.toString()}`;
    script.async = true;
    script.onerror = () => {
      delete (window as any)[CALLBACK_NAME];
      loadPromise = null; // allow a retry on remount
      reject(new Error("Failed to load the Google Maps script"));
    };
    document.head.appendChild(script);
  });

  return loadPromise;
}

/** Metres between two lat/lng pairs — used to throttle billed Directions calls. */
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
