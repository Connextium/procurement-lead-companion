import {
  Check,
  CircleAlert,
  Clock,
  LoaderCircle,
  MessageSquare,
} from "lucide-react";
import type { Requisition, Status } from "./types";

const currentStage: Record<Status, number> = {
  SUBMITTED: -1,
  AWAITING_SUPPLIER_QUOTE: -1,
  QUEUED_FOR_NEGOTIATION: 0,
  NEGOTIATING: 1,
  AWAITING_HUMAN_REVIEW: 2,
  AGREED: 3,
  WALKED_AWAY: 3,
  RENEGOTIATING: 3,
};

export default function NegotiationProgress({
  requisition,
}: {
  requisition: Requisition;
}) {
  const { status, requisition_id, flow_run_id, run_state } = requisition;
  const failed = status === "NEGOTIATING" && run_state === "FAILED";
  const stages = [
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
      title: failed ? "Negotiation run failed" : "Negotiation in progress",
      icon: failed ? CircleAlert : LoaderCircle,
      detail: flow_run_id ? (
        <p>
          Run ID <code>{flow_run_id}</code>
        </p>
      ) : status === "NEGOTIATING" ? (
        <p>{failed ? "Run ID unavailable." : "Waiting for a run ID."}</p>
      ) : null,
    },
    {
      id: "ready",
      title: "Ready for the next conversation",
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
        const current = index === currentStage[status];
        const complete = index < currentStage[status];
        return (
          <li
            className="negotiation-stage"
            key={id}
            data-state={current ? "active" : complete ? "complete" : "upcoming"}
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
                    id === "run" && current && !failed ? "spin" : undefined
                  }
                />
              )}
            </span>
            <div>
              <div className="negotiation-stage-heading">
                <h2>{title}</h2>
                {current && (
                  <span className="negotiation-stage-current">Current</span>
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
