import React, { useState } from "react";
import api from "../api/axios";
import { Button, Input, Card, CardHeader, CardTitle } from "@laundrygo/ui";
import type { SessionUser } from "../hooks/useSession";

interface LoginProps {
  onLoginSuccess: (token: string, user: SessionUser) => void;
}

/**
 * Rider-only login. Customers and owners who land here are told where to go.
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
      if (user.role !== "rider") {
        setError(
          user.role === "owner"
            ? "This is the rider app. Shop owners should use the dashboard on port 5174."
            : "This is the rider app. Customers should use the customer app on port 5173."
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
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-tr from-yellow-50 to-amber-100 p-4">
      <Card className="w-full max-w-md p-8 shadow-xl border-t-4 border-t-yellow-500 bg-white/90 backdrop-blur-md">
        <CardHeader className="text-center">
          <div className="inline-flex p-3 bg-yellow-100 text-yellow-600 rounded-full mb-3">
            <svg className="h-8 w-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
            </svg>
          </div>
          <CardTitle>Rider App</CardTitle>
          <p className="text-gray-500 text-sm mt-1">Log in to start delivering</p>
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
            placeholder="rider@example.com"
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
          Need an account? Sign up on the customer app and pick "Delivery Rider".
        </p>
      </Card>
    </div>
  );
}
