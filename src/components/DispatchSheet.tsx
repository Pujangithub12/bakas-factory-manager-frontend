// The Store page's pellet and briquette dispatch sheets. Sales trucks from the weighbridge fill in by themselves; the store
// can type over any cell and add rows of its own, like a spreadsheet. What is typed is saved in dispatch_entry, never on
// the weighbridge ticket. Arrow keys move between cells, Enter moves down, Esc undoes the cell.
import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { useData } from "../lib/data";
import { useAuth } from "../lib/auth";
import { ApiError, newId, push } from "../lib/api";
import { bsKey, fmtDay, monthLabel, useDateMode } from "../lib/nepali";
import PeriodPicker, { defaultPeriod, periodRange, type Period } from "./PeriodPicker";
import TruckCharts from "./TruckCharts";
import { excelCharts } from "../lib/chartData";
import { Button, ErrorText, Modal } from "./ui";
import { downloadXlsx } from "../lib/excelOut";
import { headerFields, readDate, readKg, readSheetFile, type ImportRow } from "../lib/importSheet";
import { personName, ticketNet } from "../shared/rules";
import { briquetteId, pelletId } from "../shared/money";
import { DAY, dayKey, nowIso, type Row } from "../shared/time";

/** The cells that can be typed in, in order, with the dispatch_entry column each one saves to. */
const COLS = [
  { key: "wbsn", label: "WSN", width: "w-24" },
  { key: "vehicle_no", label: "Vehicle No.", width: "w-40" },
  { key: "net_kg", label: "Net Wt. (kg)", width: "w-32" },
  { key: "party", label: "Party Ref. (Customer)", width: "" },
  { key: "sub_party", label: "Sub Party", width: "w-44" },
  { key: "location", label: "Location", width: "w-40" },
  { key: "checked_name", label: "Checked By", width: "w-44" },
  { key: "day", label: "Date", width: "w-36" },
] as const;
type Col = (typeof COLS)[number]["key"];
const GROUPINGS = [{ key: "party", label: "Party" }, { key: "vehicle", label: "Vehicle" }];
type Line = { key: string; ticket?: Row; entry?: Row; vals: Record<Col, string>; sort: string; away?: boolean };

const day10 = (v: unknown) => (v ? String(v).slice(0, 10) : "");
/** Dates on the sheet are Nepali (Bikram Sambat) in plain digits, e.g. 2083-08-25, so they copy into Excel as they look. */
const showDay = (k: string) => (/^\d{4}-\d{2}-\d{2}$/.test(k) ? bsKey(k) : k);
const shownVal = (l: Line, col: Col) => (col === "day" ? showDay(l.vals.day) : l.vals[col]);
/** A weighbridge truck's weight is the weighbridge's; only rows added by hand take a typed one. */
const locked = (l: { ticket?: Row }, col: Col) => col === "net_kg" && !!l.ticket;
const kgText = (v: unknown) => (v == null || v === "" ? "" : String(Math.round(Number(v))));

export default function DispatchSheet({ kind }: { kind: "pellet" | "briquette" }) {
  const { D, needDays, patch } = useData();
  const { session } = useAuth();
  const me = session!.person.id;
  const [period, setPeriod] = useState<Period>(defaultPeriod);
  const [q, setQ] = useState("");
  const [charts, setCharts] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(0);
  const table = useRef<HTMLTableElement>(null);
  const focusNext = useRef<string | null>(null);
  const { from, to } = periodRange(period);
  useEffect(() => needDays(Math.ceil((Date.now() - Date.parse(`${from}T00:00:00Z`)) / DAY) + 3), [from, needDays]);
  const canEdit = session!.roles.some((r) => ["Store", "Owner", "Manager", "Supervisor"].includes(r));
  const fileInput = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState<{ name: string; rows: ImportRow[] } | null>(null);
  const [notice, setNotice] = useState("");
  /** Rows ticked for deleting: ids of rows added by hand (weighbridge trucks cannot be deleted here). */
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const pickFile = async (f: File | undefined) => {
    if (fileInput.current) fileInput.current.value = ""; // the same file can be chosen again
    if (!f) return;
    setError(""); setNotice("");
    try {
      const rows = await readSheetFile(f, "dispatch");
      if (!rows.length) throw new Error("No trucks found in this sheet.");
      setImporting({ name: f.name, rows });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not read the file");
    }
  };

  const product = kind === "pellet" ? pelletId(D) : briquetteId(D);
  // Rows changed while the sheet is open stay where they were, like in Excel, even when their new date is outside the period
  // or sorts elsewhere. Picking another period lets them go to where their dates put them.
  const kept = useRef(new Map<string, string>());
  const keptFor = useRef("");
  if (keptFor.current !== `${from}|${to}`) { keptFor.current = `${from}|${to}`; kept.current.clear(); }
  // New rows get the date being looked at: the chosen date, or today (or the month's last day) otherwise.
  const newRowDay = period.kind === "day" ? period.anchor : dayKey() <= to ? dayKey() : to;

  // Saves go one at a time, in the order they were typed, so a quick run across a row cannot save an older version last.
  const queue = useRef<Promise<void>>(Promise.resolve());
  // The newest version of each sheet row, including changes still being saved.
  const latest = useRef(new Map<string, Row>());
  const today = dayKey();
  // A period that reaches today also shows rows dated after today, so a date typed ahead by mistake is not lost from view.
  const until = to >= today ? "9999-12-31" : to;

  const lines = useMemo(() => {
    // Saved rows, with any change still being saved (or waiting for the server to come back) shown over them.
    const byId = new Map((D.dispatch_entry ?? []).map((e) => [e.id as string, e]));
    for (const r of latest.current.values()) byId.set(r.id as string, r);
    const entries = [...byId.values()].filter((e) => e.product === kind);
    const byTicket = new Map(entries.filter((e) => e.ticket_id).map((e) => [e.ticket_id as string, e]));
    const out: Line[] = [];
    const place = (l: Line, inPeriod: boolean) => {
      const k = kept.current.get(l.key);
      if (k) out.push({ ...l, sort: k, away: !inPeriod });
      else if (inPeriod) out.push(l);
    };
    for (const t of D.weigh_ticket) {
      if (t.direction !== "out" || !product || t.material_id !== product || t.second_kg == null) continue;
      const e = byTicket.get(t.id);
      const vals = {
        wbsn: e?.wbsn ?? String(t.wbsn ?? ""),
        vehicle_no: e?.vehicle_no ?? t.vehicle_no ?? "",
        net_kg: kgText(ticketNet(t)),
        party: e?.party ?? D.buyer.find((b) => b.id === t.buyer_id)?.name ?? "",
        sub_party: e?.sub_party ?? "",
        location: e?.location ?? "",
        checked_name: e?.checked_name ?? personName(D, t.entered_by),
        day: day10(e?.day) || dayKey(t.first_at),
      };
      place({ key: `t:${t.id}`, ticket: t, entry: e, vals, sort: `${vals.day} ${t.first_at}` }, vals.day >= from && vals.day <= until);
    }
    // Rows added by hand: those dated in the period, and any not dated yet.
    for (const e of entries) {
      if (e.ticket_id) continue;
      const d = day10(e.day);
      const vals = { wbsn: e.wbsn ?? "", vehicle_no: e.vehicle_no ?? "", net_kg: kgText(e.net_kg), party: e.party ?? "", sub_party: e.sub_party ?? "", location: e.location ?? "", checked_name: e.checked_name ?? "", day: d };
      place({ key: `e:${e.id}`, entry: e, vals, sort: `${d || "9999"} ${e.added_at ?? e.entered_at}` }, !d || (d >= from && d <= until));
    }
    return out.sort((a, b) => a.sort.localeCompare(b.sort));
    // `saving` redraws the sheet as changes are saved or wait to be.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [D, kind, product, from, until, saving]);

  const needle = q.trim().toLowerCase();
  const shown = lines.filter((l) => !needle || `${Object.values(l.vals).join(" ")} ${showDay(l.vals.day)} ${l.ticket?.challan_no ?? ""}`.toLowerCase().includes(needle));
  const awayCount = shown.filter((l) => l.away).length;
  const ahead = shown.filter((l) => l.vals.day > today).length;
  const what = kind === "pellet" ? "Pellets dispatched" : "Briquettes dispatched";
  const chartRows = useMemo(
    () => shown.filter((l) => l.vals.day).map((l) => ({ day: l.vals.day, tons: l.vals.net_kg === "" ? null : Number(l.vals.net_kg) / 1000, by: { party: l.vals.party, vehicle: l.vals.vehicle_no, checked: l.vals.checked_name } })),
    [shown],
  );
  const totalKg = shown.reduce((n, l) => n + (Number(l.vals.net_kg) || 0), 0);
  // "Exported": everything dispatched in the chosen month. Only on the month view, and not narrowed by the search box.
  const [dateMode] = useDateMode();
  const monthRows = period.kind === "month" ? lines.filter((l) => !l.away) : [];
  const exportedKg = monthRows.reduce((n, l) => n + (Number(l.vals.net_kg) || 0), 0);
  const onSite = D.weigh_ticket.filter((t) => t.direction === "out" && !!product && t.material_id === product && t.second_kg == null).length;

  // After adding a row, put the cursor in its first cell once it is on screen.
  useEffect(() => {
    if (!focusNext.current) return;
    const el = table.current?.querySelector<HTMLInputElement>(`[data-line="${focusNext.current}"][data-c="0"]`);
    if (el) { el.focus(); focusNext.current = null; }
  });

  const save = (ops: Parameters<typeof push>[0], local: () => void, refused?: () => void) => {
    setError("");
    setSaving((n) => n + 1);
    queue.current = queue.current.then(async () => {
      // If the server cannot be reached (internet down, server restarting), the change stays on screen and is tried again.
      for (let attempt = 1; ; attempt++) {
        try {
          await push(ops);
          local();
          if (attempt > 1) setError("");
          break;
        } catch (e) {
          const retry = e instanceof ApiError && (e.status === 0 || e.status >= 500);
          if (retry && attempt < 40) {
            setError("Cannot reach the server. Your changes are kept on screen and will be saved when it is back - do not close this page.");
            await new Promise((r) => setTimeout(r, Math.min(15_000, 2000 * attempt)));
            continue;
          }
          setError(e instanceof Error ? e.message : "Could not save");
          refused?.(); // the server said no: show what is really saved
          break;
        }
      }
      setSaving((n) => n - 1);
    });
  };

  /** Saves one cell. On a weighbridge row the first change makes its sheet row; the ticket itself is left alone. */
  /** The sheet row with some cells changed. On a weighbridge row the first change makes its sheet row. */
  /** A time for a new row, later than the last one given, so rows added together keep their order. */
  const lastStamp = useRef(0);
  const stamp = () => { lastStamp.current = Math.max(Date.now(), lastStamp.current + 1); return new Date(lastStamp.current).toISOString(); };
  const changed = (key: string, line: Line | undefined, changes: Partial<Record<Col, string | number | null>>): Row => {
    const base: Row = latest.current.get(key) ?? line?.entry ?? (line?.ticket
      ? { id: newId(), product: kind, ticket_id: line.ticket.id, wbsn: null, vehicle_no: null, net_kg: null, party: null, sub_party: null, location: null, checked_name: null, day: null }
      : { id: newId(), product: kind, ticket_id: null, wbsn: null, vehicle_no: null, net_kg: null, party: null, sub_party: null, location: null, checked_name: null, day: newRowDay });
    // added_at is set once, when the row first goes on the sheet; entered_at changes with every edit.
    const row: Row = { ...base, ...changes, entered_by: me, entered_at: nowIso(), added_at: base.added_at ?? base.entered_at ?? stamp() };
    latest.current.set(key, row);
    return row;
  };
  const saveRows = (rows: { key: string; row: Row }[]) =>
    save(rows.map((x) => ({ table: "dispatch_entry", data: x.row })), () => {
      const ids = new Set(rows.map((x) => x.row.id));
      patch("dispatch_entry", (rs) => [...rs.filter((r) => !ids.has(r.id)), ...rows.map((x) => x.row)]);
      // Saved and on screen: the loaded rows are the newest again.
      for (const x of rows) if (latest.current.get(x.key) === x.row) latest.current.delete(x.key);
    }, () => { for (const x of rows) if (latest.current.get(x.key) === x.row) latest.current.delete(x.key); });
  const keep = (key: string, sort: string) => { if (!kept.current.has(key)) kept.current.set(key, sort); };
  /** A date typed or pasted: Nepali (2083-08-25) or English (2026-12-11), in either digits. */
  const dayOf = (raw: string): string | null | undefined => (raw.trim() === "" ? null : readDate(raw.trim()) ?? undefined);

  /** Saves one cell. */
  const commit = (line: Line, col: Col, raw: string) => {
    const id = `${line.key}|${col}`;
    setDrafts((d) => { const { [id]: _, ...rest } = d; return rest; });
    const value = raw.trim();
    if (value === shownVal(line, col)) return;
    let v: string | number | null = value || null;
    if (locked(line, col)) return;
    if (col === "net_kg" && value) {
      const n = readKg(value);
      if (n == null) { setError("Write the net weight in kilograms, e.g. 14395."); return; }
      if (String(n) === line.vals.net_kg) return;
      v = n;
    }
    if (col === "day") {
      const k = dayOf(value);
      if (k === undefined) { setError("Date not understood. Write it in Nepali as 2083-08-25 or 25-8-083 (day-month-year)."); return; }
      if (k === line.vals.day) return;
      if (k && k > dayKey()) setNotice(`Check the date: ${fmtDay(k, "np")} (${fmtDay(k, "en")}) is after today.`);
      v = k;
    }
    keep(line.key, line.sort);
    saveRows([{ key: line.key, row: changed(line.key, line, { [col]: v }) }]);
  };

  /** Pasting several cells from Excel fills the sheet from this cell, right and down, adding rows when it runs out. */
  const onPaste = (ev: ClipboardEvent<HTMLInputElement>, r: number, c: number) => {
    const text = ev.clipboardData.getData("text/plain").replace(/\r/g, "").replace(/\n$/, "");
    if (!text.includes("\t") && !text.includes("\n")) return; // one cell: an ordinary paste
    ev.preventDefault();
    if (!canEdit) return;
    setError(""); setNotice("");
    const grid = text.split("\n").map((l) => l.split("\t"));
    // A block copied with its heading row goes in by column name, whichever cell it is pasted into; columns the sheet does not have
    // (Month, S.N.) are left out.
    const head = headerFields(grid[0], "dispatch");
    if (head) grid.shift();
    if (!grid.length) return;
    const out: { key: string; row: Row }[] = [];
    let bad = 0, badKg = 0, added = 0, future = 0;
    grid.forEach((cells, i) => {
      const changes: Partial<Record<Col, string | number | null>> = {};
      const line = shown[r + i];
      cells.forEach((raw, j) => {
        // By name: only the columns this sheet has (Material or Collected area in the block are left out).
        const named = head?.[j];
        const col = head ? COLS.find((x) => x.key === named)?.key : COLS[c + j]?.key;
        if (!col) return;
        if (line && locked(line, col)) return;
        if (col === "net_kg") {
          const n = readKg(raw);
          if (n == null && raw.trim()) badKg++;
          else changes.net_kg = n;
        } else if (col === "day") {
          const k = dayOf(raw);
          // Not understood: an existing row keeps its date; a new row is left without one, not given today's.
          if (k === undefined) { bad++; if (!line) changes.day = null; }
          else changes.day = k;
        } else changes[col] = raw.trim() || null;
      });
      if (typeof changes.day === "string" && changes.day > dayKey()) future++;
      if (!Object.values(changes).some((v) => v != null)) return;
      const key = line ? line.key : `e:new-${i}`;
      const row = changed(key, line, changes);
      // Pasted rows keep their places; added ones go after the last row on screen.
      keep(line ? key : `e:${row.id}`, line ? line.sort : `${shown[shown.length - 1]?.sort ?? ""}~${String(i).padStart(4, "0")}`);
      if (!line) { latest.current.delete(key); latest.current.set(`e:${row.id}`, row); added++; }
      out.push({ key: line ? key : `e:${row.id}`, row });
    });
    if (!out.length) return;
    setDrafts({});
    saveRows(out);
    setNotice(`Pasted ${grid.length} row${grid.length === 1 ? "" : "s"}${added ? `, ${added} added` : ""}.${bad ? ` ${bad} date${bad === 1 ? " was" : "s were"} not understood (left blank on new rows, unchanged on others).` : ""}${badKg ? ` ${badKg} weight${badKg === 1 ? " was" : "s were"} not understood and left as ${badKg === 1 ? "it was" : "they were"}.` : ""}${future ? ` Check the dates: ${future} ${future === 1 ? "is" : "are"} after today.` : ""}`);
  };

  const addRow = () => {
    const row: Row = { id: newId(), product: kind, ticket_id: null, wbsn: null, vehicle_no: null, net_kg: null, party: null, sub_party: null, location: null, checked_name: null, day: newRowDay, entered_by: me, entered_at: nowIso(), added_at: stamp() };
    focusNext.current = `e:${row.id}`;
    keep(`e:${row.id}`, `${shown[shown.length - 1]?.sort ?? ""}~${row.entered_at}`);
    latest.current.set(`e:${row.id}`, row);
    setQ("");
    save([{ table: "dispatch_entry", data: row }], () => {
      patch("dispatch_entry", (rows) => [...rows, row]);
      if (latest.current.get(`e:${row.id}`) === row) latest.current.delete(`e:${row.id}`);
    }, () => { if (latest.current.get(`e:${row.id}`) === row) latest.current.delete(`e:${row.id}`); });
  };

  // Another period starts with nothing ticked, so rows no longer on screen cannot be deleted by mistake.
  useEffect(() => setPicked(new Set()), [from, to]);
  const removable = shown.filter((l) => !l.ticket && l.entry);
  const pickedRows = removable.filter((l) => picked.has(l.entry!.id as string));
  const allPicked = removable.length > 0 && pickedRows.length === removable.length;
  const pickAll = (on: boolean) => setPicked(on ? new Set(removable.map((l) => l.entry!.id as string)) : new Set());
  const pickOne = (id: string, on: boolean) => setPicked((p) => { const n = new Set(p); if (on) n.add(id); else n.delete(id); return n; });
  const deletePicked = () => {
    const ids = pickedRows.map((l) => l.entry!.id as string);
    if (!ids.length) return;
    if (!confirm(`Delete ${ids.length} row${ids.length === 1 ? "" : "s"} from the ${kind} dispatch sheet? This cannot be undone.`)) return;
    setNotice("");
    for (let i = 0; i < ids.length; i += 100) {
      const part = new Set(ids.slice(i, i + 100));
      save([...part].map((id) => ({ table: "dispatch_entry", op: "delete" as const, data: { id } })), () => {
        for (const id of part) { latest.current.delete(`e:${id}`); kept.current.delete(`e:${id}`); }
        patch("dispatch_entry", (rows) => rows.filter((r) => !part.has(r.id as string)));
      });
    }
    setPicked(new Set());
    setNotice(`Deleted ${ids.length} row${ids.length === 1 ? "" : "s"}.`);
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
      el.value = shownVal(line, col);
      el.select();
    }
  };

  /** A real Excel file: the Date column is an Excel date (AD) and the Nepali miti sits next to it as text. */
  const download = () =>
    downloadXlsx(`${kind}-dispatch-${dayKey()}.xlsx`, [
      { header: "S.N.", width: 6 }, { header: "WSN", width: 12 }, { header: "Vehicle No.", width: 16 }, { header: "Net Wt. (kg)", width: 13 },
      { header: "Party Ref. (Customer)", width: 28 }, { header: "Sub Party", width: 22 }, { header: "Location", width: 18 }, { header: "Checked By", width: 18 }, { header: "Date", width: 12 }, { header: "Miti (BS)", width: 12 },
    ], [
      ...shown.map((l, i) => [i + 1, l.vals.wbsn, l.vals.vehicle_no, l.vals.net_kg === "" ? null : Number(l.vals.net_kg), l.vals.party, l.vals.sub_party, l.vals.location, l.vals.checked_name, { day: l.vals.day }, showDay(l.vals.day)]),
      ...(totalKg ? [[null, null, "Total", totalKg]] : []),
    ], excelCharts(chartRows, from, to, period.kind === "all", what, GROUPINGS)).catch((e) => setError(e instanceof Error ? e.message : "Could not make the Excel file"));

  const th = "border border-slate-300 bg-slate-100 px-2 py-1.5 text-left text-xs font-semibold uppercase tracking-wide text-slate-600";
  const td = "border border-slate-300 p-0";
  const cell = "w-full min-w-0 bg-transparent px-2 py-2 outline-none focus:bg-brand-50 focus:ring-2 focus:ring-inset focus:ring-brand-600";

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <PeriodPicker value={period} onChange={setPeriod} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search WSN, vehicle, party, challan" className="w-72 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm" />
        <span className="text-sm text-slate-500">{shown.length} trucks{totalKg ? ` · ${totalKg.toLocaleString("en-IN")} kg` : ""}{onSite ? ` · ${onSite} still on site (not loaded and weighed yet)` : ""}</span>
        {saving ? <span className="text-xs text-slate-500">Saving...</span> : null}
        <span className="ml-auto flex gap-2">
          {pickedRows.length ? (
            <>
              <Button kind="ghost" small onClick={() => pickAll(false)}>Clear selection</Button>
              <Button kind="danger" small onClick={deletePicked}>Delete {pickedRows.length} selected</Button>
            </>
          ) : null}
          {canEdit ? <Button kind="soft" small onClick={() => fileInput.current?.click()}>Import from Excel</Button> : null}
          <Button kind={charts ? "primary" : "soft"} small onClick={() => setCharts(!charts)}>{charts ? "Hide charts" : "Show charts"}</Button>
          <Button kind="soft" small disabled={!shown.length} onClick={download}>Download for Excel</Button>
        </span>
        <input ref={fileInput} type="file" accept=".xlsx,.csv" className="hidden" onChange={(e) => pickFile(e.target.files?.[0])} />
      </div>
      {period.kind === "month" ? (
        <div className="inline-flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-xl border border-brand-200 bg-brand-50 px-4 py-2.5" aria-label="Exported this month">
          <span className="text-xs font-semibold uppercase tracking-wide text-brand-800">Exported · {monthLabel(period.anchor, dateMode)}</span>
          <span className="text-lg font-bold tabular-nums text-slate-900">{(exportedKg / 1000).toLocaleString("en-IN", { maximumFractionDigits: 2 })} t</span>
          <span className="text-sm text-slate-600">{monthRows.length} truck{monthRows.length === 1 ? "" : "s"} · {Math.round(exportedKg).toLocaleString("en-IN")} kg</span>
        </div>
      ) : null}
      {error ? <p className="text-sm font-semibold text-red-700">{error}</p> : null}
      {notice ? <p className="text-sm font-semibold text-emerald-700">{notice}</p> : null}
      {importing ? <ImportPreview kind={kind} product={product} file={importing.name} rows={importing.rows} onClose={() => setImporting(null)} onDone={(msg) => { setImporting(null); setNotice(msg); }} /> : null}

      {charts ? (
        <TruckCharts
          rows={chartRows} from={from} to={to} fit={period.kind === "all"} what={what} groupings={GROUPINGS} />
      ) : null}

      <div className="overflow-x-auto rounded-xl bg-white">
        <table ref={table} className="w-full border-collapse text-sm">
          <thead>
            <tr>
              {canEdit ? (
                <th className={`${th} w-9 text-center`}>
                  <input type="checkbox" aria-label="Select all rows added by hand" title="Select all rows added by hand that are on screen (weighbridge trucks cannot be deleted)"
                    checked={allPicked} disabled={!removable.length}
                    ref={(el) => { if (el) el.indeterminate = pickedRows.length > 0 && !allPicked; }}
                    onChange={(e) => pickAll(e.target.checked)} />
                </th>
              ) : null}
              <th className={`${th} w-14`}>S.N.</th>
              {COLS.map((c) => <th key={c.key} className={`${th} ${c.width}`}>{c.label}</th>)}
              {canEdit ? <th className={`${th} w-10`} /> : null}
            </tr>
          </thead>
          <tbody>
            {shown.map((l, r) => (
              <tr key={l.key} className={l.ticket ? "" : "bg-amber-50/40"} title={l.away ? "Dated outside this period: it stays here while you work and leaves the list when you pick another period." : undefined}>
                {canEdit ? (
                  <td className={`${td} text-center`}>
                    {l.entry && !l.ticket ? (
                      <input type="checkbox" aria-label={`Select row ${r + 1}`} checked={picked.has(l.entry.id as string)} onChange={(e) => pickOne(l.entry!.id as string, e.target.checked)} />
                    ) : (
                      <input type="checkbox" disabled aria-label={`Row ${r + 1} is from the weighbridge`} title="From the weighbridge: cannot be deleted here" />
                    )}
                  </td>
                ) : null}
                <td className={`${td} px-2 text-slate-500`} title={l.ticket ? "From the weighbridge" : "Added by hand"}>{r + 1}</td>
                {COLS.map((c, ci) => {
                  const id = `${l.key}|${c.key}`;
                  const v = drafts[id] ?? shownVal(l, c.key);
                  return (
                    <td key={c.key} className={td}>
                      <input
                        value={v}
                        readOnly={!canEdit || locked(l, c.key)}
                        data-r={r}
                        data-c={ci}
                        data-line={l.key}
                        placeholder={c.key === "day" ? "2083-08-25" : ""}
                        inputMode={c.key === "net_kg" ? "numeric" : undefined}
                        title={locked(l, c.key) ? "From the weighbridge" : c.key === "day" && /^\d{4}-\d{2}-\d{2}$/.test(l.vals.day) ? `${fmtDay(l.vals.day, "np")} (${fmtDay(l.vals.day, "en")})` : undefined}
                        aria-label={`${c.label}, row ${r + 1}`}
                        onFocus={(e) => e.currentTarget.select()}
                        onChange={(e) => setDrafts((d) => ({ ...d, [id]: e.target.value }))}
                        onBlur={(e) => { if (canEdit && drafts[id] !== undefined) commit(l, c.key, e.target.value); }}
                        onKeyDown={(e) => onKey(e, r, ci, l, c.key)}
                        onPaste={(e) => onPaste(e, r, ci)}
                        className={`${cell} ${c.key === "vehicle_no" ? "font-semibold" : ""} ${c.key === "day" ? "tabular-nums" : ""} ${c.key === "net_kg" ? "text-right tabular-nums" : ""} ${locked(l, c.key) ? "text-slate-600" : ""}`}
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
      {ahead ? (
        <p className="text-xs font-semibold text-amber-800">
          {ahead} row{ahead === 1 ? " is" : "s are"} dated after today. {ahead === 1 ? "It is" : "They are"} shown while the period reaches today; check the date{ahead === 1 ? "" : "s"} if that is a mistake.
        </p>
      ) : null}
      {awayCount ? (
        <p className="text-xs font-semibold text-amber-800">
          {awayCount} row{awayCount === 1 ? " you changed is" : "s you changed are"} dated outside this period. {awayCount === 1 ? "It stays" : "They stay"} on screen while you work; pick that date or month above to find {awayCount === 1 ? "it" : "them"} later.
        </p>
      ) : null}
      <p className="text-xs text-slate-500">
        Sales trucks from the weighbridge fill in by themselves; tinted rows were added by hand. Type in any cell to change it on this sheet (the weighbridge ticket stays as it was). A weighbridge truck's net weight comes from the weighbridge and cannot be typed over; type the weight on rows added by hand.
        Arrow keys move between cells, Enter moves down, Esc undoes a cell. Paste a block copied from Excel to fill several cells at once; rows are added as needed, dated as chosen above.
        Dates are Nepali (2083-08-25); an English date typed in is changed to Nepali.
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
          wbsn: e?.wbsn ?? String(t.wbsn), vehicle_no: e?.vehicle_no ?? t.vehicle_no ?? "", net_kg: kgText(ticketNet(t)), party: e?.party ?? D.buyer.find((b) => b.id === t.buyer_id)?.name ?? "", sub_party: e?.sub_party ?? "", location: e?.location ?? "",
          checked_name: e?.checked_name ?? personName(D, t.entered_by), day: day10(e?.day) || dayKey(t.first_at),
        };
        const show = { wbsn: r.wbsn, vehicle_no: r.vehicle_no || now.vehicle_no, net_kg: now.net_kg, party: r.party || now.party, sub_party: r.sub_party || now.sub_party, location: r.location || now.location, checked_name: r.checked_name || now.checked_name, day: r.day || now.day };
        if (seenTickets.has(t.id)) return { ...r, action: "skip", why: "Same WSN twice in the file", show };
        seenTickets.add(t.id);
        const same = (Object.keys(show) as Col[]).every((c) => show[c] === now[c]);
        return { ...r, action: same ? "skip" : "update", why: same ? "Already on the sheet" : "Weighbridge truck: updates its row", ticket: t, entry: e, show };
      }
      const show = { wbsn: r.wbsn, vehicle_no: r.vehicle_no, net_kg: r.net_kg, party: r.party, sub_party: r.sub_party, location: r.location, checked_name: r.checked_name, day: r.day };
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
        saved.push({ id: newId(), product: kind, ticket_id: null, wbsn: p.wbsn || null, vehicle_no: p.vehicle_no || null, net_kg: p.net_kg ? Number(p.net_kg) : null, party: p.party || null, sub_party: p.sub_party || null, location: p.location || null, checked_name: p.checked_name || null, day: p.day || null, entered_by: me, entered_at: at, added_at: new Date(Date.parse(at) + saved.length).toISOString() });
      } else if (p.action === "update") {
        const base: Row = p.entry ?? { id: newId(), product: kind, ticket_id: p.ticket!.id, wbsn: null, vehicle_no: null, net_kg: null, party: null, sub_party: null, location: null, checked_name: null, day: null };
        const set = (v: string, old: unknown) => (v ? v : (old as string | null) ?? null);
        saved.push({ ...base, vehicle_no: set(p.vehicle_no, base.vehicle_no), party: set(p.party, base.party), sub_party: set(p.sub_party, base.sub_party), location: set(p.location, base.location), checked_name: set(p.checked_name, base.checked_name), day: set(p.day, base.day), entered_by: me, entered_at: at });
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
                <td className={`${td} text-right tabular-nums`}>{p.show.net_kg ? Number(p.show.net_kg).toLocaleString("en-IN") : ""}</td>
                <td className={td}>{p.show.party}</td>
                <td className={td}>{p.show.sub_party}</td>
                <td className={td}>{p.show.location}</td>
                <td className={td}>{p.show.checked_name}</td>
                <td className={`${td} tabular-nums ${p.badDate ? "text-red-700" : ""}`}>{p.show.day ? showDay(p.show.day) : p.badDate ? "not understood" : ""}</td>
                <td className={`${td} whitespace-nowrap text-xs no-underline`} style={{ textDecoration: "none" }}>{p.why}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-slate-500">
        A row whose WSN matches a weighbridge truck updates that truck's row (blank cells keep what is there; its weight stays the weighbridge's). Other rows are added as new rows. Rows already on the sheet are skipped.
      </p>
      <div className="mt-3"><ErrorText text={error} /></div>
      <div className="mt-4 flex justify-end gap-2">
        <Button kind="ghost" disabled={busy} onClick={onClose}>Cancel</Button>
        <Button disabled={busy || n.new + n.update === 0} onClick={run}>{busy ? "Importing..." : `Import ${n.new + n.update} row${n.new + n.update === 1 ? "" : "s"}`}</Button>
      </div>
    </Modal>
  );
}