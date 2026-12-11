import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2Run,
  OrchestrationV2ThreadProjection,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

/**
 * A message another thread sent (t3_thread_send). Nobody watches another
 * thread's queue, so a stop or a restart does not hold it for a person to
 * release: it starts once the thread is free. On 2026-10-22 a Necode update
 * held three such messages and no one ever read them.
 */
export function isThreadSentMessage(
  message: Pick<OrchestrationV2ConversationMessage, "senderThreadId" | "createdBy">,
): boolean {
  return message.senderThreadId !== undefined && message.createdBy === "agent";
}

/**
 * Whether nobody is watching for this message: another thread's, or a scheduled task's. A stop or a
 * restart must not hold a queue that has one, because no person would come to release it. On
 * 2026-11-02 a restart held a scheduled message, every later one was born held behind it, and the
 * Coordinador's queue stayed stuck for a day.
 */
export function isUnwatchedMessage(
  message: Pick<
    OrchestrationV2ConversationMessage,
    "senderThreadId" | "createdBy" | "scheduledTaskId"
  >,
): boolean {
  return isThreadSentMessage(message) || message.scheduledTaskId !== undefined;
}

// Stored queue positions only order runs within one of these lanes; nothing keeps them comparable
// across lanes, so each lane is ordered by itself.
const LANES = ["completion", "notification", "message"] as const;

function queueLane(
  message: Pick<OrchestrationV2ConversationMessage, "delegatedCompletion" | "notification">,
): (typeof LANES)[number] {
  if (message.delegatedCompletion !== undefined) return "completion";
  return message.notification === undefined ? "message" : "notification";
}

/** A delegated completion or wake notification: delivered in request order, never moved by hand. */
export function isAutomaticCompletionRun(
  projection: Pick<OrchestrationV2ThreadProjection, "runs" | "messages">,
  run: OrchestrationV2Run,
): boolean {
  return projection.messages.some(
    (message) => message.id === run.userMessageId && queueLane(message) !== "message",
  );
}

export function queuedRunsInDeliveryOrder(
  projection: Pick<OrchestrationV2ThreadProjection, "runs" | "messages">,
): ReadonlyArray<OrchestrationV2Run> {
  const laneByMessageId = new Map(
    projection.messages.map((message) => [message.id, queueLane(message)]),
  );
  const queued = projection.runs
    .filter((run) => run.status === "queued")
    .toSorted(
      (left, right) =>
        (left.queuePosition ?? left.ordinal) - (right.queuePosition ?? right.ordinal) ||
        left.ordinal - right.ordinal,
    );
  const lanes = LANES.map((lane) => ({
    runs: queued.filter((run) => (laneByMessageId.get(run.userMessageId) ?? "message") === lane),
    index: 0,
  }));
  // Each lane keeps its queue order and the lanes interleave by request time, so no kind can
  // hold another back while more of it keeps arriving.
  const ordered: Array<OrchestrationV2Run> = [];
  for (;;) {
    let next:
      | { readonly lane: (typeof lanes)[number]; readonly run: OrchestrationV2Run }
      | undefined;
    for (const lane of lanes) {
      const run = lane.runs[lane.index];
      if (
        run !== undefined &&
        (next === undefined ||
          DateTime.toEpochMillis(run.requestedAt) < DateTime.toEpochMillis(next.run.requestedAt))
      ) {
        next = { lane, run };
      }
    }
    if (next === undefined) return ordered;
    ordered.push(next.run);
    next.lane.index += 1;
  }
}
