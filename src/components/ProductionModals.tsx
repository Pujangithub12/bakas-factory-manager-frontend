// What was made: pellet bags counted and the briquette 1-minute weight. Used on the Weighbridge page and on
// Management, where Operators, Supervisors and Engineers (and the Owner and Managers) enter them.
import { useState } from "react";
import { useData } from "../lib/data";
import { useAuth } from "../lib/auth";
import { newId, push } from "../lib/api";
import { countBags, lastBagCountTo } from "../lib/flows";
import { Button, ErrorText, Field, Modal, Select, useRun } from "./ui";
import { kgFmt } from "../lib/util";
import { bagCounts, briquetteKg, briquetteWeighing, mayRecordProduction, num, runAt } from "../shared/rules";
import { clockToDate, fmtDateTime, fmtTime, nptClock, shiftWindow } from "../shared/time";

export function BagCountModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { D } = useData();
  const { session } = useAuth();
  const pellet = D.material.find((m) => m.kind !== "Raw" && m.bag_kg != null);
  const [bags, setBags] = useState("");
  const [bagKg, setBagKg] = useState(pellet?.bag_kg ? String(num(pellet.bag_kg)) : "25");
  const { busy, error, run } = useRun(onSaved);
  return (
    <Modal title="Pellet bag count" onClose={onClose}>
      {!pellet ? <p className="text-sm text-slate-600">No pellet product is set up.</p> : (
        <>
          <p className="mb-3 text-sm text-slate-600">Bags counted into the store since {fmtDateTime(lastBagCountTo(D, pellet.id))}.</p>
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="Bags" value={bags} onChange={(v) => setBags(v.replace(/\D/g, ""))} />
            <Field label="kg per bag" value={bagKg} onChange={setBagKg} />
          </div>
          {bags ? <p className="mt-2 text-lg font-bold">{kgFmt(Number(bags) * Number(bagKg || 0))} kg of {pellet.name}</p> : null}
          <div className="mt-3 space-y-3">
            <ErrorText text={error} />
            <div className="flex justify-end gap-2">
              <Button kind="ghost" onClick={onClose}>Cancel</Button>
              <Button disabled={busy} onClick={async () => { if (await run(() => countBags(D, session!.person.id, pellet.id, bags, bagKg))) onClose(); }}>Save count</Button>
            </div>
          </div>
        </>
      )}
    </Modal>
  );
}

/** One minute of briquette output, weighed. Briquettes are counted at this weight for the running time until the next weighing. */
export function BriquetteModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { D } = useData();
  const { session } = useAuth();
  const machines = D.machine.filter((m) => m.stage === "briquette").sort((a, b) => String(a.tag).localeCompare(String(b.tag)));
  const [machineId, setMachineId] = useState(machines.length === 1 ? (machines[0].id as string) : "");
  const [kg, setKg] = useState("");
  const [at, setAt] = useState(nptClock());
  const { busy, error, run } = useRun(onSaved);
  const when = clockToDate(at);
  const running = machineId && when ? runAt(D, machineId, when.getTime()) : null;
  const last = machineId ? D.log_reading.filter((r) => r.machine_id === machineId && num(r.one_min_kg) > 0).sort((a, b) => String(a.at).localeCompare(String(b.at))).pop() : undefined;
  return (
    <Modal title="Briquettes made: 1-minute weight" onClose={onClose}>
      {machines.length === 0 ? <p className="text-sm text-slate-600">No briquette machine is set up.</p> : (
        <>
          <p className="mb-3 text-sm text-slate-600">Weigh one minute of output. Briquettes are counted at this weight for the running time until the next weighing.</p>
          <div className="grid gap-3 md:grid-cols-3">
            <Select label="Machine" value={machineId} onChange={setMachineId} options={machines.map((m) => ({ value: m.id as string, label: `${m.tag} · ${m.name}` }))} />
            <Field label="1-minute weight (kg)" value={kg} onChange={(v) => setKg(v.replace(/[^\d.]/g, ""))} />
            <Field label="Time (HH:MM)" value={at} onChange={(v) => setAt(v.replace(/[^\d:.]/g, ""))} hint="24-hour, Nepal time" />
          </div>
          {last ? <p className="mt-2 text-sm text-slate-500">Last weighing {num(last.one_min_kg)} kg at {fmtTime(last.at)}.</p> : null}
          {Number(kg) > 0 ? <p className="mt-2 text-lg font-bold">= {(Number(kg) * 0.06).toFixed(2)} t per hour</p> : null}
          {machineId && when && !running ? <p className="mt-2 text-sm text-amber-800">The machine was not running at this time. The weight counts from when it next runs.</p> : null}
          <div className="mt-3 space-y-3">
            <ErrorText text={error} />
            <div className="flex justify-end gap-2">
              <Button kind="ghost" onClick={onClose}>Cancel</Button>
              <Button disabled={busy} onClick={async () => {
                if (await run(() => push([{ table: "log_reading", data: briquetteWeighing(D, newId(), machineId, kg, clockToDate(at), session!.person.id) }]))) onClose();
              }}>Save weight</Button>
            </div>
          </div>
        </>
      )}
    </Modal>
  );
}

/** The two buttons, with what was made this shift. Shows only to those who may record it. */
export function ProductionBar() {
  const { D, reload } = useData();
  const { session } = useAuth();
  const [modal, setModal] = useState<"bags" | "briq" | null>(null);
  if (!mayRecordProduction(session!.roles)) return null;
  const pellet = D.material.find((m) => m.kind !== "Raw" && m.bag_kg != null);
  const hasBriq = D.machine.some((m) => m.stage === "briquette");
  if (!pellet && !hasBriq) return null;
  const now = new Date();
  const from = shiftWindow(D.shift)?.start ?? new Date(now.getTime() - 12 * 3_600_000);
  const bags = bagCounts(D, from, now).reduce((n, b) => n + num(b.bags), 0);
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-card px-4 py-3">
      <div className="mr-auto">
        <div className="font-semibold text-slate-900">Production</div>
        <div className="text-sm text-slate-500">This shift: {bags.toLocaleString("en-US")} pellet bags · {(briquetteKg(D, from, now) / 1000).toFixed(2)} t briquettes</div>
      </div>
      {pellet ? <Button kind="ghost" onClick={() => setModal("bags")}>Pellets made: record bags</Button> : null}
      {hasBriq ? <Button kind="ghost" onClick={() => setModal("briq")}>Briquettes made: 1-minute weight</Button> : null}
      {modal === "bags" ? <BagCountModal onClose={() => setModal(null)} onSaved={reload} /> : null}
      {modal === "briq" ? <BriquetteModal onClose={() => setModal(null)} onSaved={reload} /> : null}
    </div>
  );
}
