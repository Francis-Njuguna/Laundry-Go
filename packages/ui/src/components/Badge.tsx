import React from "react";
import { OrderStatus, ORDER_STATUS_LABELS } from "@laundrygo/shared";

type BadgeColor = "blue" | "green" | "yellow" | "red" | "gray";

const colorClasses: Record<BadgeColor, string> = {
  blue:   "bg-blue-100 text-blue-800",
  green:  "bg-green-100 text-green-800",
  yellow: "bg-yellow-100 text-yellow-800",
  red:    "bg-red-100 text-red-800",
  gray:   "bg-gray-100 text-gray-700",
};

function statusToColor(status: OrderStatus): BadgeColor {
  switch (status) {
    case OrderStatus.Delivered:
    case OrderStatus.Completed:
      return "green";
    case OrderStatus.Rejected:
    case OrderStatus.Cancelled:
      return "red";
    case OrderStatus.Requested:
      return "yellow";
    case OrderStatus.Washing:
    case OrderStatus.Drying:
    case OrderStatus.Ironing:
      return "blue";
    default:
      return "gray";
  }
}

interface StatusBadgeProps {
  status: OrderStatus;
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({ status }) => (
  <span
    className={[
      "inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium",
      colorClasses[statusToColor(status)],
    ].join(" ")}
  >
    {ORDER_STATUS_LABELS[status]}
  </span>
);

interface BadgeProps {
  color?: BadgeColor;
  children: React.ReactNode;
}

export const Badge: React.FC<BadgeProps> = ({ color = "gray", children }) => (
  <span
    className={[
      "inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium",
      colorClasses[color],
    ].join(" ")}
  >
    {children}
  </span>
);
