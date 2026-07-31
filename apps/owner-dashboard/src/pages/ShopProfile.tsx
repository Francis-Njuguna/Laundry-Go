import React, { useState } from "react";
import api from "../api/axios";
import { Card, Button, Input, Badge, AddressAutocomplete } from "@laundrygo/ui";

interface ShopProfileProps {
  shop: any;
  onUpdated: (shop: any) => void;
}

interface ServiceRow {
  name: string;
  price: number;
  estTurnaroundMins: number;
}

export default function ShopProfile({ shop, onUpdated }: ShopProfileProps) {
  const [name, setName] = useState(shop.name);
  const [address, setAddress] = useState(shop.address);
  const [open, setOpen] = useState(shop.hours?.open ?? "08:00");
  const [close, setClose] = useState(shop.hours?.close ?? "20:00");
  const [isActive, setIsActive] = useState<boolean>(shop.isActive ?? true);
  const [services, setServices] = useState<ServiceRow[]>(shop.services ?? []);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const updateService = (idx: number, patch: Partial<ServiceRow>) => {
    setServices((prev) => prev.map((s, i) => (i === idx ? { ...s, ...patch } : s)));
  };

  const addService = () => {
    setServices((prev) => [...prev, { name: "", price: 0, estTurnaroundMins: 60 }]);
  };

  const removeService = (idx: number) => {
    setServices((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);

    const cleaned = services
      .map((s) => ({ ...s, name: s.name.trim() }))
      .filter((s) => s.name.length > 0);

    if (cleaned.length !== services.length) {
      setMessage({ kind: "err", text: "Every service needs a name — blank rows were dropped." });
    }

    setSaving(true);
    try {
      const res = await api.patch(`/shops/${shop._id}`, {
        name,
        address,
        services: cleaned,
        hours: { open, close },
        isActive,
      });
      if (res.data.success) {
        setServices(res.data.data.services ?? []);
        onUpdated(res.data.data);
        setMessage({ kind: "ok", text: "Shop profile saved." });
      }
    } catch (err: any) {
      setMessage({ kind: "err", text: err.response?.data?.message || "Failed to save" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSave} className="flex flex-col gap-5 max-w-3xl">
      {message && (
        <div
          className={[
            "text-sm p-3 rounded-xl border",
            message.kind === "ok"
              ? "bg-green-50 text-green-700 border-green-200"
              : "bg-red-50 text-red-700 border-red-200",
          ].join(" ")}
        >
          {message.text}
        </div>
      )}

      <Card className="flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-gray-900">Shop Details</h2>
          <Badge color={isActive ? "green" : "gray"}>{isActive ? "Accepting orders" : "Closed"}</Badge>
        </div>

        <Input label="Shop Name" value={name} onChange={(e) => setName(e.target.value)} required />

        {/* Address is editable as free text; picking a suggestion is what gives us
            accurate coordinates, but the backend PATCH does not accept location
            changes, so this only updates the display address. */}
        <AddressAutocomplete
          label="Address"
          value={address}
          onChange={setAddress}
          onPlaceSelected={(place) => setAddress(place.address)}
        />

        <div className="grid grid-cols-2 gap-4">
          <Input
            label="Opens"
            type="time"
            value={open}
            onChange={(e) => setOpen(e.target.value)}
          />
          <Input
            label="Closes"
            type="time"
            value={close}
            onChange={(e) => setClose(e.target.value)}
          />
        </div>

        <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer">
          <input
            type="checkbox"
            checked={isActive}
            onChange={(e) => setIsActive(e.target.checked)}
            className="rounded border-gray-300 text-brand-600 focus:ring-brand-500"
          />
          Accept new orders (uncheck to hide this shop from customers)
        </label>
      </Card>

      <Card className="flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-gray-900">Services &amp; Pricing</h2>
            <p className="text-xs text-gray-500 mt-0.5">
              Prices are per item. Customers are quoted from these, so a missing
              service means those items are priced at zero.
            </p>
          </div>
          <Button type="button" size="sm" variant="secondary" onClick={addService}>
            + Add
          </Button>
        </div>

        {services.length === 0 ? (
          <p className="text-xs text-gray-400 py-2">
            No services yet. Add at least one so customers can order.
          </p>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="hidden sm:grid grid-cols-[1fr_100px_120px_36px] gap-2 text-xs font-medium text-gray-500 px-1">
              <span>Service</span>
              <span>Price (KES)</span>
              <span>Turnaround (min)</span>
              <span />
            </div>
            {services.map((svc, idx) => (
              <div
                key={idx}
                className="grid grid-cols-2 sm:grid-cols-[1fr_100px_120px_36px] gap-2 items-end"
              >
                <Input
                  value={svc.name}
                  onChange={(e) => updateService(idx, { name: e.target.value })}
                  placeholder="wash"
                />
                <Input
                  type="number"
                  min={0}
                  value={svc.price}
                  onChange={(e) => updateService(idx, { price: Number(e.target.value) })}
                />
                <Input
                  type="number"
                  min={0}
                  value={svc.estTurnaroundMins}
                  onChange={(e) =>
                    updateService(idx, { estTurnaroundMins: Number(e.target.value) })
                  }
                />
                <button
                  type="button"
                  onClick={() => removeService(idx)}
                  className="h-9 w-9 flex items-center justify-center rounded-xl border border-gray-200 text-gray-400 hover:text-red-600 hover:border-red-200"
                  aria-label={`Remove ${svc.name || "service"}`}
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        )}
      </Card>

      <div>
        <Button type="submit" loading={saving}>
          Save Changes
        </Button>
      </div>
    </form>
  );
}

interface CreateShopProps {
  onCreated: (shop: any) => void;
}

/**
 * Shown when an owner has no shop yet. Coordinates come from a Places pick — the
 * backend requires them for the 2dsphere index that powers "nearby shops", so a
 * shop created without them would never surface in customer search.
 */
export function CreateShop({ onCreated }: CreateShopProps) {
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [coordinates, setCoordinates] = useState<[number, number] | null>(null);
  const [manualLng, setManualLng] = useState("");
  const [manualLat, setManualLat] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");

    // Fall back to manual entry when Places is unavailable (no API key).
    const coords =
      coordinates ??
      (manualLng && manualLat
        ? ([parseFloat(manualLng), parseFloat(manualLat)] as [number, number])
        : null);

    if (!coords || Number.isNaN(coords[0]) || Number.isNaN(coords[1])) {
      setError("Pick an address suggestion, or enter longitude and latitude manually.");
      return;
    }

    setSaving(true);
    try {
      const res = await api.post("/shops", {
        name,
        address,
        location: { coordinates: coords },
        services: [
          { name: "wash", price: 150, estTurnaroundMins: 120 },
          { name: "iron", price: 80, estTurnaroundMins: 45 },
        ],
        hours: { open: "08:00", close: "20:00" },
      });
      if (res.data.success) onCreated(res.data.data);
    } catch (err: any) {
      setError(err.response?.data?.message || "Failed to create shop");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-lg mx-auto py-10">
      <Card className="p-6 flex flex-col gap-4">
        <div>
          <h1 className="text-lg font-bold text-gray-900">Set up your shop</h1>
          <p className="text-sm text-gray-500 mt-1">
            You do not have a shop yet. Create one to start receiving orders.
          </p>
        </div>

        {error && (
          <div className="bg-red-50 text-red-700 text-sm p-3 rounded-xl border border-red-200">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <Input
            label="Shop Name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Fresh Wash Laundry"
            required
          />

          <AddressAutocomplete
            label="Address"
            value={address}
            onChange={(a) => {
              setAddress(a);
              // Typing after a pick invalidates the coordinates that came with it.
              setCoordinates(null);
            }}
            onPlaceSelected={(place) => {
              setAddress(place.address);
              setCoordinates(place.coordinates);
            }}
            required
          />

          {coordinates ? (
            <p className="text-xs text-green-700">
              ✓ Location pinned at {coordinates[1].toFixed(4)}, {coordinates[0].toFixed(4)}
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <Input
                label="Longitude"
                value={manualLng}
                onChange={(e) => setManualLng(e.target.value)}
                placeholder="36.8126"
                hint="Used if no suggestion is picked"
              />
              <Input
                label="Latitude"
                value={manualLat}
                onChange={(e) => setManualLat(e.target.value)}
                placeholder="-1.2637"
              />
            </div>
          )}

          <Button type="submit" fullWidth loading={saving}>
            Create Shop
          </Button>
        </form>
      </Card>
    </div>
  );
}
