import React, { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { MAP_ATTRIBUTION, TILE_URL, distanceMetres } from "./osm";
import { fetchRoute } from "./routing";

export interface LiveTrackingMapProps {
  /** Shop location [lng, lat] */
  shopLocation: [number, number];
  /** Customer pickup/dropoff location [lng, lat] */
  customerLocation: [number, number];
  /** Live rider GPS [lng, lat], updates in real time via socket */
  riderLocation?: [number, number];
  /** Container class for styling */
  className?: string;
}

const FIT_PADDING: L.PointExpression = [50, 50];

/**
 * Circular CSS marker. Leaflet's default marker is a PNG resolved relative to
 * the CSS file, which breaks under bundlers; a divIcon keeps the map free of
 * image assets entirely and reproduces the old SymbolPath.CIRCLE styling.
 */
function dotIcon(color: string): L.DivIcon {
  return L.divIcon({
    className: "",
    html: `<span style="display:block;width:20px;height:20px;border-radius:9999px;background:${color};border:2px solid #fff;box-shadow:0 1px 3px rgba(0,0,0,.4)"></span>`,
    iconSize: [20, 20],
    iconAnchor: [10, 10],
  });
}

/** Triangular rider marker — the stand-in for FORWARD_CLOSED_ARROW. */
function riderIcon(): L.DivIcon {
  return L.divIcon({
    className: "",
    html: `<span style="display:block;width:0;height:0;border-left:8px solid transparent;border-right:8px solid transparent;border-bottom:16px solid #eab308;filter:drop-shadow(0 0 1px #fff) drop-shadow(0 1px 2px rgba(0,0,0,.4))"></span>`,
    iconSize: [16, 16],
    iconAnchor: [8, 8],
  });
}

/**
 * Renders a map with three markers (shop, customer, rider) and auto-fits bounds.
 * When the rider is moving, requests route + ETA once per significant displacement.
 * Throttled so a shared public OSRM instance is not hit on every GPS ping.
 */
export function LiveTrackingMap({
  shopLocation,
  customerLocation,
  riderLocation,
  className = "",
}: LiveTrackingMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const riderMarkerRef = useRef<L.Marker | null>(null);
  const routeLineRef = useRef<L.Polyline | null>(null);

  const [eta, setEta] = useState<string | null>(null);
  const lastRouteRequestRef = useRef<{ lat: number; lng: number } | null>(null);

  // Initialize map
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const [shopLng, shopLat] = shopLocation;
    const [custLng, custLat] = customerLocation;

    const map = L.map(containerRef.current, {
      center: [shopLat, shopLng],
      zoom: 14,
      zoomControl: true,
      attributionControl: true,
    });

    L.tileLayer(TILE_URL, { attribution: MAP_ATTRIBUTION, maxZoom: 19 }).addTo(map);

    L.marker([shopLat, shopLng], { icon: dotIcon("#2563eb"), title: "Laundry Shop" })
      .addTo(map)
      .bindTooltip("Laundry Shop");

    L.marker([custLat, custLng], { icon: dotIcon("#16a34a"), title: "Your Address" })
      .addTo(map)
      .bindTooltip("Your Address");

    map.fitBounds(
      L.latLngBounds([
        [shopLat, shopLng],
        [custLat, custLng],
      ]),
      { padding: FIT_PADDING }
    );

    // The container is sized by Tailwind classes that may not have applied at
    // the moment Leaflet measured it; recompute once layout settles.
    requestAnimationFrame(() => map.invalidateSize());

    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      riderMarkerRef.current = null;
      routeLineRef.current = null;
    };
  }, [shopLocation, customerLocation]);

  // Update rider marker + request route when rider moves significantly
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !riderLocation) return;

    const [riderLng, riderLat] = riderLocation;
    const pos = { lat: riderLat, lng: riderLng };

    if (!riderMarkerRef.current) {
      riderMarkerRef.current = L.marker([riderLat, riderLng], {
        icon: riderIcon(),
        title: "Rider",
      })
        .addTo(map)
        .bindTooltip("Rider");
    } else {
      riderMarkerRef.current.setLatLng([riderLat, riderLng]);
    }

    // Fit bounds including rider
    map.fitBounds(
      L.latLngBounds([
        [shopLocation[1], shopLocation[0]],
        [customerLocation[1], customerLocation[0]],
        [riderLat, riderLng],
      ]),
      { padding: FIT_PADDING }
    );

    // Throttle route requests: only when rider moves >200m from the last request point.
    const last = lastRouteRequestRef.current;
    if (last && distanceMetres(last, pos) <= 200) return;
    lastRouteRequestRef.current = pos;

    const controller = new AbortController();
    fetchRoute(
      pos,
      { lat: customerLocation[1], lng: customerLocation[0] },
      controller.signal
    )
      .then((route) => {
        const activeMap = mapRef.current;
        if (!activeMap || controller.signal.aborted) return;

        if (routeLineRef.current) routeLineRef.current.remove();
        routeLineRef.current = L.polyline(route.coordinates, {
          color: "#eab308",
          opacity: 0.7,
          weight: 4,
        }).addTo(activeMap);

        setEta(route.durationText);
      })
      .catch((err) => {
        if (err?.name === "AbortError") return;
        console.error("Route request failed", err);
      });

    return () => controller.abort();
  }, [riderLocation, shopLocation, customerLocation]);

  return (
    <div className="relative">
      <div ref={containerRef} className={className} />
      {riderLocation && eta && (
        <div className="absolute top-4 left-1/2 -translate-x-1/2 z-[1000] bg-white/95 backdrop-blur px-4 py-2 rounded-xl shadow-lg border border-gray-200 flex items-center gap-2">
          <span className="text-sm font-semibold text-gray-900">ETA: {eta}</span>
        </div>
      )}
    </div>
  );
}
