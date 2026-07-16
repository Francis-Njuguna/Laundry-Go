import React from "react";

interface CardProps {
  children: React.ReactNode;
  className?: string;
  onClick?: () => void;
}

export const Card: React.FC<CardProps> = ({ children, className = "", onClick }) => (
  <div
    onClick={onClick}
    className={[
      "bg-white rounded-2xl shadow-sm border border-gray-100 p-4",
      onClick ? "cursor-pointer hover:shadow-md transition-shadow" : "",
      className,
    ].join(" ")}
  >
    {children}
  </div>
);

export const CardHeader: React.FC<{ children: React.ReactNode; className?: string }> = ({
  children,
  className = "",
}) => (
  <div className={["mb-3 pb-3 border-b border-gray-100", className].join(" ")}>
    {children}
  </div>
);

export const CardTitle: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <h3 className="text-base font-semibold text-gray-900">{children}</h3>
);
