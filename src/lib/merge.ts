// Joins two loads from /sync/pull: a long one (history, loaded now and then) and a short one (the last few days, loaded every
// 30 seconds). The short one is the truth for everything it covers; the long one fills in the older, finished rows.
// The rules below mirror the windows in backend/src/sync.ts: a row is in a pull when its time is inside the window, or
// when it is still open (a run not stopped, a truck not weighed out...).
import type { Data } from "../shared/types";
import type { Row } from "../shared/time";

const PR_OPEN = ["Requested", "Approved", "Ordered"];

type Rule = {
  /** The column the server's window looks at. */
  at: string;
  /** True while the row is open: the server sends open rows however old they are. */
  open?: (r: Row) => boolean;
  /** A second column the window also looks at: a row whose time in it is inside the short window comes in the short load. */
  also?: string;
};
const isNull = (c: string) => (r: Row) => r[c] == null;
/** Tables kept by date. Every other table is small and comes whole in each load, so the short load replaces it. */
const WINDOWED: Record<string, Rule> = {
  attendance: { at: "shift_start", open: isNull("gate_out") },
  attendance_mark: { at: "day" },
  shift_in_charge: { at: "shift_start" },
  machine_run: { at: "started_at", open: isNull("stopped_at") },
  downtime: { at: "started_at", open: isNull("ended_at") },
  log_reading: { at: "at" },
  greasing_check: { at: "at" },
  bag_count: { at: "period_to" },
  yard_batch: { at: "opened_at", open: isNull("finished_at") },
  maintenance_job: { at: "reported_at", open: isNull("fixed_at") },
  weigh_ticket: { at: "first_at", open: isNull("second_at") },
  vehicle_session: { at: "started_at", open: isNull("stopped_at") },
  diesel_fill: { at: "at" },
  hour_meter_reading: { at: "at" },
  pm_done: { at: "done_at" },
  store_movement: { at: "at", open: (r) => r.due_back != null && r.returned_at == null },
  visitor: { at: "time_in", open: isNull("time_out") },
  purchase_request: { at: "requested_at", open: (r) => PR_OPEN.includes(r.status) },
  power_reading: { at: "at" },
  payment: { at: "at" },
  dispatch_entry: { at: "entered_at", also: "day" },
  receipt_entry: { at: "entered_at", also: "day" },
};
/** Rows that belong to a row of another table: they come with their parent. */
const CHILDREN: Record<string, { parent: string; key: string }> = {
  run_helper: { parent: "machine_run", key: "run_id" },
  prestart_answer: { parent: "machine_run", key: "run_id" },
  run_bypass: { parent: "machine_run", key: "run_id" },
  purchase_request_line: { parent: "purchase_request", key: "pr_id" },
  lab_test: { parent: "weigh_ticket", key: "ticket_id" },
  sales_bill: { parent: "weigh_ticket", key: "ticket_id" },
};
const CHILDREN_OF = new Set(Object.values(CHILDREN).map((c) => c.parent));
const PK: Record<string, string[]> = {
  attendance_mark: ["person_id", "day"],
  shift_in_charge: ["shift_start"],
  run_helper: ["run_id", "person_id"],
  prestart_answer: ["run_id", "field_id"],
  run_bypass: ["run_id"],
};
const keyOf = (table: string) => {
  const pk = PK[table];
  return pk ? (r: Row) => pk.map((c) => String(r[c])).join("|") : (r: Row) => String(r.id);
};
const time = (v: unknown) => (typeof v === "string" && v.length === 10 ? Date.parse(v + "T00:00:00Z") : Date.parse(String(v)));

export type Merged = {
  D: Data;
  /** Rows the long load had open that the short load no longer has: they were closed or deleted since, so the long load is out of date. */
  stale: boolean;
};

/**
 * `recentFrom`: the start of the short load's window (server time minus its days), in ms. Rows of the long load from before
 * it, and finished, are kept; anything newer comes from the short load only, so deletions show at once.
 */
export function mergeLoads(history: Data, recent: Data, recentFrom: number): Merged {
  const D: Data = { ...recent };
  let stale = false;
  // A minute of margin, so a row right at the edge is never dropped by a clock difference.
  const edge = recentFrom + 60_000;
  // Which parent rows came from the long load; their children come from it too.
  const oldParents: Record<string, Set<string>> = {};

  for (const [table, rule] of Object.entries(WINDOWED)) {
    const rows = recent[table] ?? [];
    const old = history[table] ?? [];
    if (!old.length) continue;
    const key = keyOf(table);
    const have = new Set(rows.map(key));
    const kept: Row[] = [];
    for (const r of old) {
      if (have.has(key(r))) continue;
      if (rule.open?.(r)) { stale = true; continue; } // closed or deleted since; the next long load brings it back
      if (time(r[rule.at]) >= edge || (rule.also && r[rule.also] != null && time(r[rule.also]) >= edge)) continue; // inside the short window but not in it: deleted
      kept.push(r);
    }
    if (kept.length) D[table] = [...kept, ...rows];
    if (CHILDREN_OF.has(table)) oldParents[table] = new Set(kept.map((r) => String(r.id)));
  }
  for (const [table, c] of Object.entries(CHILDREN)) {
    const parents = oldParents[c.parent];
    const old = history[table] ?? [];
    if (!parents?.size || !old.length) continue;
    const key = keyOf(table);
    const have = new Set((recent[table] ?? []).map(key));
    const kept = old.filter((r) => parents.has(String(r[c.key])) && !have.has(key(r)));
    if (kept.length) D[table] = [...kept, ...(recent[table] ?? [])];
  }
  return { D, stale };
}
