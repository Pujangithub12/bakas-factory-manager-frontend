// Importing raw material trucks into the Store's Received tab from Excel: shows the rows as they will go in, and saves them only
// when asked. They go into receipt_entry, a record only: weighbridge tickets, supplier payments and stock are not touched.
import { useEffect, useMemo, useState } from "react";
import { useData } from "../lib/data";
import { useAuth } from "../lib/auth";
import { newId, push } from "../lib/api";
import { bsKey } from "../lib/nepali";
import type { ImportRow } from "../lib/importSheet";
import { Button, ErrorText, Modal } from "./ui";
import { DAY, nowIso, type Row } from "../shared/time";

type Plan = ImportRow & { action: "new" | "skip"; why: string };

/** Same truck: slip number, vehicle (spaces and case ignored) and day. */
const keyOf = (w: unknown, v: unknown, d: unknown) =>
  `${String(w ?? "").trim().toLowerCase()}|${String(v ?? "").replace(/\s+/g, "").toLowerCase()}|${String(d ?? "").slice(0, 10)}`;

export default function ReceivedImport({ file, rows, onClose, onDone }: {
  file: string; rows: ImportRow[]; onClose: () => void; onDone: (msg: string) => void;
}) {
  const { D, needDays, patch } = useData();
  const { session } = useAuth();
  const me = session!.person.id;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // Load the weighbridge trucks as far back as the sheet goes, so a truck the weighbridge already has is not added twice.
  const oldest = rows.map((r) => r.day).filter(Boolean).sort()[0];
  useEffect(() => {
    if (oldest) needDays(Math.ceil((Date.now() - Date.parse(`${oldest}T00:00:00Z`)) / DAY) + 3);
  }, [oldest, needDays]);

  const plan = useMemo((): Plan[] => {
    const onWeighbridge = new Set(D.weigh_ticket.filter((t) => t.direction === "in" && t.wbsn != null).map((t) => String(t.wbsn)));
    const have = new Set((D.receipt_entry ?? []).map((e) => keyOf(e.wbsn, e.vehicle_no, e.day)));
    const seen = new Set<string>();
    return rows.map((r) => {
      const w = r.wbsn.trim();
      // A slip number like "-" or "0" is not a slip number.
      if (/^\d+$/.test(w) && Number(w) > 0 && onWeighbridge.has(String(Number(w)))) return { ...r, action: "skip", why: "The weighbridge already has this W.S.N." };
      const k = keyOf(r.wbsn, r.vehicle_no, r.day);
      if (have.has(k)) return { ...r, action: "skip", why: "Already imported" };
      if (seen.has(k)) return { ...r, action: "skip", why: "Same row twice in the file" };
      seen.add(k);
      return { ...r, action: "new", why: "New row" };
    });
  }, [D, rows]);

  const n = { new: plan.filter((p) => p.action === "new").length, skip: plan.filter((p) => p.action === "skip").length };
  const badDates = plan.filter((p) => p.badDate && p.action === "new").length;
  const noWeight = plan.filter((p) => !p.net_kg && p.action === "new").length;

  const run = async () => {
    setBusy(true); setError("");
    const at = Date.now();
    const saved: Row[] = plan.filter((p) => p.action === "new").map((p, i) => ({
      id: newId(), wbsn: p.wbsn || null, vehicle_no: p.vehicle_no || null, material: p.material || null, net_kg: p.net_kg ? Number(p.net_kg) : null,
      collected_area: p.area || null, party: p.party || null, checked_name: p.checked_name || null, day: p.day || null,
      entered_by: me, entered_at: nowIso(), added_at: new Date(at + i).toISOString(), // keeps the file's order
    }));
    try {
      for (let i = 0; i < saved.length; i += 100) {
        const part = saved.slice(i, i + 100);
        await push(part.map((data) => ({ table: "receipt_entry", data })));
        patch("receipt_entry", (rs) => [...rs, ...part]);
      }
      onDone(`Imported ${file}: ${n.new} row${n.new === 1 ? "" : "s"} added${n.skip ? `, ${n.skip} skipped` : ""}.`);
    } catch (e) {
      // Batches before the failed one were saved; importing the file again skips them.
      setError(`${e instanceof Error ? e.message : "Could not save"}. Rows saved before this were kept; importing the file again skips them.`);
      setBusy(false);
    }
  };

  const th = "sticky top-0 border border-slate-300 bg-slate-100 px-2 py-1.5 text-left text-xs font-semibold uppercase tracking-wide text-slate-600";
  const td = "border border-slate-200 px-2 py-1.5";
  return (
    <Modal title="Import into Received" onClose={busy ? () => {} : onClose} wide>
      <p className="mb-2 text-sm text-slate-600">
        <b>{file}</b>: {plan.length} row{plan.length === 1 ? "" : "s"} read. This is how they will go in. Nothing is saved until you press Import.
      </p>
      <div className="mb-3 flex flex-wrap gap-2 text-xs font-semibold">
        <span className="rounded-full bg-amber-100 px-2 py-1 text-amber-800">{n.new} new</span>
        <span className="rounded-full bg-slate-100 px-2 py-1 text-slate-500">{n.skip} skipped</span>
        {badDates ? <span className="rounded-full bg-red-50 px-2 py-1 text-red-700">{badDates} date{badDates === 1 ? "" : "s"} not understood (left empty)</span> : null}
        {noWeight ? <span className="rounded-full bg-red-50 px-2 py-1 text-red-700">{noWeight} without a net weight</span> : null}
      </div>
      <div className="max-h-[55vh] overflow-auto rounded-lg border border-slate-200">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr>
              {["S.N.", "W.S.N.", "Vehicle No.", "Material", "Net Wt. (kg)", "Collected area", "Party Ref.", "Checked By", "Date", "What happens"].map((h) => <th key={h} className={th}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {plan.map((p, i) => (
              <tr key={i} className={p.action === "new" ? "bg-amber-50/60" : "text-slate-400"} title={`Line ${p.line} of the sheet`}>
                <td className={`${td} text-slate-500`}>{i + 1}</td>
                <td className={td}>{p.wbsn}</td>
                <td className={`${td} font-semibold`}>{p.vehicle_no}</td>
                <td className={td}>{p.material}</td>
                <td className={`${td} text-right tabular-nums`}>{p.net_kg ? Number(p.net_kg).toLocaleString("en-IN") : ""}</td>
                <td className={td}>{p.area}</td>
                <td className={td}>{p.party}</td>
                <td className={td}>{p.checked_name}</td>
                <td className={`${td} tabular-nums ${p.badDate ? "text-red-700" : ""}`}>{p.day ? bsKey(p.day) : p.badDate ? "not understood" : ""}</td>
                <td className={`${td} whitespace-nowrap text-xs`}>{p.why}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-slate-500">
        Columns are found by their names (W.S.N., Vehicle No., Material, Net Wt., Collected area, Party, Checked By, Date); others are left out.
        A row whose W.S.N. the weighbridge already has is skipped, and so is a row already imported. Imported rows are a record only: they do not change supplier payments or stock.
      </p>
      <div className="mt-3"><ErrorText text={error} /></div>
      <div className="mt-4 flex justify-end gap-2">
        <Button kind="ghost" disabled={busy} onClick={onClose}>Cancel</Button>
        <Button disabled={busy || n.new === 0} onClick={run}>{busy ? "Importing..." : `Import ${n.new} row${n.new === 1 ? "" : "s"}`}</Button>
      </div>
    </Modal>
  );
}
