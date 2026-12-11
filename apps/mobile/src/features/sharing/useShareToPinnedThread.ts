import { CommandId, EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts";
import { useEffect, useMemo } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { rootNavigationRef } from "../../lib/rootNavigation";
import { uuidv4 } from "../../lib/uuid";
import { appAtomRegistry } from "../../state/atom-registry";
import { useProjects, useThreadShells } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { enqueueThreadOutboxMessage } from "../../state/thread-outbox";
import { scheduleUnusedComposerAttachmentCleanup } from "../../state/use-composer-drafts";
import { selectWorkspaceDetail } from "../layout/workspace/workspace-detail-selection";
import {
  selectIncomingShareAttachmentsForServer,
  type IncomingShareDraft,
} from "./incoming-share-model";
import { parsePickedShareTarget, pinnedShareTargets, sharedMessageText } from "./share-targets";
import { publishPinnedShareTargets, takePickedShareTarget } from "./share-targets-native";

/** Keeps the share extension's list of pinned threads (and iOS's suggestions) current. */
export function usePublishPinnedShareTargets(): void {
  const threads = useThreadShells();
  const projects = useProjects();
  const targetsJson = useMemo(
    () => JSON.stringify(pinnedShareTargets(threads, projects)),
    [threads, projects],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors pinned threads into the share extension's App Group
  useEffect(() => {
    publishPinnedShareTargets(JSON.parse(targetsJson));
  }, [targetsJson]);
}

/** Null-rendering host for usePublishPinnedShareTargets, so thread changes re-render only it. */
export function PinnedShareTargetsPublisher(): null {
  usePublishPinnedShareTargets();
  return null;
}

// Shares sent to a pinned thread; the "Start a task" draft leaves them alone.
const sharesTakenByPinnedThread = new Set<string>();

export function isShareTakenByPinnedThread(shareId: string): boolean {
  return sharesTakenByPinnedThread.has(shareId);
}

/**
 * Sends `share` straight to the pinned thread the person picked in the share extension, then
 * opens that thread. Returns false (and does nothing) when no thread was picked. Called by the
 * incoming-share inbox before it presents a new-task draft for the share.
 */
export function routeShareToPinnedThread(
  share: IncomingShareDraft,
  consumeShare: (shareId: string) => Promise<void>,
): boolean {
  if (sharesTakenByPinnedThread.has(share.id)) return true;
  const picked = parsePickedShareTarget(takePickedShareTarget(), Date.now());
  if (picked === null) return false;
  sharesTakenByPinnedThread.add(share.id);
  const environmentId = EnvironmentId.make(picked.environmentId);
  const threadId = ThreadId.make(picked.threadId);
  void (async () => {
    const selected = selectIncomingShareAttachmentsForServer({
      attachments: share.attachments,
      serverConfig: appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId)),
    });
    // Before the server's limits are known, send everything; the server still checks them.
    const attachments = selected.status === "pending" ? share.attachments : selected.attachments;
    await enqueueThreadOutboxMessage({
      environmentId,
      threadId,
      messageId: MessageId.make(uuidv4()),
      commandId: CommandId.make(uuidv4()),
      text: sharedMessageText(picked.comment, share.text),
      attachments,
      dispatchMode: "queue",
      createdAt: new Date().toISOString(),
    });
    await consumeShare(share.id);
    const sent = new Set(attachments.map((attachment) => attachment.id));
    scheduleUnusedComposerAttachmentCleanup(
      share.attachments.filter((attachment) => !sent.has(attachment.id)),
    );
    if (rootNavigationRef.isReady()) {
      rootNavigationRef.dispatch(
        selectWorkspaceDetail({ name: "Thread", params: { environmentId, threadId } }),
      );
    }
    const warnings = [
      ...share.warnings,
      ...(selected.status === "pending" ? [] : selected.warnings),
    ];
    if (warnings.length > 0) {
      Dialog.alert("Some shared content was skipped", warnings.join("\n"));
    }
  })().catch((error: unknown) => {
    sharesTakenByPinnedThread.delete(share.id);
    Dialog.alert(
      "Could not send to the thread",
      error instanceof Error ? error.message : "The share stays in Necode; try again.",
    );
  });
  return true;
}
