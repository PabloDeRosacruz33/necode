import { assert, describe, it } from "@effect/vitest";
import { ProviderDriverKind, ProviderInstanceId, type ServerProvider } from "@t3tools/contracts";

import { Story, Thread } from "../Story.ts";

// Necode: a message the account failover moves to another account says so in the thread, since
// the composer still shows the account it was sent to.
const account = (instanceId: string, displayName: string, usedPercent: number): ServerProvider => ({
  instanceId: ProviderInstanceId.make(instanceId),
  driver: ProviderDriverKind.make("claudeAgent"),
  displayName,
  enabled: true,
  installed: true,
  version: "1.0.0",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-12-15T19:00:00.000Z",
  models: [
    { slug: "claude-opus-5-5", name: "Claude Opus 5.5", isCustom: false, capabilities: null },
  ],
  slashCommands: [],
  skills: [],
  usageLimits: {
    checkedAt: "2026-12-15T19:00:00.000Z",
    windows: [
      {
        id: "seven_day",
        kind: "weekly",
        label: "Weekly",
        usedPercent,
        resetsAt: "2999-01-01T00:00:00.000Z",
      },
    ],
  },
});

describe("Spec: Necode account failover", () => {
  const story = Story.make({
    name: "necode-account-failover",
    defaultModel: { instanceId: ProviderInstanceId.make("frontera"), model: "claude-opus-5-5" },
    providers: {
      frontera: { driver: "claudeAgent" },
      admin: { driver: "claudeAgent" },
    },
    providerSnapshots: [
      account("frontera", "Claude - Frontera", 100),
      account("admin", "Necora Claude", 40),
    ],
  });

  it.effect("tells the thread which account took a rerouted message", () => {
    const t1 = Thread.ref("rerouted");
    return story(
      Story.when(Thread.create(t1)),
      Story.when(Thread.send(t1, "genera los vídeos")),
      Story.turnStarts(t1, "genera los vídeos", { provider: story.providers.admin }),
      Story.projection(t1, (p) => {
        assert.equal(p.runs[0]?.providerInstanceId, "admin");
        const notice = p.turnItems.find((item) => item.type === "system_notice");
        assert.equal(
          notice?.type === "system_notice" ? notice.message : undefined,
          "«Claude - Frontera» está al límite de uso, así que este mensaje va con «Necora Claude».",
        );
      }),
    );
  });
});
