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

const missing = Symbol("missing");
const equal = (a, b) => {
  if (a === missing || b === missing) return a === b;
  if (a === b) return true;
  if (
    !a ||
    !b ||
    typeof a !== "object" ||
    typeof b !== "object" ||
    Array.isArray(a) !== Array.isArray(b)
  )
    return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && equal(a[key], b[key]))
  );
};
const object = (value) =>
  value !== missing &&
  value !== null &&
  typeof value === "object" &&
  !Array.isArray(value);

// Non-overlapping fields can merge. Competing edits/deletions and message arrays
// require an explicit choice; the caller retains both unsaved local and remote.
export function reconcileContexts(base, local, remote) {
  const conflicts = [];
  function merge(b, l, r, path) {
    if (equal(l, r)) return l;
    if (equal(l, b)) return r;
    if (equal(r, b)) return l;
    if (object(l) && object(r) && (object(b) || b === missing)) {
      const keys = new Set([
        ...Object.keys(b === missing ? {} : b),
        ...Object.keys(l),
        ...Object.keys(r),
      ]);
      return Object.fromEntries(
        [...keys].flatMap((key) => {
          const get = (value) =>
            value !== missing && Object.hasOwn(value, key)
              ? value[key]
              : missing;
          const value = merge(
            get(b),
            get(l),
            get(r),
            `${path}/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`,
          );
          return value === missing ? [] : [[key, value]];
        }),
      );
    }
    conflicts.push(path || "/");
    return missing;
  }
  const result = merge(base, local, remote, "");
  return {
    state: conflicts.length ? null : structuredClone(result),
    conflicts,
  };
}
