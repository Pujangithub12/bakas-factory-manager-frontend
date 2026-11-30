import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useData } from "../lib/data";
import { useAuth } from "../lib/auth";
import { newId, push } from "../lib/api";
import { cls } from "../lib/util";
import { Badge, Button, ErrorText, Field, Modal, PageHeader, Select, useRun } from "../components/ui";
import { batchCode, batchMaterial, batchTickets, briquetteKg, fieldsFor, num, pelletKg, personName, stageRunMs, sumNet } from "../shared/rules";
import { DAY, HOUR, MIN, addDays, dayKey, fmtDateTime, fmtDuration, fmtTime, nptClock, clockToDate, shiftWindow, type Row } from "../shared/time";
import { WEEK_NP, fmtDay, useDateMode } from "../lib/nepali";
import type { Data } from "../shared/types";

const NPT_MS = (5 * 60 + 45) * MIN;
const CAP = 400;
const WEEK = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** Lines that hold words, not numbers (as on the phone). */
const TEXT_KEYS = ["feedMat", "feedRatio", "fuel"];
/** Used when no shifts are set up, the same as the phone. */
const DEFAULT_SHIFTS: Row[] = [
  { id: null, name: "Day", starts: "1970-01-01T06:00:00Z", ends: "1970-01-01T18:00:00Z" },
  { id: null, name: "Night", starts: "1970-01-01T18:00:00Z", ends: "1970-01-01T06:00:00Z" },
];

const ms = (v: any) => new Date(v).getTime();
const overlap = (a: number, b: number, c: number, d: number) => Math.max(0, Math.min(b, d) - Math.max(a, c));
const tons = (kg: number, digits = 2) => `${(kg / 1000).toFixed(digits)} t`;
const todMinutes = (v: any) => { const d = new Date(v); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const shiftsOf = (D: Data) => (D.shift.length ? D.shift : DEFAULT_SHIFTS);
const shiftKey = (s: Row, i: number) => String(s.id ?? `default-${i}`);
const clock = (mins: number) => `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
/** A typed HH:MM near a moment (within 12 hours either side). */
function clockNear(hhmm: string, near: number): Date | null {
  const d = clockToDate(hhmm, new Date(near));
  if (!d) return null;
  return d.getTime() < near - 12 * HOUR ? new Date(d.getTime() + DAY) : d;
}

/** The real start and end of a shift on a production day (06:00 to 06:00 Nepal time). */
function windowOn(day: string, shift: Row): { start: Date; end: Date } {
  const s = todMinutes(shift.starts);
  const e = todMinutes(shift.ends);
  // A shift starting before 06:00 belongs to the production day that began the evening before.
  const startMs = Date.parse(`${day}T00:00:00Z`) + s * MIN - NPT_MS + (s < 6 * 60 ? DAY : 0);
  const len = (e <= s ? e + 1440 - s : e - s) * MIN;
  return { start: new Date(startMs), end: new Date(startMs + len) };
}

/** Tons fed per running hour at a stage, learned from finished yard batches (as for the yard's used %). */
function learnedKgPerMs(D: Data, stage: string, now: number): number | null {
  let kg = 0;
  let runMs = 0;
  for (const f of D.yard_batch) {
    if (!f.started_at || !f.finished_at || batchMaterial(D, f)?.feed_stage !== stage) continue;
    kg += sumNet(batchTickets(D, f.id));
    runMs += stageRunMs(D, stage, ms(f.started_at), ms(f.finished_at), now);
  }
  return kg > 0 && runMs > 0 ? kg / runMs : null;
}

const show = (v: any, unit?: string | null) => (v === "" || v == null ? "" : `${v}${unit ? ` ${unit}` : ""}`);

type Edit = { reading: Row | null; field: Row; slotStart: number; from: number; to: number };

/** The paper log sheet for one machine and one shift: header, hourly readings, stops and totals. Owner and Manager correct readings. */
export default function LogSheets() {
  const { D, needDays, loadedDays, patch } = useData();
  const { session } = useAuth();
  const me = session!.person.id;
  const canCorrect = session!.roles.some((r) => r === "Owner" || r === "Manager");
  const [mode, setMode] = useDateMode();
  const nowMs = Date.now();

  const shifts = shiftsOf(D);
  const current = shiftWindow(D.shift);
  const [day, setDay] = useState(() => (current ? dayKey(current.start) : dayKey()));
  const [shiftId, setShiftId] = useState<string>("");
  const machines = useMemo(() => [...D.machine].sort((a, b) => String(a.tag).localeCompare(String(b.tag))), [D.machine]);
  const [machineId, setMachineId] = useState<string>("");
  const [edit, setEdit] = useState<Edit | null>(null);

  // Defaults once the lists arrive: the shift running now, and the first machine with a log sheet.
  const curIdx = current ? shifts.findIndex((s) => s === current.shift || (s.id ? s.id === current.shift.id : s.name === current.shift.name)) : 0;
  const shiftIdx = Math.max(0, shifts.findIndex((s, i) => shiftKey(s, i) === shiftId));
  const effShiftIdx = shiftId ? shiftIdx : Math.max(0, curIdx);
  const shift = shifts[effShiftIdx];
  const m = machines.find((x) => x.id === machineId)
    ?? machines.find((x) => fieldsFor(D, x.stage, "reading").length > 0 || x.stage === "briquette")
    ?? machines[0];

  const today = dayKey();
  const oldest = addDays(today, -(CAP - 2));
  const ago = Math.round((Date.parse(today) - Date.parse(day)) / DAY);
  const need = Math.min(CAP, ago + 2);
  useEffect(() => needDays(need), [need, needDays]);
  const loaded = ago <= 1 || loadedDays >= need;

  const { start: from, end: to } = shift ? windowOn(day, shift) : { start: new Date(), end: new Date() };
  const fromMs = from.getTime();
  const toMs = to.getTime();
  const upto = new Date(Math.min(toMs, nowMs));
  const future = fromMs > nowMs;

  const sheet = useMemo(() => {
    if (!m) return null;
    const runs = D.machine_run
      .filter((r) => r.machine_id === m.id && overlap(ms(r.started_at), r.stopped_at ? ms(r.stopped_at) : nowMs, fromMs, toMs) > 0)
      .sort((a, b) => String(a.started_at).localeCompare(String(b.started_at)));
    const runMs = runs.reduce((n, r) => n + overlap(ms(r.started_at), r.stopped_at ? ms(r.stopped_at) : nowMs, fromMs, toMs), 0);
    const runIds = new Set(runs.map((r) => r.id as string));
    const operators = [...new Set(runs.map((r) => r.operator_id as string))];
    const helpers = [...new Set(D.run_helper.filter((h) => runIds.has(h.run_id)).map((h) => h.person_id as string))].filter((p) => !operators.includes(p));
    const inCharge = D.shift_in_charge.find((s) => ms(s.shift_start) === fromMs)?.person_id as string | undefined;
    const readings = D.log_reading
      .filter((r) => r.machine_id === m.id && ms(r.at) >= fromMs && ms(r.at) < toMs)
      .sort((a, b) => String(a.at).localeCompare(String(b.at)));
    const breakdowns = D.downtime
      .filter((d) => d.machine_id === m.id && overlap(ms(d.started_at), d.ended_at ? ms(d.ended_at) : nowMs, fromMs, toMs) > 0)
      .sort((a, b) => String(a.started_at).localeCompare(String(b.started_at)));
    const downMs = breakdowns.reduce((n, d) => n + overlap(ms(d.started_at), d.ended_at ? ms(d.ended_at) : nowMs, fromMs, toMs), 0);
    const stops = runs.filter((r) => r.stopped_at && ms(r.stopped_at) >= fromMs && ms(r.stopped_at) < toMs);

    const prodKg = m.stage === "pellet" ? pelletKg(D, from, upto)
      : m.stage === "briquette" ? briquetteKg(D, from, upto, m.id)
      : pelletKg(D, from, upto) + D.machine.filter((x) => x.stage === "briquette").reduce((n, x) => n + briquetteKg(D, from, upto, x.id), 0);
    const bags = m.stage === "pellet" ? D.bag_count.filter((b) => b.period_to && ms(b.period_to) >= fromMs && ms(b.period_to) < upto.getTime()).reduce((n, b) => n + num(b.bags), 0) : null;

    // Raw material: the yard batches being fed to this machine's stage during the shift.
    const feeding = D.yard_batch
      .filter((b) => b.started_at && ms(b.started_at) < toMs && (!b.finished_at || ms(b.finished_at) > fromMs) && batchMaterial(D, b)?.feed_stage === m.stage)
      .sort((a, b) => String(a.started_at).localeCompare(String(b.started_at)));
    const isFeedStage = D.material.some((x) => x.feed_stage === m.stage);
    const rate = feeding.length ? learnedKgPerMs(D, m.stage, nowMs) : null;
    const feedKg = rate != null ? rate * runMs : null;

    return { runs, runMs, operators, helpers, inCharge, readings, breakdowns, downMs, stops, prodKg, bags, feeding, isFeedStage, feedKg };
  }, [D, m, fromMs, toMs, nowMs]);

  // The sheet's columns: the machine's reading lines in their set order. Briquettes always have the 1-minute weight.
  const fields = useMemo(() => {
    if (!m) return [];
    const base = fieldsFor(D, m.stage, "reading");
    return m.stage === "briquette" && !base.some((f) => f.field_key === "oneMin")
      ? [{ id: "_oneMin", field_key: "oneMin", label: "1-minute weight", unit: "kg" } as Row, ...base]
      : base;
  }, [D, m]);

  // One row per hour of the shift; a second reading in the same hour gets its own row.
  const rows = useMemo(() => {
    const out: { slotStart: number; reading: Row | null }[] = [];
    if (!sheet) return out;
    const hours = Math.max(1, Math.ceil((toMs - fromMs) / HOUR));
    for (let h = 0; h < hours; h++) {
      const a = fromMs + h * HOUR;
      const inSlot = sheet.readings.filter((r) => ms(r.at) >= a && ms(r.at) < a + HOUR);
      if (inSlot.length) inSlot.forEach((r) => out.push({ slotStart: a, reading: r }));
      else out.push({ slotStart: a, reading: null });
    }
    return out;
  }, [sheet, fromMs, toMs]);

  const step = (n: number) => { setEdit(null); setDay(addDays(day, n)); };
  const lastRun = sheet?.runs[sheet.runs.length - 1];
  const startLabel = sheet?.runs.length ? fmtTime(new Date(Math.max(ms(sheet.runs[0].started_at), fromMs))) : "-";
  const endLabel = !lastRun ? "-" : !lastRun.stopped_at ? "Running" : ms(lastRun.stopped_at) <= toMs ? fmtTime(lastRun.stopped_at) : fmtTime(to);
  const runCovers = (t: number) => sheet?.runs.find((r) => ms(r.started_at) <= t + HOUR && (r.stopped_at ? ms(r.stopped_at) : nowMs) > t);
  const weekday = (mode === "np" ? WEEK_NP : WEEK)[new Date(`${day}T00:00:00Z`).getUTCDay()];
  const navBtn = "grid h-9 w-9 place-items-center rounded-full text-xl text-brand-700 hover:bg-slate-100 disabled:opacity-30";

  return (
    <div>
      <div className="no-print">
        <PageHeader title="Log sheets" sub={canCorrect ? "The paper log sheet, filled in from the phones. Click a reading to correct it." : "The paper log sheet, filled in from the phones."}>
          <div role="group" aria-label="Date style" className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 text-sm">
            {(["en", "np"] as const).map((k) => (
              <button key={k} aria-pressed={mode === k} onClick={() => setMode(k)} className={cls("rounded-md px-3 py-1.5 font-semibold", mode === k ? "bg-brand-700 text-white" : "text-slate-600 hover:bg-slate-50")}>
                {k === "en" ? "English date" : "नेपाली मिति"}
              </button>
            ))}
          </div>
          <Button kind="ghost" onClick={() => window.print()} disabled={!sheet || sheet.runs.length === 0}>Print</Button>
        </PageHeader>

        <div className="mb-5 flex flex-wrap items-end gap-3">
          <div className="inline-flex items-center gap-1 rounded-xl border border-slate-300 bg-white px-1 py-0.5">
            <button aria-label="Previous day" className={navBtn} disabled={day <= oldest} onClick={() => step(-1)}>‹</button>
            <span className="min-w-44 text-center text-sm font-semibold text-slate-900">{weekday} · {fmtDay(day, mode)}</span>
            <button aria-label="Next day" className={navBtn} disabled={day >= today} onClick={() => step(1)}>›</button>
            {day < today ? <button className="px-2 text-xs font-semibold text-brand-700 hover:underline" onClick={() => { setEdit(null); setDay(today); }}>Today</button> : null}
          </div>
          <div className="inline-flex rounded-xl bg-slate-100 p-1">
            {shifts.map((s, i) => (
              <button key={shiftKey(s, i)} aria-pressed={i === effShiftIdx} onClick={() => setShiftId(shiftKey(s, i))}
                className={cls("rounded-lg px-4 py-1.5 text-sm font-semibold", i === effShiftIdx ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900")}>
                {s.name} <span className="font-normal text-slate-500">{clock(todMinutes(s.starts))}</span>
              </button>
            ))}
          </div>
          <div className="w-64">
            <Select value={m?.id ?? ""} onChange={(v) => { setEdit(null); setMachineId(v); }} placeholder="Choose a machine"
              options={machines.map((x) => ({ value: x.id, label: `${x.tag} · ${x.name}` }))} />
          </div>
        </div>
      </div>

      {!m ? <Empty text="No machines are set up yet. Add them in Setup." />
        : !loaded ? <Empty text="Loading the older days..." />
        : future ? <Empty text="This shift has not started yet." />
        : !sheet || sheet.runs.length === 0 ? (
          <Empty text={`The ${m.name} (${m.tag}) did not run in the ${shift?.name ?? ""} shift on ${fmtDay(day, mode)}.`} />
        ) : (
          <div className="rounded-2xl border border-slate-300 bg-white p-6 print:rounded-none print:border-0 print:p-0">
            {/* Header, as on the paper form */}
            <div className="flex flex-wrap items-start justify-between gap-3 border-b-2 border-slate-800 pb-3">
              <div>
                <div className="text-xs font-semibold uppercase tracking-widest text-slate-500">Log sheet</div>
                <h2 className="text-2xl font-bold text-slate-900">{m.name} <span className="text-slate-500">· {m.tag}</span></h2>
              </div>
              <div className="text-right text-sm">
                <div className="font-semibold text-slate-900">{weekday} · {fmtDay(day, mode)}</div>
                <div className="text-slate-600">{shift?.name} shift · {fmtTime(from)}-{fmtTime(to)}</div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-x-6 gap-y-3 border-b border-slate-300 py-3 sm:grid-cols-4 print:grid-cols-4">
              <Kv label="In-charge" value={sheet.inCharge ? personName(D, sheet.inCharge) : "Not set"} />
              <Kv label={sheet.operators.length > 1 ? "Operators" : "Operator"} value={sheet.operators.map((p) => personName(D, p)).join(", ") || "-"} />
              <Kv label="Helpers" value={sheet.helpers.map((p) => personName(D, p)).join(", ") || "-"} />
              <Kv label="Start - End" value={`${startLabel} - ${endLabel}`} />
            </div>

            {/* Hourly readings */}
            <h3 className="mb-2 mt-4 text-sm font-bold uppercase tracking-wide text-slate-700">Hourly readings · {sheet.readings.length}</h3>
            {fields.length === 0 ? (
              <p className="text-sm text-slate-500">This machine has no reading lines. Start, stop and problems are all that is recorded for it. Lines are set in Setup.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr className="bg-slate-50 text-left text-xs text-slate-600">
                      <th className="border border-slate-300 px-2 py-1.5 font-semibold">Time</th>
                      {fields.map((f) => (
                        <th key={f.id} className="border border-slate-300 px-2 py-1.5 font-semibold">{f.label}{f.unit ? <span className="font-normal text-slate-400"> ({f.unit})</span> : null}</th>
                      ))}
                      {m.stage === "briquette" ? <th className="border border-slate-300 px-2 py-1.5 font-semibold">t/h</th> : null}
                      <th className="border border-slate-300 px-2 py-1.5 font-semibold">By</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(({ slotStart, reading: r }, i) => {
                      const covered = !!r || !!runCovers(slotStart);
                      const clickable = canCorrect && covered && slotStart <= nowMs;
                      return (
                        <tr key={r?.id ?? `slot-${i}`} className={cls(!r && "text-slate-400", !covered && "bg-slate-50/60")}>
                          <td className="border border-slate-300 px-2 py-1 font-semibold tabular-nums text-slate-900">{r ? fmtTime(r.at) : <span className="font-normal text-slate-400">{fmtTime(slotStart)}</span>}</td>
                          {fields.map((f) => {
                            const v = r ? (f.field_key === "oneMin" && r.vals?.oneMin == null ? r.one_min_kg : r.vals?.[f.field_key]) : null;
                            const text = show(v);
                            return (
                              <td key={f.id} className="border border-slate-300 p-0 tabular-nums">
                                {clickable ? (
                                  <button onClick={() => setEdit({ reading: r, field: f, slotStart, from: fromMs, to: toMs })} title={r ? "Correct this value" : "Add a missing reading"}
                                    className="block h-full min-h-7 w-full px-2 py-1 text-left hover:bg-brand-100 print:hover:bg-transparent">
                                    {text || <span className="no-print text-slate-300">+</span>}
                                  </button>
                                ) : <span className="block min-h-7 px-2 py-1">{text}</span>}
                              </td>
                            );
                          })}
                          {m.stage === "briquette" ? <td className="border border-slate-300 px-2 py-1 tabular-nums">{r && num(r.one_min_kg) > 0 ? (num(r.one_min_kg) * 0.06).toFixed(2) : ""}</td> : null}
                          <td className="border border-slate-300 px-2 py-1 text-xs text-slate-600">{r ? personName(D, r.by) : covered ? <span className="text-amber-700">Missing</span> : <span className="text-slate-400">Not running</span>}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Breakdowns and stops */}
            <div className="mt-5 grid gap-5 sm:grid-cols-2 print:grid-cols-2">
              <div>
                <h3 className="mb-2 text-sm font-bold uppercase tracking-wide text-slate-700">Breakdowns</h3>
                {sheet.breakdowns.length === 0 ? <p className="text-sm text-slate-500">None this shift.</p> : (
                  <ul className="divide-y divide-slate-200 text-sm">
                    {sheet.breakdowns.map((d) => (
                      <li key={d.id} className="flex flex-wrap items-baseline gap-x-3 py-1.5">
                        <span className="font-semibold tabular-nums">{fmtTime(d.started_at)}-{d.ended_at ? fmtTime(d.ended_at) : "now"}</span>
                        <span className="text-slate-700">{D.stop_reason.find((s) => s.id === d.stop_reason_id)?.name ?? "Stopped"}{d.notes ? ` · ${d.notes}` : ""}</span>
                        <span className="ml-auto text-slate-500">{fmtDuration((d.ended_at ? ms(d.ended_at) : nowMs) - ms(d.started_at))}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div>
                <h3 className="mb-2 text-sm font-bold uppercase tracking-wide text-slate-700">Runs and stops</h3>
                <ul className="divide-y divide-slate-200 text-sm">
                  {sheet.runs.map((r) => (
                    <li key={r.id} className="flex flex-wrap items-baseline gap-x-3 py-1.5">
                      <span className="font-semibold tabular-nums">{fmtTime(r.started_at)}-{r.stopped_at ? fmtTime(r.stopped_at) : "running"}</span>
                      <span className="text-slate-700">{personName(D, r.operator_id)}</span>
                      {r.stopped_at && sheet.stops.includes(r) ? <span className="text-slate-500">{D.stop_reason.find((s) => s.id === r.stop_reason_id)?.name ?? ""}{r.notes ? ` · ${r.notes}` : ""}</span> : null}
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            {/* Totals */}
            <h3 className="mb-2 mt-5 text-sm font-bold uppercase tracking-wide text-slate-700">Totals</h3>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 print:grid-cols-4">
              <Total label="Run hours" value={`${(sheet.runMs / HOUR).toFixed(1)} h`} />
              <Total label="Downtime" value={sheet.downMs > 0 ? fmtDuration(sheet.downMs) : "None"} />
              <Total label={m.stage === "pellet" ? "Pellets made" : m.stage === "briquette" ? "Briquettes made" : "Factory output"}
                value={tons(sheet.prodKg)} sub={sheet.bags != null ? `${sheet.bags} bags` : m.stage !== "briquette" && m.stage !== "pellet" ? "Pellets and briquettes" : undefined} />
              <Total label="Average" value={sheet.runMs > 0 ? `${(sheet.prodKg / 1000 / (sheet.runMs / HOUR)).toFixed(2)} t/h` : "-"} />
            </div>

            <h3 className="mb-2 mt-5 text-sm font-bold uppercase tracking-wide text-slate-700">In-feed raw material</h3>
            {!sheet.isFeedStage ? <p className="text-sm text-slate-500">This machine is not fed straight from a yard.</p>
              : sheet.feeding.length === 0 ? <p className="text-sm text-slate-500">No yard was marked in use for this machine during the shift.</p>
              : (
                <div className="text-sm">
                  <ul className="divide-y divide-slate-200">
                    {sheet.feeding.map((b) => {
                      const raw = sumNet(batchTickets(D, b.id).filter((t) => t.second_kg != null));
                      return (
                        <li key={b.id} className="flex flex-wrap items-baseline gap-x-3 py-1.5">
                          <span className="font-semibold">{batchCode(D, b)}</span>
                          <span className="text-slate-700">{batchMaterial(D, b)?.name ?? "?"}</span>
                          <span className="text-slate-500">{tons(raw, 1)} in the batch</span>
                          <span className="ml-auto text-slate-500">In use from {fmtDateTime(b.started_at)}{b.finished_at ? `, empty ${fmtDateTime(b.finished_at)}` : ""}</span>
                        </li>
                      );
                    })}
                  </ul>
                  <p className="mt-1 text-slate-700">
                    {sheet.feedKg != null
                      ? <>About <b>{tons(sheet.feedKg, 1)}</b> fed this shift (run hours x the rate learned from earlier batches).</>
                      : "Not enough finished batches yet to work out how much was fed."}
                  </p>
                </div>
              )}

            <div className="mt-8 hidden grid-cols-2 gap-10 text-sm text-slate-600 print:grid">
              <div className="border-t border-slate-500 pt-1">In-charge signature</div>
              <div className="border-t border-slate-500 pt-1">Checked by</div>
            </div>
          </div>
        )}

      {edit && m && sheet ? (
        <ReadingDialog D={D} m={m} me={me} edit={edit} runId={edit.reading?.run_id ?? runCovers(edit.slotStart)?.id ?? null}
          onClose={() => setEdit(null)}
          onSaved={(row) => { patch("log_reading", (list) => [...list.filter((x) => x.id !== row.id), row]); setEdit(null); }} />
      ) : null}
    </div>
  );
}

const Empty = ({ text }: { text: string }) => <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">{text}</div>;

const Kv = ({ label, value }: { label: string; value: string }) => (
  <div>
    <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</div>
    <div className="font-semibold text-slate-900">{value}</div>
  </div>
);

const Total = ({ label, value, sub }: { label: string; value: string; sub?: ReactNode }) => (
  <div className="rounded-xl border border-slate-300 px-3 py-2">
    <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</div>
    <div className="text-xl font-bold text-slate-900">{value}</div>
    {sub ? <div className="text-xs text-slate-500">{sub}</div> : null}
  </div>
);

/** Correct one value of a reading, or add a missing reading. Saved on the admin route, so the server keeps it in the change log. */
function ReadingDialog({ D, m, me, edit, runId, onClose, onSaved }: {
  D: Data; m: Row; me: string; edit: Edit; runId: string | null; onClose: () => void; onSaved: (row: Row) => void;
}) {
  const { reading, field } = edit;
  const isText = TEXT_KEYS.includes(field.field_key);
  const oldVal = reading ? (field.field_key === "oneMin" && reading.vals?.oneMin == null ? reading.one_min_kg : reading.vals?.[field.field_key]) : null;
  const [val, setVal] = useState(oldVal == null ? "" : String(oldVal));
  const [at, setAt] = useState(nptClock(new Date(reading ? reading.at : edit.slotStart)));
  const { busy, error, run } = useRun();

  const save = () => run(async () => {
    const v = val.trim();
    if (v !== "" && !isText && isNaN(Number(v))) throw new Error(`${field.label} must be a number`);
    const when = clockNear(at, reading ? ms(reading.at) : edit.slotStart);
    if (!when) throw new Error("Enter the time as HH:MM.");
    if (when.getTime() > Date.now() + 5 * MIN) throw new Error("The time is in the future.");
    if (when.getTime() < edit.from || when.getTime() >= edit.to) throw new Error(`The time must be inside this shift (${fmtTime(edit.from)}-${fmtTime(edit.to)}).`);
    if (!reading && v === "") throw new Error("Enter a value.");
    const vals: Record<string, unknown> = { ...(reading?.vals ?? {}) };
    if (v === "") delete vals[field.field_key];
    else vals[field.field_key] = isText ? v : Number(v);
    if (m.stage === "briquette" && field.field_key === "oneMin" && !(Number(v) > 0)) throw new Error("The 1-minute weight is needed for briquette tons. Enter it.");
    const row: Row = {
      id: reading?.id ?? newId(),
      machine_id: m.id,
      run_id: reading?.run_id ?? runId,
      at: when.toISOString(),
      vals,
      one_min_kg: typeof vals.oneMin === "number" ? vals.oneMin : reading ? (field.field_key === "oneMin" ? null : reading.one_min_kg ?? null) : null,
      by: reading?.by ?? me,
    };
    await push([{ table: "log_reading", data: row }], true);
    onSaved(row);
  });

  return (
    <Modal title={reading ? "Correct the reading" : "Add a missing reading"} onClose={onClose}>
      <div className="space-y-4">
        <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">
          <div className="font-semibold text-slate-900">{m.tag} · {field.label}{field.unit ? ` (${field.unit})` : ""}</div>
          {reading ? (
            <div>Entered by <b>{personName(D, reading.by)}</b> for {fmtDateTime(reading.at)}. Was: <b>{show(oldVal, field.unit) || "empty"}</b></div>
          ) : (
            <div>No reading was entered in the hour from {fmtTime(edit.slotStart)}. It will be saved in your name.</div>
          )}
        </div>
        <Field label="Time (HH:MM)" value={at} onChange={setAt} />
        <Field label={`${field.label}${field.unit ? ` (${field.unit})` : ""}`} value={val} onChange={setVal} type={isText ? "text" : "number"}
          hint={reading ? "Leave it empty to clear this value." : undefined} />
        <p className="text-xs text-slate-500">The change is kept in the change log with your name.</p>
        {badgeIfMissingRun(reading, runId)}
        <ErrorText text={error} />
        <div className="flex justify-end gap-2">
          <Button kind="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={busy}>{busy ? "Saving..." : "Save"}</Button>
        </div>
      </div>
    </Modal>
  );
}

const badgeIfMissingRun = (reading: Row | null, runId: string | null) =>
  !reading && !runId ? <Badge tone="warn">No run covers this hour; it will be saved without a run.</Badge> : null;
