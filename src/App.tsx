import {
  useEffect,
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
  Menu,
  X,
  ChevronDown,
  Check,
  Search,
  SlidersHorizontal,
  Clock,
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
  type LucideIcon,
} from "lucide-react";
import type {
  Agent,
  Adapter,
  CreateInput,
  DecisionInput,
  DocumentKind,
  Member,
  QuoteInput,
  Requisition,
  Session,
  Status,
} from "./types";

import Brand from "./Brand";
import {
  ownedWorkspaces,
  workspaceId,
  readRoute,
  type AppPage,
} from "./workspaces";
import type { ChatMessage, PrivateSpaceState } from "./private-space";

const statusNames: Record<Status, string> = {
  SUBMITTED: "Submitted",
  AWAITING_SUPPLIER_QUOTE: "Awaiting quote",
  QUEUED_FOR_NEGOTIATION: "Queued",
  NEGOTIATING: "Negotiating",
  AWAITING_HUMAN_REVIEW: "Ready for review",
  AGREED: "Agreed",
  WALKED_AWAY: "Walked away",
  RENEGOTIATING: "New attempt started",
};
const navItems: { id: AppPage; label: string; icon: LucideIcon }[] = [
  { id: "home", label: "Home", icon: Command },
  { id: "chat", label: "Conversations", icon: MessageSquare },
  { id: "requisitions", label: "Requisitions", icon: Layers },
  { id: "relationships", label: "Relationships", icon: Users },
  { id: "documents", label: "Documents", icon: FileText },
  { id: "agents", label: "Agents", icon: Sparkles },
];
const amount = (n: number) => new Intl.NumberFormat("en-CA").format(n);
const date = (s: string) =>
  new Intl.DateTimeFormat("en-CA", { month: "short", day: "numeric" }).format(
    new Date(s),
  );
const title = (r: Requisition) => r.title ?? `Requisition ${r.requisition_id}`;
function Badge({ status }: { status: Status }) {
  return (
    <span className={`status status-${status.toLowerCase()}`}>
      <i />
      {statusNames[status]}
    </span>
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
function Modal({
  title: heading,
  subtitle,
  children,
  onClose,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
    return () => ref.current?.close();
  }, []);
  return (
    <dialog
      className="modal"
      ref={ref}
      onCancel={onClose}
      aria-labelledby="modal-title"
    >
      <div className="modal-head">
        <div>
          <h2 id="modal-title">{heading}</h2>
          {subtitle && <p>{subtitle}</p>}
        </div>
        <button
          className="icon-button"
          onClick={onClose}
          aria-label="Close dialog"
        >
          <X size={19} />
        </button>
      </div>
      {children}
    </dialog>
  );
}

type WorkplaceProps = {
  adapter: Adapter;
  session: Session;
  member: Member;
  onChangeSpace: (key: string) => void;
  onChooseWorkspace: () => void;
  onSignOut: () => Promise<void>;
  initialState: PrivateSpaceState;
  onSaveState: (state: PrivateSpaceState) => void;
};
export default function Workplace({
  adapter,
  session,
  member,
  onChangeSpace,
  onChooseWorkspace,
  onSignOut,
  initialState,
  onSaveState,
}: WorkplaceProps) {
  const sample = adapter.sample;
  const connected = member.negotiation_connected !== false;
  const workspaces = ownedWorkspaces(session.memberships);
  const workspace = workspaces.find((w) => w.id === workspaceId(member))!;
  const [cases, setCases] = useState<Requisition[]>([]),
    [selected, setSelected] = useState<Requisition | null>(null),
    [agents, setAgents] = useState<Agent[]>([]),
    [agentId, setAgentId] = useState(initialState.agentId);
  const [page, setPage] = useState<AppPage>(() => {
    const route = readRoute(location.hash);
    return route.kind === "workplace" ? route.page : initialState.page;
  });
  const [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [advisorOpen, setAdvisorOpen] = useState(
      () => connected && window.innerWidth >= 1281,
    ),
    [mobileNav, setMobileNav] = useState(false),
    [modal, setModal] = useState<
      | "create"
      | "quote"
      | "approve"
      | "renegotiate"
      | "account"
      | "billing"
      | null
    >(null);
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
    toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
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
  useEffect(() => {
    if (!connected) {
      setLoading(false);
      return;
    }
    const current = ++epoch.current;
    setLoading(true);
    setError("");
    Promise.all([adapter.list(member), adapter.agents(member)])
      .then(async ([rows, catalog]) => {
        if (epoch.current !== current) return;
        setCases(rows);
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
  }, [adapter, member, connected]);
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
    if (
      !member ||
      !selected ||
      !["QUEUED_FOR_NEGOTIATION", "NEGOTIATING"].includes(selected.status)
    )
      return;
    const key = epoch.current;
    const timer = setInterval(() => {
      adapter
        .get(member, selected.requisition_id)
        .then((r) => {
          if (key === epoch.current) {
            setSelected(r);
            setCases((old) =>
              old.map((x) =>
                x.requisition_id === r.requisition_id ? { ...x, ...r } : x,
              ),
            );
          }
        })
        .catch(() => {});
    }, 5000);
    return () => clearInterval(timer);
  }, [adapter, member, selected?.requisition_id, selected?.status]);
  useEffect(() => {
    const update = () => {
      const route = readRoute(location.hash);
      if (route.kind === "workplace") setPage(route.page);
    };
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  async function refresh() {
    if (!member) return;
    const e = epoch.current;
    setLoading(true);
    try {
      const rows = await adapter.list(member);
      if (e === epoch.current) setCases(rows);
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
  async function openCase(r: Requisition) {
    if (!member) return;
    const e = epoch.current;
    setBusy(true);
    try {
      const value = await adapter.get(member, r.requisition_id);
      if (e !== epoch.current) return;
      setSelected(value);
      setCases((old) =>
        old.map((item) =>
          item.requisition_id === value.requisition_id
            ? { ...item, ...value }
            : item,
        ),
      );
      go("requisitions");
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
      let id: string | undefined;
      let notice = "";
      if (action === "create") {
        const result = await adapter.create(member, create);
        mutated = true;
        id = result.requisition_id;
        notice = "Requisition submitted. The supplier can now quote.";
      } else if (action === "quote" && selected) {
        const result = await adapter.quote(
          member,
          selected.requisition_id,
          quote,
        );
        mutated = true;
        id = result.requisition_id;
        notice = "Quote submitted. Negotiation is queued.";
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
            : "A new negotiation attempt is queued.";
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
        go("requisitions");
        notify(notice);
      }
      const [detail, rows] = await Promise.all([
        adapter.get(member, id),
        adapter.list(member),
      ]);
      if (epoch.current === current) {
        setSelected(detail);
        setCases(rows);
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
  function newRequisition(prefill = "") {
    setCreate((old) => ({
      ...old,
      supplier_org_id:
        old.supplier_org_id ||
        (sample
          ? member.org_id === "acme-electronics"
            ? "pacific-components"
            : "acme-electronics"
          : ""),
      buyer_mandate: prefill || old.buyer_mandate,
    }));
    setError("");
    setModal("create");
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
        onClick={() => void openCase(r)}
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
        <Badge status={r.status} />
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
                ? "Draft a requisition"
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
                  member?.scope === "buyer"
                    ? newRequisition()
                    : go("requisitions")
                }
              >
                <Plus size={14} />
                {member?.scope === "buyer"
                  ? "Draft a requisition"
                  : "Find a requisition"}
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
              <button
                className="text-button"
                onClick={() => go("requisitions")}
              >
                All requisitions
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
    if (page === "requisitions" && selected)
      return (
        <section className="detail-page">
          <button className="back-button" onClick={() => setSelected(null)}>
            All requisitions
          </button>
          <div className="page-heading">
            <div className="eyebrow">{selected.requisition_id}</div>
            <h1>{selected.title?.split(" · ")[0] ?? "Your requisition"}</h1>
            <div className="detail-meta">
              <Badge status={selected.status} />
              <span>Updated {date(selected.updated_at)}</span>
              <button className="text-button" onClick={() => void refresh()}>
                <RefreshCw size={13} />
                Refresh
              </button>
            </div>
          </div>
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
          {selected.status === "AWAITING_SUPPLIER_QUOTE" && (
            <div className="next-step">
              <Clock size={22} />
              <div>
                <h3>
                  {member?.scope === "supplier"
                    ? "Your perspective is next."
                    : "A little room for the supplier."}
                </h3>
                <p>
                  {member?.scope === "supplier"
                    ? "Add your private mandate and a shared opening quote."
                    : "The supplier can respond with an opening quote and their private mandate."}
                </p>
              </div>
              {member?.scope === "supplier" && (
                <button
                  className="primary-button"
                  onClick={() => {
                    setModal("quote");
                  }}
                >
                  Prepare quote
                </button>
              )}
            </div>
          )}
          {["QUEUED_FOR_NEGOTIATION", "NEGOTIATING"].includes(
            selected.status,
          ) && (
            <div className="next-step">
              <LoaderCircle className="spin" size={22} />
              <div>
                <h3>
                  {selected.status === "NEGOTIATING"
                    ? "The conversation is in progress."
                    : "Ready for the next conversation."}
                </h3>
                <p>
                  {sample
                    ? "This is a sample queue state. The connected edition receives results from your negotiation service."
                    : "The negotiation service will publish the outcome and documents when the run completes."}
                </p>
              </div>
            </div>
          )}
          {selected.final_terms && (
            <section className="surface result-surface">
              <div className="section-title">
                <h2>The proposed outcome</h2>
                <span className="mini-label">
                  {selected.rounds_used ?? "—"} rounds used
                </span>
              </div>
              <p className="preserve">{selected.final_terms}</p>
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
                Request a new attempt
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
    if (page === "requisitions")
      return (
        <section>
          <div className="page-heading split">
            <div>
              <div className="eyebrow">A PLACE FOR EACH CONVERSATION</div>
              <h1>Requisitions.</h1>
              <p>From a clear opening ask to a considered decision.</p>
            </div>
            {member?.scope === "buyer" && (
              <button
                className="primary-button"
                onClick={() => newRequisition()}
              >
                <Plus size={16} />
                New requisition
              </button>
            )}
          </div>
          <div className="list-toolbar">
            <div className="search-input">
              <Search size={16} />
              <input
                aria-label="Search requisitions"
                maxLength={300}
                placeholder="Find a requisition…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="all">All statuses</option>
              {Object.entries(statusNames).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            <button
              className="icon-button"
              aria-label="Refresh requisitions"
              onClick={() => void refresh()}
            >
              <RefreshCw size={16} className={loading ? "spin" : ""} />
            </button>
          </div>
          <div className="case-list">
            {visible.length ? (
              visible.map(caseRow)
            ) : (
              <Empty
                title={
                  loading
                    ? "Loading requisitions…"
                    : "A little space for the next one"
                }
              >
                <p>
                  {search
                    ? "Try a different search or status."
                    : "Your organization’s requisitions will appear here."}
                </p>
              </Empty>
            )}
          </div>
          <div className="mini-summary">
            <span>{cases.length} requisitions</span>
            <span>{ready.length} ready for your review</span>
          </div>
        </section>
      );
    if (page === "relationships") {
      const orgs = [
        ...new Set(
          cases.map((r) =>
            member?.scope === "buyer" ? r.supplier_org_id : r.buyer_org_id,
          ),
        ),
      ];
      return (
        <section>
          <div className="page-heading">
            <div className="eyebrow">
              {member?.scope === "buyer"
                ? "SUPPLIER RELATIONSHIPS"
                : "CUSTOMER RELATIONSHIPS"}
            </div>
            <h1>People behind the terms.</h1>
            <p>A shared view of the organizations you work with.</p>
          </div>
          <div className="relationship-grid">
            {orgs.map((org) => {
              const linked = cases.filter(
                (r) => r.supplier_org_id === org || r.buyer_org_id === org,
              );
              return (
                <button
                  className="relationship-card"
                  key={org}
                  onClick={() => {
                    setSearch(org);
                    setStatusFilter("all");
                    setSelected(null);
                    go("requisitions");
                  }}
                >
                  <div className="org-avatar">
                    {org.slice(0, 1).toUpperCase()}
                  </div>
                  <span className="mini-label">
                    {member?.scope === "buyer" ? "Supplier" : "Customer"}
                  </span>
                  <h2>{org.replaceAll("-", " ")}</h2>
                  <p>
                    {linked.length} shared{" "}
                    {linked.length === 1 ? "requisition" : "requisitions"}
                  </p>
                  <div className="relationship-footer">
                    <span>View conversations</span>
                    <ArrowUpRight size={15} />
                  </div>
                </button>
              );
            })}
          </div>
          {!orgs.length && (
            <Empty icon={Users} title="Relationships begin with a requisition">
              <p>
                Linked organizations will appear when a sourcing case is
                created.
              </p>
            </Empty>
          )}
          <div className="gentle-note">
            <Users size={16} />
            <span>
              Relationships are derived from authorized requisitions. External
              SRM and CRM sync is a future connector.
            </span>
          </div>
        </section>
      );
    }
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
                    onClick={() => void openCase(r)}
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
                    Requisition workspace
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
      className={`app ${advisorOpen ? "with-advisor" : ""} ${mobileNav ? "mobile-nav-open" : ""}`}
    >
      <a className="skip-link" href="#workspace-main">
        Skip to workspace
      </a>
      <aside className="sidebar">
        <Brand />
        <div className="workspace-switch">
          <div className="workspace-initial">{member.name.slice(0, 1)}</div>
          <div>
            <span>{workspace.name}</span>
            <small>Your workspace</small>
          </div>
          <ChevronDown size={13} />
          <label className="sr-only" htmlFor="workspace-select">
            Choose your workspace
          </label>
          <select
            id="workspace-select"
            value={workspace.id}
            disabled={busy}
            onChange={(event) => {
              const next = workspaces.find((w) => w.id === event.target.value);
              const space =
                next?.spaces.find((m) => m.scope === member.scope) ??
                next?.spaces[0];
              if (space) onChangeSpace(space.key);
            }}
          >
            {workspaces.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
        </div>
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
          <small>Conversations, briefs and drafts, ready when you are.</small>
        </div>
        {connected && (
          <button className="new-conversation" onClick={() => go("chat")}>
            <Plus size={16} />
            Open conversation
          </button>
        )}
        <nav aria-label="Main navigation">
          {navItems
            .filter((item) => connected || item.id === "home")
            .map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                className={`nav-item ${page === id ? "active" : ""}`}
                onClick={() => {
                  if (id === "requisitions") setSelected(null);
                  go(id);
                }}
              >
                <Icon size={17} />
                <span>{label}</span>
                {id === "requisitions" && ready.length > 0 && (
                  <small>{ready.length}</small>
                )}
              </button>
            ))}
        </nav>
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
            <div>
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
              onClick={() => setMobileNav(!mobileNav)}
            >
              <Menu size={18} />
            </button>
            <span className="breadcrumb">
              Workplace<span>/</span>
              <b>
                {selected && page === "requisitions"
                  ? "Requisition"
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
            {connected && (
              <button
                className={`advisor-toggle ${advisorOpen ? "active" : ""}`}
                aria-label="Toggle Advisor"
                aria-expanded={advisorOpen}
                onClick={() => setAdvisorOpen(!advisorOpen)}
              >
                <PanelRight size={16} />
                <span>Advisor</span>
              </button>
            )}
          </div>
        </header>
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
      {connected && advisorOpen && (
        <aside className="advisor">
          <div className="advisor-heading">
            <div className="advisor-icon">
              <Sparkles size={18} />
            </div>
            <div>
              <h2>Advisor</h2>
              <small>{sample ? "Guided sample" : "Authorized context"}</small>
            </div>
            <button
              className="icon-button"
              aria-label="Close Advisor"
              onClick={() => setAdvisorOpen(false)}
            >
              <X size={16} />
            </button>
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
                {selected ? "Requisition context" : "Workspace context"}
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
      {modal === "create" && (
        <Modal
          title="Start with a clear ask."
          subtitle="Keep your private priorities separate from the opening position."
          onClose={() => {
            if (!busy) setModal(null);
          }}
        >
          <form onSubmit={submit} className="editor-form">
            <div className="form-two">
              <label>
                Part or reference
                <input
                  value={create.part_number}
                  onChange={(e) =>
                    setCreate({ ...create, part_number: e.target.value })
                  }
                  placeholder="e.g. PCB-5410"
                  maxLength={200}
                />
              </label>
              <label>
                Maximum rounds
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={create.max_rounds}
                  onChange={(e) =>
                    setCreate({ ...create, max_rounds: Number(e.target.value) })
                  }
                  required
                />
              </label>
            </div>
            <label>
              Supplier organization ID
              <input
                value={create.supplier_org_id}
                onChange={(e) =>
                  setCreate({ ...create, supplier_org_id: e.target.value })
                }
                placeholder="Your supplier’s organization ID"
                maxLength={100}
                required
              />
            </label>
            <label>
              Item specification
              <textarea
                rows={2}
                value={create.item_specification}
                onChange={(e) =>
                  setCreate({ ...create, item_specification: e.target.value })
                }
                placeholder="Scope, demand and delivery requirements"
                maxLength={10000}
              />
            </label>
            <label>
              <span>
                Private buyer mandate <ShieldCheck size={13} />
              </span>
              <textarea
                rows={4}
                value={create.buyer_mandate}
                onChange={(e) =>
                  setCreate({ ...create, buyer_mandate: e.target.value })
                }
                placeholder="Your limits, priorities, fallback and financial constraints"
                maxLength={30000}
                required
              />
              {connected && (
                <small>
                  Sent to the negotiation service. Not shared as the opening
                  ask.
                </small>
              )}
            </label>
            <label>
              Shared opening ask
              <textarea
                rows={3}
                value={create.buyer_opening_ask}
                onChange={(e) =>
                  setCreate({ ...create, buyer_opening_ask: e.target.value })
                }
                placeholder="The position you want the supplier to see"
                maxLength={30000}
              />
            </label>
            {connected && (
              <div className="form-notice">
                {sample
                  ? "Sample creation stays in this browser. Negotiation credit costs are illustrative."
                  : "Submitting opens a real requisition for the named supplier organization."}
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
                  {busy ? (
                    <LoaderCircle size={16} className="spin" />
                  ) : (
                    <Plus size={16} />
                  )}
                  Submit requisition
                </button>
              )}
            </div>
          </form>
        </Modal>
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
              <Badge status={selected.status} />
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
