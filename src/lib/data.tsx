import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ApiError, getApiUrl, signedOut } from "./api";
import { mergeLoads } from "./merge";

const DAY_MS = 86_400_000;
import { useAuth } from "./auth";
import type { Data } from "../shared/types";

type Challan = { last: number | null; prefix: string | null };
type Ctx = {
  D: Data;
  challan: Challan;
  reload: () => Promise<void>;
  /** Make sure at least this many days of history are loaded. */
  needDays: (n: number) => void;
  /** How many days of history the last load brought. */
  loadedDays: number;
  /** Change the rows on screen straight away after a save, instead of loading everything again. */
  patch: (table: string, change: (rows: Data[string]) => Data[string]) => void;
};

const TABLES = [
  "person", "person_role", "operator_machine", "shift", "attendance", "attendance_mark", "shift_in_charge", "machine", "stop_reason", "log_field", "machine_run",
  "run_helper", "prestart_answer", "run_bypass", "downtime", "log_reading", "greasing_check", "bag_count", "maintenance_job", "material",
  "supplier", "buyer", "yard", "yard_batch", "weigh_ticket", "opening_stock",
  "vehicle", "driver_vehicle", "vehicle_session", "diesel_fill", "hour_meter_reading", "pm_task", "pm_done", "phone_screen", "visitor", "store_item", "store_movement",
  "purchase_request", "purchase_request_line", "power_reading", "lab_test", "sales_bill", "payment", "raw_price", "sale_price", "product_vat", "moisture_standard",
  "daily_wage", "nea_tariff", "setting", "dispatch_entry", "receipt_entry",
];
const EMPTY: Data = Object.fromEntries(TABLES.map((t) => [t, []]));

const DataCtx = createContext<Ctx>(null as unknown as Ctx);
export const useData = () => useContext(DataCtx);
/** Loading, errors and the time of the last load: kept apart, so the pages are not drawn again each time a refresh starts and ends. */
type Status = { loading: boolean; error: string | null; loadedAt: Date | null };
const StatusCtx = createContext<Status>({ loading: false, error: null, loadedAt: null });
export const useDataStatus = () => useContext(StatusCtx);

/** Days the 30-second refresh loads. Pages that show more history get it from a longer load made now and then. */
const RECENT_DAYS = 3;
/** How often the longer history is loaded again while a page needs it. Saving something here loads it again at once. */
const HISTORY_EVERY = 10 * 60_000;

/** Start of the 30-second load: midnight (UTC) RECENT_DAYS days ago. It stays put all day, so two loads with nothing new in
 *  between are the same and the pages are not worked out again. */
const recentFrom = () => {
  const d = new Date(Date.now() - RECENT_DAYS * DAY_MS);
  d.setUTCHours(0, 0, 0, 0);
  return d.toISOString();
};

type Pull = { tables: Data; me: { roles: string[] }; challan: Challan; server_time: string };
type History = { days: number; at: number; tables: Data };

export function DataProvider({ children }: { children: ReactNode }) {
  const { session, setRoles } = useAuth();
  const [D, setD] = useState<Data>(EMPTY);
  const [days, setDays] = useState(RECENT_DAYS);
  const [loadedDays, setLoadedDays] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadedAt, setLoadedAt] = useState<Date | null>(null);
  const [challan, setChallan] = useState<Challan>({ last: null, prefix: null });
  const daysRef = useRef(days);
  daysRef.current = days;
  // Bumped by every local change, so a load that started before it does not put old rows back.
  const edits = useRef(0);
  const history = useRef<History | null>(null);
  const historyLoading = useRef(false);
  const lastRecent = useRef<{ text: string; pull: Pull; from: number; edits: number } | null>(null);
  const lastShown = useRef<{ recent: string; history: History | null } | null>(null);
  const busy = useRef(false);
  const again = useRef(false);

  // Start empty for each person who signs in on this browser. The count throws away a load started for the person before.
  const gen = useRef(0);
  useEffect(() => {
    gen.current++;
    history.current = null;
    lastRecent.current = null;
    lastShown.current = null;
    setD(EMPTY);
    setLoadedDays(0);
  }, [session?.person.id]);

  const fetchPull = async (n: number, from?: string) => {
    const token = localStorage.getItem("token");
    // The raw text too, so an unchanged load can be noticed without comparing every row.
    const res = await fetch(`${getApiUrl()}/sync/pull?days=${n}${from ? `&from=${encodeURIComponent(from)}` : ""}`, { headers: token ? { authorization: `Bearer ${token}` } : {} }).catch(() => {
      throw new ApiError(0, `Cannot reach the server at ${getApiUrl()}. Is it running?`);
    });
    const text = await res.text();
    if (!res.ok) {
      let msg = `Server error ${res.status}`;
      try { msg = JSON.parse(text).error ?? msg; } catch { /* not JSON */ }
      if (res.status === 401 && token) signedOut();
      throw new ApiError(res.status, msg);
    }
    // The server's clock is the only part that changes every time: leave it out of the text that is compared.
    return { text: text.replace(/^\{"server_time":"[^"]*",/, "{"), pull: JSON.parse(text) as Pull, from: from ? Date.parse(from) : Date.now() - n * DAY_MS };
  };

  /** Is the longer load missing, too short or too old for what the pages ask? */
  const historyDue = () => {
    const want = daysRef.current, h = history.current;
    if (want <= RECENT_DAYS) return false;
    return !h || h.days < want || Date.now() - h.at >= HISTORY_EVERY;
  };

  /** Puts the last short load, joined with the longer one, on screen. */
  const show = useCallback(() => {
    const recent = lastRecent.current;
    if (!recent) return;
    const h = daysRef.current > RECENT_DAYS ? history.current : null;
    // Nothing new since last time: keep the same rows, so the pages do not work everything out again.
    if (lastShown.current && lastShown.current.recent === recent.text && lastShown.current.history === h) return;
    let tables = recent.pull.tables;
    if (h) {
      const m = mergeLoads(h.tables, tables, recent.from);
      tables = m.D;
      // A row the history had open was closed or deleted since: load the history again now (not in a loop: once it is fresh, wait).
      if (m.stale && Date.now() - h.at > 5_000) h.at = 0;
    }
    lastShown.current = { recent: recent.text, history: h };
    setD({ ...EMPTY, ...tables });
    setLoadedDays(h ? h.days : RECENT_DAYS);
  }, []);

  /** The longer load, in the background. The short one is already on screen; this joins it when it arrives. */
  const loadHistory = useCallback(async () => {
    if (historyLoading.current) return;
    const want = daysRef.current;
    const before = edits.current;
    const mine = gen.current;
    historyLoading.current = true;
    try {
      const r = await fetchPull(want);
      if (gen.current !== mine) return; // signed out meanwhile
      // Something was saved while this was loading: these rows may be older than it. Load again.
      if (edits.current !== before) { setTimeout(() => loadHistoryRef.current(), 0); return; }
      history.current = { days: want, at: Date.now(), tables: r.pull.tables };
      // The short load on hand is from before a save made since: load it again rather than show old rows over the change.
      if (lastRecent.current && lastRecent.current.edits !== edits.current) setTimeout(() => refreshRef.current(false), 0);
      else show();
      setError(null);
      if (historyDue()) setTimeout(() => loadHistoryRef.current(), 0); // a page asked for more days meanwhile
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load");
    } finally {
      historyLoading.current = false;
    }
  }, [show]);
  const loadHistoryRef = useRef(loadHistory);
  loadHistoryRef.current = loadHistory;

  /** The short load, every 30 seconds. `full`: load the longer history again as well (after a save, or when asked). */
  const refresh = useCallback(async (full: boolean) => {
    if (!session) return;
    if (full && daysRef.current > RECENT_DAYS && history.current) history.current.at = 0;
    if (historyDue()) loadHistory();
    if (busy.current) { again.current = true; return; }
    busy.current = true;
    setLoading(true);
    try {
      const before = edits.current;
      const mine = gen.current;
      const recent = await fetchPull(RECENT_DAYS + 1, recentFrom());
      if (gen.current !== mine) return; // signed out meanwhile
      if (edits.current !== before) { again.current = true; return; }
      lastRecent.current = { ...recent, edits: before };
      setRoles(recent.pull.me.roles);
      setChallan((c) => (JSON.stringify(c) === JSON.stringify(recent.pull.challan) ? c : recent.pull.challan));
      setLoadedAt(new Date());
      setError(null);
      show();
      if (historyDue()) loadHistory();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load");
    } finally {
      busy.current = false;
      setLoading(false);
      if (again.current) { again.current = false; setTimeout(() => refreshRef.current(false), 0); }
    }
  }, [session?.person.id, setRoles, loadHistory, show]);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;

  // Pages call this after saving: everything, history included, so a change to an old row shows too.
  const reload = useCallback(() => refresh(true), [refresh]);

  useEffect(() => {
    if (!session) return;
    refresh(false);
    // Keep the screens live, but not while the tab is hidden; coming back to it refreshes at once.
    const t = setInterval(() => { if (!document.hidden) refresh(false); }, 30_000);
    const seen = () => { if (!document.hidden) refresh(false); };
    document.addEventListener("visibilitychange", seen);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", seen); };
  }, [session?.person.id, days, refresh]);

  const patch = useCallback((table: string, change: (rows: Data[string]) => Data[string]) => {
    edits.current++;
    lastShown.current = null; // the rows on screen no longer match a load
    setD((d) => ({ ...d, [table]: change(d[table] ?? []) }));
  }, []);

  const needDays = useCallback((n: number) => setDays((d) => (n > d ? Math.min(400, n) : d)), []);
  const value = useMemo(() => ({ D, challan, reload, needDays, loadedDays, patch }), [D, challan, reload, needDays, loadedDays, patch]);
  const status = useMemo(() => ({ loading, error, loadedAt }), [loading, error, loadedAt]);
  return <DataCtx.Provider value={value}><StatusCtx.Provider value={status}>{children}</StatusCtx.Provider></DataCtx.Provider>;
}
