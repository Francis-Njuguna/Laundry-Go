import React, { useEffect, useRef, useState } from "react";
import { useGoogleMaps } from "./useGoogleMaps";
import { Spinner } from "../components/Spinner";
import { distanceMetres } from "./loader";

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

/**
 * Renders a map with three markers (shop, customer, rider) and auto-fits bounds.
 * When the rider is moving, requests route + ETA once per significant displacement.
 * Throttled to avoid billing spikes from every GPS ping.
 */
export function LiveTrackingMap({
  shopLocation,
  customerLocation,
  riderLocation,
  className = "",
}: LiveTrackingMapProps) {
  const { status } = useGoogleMaps(["places", "geometry"]);
  const mapRef = useRef<HTMLDivElement>(null);
  const googleMapRef = useRef<google.maps.Map | null>(null);
  const shopMarkerRef = useRef<google.maps.Marker | null>(null);
  const customerMarkerRef = useRef<google.maps.Marker | null>(null);
  const riderMarkerRef = useRef<google.maps.Marker | null>(null);
  const routePolylineRef = useRef<google.maps.Polyline | null>(null);

  const [eta, setEta] = useState<string | null>(null);
  const lastRouteRequestRef = useRef<{ lat: number; lng: number } | null>(null);

  // Initialize map
  useEffect(() => {
    if (status !== "ready" || !mapRef.current || googleMapRef.current) return;

    const [shopLng, shopLat] = shopLocation;
    const map = new google.maps.Map(mapRef.current, {
      center: { lat: shopLat, lng: shopLng },
      zoom: 14,
      disableDefaultUI: false,
      zoomControl: true,
      mapTypeControl: false,
      streetViewControl: false,
    });

    googleMapRef.current = map;

    // Shop marker
    shopMarkerRef.current = new google.maps.Marker({
      position: { lat: shopLat, lng: shopLng },
      map,
      title: "Laundry Shop",
      icon: {
        path: google.maps.SymbolPath.CIRCLE,
        scale: 10,
        fillColor: "#2563eb",
        fillOpacity: 1,
        strokeColor: "#fff",
        strokeWeight: 2,
      },
    });

    // Customer marker
    const [custLng, custLat] = customerLocation;
    customerMarkerRef.current = new google.maps.Marker({
      position: { lat: custLat, lng: custLng },
      map,
      title: "Your Address",
      icon: {
        path: google.maps.SymbolPath.CIRCLE,
        scale: 10,
        fillColor: "#16a34a",
        fillOpacity: 1,
        strokeColor: "#fff",
        strokeWeight: 2,
      },
    });

    const bounds = new google.maps.LatLngBounds();
    bounds.extend({ lat: shopLat, lng: shopLng });
    bounds.extend({ lat: custLat, lng: custLng });
    map.fitBounds(bounds, { top: 50, bottom: 50, left: 50, right: 50 });
  }, [status, shopLocation, customerLocation]);

  // Update rider marker + request route when rider moves significantly
  useEffect(() => {
    if (!googleMapRef.current || !riderLocation) return;

    const [riderLng, riderLat] = riderLocation;
    const pos = { lat: riderLat, lng: riderLng };

    if (!riderMarkerRef.current) {
      riderMarkerRef.current = new google.maps.Marker({
        position: pos,
        map: googleMapRef.current,
        title: "Rider",
        icon: {
          path: google.maps.SymbolPath.FORWARD_CLOSED_ARROW,
          scale: 5,
          fillColor: "#eab308",
          fillOpacity: 1,
          strokeColor: "#fff",
          strokeWeight: 2,
        },
      });
    } else {
      riderMarkerRef.current.setPosition(pos);
    }

    // Fit bounds including rider
    const bounds = new google.maps.LatLngBounds();
    bounds.extend({ lat: shopLocation[1], lng: shopLocation[0] });
    bounds.extend({ lat: customerLocation[1], lng: customerLocation[0] });
    bounds.extend(pos);
    googleMapRef.current.fitBounds(bounds, { top: 50, bottom: 50, left: 50, right: 50 });

    // Throttle route requests: only when rider moves >200m from the last request point.
    const last = lastRouteRequestRef.current;
    if (!last || distanceMetres(last, pos) > 200) {
      lastRouteRequestRef.current = pos;
      fetchRoute(pos, { lat: customerLocation[1], lng: customerLocation[0] });
    }
  }, [riderLocation, shopLocation, customerLocation]);

  async function fetchRoute(
    origin: { lat: number; lng: number },
    destination: { lat: number; lng: number }
  ) {
    if (!googleMapRef.current) return;
    try {
      const service = new google.maps.DirectionsService();
      const result = await service.route({
        origin,
        destination,
        travelMode: google.maps.TravelMode.DRIVING,
      });

      if (result.routes[0]) {
        const route = result.routes[0];
        const leg = route.legs[0];

        // Draw polyline
        if (routePolylineRef.current) {
          routePolylineRef.current.setMap(null);
        }
        routePolylineRef.current = new google.maps.Polyline({
          path: route.overview_path,
          geodesic: true,
          strokeColor: "#eab308",
          strokeOpacity: 0.7,
          strokeWeight: 4,
          map: googleMapRef.current,
        });

        setEta(leg.duration?.text ?? null);
      }
    } catch (err) {
      console.error("Directions request failed", err);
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
          Live map requires a Google Maps API key.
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
    <div className="relative">
      <div ref={mapRef} className={className} />
      {riderLocation && eta && (
        <div className="absolute top-4 left-1/2 -translate-x-1/2 bg-white/95 backdrop-blur px-4 py-2 rounded-xl shadow-lg border border-gray-200 flex items-center gap-2">
          <span className="text-sm font-semibold text-gray-900">ETA: {eta}</span>
        </div>
      )}
    </div>
  );
}
