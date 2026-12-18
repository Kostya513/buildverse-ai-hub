import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

export interface DemoUser {
  id: string;
  email: string;
}

export interface Profile {
  id: string; user_id: string; role: string;
  display_name: string | null; inn: string | null; ogrn: string | null;
  avatar_url: string | null; profile_visibility: string | null;
  backup_email: string | null; kpp: string | null; legal_address: string | null;
  actual_address: string | null; ceo_name: string | null; bank_name: string | null;
  bik: string | null; bank_account: string | null; verification_status: string | null;
  first_name: string | null; last_name: string | null; phone: string | null;
  bio: string | null; company_name: string | null; theme: string | null;
  accent_color: string | null; ui_density: string | null;
}

interface AuthContextType {
  user: DemoUser;
  session: null;
  profile: Profile;
  loading: boolean;
  signUp: (email: string, password: string, role: string, extra?: { inn?: string; ogrn?: string; display_name?: string }) => Promise<{ error: string | null }>;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  updateProfile: (updates: Partial<Profile>) => Promise<void>;
}

const DEMO_USER: DemoUser = { id: "buildverse-local-demo", email: "demo@buildverse.local" };
const PROFILE_KEY = "buildverse:local-demo-profile:v1";
const defaultProfile: Profile = {
  id: DEMO_USER.id, user_id: DEMO_USER.id, role: "demo",
  display_name: "Демо-пользователь", inn: null, ogrn: null, avatar_url: null,
  profile_visibility: "private", backup_email: null, kpp: null, legal_address: null,
  actual_address: null, ceo_name: null, bank_name: null, bik: null, bank_account: null,
  verification_status: "unverified", first_name: null, last_name: null, phone: null,
  bio: null, company_name: null, theme: "system", accent_color: null, ui_density: "comfortable",
};
const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [profile, setProfile] = useState<Profile>(defaultProfile);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(PROFILE_KEY);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (typeof parsed === "object" && parsed !== null) {
          setProfile({ ...defaultProfile, ...(parsed as Partial<Profile>), id: DEMO_USER.id, user_id: DEMO_USER.id, role: "demo" });
        }
      }
    } catch {
      localStorage.removeItem(PROFILE_KEY);
    } finally {
      setLoading(false);
    }
  }, []);

  const signUp: AuthContextType["signUp"] = async () => ({
    error: "Регистрация недоступна: BUILDVERSE работает в локальном демо-режиме без серверной авторизации.",
  });
  const signIn: AuthContextType["signIn"] = async () => ({
    error: "Вход недоступен: BUILDVERSE работает в локальном демо-режиме без серверной авторизации.",
  });
  const signOut = async () => undefined;
  const refreshProfile = async () => undefined;
  const updateProfile = async (updates: Partial<Profile>) => {
    setProfile((current) => {
      const next = { ...current, ...updates, id: DEMO_USER.id, user_id: DEMO_USER.id, role: "demo" };
      localStorage.setItem(PROFILE_KEY, JSON.stringify(next));
      return next;
    });
  };

  return <AuthContext.Provider value={{ user: DEMO_USER, session: null, profile, loading, signUp, signIn, signOut, refreshProfile, updateProfile }}>{children}</AuthContext.Provider>;
};

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
};
