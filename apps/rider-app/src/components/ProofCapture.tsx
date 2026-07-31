import React, { useRef, useState } from "react";
import { Button } from "@laundrygo/ui";
import { compressToDataUrl } from "../lib/image";

interface ProofCaptureProps {
  /** Data URL of the captured photo, or null if nothing captured yet. */
  value: string | null;
  onChange: (dataUrl: string | null) => void;
  label?: string;
}

/**
 * Photo proof for a handover.
 *
 * `capture="environment"` opens the rear camera directly on mobile and falls back to
 * a normal file picker on desktop, so the same control works in both places.
 */
export default function ProofCapture({ value, onChange, label }: ProofCaptureProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Reset so picking the same file twice still fires a change event.
    e.target.value = "";
    if (!file) return;

    setBusy(true);
    setError("");
    try {
      onChange(await compressToDataUrl(file));
    } catch (err: any) {
      setError(err.message || "Could not process that photo.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <p className="text-sm font-medium text-gray-700 mb-2">
        {label ?? "Photo proof"} <span className="text-red-500">*</span>
      </p>

      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleFile}
        className="hidden"
      />

      {value ? (
        <div className="relative">
          <img
            src={value}
            alt="Handover proof"
            className="w-full h-48 object-cover rounded-2xl border border-gray-200"
          />
          <button
            type="button"
            onClick={() => onChange(null)}
            className="absolute top-2 right-2 bg-white/90 text-gray-700 text-xs px-3 py-1.5 rounded-full shadow hover:bg-white"
          >
            Retake
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={busy}
          className="w-full h-32 rounded-2xl border-2 border-dashed border-gray-300 text-gray-500 flex flex-col items-center justify-center gap-2 hover:border-yellow-400 hover:text-yellow-600 disabled:opacity-50"
        >
          <svg className="h-7 w-7" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z"
            />
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" />
          </svg>
          <span className="text-sm font-medium">{busy ? "Processing…" : "Take a photo"}</span>
        </button>
      )}

      {error && <p className="text-xs text-red-600 mt-2">{error}</p>}
    </div>
  );
}
