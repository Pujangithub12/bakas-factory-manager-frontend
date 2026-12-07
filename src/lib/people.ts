// Who may edit or delete people on the Security page. The same rules as backend/src/people.ts; the server enforces
// them, this only decides what to show.
import type { Data } from "../shared/types";
import { rank } from "./roles";

export const PEOPLE_ACCESS_KEY = "people_access";
export type PeopleGrant = { edit: boolean; delete: boolean };
export type PeopleList = Record<string, Partial<PeopleGrant>>;

/** The list as the Owner saved it. */
export function peopleList(D: Data): PeopleList {
  const v = D.setting?.find((s) => s.key === PEOPLE_ACCESS_KEY)?.value;
  return v && typeof v === "object" && !Array.isArray(v) ? (v as PeopleList) : {};
}

export function grantFrom(list: PeopleList, personId: string, roles: string[]): PeopleGrant {
  if (roles.includes("Owner")) return { edit: true, delete: true };
  return { edit: list[personId]?.edit === true, delete: list[personId]?.delete === true };
}

/** Someone given access may change workers and people below them, never the Owner or someone at or above their own level. */
export function mayTouch(actorId: string, actorRoles: string[], targetId: string, targetRoles: string[]) {
  if (actorRoles.includes("Owner") || actorId === targetId) return true;
  return !targetRoles.includes("Owner") && !targetRoles.includes("Accountant") && (rank(targetRoles) === 0 || rank(actorRoles) > rank(targetRoles));
}
