// The numbers behind the Store's truck charts, worked out once and used by both the charts on screen and the Excel download.
import { BS_MONTHS_NP, bsKey, monthKey, npNum, periodDays, toBS } from "./nepali";
import { addDays, dayKey } from "../shared/time";
import type { XChart } from "./excelOut";

/** `tons` is null when the truck has no weight (a row typed in by hand). `by` holds the text of each grouping, by key. */
export type ChartRow = { day: string; tons: number | null; by: Record<string, string> };
export type Grouping = { key: string; label: string };

/** The curve for everything: the brand's brown, made a little warmer so it does not read as grey. */
export const INK = "#a8581c";
/** One colour per bar, in order of size, so each supplier, material, party or vehicle can be told apart. */
export const PALETTE = ["#2e7d32", "#1d4ed8", "#c2410c", "#7c3aed", "#0e7490", "#be123c", "#ca8a04", "#db2777"];
/** "Others" and "(blank)" are not a real group, so they are grey. */
export const GREY = "#94a3b8";
/** Bars beyond this many fold into "Others". */
export const TOP = 8;
export const NONE = "(blank)";

export const round1 = (n: number) => Math.round(n * 10) / 10;

/** Only trucks with a weight are drawn. */
export const weighed = (rows: ChartRow[]) => rows.filter((r) => r.tons != null);

/** The days the charts cover. `fit`: the period has no ends of its own (all time), so it runs from the first truck to today. */
export function spanOf(rows: ChartRow[], fromAsked: string, toAsked: string, fit: boolean) {
  const days = weighed(rows).map((r) => r.day).filter(Boolean).sort();
  const today = dayKey();
  const from = fit && days.length ? days[0] : fromAsked;
  const to = fit && days.length ? (days[days.length - 1] > today ? days[days.length - 1] : today) : toAsked;
  // Over more than four months the curve has one point per Nepali month instead of one per day.
  return { from, to, monthly: (Date.parse(to) - Date.parse(from)) / 86_400_000 > 120 };
}

/** Tons per group, biggest first. */
export function sumsBy(rows: ChartRow[], key: string): [string, number][] {
  const sum = new Map<string, number>();
  for (const r of rows) {
    const n = r.by[key]?.trim() || NONE;
    sum.set(n, (sum.get(n) ?? 0) + (r.tons ?? 0));
  }
  return [...sum].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

/** The bars: the biggest few, and the rest folded into "Others". */
export function barsOf(all: [string, number][]) {
  const top = all.slice(0, TOP).map(([name, value]) => ({ name, value: round1(value) }));
  const rest = all.slice(TOP).reduce((n, [, v]) => n + v, 0);
  if (all.length > TOP) top.push({ name: `Others (${all.length - TOP})`, value: round1(rest) });
  return top;
}

/** The colour of the bar at this place in the size order. */
export const barColor = (name: string, index: number) => (name === NONE || name.startsWith("Others (") || index >= TOP ? GREY : PALETTE[index % PALETTE.length]);

/** One point per day (or per Nepali month when `monthly`). `label` is the Nepali label for the axis.
 *  A day that had nothing is zero, or with `gaps` null: the screen's lines then run only from one real point to the next. */
export function curveOf(rows: ChartRow[], from: string, to: string, monthly: boolean): { day: string; label: string; value: number }[];
export function curveOf(rows: ChartRow[], from: string, to: string, monthly: boolean, gaps: true): { day: string; label: string; value: number | null }[];
export function curveOf(rows: ChartRow[], from: string, to: string, monthly: boolean, gaps = false) {
  const out: { day: string; label: string; value: number | null }[] = [];
  const val = (x: number | undefined) => (x == null ? (gaps ? null : 0) : round1(x));
  const v = (r: ChartRow) => r.tons ?? 0;
  if (monthly) {
    const sum = new Map<string, number>();
    const monthOf = (d: string) => { const b = toBS(d); return `${b.y}-${b.m}`; };
    for (const r of rows) if (r.day) sum.set(monthOf(r.day), (sum.get(monthOf(r.day)) ?? 0) + v(r));
    for (let m = periodDays(from, "np")[0]; m <= to && out.length < 240; m = addDays(periodDays(m, "np").slice(-1)[0], 1)) {
      const b = toBS(m);
      out.push({ day: m, label: `${BS_MONTHS_NP[b.m]} ${npNum(b.y % 1000).padStart(3, "०")}`, value: val(sum.get(`${b.y}-${b.m}`)) });
    }
    return out;
  }
  const sum = new Map<string, number>();
  for (const r of rows) if (r.day) sum.set(r.day, (sum.get(r.day) ?? 0) + v(r));
  for (let d = from; d <= to && out.length < 400; d = addDays(d, 1)) {
    const b = toBS(d);
    // The month's name on its first day (and the first point), the day number otherwise.
    const label = b.d === 1 || d === from ? `${npNum(b.d)} ${BS_MONTHS_NP[b.m]}` : npNum(b.d);
    out.push({ day: d, label, value: val(sum.get(d)) });
  }
  return out;
}

/** The charts as they go into the Excel file: the curve, then bars for every way of grouping. They are real Excel charts. */
export function excelCharts(allRows: ChartRow[], from: string, to: string, fit: boolean, what: string, groupings: Grouping[]): XChart[] {
  const rows = weighed(allRows);
  if (!rows.length) return [];
  const span = spanOf(allRows, from, to, fit);
  const out: XChart[] = [];
  const curve = curveOf(rows, span.from, span.to, span.monthly);
  if (curve.length > 1) {
    out.push({
      kind: "line", title: `${what}: net weight per ${span.monthly ? "month" : "day"} (tons)`, labelHeader: span.monthly ? "Month" : "Date (BS)", valueHeader: "Tons",
      labels: curve.map((p) => (span.monthly ? monthKey(p.day, "np") : bsKey(p.day))), values: curve.map((p) => p.value), color: INK,
    });
  }
  for (const g of groupings) {
    const all = sumsBy(rows, g.key);
    const bars = barsOf(all);
    out.push({
      kind: "bar", title: `${what}: net weight by ${g.label.toLowerCase()} (tons)`, labelHeader: g.label, valueHeader: "Tons",
      labels: bars.map((b) => b.name), values: bars.map((b) => b.value), colors: bars.map((b, i) => barColor(b.name, i)),
    });
  }
  return out;
}