// The driver's screen on the laptop: pick a vehicle, start and stop work with the hour meter, add diesel, and
// see today's entries. Same rules and wording as the phone (mobile/src/screens/DriverVehicle.tsx); the server checks them too.
import { useEffect, useState } from "react";
import { useData } from "../lib/data";
import { useAuth } from "../lib/auth";
import { newId, push } from "../lib/api";
import { toBS } from "../lib/nepali";
import { DAY, cls } from "../lib/util";
import { Button, ErrorText, Field, Modal, Select, useRun } from "./ui";
import { VehicleEditor } from "../pages/Setup";
import { num, onSiteMap, personName, rolesOf } from "../shared/rules";
import { HOUR, dayKey, fmtDuration, fmtTime, nowIso, productionDayStart, shiftWindow, type Row } from "../shared/time";
import { lastMeter, openSession, vehStats } from "../shared/vehicles";

const PURPOSES = ["Feeding the chippers", "Moving raw material", "Loading a sales truck", "Other"];
const ms = (v: unknown) => new Date(v as string).getTime();
const f1 = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const dec = (v: string) => {
  const n = parseFloat(v.replace(",", "."));
  return Number.isFinite(n) ? n : null;
};

export default function DriverPanel() {
  const { D, needDays, patch, reload } = useData();
  const { session } = useAuth();
  const me = session!.person.id;
  const name = session!.person.full_name;
  const mgmt = session!.roles.some((r) => r === "Owner" || r === "Manager" || r === "Supervisor");
  // Vehicles are a setup list: only the Owner and a Manager add them.
  const canAdd = session!.roles.some((r) => r === "Owner" || r === "Manager");
  const [adding, setAdding] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const [panel, setPanel] = useState<null | "start" | "stop" | "fuel">(null);
  // Diesel use over 30 days needs the fills of 30 days.
  useEffect(() => needDays(31), [needDays]);
  // Keeps "how long it has been working" moving.
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);

  // A driver sees the vehicles the supervisor ticked for them; management sees them all.
  const vehicles = D.vehicle
    .filter((v) => mgmt || D.driver_vehicle.some((o) => o.person_id === me && o.vehicle_id === v.id))
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const v = vehicles.find((x) => x.id === sel) ?? vehicles.find((x) => openSession(D, x.id)?.driver_id === me) ?? vehicles[0];
  const here = mgmt || onSiteMap(D).has(me);

  const date = new Date(now).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Kathmandu" }).replace(",", "");
  const shift = shiftWindow(D.shift, new Date(now))?.shift.name as string | undefined;
  // The Nepali fiscal year starts on 1 Shrawan (month 3, counting Baisakh as 0).
  const bs = toBS(dayKey());
  const fy = bs.m >= 3 ? bs.y : bs.y - 1;

  const os = v ? openSession(D, v.id) : null;
  const lockedBy = !mgmt && os && os.driver_id !== me ? (os.driver_id as string) : null;
  const ok = here && !lockedBy;
  const last = v ? lastMeter(D, v.id) : null;
  const rate = v ? vehStats(D, v.id, now - 30 * DAY, now + DAY).lph : null;
  const vname = (id: string) => D.vehicle.find((x) => x.id === id)?.name ?? "?";

  const t0 = productionDayStart().getTime();
  const entries = [
    ...D.vehicle_session.filter((x) => (mgmt || x.driver_id === me) && ms(x.started_at) >= t0).map((x) => ({
      id: x.id as string,
      at: ms(x.started_at),
      when: `${fmtTime(x.started_at)}–${x.stopped_at ? fmtTime(x.stopped_at) : "now"}`,
      what: `${vname(x.vehicle_id)} · ${x.job ?? ""}`,
      who: personName(D, x.driver_id),
      amount: x.meter_end != null ? `${f1(num(x.meter_end) - num(x.meter_start))} h` : "working",
    })),
    ...D.diesel_fill.filter((f) => (mgmt || f.by === me) && ms(f.at) >= t0).map((f) => ({
      id: f.id as string,
      at: ms(f.at),
      when: fmtTime(f.at),
      what: `${vname(f.vehicle_id)} · diesel`,
      who: personName(D, f.by),
      amount: `${num(f.litres)} L`,
    })),
  ].sort((a, b) => b.at - a.at);

  /** Sends one row and shows it at once. */
  const save = async (table: "vehicle_session" | "diesel_fill", row: Row) => {
    await push([{ table, data: row }]);
    patch(table, (rows) => [...rows.filter((r) => r.id !== row.id), row]);
    setPanel(null);
  };

  const pill = "rounded-full border border-slate-200 bg-white px-4 py-1.5 text-sm text-slate-700";

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-bold text-slate-900">Hello, {name}</h1>
          <p className="text-sm text-slate-500">Pick {mgmt ? "a" : "your"} vehicle. Start and stop work with the hour meter reading, and log every diesel fill.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {canAdd ? <Button onClick={() => setAdding(true)}>Add vehicle</Button> : null}
          <span className={pill}>{date}{shift ? ` · ${shift}${/shift/i.test(shift) ? "" : " shift"}` : ""}</span>
          <span className={pill}>FY {fy}/{String((fy + 1) % 100).padStart(2, "0")}</span>
        </div>
      </div>

      {adding ? <VehicleEditor row={null} onClose={() => setAdding(false)} onSaved={reload} /> : null}

      {!here ? <p className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">You are not checked in at the gate.</p> : null}

      {!v ? (
        <p className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500">
          {mgmt ? "No vehicles set up yet." : "No vehicle is set up for you yet. The supervisor ticks your vehicles."}
        </p>
      ) : (
        <>
          <div className="mb-5 flex flex-wrap gap-2" role="group" aria-label="Vehicle">
            {vehicles.map((x) => {
              const on = x.id === v.id;
              return (
                <button
                  key={x.id}
                  onClick={() => { setSel(x.id); setPanel(null); }}
                  aria-pressed={on}
                  className={cls("rounded-xl border px-4 py-2 text-left transition", on ? "border-brand-700 bg-[#f2e6d8]" : "border-slate-300 bg-white hover:bg-slate-50")}
                >
                  <div className="font-mono text-xs text-slate-500">{x.type}</div>
                  <div className={cls("flex items-center gap-1.5 text-sm font-semibold", on ? "text-brand-800" : "text-slate-800")}>
                    <span className={cls("h-2.5 w-2.5 rounded-full", openSession(D, x.id) ? "bg-emerald-600" : "bg-slate-400")} />
                    {x.name}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,31rem)_1fr]">
            <div className={cls("rounded-2xl border border-t-[3px] border-[#d9d5cc] bg-card p-4", os ? "border-t-emerald-600" : "border-t-slate-400")}>
              <div className="flex items-start justify-between gap-2">
                <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-sm text-slate-600">{v.type}</span>
                <span className={cls("flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-semibold", os ? "bg-emerald-50 text-emerald-800" : "bg-slate-100 text-slate-600")}>
                  <span className={cls("h-2.5 w-2.5 rounded-full", os ? "bg-emerald-600" : "bg-slate-400")} />
                  {os ? "Working" : "Parked"}
                </span>
              </div>
              <h2 className="mt-2 text-xl font-bold text-slate-900">{v.name}</h2>
              {v.reg_no ? <p className="text-sm text-slate-500">{v.reg_no}</p> : null}

              <dl className="mt-3 grid grid-cols-[6rem_1fr] gap-y-1.5 text-sm">
                {os ? (
                  <>
                    <dt className="text-slate-500">Since</dt><dd>{fmtTime(os.started_at)} · {fmtDuration(now - ms(os.started_at))}</dd>
                    <dt className="text-slate-500">Driver</dt><dd>{personName(D, os.driver_id)}</dd>
                    <dt className="text-slate-500">Job</dt><dd>{os.job ?? "—"}</dd>
                  </>
                ) : null}
                <dt className="text-slate-500">Hour meter</dt><dd>{last != null ? `${f1(last)} h` : "—"}</dd>
                <dt className="text-slate-500">Diesel use</dt><dd>{rate ? `${f1(rate)} L per hour (30 days)` : "not enough fills yet"}</dd>
              </dl>

              {lockedBy ? <p className="mt-3 text-sm text-amber-800">In use by {personName(D, lockedBy)}.</p> : null}

              <div className="mt-4 flex gap-2">
                <button
                  disabled={!ok}
                  onClick={() => setPanel(os ? "stop" : "start")}
                  className="flex-[2] rounded-full bg-brand-700 px-5 py-3.5 font-semibold text-white transition hover:bg-brand-800 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {os ? "Stop work" : "Start work"}
                </button>
                <button
                  disabled={!ok}
                  onClick={() => setPanel("fuel")}
                  className="flex-1 rounded-full border border-slate-200 bg-white px-5 py-3.5 font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Add diesel
                </button>
              </div>
            </div>

            <div className="rounded-2xl border border-[#d9d5cc] bg-card p-5">
              <h2 className="mb-3 text-xl font-bold text-slate-900">{mgmt ? "Today’s entries" : "Your entries today"}</h2>
              {entries.length === 0 ? (
                <p className="rounded-xl border border-dashed border-slate-300 px-4 py-7 text-center text-sm text-slate-500">Nothing yet today.</p>
              ) : (
                <ul className="divide-y divide-slate-100 text-sm">
                  {entries.map((e) => (
                    <li key={e.id} className="flex items-center gap-3 py-2">
                      <span className="w-24 shrink-0 font-semibold tabular-nums">{e.when}</span>
                      <span className="min-w-0 flex-1">{e.what}{mgmt ? <span className="text-slate-500"> · {e.who}</span> : null}</span>
                      <span className="shrink-0 text-slate-500">{e.amount}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {panel === "start" && !os ? <StartModal v={v} me={me} mgmt={mgmt} last={last} onClose={() => setPanel(null)} save={save} /> : null}
          {panel === "stop" && os ? <StopModal v={v} os={os} onClose={() => setPanel(null)} save={save} /> : null}
          {panel === "fuel" ? <FuelModal v={v} me={me} last={last} onClose={() => setPanel(null)} save={save} /> : null}
        </>
      )}
    </div>
  );
}

type Save = (table: "vehicle_session" | "diesel_fill", row: Row) => Promise<void>;

function Buttons({ busy, label, onClose, onSave }: { busy: boolean; label: string; onClose: () => void; onSave: () => void }) {
  return (
    <div className="mt-4 flex justify-end gap-2">
      <Button kind="ghost" onClick={onClose}>Cancel</Button>
      <Button disabled={busy} onClick={onSave}>{busy ? "Saving..." : label}</Button>
    </div>
  );
}

function StartModal({ v, me, mgmt, last, onClose, save }: { v: Row; me: string; mgmt: boolean; last: number | null; onClose: () => void; save: Save }) {
  const { D } = useData();
  const { session } = useAuth();
  const { busy, error, run } = useRun();
  const [meter, setMeter] = useState(last != null ? String(last) : "");
  // A vehicle can do several jobs in one go: tick each. They are saved together, in the list's order.
  const [jobs, setJobs] = useState<string[]>([PURPOSES[0]]);
  const toggle = (p: string) => setJobs((js) => (js.includes(p) ? js.filter((x) => x !== p) : [...js, p]));
  // Management starts work for a driver: those ticked for this vehicle come first.
  const ticked = (id: string) => D.driver_vehicle.some((o) => o.person_id === id && o.vehicle_id === v.id);
  const drivers = D.person
    .filter((p) => p.active && rolesOf(D, p.id).includes("Driver"))
    .sort((a, b) => Number(ticked(b.id)) - Number(ticked(a.id)) || a.full_name.localeCompare(b.full_name));
  const [driver, setDriver] = useState<string>(() => (!mgmt || session!.roles.includes("Driver") ? me : drivers.find((p) => ticked(p.id))?.id ?? ""));

  const go = () =>
    run(async () => {
      const m = dec(meter);
      if (!driver) throw new Error("Choose the driver.");
      if (m == null) throw new Error("Enter the hour meter reading.");
      if (last != null && m < last) throw new Error(`The meter cannot be below the last reading (${f1(last)}).`);
      if (!jobs.length) throw new Error("Choose at least one job.");
      const job = PURPOSES.filter((p) => jobs.includes(p)).join(", ");
      await save("vehicle_session", { id: newId(), vehicle_id: v.id, driver_id: driver, started_at: nowIso(), stopped_at: null, meter_start: m, meter_end: null, job });
    });

  return (
    <Modal title={`Start work · ${v.name}`} onClose={onClose}>
      <div className="space-y-3">
        {mgmt ? <Select label="Driver" value={driver} onChange={setDriver} options={drivers.map((p) => ({ value: p.id, label: p.full_name }))} placeholder="Choose the driver" /> : null}
        <Field label="Hour/kilo meter now" value={meter} onChange={setMeter} hint={last != null ? `Last reading ${f1(last)} h` : undefined} />
        <div>
          <div className="mb-1 text-sm font-semibold text-slate-700">Job <span className="font-normal text-slate-500">(choose one or more)</span></div>
          <div className="flex flex-wrap gap-2">
            {PURPOSES.map((p) => (
              <button key={p} onClick={() => toggle(p)} aria-pressed={jobs.includes(p)} className={cls("rounded-full border px-4 py-1.5 text-sm font-semibold", jobs.includes(p) ? "border-brand-700 bg-brand-700 text-white" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50")}>{p}</button>
            ))}
          </div>
        </div>
        <ErrorText text={error} />
      </div>
      <Buttons busy={busy} label="Start work" onClose={onClose} onSave={go} />
    </Modal>
  );
}

function StopModal({ v, os, onClose, save }: { v: Row; os: Row; onClose: () => void; save: Save }) {
  const { busy, error, run } = useRun();
  const [meter, setMeter] = useState("");
  const start = num(os.meter_start);
  const m = dec(meter);

  const go = () =>
    run(async () => {
      if (m == null) throw new Error("Enter the hour meter reading.");
      if (m < start) throw new Error(`The meter cannot be below the start reading (${f1(start)}).`);
      const since = Date.now() - ms(os.started_at);
      if (m - start > since / HOUR + 0.5) throw new Error(`That is ${f1(m - start)} hours, but work started only ${fmtDuration(since)} ago. Check the reading.`);
      await save("vehicle_session", { ...os, stopped_at: nowIso(), meter_end: m });
    });

  return (
    <Modal title={`Stop work · ${v.name}`} onClose={onClose}>
      <div className="space-y-3">
        <p className="text-sm text-slate-600">Started {fmtTime(os.started_at)} at {f1(start)} h.</p>
        <Field label="Hour meter now" value={meter} onChange={setMeter} />
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-slate-800">{m != null ? `${f1(m - start)} hours worked.` : "Enter the reading to see hours worked."}</p>
        <ErrorText text={error} />
      </div>
      <Buttons busy={busy} label="Stop work" onClose={onClose} onSave={go} />
    </Modal>
  );
}

function FuelModal({ v, me, last, onClose, save }: { v: Row; me: string; last: number | null; onClose: () => void; save: Save }) {
  const { busy, error, run } = useRun();
  const [litres, setLitres] = useState("");
  const [meter, setMeter] = useState(last != null ? String(last) : "");

  const go = () =>
    run(async () => {
      const l = dec(litres);
      const m = dec(meter);
      if (l == null || l < 1 || l > 500) throw new Error("Enter the litres filled (1 to 500).");
      if (m == null) throw new Error("Enter the hour meter reading.");
      if (last != null && m < last) throw new Error(`The meter cannot be below the last reading (${f1(last)}).`);
      await save("diesel_fill", { id: newId(), vehicle_id: v.id, at: nowIso(), litres: Math.round(l), meter: m, by: me });
    });

  return (
    <Modal title={`Add diesel · ${v.name}`} onClose={onClose}>
      <div className="space-y-3">
        <p className="text-sm text-slate-600">Write it down at every fill so diesel use per hour can be worked out.</p>
        <Field label="Litres filled" value={litres} onChange={setLitres} />
        <Field label="Hour meter at the fill" value={meter} onChange={setMeter} />
        <ErrorText text={error} />
      </div>
      <Buttons busy={busy} label="Save fill" onClose={onClose} onSave={go} />
    </Modal>
  );
}
