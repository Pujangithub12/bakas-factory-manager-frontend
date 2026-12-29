const DEFAULT_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? "http://localhost:4000";

export const getApiUrl = () => localStorage.getItem("api_url") || DEFAULT_URL;
export const setApiUrl = (u: string) => localStorage.setItem("api_url", u.trim().replace(/\/+$/, ""));

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

let onUnauthorized: () => void = () => {};
export const setUnauthorizedHandler = (f: () => void) => { onUnauthorized = f; };
/** For loads made without api(): the sign-in was refused, so sign out. */
export const signedOut = () => onUnauthorized();

export const CANNOT_REACH = "Cannot reach the server. Check the internet and try again.";
/** Answers that mean "not now": too many requests, or the server starting up, restarting or busy. Worth a second try. */
const TRY_AGAIN = new Set([429, 502, 503, 504]);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** What to show for a failed answer, in plain words. The server's own message when it sent one. */
export function plainError(status: number, json: any): string {
  if (typeof json?.error === "string") return json.error;
  if (status === 429) return "The server is busy. Try again in a moment.";
  if (status >= 500) return "The server is starting up or busy. Try again in a moment.";
  return "The server refused this. Try again.";
}

/**
 * fetch, but a dropped connection is tried twice more and a "not now" answer (429, 502, 503, 504) up to twice more,
 * after a short wait. A server that is waking up or restarting (when the browser also reports a CORS error, because the
 * answer did not come from the server itself) then does not show as an error. Saving is safe to repeat: entries are saved by id.
 */
export async function send(url: string, init: RequestInit): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, init);
    } catch {
      if (attempt < 2) { await sleep(1500 * (attempt + 1)); continue; }
      throw new ApiError(0, CANNOT_REACH);
    }
    if (TRY_AGAIN.has(res.status) && attempt < 2) {
      const after = Number(res.headers.get("retry-after"));
      await sleep(Math.min(after > 0 ? after * 1000 : 1500 * (attempt + 1), 5000));
      continue;
    }
    return res;
  }
}

export async function api<T>(path: string, opts: { body?: unknown; method?: string } = {}): Promise<T> {
  const token = localStorage.getItem("token");
  const res = await send(getApiUrl() + path, {
    method: opts.method ?? (opts.body ? "POST" : "GET"),
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const json = await res.json().catch(() => null);
  if (res.status === 401 && token) onUnauthorized();
  if (!res.ok) throw new ApiError(res.status, plainError(res.status, json));
  return json as T;
}

export type WriteOp = { table: string; op?: "upsert" | "delete"; data: Record<string, unknown> };

/** Save through the server. `admin` is for corrections and Setup lists (Owner and Manager). */
export async function push(ops: WriteOp[], admin = false): Promise<void> {
  const r = await api<{ results: { ok: boolean; error?: string }[] }>(admin ? "/admin/push" : "/sync/push", {
    body: { ops: ops.map((o) => ({ table: o.table, op: o.op ?? "upsert", data: o.data })) },
  });
  const bad = r.results.find((x) => !x.ok);
  if (bad) throw new Error(bad.error ?? "The server refused this entry");
}

export const newId = () => crypto.randomUUID();
