import type { Requisition, Status } from "./types";

export const statusNames: Record<Status, string> = {
  SUBMITTED: "Submitted",
  AWAITING_SUPPLIER_QUOTE: "Awaiting supplier quote",
  QUEUED_FOR_NEGOTIATION: "Queued for negotiation",
  NEGOTIATING: "Negotiating",
  AWAITING_HUMAN_REVIEW: "Awaiting human review",
  AGREED: "Agreed",
  WALKED_AWAY: "Walked away",
  RENEGOTIATING: "Renegotiating",
  CLOSED: "Closed",
};

export default function NegotiationStatus({
  status,
  runState,
}: {
  status: Status;
  runState?: Requisition["run_state"];
}) {
  const failed = status === "NEGOTIATING" && runState === "FAILED";
  return (
    <span
      className={`status status-${failed ? "run-failed" : status.toLowerCase()}`}
      title={status}
    >
      <i aria-hidden="true" />
      {statusNames[status]}
      {failed && " · Run failed"}
      {status === "NEGOTIATING" && runState === "CLAIMED" && " · Claimed"}
    </span>
  );
}
