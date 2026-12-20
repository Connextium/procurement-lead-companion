import { z } from "zod";
import type { Member } from "./types";
import {
  emptyPrivateSpace,
  privateSpaceSchema,
  type PrivateSpaceState,
} from "./private-space.ts";
import { reconcileContexts } from "../shared/reconcile-contexts.js";

const currentSchema = z.object({
  record_id: z.uuid(),
  revision: z.number().int().nonnegative(),
  status: z.enum(["active", "expired", "deleted"]),
  expires_at: z.string().nullable(),
  record: z
    .object({
      state: privateSpaceSchema,
      revision: z.number().int().positive(),
      expires_at: z.string(),
    })
    .nullable(),
});
type CurrentContext = z.infer<typeof currentSchema>;
export type ContextPort = {
  load: () => Promise<CurrentContext>;
  save: (
    state: PrivateSpaceState,
    revision: number,
  ) => Promise<{ revision: number; expires_at: string }>;
  reset: (revision: number) => Promise<CurrentContext>;
  recordId: () => string | null;
  dispose: () => void;
};
export function createPrivateContextPort(
  member: Member,
  fetcher = fetch,
): ContextPort {
  let disposed = false,
    recordId: string | null = null,
    readSequence = 0;
  const pending = new Set<AbortController>();
  async function request(
    method: string,
    path: string,
    body?: unknown,
    revision?: number,
  ) {
    if (disposed) throw Error("Private context closed.");
    const abort = new AbortController();
    pending.add(abort);
    try {
      const response = await fetcher(
        `/api/private-persistence/current${path}`,
        {
          method,
          credentials: "same-origin",
          cache: "no-store",
          signal: AbortSignal.any([abort.signal, AbortSignal.timeout(30000)]),
          headers: {
            "X-Workspace": member.key,
            ...(revision !== undefined ? { "If-Match": `"${revision}"` } : {}),
            ...(body !== undefined
              ? { "Content-Type": "application/json" }
              : {}),
          },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        },
      );
      const result = await response.json().catch(() => null);
      if (disposed) throw Error("Private context closed.");
      if (!response.ok)
        throw Object.assign(
          new Error(result?.message ?? "Private saving is unavailable."),
          { status: response.status, code: result?.error },
        );
      return result;
    } finally {
      pending.delete(abort);
    }
  }
  const parse = (raw: unknown) => {
    const result = currentSchema.safeParse(raw);
    if (
      !result.success ||
      (result.data.status === "active" &&
        !result.data.record &&
        result.data.revision !== 0)
    )
      throw Object.assign(
        new Error("The saved private context could not be read."),
        { status: 503 },
      );
    recordId = result.data.record_id;
    return result.data;
  };
  return {
    load: async () => {
      const sequence = ++readSequence;
      const raw = await request("GET", "");
      if (sequence !== readSequence)
        throw Object.assign(Error("Private context read replaced."), {
          code: "context_session_stale",
        });
      return parse(raw);
    },
    save: async (state, revision) => {
      if (!recordId) throw Error("Load private work before saving.");
      const result = z
        .object({
          revision: z.number().int().positive(),
          expires_at: z.string(),
        })
        .parse(await request("PUT", `/${recordId}`, { state }, revision));
      if (result.revision !== revision + 1)
        throw Object.assign(
          new Error("Private save acknowledgement is invalid."),
          { status: 503 },
        );
      return result;
    },
    reset: async (revision) => {
      if (!recordId) throw Error("Load private work before clearing it.");
      const sequence = ++readSequence;
      const raw = await request(
        "POST",
        `/${recordId}/reset`,
        undefined,
        revision,
      );
      if (sequence !== readSequence)
        throw Object.assign(Error("Private context reset replaced."), {
          code: "context_session_stale",
        });
      return parse(raw);
    },
    recordId: () => recordId,
    dispose() {
      disposed = true;
      readSequence++;
      recordId = null;
      for (const abort of pending) abort.abort();
      pending.clear();
    },
  };
}

export type PersistenceView = {
  status:
    | "loading"
    | "saved"
    | "saving"
    | "unsaved"
    | "reconciling"
    | "conflict"
    | "expired"
    | "changed"
    | "revoked"
    | "unavailable";
  initial: PrivateSpaceState | null;
  restoreId: number;
  dirty: boolean;
  message: string;
  conflicts?: {
    paths: string[];
    base: PrivateSpaceState;
    local: PrivateSpaceState;
    remote: PrivateSpaceState;
  };
};
type Failure = Error & { status?: number; code?: string };
const equal = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

// One immutable user/workspace/organization/role lifecycle. No browser disk storage.
export function createPersistenceSession(
  port: ContextPort,
  { debounceMs = 900 } = {},
) {
  let view: PersistenceView = {
    status: "loading",
    initial: null,
    restoreId: 0,
    dirty: false,
    message: "Opening your private work…",
  };
  let base: PrivateSpaceState | null = null,
    local: PrivateSpaceState | null = null,
    revision = 0;
  let generation = 0,
    acknowledged = 0,
    loaded = false,
    disposed = false,
    paused = false,
    invalid = false,
    operationBusy = false;
  let timer: ReturnType<typeof setTimeout> | undefined,
    queue: Promise<void> | null = null,
    readEpoch = 0;
  const listeners = new Set<() => void>();
  const dirty = () => generation > acknowledged;
  function emit(next: Partial<PersistenceView>) {
    if (disposed) return;
    view = { ...view, ...next, dirty: dirty() };
    for (const listener of listeners) listener();
  }
  function cancelTimer() {
    clearTimeout(timer);
    timer = undefined;
  }
  function adopt(current: CurrentContext) {
    revision = current.record?.revision ?? current.revision;
    if (current.status !== "active") {
      paused = true;
      emit({
        status: "expired",
        initial: null,
        conflicts: undefined,
        message:
          "This private context was cleared or expired. Start a new context to continue.",
      });
      return;
    }
    base = structuredClone(current.record?.state ?? emptyPrivateSpace());
    local = structuredClone(base);
    loaded = true;
    paused = false;
    invalid = false;
    generation = 0;
    acknowledged = 0;
    emit({
      status: "saved",
      initial: structuredClone(base),
      restoreId: view.restoreId + 1,
      conflicts: undefined,
      message: "Private work is up to date.",
    });
  }
  function failed(error: unknown) {
    if ((error as Failure).code === "context_session_stale") return;
    cancelTimer();
    paused = true;
    const e = error as Failure;
    if ([401, 403, 404].includes(e.status ?? 0)) {
      base = null;
      local = null;
      generation = 0;
      acknowledged = 0;
      loaded = false;
      port.dispose();
      emit({
        status: "revoked",
        initial: null,
        conflicts: undefined,
        message:
          "Your private workspace access is no longer available. Return to your workspaces or sign in again.",
      });
    } else if (e.status === 410)
      emit({
        status: loaded ? "expired" : "unavailable",
        message:
          "This private context was cleared or expired. Reload its status before starting a new one.",
      });
    else
      emit({
        status: loaded ? "unsaved" : "unavailable",
        message:
          e.status === 413
            ? "A private storage limit was reached. Nothing was removed. Check draft size and storage quota before retrying."
            : "Private saving could not complete. Your changes have not been confirmed saved. Retry before leaving.",
      });
  }
  async function reconcile(resolutions?: Record<string, "local" | "remote">) {
    if (!base || !local) return;
    const epoch = ++readEpoch;
    paused = true;
    emit({ status: "reconciling", message: "Checking the saved version…" });
    const previousId = port.recordId(),
      shownRevision = revision;
    const remote = await port.load();
    if (disposed || epoch !== readEpoch) return;
    if (previousId !== remote.record_id) {
      paused = true;
      emit({
        status: "changed",
        message:
          "This private context was cleared in another session. Your unsaved version has not replaced it.",
      });
      return;
    }
    revision = remote.record?.revision ?? remote.revision;
    if (resolutions && revision !== shownRevision) resolutions = undefined;
    if (remote.status !== "active") {
      paused = true;
      emit({
        status: "expired",
        message:
          "This private context was cleared or expired. Start a new context to continue.",
      });
      return;
    }
    const remoteState = remote.record?.state ?? emptyPrivateSpace();
    const merged = reconcileContexts(base, local, remoteState, resolutions) as {
      state: PrivateSpaceState | null;
      conflicts: string[];
    };
    if (merged.conflicts.length) {
      paused = true;
      emit({
        status: "conflict",
        message:
          "Another session changed the same private fields. Choose which values to keep.",
        conflicts: {
          paths: merged.conflicts,
          base: structuredClone(base),
          local: structuredClone(local),
          remote: structuredClone(remoteState),
        },
      });
      return;
    }
    const restored = merged.state!;
    base = structuredClone(remoteState);
    local = structuredClone(restored);
    generation++;
    if (equal(local, base)) acknowledged = generation;
    paused = false;
    emit({
      status: dirty() ? "unsaved" : "saved",
      initial: structuredClone(restored),
      restoreId: view.restoreId + 1,
      conflicts: undefined,
      message: dirty()
        ? "Reconciled changes are waiting to save."
        : "Private work is up to date.",
    });
  }
  async function drain() {
    if (disposed || !loaded || !local || paused || operationBusy)
      throw Error("Private changes are not confirmed saved.");
    while (!disposed && dirty() && !paused) {
      const snapshot = structuredClone(local!),
        captured = generation;
      emit({ status: "saving", message: "Saving private work…" });
      try {
        const saved = await port.save(snapshot, revision);
        if (disposed) return;
        revision = saved.revision;
        base = snapshot;
        acknowledged = captured;
        emit({
          status: dirty() ? "unsaved" : "saved",
          message: dirty()
            ? "New edits are waiting to save."
            : "Private work saved.",
        });
      } catch (error) {
        if (disposed) return;
        if ((error as Failure).status === 409) {
          try {
            await reconcile();
          } catch (next) {
            if (!disposed) failed(next);
          }
          if (!paused) continue;
        } else failed(error);
        throw error;
      }
    }
  }
  function flush() {
    cancelTimer();
    if (queue) return queue;
    queue = drain().finally(() => {
      queue = null;
    });
    return queue;
  }
  function schedule() {
    cancelTimer();
    if (!paused && !queue && !operationBusy)
      timer = setTimeout(() => void flush().catch(() => {}), debounceMs);
  }
  async function hydrate() {
    const epoch = ++readEpoch;
    cancelTimer();
    paused = true;
    emit({
      status: "loading",
      initial: null,
      conflicts: undefined,
      message: "Opening your private work…",
    });
    try {
      const value = await port.load();
      if (!disposed && epoch === readEpoch) adopt(value);
    } catch (error) {
      if (!disposed && epoch === readEpoch) failed(error);
    }
  }
  return {
    getSnapshot: () => view,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setOperationBusy(value: boolean) {
      operationBusy = value;
      cancelTimer();
      if (!disposed && loaded && !value && dirty()) schedule();
    },
    load: hydrate,
    update(state: PrivateSpaceState) {
      if (
        disposed ||
        !loaded ||
        ["revoked", "expired", "changed", "conflict"].includes(view.status)
      )
        return;
      const parsed = privateSpaceSchema.safeParse(state);
      if (!parsed.success) {
        local = structuredClone(state);
        invalid = true;
        generation++;
        failed(
          Object.assign(Error("Private context exceeds its limits."), {
            status: 413,
          }),
        );
        return;
      }
      if (equal(local, parsed.data)) return;
      invalid = false;
      local = structuredClone(parsed.data);
      generation++;
      emit({
        status:
          view.status === "reconciling"
            ? "reconciling"
            : paused
              ? "unsaved"
              : queue
                ? "saving"
                : "unsaved",
        message:
          paused || view.status === "reconciling"
            ? view.message
            : "Private changes are waiting to save.",
      });
      schedule();
    },
    flush,
    async retry() {
      cancelTimer();
      if (queue) await queue.catch(() => {});
      if (disposed || invalid) return;
      try {
        if (!loaded) {
          await hydrate();
          return;
        }
        await reconcile();
        if (!paused) await flush();
      } catch (error) {
        if (!disposed) failed(error);
      }
    },
    async resolve(resolutions: Record<string, "local" | "remote">) {
      try {
        await reconcile(resolutions);
        if (!paused) await flush();
      } catch (error) {
        if (!disposed) failed(error);
      }
    },
    async openSaved() {
      base = null;
      local = null;
      loaded = false;
      generation = 0;
      acknowledged = 0;
      await hydrate();
    },
    async reset() {
      cancelTimer();
      paused = true;
      emit({
        status: "reconciling",
        message: "Clearing this private context…",
      });
      if (queue) await queue.catch(() => {});
      const epoch = ++readEpoch;
      try {
        const value = await port.reset(revision);
        if (!disposed && epoch === readEpoch) adopt(value);
      } catch (error) {
        if (!disposed && epoch === readEpoch) failed(error);
      }
    },
    dispose() {
      disposed = true;
      cancelTimer();
      port.dispose();
      base = null;
      local = null;
      view = { ...view, initial: null, conflicts: undefined, dirty: false };
      listeners.clear();
    },
  };
}
