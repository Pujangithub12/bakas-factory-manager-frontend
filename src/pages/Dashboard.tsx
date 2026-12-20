import { seesMoney } from "../lib/roles";
import { useEffect, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useNavigate } from "react-router-dom";
import { useData } from "../lib/data";
import { useAuth } from "../lib/auth";
import { Badge, Button, Card, PageHeader, Select, Field, Table, Td } from "../components/ui";
import { LinkText, MoneyRow, OwnerAlerts, PersonModal, PowerTiles, TicketModal } from "../components/DashboardParts";
import { DAY, dayLabel, dayStartOf, kgFmt, tonFmt } from "../lib/util";
import {
  activeBatch, bagCounts, batchCode, batchMaterial, batchTickets, briquetteKg, bucketsOf, machineStatus, mainRole, num, onSiteMap, openRuns, personName, pelletKg,
  sumNet, ticketNet, trucksIn, trucksOut,
} from "../shared/rules";
import { fiscalYearStart, fmtDateTime, fmtTime, periodRange } from "../shared/time";

type PeriodKey = "today" | "yesterday" | "7d" | "30d" | "fy" | "custom";
type Drill = "raw" | "sales" | "pellets" | "briquettes" | "machines" | "people" | "yards";
// Pellets and briquettes keep their own colours; each raw material gets one of the others, the same in the bars and the pie.
const PELLET_COLOR = "#008a17";
const BRIQ_COLOR = "#6a4ce2";
const MAT_COLORS = ["#257de0", "#00b894", "#f2a600", "#ee7fac", "#1e3a8a", "#ec4647", "#0e7490", "#64748b"];

/** Legend names in dark text; the square beside each carries the colour. */
const legendText = (name: string) => <span className="text-sm text-slate-700">{name}</span>;

export default function Dashboard() {
  const { D, needDays } = useData();
  const { session } = useAuth();
  const navigate = useNavigate();
  const isOwner = seesMoney(session?.roles ?? []);
  const [personId, setPersonId] = useState<string | null>(null);
  const [ticketId, setTicketId] = useState<string | null>(null);
  const [period, setPeriod] = useState<PeriodKey>("today");
  const [customFrom, setCustomFrom] = useState(dayLabel(new Date(Date.now() - 6 * DAY)));
  const [customTo, setCustomTo] = useState(dayLabel(new Date()));
  const [materialId, setMaterialId] = useState("");
  const [drill, setDrill] = useState<Drill | null>(null);
  const [barAsTable, setBarAsTable] = useState(false);
  const [pieAsTable, setPieAsTable] = useState(false);

  const now = new Date();
  const { from, to } = useMemo(() => {
    if (period === "fy") return { from: fiscalYearStart(), to: new Date() };
    if (period === "custom") return { from: dayStartOf(customFrom), to: new Date(dayStartOf(customTo).getTime() + DAY) };
    return periodRange(period);
  }, [period, customFrom, customTo]);

  useEffect(() => needDays(Math.ceil((Date.now() - from.getTime()) / DAY) + 2), [from, needDays]);

  const mat = materialId || undefined;
  const pelletMat = D.material.find((m) => m.kind !== "Raw" && m.bag_kg != null);
  const briqMat = D.material.find((m) => /briquette/i.test(m.name) && !/dust/i.test(m.name));
  const showPellets = !mat || mat === pelletMat?.id;
  const showBriq = !mat || mat === briqMat?.id;

  const raw = trucksIn(D, from, to, mat);
  const sales = trucksOut(D, from, to, mat);
  const pellets = showPellets ? pelletKg(D, from, to) : 0;
  const briq = showBriq ? briquetteKg(D, from, to, undefined, now) : 0;
  const site = onSiteMap(D);
  const running = openRuns(D).length;
  const yardsInUse = D.yard.filter((y) => activeBatch(D, y.id)).length;

  // Every raw material keeps one colour, whatever the filter.
  const rawAll = D.material.filter((m) => m.kind === "Raw");
  const matColor = (id: string) => MAT_COLORS[Math.max(0, rawAll.findIndex((m) => m.id === id)) % MAT_COLORS.length];

  const byMaterial = rawAll
    .filter((m) => !mat || m.id === mat)
    .map((m) => { const list = raw.filter((t) => t.material_id === m.id); return { id: m.id as string, name: m.name as string, kg: sumNet(list), trucks: list.length, color: matColor(m.id) }; })
    .filter((x) => x.trucks > 0);
  const total = byMaterial.reduce((n, x) => n + x.kg, 0);
  const showTotal = byMaterial.length > 1;

  // Tons by hour (one day), day (up to 46 days) or week, like the phone.
  const buckets = useMemo(() => bucketsOf(from, to), [from, to]);
  const byHour = buckets.length > 1 && buckets[0].label.endsWith("h");
  const series = useMemo(() => buckets.map((b) => {
    const row: Record<string, number | string> = { day: b.label };
    const inB = raw.filter((t) => { const at = new Date(t.second_at).getTime(); return at >= b.a && at < b.b; });
    for (const m of byMaterial) row[`m_${m.id}`] = +(sumNet(inB.filter((t) => t.material_id === m.id)) / 1000).toFixed(1);
    row.raw = +(sumNet(inB) / 1000).toFixed(1);
    row.pellets = showPellets ? +(pelletKg(D, new Date(b.a), new Date(b.b)) / 1000).toFixed(1) : 0;
    row.briquettes = showBriq ? +(briquetteKg(D, new Date(b.a), new Date(b.b), undefined, now) / 1000).toFixed(1) : 0;
    return row;
  }), [D, buckets, mat, showPellets, showBriq]); // eslint-disable-line react-hooks/exhaustive-deps
  // An empty day has no bar and is left out of the hover box. The table keeps the zeros.
  const chartSeries = useMemo(() => series.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, k === "day" || v !== 0 ? v : null]))), [series]);

  // A product with nothing made in the period takes no room in the chart.
  const hasData = (key: string) => chartSeries.some((r) => r[key] != null);
  const perWhat = byHour ? "hour" : buckets.length && buckets[0].b - buckets[0].a > DAY ? "week" : "day";
  // The title follows the material chosen at the top.
  const barTitle = !mat ? "Raw material received, pellets and briquettes made"
    : mat === pelletMat?.id ? "Pellets made" : mat === briqMat?.id ? "Briquettes made" : rawAll.some((m) => m.id === mat) ? `${D.material.find((m) => m.id === mat)?.name} received` : D.material.find((m) => m.id === mat)?.name ?? "Material";

  const Tile = ({ k, label, value, sub }: { k: Drill; label: string; value: string; sub: string }) => (
    <button onClick={() => setDrill(drill === k ? null : k)} className={`rounded-2xl border bg-card p-4 text-left shadow-sm transition hover:border-brand-600 ${drill === k ? "border-brand-700 ring-1 ring-brand-700" : "border-slate-200"}`}>
      <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</div>
      <div className="mt-1 font-display text-5xl font-bold leading-none text-slate-900">{value}</div>
      <div className="text-sm text-slate-500">{sub}</div>
    </button>
  );

  const machineLink = (m: any) => <LinkText onClick={() => navigate(`/machine-details?id=${encodeURIComponent(m.id)}`)}>{m.tag} {m.name}</LinkText>;
  const matName = (id: string) => D.material.find((m) => m.id === id)?.name ?? "-";
  const party = (t: any) => (t.direction === "in" ? D.supplier : D.buyer).find((p) => p.id === (t.direction === "in" ? t.supplier_id : t.buyer_id))?.name ?? "-";
  const truckRows = (list: any[]) => list.sort((a, b) => b.second_at.localeCompare(a.second_at)).map((t) => (
    <tr key={t.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setTicketId(t.id)} title="Open this truck"><Td>{fmtDateTime(t.second_at)}</Td><Td><span className="font-medium text-brand-700">#{t.wbsn}</span></Td><Td>{t.vehicle_no}</Td><Td>{matName(t.material_id)}</Td><Td>{party(t)}</Td><Td className="text-right font-semibold">{kgFmt(ticketNet(t))} kg</Td></tr>
  ));

  return (
    <div>
      <PageHeader title={isOwner ? "Dashboard" : "Production"} sub={isOwner ? "Worked out from weights, counts and prices. Click a tile, a name or a truck for its detail." : "Worked out from weights and counts. No rupees. Click a tile, a name or a truck for its detail."}>
        <Select value={period} onChange={(v) => setPeriod((v || "today") as PeriodKey)} placeholder="Period" options={[
          { value: "today", label: "Today" }, { value: "yesterday", label: "Yesterday" }, { value: "7d", label: "7 days" },
          { value: "30d", label: "30 days" }, { value: "fy", label: "Fiscal year" }, { value: "custom", label: "Pick dates" },
        ]} />
        {period === "custom" ? (
          <>
            <Field label="" type="date" value={customFrom} onChange={setCustomFrom} />
            <Field label="" type="date" value={customTo} onChange={setCustomTo} />
          </>
        ) : null}
        <Select value={materialId} onChange={setMaterialId} placeholder="All materials" options={D.material.map((m) => ({ value: m.id, label: m.name }))} />
      </PageHeader>
      <p className="mb-4 text-xs text-slate-500">{fmtDateTime(from.toISOString())} to {fmtDateTime(to.toISOString())}</p>
      {isOwner ? <OwnerAlerts D={D} roles={session!.roles} /> : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile k="raw" label="Raw material in" value={`${tonFmt(sumNet(raw))} t`} sub={`${raw.length} trucks`} />
        <Tile k="pellets" label="Pellets made" value={`${tonFmt(pellets)} t`} sub={`${bagCounts(D, from, to).reduce((n, b) => n + num(b.bags), 0)} bags`} />
        <Tile k="briquettes" label="Briquettes made" value={`${tonFmt(briq)} t`} sub="1-minute weight × running time" />
        <Tile k="sales" label="Sales trucks" value={String(sales.length)} sub={`${tonFmt(sumNet(sales))} t`} />
        <Tile k="machines" label="Machines running" value={`${running}/${D.machine.length}`} sub="now" />
        <Tile k="people" label="People on site" value={String(site.size)} sub="now" />
        <Tile k="yards" label="Yards in use" value={`${yardsInUse}/${D.yard.length}`} sub="now" />
        {isOwner ? <PowerTiles D={D} from={from} to={to} madeKg={pelletKg(D, from, to) + briquetteKg(D, from, to, undefined, now)} /> : null}
      </div>
      {isOwner ? <MoneyRow D={D} from={from} to={to} /> : null}

      {drill ? (
        <div className="mt-4">
          <h2 className="mb-2 font-semibold">{{ raw: "Raw material in", sales: "Sales trucks", pellets: "Pellet bag counts", briquettes: "Briquettes by machine", machines: "Machines now", people: "People on site", yards: "Yards" }[drill]}</h2>
          {drill === "raw" ? <Table head={["Weighed out", "Serial", "Vehicle", "Material", "Supplier", "Net"]}>{truckRows(raw)}</Table> : null}
          {drill === "sales" ? <Table head={["Weighed out", "Serial", "Vehicle", "Product", "Buyer", "Net"]}>{truckRows(sales)}</Table> : null}
          {drill === "pellets" ? (
            <Table head={["Period", "Bags", "kg per bag", "Total", "Counted by"]}>
              {bagCounts(D, from, to).sort((a, b) => b.period_to.localeCompare(a.period_to)).map((b) => (
                <tr key={b.id}><Td>{fmtDateTime(b.period_from)} to {fmtDateTime(b.period_to)}</Td><Td>{b.bags}</Td><Td>{num(b.kg_per_bag)}</Td><Td className="font-semibold">{kgFmt(num(b.bags) * num(b.kg_per_bag))} kg</Td><Td><LinkText onClick={() => setPersonId(b.entered_by)}>{personName(D, b.entered_by)}</LinkText></Td></tr>
              ))}
            </Table>
          ) : null}
          {drill === "briquettes" ? (
            <Table head={["Machine", "Made"]}>
              {D.machine.filter((m) => m.stage === "briquette").map((m) => <tr key={m.id}><Td>{machineLink(m)}</Td><Td className="font-semibold">{kgFmt(Math.round(briquetteKg(D, from, to, m.id, now)))} kg</Td></tr>)}
            </Table>
          ) : null}
          {drill === "machines" ? (
            <Table head={["Machine", "State", "Operator", "Since / reason"]}>
              {[...D.machine].sort((a, b) => a.tag.localeCompare(b.tag)).map((m) => {
                const st = machineStatus(D, m);
                return <tr key={m.id}><Td>{machineLink(m)}</Td><Td><Badge tone={st.state === "running" ? "good" : st.state === "down" ? "bad" : "mute"}>{st.state}</Badge></Td><Td>{st.operator ? <LinkText onClick={() => setPersonId(st.operator!.id)}>{st.operator.full_name}</LinkText> : "-"}</Td><Td>{st.run ? fmtTime(st.run.started_at) : st.reason ?? ""}</Td></tr>;
              })}
            </Table>
          ) : null}
          {drill === "people" ? (
            <Table head={["Name", "Role", "Gate in"]} empty="No one is checked in.">
              {[...site.entries()].map(([id, a]) => <tr key={id}><Td><LinkText onClick={() => setPersonId(id)}>{personName(D, id)}</LinkText></Td><Td>{mainRole(D, id)}</Td><Td>{fmtTime(a.gate_in)}</Td></tr>)}
            </Table>
          ) : null}
          {drill === "yards" ? (
            <Table head={["Yard", "Batch", "Material", "Trucks", "State"]}>
              {D.yard.map((y) => {
                const b = activeBatch(D, y.id);
                return <tr key={y.id}><Td>{y.name}</Td><Td>{b ? batchCode(D, b) : "-"}</Td><Td>{b ? batchMaterial(D, b)?.name ?? "-" : "-"}</Td><Td>{b ? `${batchTickets(D, b.id).length}/${y.holds_trucks ?? "-"}` : "-"}</Td><Td>{b ? (b.started_at ? "Feeding" : b.closed_at ? "Closed" : "Filling") : "Empty"}</Td></tr>;
              })}
            </Table>
          ) : null}
        </div>
      ) : null}

      <div className="mt-6 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <div className="mb-2 flex items-center justify-between">
            <div>
              <h2 className="font-semibold">{barTitle}</h2>
              <p className="text-xs text-slate-500">Tons per {perWhat}</p>
            </div>
            <Button small kind="ghost" onClick={() => setBarAsTable(!barAsTable)}>{barAsTable ? "Chart" : "Table"}</Button>
          </div>
          {barAsTable ? (
            <Table head={[byHour ? "Hour" : "Day", ...byMaterial.map((m) => m.name), ...(showTotal ? ["Raw total"] : []), ...(showPellets ? ["Pellets"] : []), ...(showBriq ? ["Briquettes"] : [])]}>
              {series.map((d) => (
                <tr key={String(d.day)}>
                  <Td>{d.day}</Td>
                  {byMaterial.map((m) => <Td key={m.id}>{d[`m_${m.id}`]}</Td>)}
                  {showTotal ? <Td className="font-semibold">{d.raw}</Td> : null}
                  {showPellets ? <Td>{d.pellets}</Td> : null}
                  {showBriq ? <Td>{d.briquettes}</Td> : null}
                </tr>
              ))}
            </Table>
          ) : (
            <div className="h-72">
              <ResponsiveContainer>
                {/* Raw materials are stacked, so the height of that bar is the raw total; pellets and briquettes stand beside it. */}
                <BarChart data={chartSeries} barGap={1} barCategoryGap="12%">
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="day" fontSize={12} />
                  <YAxis fontSize={12} />
                  <Tooltip itemStyle={{ color: "#334155" }} cursor={{ fill: "#e2e8f0", opacity: 0.5 }} labelFormatter={(day) => { const t = series.find((x) => x.day === day)?.raw; return showTotal && t ? `${day} · raw total ${t} t` : day; }} formatter={(v) => `${v} t`} />
                  <Legend formatter={legendText} />
                  {byMaterial.map((m) => <Bar key={m.id} dataKey={`m_${m.id}`} name={m.name} stackId="raw" fill={m.color} maxBarSize={48} />)}
                  {showPellets && hasData("pellets") ? <Bar dataKey="pellets" name="Pellets" fill={PELLET_COLOR} maxBarSize={48} /> : null}
                  {showBriq && hasData("briquettes") ? <Bar dataKey="briquettes" name="Briquettes" fill={BRIQ_COLOR} maxBarSize={48} /> : null}
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>
        <Card>
          <div className="mb-2 flex items-center justify-between">
            <h2 className="font-semibold">Raw material by material</h2>
            <Button small kind="ghost" onClick={() => setPieAsTable(!pieAsTable)}>{pieAsTable ? "Chart" : "Table"}</Button>
          </div>
          {byMaterial.length === 0 ? <p className="py-10 text-center text-sm text-slate-500">No finished trucks in this period.</p> : pieAsTable ? (
            <Table head={["Material", "Trucks", "Tons", "Share"]}>
              {byMaterial.map((x) => <tr key={x.id}><Td>{x.name}</Td><Td>{x.trucks}</Td><Td>{tonFmt(x.kg)}</Td><Td>{total ? Math.round((x.kg / total) * 100) : 0}%</Td></tr>)}
            </Table>
          ) : (
            <div className="h-72">
              <ResponsiveContainer>
                <PieChart>
                  <Pie data={byMaterial.map((x) => ({ name: x.name, value: +(x.kg / 1000).toFixed(1) }))} dataKey="value" nameKey="name" outerRadius={90} label>
                    {byMaterial.map((x) => <Cell key={x.id} fill={x.color} />)}
                  </Pie>
                  <Tooltip itemStyle={{ color: "#334155" }} />
                  <Legend formatter={legendText} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>
      </div>
      {personId ? <PersonModal D={D} personId={personId} from={from} to={to} onClose={() => setPersonId(null)} /> : null}
      {ticketId ? <TicketModal D={D} ticketId={ticketId} owner={isOwner} onClose={() => setTicketId(null)} /> : null}
    </div>
  );
}
