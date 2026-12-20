import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { ProcurementDraft } from "../private-space";
import {
  Plus,
  Package,
  RefreshCw,
  ArrowUpRight,
  X,
  Mail,
  Layers,
} from "lucide-react";
import type { Adapter, Member, Requisition } from "../types";
import NegotiationStatus from "../NegotiationStatus";
import type {
  ProcurementCommand,
  ProcurementData,
  Product,
  SourcingEvent,
} from "../procurement";
import "./procurement.css";

type Props = {
  adapter: Adapter;
  member: Member;
  page: "sourcing" | "products" | "relationships";
  negotiations: Requisition[];
  negotiationsLoading: boolean;
  refreshNegotiations: () => Promise<void>;
  openNegotiation: (requisitionId: string) => Promise<void>;
  openConnectionSettings?: () => void;
  createRequest: number;
  onCreateHandled: () => void;
  busyChange: (busy: boolean) => void;
  initialDraft?: ProcurementDraft;
  onSaveDraft?: (draft: ProcurementDraft) => void;
  blocked?: boolean;
};
const initial: ProcurementData = {
  products: [],
  relationships: [],
  events: [],
};
export default function ProcurementModules({
  adapter,
  member,
  page,
  negotiations,
  negotiationsLoading,
  refreshNegotiations,
  openNegotiation,
  openConnectionSettings,
  createRequest,
  onCreateHandled,
  busyChange,
  initialDraft,
  onSaveDraft,
  blocked = false,
}: Props) {
  const draft = initialDraft?.page === page ? initialDraft : undefined;
  const service = useMemo(() => adapter.procurement(member), [adapter, member]);
  const [data, setData] = useState(initial),
    [error, setError] = useState(""),
    [operationBusy, setBusy] = useState(false),
    [loaded, setLoaded] = useState(false),
    [notice, setNotice] = useState("");
  const [form, setForm] = useState<
    | "product"
    | "revision"
    | "invite"
    | "event"
    | "start"
    | "close"
    | "reopen"
    | null
  >(draft?.form ?? null);
  const [product, setProduct] = useState<Product | null>(null),
    [eventId, setEventId] = useState<string | null>(draft?.eventId ?? null),
    [search, setSearch] = useState(draft?.search ?? "");
  const [fields, setFields] = useState(
    draft?.fields ?? {
      code: "",
      name: "",
      specification: "",
      reason: "",
      email: "",
      title: "",
      requirements: "",
      relationship_id: "",
      buyer_mandate: "",
      buyer_opening_ask: "",
      max_rounds: 6,
    },
  );
  const [lines, setLines] = useState(
      draft?.lines ?? [
        { product_id: "", revision_id: "", quantity: 1, unit: "units" },
      ],
    ),
    [suppliers, setSuppliers] = useState<string[]>(draft?.suppliers ?? []);
  const [requestId, setRequestId] = useState(
    () => draft?.requestId ?? crypto.randomUUID(),
  );
  const previousPage = useRef(page);
  const restoredProduct = useRef(draft?.productId);
  const buyer = member.scope === "buyer";
  const busy = operationBusy || blocked;
  const oauthRole = buyer ? "Buyer" : "Supplier";
  const connected = member.negotiation_connected !== false;
  const event = data.events.find((e) => e.id === eventId);
  const needsConnection =
    !connected && event?.sessions.some((session) => session.requisition_id);
  const active = data.relationships.filter((r) => r.status === "active");
  const negotiationsById = useMemo(
    () =>
      new Map(negotiations.map((record) => [record.requisition_id, record])),
    [negotiations],
  );
  const visibleNegotiations = negotiations.filter((r) =>
    `${r.title ?? ""} ${r.requisition_id} ${r.buyer_org_id} ${r.supplier_org_id}`
      .toLowerCase()
      .includes(search.toLowerCase()),
  );
  useEffect(() => {
    let live = true;
    setLoaded(false);
    service
      .read()
      .then((d) => {
        if (live) {
          setData(d);
          setError("");
        }
      })
      .catch((e) => {
        if (live) setError(e.message);
      })
      .finally(() => {
        if (live) setLoaded(true);
      });
    return () => {
      live = false;
    };
  }, [service, page]);
  useEffect(() => {
    if (previousPage.current !== page) setForm(null);
    previousPage.current = page;
  }, [page]);
  useEffect(() => {
    if (loaded && restoredProduct.current) {
      setProduct(
        data.products.find((value) => value.id === restoredProduct.current) ??
          null,
      );
      restoredProduct.current = null;
    }
  }, [loaded, data.products]);
  useEffect(() => {
    onSaveDraft?.({
      page,
      form,
      productId: product?.id ?? restoredProduct.current ?? null,
      eventId,
      search,
      fields,
      lines,
      suppliers,
      requestId,
    });
  }, [
    page,
    form,
    product?.id,
    eventId,
    search,
    fields,
    lines,
    suppliers,
    requestId,
    onSaveDraft,
  ]);
  useEffect(() => {
    if (createRequest > 0) {
      newEvent();
      onCreateHandled();
    }
  }, [createRequest, onCreateHandled]);
  async function run(
    action: () => Promise<void>,
    message = "Saved. Your record is up to date.",
  ) {
    if (busy) return;
    setBusy(true);
    busyChange(true);
    setError("");
    setNotice("");
    try {
      await action();
      setForm(null);
      setNotice(message);
      try {
        setData(await service.read());
      } catch {
        setError(
          "The action was recorded. Refresh to retrieve the latest view.",
        );
      }
    } catch (e) {
      setError((e as Error).message);
      try {
        setData(await service.read());
      } catch {}
    } finally {
      setBusy(false);
      busyChange(false);
    }
  }
  const command = (c: ProcurementCommand) => run(() => service.command(c));
  function openForm(next: typeof form) {
    setForm(next);
    setError("");
    setNotice("");
    setFields((f) => ({ ...f, reason: "" }));
    if (next === "start") setRequestId(crypto.randomUUID());
  }
  function newEvent(previous?: SourcingEvent) {
    setEventId(null);
    setFields((f) => ({
      ...f,
      title: previous ? `${previous.title} — next purchase` : "",
      requirements: previous?.requirements ?? "",
    }));
    setLines(
      previous
        ? previous.lines.map((l) => ({
            product_id: l.product_id ?? "",
            revision_id: l.revision_id ?? "",
            quantity: l.quantity,
            unit: l.unit,
          }))
        : [{ product_id: "", revision_id: "", quantity: 1, unit: "units" }],
    );
    setSuppliers(previous?.relationship_ids ?? []);
    openForm("event");
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (form === "product")
      await command({
        type: "product.create",
        code: fields.code,
        name: fields.name,
        specification: fields.specification,
        reason: fields.reason,
      });
    else if (form === "revision" && product)
      await command({
        type: "product.revise",
        product_id: product.id,
        specification: fields.specification,
        reason: fields.reason,
      });
    else if (form === "invite")
      await command({
        type: "relationship.invite",
        name: fields.name,
        email: fields.email,
      });
    else if (form === "event")
      await command({
        type: "event.create",
        title: fields.title,
        requirements: fields.requirements,
        lines,
        relationship_ids: suppliers,
      });
    else if ((form === "close" || form === "reopen") && event)
      await command({
        type: form === "close" ? "event.close" : "event.reopen",
        event_id: event.id,
        reason: fields.reason,
      });
    else if (form === "start" && event)
      await run(async () => {
        const id = await service.start(event.id, {
          relationship_id: fields.relationship_id,
          buyer_mandate: fields.buyer_mandate,
          buyer_opening_ask: fields.buyer_opening_ask,
          max_rounds: fields.max_rounds,
          request_id: requestId,
        });
        setFields((f) => ({ ...f, buyer_mandate: "", buyer_opening_ask: "" }));
        await openNegotiation(id);
      });
  }
  const input = (
    key: keyof typeof fields,
    label: string,
    max: number,
    area = false,
  ) => (
    <label>
      {label}
      {area ? (
        <textarea
          required
          value={String(fields[key])}
          maxLength={max}
          rows={4}
          onChange={(e) => setFields({ ...fields, [key]: e.target.value })}
        />
      ) : (
        <input
          required
          type={key === "email" ? "email" : "text"}
          value={String(fields[key])}
          maxLength={max}
          onChange={(e) => setFields({ ...fields, [key]: e.target.value })}
        />
      )}
    </label>
  );
  const relationshipName = (id: string) =>
    data.relationships.find((r) => r.id === id)?.name ?? "Trading partner";
  const customerName = (e: SourcingEvent) =>
    e.buyer_organization_name ?? relationshipName(e.relationship_ids[0]);
  const button = (label: string, action: () => void, secondary = false) => (
    <button
      type="button"
      className={secondary ? "soft-button" : "primary-button"}
      disabled={busy}
      onClick={action}
    >
      {label}
    </button>
  );
  return (
    <section className="procurement-module" aria-busy={busy}>
      <div className="page-heading split">
        <div>
          <div className="eyebrow">
            {member.scope === "buyer"
              ? "BUYER WORKSPACE"
              : "SUPPLIER WORKSPACE"}
          </div>
          <h1>
            {page === "products"
              ? "Products & specifications."
              : page === "relationships"
                ? member.scope === "buyer"
                  ? "Suppliers."
                  : "Customers."
                : "Sourcing."}
          </h1>
          <p>
            {page === "products"
              ? "Reusable requirements, with a clear history of every revision."
              : page === "relationships"
                ? "Connect your organizations. Keep each party’s work private."
                : member.scope === "supplier"
                  ? "Review customer sourcing events and submit quotes."
                  : "Each buying exercise, its supplier conversations and the resulting decisions."}
          </p>
        </div>
        <div className="module-actions">
          <button
            className="icon-button"
            disabled={busy}
            aria-label="Refresh module"
            onClick={() =>
              void run(
                page === "sourcing" ? refreshNegotiations : async () => {},
                "View refreshed.",
              )
            }
          >
            <RefreshCw size={16} />
          </button>
          {page === "products"
            ? button("New product", () => {
                setFields((f) => ({
                  ...f,
                  code: "",
                  name: "",
                  specification: "",
                }));
                openForm("product");
              })
            : page === "relationships" && member.can_manage !== false
              ? button(
                  member.scope === "buyer"
                    ? "Invite supplier"
                    : "Invite customer",
                  () => {
                    setFields((f) => ({ ...f, name: "", email: "" }));
                    openForm("invite");
                  },
                )
              : page === "sourcing" && member.scope === "buyer"
                ? button("New sourcing event", () => newEvent())
                : null}
        </div>
      </div>
      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <p role="status" className="notice">
          {notice}
        </p>
      )}
      {!loaded && <p role="status">Loading your records…</p>}
      {form && (
        <form className="surface editor-form module-editor" onSubmit={submit}>
          <div className="section-title">
            <h2>
              {
                {
                  product: "New product",
                  revision: "New specification revision",
                  invite:
                    member.scope === "buyer"
                      ? "Invite supplier"
                      : "Invite customer",
                  event: "New sourcing event",
                  start: "Start supplier negotiation",
                  close: "Close sourcing event",
                  reopen: "Reopen sourcing event",
                }[form]
              }
            </h2>
            <button
              type="button"
              className="icon-button"
              disabled={busy}
              aria-label="Close editor"
              onClick={() => setForm(null)}
            >
              <X size={16} />
            </button>
          </div>
          {(form === "product" || form === "revision") && (
            <>
              {form === "product" && (
                <div className="form-two product-identity-fields">
                  {input("code", "Product code", 100)}
                  {input("name", "Product name", 160)}
                </div>
              )}
              {input("specification", "Technical specification", 10000, true)}
              {input("reason", "Change reason", 1000)}
              <p className="form-notice">
                Saved as a draft revision. Approve it before using it in a
                sourcing event. Existing revisions and event snapshots stay in
                the history.
              </p>
            </>
          )}
          {form === "invite" && (
            <>
              {input(
                "name",
                member.scope === "buyer" ? "Supplier name" : "Customer name",
                160,
              )}
              {input("email", "Invitation email", 254)}
              <p className="form-notice">
                The recipient signs in with this verified email and accepts as
                an owner of an organization workspace with the opposite market
                role. The invitation expires in 14 days.{" "}
                {adapter.sample
                  ? "Demo invitations stay in this browser; accept them from the other sample organization."
                  : "Email delivery requires the configured email provider; its status appears on the invitation."}
              </p>
            </>
          )}
          {form === "event" && (
            <>
              {input("title", "Event name", 160)}
              {input(
                "requirements",
                "Purchase requirements — delivery, location and commercial objectives",
                10000,
                true,
              )}
              <fieldset>
                <legend>Products and approved revisions</legend>
                {lines.map((line, index) => {
                  const p = data.products.find((p) => p.id === line.product_id);
                  return (
                    <div className="sourcing-line" key={index}>
                      <label>
                        Product
                        <select
                          required
                          value={line.product_id}
                          onChange={(e) =>
                            setLines((ls) =>
                              ls.map((l, i) =>
                                i === index
                                  ? {
                                      ...l,
                                      product_id: e.target.value,
                                      revision_id: "",
                                    }
                                  : l,
                              ),
                            )
                          }
                        >
                          <option value="">Select product</option>
                          {data.products.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.code} · {p.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Revision
                        <select
                          required
                          value={line.revision_id}
                          onChange={(e) =>
                            setLines((ls) =>
                              ls.map((l, i) =>
                                i === index
                                  ? { ...l, revision_id: e.target.value }
                                  : l,
                              ),
                            )
                          }
                        >
                          <option value="">Select approved revision</option>
                          {p?.revisions
                            .filter((r) => r.status === "approved")
                            .map((r) => (
                              <option key={r.id} value={r.id}>
                                Rev {r.number}
                              </option>
                            ))}
                        </select>
                      </label>
                      <label>
                        Quantity
                        <input
                          type="number"
                          min="0.000001"
                          max="1000000000000"
                          step="any"
                          required
                          value={line.quantity}
                          onChange={(e) =>
                            setLines((ls) =>
                              ls.map((l, i) =>
                                i === index
                                  ? { ...l, quantity: Number(e.target.value) }
                                  : l,
                              ),
                            )
                          }
                        />
                      </label>
                      <label>
                        Unit
                        <input
                          required
                          maxLength={40}
                          value={line.unit}
                          onChange={(e) =>
                            setLines((ls) =>
                              ls.map((l, i) =>
                                i === index
                                  ? { ...l, unit: e.target.value }
                                  : l,
                              ),
                            )
                          }
                        />
                      </label>
                      <button
                        type="button"
                        className="icon-button"
                        aria-label={`Remove line ${index + 1}`}
                        disabled={lines.length === 1 || busy}
                        onClick={() =>
                          setLines((ls) => ls.filter((_, i) => i !== index))
                        }
                      >
                        <X size={14} />
                      </button>
                    </div>
                  );
                })}
                <button
                  type="button"
                  className="text-button"
                  disabled={lines.length >= 50}
                  onClick={() =>
                    setLines((ls) => [
                      ...ls,
                      {
                        product_id: "",
                        revision_id: "",
                        quantity: 1,
                        unit: "units",
                      },
                    ])
                  }
                >
                  <Plus size={14} />
                  Add product
                </button>
              </fieldset>
              <fieldset>
                <legend>Suppliers</legend>
                {active.length ? (
                  active.map((r) => (
                    <label className="module-check" key={r.id}>
                      <input
                        type="checkbox"
                        checked={suppliers.includes(r.id)}
                        onChange={(e) =>
                          setSuppliers((ids) =>
                            e.target.checked
                              ? [...ids, r.id]
                              : ids.filter((id) => id !== r.id),
                          )
                        }
                      />
                      {r.name}
                    </label>
                  ))
                ) : (
                  <p>
                    Invite a supplier and have its owner accept the relationship
                    first.
                  </p>
                )}
              </fieldset>
              <p className="form-notice">
                The selected specification revisions are captured with this
                event. For a repeat purchase, review the revisions and
                commercial requirements before saving.
              </p>
            </>
          )}
          {form === "start" && event && (
            <>
              <label>
                Supplier
                <select
                  required
                  value={fields.relationship_id}
                  onChange={(e) =>
                    setFields({ ...fields, relationship_id: e.target.value })
                  }
                >
                  <option value="">Select supplier</option>
                  {active
                    .filter(
                      (r) =>
                        event.relationship_ids.includes(r.id) &&
                        !event.sessions.some((s) => s.relationship_id === r.id),
                    )
                    .map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                </select>
              </label>
              {input("buyer_mandate", "Private buyer mandate", 30000, true)}
              {input(
                "buyer_opening_ask",
                "Additional shared opening position",
                4000,
                true,
              )}
              <label>
                Maximum rounds
                <input
                  type="number"
                  min={1}
                  max={10}
                  required
                  value={fields.max_rounds}
                  onChange={(e) =>
                    setFields({ ...fields, max_rounds: Number(e.target.value) })
                  }
                />
              </label>
              <p className="form-notice">
                The event’s product revisions and purchase requirements are
                included in the supplier’s shared brief. Your mandate is sent
                separately to the negotiation service.
              </p>
            </>
          )}
          {(form === "close" || form === "reopen") && (
            <>
              {input("reason", "Decision reason", 2000, true)}
              <p className="form-notice">
                Closing records an administrative decision and prevents new
                supplier sessions. It does not cancel a running negotiation or
                execute a contract, purchase order or payment.
              </p>
            </>
          )}
          <div className="modal-actions">
            <button
              type="button"
              className="soft-button"
              disabled={busy}
              onClick={() => setForm(null)}
            >
              Cancel
            </button>
            <button
              className="primary-button"
              disabled={busy || (form === "event" && !suppliers.length)}
            >
              {busy
                ? "Saving…"
                : form === "start"
                  ? "Start negotiation"
                  : form === "invite"
                    ? "Create invitation"
                    : form === "event"
                      ? "Create sourcing event"
                      : "Save"}
            </button>
          </div>
        </form>
      )}
      {page === "products" && (
        <div className="module-stack">
          {!data.products.length && loaded && (
            <div className="empty">
              <Package size={25} />
              <h3>Build your product library</h3>
              <p>
                Start with one specification. Reuse an approved revision across
                future purchases.
              </p>
            </div>
          )}
          {data.products.map((p) => (
            <article className="surface" key={p.id}>
              <div className="section-title">
                <div>
                  <span className="mini-label">{p.code}</span>
                  <h2>{p.name}</h2>
                </div>
                {button(
                  "New revision",
                  () => {
                    setProduct(p);
                    setFields((f) => ({
                      ...f,
                      specification: p.revisions[0]?.specification ?? "",
                    }));
                    openForm("revision");
                  },
                  true,
                )}
              </div>
              {p.revisions.map((r, index) => (
                <details key={r.id} className="revision-row">
                  <summary>
                    <strong>Rev {r.number}</strong>
                    <span className="module-badge">{r.status}</span>
                    <span>{r.reason}</span>
                  </summary>
                  <p className="preserve">{r.specification}</p>
                  <small>
                    Created {new Date(r.created_at).toLocaleDateString()}{" "}
                    {r.approved_at &&
                      `· Approved ${new Date(r.approved_at).toLocaleDateString()}`}
                  </small>
                  {p.revisions[index + 1] && (
                    <details>
                      <summary>
                        Compare with Rev {p.revisions[index + 1].number}
                      </summary>
                      <div className="revision-compare">
                        <div>
                          <small>Previous</small>
                          <p className="preserve">
                            {p.revisions[index + 1].specification}
                          </p>
                        </div>
                        <div>
                          <small>This revision</small>
                          <p className="preserve">{r.specification}</p>
                        </div>
                      </div>
                    </details>
                  )}
                  <div className="module-actions">
                    {r.status === "draft" &&
                      button(
                        "Approve revision",
                        () =>
                          void command({
                            type: "product.approve",
                            product_id: p.id,
                            revision_id: r.id,
                          }),
                      )}
                    {r.status === "approved" &&
                      button(
                        "Withdraw from future sourcing",
                        () =>
                          void command({
                            type: "product.withdraw",
                            product_id: p.id,
                            revision_id: r.id,
                          }),
                        true,
                      )}
                  </div>
                </details>
              ))}
            </article>
          ))}
        </div>
      )}
      {page === "relationships" && (
        <>
          <div className="relationship-grid">
            {data.relationships.map((r) => (
              <article className="relationship-card" key={r.id}>
                <Mail size={20} />
                <h2>{r.name}</h2>
                <span className="module-badge">{r.status}</span>
                <p>{r.email}</p>
                {r.counterparty_org_id && (
                  <small>Organization: {r.counterparty_org_id}</small>
                )}
                <p className="mini-label">
                  {r.direction} ·{" "}
                  {r.status === "pending"
                    ? `Expires ${new Date(r.expires_at).toLocaleDateString()}`
                    : new Date(r.created_at).toLocaleDateString()}
                </p>
                {r.direction === "outgoing" && (
                  <p role="status">
                    {r.delivery_status === "sent"
                      ? "Email sent"
                      : r.delivery_status === "failed"
                        ? "Email delivery failed. Check provider configuration."
                        : r.delivery_status === "sample"
                          ? "Sample invitation — no email sent"
                          : "Email not sent — configure the email provider."}
                  </p>
                )}
                <div className="module-actions">
                  {member.can_manage !== false &&
                    r.status === "pending" &&
                    (r.direction === "incoming" ? (
                      <>
                        {button(
                          "Accept relationship",
                          () =>
                            void command({
                              type: "relationship.accept",
                              invitation_id: r.id,
                            }),
                        )}
                        {button(
                          "Decline",
                          () =>
                            void command({
                              type: "relationship.decline",
                              invitation_id: r.id,
                            }),
                          true,
                        )}
                      </>
                    ) : (
                      button(
                        "Revoke invitation",
                        () =>
                          void command({
                            type: "relationship.revoke",
                            invitation_id: r.id,
                          }),
                        true,
                      )
                    ))}
                  {member.can_manage !== false &&
                    r.status === "active" &&
                    button(
                      "Suspend relationship",
                      () =>
                        void command({
                          type: "relationship.suspend",
                          invitation_id: r.id,
                        }),
                      true,
                    )}
                </div>
              </article>
            ))}
          </div>
          {!data.relationships.length && loaded && (
            <div className="empty">
              <h3>
                {member.scope === "buyer"
                  ? "Your supplier network"
                  : "Your customer network"}
              </h3>
              <p>
                Accepted invitations establish the relationship before a new
                negotiation starts.
              </p>
            </div>
          )}
          <p className="gentle-note">
            Trading partners see their own negotiation records and shared
            documents. Their private mandates, product libraries and workspace
            access remain separate.
          </p>
        </>
      )}
      {page === "sourcing" && (
        <>
          {event ? (
            <article className="surface">
              <button className="back-button" onClick={() => setEventId(null)}>
                All sourcing events
              </button>
              <div className="section-title">
                <div>
                  <h2>{event.title}</h2>
                  {!buyer && <p>{customerName(event)}</p>}
                  <span className="module-badge">
                    {event.status} · Requirements revision {event.revision}
                  </span>
                </div>
                {buyer && (
                  <div className="module-actions">
                    {event.status === "open" &&
                      button("Start supplier negotiation", () =>
                        openForm("start"),
                      )}
                    {button("Repeat purchase", () => newEvent(event), true)}
                    {button(
                      event.status === "open" ? "Close event" : "Reopen event",
                      () =>
                        openForm(event.status === "open" ? "close" : "reopen"),
                      true,
                    )}
                  </div>
                )}
              </div>
              <p className="preserve">{event.requirements}</p>
              {event.lines.map((l, i) => (
                <details className="revision-row" key={i}>
                  <summary>
                    {l.code} · Rev {l.revision} · {l.quantity} {l.unit}
                  </summary>
                  <p className="preserve">{l.specification}</p>
                </details>
              ))}
              <h3>
                {buyer ? "Supplier negotiations & documents" : "Negotiations"}
              </h3>
              {needsConnection && (
                <div className="module-session">
                  <p role="status">
                    {openConnectionSettings
                      ? `Verify the ${oauthRole} OAuth2 client for the active environment in Settings to view negotiation progress.`
                      : `Ask your organization owner to verify the ${oauthRole} OAuth2 client for the active environment to view negotiation progress.`}
                  </p>
                  {openConnectionSettings &&
                    button("Open Settings", openConnectionSettings, true)}
                </div>
              )}
              {event.sessions.length ? (
                event.sessions.map((s) => {
                  const id = s.requisition_id;
                  const negotiation = id ? negotiationsById.get(id) : undefined;
                  return (
                    <div className="module-session" key={s.id}>
                      <div>
                        <strong>
                          {buyer
                            ? relationshipName(s.relationship_id)
                            : customerName(event)}
                        </strong>
                        <p>
                          {id ?? "Start request recorded"}
                          {s.status !== "linked" && ` · ${s.status}`}
                          {s.parent_requisition_id &&
                            ` · Follows ${s.parent_requisition_id}`}
                        </p>
                        {negotiation && (
                          <NegotiationStatus
                            status={negotiation.status}
                            runState={negotiation.run_state}
                          />
                        )}
                        {s.status !== "linked" && (
                          <p role="alert">
                            Review required. Check the negotiation service
                            before starting again.
                          </p>
                        )}
                      </div>
                      {id &&
                        connected &&
                        button(
                          buyer
                            ? "Open result & documents"
                            : "Open negotiation",
                          () => void openNegotiation(id),
                          true,
                        )}
                    </div>
                  );
                })
              ) : (
                <p>
                  {buyer
                    ? "Start a separate negotiation with each selected supplier."
                    : "The customer has yet to start a negotiation with you."}
                </p>
              )}
              {buyer && (
                <>
                  <details>
                    <summary>Decision history</summary>
                    {event.history.map((h, i) => (
                      <p key={i}>
                        <strong>{h.action.replace("event.", "")}</strong> ·{" "}
                        {new Date(h.at).toLocaleString()}
                        <br />
                        {h.reason}
                      </p>
                    ))}
                  </details>
                  {event.closure_reason && (
                    <p className="notice">Closure: {event.closure_reason}</p>
                  )}
                </>
              )}
            </article>
          ) : (
            <div className="module-stack">
              {!buyer && <h2>Customer sourcing events</h2>}
              {data.events.map((e) => (
                <button
                  className="case-row"
                  key={e.id}
                  onClick={() => setEventId(e.id)}
                >
                  <Layers size={18} />
                  <div>
                    <strong>{e.title}</strong>
                    <p>
                      {!buyer && `${customerName(e)} · `}
                      {e.lines
                        .map((l) => `${l.code} Rev ${l.revision}`)
                        .join(" · ")}{" "}
                      · {e.sessions.length}{" "}
                      {e.sessions.length === 1 ? "session" : "sessions"}
                    </p>
                  </div>
                  <span className="module-badge">{e.status}</span>
                  <ArrowUpRight size={16} />
                </button>
              ))}
              {!data.events.length && loaded && buyer && (
                <div className="empty">
                  <h3>A clear brief for the next purchase</h3>
                  <p>
                    Approve a product specification, connect with a supplier,
                    then create a sourcing event.
                  </p>
                </div>
              )}
              {!data.events.length && loaded && !buyer && (
                <p className="gentle-note">No shared sourcing events yet.</p>
              )}
            </div>
          )}
          <div className="section-title module-section">
            <h2>
              {member.scope === "supplier"
                ? "Customer negotiations"
                : "All negotiations"}
            </h2>
            <input
              className="module-search"
              aria-label="Search negotiations"
              placeholder="Find a negotiation…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              maxLength={300}
            />
          </div>
          <div className="case-list">
            {visibleNegotiations.map((r) => (
              <button
                className="case-row negotiation-list-row"
                key={r.requisition_id}
                onClick={() => void openNegotiation(r.requisition_id)}
              >
                <div className="negotiation-list-name">
                  <strong>{r.title ?? r.requisition_id}</strong>
                  {r.title && <p>{r.requisition_id}</p>}
                </div>
                <NegotiationStatus status={r.status} runState={r.run_state} />
                <ArrowUpRight size={16} aria-hidden="true" />
              </button>
            ))}
          </div>
          {member.scope === "supplier" &&
            !negotiationsLoading &&
            !needsConnection &&
            !visibleNegotiations.length && (
              <p className="gentle-note">
                {!connected
                  ? member.org_id
                    ? "Verify your organization’s Supplier OAuth2 client for the active environment in Settings to load negotiations."
                    : "Open a Supplier organization workspace to receive requests."
                  : negotiations.length
                    ? "No negotiations match your search."
                    : "No customer negotiations yet."}
              </p>
            )}
        </>
      )}
    </section>
  );
}
