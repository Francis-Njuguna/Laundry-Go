import React, { useEffect, useRef, useState } from "react";
import { useGoogleMaps } from "./useGoogleMaps";

export interface PlaceResult {
  address: string;
  /** [lng, lat] — matches the GeoJSON order used by the API */
  coordinates: [number, number];
}

export interface AddressAutocompleteProps {
  label?: string;
  value: string;
  onChange: (address: string) => void;
  /** Fired only when a place with real coordinates is chosen */
  onPlaceSelected: (place: PlaceResult) => void;
  placeholder?: string;
  required?: boolean;
  /** Bias results toward a region, e.g. "KE" */
  country?: string;
}

/**
 * Places-backed address field. Falls back to a plain text input when Maps is
 * unavailable, so address entry still works without an API key — the caller
 * keeps whatever coordinates it already had in that case.
 */
export function AddressAutocomplete({
  label,
  value,
  onChange,
  onPlaceSelected,
  placeholder = "Start typing an address…",
  required,
  country = "KE",
}: AddressAutocompleteProps) {
  const { status } = useGoogleMaps(["places"]);
  const inputRef = useRef<HTMLInputElement>(null);
  const autocompleteRef = useRef<google.maps.places.Autocomplete | null>(null);
  const [warning, setWarning] = useState("");

  useEffect(() => {
    if (status !== "ready" || !inputRef.current || autocompleteRef.current) return;

    const autocomplete = new google.maps.places.Autocomplete(inputRef.current, {
      fields: ["formatted_address", "geometry", "name"],
      componentRestrictions: country ? { country } : undefined,
    });
    autocompleteRef.current = autocomplete;

    autocomplete.addListener("place_changed", () => {
      const place = autocomplete.getPlace();
      const loc = place.geometry?.location;
      if (!loc) {
        // Happens when the user submits free text without picking a suggestion.
        setWarning("Pick a suggestion from the list so we can locate you precisely.");
        return;
      }
      setWarning("");
      const address = place.formatted_address ?? place.name ?? "";
      onChange(address);
      onPlaceSelected({ address, coordinates: [loc.lng(), loc.lat()] });
    });
  }, [status, country, onChange, onPlaceSelected]);

  return (
    <div className="flex flex-col gap-1 w-full">
      {label && <label className="text-sm font-medium text-gray-700">{label}</label>}
      <input
        ref={inputRef}
        type="text"
        className="w-full px-3 py-2 rounded-xl border border-gray-300 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-transparent"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        required={required}
        // Chrome ignores autocomplete="off" on Places-bound inputs; this is the workaround.
        autoComplete="new-password"
      />
      {warning && <p className="text-xs text-amber-600">{warning}</p>}
      {status === "no-key" && (
        <p className="text-xs text-gray-400">
          Address suggestions need a Google Maps API key — typing still works.
        </p>
      )}
    </div>
  );
}
