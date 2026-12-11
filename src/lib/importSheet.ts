// Reads a dispatch sheet from Excel (.xlsx) or CSV into rows the store's dispatch sheet can take. The columns are found by
// their names (S.N., WSN, Vehicle No., Party Ref. (Customer), Checked By, Date), in any order; a sheet without names is read
// in the order the Download for Excel button writes them.
import { fromBS } from "./nepali";

export type ImportRow = { line: number; wbsn: string; vehicle_no: string; party: string; checked_name: string; day: string; badDate: boolean };
type Field = "wbsn" | "vehicle_no" | "party" | "checked_name" | "day";
type Cell = string | number | boolean | Date | null | undefined;

const DAY_MS = 86_400_000;
const NP = "०१२३४५६७८९";
const latin = (s: string) => s.replace(/[०-९]/g, (d) => String(NP.indexOf(d)));
const norm = (v: Cell) => latin(String(v ?? "")).toLowerCase().replace(/[^a-z0-9]/g, "");

/** Which field a heading names, if any. "S.N." is the row number and is not read. */
function fieldOf(heading: Cell): Field | null {
  const h = norm(heading);
  if (!h || h === "sn" || h === "sno" || h === "snumber") return null;
  if (h === "wsn" || h === "wbsn" || h.startsWith("wsn") || h.includes("weighbridge") || h === "wbs") return "wbsn";
  if (h.includes("vehicle") || h.includes("truck") || h === "gadino") return "vehicle_no";
  if (h.includes("party") || h.includes("customer") || h.includes("buyer")) return "party";
  if (h.includes("checked") || h.includes("checker")) return "checked_name";
  if (h.includes("date") || h.includes("miti") || h === "day") return "day";
  return null;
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
    else if ((x = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/.exec(s))) [y, m, d] = [Number(x[3]), Number(x[2]), Number(x[1])]; // day first, as written in Nepal
    else return null;
  }
  if (!validYmd(y, m, d)) return null;
  if (y >= 2060) {
    try { return fromBS(y, m - 1, d); } catch { return null; }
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
export function sheetRows(rows: Cell[][]): ImportRow[] {
  // The heading row: the first of the top ten that names at least two of the columns.
  let head = -1;
  let cols: (Field | null)[] = [];
  for (let i = 0; i < Math.min(10, rows.length); i++) {
    const f = rows[i].map(fieldOf);
    if (new Set(f.filter(Boolean)).size >= 2) { head = i; cols = f; break; }
  }
  if (head < 0) {
    // No names: the order Download for Excel writes, S.N. first.
    const width = Math.max(0, ...rows.slice(0, 10).map((r) => r.length));
    if (width !== 6) throw new Error("Could not find the column names. The first row should name the columns: S.N., WSN, Vehicle No., Party Ref. (Customer), Checked By, Date.");
    cols = [null, "wbsn", "vehicle_no", "party", "checked_name", "day"];
  }
  const out: ImportRow[] = [];
  for (let i = head + 1; i < rows.length; i++) {
    const r: ImportRow = { line: i + 1, wbsn: "", vehicle_no: "", party: "", checked_name: "", day: "", badDate: false };
    cols.forEach((f, c) => {
      if (!f) return;
      const v = rows[i][c];
      if (f === "day") {
        const k = readDate(v);
        r.day = k ?? "";
        r.badDate = !k && text(v) !== "";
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
export async function readSheetFile(file: File): Promise<ImportRow[]> {
  const name = file.name.toLowerCase();
  if (name.endsWith(".csv")) return sheetRows(parseCsv(await file.text()));
  if (name.endsWith(".xls")) throw new Error("This is an old .xls file. Open it in Excel and save it as .xlsx (Excel Workbook), then import that.");
  if (!name.endsWith(".xlsx")) throw new Error("Choose an Excel file (.xlsx) or a .csv file.");
  const { readSheet } = await import("read-excel-file/browser");
  const rows = (await readSheet(file, { worker: false } as never)) as Cell[][];
  return sheetRows(rows);
}
