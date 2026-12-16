// Charts for the Store's truck tabs: lines per day, bars and a pie per group, for whatever rows the table shows.
// All draw the net weight in tons. The user picks what the groups are (party, material, vehicle ...) and which of them
// get a line: several at once, each in its group's colour, the same colour as its bar and its slice.
import { useEffect, useMemo, useRef, useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { fmtDay, monthLabel } from "../lib/nepali";
import { GREY, NONE, PALETTE, TOP, curveOf, round1, spanOf, sumsBy, weighed, type ChartRow, type Grouping } from "../lib/chartData";

const GRID = "#e2e8f0";
const AXIS = { fontSize: 12, fill: "#64748b" };
const TOTAL = "__total";
/** The total line is dark grey: the brand brown is too close to the orange of a group. */
const TOTAL_INK = "#334155";

export type { ChartRow, Grouping };
const fmt = (n: number) => `${n.toLocaleString("en-IN", { maximumFractionDigits: 1 })} t`;
/** Past the first eight, groups get lighter shades of the same colours (and dashed lines), so every name keeps its own entry. */
const TINTS = ["#81c784", "#93c5fd", "#fdba74", "#c4b5fd", "#67e8f9", "#fda4af", "#fde047", "#f9a8d4"];
const short = (v: string, n = 24) => (v.length > n ? `${v.slice(0, n - 1).trimEnd()}…` : v);

function Panel({ title, children, className = "" }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={`rounded-xl border border-slate-200 bg-white p-4 ${className}`}>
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

/** A slice's tons, just outside it. Slices under 3% get none, so the labels do not run into each other. */
function sliceLabel({ cx, cy, midAngle, outerRadius, value, percent }: { cx?: number; cy?: number; midAngle?: number; outerRadius?: number; value?: number; percent?: number }) {
  if (cx == null || cy == null || midAngle == null || outerRadius == null || (percent ?? 0) < 0.03) return null;
  const a = (-midAngle * Math.PI) / 180;
  const x = cx + (outerRadius + 10) * Math.cos(a);
  const y = cy + (outerRadius + 10) * Math.sin(a);
  return (
    <text x={x} y={y} fill="#334155" fontSize={13} textAnchor={x > cx ? "start" : "end"} dominantBaseline="central">
      {Number(value).toLocaleString("en-IN", { maximumFractionDigits: 1 })}
    </text>
  );
}

/** One drawn line in the key above the chart: its colour and its name. */
function Key({ label, color, dashed }: { label: string; color: string; dashed?: boolean }) {
  return (
    <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-700" title={label}>
      <span className="inline-block h-0.5 w-4" style={{ borderTop: `2px ${dashed ? "dashed" : "solid"} ${color}` }} />
      {short(label, 28)}
    </span>
  );
}

/** A dropdown of tick boxes: which groups get a line. */
function LinePicker({ label, items, on, onChange }: {
  label: string; items: { key: string; label: string; color: string; tons?: number }[]; on: string[]; onChange: (keys: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  const groups = items.filter((i) => i.key !== TOTAL);
  const shown = groups.filter((i) => on.includes(i.key)).length;
  const flip = (k: string, yes: boolean) => onChange(yes ? [...on.filter((x) => x !== k), k] : on.filter((x) => x !== k));
  return (
    <div ref={box} className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label={`Choose ${label.toLowerCase()} lines`}
        className="flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-800 hover:bg-slate-50">
        {label}: {shown === groups.length ? "all" : shown === 0 ? "none" : `${shown} of ${groups.length}`}{on.includes(TOTAL) ? " + total" : ""}
        <span aria-hidden className="text-slate-500">▾</span>
      </button>
      {open ? (
        <div className="absolute left-0 z-20 mt-1 w-80 rounded-xl border border-slate-200 bg-white p-2 shadow-lg">
          <div className="mb-1 flex gap-3 border-b border-slate-100 px-2 pb-2 text-xs font-semibold">
            <button type="button" className="text-brand-700 hover:underline" onClick={() => onChange([...on.filter((k) => k === TOTAL), ...groups.map((g) => g.key)])}>Select all</button>
            <button type="button" className="text-slate-500 hover:underline" onClick={() => onChange(on.filter((k) => k === TOTAL))}>Clear</button>
          </div>
          <ul className="max-h-72 overflow-y-auto">
            {items.map((i) => (
              <li key={i.key}>
                <label className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-slate-50">
                  <input type="checkbox" className="h-4 w-4 accent-brand-700" checked={on.includes(i.key)} onChange={(e) => flip(i.key, e.target.checked)} />
                  <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: i.color }} />
                  <span className="min-w-0 flex-1 truncate" title={i.label}>{i.label}</span>
                  {i.tons != null ? <span className="tabular-nums text-xs text-slate-500">{fmt(i.tons)}</span> : null}
                </label>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/**
 * `from`/`to`: the days the table covers (AD day keys), so a day with nothing still shows as zero on the lines.
 * `fit`: the period has no ends of its own (all time), so the lines run from the first truck to today.
 * `groupings`: what the groups can be; the first is the default.
 * Over more than four months the lines have one point per Nepali month instead of one per day.
 */
export default function TruckCharts({ rows: allRows, from: fromAsked, to: toAsked, what, groupings, fit = false }: {
  rows: ChartRow[]; from: string; to: string; what: string; groupings: Grouping[]; fit?: boolean;
}) {
  // Only trucks with a weight are drawn; rows typed in by hand without one are counted in a note.
  const rows = useMemo(() => weighed(allRows), [allRows]);
  const unweighed = allRows.length - rows.length;
  const [groupKey, setGroupKey] = useState(groupings[0].key);
  const group = groupings.find((g) => g.key === groupKey) ?? groupings[0];
  // The groups the user switched on (names, or TOTAL). null: not chosen yet, so the biggest eight are shown.
  const [chosen, setChosen] = useState<string[] | null>(null);
  // Full screen: the browser's own, for the charts box only. Esc (or the button) leaves it.
  const wrap = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  useEffect(() => {
    const on = () => setFull(document.fullscreenElement === wrap.current && wrap.current != null);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);
  const flipFull = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void wrap.current?.requestFullscreen?.().catch(() => undefined);
  };

  const { from, to, monthly } = useMemo(() => spanOf(allRows, fromAsked, toAsked, fit), [allRows, fromAsked, toAsked, fit]);

  const all = useMemo(() => sumsBy(rows, group.key), [rows, group.key]);
  // Every group by its own name, biggest first: nothing is folded into "Others".
  const bars = useMemo(() => all.map(([name, value]) => ({ name, value: round1(value) })), [all]);
  const grand = all.reduce((n, [, v]) => n + v, 0);

  // A group's colour follows its place in the size order, so its line, bar and slice match.
  const rank = (name: string) => all.findIndex(([n]) => n === name);
  const colorOf = (name: string) => { const i = rank(name); return name === NONE || i < 0 ? GREY : i < TOP ? PALETTE[i % PALETTE.length] : TINTS[(i - TOP) % TINTS.length]; };
  const dashedOf = (name: string) => name === NONE || rank(name) >= TOP;
  const barOf = (r: ChartRow) => r.by[group.key]?.trim() || NONE;

  // Picks that no longer exist (other period, other grouping) are dropped; if none of them is left, the default comes back.
  // Clearing them all on purpose draws nothing.
  const names = bars.map((b) => b.name);
  const kept = (chosen ?? []).filter((n) => n === TOTAL || names.includes(n));
  const lines = chosen == null || (chosen.length > 0 && kept.length === 0) ? names.slice(0, TOP) : kept;

  // One point per day (or month), with one value per line: s0, s1 ... in the order of `lines`.
  const points = useMemo(() => {
    const curves = lines.map((n) => curveOf(n === TOTAL ? rows : rows.filter((r) => barOf(r) === n), from, to, monthly, true));
    return (curves[0] ?? []).map((p, i) => {
      const o: Record<string, string | number | null> = { day: p.day, label: p.label };
      curves.forEach((c, k) => { o[`s${k}`] = c[i].value; });
      return o;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, from, to, monthly, lines.join("\u0000"), group.key, bars]);

  const lineColor = (n: string) => (n === TOTAL ? TOTAL_INK : colorOf(n));
  const lineName = (n: string) => (n === TOTAL ? "Total" : n);

  if (!rows.length) return <p className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500">{allRows.length ? "No net weights in this period to chart." : "Nothing to chart in this period."}</p>;
  const oneDay = from === to;
  // The bars and the slices are the groups chosen in the list, the same as the lines; shares are of those only.
  const picked = bars.filter((b) => lines.includes(b.name));
  const shownTotal = picked.reduce((n, b) => n + b.value, 0);
  const pct = (v: number) => (shownTotal ? `${Math.round((v / shownTotal) * 1000) / 10}%` : "");
  const nonePicked = <div className="flex h-40 items-center justify-center text-sm text-slate-500">None chosen. Tick some in the {group.label.toLowerCase()} list above.</div>;

  return (
    <div ref={wrap} className={`space-y-3 ${full ? "overflow-y-auto bg-slate-100 p-6" : ""}`}>
      <div className="flex flex-wrap items-center gap-4 rounded-xl border border-slate-200 bg-white px-4 py-3">
        {groupings.length > 1 ? <Choice label="Group by" value={group.key} options={groupings} onChange={(k) => { setGroupKey(k); setChosen(null); }} /> : null}
        <LinePicker label={group.label} on={lines} onChange={setChosen}
          items={[{ key: TOTAL, label: "Total (everything together)", color: TOTAL_INK, tons: round1(grand) }, ...bars.map((b) => ({ key: b.name, label: b.name, color: colorOf(b.name), tons: b.value }))]} />
        <button type="button" onClick={flipFull} className="order-last ml-auto flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50">
          <span aria-hidden>{full ? "⤡" : "⤢"}</span>{full ? "Exit full screen" : "Full screen"}
        </button>
        {unweighed ? <span className="text-xs text-slate-500">{unweighed} {unweighed === 1 ? "row has" : "rows have"} no net weight typed in, so {unweighed === 1 ? "it is" : "they are"} not in the charts.</span> : null}
      </div>

      <Panel title={`${what}: net weight per ${monthly ? "month" : "day"} (tons), by ${group.label.toLowerCase()}`}>
        <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1">
          {lines.map((n) => <Key key={n} label={lineName(n)} color={lineColor(n)} dashed={n !== TOTAL && dashedOf(n)} />)}
        </div>
        {!oneDay && !lines.length ? (
          <div className="flex h-64 items-center justify-center text-sm text-slate-500">No lines chosen. Tick some in the {group.label.toLowerCase()} list above.</div>
        ) : oneDay ? (
          <div className="flex h-64 flex-col items-center justify-center text-center">
            <div className="font-display text-5xl font-bold text-slate-900">{fmt(round1(grand))}</div>
            <div className="mt-2 text-sm text-slate-500">on {fmtDay(from, "np")}. Pick a month or several days to see the lines.</div>
          </div>
        ) : (
          <ResponsiveContainer width="100%" height={full ? Math.max(300, Math.round(window.innerHeight * 0.45)) : 300}>
            <LineChart data={points} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={{ stroke: GRID }} interval="preserveStartEnd" minTickGap={16} />
              <YAxis tick={AXIS} tickLine={false} axisLine={false} width={48} />
              <Tooltip
                cursor={{ stroke: "#94a3b8", strokeWidth: 1 }}
                itemSorter={(it) => -Number(it.value ?? 0)}
                formatter={(v, key) => [fmt(Number(v)), lineName(lines[Number(String(key).slice(1))] ?? "")]}
                labelFormatter={(_, p) => (p?.[0] ? (monthly ? monthLabel(p[0].payload.day, "np") : `${fmtDay(p[0].payload.day, "np")} (${fmtDay(p[0].payload.day, "en")})`) : "")}
              />
              {lines.map((n, k) => {
                const c = lineColor(n);
                return (
                  <Line key={n} type="monotone" dataKey={`s${k}`} name={`s${k}`} stroke={c} strokeWidth={2} isAnimationActive={false} connectNulls
                    strokeDasharray={n !== TOTAL && dashedOf(n) ? "5 4" : undefined}
                    dot={points.filter((p) => p[`s${k}`] != null).length <= 40 ? { r: 3, fill: c, stroke: "#fff", strokeWidth: 2 } : false} activeDot={{ r: 5, fill: c, stroke: "#fff", strokeWidth: 2 }} />
                );
              })}
            </LineChart>
          </ResponsiveContainer>
        )}
        <p className="mt-1 text-xs text-slate-500">Choose what is shown in the list next to "Group by": the lines, the bars and the pie follow it.</p>
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title={`${what}: net weight by ${group.label.toLowerCase()} (tons)`}>
          {picked.length ? (
            <ResponsiveContainer width="100%" height={Math.max(160, picked.length * 30 + 40)}>
              <BarChart data={picked} layout="vertical" margin={{ top: 0, right: 56, bottom: 0, left: 0 }} barCategoryGap={4}>
                <CartesianGrid stroke={GRID} horizontal={false} />
                <XAxis type="number" tick={AXIS} tickLine={false} axisLine={false} />
                <YAxis type="category" dataKey="name" tick={AXIS} tickLine={false} axisLine={false} width={160} interval={0} tickFormatter={(v: string) => short(v)} />
                <Tooltip cursor={{ fill: "#f1f5f9" }} formatter={(v) => [`${fmt(Number(v))} · ${pct(Number(v))}`, "Net weight"]} labelFormatter={(n) => String(n)} />
                <Bar dataKey="value" radius={[0, 4, 4, 0]} maxBarSize={22} isAnimationActive={false}
                  label={{ position: "right", fill: "#334155", fontSize: 12, formatter: (v: unknown) => Number(v).toLocaleString("en-IN", { maximumFractionDigits: 1 }) }}>
                  {picked.map((b) => <Cell key={b.name} fill={colorOf(b.name)} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          ) : nonePicked}
        </Panel>

        <Panel title={`${what}: share by ${group.label.toLowerCase()}`}>
          {picked.length ? (
            <div className="flex flex-col gap-2">
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={picked} dataKey="value" nameKey="name" outerRadius="72%" startAngle={90} endAngle={-270} stroke="#fff" strokeWidth={2} labelLine={false} label={sliceLabel} isAnimationActive={false}>
                      {picked.map((b) => <Cell key={b.name} fill={colorOf(b.name)} />)}
                    </Pie>
                    <Tooltip formatter={(v, n) => [`${fmt(Number(v))} · ${pct(Number(v))}`, String(n)]} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <ul className="grid w-full gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                {picked.map((b) => (
                  <li key={b.name} className="flex items-center gap-2 px-1 py-0.5">
                    <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: colorOf(b.name) }} />
                    <span className="min-w-0 flex-1 truncate text-slate-700" title={b.name}>{b.name}</span>
                    <span className="tabular-nums text-slate-900">{pct(b.value)}</span>
                    <span className="w-16 text-right tabular-nums text-slate-500">{fmt(b.value)}</span>
                  </li>
                ))}
              </ul>
              {picked.length < bars.length ? <p className="text-xs text-slate-500">Shares are of the {picked.length} chosen, {fmt(round1(shownTotal))} in all.</p> : null}
            </div>
          ) : nonePicked}
          {picked.length < bars.length ? <p className="mt-2 text-xs text-slate-500">{bars.length - picked.length} more not shown: tick them in the {group.label.toLowerCase()} list above.</p> : null}
        </Panel>
      </div>
    </div>
  );
}
