import { ProviderDriverKind, ProviderInstanceId, type ServerProvider } from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";

import { limitKey, pickFailoverProvider, providerLimitedUntil } from "./ProviderAccountFailover.ts";

const NOW = Date.parse("2026-10-30T12:00:00.000Z");
const LATER = "2026-10-31T12:00:00.000Z";

const claude = (
  instanceId: string,
  overrides: Partial<ServerProvider> = {},
  usedPercent: number | null = null,
): ServerProvider => ({
  instanceId: ProviderInstanceId.make(instanceId),
  driver: ProviderDriverKind.make("claudeAgent"),
  enabled: true,
  installed: true,
  version: "1.0.0",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-10-30T11:59:00.000Z",
  models: [
    { slug: "claude-opus-5-5", name: "Claude Opus 5.5", isCustom: false, capabilities: null },
  ],
  slashCommands: [],
  skills: [],
  ...(usedPercent === null
    ? {}
    : {
        usageLimits: {
          checkedAt: "2026-10-30T11:59:00.000Z",
          windows: [
            { id: "five_hour", kind: "session", label: "5h", usedPercent, resetsAt: LATER },
          ],
        },
      }),
  ...overrides,
});

const selection = {
  instanceId: ProviderInstanceId.make("claudeAgent"),
  model: "claude-opus-5-5",
  options: [{ id: "effort", value: "high" }],
};

const pick = (
  providers: ReadonlyArray<ServerProvider>,
  reported: ReadonlyMap<string, number> = new Map([
    [limitKey("claudeAgent", selection.model), Date.parse(LATER)],
  ]),
) =>
  pickFailoverProvider({
    providers,
    selection,
    reportedResets: reported,
    nowMs: NOW,
    enabledForProject: () => true,
  })?.instanceId ?? null;

describe("providerLimitedUntil", () => {
  it("counts a reported limit or a full window until it resets", () => {
    const opus = "claude-opus-5-5";
    const reported = (until: number) => new Map([[limitKey("a", opus), until]]);
    expect(providerLimitedUntil(claude("a"), opus, reported(Date.parse(LATER)), NOW)).toBe(
      Date.parse(LATER),
    );
    expect(providerLimitedUntil(claude("a", {}, 100), opus, new Map(), NOW)).toBe(
      Date.parse(LATER),
    );
    expect(providerLimitedUntil(claude("a", {}, 99), opus, new Map(), NOW)).toBeNull();
    expect(providerLimitedUntil(claude("a"), opus, reported(NOW - 1), NOW)).toBeNull();
  });

  it("spares Opus on an account where only a Fable run reported a limit", () => {
    const reported = new Map([[limitKey("a", "claude-fable-5-2"), Date.parse(LATER)]]);
    expect(providerLimitedUntil(claude("a"), "claude-fable-5-2", reported, NOW)).toBe(
      Date.parse(LATER),
    );
    expect(providerLimitedUntil(claude("a"), "claude-opus-5-5", reported, NOW)).toBeNull();
    // A window of the whole account still counts for every model.
    expect(providerLimitedUntil(claude("a", {}, 100), "claude-opus-5-5", reported, NOW)).toBe(
      Date.parse(LATER),
    );
  });

  it("only counts a full model-scoped window against that model", () => {
    const fableSpent = claude("claudeAgent", {
      usageLimits: {
        checkedAt: "2026-10-30T11:59:00.000Z",
        windows: [
          { id: "seven_day", kind: "weekly", label: "Weekly", usedPercent: 78, resetsAt: LATER },
          {
            id: "seven_day_fable",
            kind: "weekly",
            label: "Weekly · Fable",
            usedPercent: 100,
            resetsAt: LATER,
          },
        ],
      },
    });
    expect(providerLimitedUntil(fableSpent, "claude-opus-5-5", new Map(), NOW)).toBeNull();
    expect(providerLimitedUntil(fableSpent, "claude-fable-5-2", new Map(), NOW)).toBe(
      Date.parse(LATER),
    );
    expect(pick([fableSpent, claude("claudeAgent_b")], new Map())).toBeNull();
  });
});

describe("pickFailoverProvider", () => {
  it("keeps work on an account that is not limited", () => {
    expect(pick([claude("claudeAgent"), claude("claudeAgent_b")], new Map())).toBeNull();
  });

  it("moves a limited account's work to the same provider's account with most room", () => {
    expect(
      pick([
        claude("claudeAgent"),
        claude("claudeAgent_b", {}, 80),
        claude("claudeAgent_c", {}, 20),
        claude("codex", { driver: ProviderDriverKind.make("codex") }),
      ]),
    ).toBe("claudeAgent_c");
  });

  it("only moves to accounts that serve the same model and can run", () => {
    expect(
      pick([
        claude("claudeAgent"),
        claude("claudeAgent_noModel", { models: [] }),
        claude("claudeAgent_off", { enabled: false }),
        claude("claudeAgent_logout", { auth: { status: "unauthenticated" } }),
        claude("claudeAgent_full", {}, 100),
      ]),
    ).toBeNull();
  });

  it("does not bounce back to an account that reported its own limit", () => {
    const reported = new Map([
      [limitKey("claudeAgent", selection.model), Date.parse(LATER)],
      [limitKey("claudeAgent_b", selection.model), Date.parse(LATER)],
    ]);
    expect(pick([claude("claudeAgent"), claude("claudeAgent_b")], reported)).toBeNull();
  });
});
