// Who may approve or reject a purchase request. The same rules as backend/src/approvers.ts; the server enforces them,
// this only decides what to show. The Owner always may. The Owner ticks anyone else, from any role.
// Until the Owner has saved a list, the Owner and Managers approve, as before.
import type { Data } from "../shared/types";

export const PR_APPROVERS_KEY = "pr_approvers";

/** The list as the Owner saved it (person ids), or null when none was ever saved. */
export function approverList(D: Data): string[] | null {
  const v = D.setting?.find((s) => s.key === PR_APPROVERS_KEY)?.value;
  return Array.isArray(v) ? (v as string[]) : null;
}

export function canApprovePR(D: Data, personId: string, roles: string[]): boolean {
  if (roles.includes("Owner")) return true;
  const list = approverList(D);
  return list ? list.includes(personId) : roles.includes("Manager");
}