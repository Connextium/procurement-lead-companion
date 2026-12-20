// Browser-compatible adapter. No browser disk storage and no implicit conflict retry.
export function createContextClient({
  workspaceId,
  recordId,
  fetcher = fetch,
}) {
  let disposed = false;
  const requests = new Set();
  const url = `/api/prototype/persistence/private/${encodeURIComponent(recordId)}`;
  async function request(method, state, revision) {
    if (disposed) throw Error("Context session closed.");
    const controller = new AbortController();
    requests.add(controller);
    try {
      const response = await fetcher(url, {
        method,
        credentials: "same-origin",
        cache: "no-store",
        signal: controller.signal,
        headers: {
          "X-Workspace": workspaceId,
          ...(method !== "GET"
            ? {
                "If-Match": `"${revision}"`,
                "Content-Type": "application/json",
              }
            : {}),
        },
        ...(state !== undefined ? { body: JSON.stringify({ state }) } : {}),
      });
      const result = await response.json();
      if (disposed) throw Error("Context session closed.");
      if (!response.ok) {
        const error = new Error(
          result.message ?? "Private persistence is unavailable.",
        );
        error.status = response.status;
        error.code = result.error;
        throw error;
      }
      return result;
    } finally {
      requests.delete(controller);
    }
  }
  return {
    load: async () => (await request("GET")).record,
    save: (state, revision) => request("PUT", state, revision),
    remove: (revision) => request("DELETE", undefined, revision),
    dispose() {
      disposed = true;
      for (const pending of requests) pending.abort();
      requests.clear();
    },
  };
}

export { reconcileContexts } from "../../shared/reconcile-contexts.js";
