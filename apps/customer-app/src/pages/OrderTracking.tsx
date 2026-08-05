import React, { useState, useEffect, useRef } from "react";
import { useParams, Link } from "react-router-dom";
import api from "../api/axios";
import { io } from "socket.io-client";
import { Card, CardHeader, CardTitle, Spinner, Badge, Button, Input, LiveTrackingMap } from "@laundrygo/ui";
import { OrderStatus, ORDER_STATUS_LABELS } from "@laundrygo/shared";

export default function OrderTracking() {
  const { id } = useParams<{ id: string }>();
  const [order, setOrder] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  /** [lng, lat] — GeoJSON order, matching what the API and LiveTrackingMap use. */
  const [riderLocation, setRiderLocation] = useState<[number, number] | null>(null);

  // Sockets
  const socketRef = useRef<any>(null);

  // Review Modal State
  const [showReview, setShowReview] = useState(false);
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState("");
  const [reviewSubmitted, setReviewSubmitted] = useState(false);
  const [reviewLoading, setReviewLoading] = useState(false);

  useEffect(() => {
    async function fetchOrder() {
      try {
        const res = await api.get(`/orders/${id}`);
        if (res.data.success) {
          setOrder(res.data.data);
          const o = res.data.data;
          if (o.riderId?.currentLocation?.coordinates) {
            setRiderLocation(o.riderId.currentLocation.coordinates);
          }
        }
      } catch (err: any) {
        setError(err.response?.data?.message || "Failed to load order details");
      } finally {
        setLoading(false);
      }
    }
    fetchOrder();
  }, [id]);

  // Socket Connection for Real-Time Status & Location Updates
  useEffect(() => {
    if (!id) return;
    const token = localStorage.getItem("lg_token");
    if (!token) return;

    socketRef.current = io("/", { auth: { token } });

    socketRef.current.emit("order:join", { orderId: id });

    socketRef.current.on("order:statusUpdated", (payload: { orderId: string; status: OrderStatus }) => {
      if (payload.orderId === id) {
        setOrder((prev: any) => {
          if (!prev) return prev;
          return {
            ...prev,
            status: payload.status,
            statusHistory: [...prev.statusHistory, { status: payload.status, timestamp: new Date().toISOString() }],
          };
        });
      }
    });

    socketRef.current.on("rider:locationUpdated", (payload: { riderId: string; location: any }) => {
      setRiderLocation(payload.location.coordinates);
    });

    return () => {
      if (socketRef.current) {
        socketRef.current.emit("order:leave", { orderId: id });
        socketRef.current.disconnect();
      }
    };
  }, [id]);

  const handleReviewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setReviewLoading(true);
    try {
      const res = await api.post("/reviews", {
        orderId: id,
        rating,
        comment,
      });
      if (res.data.success) {
        setReviewSubmitted(true);
        setTimeout(() => setShowReview(false), 2000);
      }
    } catch (err: any) {
      alert(err.response?.data?.message || "Failed to submit review");
    } finally {
      setReviewLoading(false);
    }
  };

  const getTimelineSteps = () => {
    if (!order) return [];
    
    // Group active status indexes
    const stages = [
      { id: "requested", label: "Requested", status: OrderStatus.Requested },
      { id: "accepted", label: "Shop Accepted", status: OrderStatus.Accepted },
      { id: "rider", label: "Rider Assigned", status: OrderStatus.RiderAssigned },
      { id: "washing", label: "Washing & Drying", status: OrderStatus.Washing },
      { id: "ready", label: "Ready for Delivery", status: OrderStatus.ReadyForDelivery },
      { id: "delivered", label: "Delivered", status: OrderStatus.Delivered }
    ];

    const currentStatus = order.status;
    const historyStatuses = order.statusHistory.map((h: any) => h.status);

    return stages.map((stage) => {
      let isCompleted = historyStatuses.includes(stage.status);
      let isActive = currentStatus === stage.status;
      
      // Fine-tune logic for grouped states
      if (stage.id === "washing" && (
        historyStatuses.includes(OrderStatus.Washing) ||
        historyStatuses.includes(OrderStatus.Drying) ||
        historyStatuses.includes(OrderStatus.Ironing)
      )) {
        isCompleted = true;
      }

      if (stage.id === "rider" && (
        historyStatuses.includes(OrderStatus.RiderAssigned) ||
        historyStatuses.includes(OrderStatus.PickupEnRoute) ||
        historyStatuses.includes(OrderStatus.ArrivedPickup) ||
        historyStatuses.includes(OrderStatus.PickedUp)
      )) {
        isCompleted = true;
      }

      if (stage.id === "ready" && (
        historyStatuses.includes(OrderStatus.ReadyForDelivery) ||
        historyStatuses.includes(OrderStatus.DeliveryEnRoute)
      )) {
        isCompleted = true;
      }

      // Delivered lights up on Completed too — settlement is not a tracking step
      // the customer needs to see as a separate node.
      if (stage.id === "delivered" && historyStatuses.includes(OrderStatus.Completed)) {
        isCompleted = true;
      }

      return {
        ...stage,
        isCompleted,
        isActive: isActive || (stage.id === "washing" && [OrderStatus.Washing, OrderStatus.Drying, OrderStatus.Ironing].includes(currentStatus))
      };
    });
  };

  if (loading) {
    return (
      <div className="flex justify-center items-center py-20">
        <Spinner size="lg" />
      </div>
    );
  }

  if (error || !order) {
    return (
      <div className="max-w-xl mx-auto py-10 px-4">
        <div className="bg-red-50 text-red-700 p-4 rounded-xl border border-red-100 text-center">
          {error || "Order not found"}
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto px-4 py-8">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 mb-6 border-b pb-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold text-gray-900">Track Order #{order._id.substring(18)}</h1>
            <Badge color={order.status === OrderStatus.Delivered || order.status === OrderStatus.Completed ? "green" : "blue"}>
              {ORDER_STATUS_LABELS[order.status as OrderStatus]}
            </Badge>
          </div>
          <p className="text-gray-500 text-sm mt-0.5">Shop: <span className="font-semibold">{order.shopId.name}</span></p>
        </div>
        <div className="flex gap-2">
          <Link to="/" className="text-sm px-4 py-2 border rounded-xl hover:bg-gray-50">Back to Home</Link>
          {(order.status === OrderStatus.Delivered || order.status === OrderStatus.Completed) && !reviewSubmitted && (
            <Button onClick={() => setShowReview(true)}>Review Order</Button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* Tracking Map */}
        <div className="lg:col-span-2">
          <LiveTrackingMap
            shopLocation={order.shopId.location.coordinates}
            customerLocation={order.pickup.location.coordinates}
            riderLocation={riderLocation ?? undefined}
            className="w-full h-[400px] md:h-[500px] rounded-3xl border border-gray-200 shadow-inner"
          />
          {riderLocation && (
            <p className="text-xs text-gray-500 mt-2 text-center">🏍️ Live location streamed from rider GPS</p>
          )}
        </div>

        {/* Timeline Checklist */}
        <div className="flex flex-col gap-6">
          <Card>
            <h2 className="text-lg font-bold text-gray-900 border-b pb-2 mb-4">Delivery Progress</h2>
            <div className="flex flex-col gap-6 relative pl-6 before:absolute before:left-2 before:top-2 before:bottom-2 before:w-0.5 before:bg-gray-200">
              {getTimelineSteps().map((step, idx) => (
                <div key={step.id} className="relative flex gap-3 items-start">
                  <div 
                    className={`absolute -left-6 w-4 h-4 rounded-full border-2 flex items-center justify-center ${
                      step.isActive 
                        ? "bg-brand-600 border-brand-600 ring-4 ring-brand-100 animate-pulse" 
                        : step.isCompleted 
                        ? "bg-brand-600 border-brand-600 text-white" 
                        : "bg-white border-gray-300"
                    }`}
                  >
                    {step.isCompleted && (
                      <svg className="w-2.5 h-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                      </svg>
                    )}
                  </div>
                  <div>
                    <h3 className={`font-semibold text-sm ${step.isActive ? "text-brand-700" : "text-gray-900"}`}>
                      {step.label}
                    </h3>
                    <p className="text-xs text-gray-500 mt-0.5">
                      {step.isActive ? "In progress..." : step.isCompleted ? "Completed" : "Pending"}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </Card>

          <Card className="bg-gray-50 border border-gray-200">
            <h2 className="text-sm font-bold text-gray-900 mb-2">Order Cart Items</h2>
            <div className="flex flex-col gap-2 max-h-40 overflow-y-auto pr-1">
              {order.items.map((item: any, idx: number) => (
                <div key={idx} className="flex justify-between text-xs py-1">
                  <span className="capitalize">{item.type} (x{item.qty})</span>
                  <span className="text-gray-500 font-medium">{item.notes || "No custom note"}</span>
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>

      {/* Review Modal */}
      {showReview && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50 animate-fade-in">
          <Card className="w-full max-w-md p-6 bg-white shadow-2xl relative">
            <button 
              onClick={() => setShowReview(false)} 
              className="absolute right-4 top-4 text-gray-400 hover:text-gray-600 font-bold"
            >
              ✕
            </button>
            <h2 className="text-xl font-bold text-gray-900 mb-2">Review Your Order</h2>
            <p className="text-xs text-gray-500 mb-4">Tell us how Carol's and David's shops performed!</p>
            
            {reviewSubmitted ? (
              <div className="bg-green-50 text-green-700 p-4 rounded-xl text-center font-medium border border-green-200">
                ✨ Thank you! Review submitted successfully.
              </div>
            ) : (
              <form onSubmit={handleReviewSubmit} className="flex flex-col gap-4">
                <div className="flex flex-col gap-1">
                  <label className="text-sm font-medium text-gray-700">Rating (1 to 5 Stars)</label>
                  <select
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 bg-white"
                    value={rating}
                    onChange={(e: any) => setRating(parseInt(e.target.value))}
                  >
                    <option value={5}>⭐⭐⭐⭐⭐ (Excellent)</option>
                    <option value={4}>⭐⭐⭐⭐ (Good)</option>
                    <option value={3}>⭐⭐⭐ (Average)</option>
                    <option value={2}>⭐⭐ (Poor)</option>
                    <option value={1}>⭐ (Terrible)</option>
                  </select>
                </div>
                <Input
                  label="Review Comment"
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder="Optional: share your experience..."
                />
                <Button type="submit" loading={reviewLoading}>Submit Review</Button>
              </form>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
