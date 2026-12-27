import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api, setUnauthorizedHandler } from "./api";
import { HOUR, SESSION_HOURS } from "../shared/time";

/** When the PIN was entered (ms). A sign-in lasts SESSION_HOURS from then; older ones, or ones with no time, are ended. */
const AT_KEY = "signed_in_at";
/** Set when the 8 hours ran out, so the sign-in page can say why. Cleared once shown. */
export const EXPIRED_NOTE = "signed_out_expired";
const stillOpen = () => {
  const age = Date.now() - Number(localStorage.getItem(AT_KEY) || 0);
  return age >= 0 && age < SESSION_HOURS * HOUR;
};
const clearStored = () => {
  localStorage.removeItem("token");
  localStorage.removeItem("session");
  localStorage.removeItem(AT_KEY);
};

export type Session = { person: { id: string; full_name: string }; roles: string[] };
type Ctx = {
  session: Session | null;
  setRoles: (roles: string[]) => void;
  signIn: (personId: string, pin: string) => Promise<void>;
  /** Sign in as a role with a PIN: the person is the one holding that role whose PIN it is. */
  signInRole: (role: string, pin: string) => Promise<void>;
  /** First run: create the one Owner and sign in. */
  setupOwner: (fullName: string, pin: string, email?: string) => Promise<void>;
  signOut: () => void;
};

const AuthCtx = createContext<Ctx>(null as unknown as Ctx);
export const useAuth = () => useContext(AuthCtx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(() => {
    try {
      const raw = localStorage.getItem("session");
      if (!raw || !localStorage.getItem("token")) return null;
      if (!stillOpen()) {
        if (localStorage.getItem(AT_KEY)) sessionStorage.setItem(EXPIRED_NOTE, "1");
        clearStored();
        return null;
      }
      return JSON.parse(raw) as Session;
    } catch {
      return null;
    }
  });

  const signOut = useCallback(() => {
    clearStored();
    setSession(null);
  }, []);

  useEffect(() => setUnauthorizedHandler(signOut), [signOut]);

  // Sign out on its own when the 8 hours are up: checked every minute and when the tab or window comes back into view.
  // Another tab signing in or out is picked up too.
  const signedIn = !!session;
  useEffect(() => {
    if (!signedIn) return;
    const check = () => {
      if (stillOpen() && localStorage.getItem("token")) return;
      if (localStorage.getItem(AT_KEY)) sessionStorage.setItem(EXPIRED_NOTE, "1");
      signOut();
    };
    const onVisible = () => document.visibilityState === "visible" && check();
    const timer = window.setInterval(check, 60_000);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", check);
    window.addEventListener("storage", check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", check);
      window.removeEventListener("storage", check);
    };
  }, [signedIn, signOut]);

  type Login = { token: string; person: Session["person"]; roles: string[] };
  const start = useCallback((r: Login) => {
    const s = { person: r.person, roles: r.roles };
    localStorage.setItem("token", r.token);
    localStorage.setItem("session", JSON.stringify(s));
    localStorage.setItem(AT_KEY, String(Date.now()));
    sessionStorage.removeItem(EXPIRED_NOTE);
    setSession(s);
  }, []);
  const signIn = useCallback(async (personId: string, pin: string) => start(await api<Login>("/auth/login", { body: { person_id: personId, pin } })), [start]);
  const signInRole = useCallback(async (role: string, pin: string) => start(await api<Login>("/auth/login", { body: { role, pin } })), [start]);
  const setupOwner = useCallback(async (fullName: string, pin: string, email?: string) => start(await api<Login>("/auth/setup", { body: { full_name: fullName, pin, ...(email ? { email } : {}) } })), [start]);

  const setRoles = useCallback((roles: string[]) => {
    setSession((s) => {
      if (!s || s.roles.join() === roles.join()) return s;
      const next = { ...s, roles };
      localStorage.setItem("session", JSON.stringify(next));
      return next;
    });
  }, []);

  return <AuthCtx.Provider value={{ session, setRoles, signIn, signInRole, setupOwner, signOut }}>{children}</AuthCtx.Provider>;
}
