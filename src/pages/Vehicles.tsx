import { useEffect, useMemo, useState } from "react";
import { useData } from "../lib/data";
import { useAuth } from "../lib/auth";
import DriverPanel from "../components/DriverPanel";
import { Badge, Button, Card, Select, Table, Td } from "../components/ui";
import { VehicleEditor } from "./Setup";
import { DAY } from "../lib/util";
import { num, personName } from "../shared/rules";
import { fmtDateTime, fmtTime, type Row } from "../shared/time";
import { lastMeter, meterOf, meterOfId, openSession, vehStats } from "../shared/vehicles";

const PERIODS = [{ value: "7d", label: "Last 7 days" }, { value: "30d", label: "Last 30 days" }, { value: "all", label: "All records" }];
const ms = (v: any) => new Date(v).getTime();
const f1 = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const f0 = (n: number) => Math.round(n).toLocaleString("en-US");
const day = (v: any) => fmtDateTime(v).replace(/ \d\d:\d\d$/, "");

/** The driver's screen for everyone who may open this page; management also gets the diesel report below it. */
export default function Vehicles() {
  const { session } = useAuth();
  const mgmt = session!.roles.some((r) => r === "Owner" || r === "Manager" || r === "Engineer");
  return (
    <div className="space-y-8">
      <DriverPanel />
      {mgmt ? <AllVehicles /> : null}
      {mgmt ? <Report /> : null}
    </div>
  );
}

/** Every vehicle the factory has. The Owner and a Manager can edit one. */
function AllVehicles() {
  const { D, reload } = useData();
  const { session } = useAuth();
  const canEdit = session!.roles.some((r) => r === "Owner" || r === "Manager");
  const [editing, setEditing] = useState<Row | null>(null);
  const list = [...D.vehicle].sort((a, b) => String(a.name).localeCompare(String(b.name)));

  return (
    <div>
      <h2 className="mb-2 font-semibold">All vehicles ({list.length})</h2>
      <Table head={["Name", "Type", "Registration", "Meter", "Last reading", "Now", "Drivers", ""]} empty="No vehicles set up yet.">
        {list.map((v) => {
          const km = v.meter === "km";
          const last = lastMeter(D, v.id);
          const open = openSession(D, v.id);
          const drivers = D.driver_vehicle.filter((o) => o.vehicle_id === v.id).map((o) => personName(D, o.person_id));
          return (
            <tr key={v.id}>
              <Td className="font-semibold">{v.name}</Td>
              <Td>{v.type}</Td>
              <Td>{v.reg_no ?? "—"}</Td>
              <Td>{meterOf(v).name}</Td>
              <Td>{last != null ? `${f1(last)} ${km ? "km" : "h"}` : "—"}</Td>
              <Td>{open ? <Badge tone="good">Working · {personName(D, open.driver_id)}</Badge> : <Badge>Parked</Badge>}</Td>
              <Td>{drivers.length ? drivers.join(", ") : <span className="text-slate-400">None ticked</span>}</Td>
              <Td>{canEdit ? <Button small kind="ghost" onClick={() => setEditing(v)}>Edit</Button> : null}</Td>
            </tr>
          );
        })}
      </Table>
      {editing ? <VehicleEditor row={editing} onClose={() => setEditing(null)} onSaved={reload} /> : null}
    </div>
  );
}

/** Diesel used by the JCB and tractors, from the drivers' entries. */
function Report() {
  const { D, needDays } = useData();
  const [period, setPeriod] = useState("7d");
  const days = period === "30d" ? 30 : period === "all" ? 3650 : 7;
  useEffect(() => needDays(Math.min(400, days + 2)), [days, needDays]);
  const now = Date.now(), a = now - days * DAY;

  const rows = useMemo(() => D.vehicle.map((v) => ({ v, s: vehStats(D, v.id, a, Date.now() + 1) })), [D, a]);
  // Hours and kilometres are never added together: a type with both meters gets a row for each.
  const types = new Map<string, { name: string; v: Row; n: number; hrs: number; lit: number; used: number; dm: number }>();
  for (const { v, s } of rows) {
    const key = `${v.type}|${meterOf(v).unit}`;
    const t = types.get(key) ?? { name: v.type, v, n: 0, hrs: 0, lit: 0, used: 0, dm: 0 };
    t.n++; t.hrs += s.hrs; t.lit += s.lit; t.used += s.used; t.dm += s.dm;
    types.set(key, t);
  }
  const mixed = new Set([...types.values()].map((t) => t.name).filter((n, i, all) => all.indexOf(n) !== i));
  const fuel = D.diesel_fill.filter((f) => ms(f.at) >= a).sort((x, y) => ms(y.at) - ms(x.at));
  const ses = D.vehicle_session.filter((x) => ms(x.started_at) >= a).sort((x, y) => ms(y.started_at) - ms(x.started_at));
  const vname = (id: string) => D.vehicle.find((v) => v.id === id)?.name ?? "-";
  const R = "text-right";

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3 border-t border-slate-300 pt-6">
        <div>
          <h1 className="font-bold text-slate-900">Diesel report</h1>
          <p className="text-sm text-slate-500">Diesel used by the JCB and tractors, from the drivers' entries.</p>
        </div>
        <div className="w-44"><Select value={period} onChange={(v) => setPeriod(v || "7d")} options={PERIODS} placeholder="Period" /></div>
      </div>
      <div className="space-y-4">
        <div className="grid gap-4 xl:grid-cols-2">
          <Card>
            <h2 className="mb-2 font-semibold">By vehicle</h2>
            <Table head={["Vehicle", "Type", "Meter", "Worked", "Diesel (L)", "Diesel use", "Last fill"]} empty="No vehicles set up.">
              {rows.map(({ v, s }) => (
                <tr key={v.id}>
                  <Td>{v.name}</Td><Td>{v.type}</Td><Td>{meterOf(v).name}</Td><Td className={R}>{meterOf(v).amount(s.hrs)}</Td><Td className={R}>{f0(s.lit)}</Td>
                  <Td className={R}><b>{meterOf(v).use(s.lph) ?? "—"}</b></Td>
                  <Td>{s.last ? `${day(s.last.at)} · ${num(s.last.litres)} L` : "—"}</Td>
                </tr>
              ))}
            </Table>
          </Card>
          <Card>
            <h2 className="mb-2 font-semibold">By type</h2>
            <Table head={["Type", "Vehicles", "Worked", "Diesel (L)", "Diesel use"]} empty="No vehicles set up.">
              {[...types.entries()].map(([k, t]) => (
                <tr key={k}>
                  <Td>{t.name}{mixed.has(t.name) ? ` (${meterOf(t.v).unit})` : ""}</Td><Td className={R}>{t.n}</Td><Td className={R}>{meterOf(t.v).amount(t.hrs)}</Td><Td className={R}>{f0(t.lit)}</Td>
                  <Td className={R}><b>{t.dm > 0 ? meterOf(t.v).use(t.used / t.dm) ?? "—" : "—"}</b></Td>
                </tr>
              ))}
            </Table>
            <p className="mt-2 text-xs text-slate-500">Diesel use = diesel filled after the first fill in the period, against the meter between the first and last fill: litres per hour on an hour meter, km per litre on a kilometre meter.</p>
          </Card>
        </div>
        <div className="grid gap-4 xl:grid-cols-2">
          <Card>
            <h2 className="mb-2 font-semibold">Diesel fills</h2>
            <Table head={["Date", "Vehicle", "Litres", "Meter", "Driver"]} empty="No fills in this period.">
              {fuel.map((f) => (
                <tr key={f.id}>
                  <Td>{fmtDateTime(f.at)}</Td><Td>{vname(f.vehicle_id)}</Td><Td className={R}>{num(f.litres)}</Td>
                  <Td className={R}>{f.meter != null ? meterOfId(D, f.vehicle_id).amount(num(f.meter)) : "—"}</Td><Td>{personName(D, f.by)}</Td>
                </tr>
              ))}
            </Table>
          </Card>
          <Card>
            <h2 className="mb-2 font-semibold">Work log</h2>
            <Table head={["Date", "Vehicle", "Driver", "Time", "Worked", "Description"]} empty="No work logged in this period.">
              {ses.map((x) => (
                <tr key={x.id}>
                  <Td>{day(x.started_at)}</Td><Td>{vname(x.vehicle_id)}</Td><Td>{personName(D, x.driver_id)}</Td>
                  <Td>{fmtTime(x.started_at)}–{x.stopped_at ? fmtTime(x.stopped_at) : "now"}</Td>
                  <Td className={R}>{x.meter_end != null && x.meter_start != null ? meterOfId(D, x.vehicle_id).amount(num(x.meter_end) - num(x.meter_start)) : "—"}</Td>
                  <Td>{x.job ?? ""}</Td>
                </tr>
              ))}
            </Table>
          </Card>
        </div>
      </div>
    </div>
  );
}