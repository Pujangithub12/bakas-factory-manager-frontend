// The Store page's Received tab: raw material trucks that came in, from the weighbridge records.
import { useEffect, useMemo, useState } from "react";
import { useData } from "../lib/data";
import { useAuth } from "../lib/auth";
import { push } from "../lib/api";
import { downloadXlsx } from "../lib/excelOut";
import { bsKey, fmtDay, useDateMode } from "../lib/nepali";
import { Button, ErrorText, Field, Modal, useRun } from "./ui";
import PeriodPicker, { defaultPeriod, periodRange, type Period } from "./PeriodPicker";
import TruckCharts from "./TruckCharts";
import { num, personName } from "../shared/rules";
import { DAY, dayKey, fmtTime, type Row } from "../shared/time";

const kg = (n: number) => Math.round(n).toLocaleString("en-IN");
/** A cell in an exported sheet: quoted, and never read as a formula by Excel. */

export default function Dispatch() {
  const { D, needDays } = useData();
  const { session } = useAuth();
  const [mode] = useDateMode();
  const [period, setPeriod] = useState<Period>(defaultPeriod);
  const [q, setQ] = useState("");
  const [charts, setCharts] = useState(false);
  const [editing, setEditing] = useState<Row | null>(null);
  const { from, to } = periodRange(period);
  useEffect(() => needDays(Math.ceil((Date.now() - Date.parse(`${from}T00:00:00Z`)) / DAY) + 3), [from, needDays]);
  // The weighbridge clerk and management may fill in a missing collected area.
  const canEdit = session!.roles.some((r) => ["Weighbridge", "Owner", "Manager", "Supervisor"].includes(r));

  const supplier = (id: string) => D.supplier.find((s) => s.id === id)?.name ?? "";
  const rows = useMemo(
    () =>
      D.weigh_ticket
        .filter((t) => { const d = dayKey(t.first_at); return t.direction === "in" && t.second_kg != null && d >= from && d <= to; })
        .sort((a, b) => new Date(a.first_at).getTime() - new Date(b.first_at).getTime())
        .map((t) => ({ t, net: num(t.first_kg) - num(t.second_kg), party: supplier(t.supplier_id), by: personName(D, t.entered_by) })),
    [D, from, to],
  );
  const needle = q.trim().toLowerCase();
  const shown = rows.filter((r) => !needle || `${r.t.wbsn} ${r.t.vehicle_no} ${r.party} ${r.t.collected_area ?? ""}`.toLowerCase().includes(needle));
  const total = shown.reduce((s, r) => s + r.net, 0);
  const onSite = D.weigh_ticket.filter((t) => t.direction === "in" && t.second_kg == null).length;

  /** A real Excel file: the Date column is an Excel date (AD) and the Nepali miti sits next to it as text. */
  const download = () =>
    downloadXlsx(`received-${dayKey()}.xlsx`, [
      { header: "S.N", width: 6 }, { header: "W.S.N.", width: 12 }, { header: "Vehicle No.", width: 16 }, { header: "Net Weight (kg)", width: 15 },
      { header: "Collected area", width: 18 }, { header: "Party Ref. (Customer)", width: 28 }, { header: "Checked By", width: 18 }, { header: "Date", width: 12 }, { header: "Miti (BS)", width: 12 },
    ], [
      ...shown.map((r, i) => [i + 1, r.t.wbsn == null ? null : String(r.t.wbsn), r.t.vehicle_no, Math.round(r.net), r.t.collected_area ?? "", r.party, r.by, { day: dayKey(r.t.first_at) }, bsKey(dayKey(r.t.first_at))]),
      [null, null, "Total", Math.round(total)],
    ]).catch((e) => alert(e instanceof Error ? e.message : "Could not make the Excel file"));

  const th = "border border-slate-300 bg-slate-100 px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-slate-600";
  const td = "border border-slate-200 px-3 py-2";

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <PeriodPicker value={period} onChange={setPeriod} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search W.S.N., vehicle, party, area" className="w-72 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm" />
        <span className="text-sm text-slate-500">{shown.length} trucks · {kg(total)} kg{onSite ? ` · ${onSite} still on site (not weighed out yet)` : ""}</span>
        <span className="ml-auto flex gap-2">
          <Button kind={charts ? "primary" : "soft"} small onClick={() => setCharts(!charts)}>{charts ? "Hide charts" : "Show charts"}</Button>
          <Button kind="soft" small disabled={!shown.length} onClick={download}>Download for Excel</Button>
        </span>
      </div>

      {charts ? (
        <TruckCharts
          rows={shown.map((r) => ({ day: dayKey(r.t.first_at), tons: r.net / 1000, by: { party: r.party, area: r.t.collected_area ?? "", vehicle: r.t.vehicle_no ?? "", checked: r.by } }))}
          from={from} to={to} fit={period.kind === "all"} what="Raw material received"
          groupings={[{ key: "party", label: "Supplier" }, { key: "area", label: "Collected area" }, { key: "vehicle", label: "Vehicle" }, { key: "checked", label: "Checked by" }]} />
      ) : null}

      <div className="overflow-x-auto rounded-xl bg-white">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr>
              <th className={th}>S.N</th><th className={th}>W.S.N.</th><th className={th}>Vehicle No.</th><th className={`${th} text-right`}>Net Weight (kg)</th>
              <th className={th}>Collected area</th><th className={th}>Party Ref. (Customer)</th><th className={th}>Checked By</th><th className={th}>Date</th>
              {canEdit ? <th className={th} /> : null}
            </tr>
          </thead>
          <tbody>
            {shown.map((r, i) => (
              <tr key={r.t.id} className="hover:bg-slate-50">
                <td className={`${td} text-slate-500`}>{i + 1}</td>
                <td className={td}>{r.t.wbsn}</td>
                <td className={`${td} font-semibold`}>{r.t.vehicle_no}</td>
                <td className={`${td} text-right tabular-nums`}>{kg(r.net)}</td>
                <td className={td}>{r.t.collected_area ?? <span className="text-slate-400">—</span>}</td>
                <td className={td}>{r.party || "—"}</td>
                <td className={td}>{r.by}</td>
                <td className={td}>{fmtDay(dayKey(r.t.first_at), mode)} <span className="text-xs text-slate-500">{fmtTime(r.t.first_at)}</span></td>
                {canEdit ? <td className={td}><button onClick={() => setEditing(r.t)} className="text-xs font-semibold text-brand-700 hover:underline">{r.t.collected_area ? "Change area" : "Add area"}</button></td> : null}
              </tr>
            ))}
          </tbody>
          {shown.length ? (
            <tfoot>
              <tr>
                <td colSpan={3} className={`${td} bg-slate-100 text-right text-xs font-semibold uppercase tracking-wide text-slate-600`}>Total</td>
                <td className={`${td} bg-slate-100 text-right font-semibold tabular-nums`}>{kg(total)}</td>
                <td colSpan={canEdit ? 5 : 4} className={`${td} bg-slate-100`} />
              </tr>
            </tfoot>
          ) : null}
        </table>
        {shown.length === 0 ? <p className="border border-t-0 border-slate-200 p-6 text-center text-sm text-slate-500">No raw material trucks weighed in this period.</p> : null}
      </div>
      <p className="text-xs text-slate-500">Raw material trucks from the weighbridge, once weighed out. Net = gross − empty truck. Checked By is who weighed the truck in.</p>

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
