import type { ReactNode } from "react";

interface WorkbenchBarProps {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  meta?: ReactNode;
  className?: string;
}

const WorkbenchBar = ({
  title,
  subtitle,
  actions,
  meta,
  className = "",
}: WorkbenchBarProps) => (
  <div className={`workbench-bar ${className}`.trim()}>
    <div className="min-w-0 space-y-1">
      <h3 className="text-sm font-medium text-1">{title}</h3>
      {subtitle && <p className="text-[11px] text-3 leading-relaxed">{subtitle}</p>}
      {meta}
    </div>
    {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
  </div>
);

export default WorkbenchBar;
