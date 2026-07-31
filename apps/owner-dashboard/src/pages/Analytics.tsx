import React, { useEffect, useState } from "react";
import api from "../api/axios";
import { Card, Spinner } from "@laundrygo/ui";
import { ORDER_STATUS_LABELS, OrderStatus } from "@laundrygo/shared";

interface AnalyticsProps {
  shopId: string;
}

export default function Analytics({ shopId }: AnalyticsProps) {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    setLoading(true);
    api
      .get(`/shops/${shopId}/analytics`)
      .then((res) => {
        if (res.data.success) setData(res.data.data);
      })
      .catch((err) => setError(err.response?.data?.message || "Failed to load analytics"))
      .finally(() => setLoading(false));
  }, [shopId]);

  if (loading) {
    return (
      <div className="flex justify-center py-20">
        <Spinner size="lg" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="bg-red-50 text-red-700 p-4 rounded-xl border border-red-100">
        {error || "No analytics available"}
      </div>
    );
  }

  const peakCount = Math.max(...data.ordersByHour.map((h: any) => h.count), 1);
  const maxService = Math.max(...data.popularServices.map((s: any) => s.qty), 1);

  return (
    <div className="flex flex-col gap-5">
      {/* Headline figures */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Stat label="Total Orders" value={data.totalOrders} />
        <Stat label="Delivered" value={data.deliveredOrders} />
        <Stat label="In Progress" value={data.activeOrders} accent="brand" />
        <Stat
          label="Rating"
          value={data.rating ? `${data.rating.toFixed(1)} ★` : "—"}
          sub={`${data.totalReviews} reviews`}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Stat label="Total Earnings" value={`KES ${data.totalEarnings.toLocaleString()}`} accent="green" />
        <Stat label="Collected" value={`KES ${data.collectedEarnings.toLocaleString()}`} />
        <Stat label="Avg Order Value" value={`KES ${data.avgOrderValue.toLocaleString()}`} />
      </div>

      {/* Busy hours */}
      <Card>
        <h2 className="text-sm font-bold text-gray-900 mb-1">Busy Hours</h2>
        <p className="text-xs text-gray-500 mb-4">Order volume by hour of day</p>
        <div className="flex items-end gap-0.5 h-32">
          {data.ordersByHour.map((h: any) => (
            <div key={h.hour} className="flex-1 flex flex-col items-center gap-1 group">
              <div className="w-full flex-1 flex items-end">
                <div
                  className="w-full bg-brand-500 rounded-t group-hover:bg-brand-600 transition-colors min-h-[2px]"
                  style={{ height: `${(h.count / peakCount) * 100}%` }}
                  title={`${h.count} orders at ${h.hour}:00`}
                />
              </div>
              {h.hour % 3 === 0 && (
                <span className="text-[9px] text-gray-400 tabular-nums">{h.hour}</span>
              )}
            </div>
          ))}
        </div>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Popular services */}
        <Card>
          <h2 className="text-sm font-bold text-gray-900 mb-4">Popular Services</h2>
          {data.popularServices.length === 0 ? (
            <p className="text-xs text-gray-400">No orders yet.</p>
          ) : (
            <div className="flex flex-col gap-3">
              {data.popularServices.map((s: any) => (
                <div key={s.name}>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="capitalize font-medium text-gray-800">{s.name}</span>
                    <span className="text-gray-500">
                      {s.qty} items · {s.orders} orders
                    </span>
                  </div>
                  <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-brand-500 rounded-full"
                      style={{ width: `${(s.qty / maxService) * 100}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        {/* Status breakdown */}
        <Card>
          <h2 className="text-sm font-bold text-gray-900 mb-4">Orders by Status</h2>
          {Object.keys(data.statusCounts).length === 0 ? (
            <p className="text-xs text-gray-400">No orders yet.</p>
          ) : (
            <div className="flex flex-col gap-2">
              {Object.entries(data.statusCounts).map(([status, count]) => (
                <div key={status} className="flex justify-between text-xs py-1 border-b border-gray-50 last:border-0">
                  <span className="text-gray-700">
                    {ORDER_STATUS_LABELS[status as OrderStatus] ?? status}
                  </span>
                  <span className="font-semibold text-gray-900 tabular-nums">{count as number}</span>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

function Stat({
  label,
  value,
  sub,
  accent,
}: {
  label: string;
  value: string | number;
  sub?: string;
  accent?: "brand" | "green";
}) {
  const valueColor =
    accent === "brand" ? "text-brand-700" : accent === "green" ? "text-green-700" : "text-gray-900";

  return (
    <Card>
      <p className="text-xs text-gray-500 mb-1">{label}</p>
      <p className={`text-2xl font-bold ${valueColor}`}>{value}</p>
      {sub && <p className="text-xs text-gray-400 mt-0.5">{sub}</p>}
    </Card>
  );
}
