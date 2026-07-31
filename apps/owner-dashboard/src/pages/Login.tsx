import React, { useState } from "react";
import api from "../api/axios";
import { Button, Input, Card, CardHeader, CardTitle } from "@laundrygo/ui";
import type { SessionUser } from "../hooks/useSession";

interface LoginProps {
  onLoginSuccess: (token: string, user: SessionUser) => void;
}

/**
 * Owner-only login. Riders and customers who land here are told where to go
 * rather than being dropped into an empty dashboard.
 */
export default function Login({ onLoginSuccess }: LoginProps) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);

    try {
      const res = await api.post("/auth/login", { email, password });
      if (!res.data.success) {
        setError(res.data.message || "Login failed");
        return;
      }

      const { token, user } = res.data.data;
      if (user.role !== "owner") {
        setError(
          user.role === "rider"
            ? "This is the shop dashboard. Riders should use the rider app on port 5175."
            : "This is the shop dashboard. Customers should use the customer app on port 5173."
        );
        return;
      }

      onLoginSuccess(token, user);
    } catch (err: any) {
      setError(err.response?.data?.message || "Server connection failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-tr from-brand-50 to-blue-100 p-4">
      <Card className="w-full max-w-md p-8 shadow-xl border-t-4 border-t-brand-600 bg-white/90 backdrop-blur-md">
        <CardHeader className="text-center">
          <div className="inline-flex p-3 bg-brand-100 text-brand-600 rounded-full mb-3">
            <svg className="h-8 w-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" />
            </svg>
          </div>
          <CardTitle>Shop Dashboard</CardTitle>
          <p className="text-gray-500 text-sm mt-1">Log in to manage your laundry shop</p>
        </CardHeader>

        {error && (
          <div className="bg-red-50 text-red-700 text-sm p-3 rounded-xl mb-4 border border-red-200">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <Input
            label="Email Address"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="owner@example.com"
            required
          />
          <Input
            label="Password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
            required
          />
          <Button type="submit" fullWidth loading={loading}>
            Log In
          </Button>
        </form>

        <p className="text-center mt-6 text-xs text-gray-400">
          Need a shop account? Sign up on the customer app and pick
          “Laundry Shop Owner”.
        </p>
      </Card>
    </div>
  );
}
