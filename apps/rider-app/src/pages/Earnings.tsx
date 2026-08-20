import React, { useEffect, useState } from "react";
import api from "../api/axios";
import { Card, Spinner } from "@laundrygo/ui";

interface EarningsData {
  totalJobs: number;
  totalEarnings: number;
  todayJobs: number;
  todayEarnings: number;
  avgPerJob: number;
}

export default function Earnings() {
  const [data, setData] = useState<EarningsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    api
      .get("/riders/me/earnings")
      .then((res) => {
        if (res.data.success) setData(res.data.data);
        else setError(res.data.message || "Could not load earnings.");
      })
      .catch((err) =>
        setError(err.response?.data?.message || "Could not reach the server.")
      )
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="flex justify-center py-16">
        <Spinner size="lg" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <Card className="p-6 text-sm text-red-700 bg-red-50 border-red-200">
        {error || "No earnings data."}
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-4 pb-4">
      <Card className="p-6 bg-gradient-to-br from-yellow-500 to-amber-600 text-white border-0">
        <p className="text-yellow-100 text-sm">Today</p>
        <p className="text-4xl font-bold mt-1">KES {data.todayEarnings.toLocaleString()}</p>
        <p className="text-yellow-100 text-sm mt-1">
          {data.todayJobs} {data.todayJobs === 1 ? "delivery" : "deliveries"}
        </p>
      </Card>

      <div className="grid grid-cols-2 gap-3">
        <Card className="p-4">
          <p className="text-xs text-gray-400 uppercase tracking-wide">All time</p>
          <p className="text-2xl font-bold text-gray-900 mt-1">
            KES {data.totalEarnings.toLocaleString()}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-gray-400 uppercase tracking-wide">Deliveries</p>
          <p className="text-2xl font-bold text-gray-900 mt-1">{data.totalJobs}</p>
        </Card>
      </div>

      <Card className="p-4">
        <p className="text-sm text-gray-600">
          You earn a base fee plus a per-kilometre rate on every completed delivery, so
          longer trips pay more. You've averaged{" "}
          <span className="font-semibold text-gray-900">KES {data.avgPerJob}</span> per
          delivery. Cash you collect at the door is not yours to keep — hand it over
          when you next drop off.
        </p>
      </Card>
    </div>
  );
}
