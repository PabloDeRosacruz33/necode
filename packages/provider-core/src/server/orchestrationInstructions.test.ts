import { assert, describe, it } from "@effect/vitest";

import {
  T3_CODE_DEVICE_TOOL_INSTRUCTIONS,
  t3AcpPromptWithInstructions,
  t3OrchestrationPrompt,
  t3OrchestrationSystemPrompt,
} from "./orchestrationInstructions.ts";

const PROCESS_RULE_HEADINGS = [
  "## T3 Code orchestration",
  "### Visuals and preview",
  "## T3 Code browser",
  "<merge_protocol>",
  "<pull_request_linking>",
];

describe("T3 device instructions", () => {
  it("reach OpenCode and Cursor only when the session holds device access", () => {
    const prompt = (input: {
      readonly granted: boolean;
      readonly orchestrationDelivered: boolean;
      readonly delivered: boolean;
    }) =>
      t3OrchestrationPrompt({
        prompt: "Check the login screen.",
        hasT3Mcp: true,
        hasDeviceTools: input.granted,
        orchestrationDelivered: input.orchestrationDelivered,
        deviceInstructionsDelivered: input.delivered,
      });
    assert.include(t3OrchestrationSystemPrompt(true, true), T3_CODE_DEVICE_TOOL_INSTRUCTIONS);
    assert.isUndefined(t3OrchestrationSystemPrompt(true, false));
    assert.isUndefined(t3OrchestrationSystemPrompt(false, true));

    assert.include(
      prompt({ granted: true, orchestrationDelivered: false, delivered: false }),
      T3_CODE_DEVICE_TOOL_INSTRUCTIONS,
    );
    assert.equal(
      prompt({ granted: false, orchestrationDelivered: false, delivered: false }),
      "Check the login screen.",
    );
    assert.include(
      prompt({ granted: true, orchestrationDelivered: true, delivered: false }),
      T3_CODE_DEVICE_TOOL_INSTRUCTIONS,
    );
    assert.equal(
      prompt({ granted: true, orchestrationDelivered: true, delivered: true }),
      "Check the login screen.",
    );
  });

  it("send a provider's own guidance until it is delivered", () => {
    const providerRun = (providerInstructionsDelivered: boolean) =>
      t3OrchestrationPrompt({
        prompt: "Check the login screen.",
        hasT3Mcp: true,
        hasDeviceTools: false,
        orchestrationDelivered: false,
        deviceInstructionsDelivered: false,
        providerInstructions: "Mark awaited shells.",
        providerInstructionsDelivered,
      });
    assert.include(providerRun(false), "Mark awaited shells.");
    for (const heading of PROCESS_RULE_HEADINGS) assert.notInclude(providerRun(false), heading);
    assert.equal(providerRun(true), "Check the login screen.");
  });

  it("reach ACP agents again when device access changes mid-thread", () => {
    const state = {
      interactionMode: "default",
      hasT3Mcp: true,
      hasDeviceTools: false,
    } as const;
    const withDevices = t3AcpPromptWithInstructions({
      prompt: "Check the login screen.",
      state: { ...state, hasDeviceTools: true },
      previousState: state,
    });
    assert.include(withDevices, T3_CODE_DEVICE_TOOL_INSTRUCTIONS);
    const first = t3AcpPromptWithInstructions({ prompt: "Hi.", state });
    for (const heading of PROCESS_RULE_HEADINGS) assert.notInclude(first, heading);
    assert.equal(
      t3AcpPromptWithInstructions({ prompt: "Again.", state, previousState: state }),
      "Again.",
    );
    assert.notInclude(first, "## T3 Code devices");
    const withProxy = t3AcpPromptWithInstructions({
      prompt: "Render a chart.",
      state: { ...state, toolExposure: "deferred-proxy" },
    });
    assert.include(withProxy, "including `delegate_task`");
    assert.include(withProxy, "tool_call({ name, arguments })");
    assert.notInclude(first, "tool_call(");
  });
});
