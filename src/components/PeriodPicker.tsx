// Choose what a table shows: one Nepali date, one Nepali month, the last few days, or all time. Used by the Store's truck tabs.
import { BS_MONTHS_NP, monthLabel, npNum, periodDays, toBS } from "../lib/nepali";
import { addDays, dayKey } from "../shared/time";

export type Period = { kind: "day" | "month" | "7" | "30" | "90" | "all"; anchor: string };
export const defaultPeriod = (): Period => ({ kind: "7", anchor: dayKey() });

/** The first and last day keys (AD) the period covers. */
export function periodRange(p: Period): { from: string; to: string } {
  if (p.kind === "day") return { from: p.anchor, to: p.anchor };
  // All time: everything the app has loaded, including rows dated ahead.
  if (p.kind === "all") return { from: "2000-01-01", to: "9999-12-31" };
  if (p.kind === "month") {
    const days = periodDays(p.anchor, "np");
    return { from: days[0], to: days[days.length - 1] };
  }
  const today = dayKey();
  return { from: addDays(today, -(Number(p.kind) - 1)), to: today };
}

/** The first day of each Nepali month, this month first, going back two years. */
function recentMonths(): string[] {
  const out: string[] = [];
  let first = periodDays(dayKey(), "np")[0];
  for (let i = 0; i < 24; i++) {
    out.push(first);
    first = periodDays(addDays(first, -1), "np")[0];
  }
  return out;
}

const KINDS: { value: Period["kind"]; label: string }[] = [
  { value: "day", label: "A date" },
  { value: "month", label: "A month" },
  { value: "7", label: "Last 7 days" },
  { value: "30", label: "Last 30 days" },
  { value: "90", label: "Last 90 days" },
  { value: "all", label: "All time" },
];
const sel = "rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm";
const arrow = "rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40";

export default function PeriodPicker({ value, onChange }: { value: Period; onChange: (p: Period) => void }) {
  const today = dayKey();
  const months = recentMonths();
  const monthStart = periodDays(value.anchor, "np")[0];
  const pickedMonths = months.includes(monthStart) ? months : [monthStart, ...months];
  // Days of the chosen month up to today, for the date list.
  const days = periodDays(value.anchor, "np").filter((d) => d <= today);
  const step = (dir: -1 | 1) => {
    if (value.kind === "day") onChange({ ...value, anchor: addDays(value.anchor, dir) });
    else {
      const next = dir < 0 ? periodDays(addDays(monthStart, -1), "np")[0] : addDays(periodDays(value.anchor, "np").slice(-1)[0], 1);
      // Moving to another month keeps the same day number where it can.
      onChange({ ...value, anchor: next });
    }
  };
  const atEnd = value.kind === "day" ? value.anchor >= today : monthStart >= periodDays(today, "np")[0];
  const dated = value.kind === "day" || value.kind === "month";

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <select aria-label="Show" value={value.kind} onChange={(e) => onChange({ kind: e.target.value as Period["kind"], anchor: value.anchor > today ? today : value.anchor })} className={sel}>
        {KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
      </select>
      {dated ? (
        <>
          <button type="button" className={arrow} onClick={() => step(-1)} aria-label={value.kind === "day" ? "Day before" : "Month before"}>‹</button>
          <select aria-label="Month" value={monthStart} onChange={(e) => onChange({ ...value, anchor: e.target.value })} className={sel}>
            {pickedMonths.map((m) => <option key={m} value={m}>{monthLabel(m, "np")}</option>)}
          </select>
          {value.kind === "day" ? (
            <select aria-label="Date" value={value.anchor} onChange={(e) => onChange({ ...value, anchor: e.target.value })} className={sel}>
              {(days.includes(value.anchor) ? days : [value.anchor, ...days]).map((d) => {
                const b = toBS(d);
                return <option key={d} value={d}>{`${npNum(b.d)} ${BS_MONTHS_NP[b.m]}`}</option>;
              })}
            </select>
          ) : null}
          <button type="button" className={arrow} onClick={() => step(1)} disabled={atEnd} aria-label={value.kind === "day" ? "Next day" : "Next month"}>›</button>
          <button type="button" className={`${arrow} px-3`} onClick={() => onChange({ ...value, anchor: today })}>आज</button>
        </>
      ) : null}
    </div>
  );
}
