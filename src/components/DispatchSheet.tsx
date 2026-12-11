// The Store page's pellet and briquette dispatch sheets. Sales trucks from the weighbridge fill in by themselves; the store
// can type over any cell and add rows of its own, like a spreadsheet. What is typed is saved in dispatch_entry, never on
// the weighbridge ticket. Arrow keys move between cells, Enter moves down, Esc undoes the cell.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useData } from "../lib/data";
import { useAuth } from "../lib/auth";
import { newId, push } from "../lib/api";
import { fmtDay, useDateMode } from "../lib/nepali";
import { Button, ErrorText, Modal, Select } from "./ui";
import { readSheetFile, type ImportRow } from "../lib/importSheet";
import { personName } from "../shared/rules";
import { briquetteId, pelletId } from "../shared/money";
import { DAY, dayKey, nowIso, type Row } from "../shared/time";

const PERIODS = [{ value: "1", label: "Today" }, { value: "7", label: "Last 7 days" }, { value: "30", label: "Last 30 days" }, { value: "90", label: "Last 90 days" }];
/** The cells that can be typed in, in order, with the dispatch_entry column each one saves to. */
const COLS = [
  { key: "wbsn", label: "WSN", width: "w-24" },
  { key: "vehicle_no", label: "Vehicle No.", width: "w-40" },
  { key: "party", label: "Party Ref. (Customer)", width: "" },
  { key: "checked_name", label: "Checked By", width: "w-44" },
  { key: "day", label: "Date", width: "w-36" },
] as const;
type Col = (typeof COLS)[number]["key"];
type Line = { key: string; ticket?: Row; entry?: Row; vals: Record<Col, string> };

const csvCell = (v: string | number) => {
  const s = String(v);
  return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
};
const day10 = (v: unknown) => (v ? String(v).slice(0, 10) : "");

export default function DispatchSheet({ kind }: { kind: "pellet" | "briquette" }) {
  const { D, needDays, patch } = useData();
  const { session } = useAuth();
  const me = session!.person.id;
  const [mode] = useDateMode();
  const [period, setPeriod] = useState("7");
  const [q, setQ] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(0);
  const table = useRef<HTMLTableElement>(null);
  const focusNext = useRef<string | null>(null);
  useEffect(() => needDays(Number(period) + 2), [period, needDays]);
  const canEdit = session!.roles.some((r) => ["Store", "Owner", "Manager", "Supervisor"].includes(r));
  const fileInput = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState<{ name: string; rows: ImportRow[] } | null>(null);
  const [notice, setNotice] = useState("");
  const pickFile = async (f: File | undefined) => {
    if (fileInput.current) fileInput.current.value = ""; // the same file can be chosen again
    if (!f) return;
    setError(""); setNotice("");
    try {
      const rows = await readSheetFile(f);
      if (!rows.length) throw new Error("No trucks found in this sheet.");
      setImporting({ name: f.name, rows });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not read the file");
    }
  };

  const product = kind === "pellet" ? pelletId(D) : briquetteId(D);
  const since = Date.now() - Number(period) * DAY;
  const sinceDay = dayKey(since);

  const lines = useMemo(() => {
    const entries = (D.dispatch_entry ?? []).filter((e) => e.product === kind);
    const byTicket = new Map(entries.filter((e) => e.ticket_id).map((e) => [e.ticket_id as string, e]));
    const out: (Line & { sort: string })[] = [];
    for (const t of D.weigh_ticket) {
      if (t.direction !== "out" || !product || t.material_id !== product || t.second_kg == null || new Date(t.first_at).getTime() < since) continue;
      const e = byTicket.get(t.id);
      const vals = {
        wbsn: e?.wbsn ?? String(t.wbsn ?? ""),
        vehicle_no: e?.vehicle_no ?? t.vehicle_no ?? "",
        party: e?.party ?? D.buyer.find((b) => b.id === t.buyer_id)?.name ?? "",
        checked_name: e?.checked_name ?? personName(D, t.entered_by),
        day: day10(e?.day) || dayKey(t.first_at),
      };
      out.push({ key: `t:${t.id}`, ticket: t, entry: e, vals, sort: `${vals.day} ${t.first_at}` });
    }
    // Rows added by hand: those dated in the period, and any not dated yet.
    for (const e of entries) {
      if (e.ticket_id) continue;
      const d = day10(e.day);
      if (d && d < sinceDay) continue;
      const vals = { wbsn: e.wbsn ?? "", vehicle_no: e.vehicle_no ?? "", party: e.party ?? "", checked_name: e.checked_name ?? "", day: d };
      out.push({ key: `e:${e.id}`, entry: e, vals, sort: `${d || "9999"} ${e.entered_at}` });
    }
    return out.sort((a, b) => a.sort.localeCompare(b.sort));
  }, [D, kind, product, since, sinceDay]);

  const needle = q.trim().toLowerCase();
  const shown = lines.filter((l) => !needle || `${Object.values(l.vals).join(" ")} ${l.ticket?.challan_no ?? ""}`.toLowerCase().includes(needle));
  const onSite = D.weigh_ticket.filter((t) => t.direction === "out" && !!product && t.material_id === product && t.second_kg == null).length;

  // After adding a row, put the cursor in its first cell once it is on screen.
  useEffect(() => {
    if (!focusNext.current) return;
    const el = table.current?.querySelector<HTMLInputElement>(`[data-line="${focusNext.current}"][data-c="0"]`);
    if (el) { el.focus(); focusNext.current = null; }
  });

  // Saves go one at a time, in the order they were typed, so a quick run across a row cannot save an older version last.
  const queue = useRef<Promise<void>>(Promise.resolve());
  // The newest version of each sheet row, including changes still being saved.
  const latest = useRef(new Map<string, Row>());
  const save = (ops: Parameters<typeof push>[0], local: () => void) => {
    setError("");
    setSaving((n) => n + 1);
    queue.current = queue.current.then(async () => {
      try {
        await push(ops);
        local();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not save");
      } finally {
        setSaving((n) => n - 1);
      }
    });
  };

  /** Saves one cell. On a weighbridge row the first change makes its sheet row; the ticket itself is left alone. */
  const commit = (line: Line, col: Col, raw: string) => {
    const id = `${line.key}|${col}`;
    setDrafts((d) => { const { [id]: _, ...rest } = d; return rest; });
    const value = raw.trim();
    if (value === line.vals[col]) return;
    if (col === "day" && value && !/^\d{4}-\d{2}-\d{2}$/.test(value)) { setError("Write the date as YYYY-MM-DD, e.g. 2026-12-11."); return; }
    const base: Row = latest.current.get(line.key) ?? line.entry ?? { id: newId(), product: kind, ticket_id: line.ticket!.id, wbsn: null, vehicle_no: null, party: null, checked_name: null, day: null };
    const row: Row = { ...base, [col]: value || null, entered_by: me, entered_at: nowIso() };
    latest.current.set(line.key, row);
    save([{ table: "dispatch_entry", data: row }], () => {
      patch("dispatch_entry", (rows) => [...rows.filter((r) => r.id !== row.id), row]);
      if (latest.current.get(line.key) === row) latest.current.delete(line.key); // saved and on screen: the loaded rows are newest again
    });
  };

  const addRow = () => {
    const row: Row = { id: newId(), product: kind, ticket_id: null, wbsn: null, vehicle_no: null, party: null, checked_name: null, day: dayKey(), entered_by: me, entered_at: nowIso() };
    focusNext.current = `e:${row.id}`;
    latest.current.set(`e:${row.id}`, row);
    setQ("");
    save([{ table: "dispatch_entry", data: row }], () => {
      patch("dispatch_entry", (rows) => [...rows, row]);
      if (latest.current.get(`e:${row.id}`) === row) latest.current.delete(`e:${row.id}`);
    });
  };

  const removeRow = (e: Row) => {
    if (!confirm("Remove this row from the sheet?")) return;
    save([{ table: "dispatch_entry", op: "delete", data: { id: e.id } }], () => patch("dispatch_entry", (rows) => rows.filter((r) => r.id !== e.id)));
  };

  /** Excel-like moves: up and down always; left and right once the cursor is at the edge of the text. */
  const onKey = (ev: KeyboardEvent<HTMLInputElement>, r: number, c: number, line: Line, col: Col) => {
    const el = ev.currentTarget;
    const go = (nr: number, nc: number) => {
      const target = table.current?.querySelector<HTMLInputElement>(`[data-r="${nr}"][data-c="${nc}"]`);
      if (!target) return false;
      ev.preventDefault();
      target.focus();
      return true;
    };
    const atStart = el.selectionStart === 0 && el.selectionEnd === 0;
    const atEnd = el.selectionStart === el.value.length && el.selectionEnd === el.value.length;
    const all = el.selectionStart === 0 && el.selectionEnd === el.value.length;
    if (ev.key === "ArrowUp") go(r - 1, c);
    else if (ev.key === "ArrowDown" || ev.key === "Enter") { if (!go(r + 1, c) && ev.key === "Enter") el.blur(); }
    else if (ev.key === "ArrowLeft" && (atStart || all)) go(r, c - 1);
    else if (ev.key === "ArrowRight" && (atEnd || all)) go(r, c + 1);
    else if (ev.key === "Escape") {
      setDrafts((d) => { const { [`${line.key}|${col}`]: _, ...rest } = d; return rest; });
      el.value = line.vals[col];
      el.select();
    }
  };

  const download = () => {
    const csv = [["S.N.", "WSN", "Vehicle No.", "Party Ref. (Customer)", "Checked By", "Date"],
      ...shown.map((l, i) => [i + 1, l.vals.wbsn, l.vals.vehicle_no, l.vals.party, l.vals.checked_name, l.vals.day ? fmtDay(l.vals.day, mode) : ""])]
      .map((l) => l.map(csvCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${kind}-dispatch-${dayKey()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const th = "border border-slate-300 bg-slate-100 px-2 py-1.5 text-left text-xs font-semibold uppercase tracking-wide text-slate-600";
  const td = "border border-slate-300 p-0";
  const cell = "w-full min-w-0 bg-transparent px-2 py-2 outline-none focus:bg-brand-50 focus:ring-2 focus:ring-inset focus:ring-brand-600";

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="w-40"><Select value={period} onChange={(v) => setPeriod(v || "7")} options={PERIODS} placeholder="Period" /></div>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search WSN, vehicle, party, challan" className="w-72 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm" />
        <span className="text-sm text-slate-500">{shown.length} trucks{onSite ? ` · ${onSite} still on site (not loaded and weighed yet)` : ""}</span>
        {saving ? <span className="text-xs text-slate-500">Saving...</span> : null}
        <span className="ml-auto flex gap-2">
          {canEdit ? <Button kind="soft" small onClick={() => fileInput.current?.click()}>Import from Excel</Button> : null}
          <Button kind="soft" small disabled={!shown.length} onClick={download}>Download for Excel</Button>
        </span>
        <input ref={fileInput} type="file" accept=".xlsx,.csv" className="hidden" onChange={(e) => pickFile(e.target.files?.[0])} />
      </div>
      {error ? <p className="text-sm font-semibold text-red-700">{error}</p> : null}
      {notice ? <p className="text-sm font-semibold text-emerald-700">{notice}</p> : null}
      {importing ? <ImportPreview kind={kind} product={product} file={importing.name} rows={importing.rows} onClose={() => setImporting(null)} onDone={(msg) => { setImporting(null); setNotice(msg); }} /> : null}

      <div className="overflow-x-auto rounded-xl bg-white">
        <table ref={table} className="w-full border-collapse text-sm">
          <thead>
            <tr>
              <th className={`${th} w-14`}>S.N.</th>
              {COLS.map((c) => <th key={c.key} className={`${th} ${c.width}`}>{c.label}</th>)}
              {canEdit ? <th className={`${th} w-10`} /> : null}
            </tr>
          </thead>
          <tbody>
            {shown.map((l, r) => (
              <tr key={l.key} className={l.ticket ? "" : "bg-amber-50/40"}>
                <td className={`${td} px-2 text-slate-500`} title={l.ticket ? "From the weighbridge" : "Added by hand"}>{r + 1}</td>
                {COLS.map((c, ci) => {
                  const id = `${l.key}|${c.key}`;
                  const v = drafts[id] ?? l.vals[c.key];
                  return (
                    <td key={c.key} className={td}>
                      <input
                        value={v}
                        readOnly={!canEdit}
                        data-r={r}
                        data-c={ci}
                        data-line={l.key}
                        placeholder={c.key === "day" ? "YYYY-MM-DD" : ""}
                        title={c.key === "day" && /^\d{4}-\d{2}-\d{2}$/.test(l.vals.day) ? fmtDay(l.vals.day, "np") : undefined}
                        aria-label={`${c.label}, row ${r + 1}`}
                        onFocus={(e) => e.currentTarget.select()}
                        onChange={(e) => setDrafts((d) => ({ ...d, [id]: e.target.value }))}
                        onBlur={(e) => { if (canEdit && drafts[id] !== undefined) commit(l, c.key, e.target.value); }}
                        onKeyDown={(e) => onKey(e, r, ci, l, c.key)}
                        className={`${cell} ${c.key === "vehicle_no" ? "font-semibold" : ""} ${c.key === "day" ? "tabular-nums" : ""}`}
                      />
                    </td>
                  );
                })}
                {canEdit ? (
                  <td className={`${td} text-center`}>
                    {!l.ticket && l.entry ? <button type="button" onClick={() => removeRow(l.entry!)} title="Remove this row" className="px-2 text-lg leading-none text-slate-400 hover:text-red-600">×</button> : null}
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
        {shown.length === 0 ? (
          <p className="border border-t-0 border-slate-300 p-6 text-center text-sm text-slate-500">
            {!product ? `No ${kind} product is set up in Setup lists. Rows you add still appear here.` : `No ${kind} trucks dispatched in this period.`}
          </p>
        ) : null}
      </div>
      {canEdit ? <Button kind="soft" small onClick={addRow}>+ Add row</Button> : null}
      <p className="text-xs text-slate-500">
        Sales trucks from the weighbridge fill in by themselves; tinted rows were added by hand. Type in any cell to change it on this sheet (the weighbridge ticket stays as it was).
        Arrow keys move between cells, Enter moves down, Esc undoes a cell. Dates are YYYY-MM-DD (AD); point at a date to see it in Nepali.
      </p>
    </div>
  );
}

type Plan = ImportRow & { action: "new" | "update" | "skip"; why: string; ticket?: Row; entry?: Row; show: Record<Col, string> };

/** Shows the sheet as it will be imported, row by row, and saves it only when asked. */
function ImportPreview({ kind, product, file, rows, onClose, onDone }: {
  kind: "pellet" | "briquette"; product: string | undefined; file: string; rows: ImportRow[]; onClose: () => void; onDone: (msg: string) => void;
}) {
  const { D, needDays, patch } = useData();
  const { session } = useAuth();
  const me = session!.person.id;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // Load the weighbridge trucks as far back as the sheet goes, so its trucks are matched and not added twice.
  const oldest = rows.map((r) => r.day).filter(Boolean).sort()[0];
  useEffect(() => {
    if (oldest) needDays(Math.ceil((Date.now() - Date.parse(`${oldest}T00:00:00Z`)) / DAY) + 3);
  }, [oldest, needDays]);

  const plan = useMemo((): Plan[] => {
    const tickets = new Map<string, Row>();
    for (const t of D.weigh_ticket) if (t.direction === "out" && product && t.material_id === product) tickets.set(String(t.wbsn), t);
    const entries = (D.dispatch_entry ?? []).filter((e) => e.product === kind);
    const byTicket = new Map(entries.filter((e) => e.ticket_id).map((e) => [e.ticket_id as string, e]));
    const k = (w: unknown, v: unknown, d: unknown) => `${String(w ?? "").trim().toLowerCase()}|${String(v ?? "").replace(/\s+/g, "").toLowerCase()}|${String(d ?? "").slice(0, 10)}`;
    const have = new Set(entries.filter((e) => !e.ticket_id).map((e) => k(e.wbsn, e.vehicle_no, e.day)));
    const seenTickets = new Set<string>();
    const seenRows = new Set<string>();
    return rows.map((r) => {
      const t = r.wbsn ? tickets.get(r.wbsn) : undefined;
      if (t) {
        const e = byTicket.get(t.id);
        // Blank cells in the sheet keep what is on the sheet now.
        const now = {
          wbsn: e?.wbsn ?? String(t.wbsn), vehicle_no: e?.vehicle_no ?? t.vehicle_no ?? "", party: e?.party ?? D.buyer.find((b) => b.id === t.buyer_id)?.name ?? "",
          checked_name: e?.checked_name ?? personName(D, t.entered_by), day: day10(e?.day) || dayKey(t.first_at),
        };
        const show = { wbsn: r.wbsn, vehicle_no: r.vehicle_no || now.vehicle_no, party: r.party || now.party, checked_name: r.checked_name || now.checked_name, day: r.day || now.day };
        if (seenTickets.has(t.id)) return { ...r, action: "skip", why: "Same WSN twice in the file", show };
        seenTickets.add(t.id);
        const same = (Object.keys(show) as Col[]).every((c) => show[c] === now[c]);
        return { ...r, action: same ? "skip" : "update", why: same ? "Already on the sheet" : "Weighbridge truck: updates its row", ticket: t, entry: e, show };
      }
      const show = { wbsn: r.wbsn, vehicle_no: r.vehicle_no, party: r.party, checked_name: r.checked_name, day: r.day };
      const key = k(r.wbsn, r.vehicle_no, r.day);
      if (have.has(key)) return { ...r, action: "skip", why: "Already on the sheet", show };
      if (seenRows.has(key)) return { ...r, action: "skip", why: "Same row twice in the file", show };
      seenRows.add(key);
      return { ...r, action: "new", why: "New row", show };
    });
  }, [D, rows, kind, product]);

  const n = { new: plan.filter((p) => p.action === "new").length, update: plan.filter((p) => p.action === "update").length, skip: plan.filter((p) => p.action === "skip").length };
  const badDates = plan.filter((p) => p.badDate && p.action !== "skip").length;

  const run = async () => {
    setBusy(true); setError("");
    const at = nowIso();
    const saved: Row[] = [];
    for (const p of plan) {
      if (p.action === "new") {
        saved.push({ id: newId(), product: kind, ticket_id: null, wbsn: p.wbsn || null, vehicle_no: p.vehicle_no || null, party: p.party || null, checked_name: p.checked_name || null, day: p.day || null, entered_by: me, entered_at: at });
      } else if (p.action === "update") {
        const base: Row = p.entry ?? { id: newId(), product: kind, ticket_id: p.ticket!.id, wbsn: null, vehicle_no: null, party: null, checked_name: null, day: null };
        const set = (v: string, old: unknown) => (v ? v : (old as string | null) ?? null);
        saved.push({ ...base, vehicle_no: set(p.vehicle_no, base.vehicle_no), party: set(p.party, base.party), checked_name: set(p.checked_name, base.checked_name), day: set(p.day, base.day), entered_by: me, entered_at: at });
      }
    }
    try {
      for (let i = 0; i < saved.length; i += 100) await push(saved.slice(i, i + 100).map((data) => ({ table: "dispatch_entry", data })));
      const ids = new Set(saved.map((r) => r.id));
      patch("dispatch_entry", (rs) => [...rs.filter((r) => !ids.has(r.id)), ...saved]);
      onDone(`Imported ${file}: ${n.new} new row${n.new === 1 ? "" : "s"}, ${n.update} weighbridge row${n.update === 1 ? "" : "s"} updated${n.skip ? `, ${n.skip} already there` : ""}.`);
    } catch (e) {
      // Batches before the failed one were saved; reloading shows them, and importing again skips them.
      setError(`${e instanceof Error ? e.message : "Could not save"}. Rows saved before this were kept; importing the file again skips them.`);
      setBusy(false);
    }
  };

  const th = "sticky top-0 border border-slate-300 bg-slate-100 px-2 py-1.5 text-left text-xs font-semibold uppercase tracking-wide text-slate-600";
  const td = "border border-slate-200 px-2 py-1.5";
  const tone = { new: "bg-amber-50/60", update: "", skip: "text-slate-400 line-through decoration-slate-300" };
  return (
    <Modal title={`Import into ${kind === "pellet" ? "Pellets" : "Briquette"} dispatch`} onClose={busy ? () => {} : onClose} wide>
      <p className="mb-2 text-sm text-slate-600">
        <b>{file}</b>: {plan.length} row{plan.length === 1 ? "" : "s"} read. This is how they will go on the sheet. Nothing is saved until you press Import.
      </p>
      <div className="mb-3 flex flex-wrap gap-2 text-xs font-semibold">
        <span className="rounded-full bg-amber-100 px-2 py-1 text-amber-800">{n.new} new</span>
        <span className="rounded-full bg-slate-100 px-2 py-1 text-slate-700">{n.update} weighbridge truck{n.update === 1 ? "" : "s"} updated</span>
        <span className="rounded-full bg-slate-100 px-2 py-1 text-slate-500">{n.skip} skipped</span>
        {badDates ? <span className="rounded-full bg-red-50 px-2 py-1 text-red-700">{badDates} date{badDates === 1 ? "" : "s"} not understood (left empty)</span> : null}
      </div>
      <div className="max-h-[55vh] overflow-auto rounded-lg border border-slate-200">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr>
              <th className={th}>S.N.</th>
              {COLS.map((c) => <th key={c.key} className={th}>{c.label}</th>)}
              <th className={th}>What happens</th>
            </tr>
          </thead>
          <tbody>
            {plan.map((p, i) => (
              <tr key={i} className={tone[p.action]} title={`Line ${p.line} of the sheet`}>
                <td className={`${td} text-slate-500`}>{i + 1}</td>
                <td className={td}>{p.show.wbsn}</td>
                <td className={`${td} font-semibold`}>{p.show.vehicle_no}</td>
                <td className={td}>{p.show.party}</td>
                <td className={td}>{p.show.checked_name}</td>
                <td className={`${td} tabular-nums ${p.badDate ? "text-red-700" : ""}`}>{p.show.day || (p.badDate ? "not understood" : "")}</td>
                <td className={`${td} whitespace-nowrap text-xs no-underline`} style={{ textDecoration: "none" }}>{p.why}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-slate-500">
        A row whose WSN matches a weighbridge truck updates that truck's row (blank cells keep what is there). Other rows are added as new rows. Rows already on the sheet are skipped.
      </p>
      <div className="mt-3"><ErrorText text={error} /></div>
      <div className="mt-4 flex justify-end gap-2">
        <Button kind="ghost" disabled={busy} onClick={onClose}>Cancel</Button>
        <Button disabled={busy || n.new + n.update === 0} onClick={run}>{busy ? "Importing..." : `Import ${n.new + n.update} row${n.new + n.update === 1 ? "" : "s"}`}</Button>
      </div>
    </Modal>
  );
}
