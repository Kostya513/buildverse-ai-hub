import type { ReactNode } from "react";

interface ToolbarProps {
  children: ReactNode;
  className?: string;
}

const Toolbar = ({ children, className = "" }: ToolbarProps) => (
  <div className={`toolbar-premium ${className}`.trim()}>{children}</div>
);

export default Toolbar;
