// The Store page's Received tab: raw material trucks that came in. Weighbridge trucks, plus rows imported from Excel (trucks from
// before the weighbridge was in use, kept in receipt_entry). Imported rows are a record only: no supplier payment or stock.
import { useEffect, useMemo, useRef, useState } from "react";
import { useData } from "../lib/data";
import { useAuth } from "../lib/auth";
import { push } from "../lib/api";
import { downloadXlsx } from "../lib/excelOut";
import { readSheetFile, type ImportRow } from "../lib/importSheet";
import { bsKey, fmtDay, useDateMode } from "../lib/nepali";
import { Button, ErrorText, Field, Modal, useRun } from "./ui";
import PeriodPicker, { defaultPeriod, periodRange, type Period } from "./PeriodPicker";
import ReceivedImport from "./ReceivedImport";
import TruckCharts from "./TruckCharts";
import { excelCharts } from "../lib/chartData";
import { num, personName } from "../shared/rules";
import { DAY, dayKey, fmtTime, type Row } from "../shared/time";

const kg = (n: number) => Math.round(n).toLocaleString("en-IN");
const NO_MAT = "(no material)";
const WHAT = "Raw material received";
const GROUPINGS = [{ key: "party", label: "Party" }, { key: "material", label: "Material" }, { key: "area", label: "Collected area" }, { key: "vehicle", label: "Vehicle" }, { key: "checked", label: "Checked by" }];
const day10 = (v: unknown) => (v ? String(v).slice(0, 10) : "");

/** One row of the tab: a weighbridge truck (`t`) or an imported row (`e`). `net` is null when an imported row has no weight. */
type Line = { key: string; t?: Row; e?: Row; wbsn: string; vehicle: string; mat: string; net: number | null; area: string; party: string; by: string; day: string; sort: string };

export default function Dispatch() {
  const { D, needDays, patch } = useData();
  const { session } = useAuth();
  const [mode] = useDateMode();
  const [period, setPeriod] = useState<Period>(defaultPeriod);
  const [q, setQ] = useState("");
  const [charts, setCharts] = useState(false);
  const [material, setMaterial] = useState(""); // "" = every material
  const [editing, setEditing] = useState<Row | null>(null);
  const [importing, setImporting] = useState<{ name: string; rows: ImportRow[] } | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const fileInput = useRef<HTMLInputElement>(null);
  const { from, to } = periodRange(period);
  useEffect(() => needDays(Math.ceil((Date.now() - Date.parse(`${from}T00:00:00Z`)) / DAY) + 3), [from, needDays]);
  useEffect(() => setPicked(new Set()), [from, to]);
  const roles = session!.roles;
  // The weighbridge clerk and management may fill in a missing collected area.
  const canEdit = roles.some((r) => ["Weighbridge", "Owner", "Manager", "Supervisor"].includes(r));
  // The store and the weighbridge clerk (and management) may import old trucks and delete imported rows.
  const canImport = roles.some((r) => ["Store", "Weighbridge", "Owner", "Manager", "Supervisor"].includes(r));

  const today = dayKey();
  const until = to >= today ? "9999-12-31" : to; // rows dated ahead stay in view while the period reaches today
  const rows = useMemo(() => {
    const supplier = (id: string) => D.supplier.find((s) => s.id === id)?.name ?? "";
    const materialName = (id: string) => D.material.find((m) => m.id === id)?.name ?? "";
    const out: Line[] = [];
    for (const t of D.weigh_ticket) {
      if (t.direction !== "in" || t.second_kg == null) continue;
      const d = dayKey(t.first_at);
      if (d < from || d > to) continue;
      out.push({
        key: `t:${t.id}`, t, wbsn: t.wbsn == null ? "" : String(t.wbsn), vehicle: t.vehicle_no ?? "", mat: materialName(t.material_id),
        net: num(t.first_kg) - num(t.second_kg), area: t.collected_area ?? "", party: supplier(t.supplier_id), by: personName(D, t.entered_by), day: d,
        sort: `${d} ${t.first_at}`,
      });
    }
    for (const e of D.receipt_entry ?? []) {
      const d = day10(e.day);
      if (d && (d < from || d > until)) continue;
      out.push({
        key: `e:${e.id}`, e, wbsn: e.wbsn ?? "", vehicle: e.vehicle_no ?? "", mat: e.material ?? "", net: e.net_kg == null ? null : num(e.net_kg),
        area: e.collected_area ?? "", party: e.party ?? "", by: e.checked_name ?? "", day: d, sort: `${d || "9999"} ${e.added_at ?? e.entered_at}`,
      });
    }
    return out.sort((a, b) => a.sort.localeCompare(b.sort));
  }, [D, from, to, until]);
  const needle = q.trim().toLowerCase();
  const searched = rows.filter((r) => !needle || `${r.wbsn} ${r.vehicle} ${r.party} ${r.mat} ${r.area}`.toLowerCase().includes(needle));
  // What came in, material by material (most first), for the boxes above the table.
  const byMaterial = useMemo(() => {
    const m = new Map<string, { n: number; kg: number }>();
    for (const r of searched) { const k = r.mat || NO_MAT; const x = m.get(k) ?? { n: 0, kg: 0 }; x.n++; x.kg += r.net ?? 0; m.set(k, x); }
    return [...m].sort((a, b) => b[1].kg - a[1].kg);
  }, [searched]);
  const shown = material ? searched.filter((r) => (r.mat || NO_MAT) === material) : searched;
  const total = shown.reduce((s, r) => s + (r.net ?? 0), 0);
  const chartRows = useMemo(
    () => shown.filter((r) => r.day).map((r) => ({ day: r.day, tons: r.net == null ? null : r.net / 1000, by: { material: r.mat, party: r.party, area: r.area, vehicle: r.vehicle, checked: r.by } })),
    [shown],
  );
  const imported = shown.filter((r) => r.e);
  const onSite = D.weigh_ticket.filter((t) => t.direction === "in" && t.second_kg == null).length;

  // Ticking and deleting imported rows. Weighbridge trucks cannot be deleted here.
  const pickedRows = imported.filter((r) => picked.has(r.e!.id as string));
  const allPicked = imported.length > 0 && pickedRows.length === imported.length;
  const pickAll = (on: boolean) => setPicked(on ? new Set(imported.map((r) => r.e!.id as string)) : new Set());
  const pickOne = (id: string, on: boolean) => setPicked((p) => { const n = new Set(p); if (on) n.add(id); else n.delete(id); return n; });
  const deletePicked = async () => {
    const ids = pickedRows.map((r) => r.e!.id as string);
    if (!ids.length || !confirm(`Delete ${ids.length} imported row${ids.length === 1 ? "" : "s"} from Received? This cannot be undone.`)) return;
    setError(""); setNotice("");
    try {
      for (let i = 0; i < ids.length; i += 100) {
        const part = new Set(ids.slice(i, i + 100));
        await push([...part].map((id) => ({ table: "receipt_entry", op: "delete" as const, data: { id } })));
        patch("receipt_entry", (rs) => rs.filter((r) => !part.has(r.id as string)));
      }
      setPicked(new Set());
      setNotice(`Deleted ${ids.length} imported row${ids.length === 1 ? "" : "s"}.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete");
    }
  };

  const pickFile = async (f: File | undefined) => {
    if (fileInput.current) fileInput.current.value = ""; // the same file can be chosen again
    if (!f) return;
    setError(""); setNotice("");
    try {
      const rs = await readSheetFile(f);
      if (!rs.length) throw new Error("No trucks found in this sheet.");
      setImporting({ name: f.name, rows: rs });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not read the file");
    }
  };

  /** A real Excel file: the Date column is an Excel date (AD) and the Nepali miti sits next to it as text. */
  const download = () =>
    downloadXlsx(`received-${dayKey()}.xlsx`, [
      { header: "S.N", width: 6 }, { header: "W.S.N.", width: 12 }, { header: "Vehicle No.", width: 16 }, { header: "Material", width: 16 }, { header: "Net Weight (kg)", width: 15 },
      { header: "Collected area", width: 18 }, { header: "Party Ref. (Customer)", width: 28 }, { header: "Checked By", width: 18 }, { header: "Date", width: 12 }, { header: "Miti (BS)", width: 12 },
    ], [
      ...shown.map((r, i) => [i + 1, r.wbsn || null, r.vehicle, r.mat, r.net == null ? null : Math.round(r.net), r.area, r.party, r.by, r.day ? { day: r.day } : null, r.day ? bsKey(r.day) : ""]),
      [null, null, "Total", null, Math.round(total)],
    ], excelCharts(chartRows, from, to, period.kind === "all", WHAT, GROUPINGS)).catch((e) => setError(e instanceof Error ? e.message : "Could not make the Excel file"));

  const th = "border border-slate-300 bg-slate-100 px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-slate-600";
  const td = "border border-slate-200 px-3 py-2";
  const lead = canImport ? 1 : 0; // the tick box column

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <PeriodPicker value={period} onChange={setPeriod} />
        <select aria-label="Material" value={material} onChange={(e) => setMaterial(e.target.value)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
          <option value="">All materials</option>
          {byMaterial.map(([name]) => <option key={name} value={name}>{name}</option>)}
          {material && !byMaterial.some(([n]) => n === material) ? <option value={material}>{material}</option> : null}
        </select>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search W.S.N., vehicle, party, material, area" className="w-72 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm" />
        <span className="text-sm text-slate-500">{shown.length} trucks · {kg(total)} kg{onSite ? ` · ${onSite} still on site (not weighed out yet)` : ""}</span>
        <span className="ml-auto flex gap-2">
          {pickedRows.length ? (
            <>
              <Button kind="ghost" small onClick={() => pickAll(false)}>Clear selection</Button>
              <Button kind="danger" small onClick={deletePicked}>Delete {pickedRows.length} selected</Button>
            </>
          ) : null}
          {canImport ? <Button kind="soft" small onClick={() => fileInput.current?.click()}>Import from Excel</Button> : null}
          <Button kind={charts ? "primary" : "soft"} small onClick={() => setCharts(!charts)}>{charts ? "Hide charts" : "Show charts"}</Button>
          <Button kind="soft" small disabled={!shown.length} onClick={download}>Download for Excel</Button>
        </span>
        <input ref={fileInput} type="file" accept=".xlsx,.csv" className="hidden" onChange={(e) => pickFile(e.target.files?.[0])} />
      </div>
      {error ? <p className="text-sm font-semibold text-red-700">{error}</p> : null}
      {notice ? <p className="text-sm font-semibold text-emerald-700">{notice}</p> : null}
      {importing ? <ReceivedImport file={importing.name} rows={importing.rows} onClose={() => setImporting(null)} onDone={(msg) => { setImporting(null); setNotice(msg); }} /> : null}

      {byMaterial.length ? (
        <div className="flex flex-wrap gap-2" aria-label="Received by material">
          {byMaterial.map(([name, x]) => (
            <button key={name} type="button" onClick={() => setMaterial(material === name ? "" : name)} aria-pressed={material === name}
              className={`rounded-lg border px-3 py-1.5 text-left text-sm ${material === name ? "border-brand-700 bg-brand-50" : "border-slate-200 bg-white hover:bg-slate-50"}`}>
              <span className="font-semibold text-slate-800">{name}</span>{" "}
              <span className="ml-1 tabular-nums text-slate-600">{(x.kg / 1000).toLocaleString("en-IN", { maximumFractionDigits: 1 })} t</span>{" "}
              <span className="text-xs text-slate-500">· {x.n} truck{x.n === 1 ? "" : "s"}</span>
            </button>
          ))}
        </div>
      ) : null}

      {charts ? (
        <TruckCharts
          rows={chartRows} from={from} to={to} fit={period.kind === "all"} what={WHAT} groupings={GROUPINGS} />
      ) : null}

      <div className="overflow-x-auto rounded-xl bg-white">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr>
              {canImport ? (
                <th className={`${th} w-9 text-center`}>
                  <input type="checkbox" aria-label="Select all imported rows" title="Select all imported rows on screen (weighbridge trucks cannot be deleted)"
                    checked={allPicked} disabled={!imported.length}
                    ref={(el) => { if (el) el.indeterminate = pickedRows.length > 0 && !allPicked; }}
                    onChange={(e) => pickAll(e.target.checked)} />
                </th>
              ) : null}
              <th className={th}>S.N</th><th className={th}>W.S.N.</th><th className={th}>Vehicle No.</th><th className={th}>Material</th><th className={`${th} text-right`}>Net Weight (kg)</th>
              <th className={th}>Collected area</th><th className={th}>Party Ref. (Customer)</th><th className={th}>Checked By</th><th className={th}>Date</th>
              {canEdit ? <th className={th} /> : null}
            </tr>
          </thead>
          <tbody>
            {shown.map((r, i) => (
              <tr key={r.key} className={r.e ? "bg-amber-50/40 hover:bg-amber-50" : "hover:bg-slate-50"} title={r.e ? "Imported from Excel: a record only (no supplier payment or stock)" : undefined}>
                {canImport ? (
                  <td className={`${td} text-center`}>
                    {r.e ? (
                      <input type="checkbox" aria-label={`Select row ${i + 1}`} checked={picked.has(r.e.id as string)} onChange={(ev) => pickOne(r.e!.id as string, ev.target.checked)} />
                    ) : (
                      <input type="checkbox" disabled aria-label={`Row ${i + 1} is from the weighbridge`} title="From the weighbridge: cannot be deleted here" />
                    )}
                  </td>
                ) : null}
                <td className={`${td} text-slate-500`}>{i + 1}</td>
                <td className={td}>{r.wbsn}</td>
                <td className={`${td} font-semibold`}>{r.vehicle}</td>
                <td className={td}>{r.mat || <span className="text-slate-400">—</span>}</td>
                <td className={`${td} text-right tabular-nums`}>{r.net == null ? <span className="text-slate-400">—</span> : kg(r.net)}</td>
                <td className={td}>{r.area || <span className="text-slate-400">—</span>}</td>
                <td className={td}>{r.party || "—"}</td>
                <td className={td}>{r.by}</td>
                <td className={td}>
                  {r.day ? fmtDay(r.day, mode) : <span className="text-slate-400">—</span>}{" "}
                  {r.t ? <span className="text-xs text-slate-500">{fmtTime(r.t.first_at)}</span> : <span className="text-xs text-amber-700">imported</span>}
                </td>
                {canEdit ? <td className={td}>{r.t ? <button onClick={() => setEditing(r.t!)} className="text-xs font-semibold text-brand-700 hover:underline">{r.t.collected_area ? "Change area" : "Add area"}</button> : null}</td> : null}
              </tr>
            ))}
          </tbody>
          {shown.length ? (
            <tfoot>
              <tr>
                <td colSpan={4 + lead} className={`${td} bg-slate-100 text-right text-xs font-semibold uppercase tracking-wide text-slate-600`}>Total</td>
                <td className={`${td} bg-slate-100 text-right font-semibold tabular-nums`}>{kg(total)}</td>
                <td colSpan={canEdit ? 5 : 4} className={`${td} bg-slate-100`} />
              </tr>
            </tfoot>
          ) : null}
        </table>
        {shown.length === 0 ? <p className="border border-t-0 border-slate-200 p-6 text-center text-sm text-slate-500">No raw material trucks in this period.</p> : null}
      </div>
      <p className="text-xs text-slate-500">
        Raw material trucks from the weighbridge, once weighed out. Net = gross − empty truck. Checked By is who weighed the truck in.
        Tinted rows were imported from Excel: they show here and in the totals and charts, but do not change supplier payments or stock.
      </p>

      {editing ? <AreaModal ticket={editing} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}

function AreaModal({ ticket, onClose }: { ticket: Row; onClose: () => void }) {
  const { patch } = useData();
  const { busy, error, run } = useRun();
  const [area, setArea] = useState(String(ticket.collected_area ?? ""));
  const save = async () => {
    const value = area.trim() || null;
    const ok = await run(async () => {
      await push([{ table: "weigh_ticket", data: { id: ticket.id, collected_area: value } }]);
      patch("weigh_ticket", (rows) => rows.map((r) => (r.id === ticket.id ? { ...r, collected_area: value } : r)));
    });
    if (ok) onClose();
  };
  return (
    <Modal title={`Collected area · ${ticket.vehicle_no} (W.S.N. ${ticket.wbsn})`} onClose={onClose}>
      <Field label="Where the raw material was collected from" value={area} onChange={setArea} placeholder="Village or area" />
      <div className="mt-3"><ErrorText text={error} /></div>
      <div className="mt-4 flex justify-end gap-2">
        <Button kind="ghost" onClick={onClose}>Cancel</Button>
        <Button disabled={busy} onClick={save}>Save</Button>
      </div>
    </Modal>
  );
}