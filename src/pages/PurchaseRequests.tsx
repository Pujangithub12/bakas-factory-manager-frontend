// Purchase requests: anyone asks; the Owner or a Manager approves or rejects; the store orders and receives.
import { seesMoney } from "../lib/roles";
import { useEffect, useState } from "react";
import { useData } from "../lib/data";
import { useAuth } from "../lib/auth";
import { push } from "../lib/api";
import { useDateMode, fmtDay } from "../lib/nepali";
import { Badge, Button, Check, ErrorText, Modal, PageHeader, Table, Td, useRun } from "../components/ui";
import { ReceiveDialog, qty } from "../components/StoreDialogs";
import ApproversDialog from "../components/ApproversDialog";
import { canApprovePR } from "../lib/approvers";
import { NewPRDialog, OrderDialog, ReceiveAllDialog, RejectDialog, dLab, dateIn } from "../components/PurchaseDialogs";
import { rs } from "../shared/money";
import { PR_TONE, hasRole, itemName, num, personName, prLines, prText } from "../shared/rules";
import { fmtDateTime, nowIso, type Row } from "../shared/time";

type Tab = "Open" | "Requested" | "Approved" | "Ordered" | "Received" | "Rejected" | "All";
const TABS: Tab[] = ["Open", "Requested", "Approved", "Ordered", "Received", "Rejected", "All"];
const OPEN = ["Requested", "Approved", "Ordered"];
type Dlg = { k: "new" } | { k: "approvers" } | { k: "detail" | "order" | "reject" | "receive"; pr: Row } | null;

/** Open ones: urgent first, then the soonest need-by date. Closed ones: the latest first. */
function order(a: Row, b: Row) {
  const ao = OPEN.includes(a.status), bo = OPEN.includes(b.status);
  if (ao !== bo) return ao ? -1 : 1;
  if (ao) {
    if ((a.priority === "Urgent") !== (b.priority === "Urgent")) return a.priority === "Urgent" ? -1 : 1;
    const an = a.need_by ? String(a.need_by).slice(0, 10) : "9999", bn = b.need_by ? String(b.need_by).slice(0, 10) : "9999";
    if (an !== bn) return an.localeCompare(bn);
  }
  return String(b.requested_at).localeCompare(String(a.requested_at));
}

/** Who may do what, as the server checks it (backend/src/sync.ts). */
function useAccess() {
  const { D } = useData();
  const { session } = useAuth();
  const roles = session!.roles;
  return {
    me: session!.person.id,
    approve: canApprovePR(D, session!.person.id, roles),
    store: hasRole(roles, "Store", "Owner", "Manager", "Supervisor"),
    owner: seesMoney(roles),
    isOwner: roles.includes("Owner"),
  };
}

export default function PurchaseRequests() {
  const { D, needDays } = useData();
  const acc = useAccess();
  const [mode] = useDateMode();
  const seesAll = acc.approve || acc.store;
  const [tab, setTab] = useState<Tab>("Open");
  const [mine, setMine] = useState(!seesAll);
  const [dlg, setDlg] = useState<Dlg>(null);
  const close = () => setDlg(null);
  // Finished requests older than the loaded days are not sent; ask for a month when they are looked at.
  useEffect(() => { if (tab === "Received" || tab === "Rejected" || tab === "All") needDays(30); }, [tab, needDays]);

  const today = dateIn(0);
  const base = D.purchase_request.filter((p) => !mine || p.requested_by === acc.me);
  const count = (t: Tab) => base.filter((p) => (t === "All" ? true : t === "Open" ? OPEN.includes(p.status) : p.status === t)).length;
  const list = base.filter((p) => (tab === "All" ? true : tab === "Open" ? OPEN.includes(p.status) : p.status === tab)).sort(order);
  const waiting = D.purchase_request.filter((p) => p.status === "Requested").length;
  const toOrder = D.purchase_request.filter((p) => p.status === "Approved").length;
  const coming = D.purchase_request.filter((p) => p.status === "Ordered").length;

  const needBy = (p: Row) => {
    if (!p.need_by) return "-";
    const k = String(p.need_by).slice(0, 10);
    const late = OPEN.includes(p.status) && k < today;
    return <span className={late ? "font-semibold text-red-700" : ""}>{fmtDay(k, mode)}{late ? ", late" : ""}</span>;
  };

  return (
    <div className="space-y-4">
      <PageHeader title="Purchase requests" sub="Ask for anything the factory needs. The Owner or the Manager approves it, the store orders it and receives it.">
        <div className="flex items-center gap-2">
          {/* Only the Owner decides who approves. */}
          {acc.isOwner ? <Button onClick={() => setDlg({ k: "approvers" })}>Approval</Button> : null}
          <Button onClick={() => setDlg({ k: "new" })}>New request</Button>
        </div>
      </PageHeader>

      {seesAll ? (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-slate-600">
          <span><b className="text-slate-900">{waiting}</b> waiting for approval</span>
          <span><b className="text-slate-900">{toOrder}</b> approved, to order</span>
          <span><b className="text-slate-900">{coming}</b> ordered, to receive</span>
          <span className="ml-auto"><Check label="Only my requests" value={mine} onChange={setMine} /></span>
        </div>
      ) : <p className="text-sm text-slate-500">Your own requests.</p>}

      <div className="flex flex-wrap gap-1 border-b border-slate-200" role="tablist">
        {TABS.map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-semibold ${tab === t ? "border-brand-700 text-brand-800" : "border-transparent text-slate-500 hover:text-slate-800"}`}>
            {t} <span className="font-normal text-slate-400">{count(t)}</span>
          </button>
        ))}
      </div>

      <Table head={["No.", "Items", "Need by", "Asked by", "Status", ""]} empty={tab === "Open" ? "Nothing waiting." : "No requests here."}>
        {list.map((p) => (
          <tr key={p.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setDlg({ k: "detail", pr: p })}>
            <Td className="whitespace-nowrap font-mono text-xs">
              {p.pr_no}
              {p.priority === "Urgent" ? <span className="ml-2"><Badge tone="bad">Urgent</Badge></span> : null}
            </Td>
            <Td className="max-w-md whitespace-normal">
              <span className="text-slate-900">{prText(D, p) || "-"}</span>
              {p.reason ? <span className="block text-xs text-slate-500">{p.reason}</span> : null}
            </Td>
            <Td className="whitespace-nowrap">{needBy(p)}</Td>
            <Td className="whitespace-nowrap">{personName(D, p.requested_by)}<span className="block text-xs text-slate-500">{dLab(p.requested_at)}</span></Td>
            <Td><Badge tone={PR_TONE[p.status]}>{p.status}</Badge></Td>
            <Td><div onClick={(e) => e.stopPropagation()}><Actions pr={p} onOpen={setDlg} /></div></Td>
          </tr>
        ))}
      </Table>
      {tab === "Received" || tab === "Rejected" || tab === "All" ? <p className="text-xs text-slate-500">Finished requests of the last month are shown.</p> : null}

      {dlg?.k === "new" ? <NewPRDialog onClose={close} /> : null}
      {dlg?.k === "approvers" ? <ApproversDialog onClose={close} /> : null}
      {dlg?.k === "detail" ? <Detail id={dlg.pr.id} onOpen={setDlg} onClose={close} /> : null}
      {dlg?.k === "order" ? <OrderDialog pr={dlg.pr} onClose={close} /> : null}
      {dlg?.k === "reject" ? <RejectDialog pr={dlg.pr} onClose={close} /> : null}
      {dlg?.k === "receive" ? <Receive pr={dlg.pr} onClose={close} /> : null}
    </div>
  );
}

/** One store item on the request: the usual receive dialog. Several, or none: receive the whole request. */
function Receive({ pr, onClose }: { pr: Row; onClose: () => void }) {
  const { D } = useData();
  const storeLines = prLines(D, pr.id).filter((l) => l.item_id);
  return storeLines.length === 1 ? <ReceiveDialog prId={pr.id} onClose={onClose} /> : <ReceiveAllDialog pr={pr} onClose={onClose} />;
}

/** The next step this person may take on a request. */
function Actions({ pr, onOpen }: { pr: Row; onOpen: (d: Dlg) => void }) {
  const acc = useAccess();
  const { patch } = useData();
  const { busy, error, run } = useRun();
  const approve = () => run(async () => {
    const data = { id: pr.id, status: "Approved", approved_by: acc.me, approved_at: nowIso() };
    await push([{ table: "purchase_request", data }]);
    patch("purchase_request", (rows) => rows.map((r) => (r.id === pr.id ? { ...r, ...data } : r)));
  });
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {pr.status === "Requested" && acc.approve ? (
        <>
          <Button small disabled={busy} onClick={approve}>Approve</Button>
          <Button small kind="ghost" onClick={() => onOpen({ k: "reject", pr })}>Reject</Button>
        </>
      ) : null}
      {pr.status === "Approved" && acc.store ? <Button small onClick={() => onOpen({ k: "order", pr })}>Mark ordered</Button> : null}
      {pr.status === "Ordered" && acc.store ? <Button small onClick={() => onOpen({ k: "receive", pr })}>Receive</Button> : null}
      {error ? <span className="basis-full"><ErrorText text={error} /></span> : null}
    </div>
  );
}

/** A request with its lines and who did each step, and when. */
function Detail({ id, onOpen, onClose }: { id: string; onOpen: (d: Dlg) => void; onClose: () => void }) {
  const { D } = useData();
  const acc = useAccess();
  const [mode] = useDateMode();
  const p = D.purchase_request.find((x) => x.id === id);
  if (!p) return null;
  const lines = prLines(D, p.id);
  const received = D.store_movement.filter((m) => m.pr_id === p.id && m.type === "in");
  const rejected = p.status === "Rejected";
  const day = (v: unknown) => (v ? fmtDay(String(v).slice(0, 10), mode) : "-");

  const steps: { label: string; by?: string | null; at?: string | null; note?: string | null; tone?: string }[] = [
    { label: "Requested", by: p.requested_by, at: p.requested_at, note: [p.priority === "Urgent" ? "Urgent" : "Normal", p.need_by ? `need by ${day(p.need_by)}` : null].filter(Boolean).join(" · ") },
    rejected
      ? { label: "Rejected", by: p.approved_by, at: p.approved_at, note: p.reject_reason, tone: "text-red-700" }
      : { label: "Approved", by: p.approved_by, at: p.approved_at },
    ...(rejected ? [] : [
      { label: "Ordered", by: p.ordered_by, at: p.ordered_at, note: [p.vendor ? `from ${p.vendor}` : null, p.expected_on ? `expected ${day(p.expected_on)}` : null, acc.owner && p.amount != null ? rs(num(p.amount)) : null].filter(Boolean).join(" · ") },
      { label: "Received", by: p.received_by, at: p.received_at },
    ]),
  ];

  return (
    <Modal title={`${p.pr_no}${p.priority === "Urgent" ? " · urgent" : ""}`} onClose={onClose} wide>
      <div className="mb-3 flex items-center gap-2">
        <Badge tone={PR_TONE[p.status]}>{p.status}</Badge>
        {p.reason ? <span className="text-sm text-slate-600">{p.reason}</span> : null}
      </div>

      <Table head={["Item", "Quantity", "In store now"]}>
        {lines.map((l) => {
          const it = l.item_id ? D.store_item.find((i) => i.id === l.item_id) : undefined;
          return (
            <tr key={l.id}>
              <Td>{l.description || itemName(D, l.item_id)}{l.item_id ? null : <span className="block text-xs text-slate-500">Not a store item</span>}</Td>
              <Td>{qty(l.qty)} {l.unit ?? ""}</Td>
              <Td>{it ? `${qty(it.qty)} ${it.unit ?? ""}` : "-"}</Td>
            </tr>
          );
        })}
      </Table>

      <h3 className="mb-2 mt-5 text-sm font-semibold uppercase tracking-wide text-slate-500">History</h3>
      <ol className="space-y-2">
        {steps.map((s) => (
          <li key={s.label} className="flex gap-3 text-sm">
            <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${s.at ? "bg-brand-700" : "bg-slate-300"}`} />
            <div>
              <span className={`font-semibold ${s.at ? s.tone ?? "text-slate-900" : "text-slate-400"}`}>{s.label}</span>
              {s.at ? <span className="text-slate-600"> by {personName(D, s.by)}, {fmtDateTime(s.at)}</span> : <span className="text-slate-400"> not yet</span>}
              {s.note ? <span className={`block text-xs ${s.tone ?? "text-slate-500"}`}>{s.note}</span> : null}
            </div>
          </li>
        ))}
      </ol>

      {received.length ? (
        <>
          <h3 className="mb-2 mt-5 text-sm font-semibold uppercase tracking-wide text-slate-500">Into the store</h3>
          <ul className="space-y-1 text-sm text-slate-700">
            {received.map((m) => <li key={m.id}>{qty(m.qty)} {itemName(D, m.item_id)} · {personName(D, m.by)}, {fmtDateTime(m.at)}{m.note ? ` · ${m.note}` : ""}</li>)}
          </ul>
        </>
      ) : null}

      <div className="mt-5 flex justify-end gap-2">
        <Actions pr={p} onOpen={onOpen} />
        <Button kind="ghost" onClick={onClose}>Close</Button>
      </div>
    </Modal>
  );
}