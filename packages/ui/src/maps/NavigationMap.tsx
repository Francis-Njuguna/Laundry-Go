import React, { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { MAP_ATTRIBUTION, TILE_URL, distanceMetres } from "./osm";
import { fetchRoute, RouteStep } from "./routing";

/**
 * A turn-by-turn entry.
 *
 * Formerly `instructionHtml`, holding pre-formatted markup from the Directions
 * API. OSRM returns structured maneuvers instead, so the instruction is now
 * plain text and is rendered as text — no `dangerouslySetInnerHTML`.
 */
export type NavigationStep = RouteStep;

export interface NavigationMapProps {
  /** Rider's current GPS position [lng, lat] */
  origin?: [number, number];
  /** Where the rider is heading [lng, lat] */
  destination: [number, number];
  /** Shown above the step list, e.g. "Pickup — 12 Ngong Road" */
  destinationLabel?: string;
  className?: string;
}

/** Circular CSS marker — replaces SymbolPath.CIRCLE, and needs no image asset. */
function dotIcon(color: string, size: number, ring: number): L.DivIcon {
  return L.divIcon({
    className: "",
    html: `<span style="display:block;width:${size}px;height:${size}px;border-radius:9999px;background:${color};border:${ring}px solid #fff;box-shadow:0 1px 3px rgba(0,0,0,.4)"></span>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
}

/**
 * Rider-facing navigation: route from the rider's live GPS to the current leg's
 * destination, plus turn-by-turn steps.
 *
 * The rider's GPS updates every few seconds and OSRM's public instance is a
 * shared community resource, so the route is only re-requested once the rider
 * has moved >150m from the last request point. Steps and ETA persist between
 * refreshes.
 */
export function NavigationMap({
  origin,
  destination,
  destinationLabel,
  className = "",
}: NavigationMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const routeLineRef = useRef<L.Polyline | null>(null);
  const riderMarkerRef = useRef<L.Marker | null>(null);
  const lastRouteOriginRef = useRef<{ lat: number; lng: number } | null>(null);

  const [steps, setSteps] = useState<NavigationStep[]>([]);
  const [eta, setEta] = useState<string | null>(null);
  const [distance, setDistance] = useState<string | null>(null);
  const [routeError, setRouteError] = useState("");

  // Initialize the map centred on the destination — it is known before GPS arrives.
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const [destLng, destLat] = destination;
    const map = L.map(containerRef.current, {
      center: [destLat, destLng],
      zoom: 14,
      zoomControl: true,
      attributionControl: true,
    });

    L.tileLayer(TILE_URL, { attribution: MAP_ATTRIBUTION, maxZoom: 19 }).addTo(map);

    // Destination pin. The Google renderer drew this for us; with Leaflet the
    // route line and the pin are separate layers, which is why the rider marker
    // below can move without the route being redrawn.
    L.marker([destLat, destLng], {
      icon: dotIcon("#2563eb", 20, 2),
      title: destinationLabel || "Destination",
    })
      .addTo(map)
      .bindTooltip(destinationLabel || "Destination");

    requestAnimationFrame(() => map.invalidateSize());

    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      routeLineRef.current = null;
      riderMarkerRef.current = null;
    };
  }, [destination, destinationLabel]);

  // Move the rider marker on every GPS tick; re-route only on significant movement.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !origin) return;

    const [lng, lat] = origin;
    const pos = { lat, lng };

    if (!riderMarkerRef.current) {
      riderMarkerRef.current = L.marker([lat, lng], {
        icon: dotIcon("#eab308", 16, 3),
        title: "You",
        zIndexOffset: 999,
      })
        .addTo(map)
        .bindTooltip("You");
    } else {
      riderMarkerRef.current.setLatLng([lat, lng]);
    }

    const last = lastRouteOriginRef.current;
    if (last && distanceMetres(last, pos) <= 150) return;
    lastRouteOriginRef.current = pos;

    const controller = new AbortController();
    const [destLng, destLat] = destination;

    fetchRoute(pos, { lat: destLat, lng: destLng }, controller.signal)
      .then((route) => {
        const activeMap = mapRef.current;
        if (!activeMap || controller.signal.aborted) return;

        if (routeLineRef.current) routeLineRef.current.remove();
        routeLineRef.current = L.polyline(route.coordinates, {
          color: "#2563eb",
          weight: 5,
          opacity: 0.8,
        }).addTo(activeMap);

        activeMap.fitBounds(routeLineRef.current.getBounds(), { padding: [40, 40] });

        setEta(route.durationText);
        setDistance(route.distanceText);
        setSteps(route.steps);
        setRouteError("");
      })
      .catch((err) => {
        if (err?.name === "AbortError") return;
        console.error("Route request failed", err);
        setRouteError("Could not calculate a route right now.");
      });

    return () => controller.abort();
  }, [origin, destination]);

  return (
    <div className="flex flex-col gap-3">
      <div className="relative">
        <div ref={containerRef} className={className} />
        {(eta || distance) && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-[1000] bg-white/95 backdrop-blur px-4 py-2 rounded-xl shadow-lg border border-gray-200 flex items-center gap-3">
            {eta && <span className="text-sm font-semibold text-gray-900">{eta}</span>}
            {distance && <span className="text-xs text-gray-500">{distance}</span>}
          </div>
        )}
        {!origin && (
          <div className="absolute inset-x-0 bottom-3 z-[1000] mx-auto w-fit bg-amber-50 border border-amber-200 text-amber-800 text-xs px-3 py-1.5 rounded-lg">
            Waiting for GPS…
          </div>
        )}
      </div>

      {routeError && <p className="text-xs text-red-600">{routeError}</p>}

      {steps.length > 0 && (
        <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
          <div className="px-4 py-2 border-b border-gray-100 bg-gray-50">
            <h3 className="text-xs font-semibold text-gray-700 uppercase tracking-wide">
              {destinationLabel ? `Directions — ${destinationLabel}` : "Directions"}
            </h3>
          </div>
          <ol className="divide-y divide-gray-50 max-h-64 overflow-y-auto">
            {steps.map((step, idx) => (
              <li key={idx} className="flex gap-3 px-4 py-2.5">
                <span className="flex-shrink-0 w-5 h-5 rounded-full bg-brand-100 text-brand-700 text-xs font-semibold flex items-center justify-center">
                  {idx + 1}
                </span>
                <div className="min-w-0">
                  <p className="text-sm text-gray-800">{step.instruction}</p>
                  {step.distanceText && (
                    <p className="text-xs text-gray-400 mt-0.5">{step.distanceText}</p>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
