import type { ReactNode } from "react";

type StatusTone = "success" | "warning" | "error" | "info" | "neutral";

interface StatusBadgeProps {
  tone?: StatusTone;
  children: ReactNode;
  className?: string;
}

const toneClass: Record<StatusTone, string> = {
  success: "status-success",
  warning: "status-warning",
  error: "status-error",
  info: "status-info",
  neutral: "inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] text-2 border border-white/10 bg-white/5",
};

const StatusBadge = ({ tone = "neutral", children, className = "" }: StatusBadgeProps) => (
  <span className={`${toneClass[tone]} ${className}`.trim()}>{children}</span>
);

export default StatusBadge;
