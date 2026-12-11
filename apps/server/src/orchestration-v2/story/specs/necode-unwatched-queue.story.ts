import { assert, describe, it } from "@effect/vitest";
import type { ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { Story, Thread } from "../Story.ts";
import type { CommandBuilder } from "../ThreadCommands.ts";

// Necode: a message another thread sent (t3_thread_send) has no person watching this queue, so a
// restart must not hold it for someone to release.
const queueFromThread = (threadId: ThreadId, sender: ThreadId, text: string): CommandBuilder => ({
  _tag: "CommandBuilder",
  label: `queue from ${sender}`,
  threadId,
  build: (ctx, tid) =>
    Effect.succeed({
      type: "message.dispatch",
      commandId: ctx.nextCommandId("thread-send"),
      threadId: tid,
      messageId: ctx.nextMessageId("thread-send"),
      text,
      attachments: [],
      dispatchMode: { type: "queue_after_active" },
      createdBy: "agent",
      creationSource: "mcp",
      senderThreadId: sender,
    }),
});

describe("Spec: Necode queues nobody watches", () => {
  const story = Story.make({
    name: "necode-unwatched-queue",
    continueThreadsAfterServerUpdate: false,
  });

  it.effect("keeps a message from another thread deliverable after restart", () => {
    const t1 = Thread.ref("restart-thread-sent");
    return story(
      Story.runningTurn(t1, "long task"),
      Story.when(queueFromThread(t1, Thread.ref("coordinator"), "report from the coordinator")),
      Story.reconcile("startup"),
      Story.projection(t1, (p) => {
        assert.isFalse(p.runs.some((run) => run.queueHeld === true));
      }),
    );
  });
});
