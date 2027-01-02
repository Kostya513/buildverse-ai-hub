import type { ReactNode } from "react";

interface PageHeaderProps {
  title: string;
  description?: string;
  eyebrow?: string;
  actions?: ReactNode;
  className?: string;
}

const PageHeader = ({
  title,
  description,
  eyebrow,
  actions,
  className = "",
}: PageHeaderProps) => (
  <header className={`section-header ${className}`.trim()}>
    <div className="min-w-0 space-y-1">
      {eyebrow && <p className="label-caps text-primary/80">{eyebrow}</p>}
      <h2 className="text-xl md:text-2xl font-light tracking-wide text-1">{title}</h2>
      {description && <p className="text-sm text-2 max-w-2xl leading-relaxed">{description}</p>}
    </div>
    {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
  </header>
);

export default PageHeader;
