import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useAppStore } from "@/store/useAppStore";

export interface DemoUser { id: string; email: string }
export interface Profile {
  id: string; user_id: string; role: string; display_name: string | null; inn: string | null; ogrn: string | null;
  avatar_url: string | null; profile_visibility: string | null; backup_email: string | null; kpp: string | null;
  legal_address: string | null; actual_address: string | null; ceo_name: string | null; bank_name: string | null;
  bik: string | null; bank_account: string | null; verification_status: string | null; first_name: string | null;
  last_name: string | null; phone: string | null; bio: string | null; company_name: string | null;
  theme: string | null; accent_color: string | null; ui_density: string | null;
}
interface AuthSession { expiresAt: string }
interface AuthContextType {
  user: DemoUser | null; session: AuthSession | null; profile: Profile; loading: boolean;
  signUp: (email: string, password: string, role: string, extra?: { inn?: string; ogrn?: string; display_name?: string }) => Promise<{ error: string | null }>;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  signOut: () => Promise<void>; refreshProfile: () => Promise<void>; updateProfile: (updates: Partial<Profile>) => Promise<void>;
}
interface SessionPayload { authenticated?: boolean; userId?: string; csrfToken?: string; expiresAt?: string; code?: string; message?: string }
const defaultProfile: Profile = {
  id: "", user_id: "", role: "guest", display_name: null, inn: null, ogrn: null, avatar_url: null,
  profile_visibility: "private", backup_email: null, kpp: null, legal_address: null, actual_address: null,
  ceo_name: null, bank_name: null, bik: null, bank_account: null, verification_status: "unverified",
  first_name: null, last_name: null, phone: null, bio: null, company_name: null, theme: "system",
  accent_color: null, ui_density: "comfortable",
};
const AuthContext = createContext<AuthContextType | undefined>(undefined);
let csrfToken: string | null = null;
const parsePayload = async (response: Response): Promise<SessionPayload> => {
  try { return await response.json() as SessionPayload; } catch { return {}; }
};
const errorMessage = (payload: SessionPayload, status: number): string =>
  payload.message ?? (status === 401 ? "Неверный email или пароль." : status === 429 ? "Слишком много попыток. Попробуйте позже." : "Сервер авторизации пока недоступен.");
export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [user, setUser] = useState<DemoUser | null>(null);
  const [profile] = useState<Profile>(defaultProfile);
  const [session, setSession] = useState<AuthSession | null>(null);
  const [loading, setLoading] = useState(true);
  const setAuth = useAppStore((s) => s.setAuth);
  const clearAuth = useAppStore((s) => s.clearAuth);

  useEffect(() => {
    let active = true;
    const restore = async () => {
      try {
        const response = await fetch("/api/v1/auth/session", { method: "GET", credentials: "include", headers: { Accept: "application/json" } });
        const payload = await parsePayload(response);
        if (!active) return;
        if (response.ok && payload.authenticated && payload.userId && payload.csrfToken && payload.expiresAt) {
          // A project selection persisted by another account must never be reused after session restoration.
          useAppStore.getState().setActiveProject(null);
          csrfToken = payload.csrfToken;
          const nextUser = { id: payload.userId, email: "" };
          setUser(nextUser); setSession({ expiresAt: payload.expiresAt });
          setAuth({ isAuthenticated: true, userId: payload.userId, role: "member", profile: { id: payload.userId, user_id: payload.userId, role: "member" } });
        } else { csrfToken = null; setUser(null); setSession(null); clearAuth(); }
      } catch { csrfToken = null; setUser(null); setSession(null); clearAuth(); }
      finally { if (active) setLoading(false); }
    };
    void restore();
    return () => { active = false; };
  }, [clearAuth, setAuth]);

  const signIn: AuthContextType["signIn"] = async (email, password) => {
    try {
      const response = await fetch("/api/v1/auth/login", { method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ email, password }) });
      const payload = await parsePayload(response);
      if (!response.ok || !payload.userId || !payload.csrfToken || !payload.expiresAt) return { error: errorMessage(payload, response.status) };
      // Project selection is account-scoped; discard any selection left by the previous account.
      useAppStore.getState().setActiveProject(null);
      csrfToken = payload.csrfToken; const nextUser = { id: payload.userId, email };
      setUser(nextUser); setSession({ expiresAt: payload.expiresAt });
      setAuth({ isAuthenticated: true, userId: payload.userId, role: "member", profile: { id: payload.userId, user_id: payload.userId, role: "member" } });
      return { error: null };
    } catch { return { error: "Не удалось связаться с сервером авторизации." }; }
  };
  const signUp: AuthContextType["signUp"] = async () => ({
    error: "Регистрация пока не подключена к серверной системе аккаунтов. Создание фиктивного аккаунта отключено.",
  });
  const signOut = async () => {
    if (!csrfToken) throw new Error("Нет действительного CSRF-токена. Сначала восстановите сессию.");
    const response = await fetch("/api/v1/auth/logout", {
      method: "POST",
      credentials: "include",
      headers: { "x-csrf-token": csrfToken },
    });
    if (!response.ok) {
      const payload = await parsePayload(response);
      throw new Error(payload.message ?? "Сервер не подтвердил завершение сессии.");
    }
    csrfToken = null;
    setUser(null);
    setSession(null);
    clearAuth();
  };
  const refreshProfile = async () => undefined;
  const updateProfile = async (_updates: Partial<Profile>) => {
    throw new Error("Профиль нельзя изменить: серверный API профиля ещё не подключён.");
  };
  return <AuthContext.Provider value={{ user, session, profile, loading, signUp, signIn, signOut, refreshProfile, updateProfile }}>{children}</AuthContext.Provider>;
};
export const getCurrentCsrfToken = (): string | null => csrfToken;
export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
};
