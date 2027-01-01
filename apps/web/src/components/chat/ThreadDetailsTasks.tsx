import type { OrchestrationV2PlanStep } from "@t3tools/contracts";
import { CheckIcon, ChevronDownIcon, CircleDotIcon, CircleIcon } from "lucide-react";
import { msg, useGT, useMessages, type Msg } from "gt-react";
import { useState } from "react";

import { cn } from "../../lib/utils";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { type TaskListPlan } from "../../session-logic";
import { Button } from "../ui/button";
import { ThreadDetailsSection } from "./ThreadDetailsSection";

const STATUS_LABEL = {
  pending: msg({ context: "task step that has not started" })`Pending`,
  running: msg("Running"),
  completed: msg("Completed"),
} satisfies Record<OrchestrationV2PlanStep["status"], string | Msg>;

/** Running work comes first in the preview. Expanding always restores the agent's plan order. */
export function ThreadDetailsTasks({
  plan,
  compact,
}: {
  readonly plan: TaskListPlan;
  readonly compact: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const [expanded, setExpanded] = useState(false);
  const done = plan.steps.filter((step) => step.status === "completed").length;
  const running = plan.steps.filter((step) => step.status === "running");
  const pending = plan.steps.find((step) => step.status === "pending");
  const current = running[0] ?? pending;
  const next = running[1] ?? (running.length > 0 ? pending : undefined);
  const preview = current ? (next ? [current, next] : [current]) : [];
  if (plan.steps.length === 0) return null;
  const count = (
    <span
      className={cn(
        "text-xs font-medium tabular-nums",
        done === plan.steps.length ? "text-success-foreground" : "text-foreground",
      )}
    >
      {done}/{plan.steps.length}
    </span>
  );

  const toggle = (
    <Button
      variant="ghost-muted"
      size="micro"
      aria-expanded={expanded}
      aria-label={
        expanded
          ? gt`Collapse tasks, ${{ done }} of ${{ total: plan.steps.length }} completed`
          : gt`Expand tasks, ${{ done }} of ${{ total: plan.steps.length }} completed`
      }
      onClick={() => setExpanded((value) => !value)}
    >
      {count}
      <ChevronDownIcon
        aria-hidden
        className={cn(
          "size-3 shrink-0 transition-transform motion-reduce:transition-none",
          !expanded && "-rotate-90 rtl:rotate-90",
        )}
      />
    </Button>
  );

  return (
    <ThreadDetailsSection
      headingId="thread-details-tasks-heading"
      title={gt`Tasks`}
      showHeading={false}
      data-thread-details-compact-rows
    >
      <div className="flex min-h-6 min-w-0 items-center gap-2 px-2.5 text-xs">
        <h3 className="shrink-0 font-semibold text-foreground">{gt`Tasks`}</h3>
        {compact && !expanded ? (
          <span className="min-w-0 flex-1 truncate text-muted-foreground">
            {current?.text ?? gt`All done`}
          </span>
        ) : (
          <span
            role="progressbar"
            aria-label={gt`Tasks`}
            aria-valuenow={done}
            aria-valuemin={0}
            aria-valuemax={plan.steps.length}
            className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-muted-foreground/20 forced-colors:outline"
          >
            <span
              className={cn(
                "block h-full rounded-full forced-colors:bg-[Highlight]",
                done === plan.steps.length ? "bg-success" : "bg-primary",
              )}
              style={{ width: `${(done / plan.steps.length) * 100}%` }}
            />
          </span>
        )}
        {toggle}
      </div>
      <ul
        data-thread-details-task-list
        className={cn(
          "mt-1 flex max-h-48 flex-col overflow-y-auto text-xs",
          compact && !expanded && "hidden",
        )}
      >
        {!expanded && !current ? (
          <li className="px-2.5 py-1 text-muted-foreground/60">{gt`All done`}</li>
        ) : null}
        {(expanded ? plan.steps : preview).map((step) => (
          <li key={step.id} className="flex min-w-0 items-start gap-2 px-2.5 py-1">
            <span
              aria-hidden
              className={cn(
                "flex h-4 shrink-0 items-center [&>svg]:size-3.5",
                step.status === "completed"
                  ? "text-success"
                  : step.status === "running"
                    ? "text-primary"
                    : "text-muted-foreground",
              )}
            >
              {step.status === "completed" ? (
                <CheckIcon />
              ) : step.status === "running" ? (
                <CircleDotIcon />
              ) : (
                <CircleIcon />
              )}
            </span>
            <span
              className={cn(
                "min-w-0 flex-1 wrap-anywhere",
                step.status === "completed"
                  ? "text-muted-foreground"
                  : step.status === "running"
                    ? "font-medium text-foreground"
                    : "text-muted-foreground",
                !expanded && "line-clamp-2",
              )}
            >
              <span className="sr-only">{m(STATUS_LABEL[step.status])}: </span>
              {!expanded && step === next && step.status === "pending" ? (
                <span className="me-1.5 text-2xs font-medium">{gt`Up next`}</span>
              ) : null}
              <bdi>{step.text}</bdi>
            </span>
            {step.durationMs !== undefined ? (
              <span className="shrink-0 text-2xs/4 text-muted-foreground tabular-nums">
                {formatDuration(step.durationMs, m)}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
    </ThreadDetailsSection>
  );
}
