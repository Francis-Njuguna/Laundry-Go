import { useEffect, useState } from "react";
import { DELIVERY_OTP_LENGTH } from "@laundrygo/shared";
import api from "../api/axios";

export interface ServerConfig {
  /** Whether the backend enforces the delivery OTP on `→ Delivered`. */
  deliveryOtpRequired: boolean;
  /** Digits in a delivery code, so the input can cap length without hardcoding it. */
  deliveryOtpLength: number;
}

/**
 * Reads GET /api/config once per mount.
 *
 * The delivery OTP gate is server-side and flag-driven (DELIVERY_OTP_REQUIRED), so the
 * rider UI cannot hardcode whether the code is mandatory — a stale "optional" label
 * would let a rider reach the customer's door and only then discover the handover is
 * blocked. Defaults are the safe read for a server that hasn't answered yet: not
 * required, so the UI never demands a code the backend would ignore.
 */
export function useServerConfig(): ServerConfig {
  const [config, setConfig] = useState<ServerConfig>({
    deliveryOtpRequired: false,
    deliveryOtpLength: DELIVERY_OTP_LENGTH,
  });

  useEffect(() => {
    let cancelled = false;
    api
      .get("/config")
      .then((res) => {
        if (cancelled || !res.data?.success) return;
        const data = res.data.data ?? {};
        setConfig({
          deliveryOtpRequired: !!data.deliveryOtpRequired,
          deliveryOtpLength:
            typeof data.deliveryOtpLength === "number"
              ? data.deliveryOtpLength
              : DELIVERY_OTP_LENGTH,
        });
      })
      // A config fetch failure must not break the job screen; the defaults stand.
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  return config;
}
