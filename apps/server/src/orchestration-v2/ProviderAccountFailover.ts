/**
 * Necode: work sent to an account (provider instance) at its usage limit moves to another account
 * of the same provider that serves the model and has room. Limited means a run hit a limit that
 * has not reset, or a window that applies to the model is at 100%; a full Fable window spares Opus.
 */
import type { ModelSelection, ProjectId, ServerProvider } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

import { windowLimitsModel } from "../provider/claudeUsageLimits.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";

const windowsFor = (provider: ServerProvider, model: string) =>
  (provider.usageLimits?.windows ?? []).filter((window) => windowLimitsModel(window, model));

/** A run's limit may be its model's alone; limits of the whole account show in its windows. */
export const limitKey = (instanceId: string, model: string) => `${instanceId}\u0000${model}`;

export function providerLimitedUntil(
  provider: ServerProvider,
  model: string,
  reportedResets: ReadonlyMap<string, number>,
  nowMs: number,
): number | null {
  const resets = [reportedResets.get(limitKey(provider.instanceId, model)) ?? 0];
  for (const window of windowsFor(provider, model)) {
    if (window.usedPercent >= 100 && window.resetsAt !== undefined) {
      resets.push(Date.parse(window.resetsAt));
    }
  }
  const until = Math.max(...resets.filter(Number.isFinite));
  return until > nowMs ? until : null;
}

/** Highest share used across the windows that apply to `model`; none reported counts as empty. */
const usedPercent = (provider: ServerProvider, model: string) =>
  Math.max(0, ...windowsFor(provider, model).map((window) => window.usedPercent));

/**
 * The account `selection` should move to, or null when its own account is not limited or no
 * other account of the same provider can serve the model. Prefers the account with most room.
 */
export function pickFailoverProvider(input: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly selection: ModelSelection;
  readonly reportedResets: ReadonlyMap<string, number>;
  readonly nowMs: number;
  readonly enabledForProject: (provider: ServerProvider) => boolean;
}): ServerProvider | null {
  const source = input.providers.find(
    (provider) => provider.instanceId === input.selection.instanceId,
  );
  if (
    source === undefined ||
    providerLimitedUntil(source, input.selection.model, input.reportedResets, input.nowMs) === null
  ) {
    return null;
  }
  const candidates = input.providers.filter(
    (provider) =>
      provider.instanceId !== source.instanceId &&
      provider.driver === source.driver &&
      provider.enabled &&
      provider.installed &&
      provider.status !== "error" &&
      provider.status !== "disabled" &&
      provider.auth.status !== "unauthenticated" &&
      provider.models.some((model) => model.slug === input.selection.model) &&
      providerLimitedUntil(provider, input.selection.model, input.reportedResets, input.nowMs) ===
        null &&
      input.enabledForProject(provider),
  );
  const model = input.selection.model;
  return (
    candidates.toSorted((left, right) => usedPercent(left, model) - usedPercent(right, model))[0] ??
    null
  );
}

export interface FailoverRoute {
  readonly selection: ModelSelection;
  readonly from: ServerProvider;
  readonly to: ServerProvider;
}

export class ProviderAccountFailover extends Context.Service<
  ProviderAccountFailover,
  {
    /** Records a usage limit a run hit, so later work for that model avoids the account until `resetAt`. */
    readonly reportLimit: (selection: ModelSelection, resetAt: string) => Effect.Effect<void>;
    /** Where work for `selection` should run now, or null to keep it on its own account. */
    readonly route: (input: {
      readonly selection: ModelSelection;
      readonly projectId: ProjectId;
    }) => Effect.Effect<FailoverRoute | null>;
  }
>()("t3/orchestration-v2/ProviderAccountFailover") {}

export const providerLabel = (provider: ServerProvider) =>
  provider.displayName ?? provider.auth.email ?? provider.instanceId;

export const layer = Layer.effect(
  ProviderAccountFailover,
  Effect.gen(function* () {
    // Absent in runtimes without provider snapshots (some tests); routing is then off.
    const providerRegistry = yield* Effect.serviceOption(ProviderRegistry.ProviderRegistry);
    const serverSettings = yield* ServerSettings.ServerSettingsService;
    const reportedResets = yield* Ref.make(new Map<string, number>());

    return ProviderAccountFailover.of({
      reportLimit: Effect.fn("ProviderAccountFailover.reportLimit")((selection, resetAt) =>
        Ref.update(reportedResets, (current) => {
          const key = limitKey(selection.instanceId, selection.model);
          const resetMs = Date.parse(resetAt);
          if (!Number.isFinite(resetMs) || resetMs <= (current.get(key) ?? 0)) {
            return current;
          }
          return new Map(current).set(key, resetMs);
        }),
      ),
      route: Effect.fn("ProviderAccountFailover.route")(
        function* ({ selection, projectId }) {
          if (providerRegistry._tag === "None") return null;
          const providers = yield* providerRegistry.value.getProviders;
          const settings = yield* serverSettings.getSettings;
          const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
          const to = pickFailoverProvider({
            providers,
            selection,
            reportedResets: yield* Ref.get(reportedResets),
            nowMs,
            // The registry already reflects machine settings; a project can still turn one off.
            enabledForProject: (provider) =>
              settings.projectSettingsOverrides[projectId]?.providerInstances?.[provider.instanceId]
                ?.enabled ?? true,
          });
          const from = providers.find((provider) => provider.instanceId === selection.instanceId);
          if (to === null || from === undefined) return null;
          return { selection: { ...selection, instanceId: to.instanceId }, from, to };
        },
        // Routing is a best effort: if settings cannot be read, work stays where it was sent.
        Effect.catchCause(() => Effect.succeed(null)),
      ),
    });
  }),
);
