/**
 * OSRM routing — the replacement for google.maps.DirectionsService.
 *
 * Returns the same three things the Directions API did and the components still
 * need: a polyline to draw, an ETA/distance pair, and turn-by-turn steps.
 *
 * OSRM has no per-request key. It is a plain GET, so the former "throttle to
 * avoid billing spikes" reasoning becomes "throttle to respect a shared public
 * instance" — the call sites keep their displacement thresholds either way.
 */

import { OSRM_URL, formatDistance, formatDuration } from "./osm";

/** A step in the turn-by-turn list. */
export interface RouteStep {
  /** Plain-text instruction. OSRM has no HTML in its output, unlike Directions. */
  instruction: string;
  distanceText: string;
}

export interface RouteResult {
  /** Route geometry as Leaflet-ready [lat, lng] pairs. */
  coordinates: Array<[number, number]>;
  durationText: string;
  distanceText: string;
  steps: RouteStep[];
}

/** OSRM maneuver → human instruction. OSRM returns a type/modifier pair, not prose. */
function describeStep(step: any): string {
  const type: string = step.maneuver?.type ?? "";
  const modifier: string = step.maneuver?.modifier ?? "";
  const road: string = step.name || "";
  const onRoad = road ? ` onto ${road}` : "";

  switch (type) {
    case "depart":
      return road ? `Head out on ${road}` : "Head out";
    case "arrive":
      return "Arrive at your destination";
    case "roundabout":
    case "rotary":
      return step.maneuver?.exit
        ? `At the roundabout, take exit ${step.maneuver.exit}${onRoad}`
        : `Take the roundabout${onRoad}`;
    case "merge":
      return `Merge${modifier ? ` ${modifier}` : ""}${onRoad}`;
    case "fork":
      return `Keep ${modifier || "straight"}${onRoad}`;
    case "end of road":
      return `At the end of the road, turn ${modifier || "ahead"}${onRoad}`;
    case "continue":
      return road ? `Continue on ${road}` : "Continue straight";
    case "new name":
      return road ? `Continue onto ${road}` : "Continue";
    case "turn":
    default:
      if (modifier === "straight") return `Continue straight${onRoad}`;
      return `Turn ${modifier || "ahead"}${onRoad}`;
  }
}

/**
 * Fetch a driving route. Throws on transport failure or an empty route so the
 * caller can surface its own error state.
 */
export async function fetchRoute(
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
  signal?: AbortSignal
): Promise<RouteResult> {
  // OSRM takes lng,lat — the opposite order to Leaflet.
  const coords = `${from.lng},${from.lat};${to.lng},${to.lat}`;
  const url =
    `${OSRM_URL}/route/v1/driving/${coords}` +
    `?overview=full&geometries=geojson&steps=true`;

  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Routing failed (${res.status})`);

  const data = await res.json();
  if (data.code !== "Ok" || !data.routes?.length) {
    throw new Error(data.message || "No route found");
  }

  const route = data.routes[0];
  const leg = route.legs?.[0];

  return {
    // GeoJSON is [lng, lat]; Leaflet wants [lat, lng].
    coordinates: (route.geometry?.coordinates ?? []).map(
      ([lng, lat]: [number, number]) => [lat, lng] as [number, number]
    ),
    durationText: formatDuration(route.duration ?? 0),
    distanceText: formatDistance(route.distance ?? 0),
    steps: (leg?.steps ?? []).map((s: any) => ({
      instruction: describeStep(s),
      distanceText: s.distance ? formatDistance(s.distance) : "",
    })),
  };
}
