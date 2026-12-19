import { ReactNode } from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
interface ProtectedRouteProps { children?: ReactNode; redirectTo?: string }
export const ProtectedRoute = ({ children, redirectTo = "/login" }: ProtectedRouteProps) => {
  const { user, loading } = useAuth(); const location = useLocation();
  if (loading) return <div className="min-h-screen flex items-center justify-center" role="status" aria-live="polite">Проверяем сессию…</div>;
  if (!user) {
    const redirect = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`${redirectTo}?redirect=${redirect}`} replace />;
  }
  return <>{children ?? <Outlet />}</>;
};
export default ProtectedRoute;
