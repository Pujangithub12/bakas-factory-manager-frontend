// Charts for the Store's truck tabs: a curve per day and bars per group, for whatever rows the table shows.
// Both draw the net weight in tons. The user picks what the bars are split by, and whether the curve is for everything or one bar.
import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { BS_MONTHS_NP, fmtDay, monthLabel, npNum, periodDays, toBS } from "../lib/nepali";
import { addDays, dayKey } from "../shared/time";

/** One series per chart, so one colour: the brand's brown, made a little warmer so it does not read as grey. */
const INK = "#a8581c";
/** The bars not picked, when one is picked for the curve. */
const FADED = "#e7c9ad";
const GRID = "#e2e8f0";
const AXIS = { fontSize: 12, fill: "#64748b" };
/** Bars beyond this many fold into "Others". */
const TOP = 8;
const NONE = "(blank)";

/** `tons` is null when the truck has no weight (a row typed in by hand). `by` holds the text of each grouping, by key. */
export type ChartRow = { day: string; tons: number | null; by: Record<string, string> };
export type Grouping = { key: string; label: string };
const fmt = (n: number) => `${n.toLocaleString("en-IN", { maximumFractionDigits: 1 })} t`;
const round1 = (n: number) => Math.round(n * 10) / 10;

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <h3 className="mb-3 text-sm font-semibold text-slate-800">{title}</h3>
      {children}
    </div>
  );
}

function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { key: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <label className="flex items-center gap-2 text-sm text-slate-600">
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value as T)} className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-800">
        {options.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
      </select>
    </label>
  );
}

/**
 * `from`/`to`: the days the table covers (AD day keys), so a day with nothing still shows as zero on the curve.
 * `fit`: the period has no ends of its own (all time), so the curve runs from the first truck to today.
 * `groupings`: what the bars can be split by; the first is the default.
 * Over more than four months the curve has one point per Nepali month instead of one per day.
 */
export default function TruckCharts({ rows: allRows, from: fromAsked, to: toAsked, what, groupings, fit = false }: {
  rows: ChartRow[]; from: string; to: string; what: string; groupings: Grouping[]; fit?: boolean;
}) {
  // Only trucks with a weight are drawn; rows typed in by hand without one are counted in a note.
  const rows = useMemo(() => allRows.filter((r) => r.tons != null), [allRows]);
  const unweighed = allRows.length - rows.length;
  const [groupKey, setGroupKey] = useState(groupings[0].key);
  const group = groupings.find((g) => g.key === groupKey) ?? groupings[0];
  const [focus, setFocus] = useState(""); // "" = everything; otherwise one bar's name

  const valueOf = (r: ChartRow) => r.tons ?? 0;
  const dayList = useMemo(() => rows.map((r) => r.day).filter(Boolean).sort(), [rows]);
  const today = dayKey();
  const from = fit && dayList.length ? dayList[0] : fromAsked;
  const to = fit && dayList.length ? (dayList[dayList.length - 1] > today ? dayList[dayList.length - 1] : today) : toAsked;
  const monthly = (Date.parse(to) - Date.parse(from)) / 86_400_000 > 120;
  const nameOf = (r: ChartRow) => r.by[group.key]?.trim() || NONE;

  const all = useMemo(() => {
    const sum = new Map<string, number>();
    for (const r of rows) sum.set(nameOf(r), (sum.get(nameOf(r)) ?? 0) + valueOf(r));
    return [...sum].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, group.key]);

  const bars = useMemo(() => {
    const top = all.slice(0, TOP).map(([name, value]) => ({ name, value: round1(value) }));
    const rest = all.slice(TOP).reduce((n, [, v]) => n + v, 0);
    if (all.length > TOP) top.push({ name: `Others (${all.length - TOP})`, value: round1(rest) });
    return top;
  }, [all]);

  // A pick that no longer exists (other period, other grouping) falls back to everything.
  const picked = focus && all.some(([n]) => n === focus) ? focus : "";
  const curveRows = picked ? rows.filter((r) => nameOf(r) === picked) : rows;

  const perDay = useMemo(() => {
    const out: { day: string; label: string; value: number }[] = [];
    if (monthly) {
      // One point per Nepali month, at its first day.
      const sum = new Map<string, number>();
      const monthOf = (d: string) => { const b = toBS(d); return `${b.y}-${b.m}`; };
      for (const r of curveRows) if (r.day) sum.set(monthOf(r.day), (sum.get(monthOf(r.day)) ?? 0) + valueOf(r));
      for (let m = periodDays(from, "np")[0]; m <= to && out.length < 240; m = addDays(periodDays(m, "np").slice(-1)[0], 1)) {
        const b = toBS(m);
        out.push({ day: m, label: `${BS_MONTHS_NP[b.m]} ${npNum(b.y % 1000).padStart(3, "०")}`, value: round1(sum.get(`${b.y}-${b.m}`) ?? 0) });
      }
      return out;
    }
    const sum = new Map<string, number>();
    for (const r of curveRows) if (r.day) sum.set(r.day, (sum.get(r.day) ?? 0) + valueOf(r));
    for (let d = from; d <= to && out.length < 400; d = addDays(d, 1)) {
      const b = toBS(d);
      // The month's name on its first day (and the first point), the day number otherwise.
      const label = b.d === 1 || d === from ? `${npNum(b.d)} ${BS_MONTHS_NP[b.m]}` : npNum(b.d);
      out.push({ day: d, label, value: round1(sum.get(d) ?? 0) });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [curveRows, from, to, monthly]);

  const controls = (
    <div className="flex flex-wrap items-center gap-4 rounded-xl border border-slate-200 bg-white px-4 py-3">
      {groupings.length > 1 ? <Choice label="Bars by" value={group.key} options={groupings} onChange={(k) => { setGroupKey(k); setFocus(""); }} /> : null}
      <Choice label="Curve for" value={picked} onChange={setFocus}
        options={[{ key: "", label: "All" }, ...all.map(([n]) => ({ key: n, label: n }))]} />
      {unweighed ? <span className="text-xs text-slate-500">{unweighed} {unweighed === 1 ? "row has" : "rows have"} no net weight typed in, so {unweighed === 1 ? "it is" : "they are"} not in the charts.</span> : null}
    </div>
  );

  if (!rows.length) return <p className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500">{allRows.length ? "No net weights in this period to chart." : "Nothing to chart in this period."}</p>;
  const oneDay = from === to;
  const total = curveRows.reduce((n, r) => n + valueOf(r), 0);
  const curveTitle = `${what}: net weight per ${monthly ? "month" : "day"} (tons)${picked ? ` · ${picked}` : ""}`;

  return (
    <div className="space-y-3">
      {controls}
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title={curveTitle}>
          {oneDay ? (
            <div className="flex h-64 flex-col items-center justify-center text-center">
              <div className="font-display text-5xl font-bold text-slate-900">{fmt(round1(total))}</div>
              <div className="mt-2 text-sm text-slate-500">on {fmtDay(from, "np")}. Pick a month or several days to see the curve.</div>
            </div>
          ) : (
            <ResponsiveContainer width="100%" height={256}>
              <LineChart data={perDay} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={{ stroke: GRID }} interval="preserveStartEnd" minTickGap={16} />
                <YAxis tick={AXIS} tickLine={false} axisLine={false} width={48} />
                <Tooltip
                  cursor={{ stroke: "#94a3b8", strokeWidth: 1 }}
                  formatter={(v) => [fmt(Number(v)), picked ? `Net weight, ${picked}` : "Net weight"]}
                  labelFormatter={(_, p) => (p?.[0] ? (monthly ? monthLabel(p[0].payload.day, "np") : `${fmtDay(p[0].payload.day, "np")} (${fmtDay(p[0].payload.day, "en")})`) : "")}
                />
                <Line type="monotone" dataKey="value" stroke={INK} strokeWidth={2} isAnimationActive={false}
                  dot={perDay.length <= 31 ? { r: 3, fill: INK, stroke: "#fff", strokeWidth: 2 } : false} activeDot={{ r: 5, fill: INK, stroke: "#fff", strokeWidth: 2 }} />
              </LineChart>
            </ResponsiveContainer>
          )}
        </Panel>
        <Panel title={`${what}: net weight by ${group.label.toLowerCase()} (tons)`}>
          <ResponsiveContainer width="100%" height={Math.max(160, bars.length * 30 + 40)}>
            <BarChart data={bars} layout="vertical" margin={{ top: 0, right: 56, bottom: 0, left: 0 }} barCategoryGap={4}>
              <CartesianGrid stroke={GRID} horizontal={false} />
              <XAxis type="number" tick={AXIS} tickLine={false} axisLine={false} />
              <YAxis type="category" dataKey="name" tick={AXIS} tickLine={false} axisLine={false} width={160} interval={0}
                tickFormatter={(v: string) => (v.length > 24 ? `${v.slice(0, 23).trimEnd()}…` : v)} />
              <Tooltip cursor={{ fill: "#f1f5f9" }} formatter={(v) => [fmt(Number(v)), "Net weight"]} labelFormatter={(n) => String(n)} />
              <Bar dataKey="value" radius={[0, 4, 4, 0]} maxBarSize={22} isAnimationActive={false} cursor="pointer"
                onClick={(d: { name?: string }) => { const n = d?.name ?? ""; if (!n.startsWith("Others (")) setFocus(picked === n ? "" : n); }}
                label={{ position: "right", fill: "#334155", fontSize: 12, formatter: (v: unknown) => Number(v).toLocaleString("en-IN", { maximumFractionDigits: 1 }) }}>
                {bars.map((b) => <Cell key={b.name} fill={!picked || b.name === picked ? INK : FADED} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
          <p className="mt-1 text-xs text-slate-500">Click a bar to draw only that one on the curve; click it again for all.</p>
        </Panel>
      </div>
    </div>
  );
}
