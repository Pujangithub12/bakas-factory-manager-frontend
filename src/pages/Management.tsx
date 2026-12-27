// Management: the log sheets and the shift crew on one page, one tab each. (Machines is its own page.)
// The tab is kept in the address (?tab=crew), so a reload or a shared link opens the same one.
// Each tab shows only to the roles that had its page before: Operators see Log sheets, not Shift & crew.
import { Navigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../lib/auth";
import LogSheets from "./LogSheets";
import Crew from "./Crew";
import { ProductionBar } from "../components/ProductionModals";

const MGMT = ["Owner", "Manager", "Engineer"];
export const MANAGEMENT_TABS = [
  { key: "log-sheets", label: "Log sheets", roles: ["Operator", ...MGMT] },
  { key: "crew", label: "Shift & crew", roles: MGMT },
] as const;
type Key = (typeof MANAGEMENT_TABS)[number]["key"];

export default function Management() {
  const { session } = useAuth();
  const [params, setParams] = useSearchParams();
  const tabs = MANAGEMENT_TABS.filter((t) => t.roles.some((r) => session!.roles.includes(r)));
  const asked = params.get("tab");
  // Old links to the Machines tab open the Machines page.
  if (asked === "machines") return <Navigate to="/machines" replace />;
  const tab: Key = tabs.find((t) => t.key === asked)?.key ?? tabs[0].key;

  return (
    <div className="space-y-4">
      <ProductionBar />
      <div className="flex gap-1 border-b border-slate-200" role="tablist" aria-label="Management">
        {tabs.map((t) => (
          <button key={t.key} role="tab" aria-selected={tab === t.key} onClick={() => setParams({ tab: t.key }, { replace: true })}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-semibold ${tab === t.key ? "border-brand-700 text-brand-800" : "border-transparent text-slate-500 hover:text-slate-800"}`}>
            {t.label}
          </button>
        ))}
      </div>
      {tab === "log-sheets" ? <LogSheets /> : null}
      {tab === "crew" ? <Crew /> : null}
    </div>
  );
}
