import { useState, useEffect, useCallback } from "react";
import api from "../api/axios";

export interface SessionUser {
  _id: string;
  name: string;
  email: string;
  phone: string;
  role: string;
}

interface Session {
  user: SessionUser | null;
  loading: boolean;
  logout: () => void;
  setSession: (token: string, user: SessionUser) => void;
}

/**
 * Owner session, resolved from one of two places:
 *
 *  1. A `?token=` query param — the customer app's login screen redirects owners
 *     here after authenticating them, so the token arrives in the URL.
 *  2. localStorage, on a normal revisit.
 *
 * Either way the token is verified against /auth/me rather than trusted, so a
 * stale or tampered token lands on the login screen instead of a broken shell.
 */
export function useSession(requiredRole: string): Session {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const urlToken = params.get("token");

    if (urlToken) {
      localStorage.setItem("lg_token", urlToken);
      // Strip the token from the address bar so it is not left in history.
      window.history.replaceState({}, "", window.location.pathname);
    }

    const token = localStorage.getItem("lg_token");
    if (!token) {
      setLoading(false);
      return;
    }

    api
      .get("/auth/me")
      .then((res) => {
        if (res.data.success && res.data.data.role === requiredRole) {
          setUser(res.data.data);
          localStorage.setItem("lg_user", JSON.stringify(res.data.data));
        } else {
          // Valid token, wrong role for this app.
          localStorage.removeItem("lg_token");
          localStorage.removeItem("lg_user");
        }
      })
      .catch(() => {
        localStorage.removeItem("lg_token");
        localStorage.removeItem("lg_user");
      })
      .finally(() => setLoading(false));
  }, [requiredRole]);

  const logout = useCallback(() => {
    localStorage.removeItem("lg_token");
    localStorage.removeItem("lg_user");
    setUser(null);
  }, []);

  const setSession = useCallback((token: string, u: SessionUser) => {
    localStorage.setItem("lg_token", token);
    localStorage.setItem("lg_user", JSON.stringify(u));
    setUser(u);
  }, []);

  return { user, loading, logout, setSession };
}
