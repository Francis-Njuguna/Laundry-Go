import React, { useState, useEffect } from "react";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import Auth from "./pages/Auth";
import ShopList from "./pages/ShopList";
import ShopDetail from "./pages/ShopDetail";
import OrderTracking from "./pages/OrderTracking";

export default function App() {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<any>(null);

  useEffect(() => {
    const storedToken = localStorage.getItem("lg_token");
    const storedUser = localStorage.getItem("lg_user");
    if (storedToken && storedUser) {
      setToken(storedToken);
      setUser(JSON.parse(storedUser));
    }
  }, []);

  const handleLoginSuccess = (token: string, user: any) => {
    localStorage.setItem("lg_token", token);
    localStorage.setItem("lg_user", JSON.stringify(user));
    setToken(token);
    setUser(user);
  };

  const handleLogout = () => {
    localStorage.removeItem("lg_token");
    localStorage.removeItem("lg_user");
    setToken(null);
    setUser(null);
  };

  // BrowserRouter must wrap the unauthenticated branch too — Auth calls
  // useNavigate(), which throws outside a Router context.
  if (!token || user?.role !== "customer") {
    return (
      <BrowserRouter>
        <Auth onLoginSuccess={handleLoginSuccess} />
      </BrowserRouter>
    );
  }

  return (
    <BrowserRouter>
      <div className="min-h-screen bg-gray-50">
        <nav className="bg-white border-b border-gray-200 sticky top-0 z-10">
          <div className="max-w-6xl mx-auto px-4 py-3 flex justify-between items-center">
            <h1 className="text-xl font-bold text-brand-600">LaundryGo</h1>
            <div className="flex items-center gap-4">
              <span className="text-sm text-gray-600">Hello, {user?.name}</span>
              <button
                onClick={handleLogout}
                className="text-sm px-3 py-1.5 rounded-lg border border-gray-300 hover:bg-gray-50"
              >
                Logout
              </button>
            </div>
          </div>
        </nav>

        <Routes>
          <Route path="/" element={<ShopList />} />
          <Route path="/shop/:id" element={<ShopDetail />} />
          <Route path="/order/:id" element={<OrderTracking />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </div>
    </BrowserRouter>
  );
}
