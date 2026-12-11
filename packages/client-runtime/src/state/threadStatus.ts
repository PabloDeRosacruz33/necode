/**
 * What a thread row says about its thread, shared by the web sidebar and the mobile list so a
 * thread reads the same on every device: whether it is working, waiting on the user, or has
 * finished something the user has not looked at yet.
 */
import * as DateTime from "effect/DateTime";

import { resolveThreadConnectionStatus, type EnvironmentThreadShell } from "./models.ts";
import { hasUnseenRunFailure } from "./threadSettled.ts";

export type ThreadListStatus =
  | "connecting"
  | "reconnecting"
  | "offline"
  | "approval"
  | "input"
  | "request"
  | "preparing"
  | "working"
  | "waiting"
  | "failed"
  | "limited"
  | "ready";

export type ThreadListStatusInput = Pick<
  EnvironmentThreadShell,
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "pendingSubagentRequest"
  | "pendingGuestMessageCount"
  | "runtime"
  | "blockedOnThreadWait"
  | "connectionPhase"
  | "remoteWorking"
> & {
  readonly pendingBackgroundTasks?: EnvironmentThreadShell["pendingBackgroundTasks"] | undefined;
};

export type ThreadUnseenCompletionInput = Pick<EnvironmentThreadShell, "latestRun"> & {
  readonly lastVisitedAt?: string | null | undefined;
};

export type ThreadListRowStatusInput = ThreadListStatusInput & ThreadUnseenCompletionInput;

/**
 * The latest run finished after the user last opened the thread. A thread with no recorded
 * visit counts as read, so old threads do not all light up when a device first gets this.
 */
export function hasUnseenCompletion(thread: {
  readonly latestRun:
    | { readonly completedAt?: string | null | undefined; readonly status?: string | undefined }
    | null
    | undefined;
  readonly lastVisitedAt?: string | null | undefined;
}): boolean {
  const completedAt = thread.latestRun?.completedAt;
  if (!completedAt) return false;
  if (thread.latestRun?.status === "interrupted" || thread.latestRun?.status === "cancelled") {
    return false;
  }
  const completedAtMs = Date.parse(completedAt);
  if (Number.isNaN(completedAtMs)) return false;
  if (!thread.lastVisitedAt) return false;
  const lastVisitedAtMs = Date.parse(thread.lastVisitedAt);
  if (Number.isNaN(lastVisitedAtMs)) return true;
  return completedAtMs > lastVisitedAtMs;
}

export function resolveThreadListStatus(thread: ThreadListStatusInput): ThreadListStatus {
  if (thread.hasPendingApprovals || thread.pendingSubagentRequest === "approval") {
    return "approval";
  }
  if (thread.hasPendingUserInput || thread.pendingSubagentRequest === "user_input") {
    return "input";
  }
  // A guest is waiting on the owner; the agent's own requests come first.
  if ((thread.pendingGuestMessageCount ?? 0) > 0) {
    return "request";
  }
  const connectionStatus = resolveThreadConnectionStatus(thread);
  if (connectionStatus !== null) return connectionStatus;
  if (thread.runtime?.status === "running" && thread.blockedOnThreadWait === true) {
    return "waiting";
  }
  if (thread.runtime?.status === "preparing") {
    return "preparing";
  }
  if (
    thread.runtime !== null &&
    ["queued", "starting", "running", "waiting"].includes(thread.runtime.status)
  ) {
    return "working";
  }
  if (thread.runtime?.status === "idle") {
    return "waiting";
  }
  if (thread.remoteWorking) return "working";
  if (thread.runtime?.status === "failed") {
    return thread.runtime.lastErrorClass === "usage_limit" ? "limited" : "failed";
  }
  return "ready";
}

/** Row status: a failure the user has already opened settles to ready, like Done. */
export function resolveThreadListRowStatus(thread: ThreadListRowStatusInput): ThreadListStatus {
  const status = resolveThreadListStatus(thread);
  // A runtime failure without a failed run has nothing to date it, so it stays.
  if (status !== "failed" || thread.latestRun?.status !== "failed") return status;
  return hasUnseenRunFailure(thread) ? status : "ready";
}

/** Whether a row steps back visually: it is busy, or it is read and has nothing new. */
export function shouldRecedeThreadListRow(input: {
  readonly status: ThreadListStatus;
  readonly isUnread: boolean;
  readonly isWoke: boolean;
  readonly isActive: boolean;
  readonly isSelected: boolean;
}): boolean {
  if (
    input.isActive ||
    input.isSelected ||
    input.status === "input" ||
    input.status === "request"
  ) {
    return false;
  }
  if (input.status === "preparing" || input.status === "working" || input.status === "waiting") {
    return true;
  }
  if (input.status === "ready" || input.status === "approval") {
    return !input.isUnread && !input.isWoke;
  }
  return false;
}

export type ThreadActivityStatus =
  | "approval"
  | "input"
  | "working"
  | "waiting"
  | "failed"
  | "limited"
  | "ready";

interface ThreadRuntimeLike {
  readonly status: string;
  readonly lastErrorClass?: string | null | undefined;
}

interface ActivityInput {
  readonly hasPendingApprovals: boolean;
  readonly hasPendingUserInput: boolean;
  readonly pendingSubagentRequest?: string | null | undefined;
  readonly runtime: ThreadRuntimeLike | null;
}

const ACTIVE_RUNTIME_STATUSES = new Set(["preparing", "queued", "starting", "running", "waiting"]);

export function resolveThreadActivityStatus(thread: ActivityInput): ThreadActivityStatus {
  if (thread.hasPendingApprovals || thread.pendingSubagentRequest === "approval") return "approval";
  if (thread.hasPendingUserInput || thread.pendingSubagentRequest === "user_input") return "input";
  if (thread.runtime !== null && ACTIVE_RUNTIME_STATUSES.has(thread.runtime.status)) {
    return "working";
  }
  if (thread.runtime?.status === "idle") return "waiting";
  if (thread.runtime?.status === "failed") {
    return thread.runtime.lastErrorClass === "usage_limit" ? "limited" : "failed";
  }
  return "ready";
}

/**
 * Necode: commands an agent left running in the background (`run_in_background` builds, deploys,
 * dev servers). They do not hold the thread in Waiting, since a dev server never ends, so rows
 * show them apart.
 */
export function countRunningBackgroundCommands(
  tasks: ReadonlyArray<{ readonly kind: string }> | undefined,
): number {
  return (tasks ?? []).filter((task) => task.kind === "command").length;
}

interface LatestRunTiming {
  readonly startedAt?: string | null | undefined;
  readonly completedAt?: string | null | undefined;
}

/** A plan the agent wrote is waiting for the user to approve it. */
export function isPlanReady(thread: {
  readonly hasPendingUserInput: boolean;
  readonly interactionMode: string;
  readonly latestRun: LatestRunTiming | null | undefined;
  readonly runtime: ThreadRuntimeLike | null;
  readonly hasActionableProposedPlan: boolean;
}): boolean {
  return (
    !thread.hasPendingUserInput &&
    thread.interactionMode === "plan" &&
    Boolean(thread.latestRun?.startedAt && thread.latestRun.completedAt) &&
    thread.runtime?.status !== "running" &&
    thread.hasActionableProposedPlan
  );
}

/**
 * Records a visit, never moving a thread's marker backwards: a visit is stamped at the
 * completion the user saw, so a completion landing later still shows as new. Returns the same
 * map when nothing changes.
 */
export function markThreadVisited<T extends Readonly<Record<string, string>>>(
  visits: T,
  threadKey: string,
  visitedAt: string,
): T {
  const visitedAtMs = Date.parse(visitedAt);
  if (!Number.isFinite(visitedAtMs)) return visits;
  const previousMs = Date.parse(visits[threadKey] ?? "");
  if (Number.isFinite(previousMs) && previousMs >= visitedAtMs) return visits;
  return { ...visits, [threadKey]: visitedAt };
}

/** Puts the marker just before the latest completion, so the thread shows as unread again. */
export function markThreadUnread<T extends Readonly<Record<string, string>>>(
  visits: T,
  threadKey: string,
  latestRunCompletedAt: string | null | undefined,
): T {
  const completedAtMs = Date.parse(latestRunCompletedAt ?? "");
  if (!Number.isFinite(completedAtMs)) return visits;
  const unreadVisitedAt = DateTime.formatIso(DateTime.makeUnsafe(completedAtMs - 1));
  if (visits[threadKey] === unreadVisitedAt) return visits;
  return { ...visits, [threadKey]: unreadVisitedAt };
}
