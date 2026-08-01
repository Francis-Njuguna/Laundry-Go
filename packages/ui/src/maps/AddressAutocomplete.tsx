import React, { useEffect, useRef, useState } from "react";
import { GeocodeSuggestion, searchAddress } from "./geocoding";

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

/** Nominatim's usage policy caps at ~1 req/s; 450ms of idle typing stays well inside it. */
const DEBOUNCE_MS = 450;
const MIN_QUERY_LENGTH = 3;

/**
 * Nominatim-backed address field. Suggestions are fetched on debounced typing
 * and rendered in an owned dropdown — unlike the Places widget, which bound
 * itself to the input element and drew its own list.
 *
 * Free-typing always works: if the user never picks a suggestion the caller
 * keeps whatever coordinates it already had, exactly as before.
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
  const [suggestions, setSuggestions] = useState<GeocodeSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [warning, setWarning] = useState("");

  const wrapperRef = useRef<HTMLDivElement>(null);
  /**
   * Suppresses the next search. Picking a suggestion pushes its address up
   * through onChange, which comes back down as a new `value` — without this the
   * component would immediately re-query the address it just resolved.
   */
  const skipNextSearchRef = useRef(false);

  useEffect(() => {
    if (skipNextSearchRef.current) {
      skipNextSearchRef.current = false;
      return;
    }

    const query = value.trim();
    if (query.length < MIN_QUERY_LENGTH) {
      setSuggestions([]);
      setOpen(false);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => {
      setLoading(true);
      searchAddress(query, country, controller.signal)
        .then((results) => {
          if (controller.signal.aborted) return;
          setSuggestions(results);
          setOpen(results.length > 0);
          setWarning(
            results.length === 0 ? "No matching address found — you can keep typing." : ""
          );
        })
        .catch((err) => {
          if (err?.name === "AbortError") return;
          console.error("Address lookup failed", err);
          setWarning("Address suggestions are unavailable — typing still works.");
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [value, country]);

  // Close the dropdown on outside click.
  useEffect(() => {
    if (!open) return;
    function onDocumentClick(e: MouseEvent) {
      if (!wrapperRef.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDocumentClick);
    return () => document.removeEventListener("mousedown", onDocumentClick);
  }, [open]);

  function select(suggestion: GeocodeSuggestion) {
    skipNextSearchRef.current = true;
    setOpen(false);
    setSuggestions([]);
    setWarning("");
    onChange(suggestion.address);
    onPlaceSelected({
      address: suggestion.address,
      coordinates: suggestion.coordinates,
    });
  }

  return (
    <div className="flex flex-col gap-1 w-full relative" ref={wrapperRef}>
      {label && <label className="text-sm font-medium text-gray-700">{label}</label>}
      <div className="relative">
        <input
          type="text"
          className="w-full px-3 py-2 rounded-xl border border-gray-300 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-transparent"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onFocus={() => suggestions.length > 0 && setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "Escape") setOpen(false);
          }}
          placeholder={placeholder}
          required={required}
          // Keeps the browser's own saved-address dropdown from covering ours.
          autoComplete="off"
        />
        {loading && (
          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-gray-400">
            …
          </span>
        )}
      </div>

      {open && suggestions.length > 0 && (
        <ul className="absolute z-50 top-full left-0 right-0 mt-1 bg-white border border-gray-200 rounded-xl shadow-lg max-h-60 overflow-y-auto">
          {suggestions.map((suggestion) => (
            <li key={suggestion.id}>
              <button
                type="button"
                className="w-full text-left px-3 py-2 text-sm text-gray-700 hover:bg-brand-50 focus:bg-brand-50 focus:outline-none"
                onClick={() => select(suggestion)}
              >
                {suggestion.address}
              </button>
            </li>
          ))}
        </ul>
      )}

      {warning && <p className="text-xs text-amber-600">{warning}</p>}
    </div>
  );
}
