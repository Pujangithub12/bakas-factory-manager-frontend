import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useData } from "../lib/data";
import { useAuth } from "../lib/auth";
import { newId, push, type WriteOp } from "../lib/api";
import { Badge, Button, Card, ErrorText, Field, Modal, PageHeader, Select, Table, TextArea, Td, useRun } from "../components/ui";
import { PmPill, TaskRow, useCanPm, usePmDialogs } from "../components/PmParts";
import { cls, inputToIso, isoToInput } from "../lib/util";
import { fmtDay, useDateMode, type DateMode } from "../lib/nepali";
import { batchMaterial, batchTickets, briquetteKg, dieCounter, isDaily, machineStatus, meterNow, num, pelletKg, personName, pmState, stageRunMs, sumNet } from "../shared/rules";
import { hrsPerDay, intf } from "../shared/plan";
import { DAY, HOUR, dayKey, fmtTime, nowIso, productionDayStart, type Row } from "../shared/time";
import type { Data } from "../shared/types";

const ms = (v: any) => new Date(v).getTime();

/** A date and time in the chosen style (calendar day, not production day). */
const when = (v: any, mode: DateMode) => `${fmtDay(dayKey(ms(v) + 6 * HOUR), mode)}, ${fmtTime(v)}`;

const WHEN = [
  { key: "next stop", label: "At the next stop" },
  { key: "this week", label: "This week" },
  { key: "today", label: "Today, urgent" },
];

/** Kinds of work done. Oil and part changes are for fitters (and management). */
const WORK = [
  { key: "Daily check", fitter: false },
  { key: "Greasing", fitter: false },
  { key: "Cleaning", fitter: false },
  { key: "Other work", fitter: false },
  { key: "Oil change", fitter: true },
  { key: "Part change", fitter: true },
];

const STAGE_FEED: Record<string, string> = { chip: "chipper", wetmill: "wet hammer mill", dry: "dryer" };

/** One machine: what it is, what it really makes from weights, and its maintenance. Chosen by ?id= in the address. */
export default function MachineDetails() {
  const { D, needDays } = useData();
  const [params, setParams] = useSearchParams();
  const machines = useMemo(() => [...D.machine].sort((a, b) => String(a.tag).localeCompare(String(b.tag))), [D.machine]);
  const id = params.get("id") ?? "";
  const m = machines.find((x) => x.id === id);

  // No machine or an unknown one in the address: show the first machine.
  useEffect(() => {
    if (!m && machines.length) setParams({ id: machines[0].id }, { replace: true });
  }, [m, machines, setParams]);
  // 7 days for hours, 30 for maintenance and yard batches; the die counter needs longer.
  useEffect(() => needDays(m?.stage === "briquette" || num(m?.wear_limit_t) > 0 ? 120 : 31), [m?.stage, m?.wear_limit_t, needDays]);

  return (
    <div>
      <PageHeader title="Machine details" sub="What the machine is, what it really makes, and its maintenance.">
        <div className="w-72">
          <Select value={m?.id ?? ""} onChange={(v) => v && setParams({ id: v })} placeholder="Choose a machine" options={machines.map((x) => ({ value: x.id, label: `${x.tag} ${x.name}` }))} />
        </div>
      </PageHeader>
      {!m ? <p className="py-10 text-center text-sm text-slate-500">{machines.length ? "Choose a machine." : "No machines are set up yet."}</p> : <Body key={m.id} m={m} />}
    </div>
  );
}

function Kv({ label, children, sub }: { label: string; children: ReactNode; sub?: ReactNode }) {
  return (
    <div className="border-t border-slate-100 py-2 first:border-t-0">
      <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</div>
      <div className="font-semibold text-slate-900">{children}</div>
      {sub ? <div className="text-xs text-slate-500">{sub}</div> : null}
    </div>
  );
}

/** Actual output from weights only. Rated capacity is never used. */
function outputOf(D: Data, m: Row, h7: number): { value: string; sub: string } | null {
  const t0 = productionDayStart().getTime();
  const from7 = t0 - 7 * DAY;
  if (m.stage === "pellet" || m.stage === "mill") {
    const t = pelletKg(D, new Date(from7), new Date(t0)) / 1000;
    const hh = stageRunMs(D, "pellet", from7, t0) / HOUR;
    return { value: `${t.toFixed(0)} t pellets in the last 7 days · ${hh > 0 ? `${(t / hh).toFixed(2)} t per running hour` : "no running hours"}`, sub: "Tons counted from the bags ÷ running hours of the pellet mill." };
  }
  if (m.stage === "briquette") {
    const t = briquetteKg(D, new Date(from7), new Date(t0), m.id) / 1000;
    const last = D.log_reading.filter((r) => r.machine_id === m.id && num(r.one_min_kg) > 0).sort((a, b) => ms(a.at) - ms(b.at)).pop();
    return {
      value: `${t.toFixed(1)} t briquettes in the last 7 days · ${h7 > 0 ? `${(t / h7).toFixed(2)} t per running hour` : "no running hours"}`,
      sub: `From the hourly 1-minute weighing.${last ? ` Last weighing ${(num(last.one_min_kg) * 0.06).toFixed(2)} t/hr at ${fmtTime(last.at)}.` : ""}`,
    };
  }
  if (STAGE_FEED[m.stage]) {
    // Yard batches emptied in the last 30 days that fed this stage: raw material trucked in ÷ running hours of the stage while feeding.
    const since = Date.now() - 30 * DAY;
    let kg = 0;
    let runH = 0;
    let n = 0;
    for (const b of D.yard_batch) {
      if (!b.started_at || !b.finished_at || ms(b.finished_at) < since || batchMaterial(D, b)?.feed_stage !== m.stage) continue;
      const k = sumNet(batchTickets(D, b.id).filter((t) => t.second_kg != null));
      const h = stageRunMs(D, m.stage, ms(b.started_at), ms(b.finished_at)) / HOUR;
      if (k <= 0 || h <= 0) continue;
      kg += k;
      runH += h;
      n++;
    }
    return {
      value: n ? `${(kg / 1000 / runH).toFixed(2)} t per running hour` : "Not known yet",
      sub: n
        ? `${(kg / 1000).toFixed(0)} t of raw material in ${n} yard batch${n === 1 ? "" : "es"} emptied in the last 30 days, over ${runH.toFixed(0)} running hours of the ${STAGE_FEED[m.stage]}.`
        : `Counted from the raw material trucks into the yards, once a yard batch feeding the ${STAGE_FEED[m.stage]} is marked empty.`,
    };
  }
  return null;
}

function Body({ m }: { m: Row }) {
  const { D } = useData();
  const [mode] = useDateMode();
  const canPm = useCanPm();
  const pm = usePmDialogs();
  const [dlg, setDlg] = useState<"log" | "ask" | null>(null);
  const nowMs = Date.now();
  const t0 = productionDayStart().getTime();

  const meter = meterNow(D, m.id);
  const hDay = hrsPerDay(D, m.id);
  const out = outputOf(D, m, hDay * 7);
  const st = machineStatus(D, m);
  const die = m.stage === "briquette" || num(m.wear_limit_t) > 0 ? dieCounter(D, m) : null;

  const open = D.maintenance_job.filter((j) => j.machine_id === m.id && !j.fixed_at).sort((a, b) => ms(b.reported_at) - ms(a.reported_at));
  const tasks = D.pm_task.filter((t) => t.machine_id === m.id);
  const daily = tasks.filter(isDaily);
  const dailyDone = daily.filter((t) => D.pm_done.some((d) => d.task_id === t.id && ms(d.done_at) >= t0));
  const plan = tasks.filter((t) => !isDaily(t)).map((t) => ({ t, f: pmState(D, t).f })).sort((a, b) => b.f - a.f).map((x) => x.t);

  const recent = [
    ...D.pm_done.filter((d) => d.machine_id === m.id && ms(d.done_at) >= nowMs - 30 * DAY).map((d) => {
      const t = D.pm_task.find((x) => x.id === d.task_id);
      return { key: d.id as string, at: d.done_at as string, text: t ? `${t.component}: ${t.task}` : String(d.note || "Maintenance"), by: d.by as string, sub: [t && d.note && d.note !== "OK" ? String(d.note) : "", d.minutes ? `${d.minutes} min` : ""].filter(Boolean).join(" · ") };
    }),
    ...D.maintenance_job.filter((j) => j.machine_id === m.id && j.fixed_at && ms(j.fixed_at) >= nowMs - 30 * DAY).map((j) => ({
      key: j.id as string, at: j.fixed_at as string, text: `Fixed: ${j.problem}`, by: j.fitter_id as string, sub: [j.work_done, j.parts_used ? `Parts: ${j.parts_used}` : ""].filter(Boolean).join(" · "),
    })),
  ].sort((a, b) => ms(b.at) - ms(a.at));

  return (
    <div className="space-y-5">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Card>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <span className="rounded bg-slate-100 px-2 py-0.5 text-sm font-semibold text-slate-600">{m.tag}</span>
            <h2 className="text-xl font-bold text-slate-900">{m.name}</h2>
            <Badge tone={st.state === "running" ? "good" : st.state === "down" ? "bad" : "mute"}>{st.state === "running" ? "Running" : st.state === "down" ? "Down" : "Idle"}</Badge>
          </div>
          <Kv label="Make / model">{m.make_model || "-"}</Kv>
          <Kv label="Rated capacity" sub="The maker's figure">{m.rated_capacity || "-"}</Kv>
          <Kv label="Main motor">{m.motor_kw ? `${num(m.motor_kw)} kW` : "-"}</Kv>
          <Kv label="Hour meter" sub={`Ran ${hDay.toFixed(1)} h a day last week`}>{intf(meter)} h</Kv>
          {m.notes ? <Kv label="Notes">{m.notes}</Kv> : null}
        </Card>

        <div className="space-y-4">
          <Card>
            <Kv label="Actual output" sub={out?.sub}>{out?.value ?? "Not counted for this machine"}</Kv>
            <p className="mt-2 text-xs text-slate-500">The machines do not run at the rated capacity, and output changes. Output is only counted from weights: pellet bags, the briquette weighing, and the raw material trucks into the yards.</p>
          </Card>

          {die ? (
            <Card>
              <div className="mb-2 flex items-center justify-between gap-2">
                <b>{m.wear_part || "Wear parts"}</b>
                {die.tons >= die.limit ? <Badge tone="bad">Change now</Badge> : die.tons >= die.limit * 0.9 ? <Badge tone="warn">Plan a change</Badge> : <Badge tone="good">OK</Badge>}
              </div>
              <div className="h-2.5 overflow-hidden rounded bg-slate-100">
                <div className={cls("h-2.5", die.tons >= die.limit ? "bg-red-600" : die.tons >= die.limit * 0.9 ? "bg-amber-500" : "bg-emerald-600")} style={{ width: `${Math.min(100, (die.tons / die.limit) * 100)}%` }} />
              </div>
              <p className="mt-2 text-sm text-slate-600">
                {Math.round(die.tons)} t made of about {die.limit} t since {fmtDay(dayKey(die.since.getTime() + 6 * HOUR), mode)}.
              </p>
              <p className="text-xs text-slate-500">Counted from the briquette weighing since the last die change job was fixed.</p>
            </Card>
          ) : null}

          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setDlg("log")}>Record maintenance done</Button>
            <Button kind="soft" onClick={() => setDlg("ask")}>Request maintenance</Button>
          </div>
        </div>
      </div>

      <section>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="font-semibold">Open with maintenance ({open.length})</h2>
          <Link to="/jobs" className="text-sm text-brand-700 hover:underline">All jobs</Link>
        </div>
        <Table head={["Kind", "Problem", "Reported", "By", "When needed", "Status"]} empty="Nothing open for this machine.">
          {open.map((j) => (
            <tr key={j.id}>
              <Td><Badge tone={j.kind === "breakdown" || j.kind === "bypass" ? "bad" : j.kind === "wear" ? "warn" : "info"}>{j.kind}</Badge></Td>
              <Td className="max-w-sm">{j.problem}{j.note ? <small className="block text-slate-500">{j.note}</small> : null}{j.machine_stopped ? <Badge tone="bad">Machine down</Badge> : null}</Td>
              <Td>{when(j.reported_at, mode)}</Td>
              <Td>{personName(D, j.reported_by)}</Td>
              <Td>{WHEN.find((w) => w.key === j.when_needed)?.label ?? "-"}</Td>
              <Td>{j.fitter_id ? <Badge tone="info">{personName(D, j.fitter_id)} on it</Badge> : <Badge tone="warn">Waiting for a fitter</Badge>}</Td>
            </tr>
          ))}
        </Table>
      </section>

      <section>
        <h2 className="mb-2 font-semibold">Maintenance schedule</h2>
        <Card>
          {daily.length ? (
            <p className="mb-2 flex flex-wrap items-center gap-2 border-b border-slate-100 pb-2 text-sm">
              <PmPill s={dailyDone.length === daily.length ? "ok" : "soon"} />
              Daily checks: {dailyDone.length} of {daily.length} done today.
            </p>
          ) : null}
          {plan.length === 0 ? <p className="py-3 text-center text-sm text-slate-500">No plan for this machine yet.</p>
            : plan.map((t) => <TaskRow key={t.id} t={t} act={canPm} onDone={() => pm.openDone(t.id)} onHistory={() => pm.openTask(t.id)} />)}
        </Card>
      </section>

      <section>
        <h2 className="mb-2 font-semibold">Maintenance in the last 30 days ({recent.length})</h2>
        <Table head={["When", "Work", "By", "Details"]} empty="Nothing recorded.">
          {recent.map((x) => (
            <tr key={x.key}>
              <Td className="whitespace-nowrap">{when(x.at, mode)}</Td>
              <Td className="max-w-sm font-medium">{x.text}</Td>
              <Td>{x.by ? personName(D, x.by) : "-"}</Td>
              <Td className="max-w-sm text-slate-600">{x.sub || "-"}</Td>
            </tr>
          ))}
        </Table>
      </section>

      {dlg === "log" ? <LogModal m={m} onClose={() => setDlg(null)} /> : null}
      {dlg === "ask" ? <RequestModal m={m} onClose={() => setDlg(null)} /> : null}
      {pm.node}
    </div>
  );
}

/** Record maintenance that was done, with or without a plan task. */
function LogModal({ m, onClose }: { m: Row; onClose: () => void }) {
  const { D, patch } = useData();
  const { session } = useAuth();
  const canPm = useCanPm();
  const me = session!.person.id;
  const tasks = D.pm_task.filter((t) => t.machine_id === m.id).sort((a, b) => String(a.component).localeCompare(String(b.component)));
  const [kind, setKind] = useState("Daily check");
  const [taskId, setTaskId] = useState("");
  const [what, setWhat] = useState("");
  const [mins, setMins] = useState("");
  const [at, setAt] = useState(isoToInput(nowIso()));
  const { busy, error, run } = useRun();
  const kinds = WORK.filter((w) => canPm || !w.fitter);

  const submit = async () => {
    const ok = await run(async () => {
      const doneAt = inputToIso(at);
      if (!doneAt || ms(doneAt) > Date.now() + 5 * 60_000) throw new Error("Enter when it was done.");
      if (ms(doneAt) < Date.now() - 7 * DAY) throw new Error("Only work from the last 7 days can be entered here.");
      if (!taskId && !what.trim()) throw new Error("Choose a task or write what was done.");
      const n = mins ? Number(mins) : null;
      if (n != null && !(n > 0 && n <= 24 * 60)) throw new Error("Enter the minutes it took (up to 24 hours).");
      // With a plan task and nothing written, the note is "OK", as the daily round writes it.
      const note = what.trim() ? `${kind}: ${what.trim()}` : "OK";
      const row = { id: newId(), task_id: taskId || null, machine_id: m.id, done_at: doneAt, by: me, hour_meter: Math.round(meterNow(D, m.id, ms(doneAt)) * 10) / 10, minutes: n, note };
      await push([{ table: "pm_done", data: row }]);
      patch("pm_done", (rows) => [...rows, row]);
    });
    if (ok) onClose();
  };

  return (
    <Modal title={`Record maintenance done · ${m.tag}`} onClose={onClose}>
      <div className="space-y-3">
        <div>
          <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">What kind of work</span>
          <div className="flex flex-wrap gap-2">
            {kinds.map((w) => <Button key={w.key} small kind={kind === w.key ? "primary" : "ghost"} onClick={() => setKind(w.key)}>{w.key}</Button>)}
          </div>
          {!canPm ? <p className="mt-1 text-xs text-slate-500">Oil and part changes are recorded by the fitters.</p> : null}
        </div>
        <Select label="Task from the plan (optional)" value={taskId} onChange={setTaskId} placeholder="Not on the plan" options={tasks.map((t) => ({ value: t.id, label: `${t.component}: ${t.task}` }))} />
        <TextArea label="What was done" value={what} onChange={setWhat} />
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Done at" type="datetime-local" value={at} onChange={setAt} />
          <Field label="Minutes it took (optional)" value={mins} onChange={(v) => setMins(v.replace(/\D/g, ""))} />
        </div>
        <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">The hour meter reads {intf(meterNow(D, m.id))} h. It is stored with this record.</p>
        <ErrorText text={error} />
        <div className="flex justify-end gap-2">
          <Button kind="ghost" onClick={onClose}>Close</Button>
          <Button disabled={busy} onClick={submit}>Save</Button>
        </div>
      </div>
    </Modal>
  );
}

/** For work that is needed but has not stopped the machine. It goes to the fitters as a job. */
function RequestModal({ m, onClose }: { m: Row; onClose: () => void }) {
  const { D, patch } = useData();
  const { session } = useAuth();
  const me = session!.person.id;
  const parts = [...new Set(D.pm_task.filter((t) => t.machine_id === m.id).map((t) => String(t.component)))].sort();
  const [part, setPart] = useState("");
  const [other, setOther] = useState("");
  const [whenNeeded, setWhenNeeded] = useState("next stop");
  const [needed, setNeeded] = useState("");
  const { busy, error, run } = useRun();

  const send = async () => {
    const ok = await run(async () => {
      const p = part === "Other" ? other.trim() : part;
      if (!p) throw new Error("Choose the part.");
      if (needed.trim().length < 4) throw new Error("Write what is needed.");
      const row = {
        id: newId(), kind: "request", machine_id: m.id, problem: `Maintenance request: ${p}`, note: needed.trim(), when_needed: whenNeeded,
        reported_by: me, reported_at: nowIso(), machine_stopped: false, downtime_id: null, fitter_id: null, started_at: null, fixed_at: null, work_done: null, parts_used: null,
      };
      const ops: WriteOp[] = [{ table: "maintenance_job", data: row }];
      await push(ops);
      patch("maintenance_job", (rows) => [...rows, row]);
    });
    if (ok) onClose();
  };

  return (
    <Modal title={`Request maintenance · ${m.tag}`} onClose={onClose}>
      <p className="-mt-2 mb-3 text-sm text-slate-500">For work that is needed but has not stopped the machine. It goes to the fitters as a job.</p>
      <div className="space-y-3">
        <Select label="Which part" value={part} onChange={setPart} placeholder="Choose the part" options={[...parts, "Other"].map((c) => ({ value: c, label: c }))} />
        {part === "Other" ? <Field label="Name the part" value={other} onChange={setOther} /> : null}
        <div>
          <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">When</span>
          <div className="flex flex-wrap gap-2">
            {WHEN.map((w) => <Button key={w.key} small kind={whenNeeded === w.key ? (w.key === "today" ? "danger" : "primary") : "ghost"} onClick={() => setWhenNeeded(w.key)}>{w.label}</Button>)}
          </div>
        </div>
        <TextArea label="What is needed" value={needed} onChange={setNeeded} />
        <ErrorText text={error} />
        <div className="flex justify-end gap-2">
          <Button kind="ghost" onClick={onClose}>Close</Button>
          <Button disabled={busy} onClick={send}>Send request</Button>
        </div>
      </div>
    </Modal>
  );
}
