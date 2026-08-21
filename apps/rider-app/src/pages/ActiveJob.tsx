import React, { useMemo, useState } from "react";
import api from "../api/axios";
import { Button, Card, StatusBadge, NavigationMap } from "@laundrygo/ui";
import { OrderStatus } from "@laundrygo/shared";
import { getLeg, getLegDestination, getLegDestinationLabel } from "../lib/leg";
import { useServerConfig } from "../hooks/useServerConfig";
import ProofCapture from "../components/ProofCapture";

interface ActiveJobProps {
  job: any;
  /** Live GPS from useGeoStream, [lng, lat]. Null until the first fix lands. */
  riderPosition: [number, number] | null;
  onStatusChanged: (order: any) => void;
  onDeclined: (orderId: string) => void;
}

export default function ActiveJob({
  job,
  riderPosition,
  onStatusChanged,
  onDeclined,
}: ActiveJobProps) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [proofPhoto, setProofPhoto] = useState<string | null>(null);
  const [otp, setOtp] = useState("");

  const status: OrderStatus = job.status;
  const leg = useMemo(() => getLeg(status), [status]);
  const destination = getLegDestination(job, leg.target);
  const destinationLabel = getLegDestinationLabel(job, leg.target);

  const { deliveryOtpRequired, deliveryOtpLength: otpLength } = useServerConfig();
  // Only mandatory on the transition that actually carries the gate.
  const otpRequired = deliveryOtpRequired && leg.offersOtp;

  const advance = async () => {
    if (!leg.nextStatus) return;
    if (leg.requiresProof && !proofPhoto) {
      setError("Take a photo of the handover before confirming.");
      return;
    }
    // Fail here rather than at the door: the server will 403 without a code, and a
    // local check keeps the rider from thinking the delivery went through.
    if (otpRequired && otp.trim().length !== otpLength) {
      setError(`Enter the ${otpLength}-digit code from the customer to confirm delivery.`);
      return;
    }

    setSubmitting(true);
    setError("");
    try {
      const res = await api.patch(`/riders/jobs/${job._id}/status`, {
        status: leg.nextStatus,
        ...(proofPhoto ? { proofPhotoUrl: proofPhoto } : {}),
        ...(otp.trim() ? { proofOtp: otp.trim() } : {}),
      });
      if (res.data.success) {
        // Clear the per-step proof so the next leg starts from a blank slate.
        setProofPhoto(null);
        setOtp("");
        onStatusChanged(res.data.data);
      } else {
        setError(res.data.message || "Could not update the job.");
      }
    } catch (err: any) {
      setError(err.response?.data?.message || "Could not reach the server.");
    } finally {
      setSubmitting(false);
    }
  };

  const decline = async () => {
    if (!window.confirm("Hand this job back? It will be offered to another rider.")) return;
    setSubmitting(true);
    setError("");
    try {
      const res = await api.post(`/riders/jobs/${job._id}/decline`);
      if (res.data.success) {
        onDeclined(job._id);
      } else {
        setError(res.data.message || "Could not decline the job.");
      }
    } catch (err: any) {
      setError(err.response?.data?.message || "Could not reach the server.");
    } finally {
      setSubmitting(false);
    }
  };

  const customerPhone = job.customerId?.phone;

  return (
    <div className="flex flex-col gap-4 pb-4">
      <Card className="p-4">
        <div className="flex items-start justify-between gap-3 mb-2">
          <div className="min-w-0">
            <p className="text-xs text-gray-400 font-mono">#{String(job._id).slice(-6)}</p>
            <h2 className="text-lg font-bold text-gray-900 leading-snug">{leg.headline}</h2>
          </div>
          <StatusBadge status={status} />
        </div>

        <div className="text-sm text-gray-600 space-y-1">
          <p>
            <span className="text-gray-400">Customer:</span>{" "}
            {job.customerId?.name ?? "—"}
            {customerPhone && (
              <a href={`tel:${customerPhone}`} className="ml-2 text-yellow-700 font-medium underline">
                Call
              </a>
            )}
          </p>
          <p>
            <span className="text-gray-400">Shop:</span> {job.shopId?.name ?? "—"}
          </p>
          <p>
            <span className="text-gray-400">Items:</span>{" "}
            {(job.items ?? []).map((i: any) => `${i.qty}× ${i.type}`).join(", ") || "—"}
          </p>
          <p>
            <span className="text-gray-400">Payment:</span> KES {job.price} ({job.paymentMethod})
            {job.paymentMethod === "cash" && job.paymentStatus !== "paid" && (
              <span className="ml-2 text-amber-700 font-medium">Collect on delivery</span>
            )}
          </p>
          {job.pickup?.specialInstructions && (
            <p className="bg-amber-50 border border-amber-200 rounded-xl p-2 mt-2 text-amber-900">
              <span className="font-medium">Note:</span> {job.pickup.specialInstructions}
            </p>
          )}
        </div>
      </Card>

      {leg.target === "none" ? (
        <Card className="p-6 text-center text-gray-500 text-sm">
          <p className="font-medium text-gray-700 mb-1">Nothing to drive to right now</p>
          <p>
            The shop is handling this order. You'll see the delivery leg here as soon as
            they mark it ready.
          </p>
        </Card>
      ) : destination ? (
        <div>
          <p className="text-sm text-gray-500 mb-2">
            Navigating to <span className="font-medium text-gray-800">{destinationLabel}</span>
          </p>
          <NavigationMap
            origin={riderPosition ?? undefined}
            destination={destination}
            destinationLabel={destinationLabel}
            className="w-full h-[320px] rounded-3xl border border-gray-200 shadow-inner"
          />
        </div>
      ) : (
        <Card className="p-4 text-sm text-red-700 bg-red-50 border-red-200">
          This order has no coordinates for the next stop, so navigation is unavailable.
          Use the address above.
        </Card>
      )}

      {leg.nextStatus && (
        <Card className="p-4 flex flex-col gap-4">
          {leg.requiresProof && (
            <ProofCapture
              value={proofPhoto}
              onChange={setProofPhoto}
              label={
                leg.nextStatus === OrderStatus.Delivered
                  ? "Photo of the delivered order"
                  : "Photo of the collected garments"
              }
            />
          )}

          {leg.offersOtp && (
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Handover code{" "}
                <span className="text-gray-400">
                  {otpRequired ? "(required)" : "(optional)"}
                </span>
              </label>
              <input
                value={otp}
                onChange={(e) =>
                  // Digits only, capped at the server's code length: a typo'd 7th
                  // character would otherwise burn one of the five allowed attempts.
                  setOtp(e.target.value.replace(/\D/g, "").slice(0, otpLength))
                }
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={otpLength}
                placeholder={otpRequired ? "Ask the customer for their code" : "Code from the customer"}
                className="w-full px-3 py-2.5 rounded-xl border border-gray-300 tracking-[0.3em] text-center font-mono"
              />
              {otpRequired && (
                <p className="mt-1 text-xs text-gray-500">
                  The customer received this by SMS. If they can't provide it, the shop
                  can authorise the handover.
                </p>
              )}
            </div>
          )}

          {error && (
            <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl p-3">
              {error}
            </p>
          )}

          <Button onClick={advance} loading={submitting} fullWidth size="lg">
            {leg.actionLabel}
          </Button>

          {status === OrderStatus.RiderAssigned && (
            <button
              onClick={decline}
              disabled={submitting}
              className="text-sm text-gray-500 underline hover:text-red-600 disabled:opacity-50"
            >
              Can't take this job
            </button>
          )}
        </Card>
      )}
    </div>
  );
}
