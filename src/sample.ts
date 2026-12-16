import { createDemoProcurement } from "./modules/procurement-demo";
import { canCloseNegotiation } from "./types";
import type {
  Adapter,
  Member,
  Requisition,
  Status,
  DocumentKind,
} from "./types";
const members: Member[] = [
  {
    key: "acme-buyer",
    workspace_id: "acme-workplace",
    org_id: "acme-electronics",
    scope: "buyer",
    name: "Acme Electronics",
  },
  {
    key: "acme-supplier",
    workspace_id: "acme-workplace",
    org_id: "acme-electronics",
    scope: "supplier",
    name: "Acme Electronics",
  },
  {
    key: "pacific-buyer",
    workspace_id: "pacific-workplace",
    org_id: "pacific-components",
    scope: "buyer",
    name: "Pacific Components",
  },
  {
    key: "pacific-supplier",
    workspace_id: "pacific-workplace",
    org_id: "pacific-components",
    scope: "supplier",
    name: "Pacific Components",
  },
];
const storageKey = "work-companion.demo-cases.v2";
const initial = () => ({
  balance: 750,
  cases: [
    {
      requisition_id: "sample-PCB-5410",
      title: "PCB-5410 · a considered agreement",
      status: "AWAITING_HUMAN_REVIEW" as Status,
      buyer_org_id: "acme-electronics",
      supplier_org_id: "pacific-components",
      updated_at: new Date().toISOString(),
      flow_run_id: "sample-run-PCB-5410",
      run_state: "SUCCEEDED",
      buyer_opening_ask:
        "1,200 units per week. Explore price, order lot and freight together, with a maximum annual cost of USD 97,500.",
      outcome: "PRELIMINARY_AGREEMENT",
      rounds_used: 6,
      final_terms:
        "SAMPLE TERMS — for product exploration only.\n\nUnit price: USD 0.96\nOrder lot: 8,000 units\nLead time: 5 weeks\nPayment terms: net 30\nModeled annual total cost: USD 96,840\n\nThese are illustrative generated terms, awaiting human review. They are not a live supplier offer.",
      buyer_brief_url: "sample",
      supplier_brief_url: "sample",
      draft_agreement_url: "sample",
    },
    {
      requisition_id: "sample-CAP-2200",
      title: "CAP-2200 · start with the right questions",
      status: "AWAITING_SUPPLIER_QUOTE" as Status,
      buyer_org_id: "acme-electronics",
      supplier_org_id: "pacific-components",
      updated_at: new Date(Date.now() - 86400000).toISOString(),
      buyer_opening_ask:
        "Capacitors for a 12-month supply programme. Please quote delivery, lot sizes and payment terms.",
    },
    {
      requisition_id: "sample-HAR-3100",
      title: "HAR-3100 · a customer conversation",
      status: "AWAITING_SUPPLIER_QUOTE" as Status,
      buyer_org_id: "pacific-components",
      supplier_org_id: "acme-electronics",
      updated_at: new Date().toISOString(),
      buyer_opening_ask:
        "Harness assembly supply for a pilot production run. Please quote a lot of 2,000 assemblies, delivery within six weeks and available payment terms.",
    },
  ] as Requisition[],
  decisions: {} as Record<
    string,
    { body: string; result: { status: Status; new_requisition_id?: string } }
  >,
});
export function createSampleAdapter(): Adapter {
  let state = initial();
  try {
    const s = JSON.parse(localStorage.getItem(storageKey) ?? "null");
    if (
      s?.version === 2 &&
      Array.isArray(s.cases) &&
      Number.isFinite(s.balance) &&
      s.decisions
    )
      state = s;
  } catch {}
  const save = () => {
    try {
      localStorage.setItem(
        storageKey,
        JSON.stringify({ ...state, version: 2 }),
      );
    } catch {}
  };
  const owns = (m: Member, r: Requisition) =>
    m.scope === "buyer"
      ? r.buyer_org_id === m.org_id
      : r.supplier_org_id === m.org_id;
  const find = (m: Member, id: string) => {
    const r = state.cases.find((x) => x.requisition_id === id && owns(m, x));
    if (!r)
      throw Error(
        "This requisition is not available in your sample workspace.",
      );
    return r;
  };
  const report = (kind: DocumentKind, r: Requisition) =>
    `SAMPLE ${kind.replaceAll("-", " ").toUpperCase()}\n${r.requisition_id}\n\n${kind === "draft-agreement" ? r.final_terms : kind === "buyer-brief" ? "Buyer review: annual cost USD 96,840 against an illustrative ceiling of USD 97,500. Review service assumptions and payment terms before any commitment." : "Supplier review: check production capacity, freight commitments and contribution assumptions before approval."}\n\nSynthetic sample. No real negotiation, payment or commitment.`;
  let adapter: Adapter;
  const procurement = createDemoProcurement(
    members,
    localStorage,
    async (m, event, input, supplier) => {
      const brief = event.lines
        .map(
          (l) =>
            `${l.code} / Rev ${l.revision}: ${l.specification} — ${l.quantity} ${l.unit}`,
        )
        .join("\n\n");
      return (
        await adapter.create(m, {
          supplier_org_id: supplier,
          buyer_mandate: input.buyer_mandate,
          buyer_opening_ask: `${event.requirements}\n\n${brief}\n\n${input.buyer_opening_ask}`,
          max_rounds: input.max_rounds,
        })
      ).requisition_id;
    },
  );
  function createSuccessor(
    source: Requisition,
    status: "QUEUED_FOR_NEGOTIATION" | "AWAITING_SUPPLIER_QUOTE",
  ) {
    procurement.successor(source.requisition_id);
    const cost = status === "QUEUED_FOR_NEGOTIATION" ? 10 : 0;
    if (state.balance < cost) throw Error("Not enough sample credits.");
    const next: Requisition = {
      requisition_id: `sample-${crypto.randomUUID().slice(0, 8)}`,
      renegotiated_from_id: source.requisition_id,
      buyer_org_id: source.buyer_org_id,
      supplier_org_id: source.supplier_org_id,
      title: source.title,
      part_number: source.part_number,
      buyer_opening_ask: source.buyer_opening_ask,
      status,
      updated_at: new Date().toISOString(),
    };
    procurement.successor(source.requisition_id, next.requisition_id);
    state.balance -= cost;
    state.cases.unshift(next);
    return next.requisition_id;
  }
  adapter = {
    sample: true,
    procurement,
    agents: async () => [
      {
        id: "negotiation-advisor",
        name: "Negotiation Advisor",
        description: "Understand negotiation outcomes and the next decision.",
        transport: "MCP + API",
        connected: true,
        read_only: true,
      },
      {
        id: "document-reviewer",
        name: "Document Reviewer",
        description: "Interpret your brief and the shared draft agreement.",
        transport: "MCP + API",
        connected: true,
        read_only: true,
      },
    ],
    session: async () => ({
      user: {
        id: "demo-avery",
        name: "Avery Chen",
        email: "avery@example.com",
      },
      memberships: members,
      google_enabled: false,
      demo_enabled: true,
      advisor_enabled: false,
      billing_enabled: false,
    }),
    list: async (m) =>
      state.cases.filter((r) => owns(m, r)).map((r) => ({ ...r })),
    get: async (m, id) => {
      const r = find(m, id);
      const closedWithActiveRun =
        r.status === "CLOSED" && r.run_state === "RUNNING";
      if (
        (r.status === "QUEUED_FOR_NEGOTIATION" ||
          r.status === "NEGOTIATING" ||
          closedWithActiveRun) &&
        Date.now() - Date.parse(r.updated_at) > 1500
      ) {
        if (r.status === "QUEUED_FOR_NEGOTIATION") {
          r.status = "NEGOTIATING";
          r.run_state = "RUNNING";
          r.flow_run_id = `sample-run-${crypto.randomUUID().slice(0, 8)}`;
        } else {
          if (!closedWithActiveRun) r.status = "AWAITING_HUMAN_REVIEW";
          r.run_state = "SUCCEEDED";
          r.outcome = "PRELIMINARY_AGREEMENT";
          r.final_terms =
            "SAMPLE PROPOSAL — review the captured specification, quantity, delivery and commercial assumptions before approval. This simulated result is not an external supplier commitment.";
          r.rounds_used = 4;
          r.buyer_brief_url =
            r.supplier_brief_url =
            r.draft_agreement_url =
              "sample";
        }
        r.updated_at = new Date().toISOString();
        save();
      }
      return { ...r };
    },
    create: async (m, data) => {
      if (m.scope !== "buyer" || !m.org_id)
        throw Error("Open your Buyer space to create a requisition.");
      const r: Requisition = {
        requisition_id: `sample-${crypto.randomUUID().slice(0, 8)}`,
        title: data.part_number
          ? `${data.part_number} · sourcing requisition`
          : "Supplier negotiation",
        buyer_org_id: m.org_id,
        supplier_org_id: data.supplier_org_id,
        status: "AWAITING_SUPPLIER_QUOTE",
        buyer_opening_ask: data.buyer_opening_ask,
        updated_at: new Date().toISOString(),
      };
      state.cases.unshift(r);
      save();
      return { ...r };
    },
    quote: async (m, id, _data) => {
      const r = find(m, id);
      if (
        m.scope !== "supplier" ||
        !["SUBMITTED", "AWAITING_SUPPLIER_QUOTE"].includes(r.status)
      )
        throw Error("This requisition is not awaiting your quote.");
      if (state.balance < 10) throw Error("Not enough sample credits.");
      state.balance -= 10;
      r.status = "QUEUED_FOR_NEGOTIATION";
      r.updated_at = new Date().toISOString();
      save();
      return { ...r };
    },
    close: async (m, id) => {
      const r = find(m, id);
      if (r.status === "CLOSED") return { ...r };
      if (!canCloseNegotiation(r.status))
        throw Error(
          "Only negotiations awaiting a quote, queued, or negotiating can be closed.",
        );
      r.closed_from_status = r.status;
      r.status = "CLOSED";
      r.updated_at = new Date().toISOString();
      save();
      return { ...r };
    },
    restart: async (m, id) => {
      const r = find(m, id);
      if (r.status !== "CLOSED")
        throw Error("Close this negotiation before starting a new attempt.");
      if (!r.successor_requisition_id) {
        const quoted =
          r.closed_from_status === "QUEUED_FOR_NEGOTIATION" ||
          r.closed_from_status === "NEGOTIATING";
        r.successor_requisition_id = createSuccessor(
          r,
          quoted ? "QUEUED_FOR_NEGOTIATION" : "AWAITING_SUPPLIER_QUOTE",
        );
        save();
      }
      return { new_requisition_id: r.successor_requisition_id };
    },
    decide: async (m, id, data, key) => {
      const r = find(m, id),
        body = JSON.stringify({ member: m.key, id, data });
      const old = state.decisions[key];
      if (old) {
        if (old.body !== body)
          throw Error("This decision key has already been used.");
        return old.result;
      }
      if (r.status !== "AWAITING_HUMAN_REVIEW")
        throw Error("This outcome is not awaiting human review.");
      let result: { status: Status; new_requisition_id?: string };
      if (data.decision === "renegotiate") {
        if (!data.updated_mandate.trim())
          throw Error("Add an updated private mandate.");
        const newId = createSuccessor(r, "QUEUED_FOR_NEGOTIATION");
        r.status = "RENEGOTIATING";
        result = { status: r.status, new_requisition_id: newId };
      } else {
        r.status =
          r.outcome === "PRELIMINARY_AGREEMENT" ? "AGREED" : "WALKED_AWAY";
        result = { status: r.status };
      }
      state.decisions[key] = { body, result };
      r.updated_at = new Date().toISOString();
      save();
      return result;
    },
    chat: async (m, question, id) => {
      await new Promise((r) => setTimeout(r, 400));
      const q = question.toLowerCase(),
        r = id
          ? find(m, id)
          : state.cases.find(
              (x) => owns(m, x) && x.status === "AWAITING_HUMAN_REVIEW",
            );
      let text: string;
      if (/\b(approve|accept|pay|send|purchase)\b/.test(q))
        text =
          "I can help you review, but I cannot record approval or make a payment. Open the requisition, read your brief and shared terms, then use the explicit review action. This sample does not create any external commitment.";
      else if (/document|brief|agreement/.test(q) && r)
        text = r.draft_agreement_url
          ? `Sample document review for ${r.requisition_id}: the shared terms describe scope, lot size, lead time and payment terms. Your own brief should explain the tradeoff against your private mandate. Check assumptions and exceptions before approving. The sample files are synthetic text reports; live generated documents are downloaded as Word files.`
          : `There are no generated documents for ${r.requisition_id} yet. Its current state is ${r.status.toLowerCase().replaceAll("_", " ")}. The connected edition receives documents after the negotiation service publishes a result.`;
      else if (/cost|price|finance|payment/.test(q))
        text =
          "In the PCB-5410 sample, the modeled annual total is USD 96,840 against an illustrative USD 97,500 ceiling. A price reduction alone is not sufficient: review freight, cycle inventory, safety stock, ordering cost and cash timing. Net 30 is a proposed payment term, not a payment instruction. These figures are synthetic, not recalculated from live bids.";
      else if (/supplier|customer|relationship/.test(q))
        text = `The demo includes Acme Electronics and Pacific Components. Each organization has its own Buyer and Supplier spaces. ${m.scope === "buyer" ? "Your Buyer space can prepare requisitions." : "Your Supplier space can submit quotes to assigned requisitions."} Private mandates stay separate from shared opening positions. Live access is assigned to verified users by organization; changing a label does not grant access.`;
      else
        text = r
          ? `Start with ${r.requisition_id}, which is ${r.status.toLowerCase().replaceAll("_", " ")}. Review the shared outcome alongside your own brief. If an assumption has changed, request a new attempt with an updated private mandate. This is a guided sample response; live Advisor uses authorized API/MCP reads after model configuration.`
          : "There are no requisitions in this sample workspace yet. Buyers can create a requisition with a private mandate and a shared opening ask. Suppliers can quote against an assigned requisition.";
      return { text, tools_used: 0 };
    },
    document: async (m, id, kind) => {
      const r = find(m, id);
      if (
        (kind === "buyer-brief" && m.scope !== "buyer") ||
        (kind === "supplier-brief" && m.scope !== "supplier")
      )
        throw Error("This brief belongs to the other party.");
      if (!r.draft_agreement_url)
        throw Error("Documents will be available after a result is generated.");
      return {
        blob: new Blob([report(kind, r)], { type: "text/plain" }),
        filename: `sample-${kind}.txt`,
      };
    },
    credits: () => state.balance,
    logout: async () => {},
  };
  return adapter;
}
