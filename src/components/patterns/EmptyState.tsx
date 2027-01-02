import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

interface EmptyStateProps {
  icon?: LucideIcon;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}

const EmptyState = ({
  icon: Icon,
  title,
  description,
  action,
  className = "",
}: EmptyStateProps) => (
  <div className={`empty-state ${className}`.trim()}>
    {Icon && (
      <div className="w-12 h-12 rounded-xl bg-primary/15 border border-primary/25 flex items-center justify-center">
        <Icon className="w-5 h-5 text-primary" />
      </div>
    )}
    <div className="space-y-1">
      <h3 className="text-sm font-medium text-1">{title}</h3>
      {description && <p className="text-xs text-3 max-w-sm leading-relaxed">{description}</p>}
    </div>
    {action}
  </div>
);

export default EmptyState;
