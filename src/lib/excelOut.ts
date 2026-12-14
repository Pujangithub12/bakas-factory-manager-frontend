// Writes a table to a real Excel file (.xlsx), so dates are Excel dates and weights are numbers, not text.
// Excel only knows the English (AD) calendar, so a date goes out as a true Date cell; tables add the Nepali miti next to it as text.
// Charts can go in too, as real Excel charts on a second sheet ("Charts"), with the numbers they draw beside them.
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";

/** A cell: text, a number, a day key ("2026-12-11", AD) as `{ day }`, or empty. */
export type XCell = string | number | { day: string } | null | undefined;
export type XColumn = { header: string; width: number };

/** One chart for the Charts sheet: a curve (`line`, one `color`) or horizontal bars (`bar`, a colour for each in `colors`). */
export type XChart = {
  kind: "line" | "bar"; title: string; labelHeader: string; valueHeader: string; labels: string[]; values: number[]; color?: string; colors?: string[];
};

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

/** Downloads the rows as `fileName` (.xlsx). The heading row is bold and stays in view when scrolling. `charts` adds a Charts sheet. */
export async function downloadXlsx(fileName: string, columns: XColumn[], rows: XCell[][], charts: XChart[] = []) {
  const blob = await buildXlsx(columns, rows, charts);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function buildXlsx(columns: XColumn[], rows: XCell[][], charts: XChart[] = []): Promise<Blob> {
  const { default: writeExcelFile } = await import("write-excel-file/universal-single-thread");
  const data = [
    columns.map((c) => ({ type: String, value: c.header, fontWeight: "bold" as const })),
    ...rows.map((r) => r.map(cellOf)),
  ];
  if (!charts.length) return writeExcelFile(data as never, { columns: columns.map((c) => ({ width: c.width })), stickyRowsCount: 1 } as never).toBlob();

  // The Charts sheet: each chart's numbers in columns A and B, one block under the other, and the charts to the right of them.
  const sheet: unknown[][] = [];
  const blocks: { row: number; n: number }[] = []; // 0-based row of each block's heading, and how many values it has
  for (const c of charts) {
    blocks.push({ row: sheet.length, n: c.values.length });
    sheet.push([{ type: String, value: c.labelHeader, fontWeight: "bold" as const }, { type: String, value: c.valueHeader, fontWeight: "bold" as const }]);
    c.labels.forEach((l, i) => sheet.push([{ type: String, value: l }, { type: Number, value: c.values[i], format: "#,##0.0" }]));
    sheet.push([]);
  }
  const base = await writeExcelFile([
    { sheet: "Table", data, columns: columns.map((c) => ({ width: c.width })), stickyRowsCount: 1 },
    { sheet: "Charts", data: sheet, columns: [{ width: 22 }, { width: 10 }] },
  ] as never).toBlob();
  return addCharts(base, charts, blocks);
}

// ------------------------------------------------------------- charts ----
// write-excel-file draws no charts, so they are added to the finished file: a chart part for each, one drawing that places them
// on the Charts sheet, and the links between them. The chart numbers are read from the cells, so editing a number redraws the chart.

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const hex = (c: string) => c.replace("#", "").toUpperCase();
const NS_C = "http://schemas.openxmlformats.org/drawingml/2006/chart";
const NS_A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const NS_R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NS_XDR = "http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing";
const fill = (c: string) => `<a:solidFill><a:srgbClr val="${hex(c)}"/></a:solidFill>`;
const GRID = `<c:majorGridlines><c:spPr><a:ln w="6350"><a:solidFill><a:srgbClr val="E2E8F0"/></a:solidFill></a:ln></c:spPr></c:majorGridlines>`;
const TEXT = `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="900"><a:solidFill><a:srgbClr val="64748B"/></a:solidFill></a:defRPr></a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr>`;

function chartXml(c: XChart, firstRow: number) {
  const n = c.values.length;
  const a = firstRow + 2, b = firstRow + 1 + n; // 1-based rows of the first and last value
  const cat = `<c:cat><c:strRef><c:f>Charts!$A$${a}:$A$${b}</c:f><c:strCache><c:ptCount val="${n}"/>${c.labels.map((l, i) => `<c:pt idx="${i}"><c:v>${esc(l)}</c:v></c:pt>`).join("")}</c:strCache></c:strRef></c:cat>`;
  const val = `<c:val><c:numRef><c:f>Charts!$B$${a}:$B$${b}</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${n}"/>${c.values.map((v, i) => `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`).join("")}</c:numCache></c:numRef></c:val>`;
  const tx = `<c:tx><c:strRef><c:f>Charts!$B$${firstRow + 1}</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${esc(c.valueHeader)}</c:v></c:pt></c:strCache></c:strRef></c:tx>`;
  const bar = c.kind === "bar";
  const lines = (c.color ?? "#a8581c");
  const ser = bar
    ? `<c:ser><c:idx val="0"/><c:order val="0"/>${tx}<c:spPr>${fill(c.colors?.[0] ?? lines)}</c:spPr><c:invertIfNegative val="0"/>` +
      (c.colors ?? []).map((col, i) => `<c:dPt><c:idx val="${i}"/><c:invertIfNegative val="0"/><c:bubble3D val="0"/><c:spPr>${fill(col)}</c:spPr></c:dPt>`).join("") +
      `<c:dLbls><c:numFmt formatCode="#,##0.0" sourceLinked="0"/><c:spPr><a:noFill/></c:spPr>${TEXT}<c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbls>${cat}${val}</c:ser>`
    : `<c:ser><c:idx val="0"/><c:order val="0"/>${tx}<c:spPr><a:ln w="28575" cap="rnd"><a:solidFill><a:srgbClr val="${hex(lines)}"/></a:solidFill><a:round/></a:ln></c:spPr>` +
      `<c:marker><c:symbol val="${n <= 31 ? "circle" : "none"}"/><c:size val="5"/><c:spPr>${fill(lines)}<a:ln w="9525"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:ln></c:spPr></c:marker>${cat}${val}<c:smooth val="0"/></c:ser>`;
  const plot = bar
    ? `<c:barChart><c:barDir val="bar"/><c:grouping val="clustered"/><c:varyColors val="0"/>${ser}<c:gapWidth val="50"/><c:axId val="111"/><c:axId val="112"/></c:barChart>`
    : `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${ser}<c:marker val="1"/><c:axId val="111"/><c:axId val="112"/></c:lineChart>`;
  // The bars list the biggest first from the top, so that axis runs backwards and the value axis stays at the bottom.
  const catAx = `<c:catAx><c:axId val="111"/><c:scaling><c:orientation val="${bar ? "maxMin" : "minMax"}"/></c:scaling><c:delete val="0"/><c:axPos val="${bar ? "l" : "b"}"/><c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>${TEXT}<c:crossAx val="112"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/>${bar ? "" : `<c:tickLblSkip val="${Math.max(1, Math.ceil(n / 12))}"/>`}<c:noMultiLvlLbl val="0"/></c:catAx>`;
  const valAx = `<c:valAx><c:axId val="112"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${bar ? "b" : "l"}"/>${GRID}<c:numFmt formatCode="#,##0" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>${TEXT}<c:crossAx val="111"/><c:crosses val="${bar ? "max" : "autoZero"}"/><c:crossBetween val="between"/></c:valAx>`;
  const title = `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1200" b="1"/></a:pPr><a:r><a:rPr lang="en-US" sz="1200" b="1"/><a:t>${esc(c.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<c:chartSpace xmlns:c="${NS_C}" xmlns:a="${NS_A}" xmlns:r="${NS_R}"><c:roundedCorners val="0"/><c:chart>${title}<c:autoTitleDeleted val="0"/><c:plotArea><c:layout/>${plot}${catAx}${valAx}</c:plotArea><c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart><c:spPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:ln w="9525"><a:solidFill><a:srgbClr val="E2E8F0"/></a:solidFill></a:ln></c:spPr></c:chartSpace>`;
}

/** Charts go to the right of their numbers (from column D), one under the other, 20 rows apart. */
function drawingXml(count: number) {
  const anchors = Array.from({ length: count }, (_, i) =>
    `<xdr:twoCellAnchor><xdr:from><xdr:col>3</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${i * 20}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>13</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${i * 20 + 18}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>` +
    `<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${i + 2}" name="Chart ${i + 1}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm>` +
    `<a:graphic><a:graphicData uri="${NS_C}"><c:chart xmlns:c="${NS_C}" r:id="rId${i + 1}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`).join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<xdr:wsDr xmlns:xdr="${NS_XDR}" xmlns:a="${NS_A}" xmlns:r="${NS_R}">${anchors}</xdr:wsDr>`;
}

const REL = (id: string, type: string, target: string) => `<Relationship Id="${id}" Type="${NS_R}/${type}" Target="${target}"/>`;
const RELS = (inner: string) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${inner}</Relationships>`;

async function addCharts(book: Blob, charts: XChart[], blocks: { row: number; n: number }[]): Promise<Blob> {
  const files = unzipSync(new Uint8Array(await book.arrayBuffer()));
  const text = (p: string) => (files[p] ? strFromU8(files[p]) : null);

  // Which file is the Charts sheet: the workbook names it, and its relationships say where it is.
  const wb = text("xl/workbook.xml") ?? "";
  const sheetTag = [...wb.matchAll(/<sheet\b[^>]*>/g)].map((m) => m[0]).find((t) => /name="Charts"/.test(t));
  const rid = /r:id="([^"]+)"/.exec(sheetTag ?? "")?.[1];
  const target = rid && new RegExp(`<Relationship\\b[^>]*Id="${rid}"[^>]*>`).exec(text("xl/_rels/workbook.xml.rels") ?? "")?.[0].match(/Target="([^"]+)"/)?.[1];
  if (!target) throw new Error("Could not add the charts to the Excel file");
  const sheetPath = target.startsWith("/") ? target.slice(1) : `xl/${target}`;
  const sheetFile = sheetPath.split("/").pop()!;
  const relsPath = `xl/worksheets/_rels/${sheetFile}.rels`;

  // The sheet points at its drawing. The element goes before any table parts or extensions, after everything else.
  let sheet = text(sheetPath) ?? "";
  if (!/xmlns:r=/.test(sheet)) sheet = sheet.replace(/<worksheet\b/, `<worksheet xmlns:r="${NS_R}"`);
  const drawingTag = `<drawing r:id="rIdChartDrawing"/>`;
  const at = sheet.search(/<(legacyDrawing|legacyDrawingHF|drawingHF|picture|oleObjects|controls|webPublishItems|tableParts|extLst)\b/);
  sheet = at >= 0 ? sheet.slice(0, at) + drawingTag + sheet.slice(at) : sheet.replace("</worksheet>", `${drawingTag}</worksheet>`);
  files[sheetPath] = strToU8(sheet);

  const existing = text(relsPath);
  const drawingRel = REL("rIdChartDrawing", "drawing", "../drawings/drawingCharts.xml");
  files[relsPath] = strToU8(existing ? existing.replace("</Relationships>", `${drawingRel}</Relationships>`) : RELS(drawingRel));

  files["xl/drawings/drawingCharts.xml"] = strToU8(drawingXml(charts.length));
  files["xl/drawings/_rels/drawingCharts.xml.rels"] = strToU8(RELS(charts.map((_, i) => REL(`rId${i + 1}`, "chart", `../charts/chartStore${i + 1}.xml`)).join("")));
  charts.forEach((c, i) => { files[`xl/charts/chartStore${i + 1}.xml`] = strToU8(chartXml(c, blocks[i].row)); });

  const types = (text("[Content_Types].xml") ?? "").replace(
    "</Types>",
    `<Override PartName="/xl/drawings/drawingCharts.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>` +
      charts.map((_, i) => `<Override PartName="/xl/charts/chartStore${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`).join("") + "</Types>",
  );
  files["[Content_Types].xml"] = strToU8(types);

  return new Blob([zipSync(files) as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}