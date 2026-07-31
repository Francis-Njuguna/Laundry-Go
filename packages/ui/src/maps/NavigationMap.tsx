import React, { useEffect, useRef, useState } from "react";
import { useGoogleMaps } from "./useGoogleMaps";
import { Spinner } from "../components/Spinner";
import { distanceMetres } from "./loader";

export interface NavigationStep {
  /** HTML instruction string from the Directions API, e.g. "Turn <b>left</b> onto…" */
  instructionHtml: string;
  distanceText: string;
}

export interface NavigationMapProps {
  /** Rider's current GPS position [lng, lat] */
  origin?: [number, number];
  /** Where the rider is heading [lng, lat] */
  destination: [number, number];
  /** Shown above the step list, e.g. "Pickup — 12 Ngong Road" */
  destinationLabel?: string;
  className?: string;
}

/**
 * Rider-facing navigation: route from the rider's live GPS to the current leg's
 * destination, plus turn-by-turn steps.
 *
 * Directions is a billed call and the rider's GPS updates every few seconds, so the
 * route is only re-requested once the rider has moved >150m from the last request
 * point. Steps and ETA persist between refreshes.
 */
export function NavigationMap({
  origin,
  destination,
  destinationLabel,
  className = "",
}: NavigationMapProps) {
  const { status } = useGoogleMaps(["places", "geometry"]);
  const mapRef = useRef<HTMLDivElement>(null);
  const googleMapRef = useRef<google.maps.Map | null>(null);
  const rendererRef = useRef<google.maps.DirectionsRenderer | null>(null);
  const riderMarkerRef = useRef<google.maps.Marker | null>(null);
  const lastRouteOriginRef = useRef<{ lat: number; lng: number } | null>(null);

  const [steps, setSteps] = useState<NavigationStep[]>([]);
  const [eta, setEta] = useState<string | null>(null);
  const [distance, setDistance] = useState<string | null>(null);
  const [routeError, setRouteError] = useState("");

  // Initialize the map centred on the destination — it is known before GPS arrives.
  useEffect(() => {
    if (status !== "ready" || !mapRef.current || googleMapRef.current) return;

    const [destLng, destLat] = destination;
    const map = new google.maps.Map(mapRef.current, {
      center: { lat: destLat, lng: destLng },
      zoom: 14,
      mapTypeControl: false,
      streetViewControl: false,
      zoomControl: true,
    });
    googleMapRef.current = map;

    // The renderer draws the route line and the destination pin; the rider's own
    // marker is managed separately so it can move without redrawing the route.
    rendererRef.current = new google.maps.DirectionsRenderer({
      map,
      suppressMarkers: false,
      polylineOptions: { strokeColor: "#2563eb", strokeWeight: 5, strokeOpacity: 0.8 },
    });
  }, [status, destination]);

  // Move the rider marker on every GPS tick; re-route only on significant movement.
  useEffect(() => {
    if (status !== "ready" || !googleMapRef.current || !origin) return;

    const [lng, lat] = origin;
    const pos = { lat, lng };

    if (!riderMarkerRef.current) {
      riderMarkerRef.current = new google.maps.Marker({
        position: pos,
        map: googleMapRef.current,
        title: "You",
        zIndex: 999,
        icon: {
          path: google.maps.SymbolPath.CIRCLE,
          scale: 8,
          fillColor: "#eab308",
          fillOpacity: 1,
          strokeColor: "#fff",
          strokeWeight: 3,
        },
      });
    } else {
      riderMarkerRef.current.setPosition(pos);
    }

    const last = lastRouteOriginRef.current;
    if (!last || distanceMetres(last, pos) > 150) {
      lastRouteOriginRef.current = pos;
      void fetchRoute(pos);
    }
  }, [status, origin, destination]);

  async function fetchRoute(from: { lat: number; lng: number }) {
    if (!rendererRef.current) return;
    try {
      const service = new google.maps.DirectionsService();
      const [destLng, destLat] = destination;
      const result = await service.route({
        origin: from,
        destination: { lat: destLat, lng: destLng },
        travelMode: google.maps.TravelMode.DRIVING,
      });

      const leg = result.routes[0]?.legs[0];
      if (!leg) return;

      rendererRef.current.setDirections(result);
      setEta(leg.duration?.text ?? null);
      setDistance(leg.distance?.text ?? null);
      setSteps(
        leg.steps.map((s) => ({
          instructionHtml: s.instructions,
          distanceText: s.distance?.text ?? "",
        }))
      );
      setRouteError("");
    } catch (err) {
      console.error("Directions request failed", err);
      setRouteError("Could not calculate a route right now.");
    }
  }

  if (status === "loading") {
    return (
      <div className={`flex items-center justify-center bg-gray-100 ${className}`}>
        <Spinner size="lg" />
      </div>
    );
  }

  if (status === "no-key") {
    return (
      <div className={`flex flex-col items-center justify-center bg-gray-50 p-6 ${className}`}>
        <p className="text-sm text-gray-600 text-center mb-2">
          Navigation requires a Google Maps API key.
        </p>
        <p className="text-xs text-gray-400 text-center">
          Add <code className="bg-gray-200 px-1 rounded">VITE_GOOGLE_MAPS_API_KEY</code> to your{" "}
          <code>.env</code> at the project root.
        </p>
      </div>
    );
  }

  if (status === "error") {
    return (
      <div className={`flex items-center justify-center bg-red-50 text-red-700 p-4 ${className}`}>
        <p className="text-sm">Failed to load Google Maps.</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="relative">
        <div ref={mapRef} className={className} />
        {(eta || distance) && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 bg-white/95 backdrop-blur px-4 py-2 rounded-xl shadow-lg border border-gray-200 flex items-center gap-3">
            {eta && <span className="text-sm font-semibold text-gray-900">{eta}</span>}
            {distance && <span className="text-xs text-gray-500">{distance}</span>}
          </div>
        )}
        {!origin && (
          <div className="absolute inset-x-0 bottom-3 mx-auto w-fit bg-amber-50 border border-amber-200 text-amber-800 text-xs px-3 py-1.5 rounded-lg">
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
                  {/* Directions API returns pre-formatted HTML (bold street names, etc.) */}
                  <p
                    className="text-sm text-gray-800 [&_b]:font-semibold"
                    dangerouslySetInnerHTML={{ __html: step.instructionHtml }}
                  />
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
