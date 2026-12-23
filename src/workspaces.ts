import type { Member, Scope } from "./types";

export type Workspace = {
  id: string;
  name: string;
  orgId: string | null;
  spaces: Member[];
};
export const workspaceId = (member: Member) =>
  member.workspace_id ?? member.org_id ?? member.key;
export function ownedWorkspaces(members: Member[]): Workspace[] {
  const workspaces = new Map<string, Workspace>();
  for (const member of members) {
    const id = workspaceId(member);
    const existing = workspaces.get(id);
    if (existing && existing.orgId !== member.org_id)
      throw Error("A workspace must belong to one organization.");
    if (!existing)
      workspaces.set(id, {
        id,
        name: member.name,
        orgId: member.org_id,
        spaces: [],
      });
    const workspace = workspaces.get(id)!;
    if (workspace.spaces.some((m) => m.scope === member.scope))
      throw Error(
        "A workspace must have one authorized context per market role.",
      );
    workspace.spaces.push(member);
  }
  return [...workspaces.values()];
}
export function selectSpace(
  members: Member[],
  id: string,
  role: Scope,
): Member {
  const space = members.find((m) => workspaceId(m) === id && m.scope === role);
  if (!space) throw Error("You do not have access to that private space.");
  return space;
}
export function privateSpaceKey(userId: string, member: Member): string {
  return JSON.stringify([
    userId,
    workspaceId(member),
    member.org_id,
    member.scope,
  ]);
}
export const appPages = [
  "home",
  "chat",
  "requisitions",
  "sourcing",
  "orders",
  "products",
  "relationships",
  "documents",
  "agents",
  "credits",
  "settings",
] as const;
export type AppPage = (typeof appPages)[number];
export type EntryRoute =
  | { kind: "landing" | "login" | "workspaces" | "how" | "plans" }
  | { kind: "settings"; organizationId?: string }
  | { kind: "workplace"; page: AppPage };
export function readRoute(hash: string): EntryRoute {
  const path = hash.replace(/^#/, "");
  if (path === "/login") return { kind: "login" };
  if (path === "/settings" || path.startsWith("/settings?"))
    return {
      kind: "settings",
      organizationId:
        new URLSearchParams(path.split("?")[1] ?? "").get("organization") ??
        undefined,
    };
  if (path === "/workspaces") return { kind: "workspaces" };
  if (path === "/how-it-works") return { kind: "how" };
  if (path === "/plans") return { kind: "plans" };
  if (path === "/app/requisitions")
    return { kind: "workplace", page: "sourcing" };
  if (path.startsWith("/app/"))
    return {
      kind: "workplace",
      page: appPages.includes(path.slice(5) as AppPage)
        ? (path.slice(5) as AppPage)
        : "home",
    };
  return { kind: "landing" };
}
export function entryStage(
  route: EntryRoute,
  signedIn: boolean,
  hasSpace: boolean,
): EntryRoute["kind"] {
  if (["workplace", "workspaces", "settings"].includes(route.kind) && !signedIn)
    return "login";
  if (route.kind === "workplace" && !hasSpace) return "workspaces";
  return route.kind;
}
