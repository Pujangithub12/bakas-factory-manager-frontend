import { Link } from "react-router-dom";
import type { ReactNode } from "react";
import { Badge, Card, Modal, Table, Td } from "./ui";
import { cls, kgFmt } from "../lib/util";
import { alertsFor, batchCode, num, onSiteMap, personName, rolesOf, ticketNet, type AppAlert } from "../shared/rules";
import { avgRate, billOf, briquetteId, dieselL, labOf, moneyIn, payKg, pelletId, powerIn, priceRaw, rawAmt, rkg, rs, rsK, saleAmt, saleRate, targetsOf, tMoist, vatOf, vatPctOf } from "../shared/money";
import { vehStats } from "../shared/vehicles";
import { fmtDateTime, fmtTime, HOUR } from "../shared/time";

type Data = Record<string, any[]>;
const ms = (v: any) => new Date(v).getTime();
const overlap = (a: number, b: number, c: number, d: number) => Math.max(0, Math.min(b, d) - Math.max(a, c));
const hrs = (msv: number) => `${(msv / HOUR).toFixed(1)} h`;
const pct = (x: number) => `${Math.round(x * 100)}%`;

function OwnerTile({ label, value, sub, sub2, to, alert }: { label: string; value: string; sub?: string; sub2?: string; to: string; alert?: boolean }) {
  return (
    <Link to={to} className="block rounded-2xl border border-slate-200 bg-card p-4 shadow-sm transition hover:border-brand-600">
      <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</div>
      <div className={cls("mt-1 font-display text-3xl font-bold leading-tight", alert ? "text-red-700" : "text-slate-900")}>{value}</div>
      {sub ? <div className="text-sm text-slate-600">{sub}</div> : null}
      {sub2 ? <div className="text-xs text-slate-500">{sub2}</div> : null}
    </Link>
  );
}

// ------------------------------------------------------------- alerts ----

const TONE_ORDER = { bad: 0, warn: 1, info: 2 } as const;
const rowTone = { bad: "border-red-200 bg-red-50 text-red-700", warn: "border-amber-200 bg-amber-50 text-amber-800", info: "" };

/** Red and amber alerts, red first. Nothing shown when all is well. */
export function OwnerAlerts({ D, roles }: { D: Data; roles: string[] }) {
  const list = alertsFor(D, roles).filter((a) => a.tone !== "info").sort((a, b) => TONE_ORDER[a.tone] - TONE_ORDER[b.tone] || b.at - a.at);
  if (!list.length) return null;
  const nBad = list.filter((a) => a.tone === "bad").length;
  const shown = list.slice(0, 5);
  return (
    <Card className={cls("mb-4", nBad ? "border-red-300" : "border-amber-300")}>
      <div className="mb-2 flex items-center justify-between">
        <h2 className={cls("font-semibold", nBad ? "text-red-700" : "text-amber-800")}>
          {nBad ? `${nBad} need action` : ""}{nBad && list.length > nBad ? " · " : ""}{list.length > nBad ? `${list.length - nBad} warning${list.length - nBad > 1 ? "s" : ""}` : ""}
        </h2>
        <Link to="/alerts" className="text-sm font-semibold text-brand-700 hover:underline">See all alerts</Link>
      </div>
      <div className="space-y-1.5">
        {shown.map((x: AppAlert) => (
          <Link key={x.key} to="/alerts" className={cls("flex items-baseline gap-3 rounded-lg border px-3 py-1.5 text-sm hover:brightness-95", rowTone[x.tone])}>
            <b className="min-w-0 flex-1 truncate text-slate-900">{x.title}</b>
            <span className="hidden min-w-0 max-w-[40%] truncate text-xs text-slate-600 md:block">{x.detail}</span>
            <span className="shrink-0 text-xs font-semibold">{x.area}</span>
          </Link>
        ))}
      </div>
      {list.length > shown.length ? <p className="mt-2 text-xs text-slate-500">and {list.length - shown.length} more</p> : null}
    </Card>
  );
}

// -------------------------------------------------------------- money ----

/** Sales, production cost, margin and cost per kg, worked out the same way as the Money page. */
export function MoneyRow({ D, from, to }: { D: Data; from: Date; to: Date }) {
  const a = from.getTime(), b = to.getTime();
  const m = moneyIn(D, a, b);
  const made = m.pel + m.bri;
  const tons = (t: number) => `${t.toLocaleString("en-US", { maximumFractionDigits: t >= 100 ? 0 : 1 })} t`;
  return (
    <div className="mt-4">
      <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-500">Money · owner only</h2>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <OwnerTile to="/money" label="Sales" value={rsK(m.rev)} sub={`${m.sold.length} trucks`} sub2="excluding VAT" />
        <OwnerTile to="/money" label="Production cost" value={rsK(m.cost)} sub={`${tons(made)} made`} sub2={`raw material ${pct(m.rawUse / (m.cost || 1))} of it`} />
        <OwnerTile to="/money" label="Margin on sales" value={rsK(m.margin)} sub={m.rev > 0 ? `${pct(m.margin / m.rev)} of sales` : "nothing sold"} sub2="sales minus the cost of what was sold" />
        <OwnerTile to="/money" label="Cost per kg of pellet" value={rkg(m.cpel)} sub={`briquette ${rkg(m.cbri)} a kg`} sub2={`selling at ${rkg(avgRate(D, pelletId(D), a, b))} and ${rkg(avgRate(D, briquetteId(D), a, b))}`} />
      </div>
    </div>
  );
}

/** Electricity (kWh, kWh per ton made) and diesel (litres, litres per hour) for the period. */
export function PowerTiles({ D, from, to, madeKg }: { D: Data; from: Date; to: Date; madeKg: number }) {
  const a = from.getTime(), b = to.getTime();
  const pw = powerIn(D, a, b);
  const madeT = madeKg / 1000;
  const perTon = madeT > 0 ? pw.kwh / madeT : null;
  const target = targetsOf(D).kwh_per_t;
  const lit = dieselL(D, a, b);
  let used = 0, dm = 0, hours = 0;
  for (const v of D.vehicle) { const s = vehStats(D, v.id, a, b); used += s.used; dm += s.dm; hours += s.hrs; }
  const lph = dm > 0 ? used / dm : null;
  const f0 = (n: number) => Math.round(n).toLocaleString("en-US");
  return (
    <>
      <OwnerTile to="/electricity" label="Electricity" value={`${f0(pw.kwh)} kWh`} alert={!!perTon && perTon > target * 1.1}
        sub={perTon ? `${f0(perTon)} kWh per ton made` : "nothing made"} sub2={`target ${target} kWh/t · ${rsK(pw.cost)}`} />
      <OwnerTile to="/vehicles" label="Diesel" value={`${f0(lit)} L`} sub={lph != null ? `${lph.toFixed(1)} L per hour` : "L per hour needs two fills"} sub2={`${hours.toFixed(1)} h worked by the vehicles`} />
    </>
  );
}

// --------------------------------------------------------- click links ----

/** A name in a table that opens something. */
export const LinkText = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => (
  <button type="button" onClick={onClick} className="text-left font-medium text-brand-700 hover:underline">{children}</button>
);

const Fig = ({ label, value }: { label: string; value: string }) => (
  <div className="rounded-xl border border-slate-200 p-3"><div className="text-xs text-slate-500">{label}</div><div className="font-display text-2xl font-bold">{value}</div></div>
);

// ------------------------------------------------------------- person ----

/** One person for the period: gate in and out, on duty, machine runs, maintenance jobs. */
export function PersonModal({ D, personId, from, to, onClose }: { D: Data; personId: string; from: Date; to: Date; onClose: () => void }) {
  const p = D.person.find((x) => x.id === personId);
  const a = from.getTime(), b = to.getTime(), nowMs = Date.now();
  if (!p) return <Modal title="Person" onClose={onClose}><p className="text-sm text-slate-500">Person not found.</p></Modal>;
  const att = D.attendance.filter((x) => x.person_id === p.id && ms(x.gate_in) >= a && ms(x.gate_in) < b).sort((x, y) => String(y.gate_in).localeCompare(String(x.gate_in)));
  const helperRuns = new Set(D.run_helper.filter((h) => h.person_id === p.id).map((h) => h.run_id as string));
  const end = (r: any) => (r.stopped_at ? ms(r.stopped_at) : nowMs);
  const runs = D.machine_run.filter((r) => (r.operator_id === p.id || helperRuns.has(r.id)) && overlap(ms(r.started_at), end(r), a, b) > 0).sort((x, y) => String(y.started_at).localeCompare(String(x.started_at)));
  const jobs = D.maintenance_job.filter((j) => j.fitter_id === p.id && ms(j.started_at) < b && (!j.fixed_at || ms(j.fixed_at) >= a));
  const runMs = runs.reduce((n, r) => n + overlap(ms(r.started_at), end(r), a, b), 0);
  const tag = (id: string) => D.machine.find((m) => m.id === id)?.tag ?? "-";
  return (
    <Modal title={p.full_name} onClose={onClose} wide>
      <div className="space-y-4 text-sm">
        <p className="text-slate-600">{rolesOf(D, p.id).join(", ") || "No role"}{p.mobile ? ` · ${p.mobile}` : ""} · {fmtDateTime(from.toISOString())} to {fmtDateTime(to.toISOString())}</p>
        {!p.checked ? <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-800">New worker, registered {fmtDateTime(p.registered_at)} by {personName(D, p.registered_by)}. The engineer has not checked the details yet.</p> : null}
        <div className="grid grid-cols-3 gap-3">
          <Fig label="Times on site" value={String(att.length)} />
          <Fig label="On machines" value={hrs(runMs)} />
          <Fig label="On site now" value={onSiteMap(D).has(p.id) ? "Yes" : "No"} />
        </div>
        <div>
          <h3 className="mb-1 font-semibold">Gate and duty</h3>
          <Table head={["Gate in", "On duty", "Gate out", "Entered by"]} empty="No gate entries in this period.">
            {att.map((x) => (
              <tr key={x.id}>
                <Td>{fmtDateTime(x.gate_in)}</Td>
                <Td>{x.on_duty_at ? fmtTime(x.on_duty_at) : <span className="text-slate-400">not marked</span>}</Td>
                <Td>{x.gate_out ? fmtTime(x.gate_out) : <Badge tone="good">On site</Badge>}</Td>
                <Td className="text-slate-500">Gate: {personName(D, x.gate_by)}{x.on_duty_by ? ` · duty: ${personName(D, x.on_duty_by)}` : ""}</Td>
              </tr>
            ))}
          </Table>
        </div>
        <div>
          <h3 className="mb-1 font-semibold">Machine runs</h3>
          <Table head={["Machine", "As", "From", "To", "Time"]} empty="No machine runs in this period.">
            {runs.map((r) => (
              <tr key={r.id}>
                <Td>{tag(r.machine_id)}{D.run_bypass.some((x) => x.run_id === r.id) ? <span className="ml-2"><Badge tone="warn">bypass</Badge></span> : null}</Td>
                <Td>{r.operator_id === p.id ? "Operator" : "Helper"}</Td>
                <Td>{fmtDateTime(r.started_at)}</Td><Td>{r.stopped_at ? fmtTime(r.stopped_at) : "now"}</Td>
                <Td className="font-semibold">{hrs(overlap(ms(r.started_at), end(r), a, b))}</Td>
              </tr>
            ))}
          </Table>
        </div>
        {jobs.length ? (
          <div>
            <h3 className="mb-1 font-semibold">Maintenance jobs</h3>
            <Table head={["Machine", "Problem", "State"]}>
              {jobs.map((j) => <tr key={j.id}><Td>{tag(j.machine_id)}</Td><Td>{j.problem}</Td><Td><Badge tone={j.fixed_at ? "good" : "warn"}>{j.fixed_at ? "Fixed" : "Open"}</Badge></Td></tr>)}
            </Table>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------- ticket ----

/** One weigh ticket. Rupees only when `owner` is true. */
export function TicketModal({ D, ticketId, owner, onClose }: { D: Data; ticketId: string; owner: boolean; onClose: () => void }) {
  const t = D.weigh_ticket.find((x) => x.id === ticketId);
  if (!t) return <Modal title="Truck" onClose={onClose}><p className="text-sm text-slate-500">Truck not found.</p></Modal>;
  const isIn = t.direction === "in";
  const batch = t.batch_id ? D.yard_batch.find((b) => b.id === t.batch_id) : null;
  const moist = tMoist(t);
  const lab = isIn ? labOf(D, t.id) : undefined;
  const net = ticketNet(t);
  const kg = (n: any) => `${kgFmt(num(n))} kg`;
  const rows: [string, ReactNode][] = [
    [isIn ? "Supplier" : "Buyer", (isIn ? D.supplier : D.buyer).find((p) => p.id === (isIn ? t.supplier_id : t.buyer_id))?.name ?? "-"],
    [isIn ? "Material" : "Product", D.material.find((x) => x.id === t.material_id)?.name ?? "-"],
    [isIn ? "First weight (full)" : "First weight (empty)", `${kg(t.first_kg)} at ${fmtDateTime(t.first_at)}`],
    ["Second weight", t.second_kg != null ? `${kg(t.second_kg)} at ${fmtDateTime(t.second_at)}` : "Not yet weighed out"],
    ["Net", net != null ? <b>{kgFmt(net)} kg</b> : "-"],
    ["Time at the factory", t.second_at ? hrs(ms(t.second_at) - ms(t.first_at)) : "-"],
  ];
  if (isIn) {
    const pins = [t.moisture_1, t.moisture_2, t.moisture_3].filter((v) => v != null && v !== "").map(Number);
    rows.push(["Moisture (pins)", moist != null ? `${moist.toFixed(1)}%${pins.length > 1 ? ` (${pins.join(", ")})` : ""}` : "-"]);
    rows.push(["Unloaded at", batch ? `${D.yard.find((y) => y.id === batch.yard_id)?.name ?? "-"} · ${batchCode(D, batch)}` : "-"]);
    rows.push(["Lab result", lab ? `${lab.report_no} · ${lab.method}${lab.moisture_pct != null ? ` · moisture ${num(lab.moisture_pct)}%` : ""}${lab.ash_pct != null ? ` · ash ${num(lab.ash_pct)}%` : ""}` : "No lab test"]);
  } else {
    rows.push(["Sold from yard", batch ? `${D.yard.find((y) => y.id === batch.yard_id)?.name ?? "-"} · ${batchCode(D, batch)}` : "-"]);
    rows.push(["Challan", String(t.challan_no ?? "-")]);
  }
  rows.push(["Driver", [t.driver_name, t.driver_contact].filter(Boolean).join(" · ") || "-"]);
  rows.push(["Weighed by", personName(D, t.entered_by)]);

  const money: [string, string][] = [];
  if (owner && net != null) {
    if (isIn) {
      const pk = payKg(D, t);
      money.push(["Paid on", `${kgFmt(pk)} kg${pk < net ? ` (${kgFmt(net - pk)} kg off for moisture)` : ""}`]);
      money.push(["Price", `${rkg(priceRaw(D, t.material_id, t.supplier_id, ms(t.first_at)))} a kg`]);
      money.push(["Amount", rs(rawAmt(D, t))]);
    } else {
      const bill = billOf(D, t.id);
      money.push(["Bill", bill ? `No. ${bill.bill_no} · ${String(bill.bill_date).slice(0, 10)} · ${bill.payment_mode}` : "Not billed yet (listed price used)"]);
      money.push(["Rate", `${rkg(saleRate(D, t))} a kg`]);
      money.push(["Amount", `${rs(saleAmt(D, t))} + VAT ${num(vatPctOf(D, t))}% ${rs(vatOf(D, t))}`]);
    }
  }
  return (
    <Modal title={`W.B.S.N. ${t.wbsn} · ${t.vehicle_no}`} onClose={onClose}>
      <dl className="divide-y divide-slate-100 text-sm">
        {rows.map(([k, v]) => <div key={k} className="flex gap-3 py-1.5"><dt className="w-40 shrink-0 text-slate-500">{k}</dt><dd className="min-w-0 flex-1">{v}</dd></div>)}
      </dl>
      {money.length ? (
        <>
          <h3 className="mb-1 mt-4 text-xs font-semibold uppercase tracking-wide text-slate-500">Money · owner only</h3>
          <dl className="divide-y divide-slate-100 text-sm">
            {money.map(([k, v]) => <div key={k} className="flex gap-3 py-1.5"><dt className="w-40 shrink-0 text-slate-500">{k}</dt><dd className="min-w-0 flex-1 font-semibold">{v}</dd></div>)}
          </dl>
        </>
      ) : null}
    </Modal>
  );
}
