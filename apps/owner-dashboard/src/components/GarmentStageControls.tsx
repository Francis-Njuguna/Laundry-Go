import React from "react";
import { Button } from "@laundrygo/ui";
import {
  OrderStatus,
  ORDER_STATUS_LABELS,
  ORDER_STATUS_TRANSITIONS,
} from "@laundrygo/shared";

/** Statuses the shop floor is responsible for, in the order they happen. */
const SHOP_STAGES: OrderStatus[] = [
  OrderStatus.WASHING,
  OrderStatus.DRYING,
  OrderStatus.IRONING,
  OrderStatus.READY_FOR_DELIVERY,
];

interface GarmentStageControlsProps {
  status: OrderStatus;
  busy?: boolean;
  onAdvance: (next: OrderStatus) => void;
}

/**
 * Garment progress for an order sitting in the shop.
 *
 * The next action is read from the shared transition table rather than hardcoded,
 * so this UI can never offer a move the backend will reject with a 400. Owners see
 * exactly one forward action, which is what the linear wash→dry→iron→ready flow
 * actually allows.
 */
export function GarmentStageControls({ status, busy, onAdvance }: GarmentStageControlsProps) {
  // The single shop-owned status reachable from where this order currently is.
  const nextStage = (ORDER_STATUS_TRANSITIONS[status] ?? []).find((s) =>
    SHOP_STAGES.includes(s)
  );

  const currentIdx = SHOP_STAGES.indexOf(status);

  return (
    <div className="flex flex-col gap-3">
      {/* Stage rail — shows how far through the shop process this order is. */}
      <div className="flex items-center gap-1">
        {SHOP_STAGES.map((stage, idx) => {
          const done = currentIdx >= idx && currentIdx !== -1;
          return (
            <React.Fragment key={stage}>
              <div className="flex flex-col items-center gap-1 flex-1">
                <div
                  className={[
                    "w-full h-1.5 rounded-full",
                    done ? "bg-brand-600" : "bg-gray-200",
                  ].join(" ")}
                />
                <span
                  className={[
                    "text-[10px] font-medium text-center leading-tight",
                    done ? "text-brand-700" : "text-gray-400",
                  ].join(" ")}
                >
                  {ORDER_STATUS_LABELS[stage]}
                </span>
              </div>
            </React.Fragment>
          );
        })}
      </div>

      {nextStage ? (
        <Button size="sm" loading={busy} onClick={() => onAdvance(nextStage)}>
          Mark as {ORDER_STATUS_LABELS[nextStage]}
        </Button>
      ) : (
        <p className="text-xs text-gray-500 text-center py-1">
          {status === OrderStatus.READY_FOR_DELIVERY
            ? "Waiting for the rider to collect."
            : "No shop action needed at this stage."}
        </p>
      )}
    </div>
  );
}
