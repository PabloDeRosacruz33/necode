import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  buildT3ProjectFileJsonSchema,
  parseT3ProjectFile,
  T3ProjectFileFromJson,
} from "./t3ProjectFile.ts";

const decodeJson = Schema.decodeUnknownSync(T3ProjectFileFromJson);

// Necode: the fields Necode adds to t3.json must stay in the published schema.
describe("buildT3ProjectFileJsonSchema", () => {
  it("documents Necode's fields", () => {
    const schema = buildT3ProjectFileJsonSchema() as {
      properties: Record<
        string,
        { description?: string; items?: { properties: Record<string, unknown> } }
      >;
    };

    expect(Object.keys(schema.properties)).toEqual(
      expect.arrayContaining([
        "agentActions",
        "integrationBranch",
        "iosSimulator",
        "macApp",
        "preMergeCheck",
      ]),
    );
    expect(schema.properties.integrationBranch?.description).toContain("merge into");
    expect(schema.properties.preMergeCheck?.description).toContain("must succeed");
    expect(Object.keys(schema.properties.scripts?.items?.properties ?? {})).toContain(
      "runBeforeMerge",
    );
  });
});

describe("agentActions", () => {
  it("reads the buttons that hand a job to an agent", () => {
    const file = parseT3ProjectFile(
      JSON.stringify({ agentActions: [{ name: " Ultra Deploy ", prompt: "Despliega todo" }] }),
    );
    expect(file?.agentActions).toEqual([{ name: "Ultra Deploy", prompt: "Despliega todo" }]);
  });
});

describe("T3ProjectFileFromJson", () => {
  it("decodes lenient JSONC with comments and trailing commas", () => {
    const decoded = decodeJson(`{
      // team scripts
      "iconPath": "assets/logo.svg",
      "scripts": [
        { "name": "Dev", "command": "pnpm dev", "stopOnSettle": true, },
      ],
    }`);

    expect(decoded.iconPath).toBe("assets/logo.svg");
    expect(decoded.scripts?.[0]).toEqual({ name: "Dev", command: "pnpm dev", stopOnSettle: true });
  });
});
