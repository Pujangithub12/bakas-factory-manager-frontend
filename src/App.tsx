import { useEffect, useState, type ReactElement } from "react";
import { NavLink, Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "./lib/auth";
import { useData, useDataStatus } from "./lib/data";
import { cls } from "./lib/util";
import { Button, Logo } from "./components/ui";
import { fmtTime } from "./shared/time";
import { attendanceAccess } from "./shared/rules";
import { ROLE_LIST } from "./lib/roles";
import type { Data } from "./shared/types";
import Login from "./pages/Login";
import Dashboard from "./pages/Dashboard";
import Machines from "./pages/Machines";
import MachineDetails from "./pages/MachineDetails";
import LogSheets from "./pages/LogSheets";
import Weighbridge from "./pages/Weighbridge";
import Yards from "./pages/Yards";
import Gate from "./pages/Gate";
import Crew from "./pages/Crew";
import Attendance from "./pages/Attendance";
import Locations from "./pages/Locations";
import Jobs from "./pages/Jobs";
import Setup from "./pages/Setup";
import Users from "./pages/Users";
import Money from "./pages/Money";
import MoneyEntry from "./pages/MoneyEntry";
import Prices from "./pages/Prices";
import Lab from "./pages/Lab";
import Electricity from "./pages/Electricity";
import Alerts from "./pages/Alerts";
import Vehicles from "./pages/Vehicles";
import PhoneApp from "./pages/PhoneApp";
import Store from "./pages/Store";
import PurchaseRequests from "./pages/PurchaseRequests";
import Planning from "./pages/Planning";

const MGMT = ["Owner", "Manager", "Supervisor"];
/** `group`: shown inside a folding section of the side bar with that name.
 *  `via`: no side bar link for someone who has that other page, because they reach this one from there. */
type Page = { path: string; label: string; roles: readonly string[]; el: ReactElement; need?: (D: Data, id: string, roles: string[]) => boolean; group?: string; via?: string };
const PAGES: Page[] = [
  { path: "/dashboard", label: "Dashboard", roles: ["Owner", "Manager", "Accountant"], el: <Dashboard /> },
  { path: "/crew", label: "Shift & crew", roles: MGMT, el: <Crew />, group: "Management" },
  { path: "/machines", label: "Machines", roles: ["Operator", ...MGMT], el: <Machines />, group: "Management" },
  { path: "/log-sheets", label: "Log sheets", roles: ["Operator", ...MGMT], el: <LogSheets />, group: "Management" },
  { path: "/machine-details", label: "Machine details", roles: ["Owner", "Manager", "Supervisor", "Fitter", "Operator"], el: <MachineDetails />, via: "/machines" },
  { path: "/weighbridge", label: "Weighbridge", roles: ["Weighbridge", "Owner", "Manager"], el: <Weighbridge />, group: "Weighbridge" },
  { path: "/yards", label: "Yards & batches", roles: MGMT, el: <Yards />, group: "Weighbridge" },
  { path: "/gate", label: "Security", roles: ["Security", ...MGMT], el: <Gate /> },
  // Anyone the Owner gives access to, whatever their role.
  { path: "/attendance", label: "Attendance", roles: ROLE_LIST, el: <Attendance />, need: (D, id, roles) => attendanceAccess(D, id, roles) !== "none" },
  { path: "/locations", label: "Locations", roles: ["Owner"], el: <Locations /> },
  { path: "/jobs", label: "Maintenance jobs", roles: ["Fitter", ...MGMT], el: <Jobs /> },
  { path: "/money", label: "Money", roles: ["Owner", "Accountant"], el: <Money />, group: "Finance" },
  { path: "/money-entry", label: "Money entry", roles: ["Owner", "Manager", "Accountant"], el: <MoneyEntry />, group: "Finance" },
  { path: "/prices", label: "Prices and rates", roles: ["Owner"], el: <Prices />, group: "Finance" },
  { path: "/lab", label: "Lab", roles: ["Weighbridge", "Owner", "Manager", "Supervisor"], el: <Lab /> },
  { path: "/electricity", label: "Electricity", roles: MGMT, el: <Electricity /> },
  { path: "/alerts", label: "Alerts", roles: ["Owner", "Manager", "Supervisor", "Operator", "Security", "Fitter", "Store", "Weighbridge"], el: <Alerts /> },
  { path: "/vehicles", label: "Vehicles & fuel", roles: ["Driver", ...MGMT], el: <Vehicles /> },
  { path: "/phone-app", label: "Phone app", roles: ["Owner", "Manager"], el: <PhoneApp /> },
  { path: "/store", label: "Store", roles: ["Store", "Fitter", "Owner", "Manager", "Supervisor", "Accountant"], el: <Store /> },
  { path: "/purchase-requests", label: "Purchase requests", roles: ROLE_LIST, el: <PurchaseRequests /> },
  { path: "/planning", label: "Planning", roles: MGMT, el: <Planning /> },
  { path: "/users", label: "Users & roles", roles: ["Owner", "Manager"], el: <Users /> },
  { path: "/setup", label: "Setup lists", roles: ["Owner", "Manager"], el: <Setup /> },
];

function NavItem({ p, inner }: { p: Page; inner?: boolean }) {
  return (
    <NavLink
      to={p.path}
      className={({ isActive }) => cls("block rounded-lg py-2 text-sm font-medium", inner ? "pl-6 pr-3" : "px-3", isActive ? "bg-brand-700 text-white" : "text-brand-100 hover:bg-brand-900")}
    >
      {p.label}
    </NavLink>
  );
}

/** A folding section of the side bar. Clicking it opens its first page; clicking it again while there folds it. */
function NavGroup({ name, pages }: { name: string; pages: Page[] }) {
  const { pathname } = useLocation();
  const go = useNavigate();
  const here = pages.some((p) => pathname === p.path);
  const [open, setOpen] = useState(here);
  useEffect(() => { if (here) setOpen(true); }, [here]);
  const shown = open;
  return (
    <div>
      <button
        onClick={() => { if (here) setOpen(!shown); else { setOpen(true); go(pages[0].path); } }}
        aria-expanded={shown}
        className={cls("flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm font-medium hover:bg-brand-900", here ? "text-white" : "text-brand-100")}
      >
        {name}
        <span className={cls("text-xs transition-transform", shown && "rotate-90")}>›</span>
      </button>
      {shown ? <div className="mt-1 space-y-1">{pages.map((p) => <NavItem key={p.path} p={p} inner />)}</div> : null}
    </div>
  );
}

type MenuEntry = { name: string } & ({ page: Page } | { pages: Page[] });
const byName = (a: string, b: string) => a.localeCompare(b);

/** The side bar: Dashboard at the top, then single links and sections together in alphabetical order, as are each section's links.
 *  PAGES keeps its own order, which decides the page shown after signing in. */
function menu(pages: Page[]): MenuEntry[] {
  const out: MenuEntry[] = pages.filter((p) => !p.group).map((p) => ({ name: p.label, page: p }));
  for (const name of new Set(pages.flatMap((p) => (p.group ? [p.group] : [])))) {
    out.push({ name, pages: pages.filter((p) => p.group === name).sort((a, b) => byName(a.label, b.label)) });
  }
  const top = (m: MenuEntry) => ("page" in m && m.page.path === "/dashboard" ? 0 : 1);
  return out.sort((a, b) => top(a) - top(b) || byName(a.name, b.name));
}

/** "Updated 14:45" and the Refresh button. On its own, so a refresh starting and ending redraws only this, not the page. */
function LoadStatus() {
  const { reload } = useData();
  const { loadedAt, loading, error } = useDataStatus();
  return (
    <>
      {error ? <span className="font-semibold text-red-700">{error}</span> : null}
      <span>{loadedAt ? `Updated ${fmtTime(loadedAt.toISOString())}` : "Loading..."}</span>
      <Button kind="ghost" small onClick={reload} disabled={loading}>{loading ? "Refreshing..." : "Refresh"}</Button>
    </>
  );
}

export default function App() {
  const { session, signOut } = useAuth();
  const { D } = useData();
  if (!session) return <Login />;

  const allowed = PAGES.filter((p) => p.roles.some((r) => session.roles.includes(r)) && (!p.need || p.need(D, session.person.id, session.roles)));

  return (
    <div className="flex min-h-screen bg-page text-slate-900">
      <aside className="no-print sticky top-0 flex h-screen w-60 shrink-0 flex-col bg-brand-950 p-4 text-brand-50">
        <div className="mb-6 flex items-center gap-3">
          <Logo />
          <div>
            <div className="font-display text-2xl font-bold leading-none">BAKAS FACTORY</div>
            <div className="mt-1 text-[11px] text-brand-300">Bakas Renewable Energy · Sarlahi</div>
          </div>
        </div>
        <nav className="side-scroll -mr-3 flex-1 space-y-1 overflow-y-auto pr-3">
          {menu(allowed.filter((p) => !allowed.some((x) => x.path === p.via))).map((m) => ("page" in m ? <NavItem key={m.page.path} p={m.page} /> : <NavGroup key={m.name} name={m.name} pages={m.pages} />))}
        </nav>
        <div className="mt-4 border-t border-brand-800 pt-4 text-sm">
          <div className="font-semibold">{session.person.full_name}</div>
          <div className="mb-3 text-xs text-brand-300">{session.roles.join(", ")}</div>
          <Button kind="ghost" small onClick={signOut}><span className="text-brand-100">Sign out</span></Button>
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        <div className="no-print flex items-center justify-end gap-3 border-b border-slate-200 bg-white px-6 py-2 text-xs text-slate-500">
          <LoadStatus />
        </div>
        <main className="p-6">
          {allowed.length === 0 ? (
            <p className="text-slate-600">Your role has no laptop screens yet. Use the phone app.</p>
          ) : (
            <Routes>
              {allowed.map((p) => <Route key={p.path} path={p.path} element={p.el} />)}
              <Route path="*" element={<Navigate to={allowed[0].path} replace />} />
            </Routes>
          )}
        </main>
      </div>
    </div>
  );
}
