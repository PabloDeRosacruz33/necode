import * as NodeOS from "node:os";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import {
  claudeProjectDirName,
  ensureClaudeTranscriptForCwd,
  linkClaudeSharedSessions,
  makeClaudeCapabilitiesCacheKey,
  makeClaudeContinuationGroupKey,
  makeClaudeEnvironment,
  mergeClaudeProcessEnvironment,
  resolveClaudeHomePath,
} from "./ClaudeHome.ts";

it.layer(NodeServices.layer)("ClaudeHome", (it) => {
  it.effect("copies a session's transcript to the folder a thread moved to", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const claudeHome = yield* fs.makeTempDirectoryScoped({ prefix: "claude-home-" });
        const oldDir = path.join(claudeHome, "projects", claudeProjectDirName("/repo/task-a"));
        yield* fs.makeDirectory(oldDir, { recursive: true });
        yield* fs.writeFileString(path.join(oldDir, "abc.jsonl"), "{}\n");
        const input = { claudeHome, cwd: "/repo/task-b", sessionId: "abc" };

        expect(yield* ensureClaudeTranscriptForCwd(input)).toBe(true);
        const copied = path.join(claudeHome, "projects", "-repo-task-b", "abc.jsonl");
        expect(yield* fs.readFileString(copied)).toBe("{}\n");
        expect(yield* ensureClaudeTranscriptForCwd(input)).toBe(false);

        // After several moves, the fullest copy wins over shorter ones left behind.
        const stale = path.join(claudeHome, "projects", "-repo-task-c");
        yield* fs.makeDirectory(stale, { recursive: true });
        yield* fs.writeFileString(path.join(stale, "abc.jsonl"), "\n");
        yield* fs.utimes(path.join(stale, "abc.jsonl"), 1_000, 1_000);
        yield* ensureClaudeTranscriptForCwd({ ...input, cwd: "/repo/task-d" });
        const moved = path.join(claudeHome, "projects", "-repo-task-d", "abc.jsonl");
        expect(yield* fs.readFileString(moved)).toBe("{}\n");
      }),
    ),
  );

  // 2026-10-22: six permanent threads lost their conversation when merging rotated them from v1
  // to v2. Task folders are reached through a link (~/.necode/worktrees → the external disk);
  // Claude keys sessions by the physical path, and the copy went to the linked one.
  it.effect("keeps a rotated task's conversation when its folders are reached through a link", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const sandbox = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "rot-" }));
        const claudeHome = path.join(sandbox, "claude");
        const disk = path.join(sandbox, "disk", "worktrees");
        const linked = path.join(sandbox, "home", "worktrees");
        yield* fs.makeDirectory(path.join(disk, "app", "pablo", "fabulas-v1"), { recursive: true });
        yield* fs.makeDirectory(path.dirname(linked), { recursive: true });
        yield* fs.symlink(disk, linked);
        const projects = path.join(claudeHome, "projects");
        const key = (folder: string) => path.join(projects, claudeProjectDirName(folder));

        // The live session, where Claude wrote it (physical path), with its side folder…
        const live = key(path.join(disk, "app", "pablo", "fabulas-v1"));
        yield* fs.makeDirectory(path.join(live, "s1", "subagents"), { recursive: true });
        yield* fs.writeFileString(path.join(live, "s1.jsonl"), "turn 1\nturn 2\nturn 3\n");
        yield* fs.writeFileString(path.join(live, "s1", "subagents", "a.jsonl"), "sub\n");
        yield* fs.utimes(path.join(live, "s1.jsonl"), 1_000, 1_000);
        // …and an older, smaller copy under the linked path whose date is newer.
        const staleCopy = key(path.join(linked, "app", "pablo", "fabulas-v1"));
        yield* fs.makeDirectory(staleCopy, { recursive: true });
        yield* fs.writeFileString(path.join(staleCopy, "s1.jsonl"), "turn 1\n");

        // Merging removes v1 and starts v2; the thread is pointed at v2 by its linked path.
        yield* fs.remove(path.join(disk, "app", "pablo", "fabulas-v1"), { recursive: true });
        yield* fs.makeDirectory(path.join(disk, "app", "fabulas-v2"), { recursive: true });
        const cwd = path.join(linked, "app", "fabulas-v2");

        expect(yield* ensureClaudeTranscriptForCwd({ claudeHome, cwd, sessionId: "s1" })).toBe(
          true,
        );
        const resumed = key(path.join(disk, "app", "fabulas-v2"));
        expect(yield* fs.readFileString(path.join(resumed, "s1.jsonl"))).toBe(
          "turn 1\nturn 2\nturn 3\n",
        );
        expect(yield* fs.readFileString(path.join(resumed, "s1", "subagents", "a.jsonl"))).toBe(
          "sub\n",
        );
        expect(yield* fs.exists(key(cwd))).toBe(false);
        expect(yield* fs.exists(path.join(disk, "app", "pablo", "fabulas-v1"))).toBe(false);
      }),
    ),
  );

  describe("Claude home resolution", () => {
    it.effect("resolves configured Claude HOME and stamps continuation/cache keys with it", () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const homePath = "~/.claude-work";
        const resolved = path.resolve(NodeOS.homedir(), ".claude-work");

        expect(yield* resolveClaudeHomePath({ homePath })).toBe(resolved);
        expect((yield* makeClaudeEnvironment({ homePath })).CLAUDE_CONFIG_DIR).toBe(resolved);
        expect(yield* makeClaudeContinuationGroupKey({ homePath })).toBe(`claude:home:${resolved}`);
        expect(yield* makeClaudeCapabilitiesCacheKey({ binaryPath: "claude", homePath })).toBe(
          `claude\0${resolved}\0`,
        );
      }),
    );

    it.effect("uses inherited CLAUDE_CONFIG_DIR when homePath is empty", () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const inherited = path.resolve("/tmp/claude-inherited");
        const environment = { CLAUDE_CONFIG_DIR: inherited };

        expect(yield* resolveClaudeHomePath({ homePath: "" }, environment)).toBe(inherited);
        expect(yield* makeClaudeContinuationGroupKey({ homePath: "" }, environment)).toBe(
          `claude:home:${inherited}`,
        );

        const explicit = path.resolve(NodeOS.homedir(), ".claude-work");
        expect(yield* resolveClaudeHomePath({ homePath: "~/.claude-work" }, environment)).toBe(
          explicit,
        );
      }),
    );

    it.effect("lets an account share the default home's sessions without moving its login", () =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fileSystem.makeTempDirectoryScoped();
        const sharedHome = path.join(root, "claude");
        const environment = { CLAUDE_CONFIG_DIR: sharedHome };
        const account = { homePath: path.join(root, "claude-personal") };

        expect(
          yield* makeClaudeContinuationGroupKey({ ...account, shareSessions: true }, environment),
        ).toBe(yield* makeClaudeContinuationGroupKey({ homePath: "" }, environment));

        yield* linkClaudeSharedSessions(account, environment);
        yield* fileSystem.writeFileString(path.join(sharedHome, "projects", "thread.jsonl"), "{}");
        expect(
          yield* fileSystem.readFileString(path.join(account.homePath, "projects", "thread.jsonl")),
        ).toBe("{}");

        // Existing account history is never replaced by the link.
        const separate = { homePath: path.join(root, "claude-work") };
        yield* fileSystem.makeDirectory(path.join(separate.homePath, "projects"), {
          recursive: true,
        });
        yield* linkClaudeSharedSessions(separate, environment);
        expect(
          yield* fileSystem.exists(path.join(separate.homePath, "projects", "thread.jsonl")),
        ).toBe(false);
      }).pipe(Effect.scoped),
    );
  });

  it.effect(
    "drops the launching Claude session and Electron's run-as-Node flag, and labels processes t3-code unless overridden, without reading settings while turned off",
    () =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const homePath = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-claude-home-" });
        const host = {
          CLAUDE_CODE_ENTRYPOINT: "claude-desktop",
          CLAUDECODE: "1",
          CLAUDE_CODE_SESSION_ID: "host-session",
          CLAUDE_CODE_MESSAGING_SOCKET: "/tmp/host-claude.sock",
          CLAUDE_EFFORT: "high",
          ELECTRON_RUN_AS_NODE: "1",
          KEEP: "1",
        };
        const instance = [
          { name: "CLAUDE_CODE_ENTRYPOINT", value: "instance", sensitive: false },
          { name: "CLAUDE_EFFORT", value: "low", sensitive: false },
        ];

        expect(
          yield* mergeClaudeProcessEnvironment({ homePath, enabled: true }, undefined, host),
        ).toEqual({
          CLAUDE_CODE_ENTRYPOINT: "t3-code",
          KEEP: "1",
        });
        expect(
          yield* mergeClaudeProcessEnvironment({ homePath, enabled: true }, instance, host),
        ).toEqual({
          CLAUDE_CODE_ENTRYPOINT: "instance",
          CLAUDE_EFFORT: "low",
          KEEP: "1",
        });

        yield* fileSystem.writeFileString(
          path.join(homePath, "settings.json"),
          JSON.stringify({ env: { CLAUDE_CODE_ENTRYPOINT: "custom" } }),
        );
        expect(
          (yield* mergeClaudeProcessEnvironment({ homePath, enabled: true }, instance, host))
            .CLAUDE_CODE_ENTRYPOINT,
        ).toBe("custom");
        expect(
          (yield* mergeClaudeProcessEnvironment({ homePath, enabled: false }, instance, host))
            .CLAUDE_CODE_ENTRYPOINT,
        ).toBe("instance");
      }),
  );
});
