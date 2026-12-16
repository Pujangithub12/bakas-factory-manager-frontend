// Reads a dispatch sheet from Excel (.xlsx) or CSV into rows the store's dispatch sheet can take. The columns are found by
// their names (S.N., WSN, Vehicle No., Net Wt. (kg), Party Ref. (Customer), Sub Party, Location, Checked By, Date), in any order; a sheet
// without names is read in the order the Download for Excel button writes them.
import { fromBS, toBS } from "./nepali";

/** `net_kg`: whole kilograms as digits, or "" when the sheet has none. */
export type ImportRow = { line: number; wbsn: string; vehicle_no: string; material: string; net_kg: string; area: string; party: string; sub_party: string; location: string; checked_name: string; day: string; badDate: boolean };
export type Field = "wbsn" | "vehicle_no" | "material" | "net_kg" | "area" | "party" | "sub_party" | "location" | "checked_name" | "day";
/** Which sheet is being read: Received has Material and Collected area; the dispatch sheets have Sub Party and Location instead. */
export type Sheet = "received" | "dispatch";
type Cell = string | number | boolean | Date | null | undefined;

const DAY_MS = 86_400_000;
const NP = "०१२३४५६७८९";
const latin = (s: string) => s.replace(/[०-९]/g, (d) => String(NP.indexOf(d)));
const norm = (v: Cell) => latin(String(v ?? "")).toLowerCase().replace(/[^a-z0-9]/g, "");

/** Which field a heading names, if any. "S.N." is the row number and is not read. */
function fieldOf(heading: Cell, sheet: Sheet = "received"): Field | null {
  const h = norm(heading);
  if (!h || h === "sn" || h === "sno" || h === "snumber") return null;
  if (sheet === "dispatch") {
    if (h.includes("subparty") || h.includes("subcustomer")) return "sub_party";
    if (h === "location" || h.startsWith("location")) return "location";
  }
  if (h === "wsn" || h === "wbsn" || h.startsWith("wsn") || h.includes("weighbridge") || h === "wbs") return "wbsn";
  if (h.includes("vehicle") || h.includes("truck") || h === "gadino") return "vehicle_no";
  if (h.includes("weight") || h.includes("wt") || h.startsWith("net") || h === "kg") return "net_kg";
  if (h.includes("material") || h === "item" || h === "type") return "material";
  if (h.includes("area") || h.includes("collected") || h.includes("location") || h === "place") return "area";
  if (h.includes("party") || h.includes("customer") || h.includes("buyer") || h.includes("supplier")) return "party";
  if (h.includes("checked") || h.includes("checker")) return "checked_name";
  if (h.includes("date") || h.includes("miti") || h === "day") return "day";
  return null;
}

/** Kilograms typed or pasted: "14,395", "14395 kg", Nepali digits. Whole kilograms; null when it is not a weight. */
export function readKg(v: Cell): number | null {
  if (v == null || v === "") return null;
  const s = typeof v === "number" ? String(v) : latin(String(v)).replace(/[,\s]/g, "").replace(/kg$/i, "");
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Math.round(Number(s));
  return n <= 200_000 ? n : null;
}

/** A short year as written on paper: "082" or "82" is 2082 (Nepali), "26" is 2026 (English). */
// 60-99 become 2060-2099, read below as Bikram Sambat; lower ones are English years.
const fullYear = (t: string) => (t.length === 4 ? Number(t) : 2000 + Number(t));

/** If a pasted or read row is a heading row (it names at least two of the columns), which column each cell is; otherwise null. */
export function headerFields(cells: Cell[], sheet: Sheet = "received"): (Field | null)[] | null {
  const f = cells.map((c) => fieldOf(c, sheet));
  return new Set(f.filter(Boolean)).size >= 2 ? f : null;
}

const pad = (n: number) => String(n).padStart(2, "0");
const validYmd = (y: number, m: number, d: number) => m >= 1 && m <= 12 && d >= 1 && d <= 32;
/** A day key (YYYY-MM-DD, AD) from whatever the sheet holds. Years from 2060 on are Bikram Sambat. */
export function readDate(v: Cell): string | null {
  if (v == null || v === "") return null;
  let y: number, m: number, d: number;
  if (v instanceof Date) {
    if (isNaN(v.getTime())) return null;
    [y, m, d] = [v.getUTCFullYear(), v.getUTCMonth() + 1, v.getUTCDate()];
  } else if (typeof v === "number") {
    // An Excel day number that was not formatted as a date.
    if (v < 20_000 || v > 80_000) return null;
    const t = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * DAY_MS);
    [y, m, d] = [t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()];
  } else {
    const s = latin(String(v)).trim();
    let x = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(s);
    if (x) [y, m, d] = [Number(x[1]), Number(x[2]), Number(x[3])];
    else if ((x = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})(?!\d)/.exec(s))) [y, m, d] = [fullYear(x[3]), Number(x[2]), Number(x[1])]; // day first, as written in Nepal
    else return null;
  }
  if (!validYmd(y, m, d)) return null;
  if (y >= 2060) {
    try {
      const k = fromBS(y, m - 1, d);
      // A day the month does not have (Jestha 32 in a 31-day Jestha) would roll into the next month: not a date.
      const back = toBS(k);
      return back.y === y && back.m === m - 1 && back.d === d ? k : null;
    } catch { return null; }
  }
  if (y < 2000 || y > 2100 || d > 31) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

const text = (v: Cell) => {
  if (v == null) return "";
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(v);
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).trim();
};

/** The rows of a sheet as records. Throws with a plain reason when it cannot tell which column is which. */
export function sheetRows(rows: Cell[][], sheet: Sheet = "received"): ImportRow[] {
  // The heading row: the first of the top ten that names at least two of the columns.
  let head = -1;
  let cols: (Field | null)[] = [];
  for (let i = 0; i < Math.min(10, rows.length); i++) {
    const f = rows[i].map((c) => fieldOf(c, sheet));
    if (new Set(f.filter(Boolean)).size >= 2) { head = i; cols = f; break; }
  }
  if (head < 0) {
    // No names: the order Download for Excel writes, S.N. first.
    const width = Math.max(0, ...rows.slice(0, 10).map((r) => r.length));
    const names = sheet === "dispatch" ? "S.N., WSN, Vehicle No., Net Wt. (kg), Party Ref. (Customer), Sub Party, Location, Checked By, Date" : "S.N., WSN, Vehicle No., Net Wt. (kg), Party Ref. (Customer), Checked By, Date";
    const orders: Record<number, (Field | null)[]> = sheet === "dispatch"
      ? { 9: [null, "wbsn", "vehicle_no", "net_kg", "party", "sub_party", "location", "checked_name", "day"], 7: [null, "wbsn", "vehicle_no", "net_kg", "party", "checked_name", "day"], 6: [null, "wbsn", "vehicle_no", "party", "checked_name", "day"] }
      // Sheets downloaded before the weight column was added have six columns.
      : { 7: [null, "wbsn", "vehicle_no", "net_kg", "party", "checked_name", "day"], 6: [null, "wbsn", "vehicle_no", "party", "checked_name", "day"] };
    if (!orders[width]) throw new Error(`Could not find the column names. The first row should name the columns: ${names}.`);
    cols = orders[width];
  }
  const out: ImportRow[] = [];
  for (let i = head + 1; i < rows.length; i++) {
    const r: ImportRow = { line: i + 1, wbsn: "", vehicle_no: "", material: "", net_kg: "", area: "", party: "", sub_party: "", location: "", checked_name: "", day: "", badDate: false };
    cols.forEach((f, c) => {
      if (!f) return;
      const v = rows[i][c];
      if (f === "day") {
        // A downloaded sheet has the date twice (Date, and Miti in Nepali): the first one understood is used.
        const k = readDate(v);
        if (k) { if (!r.day) r.day = k; r.badDate = false; }
        else if (!r.day && text(v) !== "") r.badDate = true;
      } else if (f === "net_kg") {
        const n = readKg(v);
        r.net_kg = n == null ? "" : String(n);
      } else if (!r[f]) r[f] = text(v);
    });
    // Empty lines and a total line are not trucks.
    if (!r.wbsn && !r.vehicle_no && !r.party) continue;
    if (/^total$/i.test(r.vehicle_no) || /^total$/i.test(r.wbsn)) continue;
    out.push(r);
  }
  return out;
}

/** Splits CSV text into cells; quoted cells may hold commas, quotes and line breaks. */
export function parseCsv(src: string): string[][] {
  const s = src.replace(/^﻿/, "");
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && s[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  // A leading ' was added on download so Excel would not read a cell as a formula.
  return rows.map((r) => r.map((c) => (/^'[=+\-@]/.test(c) ? c.slice(1) : c)));
}

/** Reads an .xlsx or .csv file (first sheet). */
export async function readSheetFile(file: File, sheet: Sheet = "received"): Promise<ImportRow[]> {
  const name = file.name.toLowerCase();
  if (name.endsWith(".csv")) return sheetRows(parseCsv(await file.text()), sheet);
  if (name.endsWith(".xls")) throw new Error("This is an old .xls file. Open it in Excel and save it as .xlsx (Excel Workbook), then import that.");
  if (!name.endsWith(".xlsx")) throw new Error("Choose an Excel file (.xlsx) or a .csv file.");
  const { readSheet } = await import("read-excel-file/browser");
  const rows = (await readSheet(file, { worker: false } as never)) as Cell[][];
  return sheetRows(rows, sheet);
}