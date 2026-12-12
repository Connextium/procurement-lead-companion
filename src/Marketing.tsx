import { useEffect, useId, useRef, useState } from "react";
import {
  Check,
  CheckCircle2,
  FileText,
  Layers,
  Pause,
  Play,
  ShieldCheck,
  Sparkles,
  Wallet,
} from "lucide-react";
import briefImage from "./assets/brief-abstract.webp";
import termsImage from "./assets/terms-light-abstract.webp";
import decisionImage from "./assets/decision-abstract.webp";

export const marketingSections = [
  { id: "overview", path: "/", label: "Overview" },
  { id: "how-it-works", path: "/how-it-works", label: "How it works" },
  { id: "plans", path: "/plans", label: "Plans" },
] as const;
export type MarketingSection = (typeof marketingSections)[number]["id"];
export function marketingSectionForRoute(route: string): MarketingSection {
  return route === "how"
    ? "how-it-works"
    : route === "plans"
      ? "plans"
      : "overview";
}
export function openMarketingSection(
  id: MarketingSection,
  updateHistory = true,
) {
  const target = document.getElementById(id);
  const section = marketingSections.find((section) => section.id === id)!;
  if (!target) {
    location.hash = section.path;
    return;
  }
  if (updateHistory && location.hash !== `#${section.path}`)
    history.pushState(null, "", `#${section.path}`);
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  target.scrollIntoView({
    behavior: reduced ? "instant" : "smooth",
    block: "start",
  });
  if (updateHistory) target.focus({ preventScroll: true });
}

function HeroCurve() {
  const [paused, setPaused] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const paths = useRef<(SVGTextPathElement | null)[]>([]);
  const offset = useRef(0);
  const id = useId().replace(/:/g, "");
  const words = [
    "Sourcing",
    "Supplier conversations",
    "Negotiation",
    "Review",
    "Decisions",
  ];
  const curves = [
    {
      name: "wide",
      viewBox: "0 0 1440 540",
      d: "M 720 -180 C 720 -100 705 8 800 22 C 920 40 895 130 1040 130 C 1185 130 1170 200 1320 190 C 1470 180 1500 330 1660 310",
    },
    {
      name: "small",
      viewBox: "0 0 600 280",
      d: "M 300 -95 C 300 -25 260 30 300 34 C 350 38 323 108 390 104 C 467 100 454 149 532 145 C 610 140 620 240 700 235",
    },
  ];
  useEffect(() => {
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(preference.matches);
    preference.addEventListener("change", update);
    return () => preference.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    if (paused || reducedMotion) return;
    let frame = 0;
    let previous = 0;
    const step = (now: number) => {
      if (previous && document.visibilityState === "visible") {
        offset.current =
          (offset.current + Math.min(now - previous, 64) * 0.019) % 720;
        paths.current.forEach((path) =>
          path?.setAttribute("startOffset", String(-offset.current)),
        );
      }
      previous = now;
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [paused, reducedMotion]);
  return (
    <>
      <div className="hero-curve" aria-hidden="true">
        {curves.map((curve, index) => (
          <svg
            key={curve.name}
            className={`hero-curve-${curve.name}`}
            viewBox={curve.viewBox}
            fill="none"
          >
            <defs>
              <path id={`${id}-${curve.name}`} d={curve.d} />
            </defs>
            <use href={`#${id}-${curve.name}`} className="curve-edge" />
            <use href={`#${id}-${curve.name}`} className="curve-surface" />
            <use
              href={`#${id}-${curve.name}`}
              className="curve-echo"
              transform="translate(0 30)"
            />
            <text className="curve-words" dy="6">
              <textPath
                ref={(element) => {
                  paths.current[index] = element;
                }}
                href={`#${id}-${curve.name}`}
                startOffset="0"
                textLength="4320"
                lengthAdjust="spacing"
              >
                {Array.from({ length: 6 }, (_, copy) =>
                  words.map((word) => (
                    <tspan key={`${copy}-${word}`}>
                      {word}
                      <tspan className="curve-separator">{"  ·  "}</tspan>
                    </tspan>
                  )),
                )}
              </textPath>
            </text>
          </svg>
        ))}
      </div>
      <span className="sr-only">
        Sourcing, supplier conversations, negotiation, review and decisions.
      </span>
      {!reducedMotion && (
        <button
          className="curve-control"
          type="button"
          onClick={() => setPaused(!paused)}
          aria-label={paused ? "Play curve animation" : "Pause curve animation"}
          aria-pressed={paused}
        >
          {paused ? <Play size={13} /> : <Pause size={13} />}
        </button>
      )}
    </>
  );
}

export default function MarketingPage({ onOpen }: { onOpen: () => void }) {
  return (
    <div className="marketing-page">
      <section
        id="overview"
        className="marketing-section overview-section"
        aria-labelledby="overview-heading"
        tabIndex={-1}
      >
        <div className="overview-hero-grid">
          <HeroCurve />
          <div className="overview-copy">
            <span className="entry-eyebrow">
              A COMPANION FOR THE WORK AHEAD
            </span>
            <h1 id="overview-heading">
              Good work.
              <br />
              <span>A clearer next step.</span>
            </h1>
            <p>
              Bring your briefs, supplier conversations and commercial decisions
              into focus, with a companion alongside you.
            </p>
            <div className="overview-actions">
              <button className="primary-button" onClick={onOpen}>
                Open your workplace
              </button>
              <button
                className="soft-button"
                onClick={() => openMarketingSection("how-it-works")}
              >
                See how it works
              </button>
            </div>
            <p className="overview-caption">
              Explore the workflow with a simulated sign-in.
            </p>
          </div>
        </div>
        <div className="overview-working-card">
          <div className="working-card-heading">
            <div>
              <span className="entry-eyebrow">A GLIMPSE OF THE WORK</span>
              <h2>Before you agree, look a little closer.</h2>
            </div>
            <span className="preview-pill">Illustrative demo</span>
          </div>
          <div className="working-card-grid">
            <div className="working-case">
              <div className="working-case-title">
                <FileText size={18} />
                <strong>Commercial proposal</strong>
                <span>Terms for review</span>
              </div>
              <p>
                Price, delivery, freight and payment terms.
                <br />
                Keep the details in the same conversation.
              </p>
              <div className="working-case-footer">
                <span>
                  <CheckCircle2 size={13} />
                  Ready for review
                </span>
                <button className="text-button" onClick={onOpen}>
                  Explore the workflow
                </button>
              </div>
            </div>
            <div className="working-advisor">
              <span>
                <Sparkles size={16} />
                <strong>Advisor</strong>
              </span>
              <blockquote>
                What assumptions should I check before approving these terms?
              </blockquote>
              <p>
                Review the brief, lead time and inventory exposure alongside the
                proposal.
              </p>
              <small>Illustrative guidance. Decisions stay with you.</small>
            </div>
          </div>
        </div>
        <div className="perspective-strip">
          <div>
            <Layers size={17} />
            <strong>The buyer’s brief</strong>
            <span>Demand, priorities and cost limits.</span>
          </div>
          <div>
            <ShieldCheck size={17} />
            <strong>The supplier’s offer</strong>
            <span>Price, capacity and commercial terms.</span>
          </div>
        </div>
      </section>
      <HowItWorks />
      <Plans onOpen={onOpen} />
      <section className="marketing-start">
        <div>
          <span className="entry-eyebrow">WHEN YOU’RE READY</span>
          <h2>Bring your next question.</h2>
        </div>
        <button className="primary-button" onClick={onOpen}>
          Start with Work Companion
        </button>
      </section>
    </div>
  );
}

function HowItWorks() {
  const steps = [
    {
      image: briefImage,
      title: "Bring the brief.",
      text: "Start with demand, delivery needs and the commercial priorities that matter.",
    },
    {
      image: termsImage,
      title: "Work through the terms.",
      text: "Explore offers and tradeoffs, with the Negotiator and Advisor alongside the details.",
    },
    {
      image: decisionImage,
      title: "Review the outcome.",
      text: "Read the evidence, check assumptions and keep the decision with your team.",
    },
  ];
  return (
    <section
      id="how-it-works"
      className="marketing-section how-section"
      aria-labelledby="how-heading"
      tabIndex={-1}
    >
      <div className="marketing-section-heading">
        <div>
          <span className="entry-eyebrow">HOW IT WORKS</span>
          <h2 id="how-heading">
            From a clear brief
            <br />
            <span>to a considered decision.</span>
          </h2>
        </div>
        <p>Turn the next sourcing question into a structured conversation.</p>
      </div>
      <div className="workflow-blocks">
        {steps.map((step) => (
          <article key={step.title}>
            <div className="workflow-art">
              <img
                src={step.image}
                width="1536"
                height="1024"
                loading="lazy"
                alt=""
              />
            </div>
            <div className="workflow-copy">
              <h3>{step.title}</h3>
              <p>{step.text}</p>
            </div>
          </article>
        ))}
      </div>
      <div className="evidence-note">
        <ShieldCheck size={16} />
        <p>
          Shared proposals stay clear. Commercial priorities remain with the
          relevant party. Advisor helps interpret the evidence available to you.
        </p>
      </div>
    </section>
  );
}

function Plans({ onOpen }: { onOpen: () => void }) {
  const [yearly, setYearly] = useState(false);
  return (
    <section
      id="plans"
      className="marketing-section plans-section"
      aria-labelledby="plans-heading"
      tabIndex={-1}
    >
      <div className="marketing-section-heading">
        <div>
          <span className="entry-eyebrow">PLANS</span>
          <h2 id="plans-heading">
            A little room.
            <br />
            <span>At your own pace.</span>
          </h2>
          <p>A preview of subscription allowances and credits.</p>
        </div>
        <div
          className="billing-toggle"
          role="group"
          aria-label="Billing period"
        >
          <button
            aria-pressed={!yearly}
            className={!yearly ? "active" : ""}
            onClick={() => setYearly(false)}
          >
            Monthly
          </button>
          <button
            aria-pressed={yearly}
            className={yearly ? "active" : ""}
            onClick={() => setYearly(true)}
          >
            Yearly
          </button>
        </div>
      </div>
      <div className="compact-plan-grid">
        {[
          {
            name: "Explore",
            credits: "100",
            text: "For your first sourcing conversations.",
          },
          {
            name: "Studio",
            credits: "750",
            text: "For regular negotiation and review.",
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
            <h3>{plan.name}</h3>
            <p>{plan.text}</p>
            <strong>
              {plan.credits}
              <small>
                credits / {yearly ? "month, billed yearly" : "month"}
              </small>
            </strong>
            <ul>
              <li>
                <Check size={13} />
                Guided procurement workflows
              </li>
              <li>
                <Check size={13} />
                Buyer and supplier support
              </li>
              <li>
                <Check size={13} />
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
      <div className="compact-plan-note">
        <Wallet size={17} />
        <p>
          Allowances are proposals. Prices, renewal and credit funding await
          setup. No payment is collected in this preview.
        </p>
      </div>
    </section>
  );
}
