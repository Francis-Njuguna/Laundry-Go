import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import api from "../api/axios";
import { Button, Input, Card, CardHeader, CardTitle, Spinner } from "@laundrygo/ui";

interface AuthProps {
  onLoginSuccess: (token: string, user: any) => void;
}

export default function Auth({ onLoginSuccess }: AuthProps) {
  const [isLogin, setIsLogin] = useState(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [role, setRole] = useState<"customer" | "owner" | "rider">("customer");
  const [vehicleType, setVehicleType] = useState<"bicycle" | "motorbike" | "car">("motorbike");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);

    try {
      const endpoint = isLogin ? "/auth/login" : "/auth/register";
      const payload = isLogin
        ? { email, password }
        : {
            name,
            email,
            phone,
            password,
            role,
            ...(role === "rider" ? { vehicleType } : {}),
          };

      const res = await api.post(endpoint, payload);
      if (res.data.success) {
        const { token, user } = res.data.data;
        onLoginSuccess(token, user);
        
        if (user.role === "owner") {
          window.location.href = "http://localhost:5174/?token=" + token;
        } else if (user.role === "rider") {
          window.location.href = "http://localhost:5175/?token=" + token;
        } else {
          navigate("/");
        }
      } else {
        setError(res.data.message || "An error occurred");
      }
    } catch (err: any) {
      setError(
        err.response?.data?.message || err.response?.data?.errors
          ? Object.values(err.response.data.errors).join(", ")
          : "Server connection failed"
      );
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
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19.428 15.428a2 2 0 00-1.022-.547l-2.387-.477a6 6 0 00-3.86.517l-.318.158a6 6 0 01-3.86.517L6.05 15.21a2 2 0 00-1.806.547M8 4h8l-1 1v5.172a2 2 0 00.586 1.414l5 5c1.26 1.26.367 3.414-1.415 3.414H4.828c-1.782 0-2.674-2.154-1.414-3.414l5-5A2 2 0 009 10.172V5L8 4z" />
            </svg>
          </div>
          <CardTitle>LaundryGo</CardTitle>
          <p className="text-gray-500 text-sm mt-1">
            {isLogin ? "Log in to your account" : "Create a new account"}
          </p>
        </CardHeader>

        {error && (
          <div className="bg-red-50 text-red-700 text-sm p-3 rounded-xl mb-4 border border-red-200">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          {!isLogin && (
            <>
              <Input
                label="Full Name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Jane Doe"
                required
              />
              <Input
                label="Phone Number"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+254700000000"
                required
              />
              <div className="flex flex-col gap-1 w-full">
                <label className="text-sm font-medium text-gray-700">Account Type</label>
                <select
                  className="w-full px-3 py-2 rounded-xl border border-gray-300 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
                  value={role}
                  onChange={(e: any) => setRole(e.target.value)}
                >
                  <option value="customer">Customer</option>
                  <option value="owner">Laundry Shop Owner</option>
                  <option value="rider">Delivery Rider</option>
                </select>
              </div>

              {role === "rider" && (
                <div className="flex flex-col gap-1 w-full">
                  <label className="text-sm font-medium text-gray-700">Vehicle Type</label>
                  <select
                    className="w-full px-3 py-2 rounded-xl border border-gray-300 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
                    value={vehicleType}
                    onChange={(e: any) => setVehicleType(e.target.value)}
                  >
                    <option value="bicycle">Bicycle</option>
                    <option value="motorbike">Motorbike / Scooter</option>
                    <option value="car">Car / Van</option>
                  </select>
                </div>
              )}
            </>
          )}

          <Input
            label="Email Address"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="email@example.com"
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
            {isLogin ? "Log In" : "Sign Up"}
          </Button>
        </form>

        <div className="text-center mt-6 text-sm">
          <button
            onClick={() => setIsLogin(!isLogin)}
            className="text-brand-600 font-medium hover:underline focus:outline-none"
          >
            {isLogin ? "Need an account? Sign up" : "Already have an account? Log in"}
          </button>
        </div>
      </Card>
    </div>
  );
}
