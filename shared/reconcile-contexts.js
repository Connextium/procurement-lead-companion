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
export function reconcileContexts(base, local, remote, resolutions = {}) {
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
    if (resolutions[path || "/"] === "local") return l;
    if (resolutions[path || "/"] === "remote") return r;
    conflicts.push(path || "/");
    return missing;
  }
  const result = merge(base, local, remote, "");
  return {
    state: conflicts.length ? null : structuredClone(result),
    conflicts,
  };
}
