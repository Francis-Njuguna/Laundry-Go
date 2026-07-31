import { useEffect, useState } from "react";
import { loadGoogleMaps, MissingMapsKeyError, MapsLoadStatus } from "./loader";

/**
 * Loads the Maps JS API and reports status. `no-key` is separated from `error`
 * so callers can show "maps not configured" guidance rather than a failure.
 */
export function useGoogleMaps(libraries?: string[]): { status: MapsLoadStatus } {
  const [status, setStatus] = useState<MapsLoadStatus>("loading");

  useEffect(() => {
    let cancelled = false;

    loadGoogleMaps(libraries)
      .then(() => {
        if (!cancelled) setStatus("ready");
      })
      .catch((err) => {
        if (cancelled) return;
        setStatus(err instanceof MissingMapsKeyError ? "no-key" : "error");
      });

    return () => {
      cancelled = true;
    };
    // `libraries` is a literal array at every call site; joining keeps the dep stable.
  }, [libraries?.join(",")]);

  return { status };
}
