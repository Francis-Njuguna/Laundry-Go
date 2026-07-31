import React, { useEffect, useState } from "react";
import { Badge } from "@laundrygo/ui";
import { ORDER_ACCEPT_WINDOW_SECONDS } from "@laundrygo/shared";

interface CountdownProps {
  /** ISO timestamp of when the order was placed. */
  createdAt: string;
  /** Fired once when the window closes, so the parent can flag the order overdue. */
  onExpire?: () => void;
}

/**
 * Counts down the shop's response window for a REQUESTED order.
 *
 * The deadline is derived from the order's own createdAt rather than from when this
 * component mounted — otherwise a dashboard opened late would show a full timer on
 * an order that has already been waiting minutes.
 */
export function ResponseCountdown({ createdAt, onExpire }: CountdownProps) {
  const [secondsLeft, setSecondsLeft] = useState(() => remaining(createdAt));

  useEffect(() => {
    if (secondsLeft <= 0) return;

    const timer = setInterval(() => {
      const next = remaining(createdAt);
      setSecondsLeft(next);
      if (next <= 0) {
        clearInterval(timer);
        onExpire?.();
      }
    }, 1000);

    return () => clearInterval(timer);
    // Re-arming on every tick would leak intervals; only the order identity matters.
  }, [createdAt]);

  if (secondsLeft <= 0) {
    return <Badge color="red">Response overdue</Badge>;
  }

  const mins = Math.floor(secondsLeft / 60);
  const secs = secondsLeft % 60;
  const urgent = secondsLeft <= 30;

  return (
    <span
      className={[
        "inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold tabular-nums",
        urgent ? "bg-red-100 text-red-800 animate-pulse" : "bg-yellow-100 text-yellow-800",
      ].join(" ")}
    >
      <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
      </svg>
      {mins}:{secs.toString().padStart(2, "0")} to respond
    </span>
  );
}

function remaining(createdAt: string): number {
  const deadline = new Date(createdAt).getTime() + ORDER_ACCEPT_WINDOW_SECONDS * 1000;
  return Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
}
