import React, { useCallback, useEffect, useMemo, useState } from "react";
import type { Socket } from "socket.io-client";
import api from "./api/axios";
import { Card, Spinner } from "@laundrygo/ui";
import { OrderStatus } from "@laundrygo/shared";
import { useSession } from "./hooks/useSession";
import { useSocket } from "./hooks/useSocket";
import { useGeoStream } from "./hooks/useGeoStream";
import { RIDER_ACTIVE_STATUSES } from "./lib/leg";
import Login from "./pages/Login";
import Jobs from "./pages/Jobs";
import ActiveJob from "./pages/ActiveJob";
import Earnings from "./pages/Earnings";

type Tab = "active" | "jobs" | "earnings";

/**
 * New assignments arrive by REST, not socket: the backend only emits into
 * `order:<id>` rooms, which the rider cannot be in until they already know the
 * order exists. Polling closes that gap.
 */
const JOB_POLL_MS = 20000;

export default function App() {
  const { user, loading: sessionLoading, logout, setSession } = useSession("rider");

  const [rider, setRider] = useState<any>(null);
  const [jobs, setJobs] = useState<any[]>([]);
  const [jobsLoading, setJobsLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("active");
  const [socketEpoch, setSocketEpoch] = useState(0);

  const isOnline = Boolean(rider?.isOnline);

  // ── Data loading ───────────────────────────────────────────────────────────
  const loadRider = useCallback(async () => {
    try {
      const res = await api.get("/riders/me");
      if (res.data.success) setRider(res.data.data);
    } catch {
      // A rider user with no Rider profile still gets a usable shell.
      setRider(null);
    }
  }, []);

  const loadJobs = useCallback(async () => {
    try {
      const res = await api.get("/riders/jobs");
      if (res.data.success) {
        setJobs(res.data.data);
        setLoadError("");
      }
    } catch (err: any) {
      setLoadError(err.response?.data?.message || "Could not reach the server.");
    } finally {
      setJobsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!user) {
      setJobsLoading(false);
      return;
    }
    loadRider();
    loadJobs();
  }, [user, loadRider, loadJobs]);

  useEffect(() => {
    if (!user) return;
    const id = window.setInterval(loadJobs, JOB_POLL_MS);
    return () => window.clearInterval(id);
  }, [user, loadJobs]);

  // ── Live updates ───────────────────────────────────────────────────────────
  // Bumping the epoch on every (re)connect re-runs the room-join effect, so a
  // reconnect does not silently leave the rider outside their order rooms.
  const handleSocketReady = useCallback(() => {
    setSocketEpoch((n) => n + 1);
  }, []);

  const socket: Socket | null = useSocket(Boolean(user), handleSocketReady);

  const liveJobs = useMemo(
    () => jobs.filter((j) => RIDER_ACTIVE_STATUSES.includes(j.status as OrderStatus)),
    [jobs]
  );

  const liveJobIds = useMemo(
    () => liveJobs.map((j) => j._id).sort().join(","),
    [liveJobs]
  );

  useEffect(() => {
    if (!socket) return;
    const ids = liveJobIds ? liveJobIds.split(",") : [];
    ids.forEach((orderId) => socket.emit("order:join", { orderId }));
    return () => {
      ids.forEach((orderId) => socket.emit("order:leave", { orderId }));
    };
  }, [socket, liveJobIds, socketEpoch]);

  useEffect(() => {
    if (!socket) return;
    // Shop-side stages (washing → ready) reach the rider only through this event.
    const onStatus = ({ orderId, status }: { orderId: string; status: OrderStatus }) => {
      setJobs((prev) =>
        prev.map((j) => (j._id === orderId ? { ...j, status } : j))
      );
    };
    socket.on("order:statusUpdated", onStatus);
    return () => {
      socket.off("order:statusUpdated", onStatus);
    };
  }, [socket]);

  // ── GPS ────────────────────────────────────────────────────────────────────
  // Streaming is gated on "online AND holding a live job", matching the server's
  // broadcast gate — pings outside a job are stored but never fan out.
  const geo = useGeoStream(isOnline && liveJobs.length > 0, socket);

  // ── Job selection ──────────────────────────────────────────────────────────
  const activeJob = useMemo(() => {
    if (selectedJobId) {
      const picked = liveJobs.find((j) => j._id === selectedJobId);
      if (picked) return picked;
    }
    return liveJobs[0] ?? null;
  }, [liveJobs, selectedJobId]);

  // Drop a stale selection once that job leaves the active set.
  const activeJobId = activeJob?._id ?? null;
  useEffect(() => {
    if (selectedJobId && !liveJobs.some((j) => j._id === selectedJobId)) {
      setSelectedJobId(null);
    }
  }, [liveJobs, selectedJobId]);

  const handleSelect = useCallback((orderId: string) => {
    setSelectedJobId(orderId);
    setTab("active");
  }, []);

  /**
   * The status PATCH returns an unpopulated order, so customerId/shopId come back
   * as bare ObjectIds. Merging only the scalar fields keeps the populated refs
   * ActiveJob needs for navigation coordinates and the customer's phone.
   */
  const handleStatusChanged = useCallback((updated: any) => {
    setJobs((prev) =>
      prev.map((j) =>
        j._id === updated._id
          ? {
              ...j,
              status: updated.status,
              statusHistory: updated.statusHistory ?? j.statusHistory,
              paymentStatus: updated.paymentStatus ?? j.paymentStatus,
              pickup: { ...j.pickup, ...(updated.pickup ?? {}) },
              dropoff: { ...j.dropoff, ...(updated.dropoff ?? {}) },
            }
          : j
      )
    );
    // Delivering frees the rider for the next assignment; refresh the profile so
    // the online badge and activeOrderId reflect that.
    if (updated.status === OrderStatus.Delivered || updated.status === OrderStatus.Completed) loadRider();
  }, [loadRider]);

  const handleDeclined = useCallback((orderId: string) => {
    setJobs((prev) => prev.filter((j) => j._id !== orderId));
    setSelectedJobId(null);
    loadJobs();
  }, [loadJobs]);

  // ── Availability ───────────────────────────────────────────────────────────
  const [toggling, setToggling] = useState(false);
  const toggleOnline = useCallback(async () => {
    setToggling(true);
    try {
      const res = await api.patch("/riders/me/availability", { isOnline: !isOnline });
      if (res.data.success) {
        setRider(res.data.data);
        if (!isOnline) loadJobs();
      }
    } catch {
      /* leave the previous state visible rather than lying about it */
    } finally {
      setToggling(false);
    }
  }, [isOnline, loadJobs]);

  // ── Render ─────────────────────────────────────────────────────────────────
  if (sessionLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Spinner size="lg" />
      </div>
    );
  }

  if (!user) {
    return <Login onLoginSuccess={setSession} />;
  }

  const tabs: Array<{ key: Tab; label: string; badge?: number }> = [
    { key: "active", label: "Active", badge: liveJobs.length || undefined },
    { key: "jobs", label: "Jobs" },
    { key: "earnings", label: "Earnings" },
  ];

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col">
      <header className="bg-white border-b border-gray-200 sticky top-0 z-10">
        <div className="max-w-2xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-lg font-bold text-yellow-600 leading-tight">LaundryGo</h1>
            <p className="text-xs text-gray-400 truncate">{user.name}</p>
          </div>

          <div className="flex items-center gap-2 flex-shrink-0">
            <button
              onClick={toggleOnline}
              disabled={toggling || !rider}
              className={[
                "text-sm px-3 py-1.5 rounded-full font-medium border transition-colors disabled:opacity-50",
                isOnline
                  ? "bg-green-50 text-green-700 border-green-300"
                  : "bg-gray-50 text-gray-500 border-gray-300",
              ].join(" ")}
            >
              <span
                className={[
                  "inline-block w-2 h-2 rounded-full mr-1.5 align-middle",
                  isOnline ? "bg-green-500" : "bg-gray-400",
                ].join(" ")}
              />
              {isOnline ? "Online" : "Offline"}
            </button>
            <button
              onClick={logout}
              className="text-sm px-3 py-1.5 rounded-lg border border-gray-300 hover:bg-gray-50"
            >
              Logout
            </button>
          </div>
        </div>

        <div className="max-w-2xl mx-auto px-4 flex gap-1 border-t border-gray-100">
          {tabs.map((t) => (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              className={[
                "px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors",
                tab === t.key
                  ? "border-yellow-500 text-yellow-700"
                  : "border-transparent text-gray-500 hover:text-gray-700",
              ].join(" ")}
            >
              {t.label}
              {t.badge ? (
                <span className="ml-1.5 text-xs bg-yellow-100 text-yellow-700 rounded-full px-1.5 py-0.5">
                  {t.badge}
                </span>
              ) : null}
            </button>
          ))}
        </div>
      </header>

      <main className="flex-1 max-w-2xl w-full mx-auto px-4 py-5">
        {geo.error && isOnline && liveJobs.length > 0 && (
          <div className="mb-4 text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-xl p-3">
            {geo.error}
          </div>
        )}

        {loadError && (
          <div className="mb-4 text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl p-3">
            {loadError}
          </div>
        )}

        {!rider && !jobsLoading && (
          <Card className="p-6 mb-4 text-sm text-gray-600">
            <p className="font-medium text-gray-900 mb-1">No rider profile yet</p>
            <p>
              Your account is a rider, but it has no rider profile, so jobs cannot be
              assigned. Ask an admin to finish setting the account up.
            </p>
          </Card>
        )}

        {jobsLoading ? (
          <div className="flex justify-center py-16">
            <Spinner size="lg" />
          </div>
        ) : tab === "active" ? (
          activeJob ? (
            <ActiveJob
              job={activeJob}
              riderPosition={geo.position}
              onStatusChanged={handleStatusChanged}
              onDeclined={handleDeclined}
            />
          ) : (
            <Card className="p-8 text-center">
              <p className="text-gray-700 font-medium mb-1">No active job</p>
              <p className="text-sm text-gray-500">
                {isOnline
                  ? "You'll be assigned the nearest pickup automatically."
                  : "Go online to start receiving jobs."}
              </p>
            </Card>
          )
        ) : tab === "jobs" ? (
          <Jobs jobs={jobs} activeJobId={activeJobId} onSelect={handleSelect} />
        ) : (
          <Earnings />
        )}
      </main>
    </div>
  );
}
