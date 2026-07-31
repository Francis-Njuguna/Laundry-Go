import React, { useState, useEffect, useCallback } from "react";
import api from "./api/axios";
import { Spinner, Card, Button } from "@laundrygo/ui";
import { useSession } from "./hooks/useSession";
import Login from "./pages/Login";
import Orders from "./pages/Orders";
import Analytics from "./pages/Analytics";
import ShopProfile, { CreateShop } from "./pages/ShopProfile";

type Tab = "orders" | "analytics" | "profile";

export default function App() {
  const { user, loading: sessionLoading, logout, setSession } = useSession("owner");
  const [shops, setShops] = useState<any[]>([]);
  const [activeShopId, setActiveShopId] = useState<string | null>(null);
  const [shopsLoading, setShopsLoading] = useState(true);
  const [tab, setTab] = useState<Tab>("orders");

  const loadShops = useCallback(async () => {
    try {
      const res = await api.get("/shops/mine");
      if (res.data.success) {
        setShops(res.data.data);
        setActiveShopId((prev) => prev ?? res.data.data[0]?._id ?? null);
      }
    } catch {
      setShops([]);
    } finally {
      setShopsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!user) {
      setShopsLoading(false);
      return;
    }
    loadShops();
  }, [user, loadShops]);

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

  if (shopsLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Spinner size="lg" />
      </div>
    );
  }

  const activeShop = shops.find((s) => s._id === activeShopId) ?? null;

  const handleShopCreated = (shop: any) => {
    setShops((prev) => [...prev, shop]);
    setActiveShopId(shop._id);
  };

  const handleShopUpdated = (shop: any) => {
    setShops((prev) => prev.map((s) => (s._id === shop._id ? shop : s)));
  };

  const tabs: Array<{ key: Tab; label: string }> = [
    { key: "orders", label: "Orders" },
    { key: "analytics", label: "Analytics" },
    { key: "profile", label: "Shop Profile" },
  ];

  return (
    <div className="min-h-screen bg-gray-50">
      <nav className="bg-white border-b border-gray-200 sticky top-0 z-10">
        <div className="max-w-7xl mx-auto px-4 py-3 flex justify-between items-center gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <h1 className="text-xl font-bold text-brand-600 flex-shrink-0">LaundryGo</h1>
            <span className="text-xs text-gray-400 hidden sm:inline">Shop Dashboard</span>
          </div>

          <div className="flex items-center gap-3 min-w-0">
            {shops.length > 1 && (
              <select
                className="text-sm px-2 py-1.5 rounded-lg border border-gray-300 bg-white max-w-[180px]"
                value={activeShopId ?? ""}
                onChange={(e) => setActiveShopId(e.target.value)}
              >
                {shops.map((s) => (
                  <option key={s._id} value={s._id}>
                    {s.name}
                  </option>
                ))}
              </select>
            )}
            <span className="text-sm text-gray-600 hidden md:inline truncate">{user.name}</span>
            <button
              onClick={logout}
              className="text-sm px-3 py-1.5 rounded-lg border border-gray-300 hover:bg-gray-50 flex-shrink-0"
            >
              Logout
            </button>
          </div>
        </div>
      </nav>

      <main className="max-w-7xl mx-auto px-4 py-6">
        {shops.length === 0 ? (
          <CreateShop onCreated={handleShopCreated} />
        ) : (
          <>
            <div className="flex gap-1 mb-6 border-b border-gray-200">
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
                </button>
              ))}
            </div>

            {tab === "orders" && <Orders shopIds={shops.map((s) => s._id)} />}
            {tab === "analytics" && activeShopId && <Analytics shopId={activeShopId} />}
            {tab === "profile" && activeShop && (
              <ShopProfile shop={activeShop} onUpdated={handleShopUpdated} />
            )}
          </>
        )}
      </main>
    </div>
  );
}
