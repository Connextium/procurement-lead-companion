import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  ArrowUp,
  Plus,
  MessageSquare,
  FileText,
  Users,
  Wallet,
  PanelRight,
  PictureInPicture2,
  Menu,
  X,
  ChevronDown,
  Check,
  Search,
  SlidersHorizontal,
  Download,
  RefreshCw,
  LogOut,
  Sparkles,
  Layers,
  ShieldCheck,
  ArrowUpRight,
  CheckCircle2,
  MoreHorizontal,
  Send,
  Paperclip,
  LoaderCircle,
  Command,
  ExternalLink,
  ShoppingBag,
  type LucideIcon,
} from "lucide-react";
import type {
  Agent,
  Adapter,
  CreateInput,
  DecisionInput,
  DocumentKind,
  Member,
  IntegrationActions,
  QuoteInput,
  Requisition,
  Scope,
  Session,
} from "./types";
import { canCloseNegotiation } from "./types";

import ProcurementModules from "./modules/ProcurementModules";
import OrdersProof from "./edi/OrdersProof";
import Brand from "./Brand";
import NegotiationProgress from "./NegotiationProgress";
import NegotiationStatus, { statusNames } from "./NegotiationStatus";
import { SettingsPage } from "./OrganizationIntegrations";
import {
  ownedWorkspaces,
  workspaceId,
  readRoute,
  type AppPage,
  type Workspace,
} from "./workspaces";
import type { ChatMessage, PrivateSpaceState } from "./private-space";

const navItems: { id: AppPage; label: string; icon: LucideIcon }[] = [
  { id: "home", label: "Home", icon: Command },
  { id: "chat", label: "Conversations", icon: MessageSquare },
  { id: "sourcing", label: "Sourcing", icon: Layers },
  { id: "orders", label: "Orders · EDI proof", icon: ShoppingBag },
  { id: "products", label: "Products & specifications", icon: Layers },
  { id: "relationships", label: "Relationships", icon: Users },
  { id: "documents", label: "Documents", icon: FileText },
  { id: "agents", label: "Agents", icon: Sparkles },
  { id: "settings", label: "Settings", icon: SlidersHorizontal },
];
const amount = (n: number) => new Intl.NumberFormat("en-CA").format(n);
const date = (s: string) =>
  new Intl.DateTimeFormat("en-CA", { month: "short", day: "numeric" }).format(
    new Date(s),
  );
const title = (r: Requisition) => r.title ?? `Requisition ${r.requisition_id}`;
function WorkspaceSwitcher({
  workspace,
  workspaces,
  scope,
  disabled,
  onChangeSpace,
}: {
  workspace: Workspace;
  workspaces: Workspace[];
  scope: Scope;
  disabled: boolean;
  onChangeSpace: (key: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const optionsId = useId();

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }

  return (
    <div
      className="workspace-switch"
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.stopPropagation();
          close();
        }
      }}
    >
      <button
        className="workspace-switch-trigger"
        type="button"
        aria-label={`Choose your workspace, ${workspace.name}`}
        aria-expanded={open}
        aria-controls={open ? optionsId : undefined}
        disabled={disabled}
        onClick={() => setOpen(!open)}
        ref={trigger}
      >
        <span className="workspace-initial" aria-hidden="true">
          {workspace.name.slice(0, 1)}
        </span>
        <span className="workspace-switch-label">
          <strong>{workspace.name}</strong>
          <small>Your workspace</small>
        </span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open && (
        <div
          className="workspace-options"
          id={optionsId}
          role="group"
          aria-label="Workspaces"
        >
          {workspaces.map((option) => {
            const current = option.id === workspace.id;
            return (
              <button
                key={option.id}
                type="button"
                aria-current={current ? "true" : undefined}
                disabled={disabled}
                onClick={() => {
                  close();
                  if (current) return;
                  const space =
                    option.spaces.find((item) => item.scope === scope) ??
                    option.spaces[0];
                  if (space) onChangeSpace(space.key);
                }}
              >
                <span>{option.name}</span>
                {current && <Check size={14} aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
function Empty({
  icon: Icon = Layers,
  title: heading,
  children,
}: {
  icon?: LucideIcon;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty">
      <div className="empty-icon">
        <Icon size={24} />
      </div>
      <h3>{heading}</h3>
      <div>{children}</div>
    </div>
  );
}
export function Modal({
  title: heading,
  subtitle,
  children,
  onClose,
  dismissible = true,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  onClose: () => void;
  dismissible?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    ref.current?.showModal();
    return () => ref.current?.close();
  }, []);
  return (
    <dialog
      className="modal"
      ref={ref}
      onCancel={(event) => {
        if (!dismissible) event.preventDefault();
        else onClose();
      }}
      aria-labelledby={titleId}
    >
      <div className="modal-head">
        <div>
          <h2 id={titleId}>{heading}</h2>
          {subtitle && <p>{subtitle}</p>}
        </div>
        {dismissible && (
          <button
            className="icon-button"
            onClick={onClose}
            aria-label="Close dialog"
          >
            <X size={19} />
          </button>
        )}
      </div>
      {children}
    </dialog>
  );
}

export type AdvisorLayout = "docked" | "floating";

const advisorDockQuery = "(min-width: 1120px)";

export type WorkplaceProps = {
  adapter: Adapter;
  session: Session;
  member: Member;
  advisorLayout: AdvisorLayout;
  onAdvisorLayoutChange: (layout: AdvisorLayout) => void;
  onChangeSpace: (key: string) => void;
  onChooseWorkspace: () => void;
  settingsActions?: IntegrationActions;
  onSettingsRefresh: () => Promise<void>;
  onSignOut: () => Promise<void>;
  initialState: PrivateSpaceState;
  onSaveState: (state: PrivateSpaceState) => void;
  privateStatus?: ReactNode;
  privateSaving?: boolean;
  onBusyChange?: (busy: boolean) => void;
};
export default function Workplace({
  adapter,
  session,
  member,
  advisorLayout,
  onAdvisorLayoutChange,
  onChangeSpace,
  onChooseWorkspace,
  settingsActions,
  onSettingsRefresh,
  onSignOut,
  initialState,
  onSaveState,
  privateStatus,
  privateSaving = false,
  onBusyChange,
}: WorkplaceProps) {
  const sample = adapter.sample;
  const connected = member.negotiation_connected !== false;
  const workspaces = ownedWorkspaces(session.memberships);
  const workspace = workspaces.find((w) => w.id === workspaceId(member))!;
  const [cases, setCases] = useState<Requisition[]>([]),
    [selected, setSelected] = useState<Requisition | null>(null),
    [agents, setAgents] = useState<Agent[]>([]),
    [agentId, setAgentId] = useState(initialState.agentId);
  const [moduleCreate, setModuleCreate] = useState(0);
  const [procurementDraft, setProcurementDraft] = useState(
    initialState.procurement,
  );
  const [page, setPage] = useState<AppPage>(() => {
    const route = readRoute(location.hash);
    return route.kind === "workplace" ? route.page : initialState.page;
  });
  const [canDockAdvisor, setCanDockAdvisor] = useState(
    () => window.matchMedia(advisorDockQuery).matches,
  );
  const [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [operationBusy, setBusy] = useState(false),
    [advisorOpen, setAdvisorOpen] = useState(canDockAdvisor),
    [mobileNav, setMobileNav] = useState(false),
    [modal, setModal] = useState<
      | "create"
      | "quote"
      | "close"
      | "restart"
      | "approve"
      | "renegotiate"
      | "account"
      | "billing"
      | null
    >(null);
  const advisorAvailable =
    connected && page !== "settings" && page !== "orders";
  const advisorVisible = advisorAvailable && advisorOpen;
  const advisorDocked = canDockAdvisor && advisorLayout === "docked";
  const advisorLayoutAction = advisorDocked ? "Float Advisor" : "Dock Advisor";
  const [chatInput, setChatInput] = useState(initialState.chatInput),
    [chat, setChat] = useState<ChatMessage[]>(initialState.chat),
    [advisorThreads, setAdvisorThreads] = useState(initialState.advisorThreads),
    [advisorInput, setAdvisorInput] = useState(initialState.advisorInput),
    [search, setSearch] = useState(initialState.search),
    [statusFilter, setStatusFilter] = useState(initialState.statusFilter),
    [toast, setToast] = useState(""),
    [cycle, setCycle] = useState<"monthly" | "annual">("monthly");
  const [create, setCreate] = useState<CreateInput>(initialState.create),
    [quoteDrafts, setQuoteDrafts] = useState(initialState.quoteDrafts),
    [reviewNote, setReviewNote] = useState(initialState.reviewNote),
    [mandate, setMandate] = useState(initialState.mandate),
    [reviewCaseId, setReviewCaseId] = useState(initialState.reviewCaseId),
    [reviewMode, setReviewMode] = useState(initialState.reviewMode);
  const busy = operationBusy || privateSaving;
  useEffect(() => {
    onBusyChange?.(operationBusy);
  }, [operationBusy, onBusyChange]);
  const quoteKey = selected?.requisition_id ?? "workspace";
  const quote = quoteDrafts[quoteKey] ??
    quoteDrafts.workspace ?? {
      supplier_mandate: "",
      supplier_opening_quote: "",
    };
  const setQuote = (value: QuoteInput) => {
    setQuoteDrafts((old) => ({ ...old, [quoteKey]: value }));
  };
  const adviceKey = selected?.requisition_id ?? "workspace";
  const advice = advisorThreads[adviceKey] ?? [];
  const setAdvice = (
    change: ChatMessage[] | ((previous: ChatMessage[]) => ChatMessage[]),
  ) =>
    setAdvisorThreads((previous) => ({
      ...previous,
      [adviceKey]:
        typeof change === "function"
          ? change(previous[adviceKey] ?? [])
          : change,
    }));
  const epoch = useRef(0),
    decisionKey = useRef(initialState.decisionKey ?? crypto.randomUUID()),
    chatEnd = useRef<HTMLDivElement>(null),
    mobileNavButton = useRef<HTMLButtonElement>(null),
    advisorToggleButton = useRef<HTMLButtonElement>(null),
    toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const casesRequest = useRef<{
    epoch: number;
    promise: Promise<Requisition[]>;
  } | null>(null);
  const showingSourcingList = page === "sourcing" && !selected;
  useEffect(() => {
    const viewport = window.matchMedia(advisorDockQuery);
    const syncDocking = () => setCanDockAdvisor(viewport.matches);
    viewport.addEventListener("change", syncDocking);
    syncDocking();
    return () => viewport.removeEventListener("change", syncDocking);
  }, []);
  const loadCases = useCallback(
    (force = false) => {
      const current = epoch.current;
      const pending = casesRequest.current;
      if (!force && pending?.epoch === current) return pending.promise;

      const promise = adapter
        .list(member)
        .then((rows) => {
          if (
            current === epoch.current &&
            casesRequest.current?.promise === promise
          ) {
            setCases((old) => {
              const previous = new Map(old.map((r) => [r.requisition_id, r]));
              return rows.map((row) => {
                const detail = previous.get(row.requisition_id);
                return detail?.updated_at === row.updated_at
                  ? { ...detail, ...row }
                  : row;
              });
            });
          }
          return rows;
        })
        .finally(() => {
          if (casesRequest.current?.promise === promise)
            casesRequest.current = null;
        });
      casesRequest.current = { epoch: current, promise };
      return promise;
    },
    [adapter, member],
  );
  const agent = agents.find((a) => a.id === agentId) ?? agents[0];
  const notify = (text: string) => {
    setToast(text);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 5500);
  };
  function go(next: AppPage) {
    setPage(next);
    location.hash = `/app/${next}`;
    setMobileNav(false);
    setError("");
  }
  function openSourcing() {
    setSelected(null);
    setProcurementDraft((draft) =>
      draft && !draft.form ? { ...draft, eventId: null } : draft,
    );
    go("sourcing");
  }
  useEffect(() => {
    if (!connected) {
      setLoading(false);
      return;
    }
    const current = ++epoch.current;
    setLoading(true);
    setError("");
    Promise.all([loadCases(), adapter.agents(member)])
      .then(async ([rows, catalog]) => {
        if (epoch.current !== current) return;
        setAgents(catalog);
        setAgentId(
          catalog.some((a) => a.id === initialState.agentId)
            ? initialState.agentId
            : (catalog[0]?.id ?? "negotiation-advisor"),
        );
        if (
          initialState.selectedId &&
          rows.some((r) => r.requisition_id === initialState.selectedId)
        ) {
          const detail = await adapter.get(member, initialState.selectedId);
          if (epoch.current === current) {
            setSelected(detail);
            setCases((old) =>
              old.map((item) =>
                item.requisition_id === detail.requisition_id
                  ? { ...item, ...detail }
                  : item,
              ),
            );
          }
        }
      })
      .catch((error) => epoch.current === current && setError(error.message))
      .finally(() => epoch.current === current && setLoading(false));
    return () => {
      if (epoch.current === current) epoch.current++;
    };
  }, [adapter, member, connected, loadCases]);
  useEffect(() => {
    if (!connected || !showingSourcingList) return;
    const reload = () => {
      if (!document.hidden) void loadCases().catch(() => {});
    };
    reload();
    window.addEventListener("focus", reload);
    const timer = window.setInterval(reload, 30_000);
    return () => {
      window.removeEventListener("focus", reload);
      window.clearInterval(timer);
    };
  }, [connected, showingSourcingList, loadCases]);
  useEffect(() => {
    if (loading) return;
    onSaveState({
      version: 1,
      page,
      selectedId: selected?.requisition_id,
      chat,
      advisorThreads,
      chatInput,
      advisorInput,
      create,
      quoteDrafts,
      procurement: procurementDraft,
      reviewNote,
      mandate,
      reviewCaseId,
      reviewMode,
      decisionKey: decisionKey.current,
      agentId,
      search,
      statusFilter,
    });
  }, [
    loading,
    page,
    selected?.requisition_id,
    chat,
    advisorThreads,
    chatInput,
    advisorInput,
    create,
    quoteDrafts,
    procurementDraft,
    reviewNote,
    mandate,
    reviewCaseId,
    reviewMode,
    agentId,
    search,
    statusFilter,
    onSaveState,
  ]);
  useEffect(() => {
    chatEnd.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [chat, busy]);
  useEffect(() => {
    const awaitingQuote =
      selected?.status === "SUBMITTED" ||
      selected?.status === "AWAITING_SUPPLIER_QUOTE";
    const closedWithActiveRun =
      selected?.status === "CLOSED" &&
      (selected.run_state === "CLAIMED" || selected.run_state === "RUNNING");
    const queuedOrRunning =
      selected?.status === "QUEUED_FOR_NEGOTIATION" ||
      selected?.status === "NEGOTIATING" ||
      closedWithActiveRun;
    const awaitingReconciliation =
      selected?.status === "CLOSED" && selected.run_state === "FAILED";
    if (
      !connected ||
      !selected ||
      busy ||
      loading ||
      (!awaitingQuote &&
        !queuedOrRunning &&
        !awaitingReconciliation &&
        selected.status !== "AWAITING_HUMAN_REVIEW")
    )
      return;
    let active = true;
    let checking = false;
    const key = epoch.current;
    const checkStatus = () => {
      if (checking || document.hidden) return;
      checking = true;
      adapter
        .get(member, selected.requisition_id)
        .then((r) => {
          if (active && key === epoch.current) {
            setSelected(r);
            setCases((old) =>
              old.map((x) =>
                x.requisition_id === r.requisition_id ? { ...x, ...r } : x,
              ),
            );
          }
        })
        .catch(() => {})
        .finally(() => {
          checking = false;
        });
    };
    const timer = setInterval(checkStatus, queuedOrRunning ? 5_000 : 15_000);
    window.addEventListener("focus", checkStatus);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("focus", checkStatus);
    };
  }, [
    adapter,
    member,
    connected,
    selected?.requisition_id,
    selected?.status,
    selected?.run_state,
    busy,
    loading,
  ]);
  useEffect(() => {
    const update = () => {
      const route = readRoute(location.hash);
      if (route.kind === "workplace") setPage(route.page);
    };
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  async function refresh() {
    if (!connected) return;
    const e = epoch.current;
    setLoading(true);
    setError("");
    try {
      await loadCases(true);
      if (selected) {
        const r = await adapter.get(member, selected.requisition_id);
        if (e === epoch.current) setSelected(r);
      }
    } catch (err) {
      if (e === epoch.current) setError((err as Error).message);
    } finally {
      if (e === epoch.current) setLoading(false);
    }
  }
  async function openCase(requisitionId: string) {
    if (!member) return;
    const e = epoch.current;
    setBusy(true);
    try {
      const value = await adapter.get(member, requisitionId);
      if (e !== epoch.current) return;
      setSelected(value);
      setCases((old) =>
        old.some((item) => item.requisition_id === value.requisition_id)
          ? old.map((item) =>
              item.requisition_id === value.requisition_id
                ? { ...item, ...value }
                : item,
            )
          : [value, ...old],
      );
      go("sourcing");
    } catch (err) {
      if (e === epoch.current) notify((err as Error).message);
    } finally {
      if (e === epoch.current) setBusy(false);
    }
  }
  async function loadDocuments(record: Requisition) {
    if (!member || busy) return;
    const current = epoch.current;
    setBusy(true);
    try {
      const detail = await adapter.get(member, record.requisition_id);
      if (current !== epoch.current) return;
      setCases((old) =>
        old.map((item) =>
          item.requisition_id === detail.requisition_id
            ? { ...item, ...detail }
            : item,
        ),
      );
      if (
        !detail.buyer_brief_url &&
        !detail.supplier_brief_url &&
        !detail.draft_agreement_url
      )
        notify("No generated documents have been published for this case.");
    } catch (err) {
      if (current === epoch.current) notify((err as Error).message);
    } finally {
      if (current === epoch.current) setBusy(false);
    }
  }
  async function ask(text: string, side = false, selectedAgentId?: string) {
    if (!text.trim() || busy || !member) return;
    const e = epoch.current;
    const name =
      agents.find((a) => a.id === (selectedAgentId ?? agent?.id))?.name ??
      "Advisor";
    const agentName = sample ? `Sample ${name}` : name;
    const inContext = () => e === epoch.current;
    const add = side ? setAdvice : setChat;
    add((old) => [
      ...old,
      { id: crypto.randomUUID(), role: "user", text: text.trim() },
    ]);
    if (side) setAdvisorInput("");
    else {
      setChatInput("");
      go("chat");
    }
    setBusy(true);
    try {
      const answer = await adapter.chat(
        member,
        text,
        selected?.requisition_id,
        selectedAgentId ?? agent?.id,
      );
      if (inContext())
        add((old) => [
          ...old,
          {
            id: crypto.randomUUID(),
            role: "assistant",
            text: answer.text,
            tools: answer.tools_used,
            agentName,
          },
        ]);
    } catch (err) {
      if (inContext())
        add((old) => [
          ...old,
          {
            id: crypto.randomUUID(),
            role: "assistant",
            text: (err as Error).message,
            agentName,
          },
        ]);
    } finally {
      if (e === epoch.current) setBusy(false);
    }
  }
  async function download(r: Requisition, kind: DocumentKind) {
    if (!member) return;
    setBusy(true);
    try {
      const file = await adapter.document(member, r.requisition_id, kind);
      const url = URL.createObjectURL(file.blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = file.filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (err) {
      notify((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function startReview(kind: "approve" | "renegotiate") {
    if (reviewCaseId !== selected?.requisition_id || reviewMode !== kind) {
      setReviewNote("");
      setMandate("");
      decisionKey.current = crypto.randomUUID();
    }
    setReviewCaseId(selected?.requisition_id);
    setReviewMode(kind);
    setModal(kind);
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!connected || busy) return;
    setBusy(true);
    setError("");
    const current = epoch.current;
    const action = modal;
    let mutated = false;
    try {
      if (action === "close" && selected) {
        const closed = await adapter.close(member, selected.requisition_id);
        if (epoch.current === current) {
          // Discard any list refresh started before the closure was recorded.
          casesRequest.current = null;
          setCases((old) =>
            old.map((item) =>
              item.requisition_id === closed.requisition_id
                ? { ...item, ...closed }
                : item,
            ),
          );
          setSelected({ ...selected, ...closed });
          setModal(null);
          notify("Negotiation closed.");
        }
        return;
      }
      let id: string | undefined;
      let notice = "";
      if (action === "create") {
        const result = await adapter.create(member, create);
        mutated = true;
        id = result.requisition_id;
        notice = "Negotiation submitted. The supplier can now quote.";
      } else if (action === "quote" && selected) {
        const result = await adapter.quote(
          member,
          selected.requisition_id,
          quote,
        );
        mutated = true;
        id = result.requisition_id;
        notice = "Quote submitted. Negotiation is queued.";
      } else if (action === "restart" && selected) {
        const result = await adapter.restart(member, selected.requisition_id);
        mutated = true;
        id = result.new_requisition_id;
        notice = result.linkage_warning ?? "New negotiation attempt started.";
      } else if (
        (action === "approve" || action === "renegotiate") &&
        selected
      ) {
        const input: DecisionInput =
          action === "approve"
            ? { decision: "approve", comment: reviewNote }
            : {
                decision: "renegotiate",
                comment: reviewNote,
                updated_mandate: mandate,
              };
        const result = await adapter.decide(
          member,
          selected.requisition_id,
          input,
          decisionKey.current,
        );
        mutated = true;
        id = result.new_requisition_id ?? selected.requisition_id;
        notice =
          action === "approve"
            ? "Human decision recorded."
            : (result.linkage_warning ??
              "A new negotiation attempt is queued.");
      }
      if (!id) return;
      // Close the action immediately after acknowledgment so a failed refresh never resubmits it.
      if (epoch.current === current) {
        setModal(null);
        if (action === "create")
          setCreate({
            supplier_org_id: "",
            buyer_mandate: "",
            buyer_opening_ask: "",
            max_rounds: 6,
            part_number: "",
            item_specification: "",
          });
        if (action === "quote")
          setQuote({ supplier_mandate: "", supplier_opening_quote: "" });
        if (action === "approve" || action === "renegotiate") {
          setReviewCaseId(undefined);
          setReviewMode(undefined);
          setReviewNote("");
          setMandate("");
        }
        setSelected(null);
        go("sourcing");
        notify(notice);
      }
      const [detail] = await Promise.all([
        adapter.get(member, id),
        loadCases(true),
      ]);
      if (epoch.current === current) {
        setSelected(detail);
      }
    } catch (err) {
      if (epoch.current === current)
        setError(
          mutated
            ? "The action was recorded, but the latest view could not load. Refresh to retrieve it."
            : (err as Error).message,
        );
    } finally {
      if (epoch.current === current) setBusy(false);
    }
  }

  const ready = cases.filter((r) => r.status === "AWAITING_HUMAN_REVIEW");
  const visible = cases.filter(
    (r) =>
      (statusFilter === "all" || r.status === statusFilter) &&
      `${r.requisition_id} ${r.title ?? ""} ${r.buyer_org_id} ${r.supplier_org_id}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  const hasDocuments = (r: Requisition) =>
    r.draft_agreement_url || r.buyer_brief_url || r.supplier_brief_url;
  const documents = cases.filter(
    (r) =>
      hasDocuments(r) ||
      [
        "AWAITING_HUMAN_REVIEW",
        "AGREED",
        "WALKED_AWAY",
        "RENEGOTIATING",
      ].includes(r.status),
  );
  function newRequisition(_prefill = "") {
    setSelected(null);
    setModuleCreate((n) => n + 1);
    go("sourcing");
  }
  function composer(side = false) {
    const text = side ? advisorInput : chatInput;
    return (
      <form
        className={side ? "advisor-composer" : "composer"}
        onSubmit={(e) => {
          e.preventDefault();
          void ask(text, side);
        }}
      >
        <label
          className="sr-only"
          htmlFor={side ? "advisor-message" : "workspace-message"}
        >
          {side ? "Ask Advisor" : "Message your agent"}
        </label>
        <textarea
          id={side ? "advisor-message" : "workspace-message"}
          value={text}
          onChange={(e) =>
            (side ? setAdvisorInput : setChatInput)(e.target.value)
          }
          placeholder={
            side
              ? "Ask about this result…"
              : "Ask a question, explore terms, or describe a sourcing need…"
          }
          maxLength={4000}
          rows={side ? 2 : 3}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void ask(text, side);
            }
          }}
        />
        <div className="composer-bottom">
          {!side && (
            <div className="agent-selector">
              <Sparkles size={15} />
              <label className="sr-only" htmlFor="agent-select">
                Select an agent
              </label>
              <select
                id="agent-select"
                value={agent?.id ?? ""}
                onChange={(e) => setAgentId(e.target.value)}
              >
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
              <ChevronDown size={12} />
            </div>
          )}
          <span className="composer-hint">
            {side
              ? "Read. Reflect. Decide."
              : selected
                ? selected.requisition_id
                : "Your workspace, in context"}
          </span>
          <button
            className="send-button"
            type="submit"
            aria-label={side ? "Send to Advisor" : "Send message"}
            disabled={!text.trim() || busy || !member}
          >
            {busy ? (
              <LoaderCircle size={17} className="spin" />
            ) : (
              <ArrowUp size={18} />
            )}
          </button>
        </div>
      </form>
    );
  }
  function caseRow(r: Requisition) {
    return (
      <button
        className="case-row"
        key={r.requisition_id}
        onClick={() => void openCase(r.requisition_id)}
      >
        <div className="case-icon">
          <Layers size={18} />
        </div>
        <div className="case-name">
          <strong>{title(r)}</strong>
          <span>
            {r.requisition_id} ·{" "}
            {member?.scope === "buyer" ? r.supplier_org_id : r.buyer_org_id}
          </span>
        </div>
        <NegotiationStatus status={r.status} runState={r.run_state} />
        <span className="row-date">{date(r.updated_at)}</span>
        <ChevronDown className="case-chevron" size={15} />
      </button>
    );
  }
  function renderDocuments(r: Requisition) {
    return (
      <div className="document-list">
        {(
          [
            [
              "buyer-brief",
              "Your buyer brief",
              r.buyer_brief_url && member?.scope === "buyer",
            ],
            [
              "supplier-brief",
              "Your supplier brief",
              r.supplier_brief_url && member?.scope === "supplier",
            ],
            [
              "draft-agreement",
              "Shared draft agreement",
              r.draft_agreement_url,
            ],
          ] as const
        )
          .filter((x) => x[2])
          .map(([kind, label]) => (
            <button
              className="document-card"
              key={kind}
              disabled={busy}
              onClick={() => void download(r, kind)}
            >
              <div className="document-icon">
                <FileText size={21} />
              </div>
              <div>
                <strong>{label}</strong>
                <span>
                  {sample ? "Sample text report" : "Generated Word document"}
                </span>
              </div>
              <Download size={17} />
            </button>
          ))}
      </div>
    );
  }
  function content() {
    if (page === "orders")
      return session.user ? (
        <OrdersProof sample={sample} member={member} user={session.user} />
      ) : null;
    if (page === "settings")
      return settingsActions ? (
        <SettingsPage
          organizations={
            session.workspace_directory?.organizations.filter(
              (org) => org.can_manage,
            ) ?? []
          }
          initialOrganization={member.org_id ?? undefined}
          actions={settingsActions}
          onRefresh={onSettingsRefresh}
        />
      ) : (
        <section className="settings-page">
          <h1>Settings</h1>
          <p>Sign in with your account to manage organization connections.</p>
        </section>
      );

    if (page === "products" || page === "relationships" || showingSourcingList)
      return (
        <ProcurementModules
          adapter={adapter}
          member={member}
          page={page}
          negotiations={cases}
          negotiationsLoading={loading}
          refreshNegotiations={async () => {
            if (!connected) {
              if (!sample && member.org_id) await onSettingsRefresh();
              return;
            }
            const current = epoch.current;
            await loadCases(true);
            if (current === epoch.current) setError("");
          }}
          openNegotiation={openCase}
          openConnectionSettings={
            settingsActions && member.can_manage
              ? () => go("settings")
              : undefined
          }
          createRequest={moduleCreate}
          onCreateHandled={() => setModuleCreate(0)}
          busyChange={setBusy}
          initialDraft={procurementDraft}
          onSaveDraft={setProcurementDraft}
          blocked={privateSaving}
        />
      );

    if (!connected)
      return (
        <section className="welcome">
          <h1>{workspace.name}</h1>
          <p>
            {member.org_id === null
              ? "Prepare a private draft in this personal workspace. Attach it to an organization to share access."
              : "Prepare a private draft while your organization’s negotiation integration is being configured."}
          </p>
          <div className="suggestions">
            <button
              onClick={() =>
                member.scope === "buyer" ? newRequisition() : setModal("quote")
              }
            >
              <Plus size={16} />
              {member.scope === "buyer"
                ? "New sourcing event"
                : "Draft a quote"}
            </button>
            <button onClick={onChooseWorkspace}>Manage workspaces</button>
          </div>
        </section>
      );
    if (page === "home")
      return (
        <>
          <section className="welcome">
            <div className="eyebrow">
              <span className="quiet-dot" />
              {member?.scope === "supplier"
                ? "A little space to think like a supplier."
                : "A little space for better decisions."}
            </div>
            <h1>
              A clearer conversation.
              <br />
              <span>A better agreement.</span>
            </h1>
            <p>
              Bring your sourcing questions, your priorities, and your next
              decision.
              <br className="desktop-break" /> We’ll work through the details
              together.
            </p>
            {composer()}
            <div className="suggestions">
              <button
                onClick={() =>
                  member?.scope === "buyer" ? newRequisition() : openSourcing()
                }
              >
                <Plus size={14} />
                {member?.scope === "buyer"
                  ? "New sourcing event"
                  : "View sourcing"}
              </button>
              <button
                onClick={() =>
                  void ask(
                    "What should I review before approving an agreement?",
                  )
                }
              >
                <ShieldCheck size={14} />
                Review an agreement
              </button>
              <button
                onClick={() =>
                  void ask("Explain the cost and payment tradeoffs.")
                }
              >
                <SlidersHorizontal size={14} />
                Explore the tradeoffs
              </button>
            </div>
          </section>
          <section className="recent">
            <div className="section-title">
              <h2>Pick up where you left off</h2>
              <button className="text-button" onClick={openSourcing}>
                All sourcing
              </button>
            </div>
            <div className="case-list">
              {loading ? (
                <div className="loading">
                  <LoaderCircle className="spin" size={19} />
                  Loading your workspace
                </div>
              ) : cases.length ? (
                cases.slice(0, 3).map(caseRow)
              ) : (
                <Empty title="A fresh start">
                  <p>Your next sourcing conversation can start here.</p>
                </Empty>
              )}
            </div>
            <div className="gentle-note">
              <ShieldCheck size={15} />
              <span>
                Your priorities stay private. Shared terms stay clear.
              </span>
            </div>
          </section>
        </>
      );
    if (page === "chat")
      return (
        <section className="conversation-page">
          <div className="page-heading">
            <div className="eyebrow">A CONSIDERED CONVERSATION</div>
            <h1>Think it through.</h1>
            <p>
              {agent?.name ?? "Advisor"} ·{" "}
              {sample
                ? "Guided sample responses"
                : "Authorized tools, grounded answers"}
            </p>
          </div>
          <div className="thread">
            {!chat.length && (
              <Empty icon={MessageSquare} title="Start with what matters">
                <p>
                  Ask about a sourcing need, a result, or a generated document.
                </p>
                <button
                  className="soft-button"
                  onClick={() =>
                    void ask("Which requisitions need my attention?")
                  }
                >
                  What needs my attention?
                </button>
              </Empty>
            )}
            {chat.map((m) => (
              <div key={m.id} className={`message message-${m.role}`}>
                <div className="message-avatar">
                  {m.role === "assistant" ? (
                    <Sparkles size={15} />
                  ) : (
                    <span>You</span>
                  )}
                </div>
                <div>
                  <small>
                    {m.role === "assistant"
                      ? (m.agentName ?? "Advisor")
                      : "You"}
                  </small>
                  <p>{m.text}</p>
                  {!!m.tools && (
                    <span className="tool-receipt">
                      <Check size={12} />
                      {m.tools} authorized tool{" "}
                      {m.tools === 1 ? "read" : "reads"}
                    </span>
                  )}
                </div>
              </div>
            ))}
            {busy && (
              <div className="thinking">
                <LoaderCircle className="spin" size={16} />
                Working through the context…
              </div>
            )}
            <div ref={chatEnd} />
          </div>
          {composer()}
          <div className="chat-footnote">
            {sample
              ? "Sample responses use preset guidance. No model or supplier is contacted."
              : "Advisor can read authorized information. You submit requisitions and review decisions."}
          </div>
        </section>
      );
    if (page === "sourcing" && selected)
      return (
        <section className="detail-page">
          <button className="back-button" onClick={openSourcing}>
            All sourcing
          </button>
          <div className="page-heading">
            <div className="eyebrow">{selected.requisition_id}</div>
            <h1>{selected.title?.split(" · ")[0] ?? "Your negotiation"}</h1>
            <div className="detail-meta">
              <NegotiationStatus
                status={selected.status}
                runState={selected.run_state}
              />
              <span>Updated {date(selected.updated_at)}</span>
              <button className="text-button" onClick={() => void refresh()}>
                <RefreshCw size={13} />
                Refresh
              </button>
              {canCloseNegotiation(selected.status) && (
                <button
                  type="button"
                  className="text-button close-negotiation"
                  disabled={busy || loading}
                  onClick={() => {
                    setError("");
                    setModal("close");
                  }}
                >
                  Close negotiation
                </button>
              )}
              {selected.status === "CLOSED" && (
                <button
                  type="button"
                  className="soft-button"
                  disabled={busy || loading}
                  onClick={() => {
                    if (selected.successor_requisition_id) {
                      void openCase(selected.successor_requisition_id);
                    } else {
                      setError("");
                      setModal("restart");
                    }
                  }}
                >
                  {selected.successor_requisition_id
                    ? "Open new attempt"
                    : "Start new attempt"}
                </button>
              )}
            </div>
          </div>
          {selected.renegotiated_from_id && (
            <div className="notice">
              This session follows {selected.renegotiated_from_id}. Previous
              results and documents remain available under Sourcing and
              Documents.
            </div>
          )}
          <div className="party-strip">
            <div>
              <small>BUYER</small>
              <strong>{selected.buyer_org_id}</strong>
            </div>
            <div className="party-connector">
              <i />
              <span />
              <i />
            </div>
            <div>
              <small>SUPPLIER</small>
              <strong>{selected.supplier_org_id}</strong>
            </div>
          </div>
          {selected.buyer_opening_ask && (
            <section className="surface">
              <div className="section-title">
                <h2>The opening ask</h2>
                <span className="mini-label">Shared with both parties</span>
              </div>
              <p className="preserve">{selected.buyer_opening_ask}</p>
            </section>
          )}
          <NegotiationProgress
            requisition={selected}
            onPrepareQuote={
              member.scope === "supplier" ? () => setModal("quote") : undefined
            }
          />
          {(selected.final_terms || selected.escalation_reason) && (
            <section className="surface result-surface">
              <div className="section-title">
                <h2>The proposed outcome</h2>
                <span className="mini-label">
                  {selected.rounds_used ?? "—"} rounds used
                </span>
              </div>
              {selected.final_terms && (
                <p className="preserve">{selected.final_terms}</p>
              )}
              {selected.escalation_reason && (
                <div className="notice">{selected.escalation_reason}</div>
              )}
            </section>
          )}
          {hasDocuments(selected) && (
            <section>
              <div className="section-title">
                <h2>A little more context</h2>
                <button
                  className="text-button"
                  onClick={() => {
                    setAgentId("document-reviewer");
                    setAdvisorOpen(true);
                    void ask(
                      "Read my brief and summarize the assumptions I should review.",
                      true,
                      "document-reviewer",
                    );
                  }}
                >
                  Ask Advisor
                </button>
              </div>
              {renderDocuments(selected)}
            </section>
          )}
          {selected.status === "AWAITING_HUMAN_REVIEW" && (
            <div className="decision-bar">
              <div>
                <ShieldCheck size={19} />
                <span>The next decision is yours.</span>
              </div>
              <button
                className="soft-button"
                onClick={() => startReview("renegotiate")}
              >
                Re-negotiate
              </button>
              <button
                className="primary-button"
                onClick={() => startReview("approve")}
              >
                Review outcome
              </button>
            </div>
          )}
          {["AGREED", "WALKED_AWAY"].includes(selected.status) && (
            <div className="notice">
              <CheckCircle2 size={17} />
              The human decision is recorded as{" "}
              {statusNames[selected.status].toLowerCase()}. This application
              does not issue purchase orders or execute payments.
            </div>
          )}
        </section>
      );
    if (page === "documents")
      return (
        <section>
          <div className="page-heading">
            <div className="eyebrow">EVIDENCE FOR THE NEXT DECISION</div>
            <h1>Words worth reviewing.</h1>
            <p>Your private briefs and the agreements you share.</p>
          </div>
          {documents.length ? (
            documents.map((r) => (
              <section className="document-group" key={r.requisition_id}>
                <div className="section-title">
                  <h2>{title(r)}</h2>
                  <button
                    className="text-button"
                    onClick={() => void openCase(r.requisition_id)}
                  >
                    Open requisition
                  </button>
                </div>
                {hasDocuments(r) ? (
                  renderDocuments(r)
                ) : (
                  <button
                    className="soft-button"
                    disabled={busy}
                    onClick={() => void loadDocuments(r)}
                  >
                    <FileText size={16} />
                    Find generated documents
                  </button>
                )}
              </section>
            ))
          ) : (
            <Empty icon={FileText} title="The story is still taking shape">
              <p>
                Documents appear here once the negotiation service publishes a
                result.
              </p>
            </Empty>
          )}
        </section>
      );
    if (page === "agents")
      return (
        <section>
          <div className="page-heading">
            <div className="eyebrow">A LITTLE SPECIALIST PERSPECTIVE</div>
            <h1>The right mind for the task.</h1>
            <p>Choose an agent. Keep the context. Stay in control.</p>
          </div>
          <div className="agent-grid">
            {agents.map((a) => (
              <article className="agent-card" key={a.id}>
                <div className="agent-card-top">
                  <div className="agent-symbol">
                    <Sparkles size={23} />
                  </div>
                  <span className="mini-label">
                    {sample
                      ? "Sample profile"
                      : a.connected
                        ? "Connected"
                        : "Setup needed"}
                  </span>
                </div>
                <h2>{a.name}</h2>
                <p>{a.description}</p>
                <div className="agent-capabilities">
                  <span>
                    <Layers size={13} />
                    {a.transport}
                  </span>
                  <span>
                    <ShieldCheck size={13} />
                    Read-only tools
                  </span>
                </div>
                <button
                  className={
                    agent?.id === a.id ? "soft-button" : "primary-button"
                  }
                  onClick={() => {
                    setAgentId(a.id);
                    go("chat");
                  }}
                  disabled={!a.connected}
                >
                  {agent?.id === a.id
                    ? "Continue conversation"
                    : "Start a conversation"}
                </button>
              </article>
            ))}
          </div>
          <section className="surface connection-note">
            <Command size={24} />
            <div>
              <h2>One workspace. More possibilities.</h2>
              <p>
                Additional agents can be connected through the server’s agent
                registry, with their own MCP service, role policy and permitted
                tools.
              </p>
            </div>
          </section>
        </section>
      );
    if (page === "credits")
      return (
        <section>
          <div className="page-heading split">
            <div>
              <div className="eyebrow">ROOM TO WORK, AT YOUR PACE</div>
              <h1>Credits & your plan.</h1>
              <p>A simple way to plan for the work ahead.</p>
            </div>
            <div className="billing-toggle">
              <button
                className={cycle === "monthly" ? "active" : ""}
                onClick={() => setCycle("monthly")}
              >
                Monthly
              </button>
              <button
                className={cycle === "annual" ? "active" : ""}
                onClick={() => setCycle("annual")}
              >
                Yearly
              </button>
            </div>
          </div>
          <div className="credit-balance">
            <div>
              <span>{sample ? "Sample credit balance" : "Credit balance"}</span>
              <strong>
                {adapter.credits() === null ? "—" : amount(adapter.credits()!)}
                <small>
                  {sample ? "sample credits" : "Billing not connected"}
                </small>
              </strong>
              <p>
                {sample
                  ? "An illustrative balance for exploring negotiation workflows."
                  : "Credit funding will be enabled after the billing service is configured."}
              </p>
            </div>
            <button
              className="primary-button"
              onClick={() => setModal("billing")}
            >
              <Plus size={16} />
              Add credits
            </button>
          </div>
          <div className="plan-grid">
            {[
              {
                name: "Explore",
                credits: 100,
                desc: "Make room for your first sourcing conversations.",
              },
              {
                name: "Studio",
                credits: 750,
                desc: "For regular negotiation and a clearer view of your work.",
              },
              {
                name: "Team",
                credits: 2500,
                desc: "A shared foundation for buyer and supplier teams.",
              },
            ].map((p, i) => (
              <article
                className={`plan-card ${i === 1 ? "featured" : ""}`}
                key={p.name}
              >
                <div className="section-title">
                  <h2>{p.name}</h2>
                  {i === 1 && (
                    <span className="mini-label">Suggested starting point</span>
                  )}
                </div>
                <p>{p.desc}</p>
                <div className="plan-amount">
                  {amount(p.credits)}
                  <span>
                    credits /{" "}
                    {cycle === "monthly" ? "month" : "month, billed yearly"}
                  </span>
                </div>
                <ul>
                  <li>
                    <Check size={14} />
                    Sourcing workspace
                  </li>
                  <li>
                    <Check size={14} />
                    Buyer or supplier workflows
                  </li>
                  <li>
                    <Check size={14} />
                    Advisor & document review
                  </li>
                </ul>
                <button
                  className={i === 1 ? "primary-button" : "soft-button"}
                  onClick={() => setModal("billing")}
                >
                  Explore {p.name}
                </button>
              </article>
            ))}
          </div>
          <div className="notice">
            <Wallet size={18} />
            <span>
              Plan allowances are proposals, not live offers. Prices, renewal,
              credit expiry and top-ups are not yet configured. No payment is
              collected.
            </span>
          </div>
          <section className="surface">
            <h2>How credits could work</h2>
            <div className="credit-steps">
              <div>
                <span>01</span>
                <h3>Choose a plan</h3>
                <p>Receive an agreed allowance each billing period.</p>
              </div>
              <div>
                <span>02</span>
                <h3>Review the estimate</h3>
                <p>See the expected credit cost before an attempt begins.</p>
              </div>
              <div>
                <span>03</span>
                <h3>Keep a clear balance</h3>
                <p>
                  Reserve, settle or release credits with an auditable record.
                </p>
              </div>
            </div>
          </section>
        </section>
      );
    return null;
  }

  return (
    <div
      className={`app${advisorVisible && advisorDocked ? " with-docked-advisor" : ""}${mobileNav ? " mobile-nav-open" : ""}`}
    >
      <a className="skip-link" href="#workspace-main">
        Skip to workspace
      </a>
      <aside className="sidebar" id="workplace-sidebar">
        <div className="sidebar-content">
          <div className="sidebar-heading">
            <Brand />
            <button
              className="icon-button sidebar-dismiss"
              type="button"
              aria-label="Close navigation"
              onClick={() => {
                setMobileNav(false);
                mobileNavButton.current?.focus();
              }}
            >
              <X size={16} />
            </button>
          </div>
          <WorkspaceSwitcher
            workspace={workspace}
            workspaces={workspaces}
            scope={member.scope}
            disabled={busy}
            onChangeSpace={onChangeSpace}
          />
          <div className="private-space-switch">
            <span className="mini-label">
              <ShieldCheck size={12} />
              Your perspective
            </span>
            <div role="group" aria-label="Private workspace spaces">
              {workspace.spaces.map((space) => (
                <button
                  key={space.key}
                  aria-pressed={member.key === space.key}
                  disabled={busy}
                  onClick={() => onChangeSpace(space.key)}
                >
                  {space.scope === "buyer" ? "Buyer" : "Supplier"}
                </button>
              ))}
            </div>
          </div>
          {connected && (
            <button className="new-conversation" onClick={() => go("chat")}>
              <Plus size={16} />
              Open conversation
            </button>
          )}
          <nav aria-label="Main navigation">
            {navItems
              .filter(
                (item) =>
                  item.id !== "orders" || (sample && member.scope === "buyer"),
              )
              .filter(
                (item) =>
                  connected ||
                  [
                    "home",
                    "sourcing",
                    "products",
                    "relationships",
                    "settings",
                  ].includes(item.id),
              )
              .map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  className={`nav-item ${page === id ? "active" : ""}`}
                  aria-current={page === id ? "page" : undefined}
                  onClick={() => (id === "sourcing" ? openSourcing() : go(id))}
                >
                  <Icon size={17} />
                  <span>
                    {id === "relationships"
                      ? member.scope === "buyer"
                        ? "Suppliers"
                        : "Customers"
                      : label}
                  </span>
                  {id === "sourcing" && ready.length > 0 && (
                    <small>{ready.length}</small>
                  )}
                </button>
              ))}
          </nav>
        </div>
        <div className="sidebar-bottom">
          {connected && (
            <button
              className={`nav-item ${page === "credits" ? "active" : ""}`}
              onClick={() => go("credits")}
            >
              <Wallet size={17} />
              Credits & plan
              <span className="credit-chip">{adapter.credits() ?? "—"}</span>
            </button>
          )}
          <div className="sidebar-rule" />
          <button
            className="profile"
            onClick={() => setModal("account")}
            aria-label="Your account"
          >
            <div className="profile-avatar">
              {session.user?.name.slice(0, 1) ?? "U"}
            </div>
            <div className="profile-details">
              {session.user?.name}
              <small>{sample ? "Demo session" : "Your account"}</small>
            </div>
            <ChevronDown size={14} />
          </button>
        </div>
      </aside>
      <div className="workspace-column">
        <header className="topbar">
          <div className="topbar-left">
            <button
              className="icon-button mobile-menu"
              aria-label="Toggle navigation"
              aria-expanded={mobileNav}
              aria-controls="workplace-sidebar"
              ref={mobileNavButton}
              onClick={() => setMobileNav((visible) => !visible)}
            >
              <Menu size={18} />
            </button>
            <span className="breadcrumb">
              Workplace<span>/</span>
              <b>
                {selected && page === "sourcing"
                  ? "Negotiation"
                  : page === "relationships"
                    ? member.scope === "buyer"
                      ? "Suppliers"
                      : "Customers"
                    : (navItems.find((n) => n.id === page)?.label ??
                      "Credits & plan")}
              </b>
            </span>
          </div>
          <div className="topbar-actions">
            <span className="mode-label">
              <i />
              {sample ? "Demo session" : "Your workplace"}
            </span>
            <span className="active-space-label">
              <ShieldCheck size={13} />
              {member.scope === "buyer" ? "Buyer" : "Supplier"}
            </span>
            {advisorAvailable && (
              <button
                ref={advisorToggleButton}
                type="button"
                className={`advisor-toggle${advisorVisible ? " active" : ""}`}
                aria-label="Toggle Advisor"
                aria-expanded={advisorVisible}
                aria-controls={advisorVisible ? "workspace-advisor" : undefined}
                onClick={() => setAdvisorOpen((open) => !open)}
              >
                <PanelRight size={16} />
                <span>Advisor</span>
              </button>
            )}
          </div>
        </header>
        {privateStatus}
        <main id="workspace-main" className={`main main-${page}`} tabIndex={-1}>
          {sample && (
            <div className="sample-strip">
              <span>SAMPLE</span>
              <p>
                Demo data · Work is saved in this browser. No supplier contact
                or payments.
              </p>
            </div>
          )}
          {error && !modal && (
            <div className="error-banner" role="alert">
              {error}
              <button className="text-button" onClick={() => void refresh()}>
                Retry
              </button>
            </div>
          )}
          {!member && !loading ? (
            <Empty icon={ShieldCheck} title="Your workspace access is pending">
              <p>
                Ask your administrator to assign your verified Google account to
                an organization and role.
              </p>
            </Empty>
          ) : (
            content()
          )}
        </main>
        <footer className="workspace-footer">
          <span>Procurement Lead AI</span>
          <span>Good work starts with a little clarity.</span>
        </footer>
      </div>
      {advisorVisible && (
        <aside
          id="workspace-advisor"
          className={advisorDocked ? "advisor" : "advisor advisor-floating"}
          aria-labelledby="workspace-advisor-title"
        >
          <div className="advisor-heading">
            <div className="advisor-icon">
              <Sparkles size={18} />
            </div>
            <div>
              <h2 id="workspace-advisor-title">Advisor</h2>
              <small>{sample ? "Guided sample" : "Authorized context"}</small>
            </div>
            <div className="advisor-actions">
              {canDockAdvisor && (
                <button
                  type="button"
                  className="icon-button"
                  aria-label={advisorLayoutAction}
                  title={advisorLayoutAction}
                  onClick={() =>
                    onAdvisorLayoutChange(advisorDocked ? "floating" : "docked")
                  }
                >
                  {advisorDocked ? (
                    <PictureInPicture2 size={16} aria-hidden="true" />
                  ) : (
                    <PanelRight size={16} aria-hidden="true" />
                  )}
                </button>
              )}
              <button
                type="button"
                className="icon-button"
                aria-label="Close Advisor"
                onClick={() => {
                  setAdvisorOpen(false);
                  advisorToggleButton.current?.focus();
                }}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
          </div>
          <div className="advisor-intro">
            <span className="mini-label">A SECOND PERSPECTIVE</span>
            <h3>
              Before the next
              <br />
              <span>important decision.</span>
            </h3>
            <p>
              {selected
                ? `Let’s look a little closer at ${selected.requisition_id}.`
                : "A little interpretation. A useful question. A clearer next step."}
            </p>
          </div>
          <div className="advisor-context">
            <div>
              <Layers size={14} />
              <span>
                {selected ? "Negotiation context" : "Workspace context"}
              </span>
            </div>
            <small>
              {selected?.requisition_id ?? member?.name ?? "Your organization"}
            </small>
          </div>
          <div className="advisor-messages" aria-live="polite">
            {advice.length ? (
              advice.map((m) => (
                <div key={m.id} className={`advice advice-${m.role}`}>
                  <small>
                    {m.role === "user" ? "You" : (m.agentName ?? "Advisor")}
                  </small>
                  <p>{m.text}</p>
                </div>
              ))
            ) : (
              <div className="advisor-starters">
                <button
                  onClick={() =>
                    void ask("Which requisitions need my attention?", true)
                  }
                >
                  What needs my attention?
                  <Plus size={13} />
                </button>
                <button
                  onClick={() =>
                    void ask(
                      "Which assumptions should I check in this result?",
                      true,
                    )
                  }
                >
                  What should I look closer at?
                  <Plus size={13} />
                </button>
                <button
                  onClick={() =>
                    void ask("Explain the payment and cost tradeoffs.", true)
                  }
                >
                  Explain the tradeoffs
                  <Plus size={13} />
                </button>
              </div>
            )}
            {busy && (
              <div className="advisor-thinking">
                <span />
                <span />
                <span />
              </div>
            )}
          </div>
          {composer(true)}
          <p className="advisor-disclaimer">
            {sample
              ? "Sample guidance uses preset rules."
              : "AI interpretation needs your review."}{" "}
            Decisions stay with you.
          </p>
        </aside>
      )}
      {toast && (
        <div className="toast" role="status">
          <CheckCircle2 size={16} />
          {toast}
        </div>
      )}
      {modal === "quote" && (
        <Modal
          title="Bring your perspective."
          subtitle="Prepare a private supplier mandate and a shared opening quote."
          onClose={() => {
            if (!busy) setModal(null);
          }}
        >
          <form className="editor-form" onSubmit={submit}>
            <label>
              Private supplier mandate
              <textarea
                value={quote.supplier_mandate}
                onChange={(e) =>
                  setQuote({ ...quote, supplier_mandate: e.target.value })
                }
                rows={4}
                maxLength={30000}
                placeholder="Your margin floor, capacity and non-negotiable terms"
                required
              />
              {connected && (
                <small>
                  For the negotiation service. Keep sensitive limits out of the
                  shared quote.
                </small>
              )}
            </label>
            <label>
              Shared opening quote
              <textarea
                value={quote.supplier_opening_quote}
                onChange={(e) =>
                  setQuote({ ...quote, supplier_opening_quote: e.target.value })
                }
                rows={4}
                maxLength={30000}
                placeholder="Price, quantity, delivery and payment terms"
                required
              />
            </label>
            {connected && (
              <div className="form-notice">
                {sample
                  ? "Submitting queues a sample attempt and uses 10 illustrative credits."
                  : "Submitting the quote queues a real negotiation attempt."}
              </div>
            )}
            {error && (
              <div className="error-banner" role="alert">
                {error}
              </div>
            )}
            <div className="modal-actions">
              <button
                className="soft-button"
                type="button"
                onClick={() => setModal(null)}
                disabled={busy}
              >
                Save draft
              </button>
              {connected && (
                <button
                  className="primary-button"
                  type="submit"
                  disabled={busy}
                >
                  Submit quote
                </button>
              )}
            </div>
          </form>
        </Modal>
      )}
      {(modal === "close" || modal === "restart") && selected && (
        <Modal
          title={
            modal === "close"
              ? "Close this negotiation?"
              : "Start a new attempt?"
          }
          subtitle={selected.requisition_id}
          onClose={() => {
            if (!busy) setModal(null);
          }}
        >
          <form className="editor-form" onSubmit={submit}>
            <div className="form-notice">
              {modal === "close"
                ? selected.run_state === "CLAIMED" ||
                  selected.run_state === "RUNNING"
                  ? "Both parties will see this session as closed. Any result from the current run will appear here."
                  : "Both parties will see this session as closed."
                : selected.closed_from_status === "SUBMITTED" ||
                    selected.closed_from_status === "AWAITING_SUPPLIER_QUOTE"
                  ? "The new session will use the saved buyer mandate and request a supplier quote."
                  : "The new session will use the saved mandates and opening quote."}
            </div>
            {error && (
              <div className="error-banner" role="alert">
                {error}
              </div>
            )}
            <div className="modal-actions">
              <button
                className="soft-button"
                type="button"
                onClick={() => setModal(null)}
                disabled={busy}
              >
                Cancel
              </button>
              <button
                className={
                  modal === "close"
                    ? "primary-button close-negotiation-confirm"
                    : "primary-button"
                }
                type="submit"
                disabled={
                  busy ||
                  (modal === "close"
                    ? !canCloseNegotiation(selected.status)
                    : selected.status !== "CLOSED")
                }
              >
                {busy && <LoaderCircle className="spin" size={16} />}
                {modal === "close" ? "Close negotiation" : "Start new attempt"}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {(modal === "approve" || modal === "renegotiate") && selected && (
        <Modal
          title={
            modal === "approve"
              ? "A considered decision."
              : "Make room for another attempt."
          }
          subtitle={selected.requisition_id}
          onClose={() => {
            if (!busy) setModal(null);
          }}
        >
          <form className="editor-form" onSubmit={submit}>
            <div className="review-snapshot">
              <NegotiationStatus
                status={selected.status}
                runState={selected.run_state}
              />
              <p className="preserve">
                {selected.final_terms ??
                  "Review the available outcome and documents before recording a decision."}
              </p>
            </div>
            {modal === "renegotiate" && (
              <label>
                Updated private {member?.scope} mandate
                <textarea
                  value={mandate}
                  onChange={(e) => setMandate(e.target.value)}
                  rows={4}
                  maxLength={30000}
                  placeholder="What changed, and what should guide the next attempt?"
                  required
                />
              </label>
            )}
            <label>
              Your review note
              <textarea
                rows={3}
                value={reviewNote}
                onChange={(e) => setReviewNote(e.target.value)}
                maxLength={4000}
                placeholder="Record your reasoning"
              />
            </label>
            <div className="form-notice">
              {sample
                ? "This records a sample decision in your browser."
                : modal === "approve"
                  ? "This records approval of the finished negotiation outcome. It does not execute a payment or issue a purchase order."
                  : "This starts a new negotiation attempt using your updated private mandate."}
              {sample && modal === "renegotiate"
                ? " A new sample attempt uses 10 illustrative credits."
                : ""}
            </div>
            {error && (
              <div className="error-banner" role="alert">
                {error}
              </div>
            )}
            <div className="modal-actions">
              <button
                className="soft-button"
                type="button"
                onClick={() => setModal(null)}
                disabled={busy}
              >
                Cancel
              </button>
              <button className="primary-button" type="submit" disabled={busy}>
                {busy ? (
                  <LoaderCircle className="spin" size={16} />
                ) : (
                  <Check size={16} />
                )}
                {modal === "approve"
                  ? "Record approval"
                  : "Start a new attempt"}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {modal === "account" && (
        <Modal
          title="Your account."
          subtitle={session.user?.name}
          onClose={() => setModal(null)}
        >
          <div className="signin-content">
            <div className="account-avatar">
              {session.user?.name.slice(0, 1)}
            </div>
            <p>{session.user?.email}</p>
            <div className="notice">
              {sample
                ? "This is a simulated session. No Google account or credentials are used. Demo work is saved in this browser."
                : "Your account opens only the workspaces and private spaces assigned to you."}
            </div>
            <button
              className="soft-button"
              disabled={busy}
              onClick={onChooseWorkspace}
            >
              Choose a workplace
            </button>
            <button
              className="primary-button"
              disabled={busy}
              onClick={() =>
                void onSignOut().catch((error) => notify(error.message))
              }
            >
              <LogOut size={16} />
              Sign out
            </button>
          </div>
        </Modal>
      )}
      {modal === "billing" && (
        <Modal
          title="Room for the work ahead."
          subtitle="Credit funding and subscriptions are reserved for the billing milestone."
          onClose={() => setModal(null)}
        >
          <div className="billing-content">
            <Wallet size={30} />
            <p>
              Monthly and yearly plans, credit top-ups and a clear usage ledger
              are planned. Prices and allowances need confirmation before
              launch.
            </p>
            <div className="notice">
              No checkout is active and no payment will be taken. Stripe setup
              and webhook requirements are recorded in the project’s reserved
              billing task.
            </div>
            <button className="primary-button" onClick={() => setModal(null)}>
              Back to the workspace
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
