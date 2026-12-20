import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  BookOpen,
  BriefcaseBusiness,
  Check,
  CheckCircle2,
  ChevronDown,
  FileText,
  Home,
  Layers,
  LoaderCircle,
  LogIn,
  Menu,
  MessageSquare,
  ShieldCheck,
  ShoppingBag,
  SlidersHorizontal,
  Sparkles,
  Users,
  Wallet,
  X,
} from "lucide-react";
import Brand from "./Brand";
import Workplace, { type AdvisorLayout, type WorkplaceProps } from "./App";
import PrivateWorkplace, {
  PrivatePersistenceUnavailable,
  type NavigationGuard,
} from "./PrivateWorkplace";
import { SettingsPage } from "./OrganizationIntegrations";
import { createLiveAdapter, signedOutSession } from "./api";
import { createSampleAdapter } from "./sample";
import {
  clearDemoSession,
  readDemoSession,
  saveDemoSession,
  type DemoSession,
  type StoragePort,
} from "./demo-session";
import { createPrivateSpaceStore } from "./private-space";
import {
  entryStage,
  ownedWorkspaces,
  privateSpaceKey,
  readRoute,
  type EntryRoute,
} from "./workspaces";
import type { Adapter, Session, WorkspaceActions } from "./types";
import WorkspaceManagement, { type WorkspaceTask } from "./WorkspaceManagement";
import MarketingPage, {
  marketingSections,
  marketingSectionForRoute,
  openMarketingSection,
  type MarketingSection,
} from "./Marketing";
import "./entry.css";
import "./marketing.css";

const standaloneDemo = import.meta.env.VITE_SAMPLE_MODE === "true";
type ActiveDemoSession = {
  auth: DemoSession;
  adapter: Adapter;
  session: Session;
};

async function loadDemoSession(auth: DemoSession): Promise<ActiveDemoSession> {
  const adapter = createSampleAdapter();
  return { auth, adapter, session: await adapter.session() };
}

function storage(name: "localStorage" | "sessionStorage"): StoragePort | null {
  try {
    return window[name];
  } catch {
    return null;
  }
}
function navigate(path: string) {
  location.hash = path;
  window.scrollTo({ top: 0, behavior: "instant" });
}
function GoogleIcon() {
  return (
    <svg className="google-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M21.6 12.23c0-.71-.06-1.39-.18-2.05H12v3.88h5.38a4.6 4.6 0 01-2 3.02v2.51h3.24c1.9-1.75 2.98-4.32 2.98-7.36Z"
        fill="#4285F4"
      />
      <path
        d="M12 22c2.7 0 4.97-.9 6.62-2.41l-3.24-2.51c-.9.6-2.04.96-3.38.96-2.6 0-4.8-1.76-5.58-4.13H3.08v2.59A10 10 0 0012 22Z"
        fill="#34A853"
      />
      <path
        d="M6.42 13.91a6 6 0 010-3.82V7.5H3.08a10 10 0 000 9l3.34-2.59Z"
        fill="#FBBC05"
      />
      <path
        d="M12 5.96c1.47 0 2.79.5 3.83 1.51l2.87-2.87A9.6 9.6 0 0012 2a10 10 0 00-8.92 5.5l3.34 2.59C7.2 7.72 9.4 5.96 12 5.96Z"
        fill="#EA4335"
      />
    </svg>
  );
}

export default function Entry() {
  const sessionStorage = useMemo(() => storage("sessionStorage"), []);
  const liveAdapter = useMemo(() => createLiveAdapter({ standaloneDemo }), []);
  const [route, setRoute] = useState(() => readRoute(location.hash));
  const [demoSession, setDemoSession] = useState<ActiveDemoSession | null>(
      null,
    ),
    [liveSession, setLiveSession] = useState<Session>(signedOutSession);
  const [loading, setLoading] = useState(true),
    [signingIn, setSigningIn] = useState(false),
    [error, setError] = useState(() =>
      new URLSearchParams(location.search).get("auth") === "failed"
        ? "Google sign-in could not be completed. Please try again."
        : "",
    );
  const [memberKey, setMemberKey] = useState("");
  const [logoutPending, setLogoutPending] = useState(false);
  const navigationGuard = useRef<NavigationGuard>(null);
  const persistenceModes = useRef(
    new Map<string, "disabled" | "available" | "unavailable">(),
  );
  const lastHash = useRef(location.hash);
  const registerNavigationGuard = useCallback((guard: NavigationGuard) => {
    navigationGuard.current = guard;
  }, []);
  const [advisorPreference, setAdvisorPreference] = useState<{
    userId: string;
    layout: AdvisorLayout;
  } | null>(null);
  const demoEnabled = liveSession.demo_enabled === true;
  const demoBuild = standaloneDemo && demoEnabled;
  const demo = demoEnabled ? demoSession : null;
  const session = demo?.session ?? (demoBuild ? signedOutSession : liveSession);
  const adapter = demo?.adapter ?? liveAdapter;
  const selectedMember = session?.memberships.find((m) => m.key === memberKey);
  const member = useMemo(
    () => selectedMember,
    [JSON.stringify(selectedMember)],
  );
  const signedIn = !!session?.user;
  const stage = entryStage(route, signedIn, !!member);
  const spaceStore = useMemo(
    () =>
      createPrivateSpaceStore(
        session?.user?.id ?? "signed-out",
        adapter.sample ? storage("localStorage") : null,
      ),
    [session?.user?.id, adapter.sample],
  );
  useEffect(() => () => spaceStore.clearMemory(), [spaceStore]);
  useEffect(() => {
    spaceStore.retain(session.memberships);
  }, [spaceStore, session.memberships]);
  useEffect(() => {
    const url = new URL(location.href);
    if (url.searchParams.get("auth") === "failed") {
      url.searchParams.delete("auth");
      history.replaceState(history.state, "", url);
    }
    const update = () => {
      if (
        navigationGuard.current &&
        readRoute(location.hash).kind !== "workplace"
      ) {
        const destination = location.hash;
        window.history.replaceState(window.history.state, "", lastHash.current);
        navigationGuard.current(() => {
          navigationGuard.current = null;
          navigate(destination.replace(/^#/, ""));
        });
        return;
      }
      lastHash.current = location.hash;
      setRoute(readRoute(location.hash));
      setError("");
    };
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  useEffect(() => {
    let active = true;
    async function loadSession() {
      const live = await liveAdapter.session();
      if (!active) return;
      const demoAllowed = live.demo_enabled === true;
      const saved = demoAllowed ? readDemoSession(sessionStorage) : null;
      if (saved) {
        const demo = await loadDemoSession(saved);
        if (!active) return;
        setDemoSession(demo);
        setMemberKey(saved.memberKey ?? "");
      }
      if (!demoAllowed) clearDemoSession(sessionStorage);
      setLiveSession(live);
      if (
        !saved &&
        !(standaloneDemo && demoAllowed) &&
        live.user &&
        !location.hash
      )
        navigate("/workspaces");
    }
    void loadSession()
      .catch((e) => active && setError(e.message))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [liveAdapter, sessionStorage]);
  useEffect(() => {
    if (loading) return;
    if (
      ["workplace", "workspaces", "settings"].includes(route.kind) &&
      !signedIn
    ) {
      location.replace("#/login");
    } else if (route.kind === "workplace" && !member)
      location.replace("#/workspaces");
  }, [loading, route, signedIn, member]);
  async function simulateLogin() {
    if (!demoEnabled || signingIn) return;
    setSigningIn(true);
    setError("");
    try {
      await new Promise((resolve) => setTimeout(resolve, 650));
      const state: DemoSession = { version: 1, startedAt: Date.now() };
      const result = await loadDemoSession(state);
      saveDemoSession(sessionStorage, state);
      setDemoSession(result);
      setMemberKey("");
      navigate("/workspaces");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSigningIn(false);
    }
  }
  function chooseSpace(key: string) {
    const next = session?.memberships.find((m) => m.key === key);
    if (!next) {
      setError("This private space is not assigned to your account.");
      return;
    }
    setMemberKey(key);
    if (demo) {
      const auth = { ...demo.auth, memberKey: key };
      saveDemoSession(sessionStorage, auth);
      setDemoSession({ ...demo, auth });
    }
    navigate(
      `/app/${!adapter.sample && session.private_persistence?.status === "available" ? "home" : spaceStore.read(next).page}`,
    );
  }
  const refreshLiveSession = useCallback(async () => {
    const userId = liveSession.user?.id;
    const next = await liveAdapter.session();
    setLiveSession((previous) =>
      previous.user?.id === userId ? next : previous,
    );
  }, [liveAdapter, liveSession.user?.id]);
  useEffect(() => {
    if (demo || !liveSession.user) return;
    const refresh = () => {
      if (!document.hidden) void refreshLiveSession().catch(() => {});
    };
    window.addEventListener("focus", refresh);
    const timer = window.setInterval(refresh, 60000);
    return () => {
      window.removeEventListener("focus", refresh);
      window.clearInterval(timer);
    };
  }, [demo, liveSession.user?.id, refreshLiveSession]);
  async function signOut() {
    navigationGuard.current = null;
    persistenceModes.current.clear();
    spaceStore.clearMemory();
    setAdvisorPreference(null);
    setMemberKey("");
    if (demo) {
      clearDemoSession(sessionStorage);
      setDemoSession(null);
    } else {
      setLiveSession((previous) => ({
        ...previous,
        user: null,
        memberships: [],
      }));
    }
    navigate("/login");
    if (!demo) {
      setLogoutPending(true);
      try {
        await liveAdapter.logout();
        setLogoutPending(false);
      } catch {
        setError(
          "Your private work is closed, but server sign-out could not be confirmed. Retry signing out before sharing this device.",
        );
      }
    }
  }
  const openWorkplace = () => navigate(signedIn ? "/workspaces" : "/login");
  useEffect(() => {
    if (!["landing", "how", "plans"].includes(stage)) return;
    const frame = requestAnimationFrame(() =>
      openMarketingSection(marketingSectionForRoute(stage), false),
    );
    return () => cancelAnimationFrame(frame);
  }, [stage]);
  if (stage === "workplace" && signedIn && member && session) {
    const userId = session.user!.id;
    const workplace: WorkplaceProps = {
      adapter,
      session,
      member,
      advisorLayout:
        advisorPreference?.userId === userId
          ? advisorPreference.layout
          : "docked",
      onAdvisorLayoutChange: (layout) =>
        setAdvisorPreference({ userId, layout }),
      initialState: spaceStore.read(member),
      onSaveState: (snapshot) => spaceStore.write(member, snapshot),
      onChangeSpace: chooseSpace,
      onChooseWorkspace: () => navigate("/workspaces"),
      onSignOut: signOut,
      settingsActions: !demo ? liveAdapter.integrationActions : undefined,
      onSettingsRefresh: refreshLiveSession,
    };
    const identity = privateSpaceKey(userId, member);
    const offeredMode = session.private_persistence?.status ?? "disabled";
    if (
      !persistenceModes.current.has(identity) ||
      persistenceModes.current.get(identity) === "unavailable"
    )
      persistenceModes.current.set(identity, offeredMode);
    const mode = persistenceModes.current.get(identity);
    if (!adapter.sample && mode === "unavailable")
      return (
        <PrivatePersistenceUnavailable
          onRetry={refreshLiveSession}
          onBack={workplace.onChooseWorkspace}
          onSignOut={signOut}
        />
      );
    if (!adapter.sample && mode === "available")
      return (
        <PrivateWorkplace
          {...workplace}
          key={identity}
          onNavigationGuard={registerNavigationGuard}
        />
      );
    return (
      <Workplace
        {...workplace}
        key={identity}
        privateStatus={
          !adapter.sample ? (
            <div className="private-save-status">
              <span>
                <ShieldCheck size={14} />
                <strong>Session only</strong>
                <span>
                  {offeredMode === "available"
                    ? "This tab remains in session mode. Reload opens saved private work; session drafts are not imported automatically."
                    : "Private saving is not enabled for this deployment."}
                </span>
              </span>
            </div>
          ) : undefined
        }
      />
    );
  }
  const heading =
    stage === "login"
      ? "Log in"
      : stage === "settings"
        ? "Settings"
        : stage === "workspaces"
          ? "Your work"
          : stage === "how"
            ? "How it works"
            : stage === "plans"
              ? "Plans"
              : "Overview";
  return (
    <PublicLayout
      route={stage}
      heading={heading}
      signedIn={signedIn}
      onOpen={openWorkplace}
    >
      {loading &&
      ["workplace", "workspaces", "settings"].includes(route.kind) ? (
        <div className="entry-loading">
          <LoaderCircle size={22} className="spin" />
          Opening your workplace…
        </div>
      ) : stage === "login" ? (
        <>
          <Login
            demoBuild={demoBuild}
            demoEnabled={demoEnabled}
            googleEnabled={liveSession.google_enabled}
            checkingSession={loading}
            signedIn={signedIn}
            busy={signingIn}
            onDemo={() => void simulateLogin()}
            onOpen={() => navigate("/workspaces")}
            error={error}
          />
          {logoutPending && (
            <button className="soft-button" onClick={() => void signOut()}>
              Retry sign out
            </button>
          )}
        </>
      ) : stage === "settings" && session?.user ? (
        demo ? (
          <section className="settings-page">
            <h1>Settings</h1>
            <p>Sign in with your account to manage organization connections.</p>
          </section>
        ) : (
          <SettingsPage
            key={route.kind === "settings" ? route.organizationId : "settings"}
            organizations={
              session.workspace_directory?.organizations.filter(
                (org) => org.can_manage,
              ) ?? []
            }
            initialOrganization={
              route.kind === "settings" ? route.organizationId : undefined
            }
            actions={liveAdapter.integrationActions}
            onRefresh={refreshLiveSession}
          />
        )
      ) : stage === "workspaces" && session ? (
        <WorkspaceChooser
          session={session}
          current={memberKey}
          onOpenSettings={(id) =>
            navigate(`/settings?organization=${encodeURIComponent(id)}`)
          }
          onChoose={chooseSpace}
          onSignOut={() => void signOut().catch((e) => setError(e.message))}
          error={error}
          management={
            demo
              ? undefined
              : {
                  actions: liveAdapter.workspaceActions,
                  refresh: refreshLiveSession,
                }
          }
        />
      ) : (
        <MarketingPage onOpen={openWorkplace} />
      )}
    </PublicLayout>
  );
}

function PublicLayout({
  children,
  route,
  heading,
  signedIn,
  onOpen,
}: {
  children: ReactNode;
  route: EntryRoute["kind"];
  heading: string;
  signedIn: boolean;
  onOpen: () => void;
}) {
  const [menu, setMenu] = useState(false);
  const [activeSection, setActiveSection] = useState<MarketingSection>(() =>
    marketingSectionForRoute(route),
  );
  const marketingView = ["landing", "how", "plans"].includes(route);
  useEffect(() => {
    if (!marketingView) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      let active: MarketingSection = "overview";
      for (const section of marketingSections) {
        const element = document.getElementById(section.id);
        if (element && element.getBoundingClientRect().top <= 150)
          active = section.id;
      }
      if (
        window.scrollY > 0 &&
        window.innerHeight + window.scrollY >=
          document.documentElement.scrollHeight - 4
      )
        active = "plans";
      setActiveSection(active);
    };
    const scroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", scroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", scroll);
      cancelAnimationFrame(frame);
    };
  }, [marketingView]);
  useEffect(() => setMenu(false), [route]);
  return (
    <div className={`entry-shell ${menu ? "entry-menu-open" : ""}`}>
      <a className="skip-link" href="#entry-main">
        Skip to content
      </a>
      <aside className="entry-sidebar">
        <button
          className="entry-brand-button"
          aria-label="Work Companion overview"
          onClick={() => {
            setMenu(false);
            openMarketingSection("overview");
          }}
        >
          <Brand />
        </button>
        <div className="entry-sidebar-intro">
          Procurement, thoughtfully.
          <br />A clearer working day.
        </div>
        <nav aria-label="Website navigation">
          {marketingSections.map(({ id, label }, index) => {
            const Icon = [Home, BookOpen, Wallet][index];
            return (
              <button
                key={id}
                className={`nav-item ${marketingView && activeSection === id ? "active" : ""}`}
                aria-current={
                  marketingView && activeSection === id ? "location" : undefined
                }
                onClick={() => {
                  setMenu(false);
                  setActiveSection(id);
                  openMarketingSection(id);
                }}
              >
                <Icon size={17} />
                {label}
              </button>
            );
          })}
          {signedIn && (
            <>
              <button
                className={`nav-item ${route === "workspaces" ? "active" : ""}`}
                aria-current={route === "workspaces" ? "page" : undefined}
                onClick={() => {
                  setMenu(false);
                  navigate("/workspaces");
                }}
              >
                <Layers size={17} />
                Your work
              </button>
              <button
                className={`nav-item ${route === "settings" ? "active" : ""}`}
                aria-current={route === "settings" ? "page" : undefined}
                onClick={() => {
                  setMenu(false);
                  navigate("/settings");
                }}
              >
                <SlidersHorizontal size={17} />
                Settings
              </button>
            </>
          )}
        </nav>
        <div className="entry-sidebar-bottom">
          <div className="entry-sidebar-note">
            <Sparkles size={17} />
            <p>
              Clearer context.
              <br />
              Better decisions.
            </p>
          </div>
          <button className="primary-button entry-login" onClick={onOpen}>
            <LogIn size={16} />
            {signedIn ? "Your workplace" : "Log in"}
          </button>
          <a
            href="https://procurement-lead.ca/"
            target="_blank"
            rel="noreferrer"
          >
            Procurement Lead AI
          </a>
        </div>
      </aside>
      <div className="entry-content">
        <header className="entry-topbar">
          <div>
            <button
              className="icon-button entry-mobile-menu"
              aria-label="Toggle website navigation"
              aria-expanded={menu}
              onClick={() => setMenu(!menu)}
            >
              {menu ? <X size={18} /> : <Menu size={18} />}
            </button>
            <span>
              Work Companion <i>/</i>{" "}
              <b>
                {marketingView
                  ? marketingSections.find((s) => s.id === activeSection)?.label
                  : heading}
              </b>
            </span>
          </div>
          <span className="entry-preview-label">Preview edition</span>
        </header>
        <main id="entry-main" tabIndex={-1}>
          {children}
        </main>
        <footer className="entry-footer">
          <span>Work Companion</span>
          <span>A Procurement Lead AI workplace.</span>
        </footer>
      </div>
    </div>
  );
}

function Login({
  demoBuild,
  demoEnabled,
  googleEnabled,
  checkingSession,
  signedIn,
  busy,
  onDemo,
  onOpen,
  error,
}: {
  demoBuild: boolean;
  demoEnabled: boolean;
  googleEnabled: boolean;
  checkingSession: boolean;
  signedIn: boolean;
  busy: boolean;
  onDemo: () => void;
  onOpen: () => void;
  error: string;
}) {
  return (
    <section className="entry-login-layout">
      <div className="login-intro">
        <span className="entry-eyebrow">WELCOME TO WORK COMPANION</span>
        <h1>
          A familiar place.
          <br />
          <span>A fresh perspective.</span>
        </h1>
        <p>
          Pick up the work ahead.
          <br />
          Your briefs, conversations and decisions, together.
        </p>
        <div className="login-space-note">
          <div className="login-space-symbol">
            <ShoppingBag size={19} />
            <span />
            <BriefcaseBusiness size={19} />
          </div>
          <p>
            Work with the buying and supplying perspectives your organization
            uses.
          </p>
        </div>
      </div>
      <div className="login-card">
        <div className="login-card-icon">
          <MessageSquare size={25} />
        </div>
        <h2>{signedIn ? "Welcome back." : "Find your workplace."}</h2>
        <p>
          {signedIn
            ? "Your account is ready. Choose where you’d like to work."
            : "A little clarity starts here."}
        </p>
        {signedIn ? (
          <button className="primary-button" onClick={onOpen}>
            Continue to your workplaces
          </button>
        ) : (
          <>
            <button
              className="google-button"
              disabled={
                busy || (!demoBuild && (checkingSession || !googleEnabled))
              }
              onClick={
                demoBuild ? onDemo : () => location.assign("/api/auth/google")
              }
            >
              {busy ? (
                <LoaderCircle className="spin" size={18} />
              ) : (
                <GoogleIcon />
              )}
              {busy ? "Opening your demo session…" : "Continue with Google"}
              {demoBuild && <span className="demo-button-label">Demo</span>}
            </button>
            {demoBuild ? (
              <div className="login-demo-explanation">
                <ShieldCheck size={17} />
                <p>
                  <strong>Simulated sign-in</strong>No Google account or
                  credentials are used. You’ll continue as Avery Chen in a
                  sample workplace.
                </p>
              </div>
            ) : (
              <>
                <p className="login-provider-note">
                  {checkingSession
                    ? "Checking sign-in availability…"
                    : googleEnabled
                      ? "Your organization assigns access after sign-in."
                      : "Google sign-in is currently unavailable."}
                </p>
                {demoEnabled && (
                  <>
                    <div className="login-divider">
                      <span>or explore the preview</span>
                    </div>
                    <button
                      className="soft-button"
                      onClick={onDemo}
                      disabled={busy}
                    >
                      Continue with a demo profile
                    </button>
                  </>
                )}
              </>
            )}
          </>
        )}
        {error && (
          <div className="error-banner" role="alert">
            {error}
          </div>
        )}
        <div className="login-next">
          <span>
            <Check size={14} />
            Find your organization
          </span>
          <span>
            <Check size={14} />
            Choose the work
          </span>
          <span>
            <Check size={14} />
            Start your work
          </span>
        </div>
        {demoBuild && (
          <p className="login-footnote">
            The demo uses sample procurement records.
          </p>
        )}
      </div>
    </section>
  );
}

function WorkspaceChooser({
  session,
  current,
  onChoose,
  onSignOut,
  error,
  management,
  onOpenSettings,
}: {
  session: Session;
  current: string;
  onOpenSettings: (id: string) => void;
  onChoose: (key: string) => void;
  onSignOut: () => void;
  error: string;
  management?: {
    actions: WorkspaceActions;
    refresh: () => Promise<void>;
  };
}) {
  const spaces = ownedWorkspaces(session.memberships);
  const [task, setTask] = useState<WorkspaceTask | null>(null);
  const directory = session.workspace_directory;
  return (
    <section className="workplace-chooser">
      <span className="entry-eyebrow">
        SIGNED IN AS {session.user?.name.toUpperCase()}
      </span>
      <div className="chooser-heading">
        <div>
          <h1>
            Where will you
            <br />
            <span>work today?</span>
          </h1>
          <p>
            Choose the work in front of you.
            <br />
            Your briefs, conversations and drafts will be ready.
          </p>
        </div>
        <button className="text-button" onClick={onSignOut}>
          Sign out
        </button>
      </div>
      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}
      {directory && management && (
        <WorkspaceManagement
          directory={directory}
          actions={management.actions}
          onOpenSettings={onOpenSettings}
          refresh={management.refresh}
          task={task}
          onTask={setTask}
        />
      )}
      <div className="owned-workspaces">
        {spaces.map((workspace) => {
          const space = workspace.spaces[0];
          const managed = space.can_manage !== undefined;
          return (
            <article className="owned-workspace" key={workspace.id}>
              <div className="owned-workspace-heading">
                <div className="org-avatar">{workspace.name.slice(0, 1)}</div>
                <div>
                  <h2>{workspace.name}</h2>
                  <p>
                    {managed
                      ? workspace.orgId
                        ? `Organization · ${space.organization_name}`
                        : "Personal workspace"
                      : `Workspace · ${workspace.orgId}`}
                  </p>
                </div>
                <span className="workspace-access-tag">
                  {managed
                    ? space.can_manage
                      ? "Owner"
                      : "Member"
                    : "Your access"}
                </span>
              </div>
              <div className="owned-spaces">
                {workspace.spaces.map((space) => (
                  <button
                    key={space.key}
                    onClick={() => onChoose(space.key)}
                    className={`owned-space ${space.key === current ? "last-space" : ""}`}
                  >
                    <div>
                      {space.scope === "buyer" ? (
                        <ShoppingBag size={21} />
                      ) : (
                        <BriefcaseBusiness size={21} />
                      )}
                      <ShieldCheck size={13} />
                    </div>
                    <strong>
                      {space.scope === "buyer" ? "Buyer" : "Supplier"}
                    </strong>
                    <span>
                      {space.scope === "buyer"
                        ? "Source, compare and review."
                        : "Quote, negotiate and review."}
                    </span>
                    <small>
                      {space.key === current
                        ? "Continue your work"
                        : "Open private space"}
                    </small>
                  </button>
                ))}
              </div>
              {managed && workspace.orgId && (
                <p className="workspace-share-id">
                  Workspace ID <code>{workspace.id}</code>
                </p>
              )}
              {directory &&
                space.can_manage &&
                (workspace.orgId ||
                  directory.organizations.some(
                    (organization) => organization.can_manage,
                  )) && (
                  <div className="workspace-actions">
                    {workspace.orgId ? (
                      <button
                        type="button"
                        className="soft-button"
                        onClick={() =>
                          setTask({
                            kind: "grant",
                            id: workspace.id,
                            name: workspace.name,
                          })
                        }
                      >
                        Grant access
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="soft-button"
                        onClick={() =>
                          setTask({
                            kind: "anchor",
                            id: workspace.id,
                            name: workspace.name,
                          })
                        }
                      >
                        Attach to organization
                      </button>
                    )}
                  </div>
                )}
            </article>
          );
        })}
      </div>
      {!spaces.length && (
        <div className="entry-empty">
          <ShieldCheck size={28} />
          <h2>
            {directory
              ? "Start with a workspace"
              : "Your workspace access is pending."}
          </h2>
          <p>
            {directory
              ? "Create a personal workspace or request to join an organization using its ID."
              : "An administrator needs to assign your account to a workspace and its permitted private spaces."}
          </p>
        </div>
      )}
      <div className="chooser-footnote">
        <ShieldCheck size={17} />
        <p>
          Your organization’s permissions control access to briefs and shared
          agreements.
        </p>
      </div>
    </section>
  );
}
