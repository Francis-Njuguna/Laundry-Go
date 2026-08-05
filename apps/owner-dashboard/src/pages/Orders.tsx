import React, { useEffect, useState, useCallback, useMemo } from "react";
import type { Socket } from "socket.io-client";
import api from "../api/axios";
import { Card, Spinner, Badge, Button, StatusBadge } from "@laundrygo/ui";
import { OrderStatus, ORDER_STATUS_LABELS } from "@laundrygo/shared";
import { useSocket } from "../hooks/useSocket";
import { ResponseCountdown } from "../components/ResponseCountdown";
import { GarmentStageControls } from "../components/GarmentStageControls";

/** Orders that have left the shop's hands entirely. */
const CLOSED_STATUSES: OrderStatus[] = [
  OrderStatus.Delivered,
  OrderStatus.Completed,
  OrderStatus.Cancelled,
  OrderStatus.Rejected,
];

interface OrdersProps {
  shopIds: string[];
}

export default function Orders({ shopIds }: OrdersProps) {
  const [orders, setOrders] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState("");
  const [tab, setTab] = useState<"incoming" | "active" | "history">("incoming");

  const fetchOrders = useCallback(async () => {
    try {
      const res = await api.get("/orders");
      if (res.data.success) setOrders(res.data.data);
    } catch (err: any) {
      setError(err.response?.data?.message || "Failed to load orders");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchOrders();
  }, [fetchOrders]);

  // Live updates. Room joins live in onReady so a reconnect re-joins them —
  // joining once on mount would silently stop updates after a dropped connection.
  const socket = useSocket(
    shopIds.length > 0,
    useCallback(
      (s: Socket) => {
        shopIds.forEach((shopId) => s.emit("shop:join", { shopId }));
      },
      [shopIds.join(",")]
    )
  );

  useEffect(() => {
    if (!socket) return;

    const onNewRequest = ({ order }: { order: any }) => {
      // Prepend, but guard against a duplicate if a refetch raced the event.
      setOrders((prev) =>
        prev.some((o) => o._id === order._id) ? prev : [order, ...prev]
      );
      setTab("incoming");
    };

    const onStatusUpdated = ({ orderId, status }: { orderId: string; status: OrderStatus }) => {
      setOrders((prev) =>
        prev.map((o) => (o._id === orderId ? { ...o, status } : o))
      );
    };

    socket.on("order:newRequest", onNewRequest);
    socket.on("order:statusUpdated", onStatusUpdated);

    return () => {
      socket.off("order:newRequest", onNewRequest);
      socket.off("order:statusUpdated", onStatusUpdated);
    };
    // The socket instance survives reconnects, so binding once is enough.
  }, [socket]);

  const setStatus = async (orderId: string, status: OrderStatus) => {
    setBusyId(orderId);
    setActionError("");
    try {
      const res = await api.patch(`/orders/${orderId}/status`, { status });
      if (res.data.success) {
        // Trust the server's echo — on ACCEPT it may have auto-assigned a rider and
        // moved the order past the status we requested.
        setOrders((prev) =>
          prev.map((o) => (o._id === orderId ? { ...o, ...res.data.data } : o))
        );
      }
    } catch (err: any) {
      setActionError(err.response?.data?.message || "Action failed");
    } finally {
      setBusyId(null);
    }
  };

  const { incoming, active, history } = useMemo(() => {
    return {
      incoming: orders.filter((o) => o.status === OrderStatus.Requested),
      active: orders.filter(
        (o) => o.status !== OrderStatus.Requested && !CLOSED_STATUSES.includes(o.status)
      ),
      history: orders.filter((o) => CLOSED_STATUSES.includes(o.status)),
    };
  }, [orders]);

  if (loading) {
    return (
      <div className="flex justify-center py-20">
        <Spinner size="lg" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-red-50 text-red-700 p-4 rounded-xl border border-red-100">{error}</div>
    );
  }

  const tabs = [
    { key: "incoming" as const, label: "Incoming", count: incoming.length },
    { key: "active" as const, label: "In Progress", count: active.length },
    { key: "history" as const, label: "History", count: history.length },
  ];

  const visible = tab === "incoming" ? incoming : tab === "active" ? active : history;

  return (
    <div className="flex flex-col gap-5">
      {actionError && (
        <div className="bg-red-50 text-red-700 text-sm p-3 rounded-xl border border-red-200">
          {actionError}
        </div>
      )}

      <div className="flex gap-1 border-b border-gray-200">
        {tabs.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={[
              "px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors",
              tab === t.key
                ? "border-brand-600 text-brand-700"
                : "border-transparent text-gray-500 hover:text-gray-700",
            ].join(" ")}
          >
            {t.label}
            {t.count > 0 && (
              <span
                className={[
                  "ml-2 px-1.5 py-0.5 rounded-full text-xs",
                  t.key === "incoming" && t.count > 0
                    ? "bg-yellow-100 text-yellow-800"
                    : "bg-gray-100 text-gray-600",
                ].join(" ")}
              >
                {t.count}
              </span>
            )}
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        <Card className="text-center py-12">
          <p className="text-gray-500 text-sm">
            {tab === "incoming"
              ? "No new order requests. New ones appear here instantly."
              : tab === "active"
              ? "Nothing in progress right now."
              : "No completed orders yet."}
          </p>
        </Card>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {visible.map((order) => (
            <OrderCard
              key={order._id}
              order={order}
              busy={busyId === order._id}
              onSetStatus={setStatus}
            />
          ))}
        </div>
      )}
    </div>
  );
}

interface OrderCardProps {
  order: any;
  busy: boolean;
  onSetStatus: (orderId: string, status: OrderStatus) => void;
}

function OrderCard({ order, busy, onSetStatus }: OrderCardProps) {
  const [overdue, setOverdue] = useState(false);
  const isIncoming = order.status === OrderStatus.Requested;
  const itemCount = order.items.reduce((s: number, i: any) => s + i.qty, 0);

  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="font-semibold text-gray-900">#{order._id.slice(-6)}</h3>
            <StatusBadge status={order.status} />
            {isIncoming && (
              <ResponseCountdown
                createdAt={order.createdAt}
                onExpire={() => setOverdue(true)}
              />
            )}
          </div>
          <p className="text-sm text-gray-600 mt-1 truncate">
            {order.customerId?.name ?? "Customer"} · {order.customerId?.phone ?? "—"}
          </p>
        </div>
        <div className="text-right flex-shrink-0">
          <p className="font-semibold text-gray-900">KES {order.price}</p>
          <p className="text-xs text-gray-400 capitalize">{order.paymentMethod.replace("_", " ")}</p>
        </div>
      </div>

      <div className="bg-gray-50 rounded-xl p-3 text-xs flex flex-col gap-1.5">
        <div className="flex justify-between">
          <span className="text-gray-500">Items</span>
          <span className="text-gray-900 font-medium">
            {itemCount} · {order.items.map((i: any) => `${i.type} ×${i.qty}`).join(", ")}
          </span>
        </div>
        <div className="flex justify-between gap-3">
          <span className="text-gray-500 flex-shrink-0">Pickup</span>
          <span className="text-gray-900 text-right truncate">{order.pickup.address}</span>
        </div>
        {order.pickup.specialInstructions && (
          <div className="flex justify-between gap-3">
            <span className="text-gray-500 flex-shrink-0">Notes</span>
            <span className="text-gray-700 text-right italic">
              {order.pickup.specialInstructions}
            </span>
          </div>
        )}
        <div className="flex justify-between">
          <span className="text-gray-500">Rider</span>
          <span className="text-gray-900">
            {order.riderId ? (
              <Badge color="blue">
                {order.riderId.vehicleType ?? "assigned"}
              </Badge>
            ) : (
              <span className="text-gray-400">Not assigned</span>
            )}
          </span>
        </div>
      </div>

      {isIncoming ? (
        <div className="flex flex-col gap-2">
          {overdue && (
            <p className="text-xs text-red-600">
              The response window has passed — accept only if you can still fulfil this order.
            </p>
          )}
          <div className="flex gap-2">
            <Button
              size="sm"
              fullWidth
              loading={busy}
              onClick={() => onSetStatus(order._id, OrderStatus.Accepted)}
            >
              Accept
            </Button>
            <Button
              size="sm"
              variant="danger"
              fullWidth
              disabled={busy}
              onClick={() => onSetStatus(order._id, OrderStatus.Rejected)}
            >
              Reject
            </Button>
          </div>
        </div>
      ) : CLOSED_STATUSES.includes(order.status) ? (
        <p className="text-xs text-gray-400 text-center">
          {ORDER_STATUS_LABELS[order.status as OrderStatus]}
        </p>
      ) : (
        <GarmentStageControls
          status={order.status}
          busy={busy}
          onAdvance={(next) => onSetStatus(order._id, next)}
        />
      )}
    </Card>
  );
}
