// Editing and deleting people from the Security page, and the Owner's list of who may do it.
import { useState } from "react";
import { useData } from "../lib/data";
import { useAuth } from "../lib/auth";
import { push } from "../lib/api";
import { PEOPLE_ACCESS_KEY, peopleList, type PeopleGrant, type PeopleList } from "../lib/people";
import { Button, ErrorText, Field, Modal, useRun } from "./ui";
import { busyPeople, machineOf, onSiteMap, rolesOf } from "../shared/rules";
import { nowIso, type Row } from "../shared/time";
import type { Data } from "../shared/types";

/** Takes a person off the lists (they are marked inactive; old records stay). Someone on site is checked out first. */
export async function deletePerson(D: Data, id: string) {
  const at = onSiteMap(D).get(id);
  if (at) {
    const run = busyPeople(D).get(id);
    if (run) throw new Error(`Still running ${machineOf(D, run.machine_id)?.tag}. Stop the run before deleting.`);
    await push([{ table: "attendance", data: { id: at.id, gate_out: nowIso() } }]);
  }
  await push([{ table: "person", data: { id, active: false } }]);
}

export function EditPersonModal({ person, onClose, onSaved }: { person: Row; onClose: () => void; onSaved: () => Promise<void> }) {
  const { D } = useData();
  const { busy, error, run } = useRun(onSaved);
  const [f, setF] = useState({ name: String(person.full_name ?? ""), mobile: String(person.mobile ?? ""), address: String(person.address ?? ""), idNo: String(person.id_no ?? "") });
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));

  const save = async () => {
    const ok = await run(async () => {
      const name = f.name.trim().replace(/\s+/g, " ");
      if (!name) throw new Error("Enter the name");
      if (f.mobile && !/^\d{10}$/.test(f.mobile)) throw new Error("Mobile must be 10 digits, or leave it empty");
      if (D.person.some((p) => p.id !== person.id && p.full_name.trim().toLowerCase() === name.toLowerCase())) throw new Error("Another person already has this name.");
      if (f.mobile && D.person.some((p) => p.id !== person.id && p.mobile === f.mobile)) throw new Error("This mobile number is already registered.");
      await push([{ table: "person", data: { id: person.id, full_name: name, mobile: f.mobile || null, address: f.address.trim() || null, id_no: f.idNo.trim() || null } }]);
    });
    if (ok) onClose();
  };

  return (
    <Modal title={`Edit ${person.full_name}`} onClose={onClose}>
      <div className="space-y-3">
        <Field label="Name as on the ID" value={f.name} onChange={set("name")} />
        <Field label="Mobile, 10 digits (optional)" value={f.mobile} onChange={(v) => set("mobile")(v.replace(/\D/g, "").slice(0, 10))} />
        <Field label="Address (optional)" value={f.address} onChange={set("address")} />
        <Field label="ID no. (optional)" value={f.idNo} onChange={set("idNo")} />
        <p className="text-xs text-slate-500">Roles and PINs are changed in Users &amp; roles.</p>
        <ErrorText text={error} />
        <div className="flex justify-end gap-2">
          <Button kind="ghost" onClick={onClose}>Cancel</Button>
          <Button disabled={busy} onClick={save}>Save</Button>
        </div>
      </div>
    </Modal>
  );
}

/** The Owner ticks who may edit and who may delete people on the Security page. */
export function AccessModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => Promise<void> }) {
  const { D } = useData();
  const { session } = useAuth();
  const { busy, error, run } = useRun(onSaved);
  const [q, setQ] = useState("");
  const [list, setList] = useState<PeopleList>(() => ({ ...peopleList(D) }));
  // Those who can open the Security page.
  const people = D.person
    .filter((p) => p.active && !rolesOf(D, p.id).includes("Owner") && rolesOf(D, p.id).some((r) => r === "Security" || r === "Engineer" || r === "Supervisor" || r === "Manager"))
    .sort((a, b) => a.full_name.localeCompare(b.full_name))
    .filter((p) => p.full_name.toLowerCase().includes(q.trim().toLowerCase()));

  const tick = (id: string, k: keyof PeopleGrant, on: boolean) =>
    setList((x) => {
      const next = { ...x };
      const g = { edit: next[id]?.edit === true, delete: next[id]?.delete === true, [k]: on };
      if (g.edit || g.delete) next[id] = g;
      else delete next[id];
      return next;
    });
  const save = async () => {
    const ok = await run(() => push([{ table: "setting", data: { key: PEOPLE_ACCESS_KEY, value: list, changed_by: session!.person.id, changed_at: nowIso() } }], true));
    if (ok) onClose();
  };

  return (
    <Modal title="Who can edit or delete people" onClose={onClose} wide>
      <p className="mb-3 text-sm text-slate-500">You (the Owner) always can. Tick anyone else who may do it on the Security page. They can change workers and people below them, never the Owner or someone at their own level. Only security guards, Engineers and Managers are listed, because only they can open that page.</p>
      <Field label="Search" value={q} onChange={setQ} placeholder="Name" />
      <div className="mt-3 max-h-[55vh] overflow-y-auto rounded-xl border border-slate-200">
        <table className="w-full text-left text-sm">
          <thead className="sticky top-0 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
            <tr><th className="px-3 py-2">Name</th><th className="px-3 py-2">Roles</th><th className="px-3 py-2 text-center">Can edit</th><th className="px-3 py-2 text-center">Can delete</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {people.map((p) => (
              <tr key={p.id}>
                <td className="px-3 py-2 font-semibold">{p.full_name}</td>
                <td className="px-3 py-2 text-slate-500">{rolesOf(D, p.id).join(", ")}</td>
                {(["edit", "delete"] as const).map((k) => (
                  <td key={k} className="px-3 py-2 text-center">
                    <input type="checkbox" className="h-4 w-4 accent-brand-700" aria-label={`${p.full_name}: can ${k}`} checked={list[p.id]?.[k] === true} onChange={(e) => tick(p.id, k, e.target.checked)} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {people.length === 0 ? <p className="p-6 text-center text-sm text-slate-500">Nobody to show.</p> : null}
      </div>
      <div className="mt-3"><ErrorText text={error} /></div>
      <div className="mt-4 flex justify-end gap-2">
        <Button kind="ghost" onClick={onClose}>Cancel</Button>
        <Button disabled={busy} onClick={save}>Save</Button>
      </div>
    </Modal>
  );
}
