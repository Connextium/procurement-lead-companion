import {
  Check,
  CircleAlert,
  Clock,
  FileText,
  LoaderCircle,
  MessageSquare,
} from "lucide-react";
import type { Requisition, Status } from "./types";

const currentStage: Record<Exclude<Status, "CLOSED">, number> = {
  SUBMITTED: 0,
  AWAITING_SUPPLIER_QUOTE: 0,
  QUEUED_FOR_NEGOTIATION: 1,
  NEGOTIATING: 2,
  AWAITING_HUMAN_REVIEW: 3,
  AGREED: 3,
  WALKED_AWAY: 3,
  RENEGOTIATING: 3,
};

const decisionStageTitles: Partial<Record<Status, string>> = {
  AGREED: "Agreement recorded",
  WALKED_AWAY: "Negotiation closed",
  RENEGOTIATING: "Follow-up conversation started",
};

export default function NegotiationProgress({
  requisition,
  onPrepareQuote,
}: {
  requisition: Requisition;
  onPrepareQuote?: () => void;
}) {
  const { status, requisition_id, flow_run_id, run_state, closed_from_status } =
    requisition;
  const closed = status === "CLOSED";
  const stageStatus = closed ? closed_from_status : status;
  const activeStage = stageStatus ? currentStage[stageStatus] : -1;
  const failed = stageStatus === "NEGOTIATING" && run_state === "FAILED";
  const closedDuringRun = closed && stageStatus === "NEGOTIATING";
  const runUpdates = {
    CLAIMED: "Awaiting a run ID.",
    RUNNING: "Awaiting the run result.",
    SUCCEEDED: "Result received.",
    FAILED: "Run failed.",
  };
  const stages = [
    {
      id: "quote",
      title: "Opening quote",
      icon: FileText,
      detail: !closed && activeStage === 0 && (
        <>
          <p>
            {onPrepareQuote
              ? "Add your private mandate and a shared opening quote."
              : "Waiting for the supplier’s opening quote."}
          </p>
          {onPrepareQuote && (
            <button
              type="button"
              className="primary-button"
              onClick={onPrepareQuote}
            >
              Prepare quote
            </button>
          )}
        </>
      ),
    },
    {
      id: "queue",
      title: "In the queue",
      icon: Clock,
      detail: (
        <p>
          Requisition ID <code>{requisition_id}</code>
        </p>
      ),
    },
    {
      id: "run",
      title: closedDuringRun
        ? "Negotiation run"
        : failed
          ? "Negotiation run failed"
          : "Negotiation in progress",
      icon: failed ? CircleAlert : LoaderCircle,
      detail: (
        <>
          {flow_run_id ? (
            <p>
              Run ID <code>{flow_run_id}</code>
            </p>
          ) : status === "NEGOTIATING" ? (
            <p>{failed ? "Run ID unavailable." : "Waiting for a run ID."}</p>
          ) : null}
          {closedDuringRun && run_state && <p>{runUpdates[run_state]}</p>}
        </>
      ),
    },
    {
      id: "ready",
      title: decisionStageTitles[status] ?? "Ready for the next conversation",
      icon: MessageSquare,
      detail: status === "AWAITING_HUMAN_REVIEW" && (
        <p>Review the outcome and documents below.</p>
      ),
    },
  ];

  return (
    <ol
      className="negotiation-progress"
      aria-label="Negotiation progress"
      role="list"
    >
      {stages.map(({ id, title, icon: Icon, detail }, index) => {
        const current = index === activeStage;
        const complete = index < activeStage;
        return (
          <li
            className="negotiation-stage"
            key={id}
            data-state={
              current
                ? closed
                  ? "closed"
                  : "active"
                : complete
                  ? "complete"
                  : "upcoming"
            }
            data-failed={id === "run" && failed ? "true" : undefined}
            aria-current={current ? "step" : undefined}
          >
            <span className="negotiation-stage-icon" aria-hidden="true">
              {complete ? (
                <Check size={17} />
              ) : (
                <Icon
                  size={17}
                  className={
                    id === "run" && current && !failed && !closed
                      ? "spin"
                      : undefined
                  }
                />
              )}
            </span>
            <div>
              <div className="negotiation-stage-heading">
                <h2>{title}</h2>
                {current && (
                  <span className="negotiation-stage-current">
                    {closed ? "Closed" : "Current"}
                  </span>
                )}
                {complete && <span className="sr-only">Completed</span>}
              </div>
              {detail}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
