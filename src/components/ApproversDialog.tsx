// The Owner ticks who may approve or reject purchase requests. Everyone else does not see the Approve and Reject buttons.
import { useState } from "react";
import { useData } from "../lib/data";
import { useAuth } from "../lib/auth";
import { push } from "../lib/api";
import { PR_APPROVERS_KEY, approverList } from "../lib/approvers";
import { Button, ErrorText, Field, Modal, useRun } from "./ui";
import { rolesOf } from "../shared/rules";
import { nowIso } from "../shared/time";

export default function ApproversDialog({ onClose }: { onClose: () => void }) {
  const { D, patch } = useData();
  const { session } = useAuth();
  const { busy, error, run } = useRun();
  const [q, setQ] = useState("");
  // Before the Owner has saved a list, Managers approve: show them ticked, so saving keeps them unless unticked.
  const [ticked, setTicked] = useState<Set<string>>(() => {
    const saved = approverList(D);
    return new Set(saved ?? D.person.filter((p) => p.active && rolesOf(D, p.id).includes("Manager")).map((p) => p.id));
  });
  const people = D.person
    .filter((p) => p.active && !rolesOf(D, p.id).includes("Owner"))
    .sort((a, b) => a.full_name.localeCompare(b.full_name))
    .filter((p) => p.full_name.toLowerCase().includes(q.trim().toLowerCase()));

  const toggle = (id: string, on: boolean) => setTicked((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });
  const save = async () => {
    const ok = await run(async () => {
      const row = { key: PR_APPROVERS_KEY, value: [...ticked], changed_by: session!.person.id, changed_at: nowIso() };
      await push([{ table: "setting", data: row }], true);
      patch("setting", (rows) => [...rows.filter((r) => r.key !== PR_APPROVERS_KEY), row]);
    });
    if (ok) onClose();
  };

  return (
    <Modal title="Who can approve purchase requests" onClose={onClose} wide>
      <p className="mb-3 text-sm text-slate-500"> Tick anyone who may approve or reject requests. People who are not ticked do not see the Approve and Reject buttons.</p>
      <Field label="Search" value={q} onChange={setQ} placeholder="Name" />
      <div className="mt-3 max-h-[55vh] overflow-y-auto rounded-xl border border-slate-200">
        <table className="w-full text-left text-sm">
          <thead className="sticky top-0 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
            <tr><th className="px-3 py-2">Name</th><th className="px-3 py-2">Roles</th><th className="px-3 py-2 text-center">Can approve</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {people.map((p) => (
              <tr key={p.id}>
                <td className="px-3 py-2 font-semibold">{p.full_name}</td>
                <td className="px-3 py-2 text-slate-500">{rolesOf(D, p.id).join(", ") || "-"}</td>
                <td className="px-3 py-2 text-center">
                  <input type="checkbox" className="h-4 w-4 accent-brand-700" aria-label={`${p.full_name}: can approve`} checked={ticked.has(p.id)} onChange={(e) => toggle(p.id, e.target.checked)} />
                </td>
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