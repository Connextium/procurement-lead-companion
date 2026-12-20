import { useCallback, useEffect, useRef, useState } from "react";
import { LoaderCircle, ShieldCheck } from "lucide-react";
import Workplace, { Modal, type WorkplaceProps } from "./App";
import {
  createPersistenceSession,
  createPrivateContextPort,
  type PersistenceView,
} from "./private-persistence";
import type { PrivateSpaceState } from "./private-space";
import "./private-persistence.css";

export type LeaveAction = () => void | Promise<void>;
export type NavigationGuard = ((action: LeaveAction) => void) | null;
type Props = WorkplaceProps & {
  onNavigationGuard: (guard: NavigationGuard) => void;
};
const initialView: PersistenceView = {
  status: "loading",
  initial: null,
  restoreId: 0,
  dirty: false,
  message: "Opening your private work…",
};
const pathValue = (state: PrivateSpaceState, path: string) => {
  let value: unknown = state;
  for (const part of path.split("/").slice(1)) {
    if (!value || typeof value !== "object") return "(removed)";
    value = (value as Record<string, unknown>)[
      part.replaceAll("~1", "/").replaceAll("~0", "~")
    ];
  }
  return value === undefined
    ? "(removed)"
    : typeof value === "string"
      ? value
      : JSON.stringify(value, null, 2);
};

export function PrivatePersistenceUnavailable({
  onRetry,
  onBack,
  onSignOut,
}: {
  onRetry: () => Promise<void>;
  onBack: () => void;
  onSignOut: () => Promise<void>;
}) {
  return (
    <section className="private-context-gate surface">
      <ShieldCheck size={24} />
      <h1>Your private work could not open.</h1>
      <p>
        Private saving is configured but storage is unavailable. Saved work has
        not been replaced. Retry after storage setup is complete.
      </p>
      <div className="modal-actions">
        <button className="primary-button" onClick={() => void onRetry()}>
          Retry private storage
        </button>
        <button className="soft-button" onClick={onBack}>
          Your workspaces
        </button>
        <button className="text-button" onClick={() => void onSignOut()}>
          Sign out
        </button>
      </div>
    </section>
  );
}

export default function PrivateWorkplace(props: Props) {
  const current = useRef<ReturnType<typeof createPersistenceSession> | null>(
    null,
  );
  const [view, setView] = useState(initialView);
  const [leaving, setLeaving] = useState(false);
  const [operationBusy, setOperationBusy] = useState(false);
  const [pendingLeave, setPendingLeave] = useState<LeaveAction | null>(null);
  const [clear, setClear] = useState(false);
  const [openSaved, setOpenSaved] = useState(false);
  const [resolutions, setResolutions] = useState<
    Record<string, "local" | "remote">
  >({});
  const identity = JSON.stringify([
    props.session.user!.id,
    props.member.key,
    props.member.org_id,
    props.member.scope,
  ]);
  useEffect(() => {
    const session = createPersistenceSession(
      createPrivateContextPort(props.member),
    );
    current.current = session;
    let restore = 0;
    const unsubscribe = session.subscribe(() => {
      const next = session.getSnapshot();
      if (next.initial && next.restoreId !== restore) {
        restore = next.restoreId;
        window.history.replaceState(
          window.history.state,
          "",
          `#/app/${next.initial.page}`,
        );
        window.dispatchEvent(new window.HashChangeEvent("hashchange"));
      }
      setView(next);
    });
    setView(session.getSnapshot());
    void session.load();
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (session.getSnapshot().dirty) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    const online = () => {
      if (session.getSnapshot().status === "unsaved") void session.retry();
    };
    const hidden = () => {
      if (document.hidden && session.getSnapshot().dirty)
        void session.flush().catch(() => {});
    };
    window.addEventListener("beforeunload", beforeUnload);
    window.addEventListener("online", online);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      unsubscribe();
      session.dispose();
      if (current.current === session) current.current = null;
      window.removeEventListener("beforeunload", beforeUnload);
      window.removeEventListener("online", online);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [identity]);
  useEffect(() => setResolutions({}), [view.conflicts]);
  const leave = useCallback(async (action: LeaveAction) => {
    const session = current.current;
    if (!session || !session.getSnapshot().dirty) {
      await action();
      return;
    }
    setLeaving(true);
    try {
      await session.flush();
      if (current.current === session) {
        session.dispose();
        await action();
      }
    } catch {
      if (current.current === session) setPendingLeave(() => action);
    } finally {
      if (current.current === session) setLeaving(false);
    }
  }, []);
  useEffect(() => {
    props.onNavigationGuard((action) => void leave(action));
    return () => props.onNavigationGuard(null);
  }, [leave, props.onNavigationGuard]);
  const save = useCallback(
    (state: PrivateSpaceState) => current.current?.update(state),
    [],
  );
  const busyChanged = useCallback((busy: boolean) => {
    setOperationBusy(busy);
    current.current?.setOperationBusy(busy);
  }, []);
  const discardAndLeave = async () => {
    const action = pendingLeave;
    setPendingLeave(null);
    current.current?.dispose();
    if (action) await action();
  };
  const actions = (
    <div className="modal-actions">
      <button
        className="soft-button"
        onClick={() => void leave(props.onChooseWorkspace)}
      >
        Your workspaces
      </button>
      <button
        className="text-button"
        onClick={() => void leave(props.onSignOut)}
      >
        Sign out
      </button>
    </div>
  );
  const status = (
    <div className={`private-save-status private-save-${view.status}`}>
      <span role="status" aria-live="polite">
        {view.status === "saving" || view.status === "reconciling" ? (
          <LoaderCircle className="spin" size={14} />
        ) : (
          <ShieldCheck size={14} />
        )}
        <strong>
          {view.status === "saved"
            ? "Saved privately"
            : view.status === "saving"
              ? "Saving privately…"
              : view.status === "conflict"
                ? "Conflicting changes"
                : view.status === "reconciling"
                  ? "Checking saved work…"
                  : "Unsaved private changes"}
        </strong>
        <span>{view.message}</span>
      </span>
      <div>
        {view.status === "unsaved" && (
          <button
            className="text-button"
            onClick={() => void current.current?.retry()}
          >
            Retry save
          </button>
        )}
        <button
          className="text-button"
          disabled={
            operationBusy ||
            ["saving", "reconciling", "conflict"].includes(view.status)
          }
          onClick={() => setClear(true)}
        >
          Clear private work
        </button>
      </div>
    </div>
  );
  const blocked = [
    "conflict",
    "reconciling",
    "changed",
    "expired",
    "revoked",
  ].includes(view.status);
  return (
    <>
      {view.initial &&
      !["expired", "changed", "revoked"].includes(view.status) ? (
        <div inert={blocked || leaving || !!pendingLeave}>
          <Workplace
            {...props}
            key={`${identity}:${view.restoreId}`}
            initialState={view.initial}
            onSaveState={save}
            privateStatus={status}
            privateSaving={["saving", "reconciling", "conflict"].includes(
              view.status,
            )}
            onBusyChange={busyChanged}
            onChangeSpace={(key) => void leave(() => props.onChangeSpace(key))}
            onChooseWorkspace={() => void leave(props.onChooseWorkspace)}
            onSignOut={() => leave(props.onSignOut)}
          />
        </div>
      ) : (
        <section className="private-context-gate surface">
          <ShieldCheck size={24} />
          <h1>
            {view.status === "loading"
              ? "Opening your private work…"
              : view.status === "expired"
                ? "Start a new private context."
                : view.status === "revoked"
                  ? "Workspace access changed."
                  : view.status === "changed"
                    ? "Private work changed in another session."
                    : "Your saved private work could not open."}
          </h1>
          <p role="status">{view.message}</p>
          {view.status === "loading" ? (
            <LoaderCircle size={22} className="spin" />
          ) : view.status === "expired" ? (
            <>
              <button className="primary-button" onClick={() => setClear(true)}>
                Start a new private context
              </button>
              <button
                className="text-button"
                onClick={() => void current.current?.retry()}
              >
                Reload context status
              </button>
            </>
          ) : view.status === "changed" ? (
            <button
              className="primary-button"
              onClick={() => setOpenSaved(true)}
            >
              Discard unsaved work and open saved version
            </button>
          ) : (
            view.status !== "revoked" && (
              <button
                className="primary-button"
                onClick={() => void current.current?.retry()}
              >
                Retry private storage
              </button>
            )
          )}
          {actions}
        </section>
      )}
      {view.conflicts && (
        <Modal
          title="Choose your private changes."
          subtitle="Both versions remain private to this account and workspace. Select a value for every conflicting field."
          dismissible={false}
          onClose={() => {}}
        >
          <div className="private-conflicts">
            {view.conflicts.paths.map((path) => (
              <fieldset key={path}>
                <legend>
                  {path.split("/").slice(1).join(" › ") || "Private work"}
                </legend>
                {(["local", "remote"] as const).map((choice) => (
                  <label key={choice}>
                    <input
                      type="radio"
                      name={`conflict-${path}`}
                      checked={resolutions[path] === choice}
                      onChange={() =>
                        setResolutions((old) => ({ ...old, [path]: choice }))
                      }
                    />
                    {choice === "local"
                      ? "Keep my version"
                      : "Use saved version"}
                    <pre>
                      {String(pathValue(view.conflicts![choice], path)).slice(
                        0,
                        2000,
                      )}
                    </pre>
                  </label>
                ))}
              </fieldset>
            ))}
          </div>
          <div className="modal-actions">
            <button
              className="soft-button"
              onClick={() => void leave(props.onChooseWorkspace)}
            >
              Your workspaces
            </button>
            <button
              className="primary-button"
              disabled={
                !view.conflicts.paths.every((path) => resolutions[path])
              }
              onClick={() => void current.current?.resolve(resolutions)}
            >
              Save chosen values
            </button>
          </div>
        </Modal>
      )}
      {leaving && (
        <Modal
          title="Saving before leaving…"
          dismissible={false}
          onClose={() => {}}
        >
          <p>Waiting for confirmation from private storage.</p>
        </Modal>
      )}
      {pendingLeave && (
        <Modal
          title="Private changes are not confirmed saved."
          subtitle="Leaving discards the unsaved version from this browser. A request that already reached the server may have completed."
          onClose={() => setPendingLeave(null)}
        >
          <div className="modal-actions">
            <button
              className="soft-button"
              onClick={() => setPendingLeave(null)}
            >
              Stay with my private work
            </button>
            <button
              className="primary-button"
              onClick={() => void discardAndLeave()}
            >
              Discard unsaved changes and continue
            </button>
          </div>
        </Modal>
      )}
      {openSaved && (
        <Modal
          title="Discard this unsaved private version?"
          subtitle="The current saved version will open. Your unsaved version will be removed from this browser."
          onClose={() => setOpenSaved(false)}
        >
          <div className="modal-actions">
            <button className="soft-button" onClick={() => setOpenSaved(false)}>
              Keep unsaved version
            </button>
            <button
              className="primary-button"
              onClick={() => {
                setOpenSaved(false);
                void current.current?.openSaved();
              }}
            >
              Open saved version
            </button>
          </div>
        </Modal>
      )}
      {clear && (
        <Modal
          title="Clear this private context?"
          subtitle="This clears your saved conversations, unsent drafts and review notes in this workspace and role. Submitted sourcing records and generated documents remain available."
          onClose={() => setClear(false)}
        >
          <div className="modal-actions">
            <button className="soft-button" onClick={() => setClear(false)}>
              Keep private work
            </button>
            <button
              className="primary-button"
              onClick={() => {
                setClear(false);
                void current.current?.reset();
              }}
            >
              Clear and start new
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
