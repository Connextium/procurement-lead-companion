import { useRef, useState } from "react";
import {
  CheckCircle2,
  Download,
  FileCheck2,
  RotateCcw,
  Send,
  ShoppingBag,
} from "lucide-react";
import type { Member } from "../types";
import { privateSpaceKey } from "../workspaces";
import {
  commandProof,
  compare855,
  loadProof,
  money,
  orderTotal,
  proofStage,
  proofStorageKey,
  seedProof,
  type ProofCommand,
  type ProofState,
  type SupplierScenario,
} from "./proof";
import "./edi.css";

type Props = {
  sample: boolean;
  member: Member;
  user: { id: string; name: string };
};
export default function OrdersProof(props: Props) {
  if (!props.sample || props.member.scope !== "buyer")
    return (
      <section className="edi-proof">
        <h1>Orders · EDI proof</h1>
        <p>Open a demo Buyer workspace to try the local supplier simulation.</p>
        <p>
          This proof uses synthetic terms and has no connection to live
          ordering.
        </p>
      </section>
    );
  const ownerKey = privateSpaceKey(props.user.id, props.member);
  return <BuyerProof key={ownerKey} {...props} ownerKey={ownerKey} />;
}

function sessionStorage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}
function download(name: string, text: string, type = "application/json") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function BuyerProof({ user, ownerKey }: Props & { ownerKey: string }) {
  const [storage] = useState(sessionStorage);
  const [initial] = useState(() => {
    try {
      return {
        state: loadProof(storage, ownerKey) ?? seedProof(ownerKey),
        error: "",
      };
    } catch {
      return {
        state: seedProof(ownerKey),
        error:
          "The saved proof could not be validated. Reset it to continue; the saved data has not been overwritten.",
      };
    }
  });
  const [state, setState] = useState<ProofState>(initial.state);
  const latest = useRef(state);
  const [blocked, setBlocked] = useState(!!initial.error);
  const [error, setError] = useState(initial.error);
  const [storageWarning, setStorageWarning] = useState(!storage);
  const [scenario, setScenario] = useState<SupplierScenario>("exact");
  const [note, setNote] = useState("");
  const [editing, setEditing] = useState(false);
  const [fields, setFields] = useState({
    price: "",
    quantity: "",
    delivery: "",
  });
  const [confirmReset, setConfirmReset] = useState(false);
  const [notice, setNotice] = useState("");
  const actor = {
    ownerKey,
    userId: user.id,
    name: user.name,
    scope: "buyer" as const,
  };
  const { current } = state;
  const order = current.order;
  const stage = proofStage(state);
  const comparison =
    current.dispatch && current.response
      ? compare855(current.dispatch.document.message, current.response)
      : null;
  const awaitingCorrection = current.review?.decision === "correction";
  const reviewOpen = !!comparison && !comparison.exact && !current.review;
  const canRevise =
    current.response?.message.status === "changed" &&
    current.response.message.lines.every(
      (line) =>
        ["accepted", "changed"].includes(line.status) &&
        line.backorderedQuantity === 0,
    );

  function save(next: ProofState) {
    latest.current = next;
    setState(next);
    try {
      if (!storage) throw Error("Storage unavailable");
      storage.setItem(proofStorageKey(ownerKey), JSON.stringify(next));
      setStorageWarning(false);
    } catch {
      setStorageWarning(true);
    }
  }
  function act(command: ProofCommand) {
    if (blocked) return;
    try {
      const next = commandProof(latest.current, command, actor);
      save(next);
      setError("");
      setNotice(
        command.type === "release"
          ? "Test 850 delivered to the simulated supplier. No external order was sent."
          : command.type === "approve"
            ? "This exact PO version is approved for local simulation for 30 minutes."
            : command.type === "review" && command.decision === "revise"
              ? "Revised PO drafted. Review and approve it before another local release."
              : "Local proof updated.",
      );
      if (command.type === "review") setNote("");
      return true;
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "The local action could not be completed.",
      );
      return false;
    }
  }
  const filename = `${order.purchaseOrderNumber}-v${order.orderVersion}`;

  return (
    <section className="edi-proof" aria-label="Local EDI ordering proof">
      <div className="edi-heading">
        <div>
          <div className="eyebrow">
            <ShoppingBag size={14} /> LOCAL SUPPLIER SIMULATION
          </div>
          <h1>From agreed terms to an order.</h1>
          <p>
            Approve a PO, exchange a test 850 and compare the supplier’s 855.
          </p>
        </div>
        <button className="soft-button" onClick={() => setConfirmReset(true)}>
          <RotateCcw size={15} /> Reset proof
        </button>
      </div>
      <div className="edi-scope-note">
        Synthetic agreement and supplier · Saved in this tab for refresh · No
        Orderful connection or external commitments. Approval is a demo action.
        Live ordering requires server-enforced purchasing authority.
      </div>
      {confirmReset && (
        <div className="edi-review" role="group" aria-label="Reset local proof">
          <strong>Reset this proof and its local history?</strong>
          <p>This clears only this buyer’s synthetic order in this tab.</p>
          <div className="edi-actions">
            <button
              className="primary-button"
              onClick={() => {
                save(seedProof(ownerKey));
                setBlocked(false);
                setError("");
                setEditing(false);
                setNote("");
                setScenario("exact");
                setConfirmReset(false);
                setNotice("New local proof started.");
              }}
            >
              Reset local proof
            </button>
            <button
              className="soft-button"
              onClick={() => setConfirmReset(false)}
            >
              Keep proof
            </button>
          </div>
        </div>
      )}
      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}
      {storageWarning && (
        <p className="edi-warning" role="status">
          Tab storage is unavailable. This proof is in memory and may be lost
          when you navigate or refresh.
        </p>
      )}
      <p className="edi-notice" role="status" aria-live="polite">
        {notice}
      </p>

      <div className="edi-status-grid">
        <div>
          <span>Order version</span>
          <strong>
            {order.purchaseOrderNumber} · v{order.orderVersion}
          </strong>
        </div>
        <div>
          <span>Delivery</span>
          <strong>
            {current.dispatch ? "Delivered to local simulator" : "Not released"}
          </strong>
        </div>
        <div className={reviewOpen ? "edi-status-review" : ""}>
          <span>Commercial status</span>
          <strong>{stage}</strong>
        </div>
      </div>

      <div className="edi-card">
        <div className="edi-card-head">
          <h2>1. Review purchase order</h2>
          <span className="edi-badge">
            Synthetic approved sourcing baseline
          </span>
        </div>
        <dl className="edi-terms">
          <div>
            <dt>Agreement</dt>
            <dd>
              {order.agreementId} · v{order.agreementVersion}
            </dd>
          </div>
          <div>
            <dt>Specification</dt>
            <dd>{order.specificationVersion}</dd>
          </div>
          <div>
            <dt>Parties</dt>
            <dd>BUYER-TEST-01 → SUPPLIER-TEST-01</dd>
          </div>
          <div>
            <dt>Ship-to</dt>
            <dd>{order.shipTo}</dd>
          </div>
          <div>
            <dt>Payment</dt>
            <dd>Net {order.paymentDays} from invoice date</dd>
          </div>
          <div>
            <dt>Freight / tax</dt>
            <dd>Included / zero-tax test fixture</dd>
          </div>
        </dl>
        <div className="edi-table-wrap">
          <table>
            <caption className="sr-only">
              PO lines awaiting supplier acceptance
            </caption>
            <thead>
              <tr>
                <th>Line / buyer item</th>
                <th>Supplier item</th>
                <th>Quantity</th>
                <th>Unit price</th>
                <th>Delivery date</th>
                <th>Extension</th>
              </tr>
            </thead>
            <tbody>
              {order.lines.map((line) => (
                <tr key={line.lineNumber}>
                  <td>
                    {line.lineNumber} · {line.buyerItem}
                  </td>
                  <td>{line.supplierItem}</td>
                  <td>
                    {line.quantity.toLocaleString("en-CA")} {line.unit}
                  </td>
                  <td>{money(line.unitPriceCents)}</td>
                  <td>{line.deliveryDate}</td>
                  <td>{money(line.quantity * line.unitPriceCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="edi-total">
          <span>PO total · CAD</span>
          <strong>{money(orderTotal(order))}</strong>
        </div>
        {!current.dispatch && !editing && (
          <button
            className="text-button"
            disabled={blocked}
            onClick={() => {
              const line = order.lines[0];
              setFields({
                price: (line.unitPriceCents / 100).toFixed(2),
                quantity: String(line.quantity),
                delivery: line.deliveryDate,
              });
              setEditing(true);
            }}
          >
            Edit first line
          </button>
        )}
        {editing && (
          <form
            className="edi-editor"
            onSubmit={(event) => {
              event.preventDefault();
              const price = fields.price.trim();
              if (!/^\d+(\.\d{1,2})?$/.test(price)) {
                setError(
                  "Use a positive price with at most two decimal places.",
                );
                return;
              }
              const parts = price.split(".");
              const unitPriceCents =
                Number(parts[0]) * 100 +
                Number((parts[1] ?? "").padEnd(2, "0"));
              if (
                act({
                  type: "edit",
                  order: {
                    ...order,
                    lines: order.lines.map((line, index) =>
                      index === 0
                        ? {
                            ...line,
                            unitPriceCents,
                            quantity: Number(fields.quantity),
                            deliveryDate: fields.delivery,
                          }
                        : line,
                    ),
                  },
                })
              )
                setEditing(false);
            }}
          >
            <p>Editing creates a new draft version and clears its approval.</p>
            <div className="edi-fields">
              <label>
                Line 1 price (CAD)
                <input
                  required
                  inputMode="decimal"
                  value={fields.price}
                  onChange={(e) =>
                    setFields({ ...fields, price: e.target.value })
                  }
                />
              </label>
              <label>
                Line 1 quantity (EA)
                <input
                  required
                  type="number"
                  min="1"
                  max="100000"
                  step="1"
                  value={fields.quantity}
                  onChange={(e) =>
                    setFields({ ...fields, quantity: e.target.value })
                  }
                />
              </label>
              <label>
                Line 1 delivery
                <input
                  required
                  type="date"
                  value={fields.delivery}
                  onChange={(e) =>
                    setFields({ ...fields, delivery: e.target.value })
                  }
                />
              </label>
            </div>
            <div className="edi-actions">
              <button className="soft-button" type="submit">
                Save draft changes
              </button>
              <button
                className="text-button"
                type="button"
                onClick={() => setEditing(false)}
              >
                Cancel edit
              </button>
            </div>
          </form>
        )}
        <div className="edi-actions edi-release-actions">
          <button
            className="soft-button"
            disabled={blocked || editing || !!current.dispatch}
            onClick={() => act({ type: "approve" })}
          >
            <FileCheck2 size={16} />
            {current.approval ? "Reapprove PO version" : "Approve PO version"}
          </button>
          <button
            className="primary-button"
            disabled={
              blocked || editing || !current.approval || !!current.dispatch
            }
            onClick={() => act({ type: "release" })}
          >
            <Send size={16} /> Generate & release test 850
          </button>
        </div>
        {current.approval && (
          <p className="edi-caption">
            Approved by {current.approval.name} for v
            {current.approval.snapshot.orderVersion}. Expires{" "}
            {new Date(current.approval.expiresAt).toLocaleTimeString("en-CA")}.
          </p>
        )}
      </div>

      <div className="edi-card">
        <div className="edi-card-head">
          <h2>2. Simulate supplier response</h2>
          <span className="edi-badge">855 acknowledgment</span>
        </div>
        <p>
          The supplier reads the released 850 JSON, separately from your
          editable draft.
        </p>
        <div className="edi-actions">
          <label className="edi-scenario">
            Supplier scenario
            <select
              value={scenario}
              onChange={(e) => setScenario(e.target.value as SupplierScenario)}
              disabled={
                !current.dispatch ||
                (!!current.response && !awaitingCorrection) ||
                blocked
              }
            >
              <option value="exact">Accept all terms exactly</option>
              <option value="changed">
                Propose price + CAD 0.15 and delivery + 5 days
              </option>
              <option value="partial">
                Accept 60% of line 1; backorder remainder
              </option>
              <option value="rejected">Reject the order</option>
            </select>
          </label>
          <button
            className="soft-button"
            disabled={
              blocked ||
              !current.dispatch ||
              (!!current.response && !awaitingCorrection)
            }
            onClick={() => act({ type: "simulate", scenario })}
          >
            {awaitingCorrection
              ? "Receive corrected test 855"
              : "Receive test 855"}
          </button>
        </div>
        {!current.dispatch && (
          <p className="edi-caption">
            Approve and release the PO to enable the supplier simulator.
          </p>
        )}
        {comparison && (
          <div className={comparison.exact ? "edi-match" : "edi-comparison"}>
            {comparison.exact ? (
              <p>
                <CheckCircle2 size={18} /> All required terms and lines match.
                Commercially confirmed in this local proof.
              </p>
            ) : (
              <>
                <h3>
                  {awaitingCorrection
                    ? "Buyer requested a corrected response"
                    : current.review?.decision === "reject"
                      ? "Buyer rejected the proposal"
                      : "Supplier terms need buyer review"}
                </h3>
                <p>
                  {money(comparison.amountDifferenceCents)} total difference ·{" "}
                  {comparison.latestDeliveryDelta} calendar days later at most.
                  The released PO stays unchanged.
                </p>
                <div className="edi-table-wrap">
                  <table>
                    <caption className="sr-only">
                      Differences between the released PO and supplier
                      acknowledgment
                    </caption>
                    <thead>
                      <tr>
                        <th>Field</th>
                        <th>Released PO</th>
                        <th>Supplier 855</th>
                        <th>Impact</th>
                      </tr>
                    </thead>
                    <tbody>
                      {comparison.differences.map((diff) => (
                        <tr key={diff.field}>
                          <td>{diff.field}</td>
                          <td>{diff.approved}</td>
                          <td>{diff.supplier}</td>
                          <td>{diff.impact ?? "Review required"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {reviewOpen && (
        <div className="edi-review" aria-label="Buyer review">
          <h2>3. Buyer review</h2>
          <p>
            Decision owner: <strong>{user.name}</strong>. This 855 has not
            confirmed the order.
          </p>
          <label>
            Buyer review note
            <textarea
              maxLength={1000}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Explain the decision or the correction required."
            />
          </label>
          <div className="edi-actions">
            <button
              className="soft-button"
              disabled={blocked || !note.trim()}
              onClick={() =>
                act({ type: "review", decision: "correction", note })
              }
            >
              Request supplier correction
            </button>
            <button
              className="soft-button"
              disabled={blocked || !note.trim()}
              onClick={() => act({ type: "review", decision: "reject", note })}
            >
              Reject proposed changes
            </button>
            <button
              className="primary-button"
              disabled={blocked || !note.trim() || !canRevise}
              onClick={() => act({ type: "review", decision: "revise", note })}
            >
              Prepare revised PO
            </button>
          </div>
          <p className="edi-caption">
            Preparing a revision archives this response and clears PO approval.
            Reapproval and a new supplier acceptance are required. This local
            replay does not implement a production 860 change workflow.
          </p>
        </div>
      )}
      {current.review && (
        <div className="edi-card">
          <h2>Buyer decision recorded</h2>
          <p>
            {current.review.actor}: {current.review.note}
          </p>
          <p className="edi-caption">
            Response {current.review.responseId} ·{" "}
            {new Date(current.review.at).toLocaleString("en-CA")}
          </p>
        </div>
      )}

      <details className="edi-card">
        <summary>Integration detail & downloads</summary>
        <p className="edi-caption">
          Restricted X12 004010 test 850 and local typed JSON. These fixtures
          are not certified for a trading partner or validated against
          Orderful’s API schema.
        </p>
        <div className="edi-actions">
          <button
            className="soft-button"
            disabled={!current.dispatch}
            onClick={() =>
              download(
                `${filename}-850.edi`,
                current.dispatch!.x12,
                "text/plain",
              )
            }
          >
            <Download size={15} />
            850 X12
          </button>
          <button
            className="soft-button"
            disabled={!current.dispatch}
            onClick={() =>
              download(
                `${filename}-850.json`,
                JSON.stringify(current.dispatch!.document, null, 2),
              )
            }
          >
            850 JSON
          </button>
          <button
            className="soft-button"
            disabled={!current.response}
            onClick={() =>
              download(
                `${filename}-855.json`,
                JSON.stringify(current.response, null, 2),
              )
            }
          >
            855 JSON
          </button>
          <button
            className="soft-button"
            onClick={() =>
              download(
                `${filename}-local-evidence.json`,
                JSON.stringify(state, null, 2),
              )
            }
          >
            Evidence & history
          </button>
        </div>
        {current.dispatch && (
          <pre aria-label="Generated X12 850">{current.dispatch.x12}</pre>
        )}
        {current.response && (
          <pre aria-label="Received local 855">
            {JSON.stringify(current.response, null, 2)}
          </pre>
        )}
      </details>
      <details className="edi-card" open={state.events.length > 0}>
        <summary>
          Audit trail · {state.events.length} events · {state.history.length}{" "}
          archived snapshots
        </summary>
        {!state.events.length ? (
          <p>No approval or interchange has occurred.</p>
        ) : (
          <ol className="edi-timeline">
            {state.events.map((event, index) => (
              <li key={index}>
                <strong>{event.action}</strong>
                <span>
                  {event.actor} · PO v{event.orderVersion} ·{" "}
                  {new Date(event.at).toLocaleString("en-CA")}
                  {event.reference ? ` · ${event.reference}` : ""}
                </span>
              </li>
            ))}
          </ol>
        )}
      </details>
    </section>
  );
}
