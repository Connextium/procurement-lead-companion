import { useEffect, useMemo, useState, type ReactNode } from "react";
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
  Sparkles,
  Users,
  Wallet,
  X,
} from "lucide-react";
import Brand from "./Brand";
import Workplace from "./App";
import { createLiveAdapter } from "./api";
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
import type { Session } from "./types";
import "./entry.css";

const demoBuild = import.meta.env.VITE_SAMPLE_MODE === "true";
const signedOut: Session = {
  user: null,
  memberships: [],
  google_enabled: false,
  advisor_enabled: false,
  billing_enabled: false,
};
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
  const demoAdapter = useMemo(() => createSampleAdapter(), []),
    liveAdapter = useMemo(() => createLiveAdapter(), []);
  const [route, setRoute] = useState(() => readRoute(location.hash));
  const [demoAuth, setDemoAuth] = useState<DemoSession | null>(() =>
    readDemoSession(sessionStorage),
  );
  const [demoSession, setDemoSession] = useState<Session | null>(null),
    [liveSession, setLiveSession] = useState<Session>(signedOut);
  const [loading, setLoading] = useState(!demoBuild || !!demoAuth),
    [signingIn, setSigningIn] = useState(false),
    [error, setError] = useState("");
  const [memberKey, setMemberKey] = useState(demoAuth?.memberKey ?? "");
  const session = demoAuth ? demoSession : liveSession;
  const adapter = demoAuth ? demoAdapter : liveAdapter;
  const member = session?.memberships.find((m) => m.key === memberKey);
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
  useEffect(() => {
    const update = () => {
      setRoute(readRoute(location.hash));
      setError("");
    };
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  useEffect(() => {
    let active = true;
    if (demoAuth) {
      setLoading(true);
      demoAdapter
        .session()
        .then((s) => {
          if (active) setDemoSession(s);
        })
        .catch((e) => active && setError(e.message))
        .finally(() => active && setLoading(false));
    } else if (!demoBuild) {
      setLoading(true);
      liveAdapter
        .session()
        .then((s) => {
          if (!active) return;
          setLiveSession(s);
          if (s.user && !location.hash) navigate("/workspaces");
        })
        .catch((e) => active && setError(e.message))
        .finally(() => active && setLoading(false));
    } else {
      setLoading(false);
      setDemoSession(null);
    }
    return () => {
      active = false;
    };
  }, [demoAuth?.startedAt, demoAdapter, liveAdapter]);
  useEffect(() => {
    if (loading) return;
    if (
      (route.kind === "workplace" || route.kind === "workspaces") &&
      !signedIn
    ) {
      location.replace("#/login");
    } else if (route.kind === "workplace" && !member)
      location.replace("#/workspaces");
  }, [loading, route, signedIn, member]);
  async function simulateLogin() {
    if (signingIn) return;
    setSigningIn(true);
    setError("");
    try {
      await new Promise((resolve) => setTimeout(resolve, 650));
      const result = await demoAdapter.session();
      const state: DemoSession = { version: 1, startedAt: Date.now() };
      saveDemoSession(sessionStorage, state);
      setDemoSession(result);
      setDemoAuth(state);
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
    if (demoAuth) {
      const state = { ...demoAuth, memberKey: key };
      saveDemoSession(sessionStorage, state);
      setDemoAuth(state);
    }
    navigate(`/app/${spaceStore.read(next).page}`);
  }
  async function signOut() {
    if (demoAuth) {
      clearDemoSession(sessionStorage);
      setDemoAuth(null);
      setDemoSession(null);
    } else {
      await liveAdapter.logout();
      setLiveSession(signedOut);
    }
    spaceStore.clearMemory();
    setMemberKey("");
    navigate("/login");
  }
  const openWorkplace = () => navigate(signedIn ? "/workspaces" : "/login");
  if (stage === "workplace" && signedIn && member && session) {
    return (
      <Workplace
        key={privateSpaceKey(session.user!.id, member)}
        adapter={adapter}
        session={session}
        member={member}
        initialState={spaceStore.read(member)}
        onSaveState={(snapshot) => spaceStore.write(member, snapshot)}
        onChangeSpace={chooseSpace}
        onChooseWorkspace={() => navigate("/workspaces")}
        onSignOut={signOut}
      />
    );
  }
  const heading =
    stage === "login"
      ? "Log in"
      : stage === "workspaces"
        ? "Your workplaces"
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
      (route.kind === "workplace" || route.kind === "workspaces") ? (
        <div className="entry-loading">
          <LoaderCircle size={22} className="spin" />
          Opening your workplace…
        </div>
      ) : stage === "login" ? (
        <Login
          demoBuild={demoBuild}
          googleEnabled={liveSession.google_enabled}
          signedIn={signedIn}
          busy={signingIn}
          onDemo={() => void simulateLogin()}
          onOpen={() => navigate("/workspaces")}
          error={error}
        />
      ) : stage === "workspaces" && session ? (
        <WorkspaceChooser
          session={session}
          current={memberKey}
          onChoose={chooseSpace}
          onSignOut={() => void signOut().catch((e) => setError(e.message))}
          error={error}
        />
      ) : stage === "how" ? (
        <HowItWorks onOpen={openWorkplace} />
      ) : stage === "plans" ? (
        <Plans onOpen={openWorkplace} />
      ) : (
        <Landing onOpen={openWorkplace} />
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
          onClick={() => navigate("/")}
        >
          <Brand />
        </button>
        <div className="entry-sidebar-intro">
          A little company.
          <br />A clearer working day.
        </div>
        <nav aria-label="Website navigation">
          {[
            { id: "landing", path: "/", name: "Overview", icon: Home },
            {
              id: "how",
              path: "/how-it-works",
              name: "How it works",
              icon: BookOpen,
            },
            { id: "plans", path: "/plans", name: "Plans", icon: Wallet },
          ].map(({ id, path, name, icon: Icon }) => (
            <button
              key={id}
              className={`nav-item ${route === id ? "active" : ""}`}
              onClick={() => navigate(path)}
            >
              <Icon size={17} />
              {name}
            </button>
          ))}
        </nav>
        <div className="entry-sidebar-bottom">
          <div className="entry-sidebar-note">
            <ShieldCheck size={17} />
            <p>
              One account.
              <br />
              Your own private spaces.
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
              Work Companion <i>/</i> <b>{heading}</b>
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

function Landing({ onOpen }: { onOpen: () => void }) {
  return (
    <>
      <section className="entry-hero">
        <div className="entry-eyebrow">A LITTLE SPACE FOR THE WORK AHEAD</div>
        <h1>
          Good work.
          <br />
          <span>A little more together.</span>
        </h1>
        <p>
          Work through sourcing, supplier conversations and the decisions that
          follow, with a companion alongside you.
        </p>
        <div className="entry-hero-actions">
          <button className="primary-button" onClick={onOpen}>
            Open your workplace
          </button>
          <button
            className="soft-button"
            onClick={() => navigate("/how-it-works")}
          >
            Take a closer look
          </button>
        </div>
        <p className="entry-caption">
          Explore the complete journey with a simulated sign-in.
        </p>
      </section>
      <section className="landing-workspace-card">
        <div className="landing-preview-heading">
          <div>
            <span className="entry-eyebrow">A GLIMPSE OF YOUR WORKPLACE</span>
            <h2>A clearer next step.</h2>
          </div>
          <span className="preview-pill">Illustrative demo</span>
        </div>
        <div className="landing-workspace-preview">
          <div className="landing-task">
            <div className="task-meta">
              <span>
                <Layers size={15} />
                Acme Electronics
              </span>
              <b>Buyer space</b>
            </div>
            <h3>
              Before you agree,
              <br />
              <span>look a little closer.</span>
            </h3>
            <div className="preview-case">
              <div>
                <FileText size={20} />
                <strong>PCB-5410</strong>
                <span>Proposed agreement</span>
              </div>
              <p>
                Price. Delivery. Payment terms.
                <br />
                The details belong in the same conversation.
              </p>
              <div>
                <span className="preview-state">
                  <CheckCircle2 size={14} />
                  Ready for review
                </span>
                <button className="text-button" onClick={onOpen}>
                  Explore this workplace
                </button>
              </div>
            </div>
          </div>
          <div className="landing-advisor">
            <div>
              <Sparkles size={19} />
              <strong>Advisor</strong>
            </div>
            <p>
              A second perspective,
              <br />
              <span>when it matters.</span>
            </p>
            <blockquote>
              What assumptions should I review before approving these terms?
            </blockquote>
            <div className="illustrative-answer">
              <ShieldCheck size={16} />
              <span>
                Read the shared proposal alongside your private brief. Check
                freight, lead time and the cost of holding inventory.
              </span>
            </div>
            <small>Illustrative guidance. Decisions stay with you.</small>
          </div>
        </div>
      </section>
      <section className="landing-spaces">
        <div>
          <span className="entry-eyebrow">YOUR ORGANIZATION. YOUR SPACES.</span>
          <h2>
            A place for
            <br />
            <span>each perspective.</span>
          </h2>
          <p>
            One organization can buy from one partner and supply another. Keep
            each side’s work in its own private space.
          </p>
        </div>
        <div className="landing-space-example">
          <div>
            <div className="org-avatar">A</div>
            <span>
              Acme Electronics<small>One workspace</small>
            </span>
          </div>
          <div className="landing-space-pair">
            <div>
              <ShoppingBag size={20} />
              <strong>Buyer space</strong>
              <p>Demand, sourcing priorities and buying decisions.</p>
              <small>
                <ShieldCheck size={12} />
                Private context
              </small>
            </div>
            <div>
              <BriefcaseBusiness size={20} />
              <strong>Supplier space</strong>
              <p>Quotes, commercial limits and customer conversations.</p>
              <small>
                <ShieldCheck size={12} />
                Private context
              </small>
            </div>
          </div>
          <p className="space-preservation">
            <Check size={14} />
            Switch spaces. Pick up your own conversation.
          </p>
        </div>
      </section>
      <section className="landing-start">
        <div>
          <span className="entry-eyebrow">WHEN YOU’RE READY</span>
          <h2>Bring your next question.</h2>
          <p>A calm place to make a start.</p>
        </div>
        <button className="primary-button" onClick={onOpen}>
          Start with Work Companion
        </button>
      </section>
    </>
  );
}

function Login({
  demoBuild,
  googleEnabled,
  signedIn,
  busy,
  onDemo,
  onOpen,
  error,
}: {
  demoBuild: boolean;
  googleEnabled: boolean;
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
          Sign in once. Open your workspace.
          <br />
          Choose the private space for the work in front of you.
        </p>
        <div className="login-space-note">
          <div className="login-space-symbol">
            <ShoppingBag size={19} />
            <span />
            <BriefcaseBusiness size={19} />
          </div>
          <p>
            Buyer and Supplier are spaces within your workspace. Your identity
            stays the same.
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
              disabled={busy || (!demoBuild && !googleEnabled)}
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
                  {googleEnabled
                    ? "Your organization assigns access after sign-in."
                    : "Google sign-in is awaiting provider configuration."}
                </p>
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
        {error && (
          <div className="error-banner" role="alert">
            {error}
          </div>
        )}
        <div className="login-next">
          <span>
            <Check size={14} />
            Choose a workspace
          </span>
          <span>
            <Check size={14} />
            Open a private space
          </span>
          <span>
            <Check size={14} />
            Start your work
          </span>
        </div>
        <p className="login-footnote">
          This preview uses synthetic records and does not contact suppliers or
          collect payments.
        </p>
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
}: {
  session: Session;
  current: string;
  onChoose: (key: string) => void;
  onSignOut: () => void;
  error: string;
}) {
  const spaces = ownedWorkspaces(session.memberships);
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
            Open a workspace, then settle into your Buyer or Supplier space.
            <br />
            Each space keeps its own conversations, documents and drafts.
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
      <div className="owned-workspaces">
        {spaces.map((workspace) => (
          <article className="owned-workspace" key={workspace.id}>
            <div className="owned-workspace-heading">
              <div className="org-avatar">{workspace.name.slice(0, 1)}</div>
              <div>
                <h2>{workspace.name}</h2>
                <p>Workspace · {workspace.orgId}</p>
              </div>
              <span className="workspace-access-tag">Your access</span>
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
                    {space.scope === "buyer" ? "Buyer space" : "Supplier space"}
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
          </article>
        ))}
      </div>
      {!spaces.length && (
        <div className="entry-empty">
          <ShieldCheck size={28} />
          <h2>Your workspace access is pending.</h2>
          <p>
            An administrator needs to assign your account to a workspace and its
            permitted private spaces.
          </p>
        </div>
      )}
      <div className="chooser-footnote">
        <ShieldCheck size={17} />
        <p>
          Your access controls which spaces appear. Switching spaces preserves
          their private work; shared records remain available to their
          authorized parties.
        </p>
      </div>
    </section>
  );
}

function HowItWorks({ onOpen }: { onOpen: () => void }) {
  return (
    <section className="entry-explainer">
      <span className="entry-eyebrow">A SIMPLE WAY INTO YOUR WORKDAY</span>
      <h1>
        One account.
        <br />
        <span>Room for every perspective.</span>
      </h1>
      <p className="entry-lead">
        Your identity connects you to workspaces. The space you open sets the
        context for your work.
      </p>
      <div className="entry-steps">
        {[
          {
            icon: LogIn,
            title: "Come as yourself.",
            text: "Sign in once, then see the workspaces assigned to your account. The preview uses a clearly labeled demo session.",
          },
          {
            icon: Layers,
            title: "Choose your workspace.",
            text: "Open the organization workspace you want to work in. Access comes from your membership.",
          },
          {
            icon: ShieldCheck,
            title: "Open your private space.",
            text: "Buyer and Supplier spaces have separate conversations, documents and drafts. Switch and return without losing the work you left there.",
          },
        ].map(({ icon: Icon, title, text }) => (
          <article key={title}>
            <div>
              <Icon size={23} />
            </div>
            <h2>{title}</h2>
            <p>{text}</p>
          </article>
        ))}
      </div>
      <section className="entry-shared-records">
        <div>
          <Users size={25} />
          <h2>
            The conversation you share.
            <br />
            <span>The priorities you keep.</span>
          </h2>
        </div>
        <p>
          Opening asks, quotes and draft agreements can be shared with the
          parties involved. Private mandates and briefs stay with the relevant
          party. Advisor helps you interpret the information available in your
          active space.
        </p>
      </section>
      <button className="primary-button" onClick={onOpen}>
        Find your workplace
      </button>
    </section>
  );
}

function Plans({ onOpen }: { onOpen: () => void }) {
  const [yearly, setYearly] = useState(false);
  return (
    <section className="entry-plans">
      <span className="entry-eyebrow">ROOM FOR THE WORK AHEAD</span>
      <div className="chooser-heading">
        <div>
          <h1>
            A little room.
            <br />
            <span>At your own pace.</span>
          </h1>
          <p>
            A preview of how subscription allowances and credits could work.
          </p>
        </div>
        <div className="billing-toggle">
          <button
            className={!yearly ? "active" : ""}
            onClick={() => setYearly(false)}
          >
            Monthly
          </button>
          <button
            className={yearly ? "active" : ""}
            onClick={() => setYearly(true)}
          >
            Yearly
          </button>
        </div>
      </div>
      <div className="entry-plan-grid">
        {[
          {
            name: "Explore",
            credits: "100",
            text: "For your first sourcing conversations.",
          },
          {
            name: "Studio",
            credits: "750",
            text: "A regular place for considered decisions.",
          },
          {
            name: "Team",
            credits: "2,500",
            text: "For shared work across your organization.",
          },
        ].map((plan, index) => (
          <article
            key={plan.name}
            className={index === 1 ? "suggested-plan" : ""}
          >
            <span className="entry-eyebrow">PROPOSED PLAN</span>
            <h2>{plan.name}</h2>
            <p>{plan.text}</p>
            <strong>
              {plan.credits}
              <small>
                credits / {yearly ? "month, billed yearly" : "month"}
              </small>
            </strong>
            <ul>
              <li>
                <Check size={15} />
                Your authorized workspaces
              </li>
              <li>
                <Check size={15} />
                Private Buyer and Supplier spaces
              </li>
              <li>
                <Check size={15} />
                Advisor and document review
              </li>
            </ul>
            <button
              className={index === 1 ? "primary-button" : "soft-button"}
              onClick={onOpen}
            >
              Explore the workplace
            </button>
          </article>
        ))}
      </div>
      <div className="entry-plan-note">
        <Wallet size={22} />
        <p>
          <strong>Prices and payments come later.</strong>These allowances are
          proposals. Renewal, credit expiry, top-ups and payment processing are
          awaiting setup. The preview does not collect payments.
        </p>
      </div>
    </section>
  );
}
