import React, { useState, useEffect } from "react";
import { useParams, useNavigate } from "react-router-dom";
import api from "../api/axios";
import { Button, Input, Card, CardHeader, CardTitle, Spinner, Badge } from "@laundrygo/ui";
import {
  ENABLED_PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  billableDistanceKm,
  deliveryFeeFor,
  type PaymentMethod,
} from "@laundrygo/shared";

export default function ShopDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [shop, setShop] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  
  // Cart state: Record<serviceName, { qty: number, notes: string }>
  const [cart, setCart] = useState<Record<string, { qty: number; notes: string }>>({});
  
  // Delivery details
  const [pickupAddress, setPickupAddress] = useState("10 Ngong Lane, Nairobi");
  const [pickupLng, setPickupLng] = useState(36.7845);
  const [pickupLat, setPickupLat] = useState(-1.2965);
  const [dropoffAddress, setDropoffAddress] = useState("10 Ngong Lane, Nairobi");
  const [dropoffLng, setDropoffLng] = useState(36.7845);
  const [dropoffLat, setDropoffLat] = useState(-1.2965);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(ENABLED_PAYMENT_METHODS[0]);
  const [submitLoading, setSubmitLoading] = useState(false);

  useEffect(() => {
    async function fetchShop() {
      try {
        const res = await api.get(`/shops/${id}`);
        if (res.data.success) {
          setShop(res.data.data);
        }
      } catch (err: any) {
        setError(err.response?.data?.message || "Failed to load shop details");
      } finally {
        setLoading(false);
      }
    }
    fetchShop();
  }, [id]);

  const updateCartQty = (svcName: string, delta: number) => {
    setCart((prev) => {
      const current = prev[svcName] || { qty: 0, notes: "" };
      const nextQty = Math.max(0, current.qty + delta);
      
      const updated = { ...prev };
      if (nextQty === 0) {
        delete updated[svcName];
      } else {
        updated[svcName] = { ...current, qty: nextQty };
      }
      return updated;
    });
  };

  const updateCartNotes = (svcName: string, notes: string) => {
    setCart((prev) => {
      if (!prev[svcName]) return prev;
      return {
        ...prev,
        [svcName]: { ...prev[svcName], notes },
      };
    });
  };

  const calculateLaundryTotal = () => {
    if (!shop) return 0;
    return Object.entries(cart).reduce((sum, [svcName, item]) => {
      const svc = shop.services.find((s: any) => s.name === svcName);
      return sum + (svc ? svc.price * item.qty : 0);
    }, 0);
  };

  // Quoted with the same shared helpers the server uses at order creation, so the
  // figure shown here is what the rider will actually collect. Showing laundry alone
  // meant the customer agreed to one number and was charged a larger one.
  const estimatedDistanceKm = billableDistanceKm(
    [pickupLng, pickupLat],
    [dropoffLng, dropoffLat]
  );
  const estimatedDeliveryFee = deliveryFeeFor(estimatedDistanceKm);
  const calculateTotal = () => calculateLaundryTotal() + estimatedDeliveryFee;

  const handleCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (Object.keys(cart).length === 0) {
      alert("Please add at least one service to your basket");
      return;
    }
    setSubmitLoading(true);

    try {
      const payload = {
        shopId: id,
        items: Object.entries(cart).map(([type, details]) => ({
          type,
          qty: details.qty,
          notes: details.notes || undefined,
        })),
        pickup: {
          address: pickupAddress,
          location: {
            coordinates: [pickupLng, pickupLat],
          },
        },
        dropoff: {
          address: dropoffAddress,
          location: {
            coordinates: [dropoffLng, dropoffLat],
          },
        },
        paymentMethod,
      };

      const res = await api.post("/orders", payload);
      if (res.data.success) {
        navigate(`/order/${res.data.data._id}`);
      }
    } catch (err: any) {
      alert(err.response?.data?.message || "Checkout failed");
    } finally {
      setSubmitLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center items-center py-20">
        <Spinner size="lg" />
      </div>
    );
  }

  if (error || !shop) {
    return (
      <div className="max-w-xl mx-auto py-10 px-4">
        <div className="bg-red-50 text-red-700 p-4 rounded-xl border border-red-100 text-center">
          {error || "Shop not found"}
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto px-4 py-8">
      <div className="mb-6">
        <button onClick={() => navigate("/")} className="text-sm font-medium text-brand-600 hover:underline mb-2">
          &larr; Back to Shops
        </button>
        <h1 className="text-3xl font-bold text-gray-900">{shop.name}</h1>
        <p className="text-gray-500">{shop.address}</p>
        <div className="flex items-center gap-2 mt-2">
          <Badge color="green">⭐ {shop.rating?.toFixed(1) || "New"}</Badge>
          <span className="text-xs text-gray-400">Hours: {shop.hours?.open} - {shop.hours?.close}</span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* Services List */}
        <div className="lg:col-span-2 flex flex-col gap-4">
          <h2 className="text-xl font-bold text-gray-900 border-b pb-2 mb-2">Select Services</h2>
          {shop.services.map((svc: any, idx: number) => {
            const cartItem = cart[svc.name];
            return (
              <Card key={idx} className="flex flex-col gap-3">
                <div className="flex justify-between items-center">
                  <div>
                    <h3 className="font-bold text-gray-950 capitalize">{svc.name}</h3>
                    <p className="text-sm text-gray-500">Est. Turnaround: {svc.estTurnaroundMins} mins</p>
                    <p className="text-brand-600 font-bold mt-1">KES {svc.price}</p>
                  </div>
                  <div className="flex items-center gap-3">
                    {cartItem && cartItem.qty > 0 && (
                      <button
                        onClick={() => updateCartQty(svc.name, -1)}
                        className="w-8 h-8 rounded-full border border-gray-300 flex items-center justify-center hover:bg-gray-50 font-bold"
                      >
                        -
                      </button>
                    )}
                    <span className="font-semibold text-lg w-4 text-center">{cartItem?.qty || 0}</span>
                    <button
                      onClick={() => updateCartQty(svc.name, 1)}
                      className="w-8 h-8 rounded-full bg-brand-600 text-white flex items-center justify-center hover:bg-brand-700 font-bold"
                    >
                      +
                    </button>
                  </div>
                </div>
                {cartItem && cartItem.qty > 0 && (
                  <input
                    type="text"
                    placeholder="Add instruction for this service (e.g. delicate wash, hang dry)"
                    className="w-full text-xs px-3 py-1.5 rounded-lg border border-gray-200 focus:outline-none focus:ring-1 focus:ring-brand-500"
                    value={cartItem.notes}
                    onChange={(e) => updateCartNotes(svc.name, e.target.value)}
                  />
                )}
              </Card>
            );
          })}
        </div>

        {/* Checkout Basket & Delivery info */}
        <div>
          <Card className="sticky top-6 border-t-4 border-t-brand-600">
            <h2 className="text-lg font-bold text-gray-900 border-b pb-2 mb-4">Order Summary</h2>
            {Object.keys(cart).length === 0 ? (
              <p className="text-gray-400 text-center py-6 text-sm">Your basket is empty</p>
            ) : (
              <form onSubmit={handleCheckout} className="flex flex-col gap-4">
                <div className="divide-y divide-gray-100">
                  {Object.entries(cart).map(([name, item]) => {
                    const svc = shop.services.find((s: any) => s.name === name);
                    return (
                      <div key={name} className="py-2.5 flex justify-between text-sm">
                        <div>
                          <span className="font-semibold text-gray-900 capitalize">{name}</span>
                          <span className="text-gray-400 text-xs ml-1">x{item.qty}</span>
                        </div>
                        <span className="font-medium text-gray-800">
                          KES {svc ? svc.price * item.qty : 0}
                        </span>
                      </div>
                    );
                  })}
                </div>

                <div className="flex justify-between items-center text-sm text-gray-600 border-t pt-3 mt-2">
                  <span>Laundry</span>
                  <span>KES {calculateLaundryTotal()}</span>
                </div>
                <div className="flex justify-between items-center text-sm text-gray-600">
                  <span>
                    Delivery
                    <span className="text-gray-400 text-xs ml-1">
                      ~{estimatedDistanceKm.toFixed(1)} km
                    </span>
                  </span>
                  <span>KES {estimatedDeliveryFee}</span>
                </div>

                <div className="flex justify-between items-center font-bold text-gray-950 border-t pt-3 mt-2 text-base">
                  <span>Total Est.</span>
                  <span>KES {calculateTotal()}</span>
                </div>

                <div className="border-t pt-4 flex flex-col gap-3">
                  <h3 className="text-sm font-semibold text-gray-900 mb-1">Pickup & Drop-off Info</h3>
                  <Input
                    label="Address"
                    value={pickupAddress}
                    onChange={(e) => {
                      setPickupAddress(e.target.value);
                      setDropoffAddress(e.target.value);
                    }}
                    required
                  />
                  <div className="grid grid-cols-2 gap-2 text-xs text-gray-500">
                    <div>
                      <label className="font-medium">Longitude</label>
                      <input
                        type="number"
                        step="0.0001"
                        className="w-full px-2 py-1 rounded border"
                        value={pickupLng}
                        onChange={(e) => {
                          const v = parseFloat(e.target.value) || 0;
                          setPickupLng(v);
                          setDropoffLng(v);
                        }}
                      />
                    </div>
                    <div>
                      <label className="font-medium">Latitude</label>
                      <input
                        type="number"
                        step="0.0001"
                        className="w-full px-2 py-1 rounded border"
                        value={pickupLat}
                        onChange={(e) => {
                          const v = parseFloat(e.target.value) || 0;
                          setPickupLat(v);
                          setDropoffLat(v);
                        }}
                      />
                    </div>
                  </div>

                  <div className="flex flex-col gap-1 mt-2">
                    <label className="text-xs font-semibold text-gray-700">Payment Method</label>
                    <select
                      className="w-full px-3 py-2 rounded-xl border border-gray-300 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
                      value={paymentMethod}
                      onChange={(e: any) => setPaymentMethod(e.target.value)}
                    >
                      {/* Only methods that can actually settle are offered. Listing
                          M-Pesa or card here produced orders that could never reach
                          Completed, since no provider is integrated to mark them
                          paid. Driven by the shared list so this cannot drift from
                          the server's validation. */}
                      {ENABLED_PAYMENT_METHODS.map((m) => (
                        <option key={m} value={m}>
                          {PAYMENT_METHOD_LABELS[m]}
                        </option>
                      ))}
                    </select>
                    {ENABLED_PAYMENT_METHODS.length === 1 && (
                      <p className="text-xs text-gray-500">
                        Card and M-Pesa payments are coming soon.
                      </p>
                    )}
                  </div>
                </div>

                <Button type="submit" fullWidth loading={submitLoading}>
                  Place Order
                </Button>
              </form>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
