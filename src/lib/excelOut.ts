// Writes a table to a real Excel file (.xlsx), so dates are Excel dates and weights are numbers, not text.
// Excel only knows the English (AD) calendar, so a date goes out as a true Date cell; tables add the Nepali miti next to it as text.

/** A cell: text, a number, a day key ("2026-12-11", AD) as `{ day }`, or empty. */
export type XCell = string | number | { day: string } | null | undefined;
export type XColumn = { header: string; width: number };

const cellOf = (v: XCell) => {
  if (v == null || v === "") return null;
  if (typeof v === "number") return { type: Number, value: v, format: Number.isInteger(v) ? "#,##0" : "#,##0.0" };
  if (typeof v === "object") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v.day)) return null;
    // Midnight UTC is the day itself in Excel, whatever the computer's time zone.
    return { type: Date, value: new Date(`${v.day}T00:00:00Z`), format: "dd/mm/yyyy" };
  }
  return { type: String, value: v };
};

/** Downloads the rows as `fileName` (.xlsx). The heading row is bold and stays in view when scrolling. */
export async function downloadXlsx(fileName: string, columns: XColumn[], rows: XCell[][]) {
  const { default: writeExcelFile } = await import("write-excel-file/universal-single-thread");
  const data = [
    columns.map((c) => ({ type: String, value: c.header, fontWeight: "bold" as const })),
    ...rows.map((r) => r.map(cellOf)),
  ];
  const blob = await writeExcelFile(data as never, { columns: columns.map((c) => ({ width: c.width })), stickyRowsCount: 1 } as never).toBlob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
