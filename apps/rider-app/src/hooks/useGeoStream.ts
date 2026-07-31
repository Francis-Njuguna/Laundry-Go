import { useEffect, useRef, useState } from "react";
import type { Socket } from "socket.io-client";

export type GeoStatus = "idle" | "acquiring" | "streaming" | "denied" | "unavailable" | "error";

interface UseGeoStreamResult {
  /** Latest fix as [lng, lat] — GeoJSON order, matching the API. */
  position: [number, number] | null;
  status: GeoStatus;
  accuracy: number | null;
  error: string;
}

/**
 * Streams the rider's GPS to the backend while they are on an active job.
 *
 * The socket handler gates broadcast on a Redis `rider:activeOrder` key, so pings
 * sent outside a job are stored but never fan out to customers — safe, but wasteful.
 * `enabled` should therefore track "online AND on a job".
 *
 * Emits are throttled to one per MIN_EMIT_MS regardless of how chatty the device is;
 * watchPosition on a moving phone can fire several times a second.
 */
const MIN_EMIT_MS = 4000;

export function useGeoStream(enabled: boolean, socket: Socket | null): UseGeoStreamResult {
  const [position, setPosition] = useState<[number, number] | null>(null);
  const [status, setStatus] = useState<GeoStatus>("idle");
  const [accuracy, setAccuracy] = useState<number | null>(null);
  const [error, setError] = useState("");
  const lastEmitRef = useRef(0);

  useEffect(() => {
    if (!enabled) {
      setStatus("idle");
      return;
    }

    if (!("geolocation" in navigator)) {
      setStatus("unavailable");
      setError("This device has no geolocation support.");
      return;
    }

    setStatus("acquiring");

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const coords: [number, number] = [pos.coords.longitude, pos.coords.latitude];
        setPosition(coords);
        setAccuracy(pos.coords.accuracy);
        setStatus("streaming");
        setError("");

        const now = Date.now();
        if (socket?.connected && now - lastEmitRef.current >= MIN_EMIT_MS) {
          lastEmitRef.current = now;
          socket.emit("rider:updateLocation", {
            location: { type: "Point", coordinates: coords },
          });
        }
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setStatus("denied");
          setError("Location permission denied. The customer cannot see your position.");
        } else {
          setStatus("error");
          setError(err.message || "Could not get your location.");
        }
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 }
    );

    return () => navigator.geolocation.clearWatch(watchId);
  }, [enabled, socket]);

  return { position, status, accuracy, error };
}
