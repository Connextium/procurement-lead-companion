export const DEMO_SESSION_KEY = "work-companion.demo-session.v1";
const lifetime = 8 * 60 * 60 * 1000;
export type StoragePort = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export type DemoSession = { version: 1; startedAt: number; memberKey?: string };
export function readDemoSession(
  storage: StoragePort | null,
  now = Date.now(),
): DemoSession | null {
  try {
    const data = JSON.parse(storage?.getItem(DEMO_SESSION_KEY) ?? "null");
    if (
      data?.version !== 1 ||
      !Number.isFinite(data.startedAt) ||
      data.startedAt > now ||
      now - data.startedAt >= lifetime ||
      (data.memberKey !== undefined && typeof data.memberKey !== "string")
    )
      return null;
    return {
      version: 1,
      startedAt: data.startedAt,
      ...(data.memberKey ? { memberKey: data.memberKey } : {}),
    };
  } catch {
    return null;
  }
}
export function saveDemoSession(
  storage: StoragePort | null,
  session: DemoSession,
) {
  try {
    storage?.setItem(DEMO_SESSION_KEY, JSON.stringify(session));
  } catch {}
}
export function clearDemoSession(storage: StoragePort | null) {
  try {
    storage?.removeItem(DEMO_SESSION_KEY);
  } catch {}
}
