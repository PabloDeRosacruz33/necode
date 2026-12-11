/** A device host the server logs into over SSH; see RemoteDeviceHost.ts for what runs there. */
import type { SshDeviceHostConfig } from "@t3tools/contracts";
import { runSshCommand, baseSshArgs, resolveSshCommand } from "@t3tools/ssh/command";
import { SshCommandError } from "@t3tools/ssh/errors";
import * as NetService from "@t3tools/shared/Net";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as ServerConfig from "../config.ts";
import * as DeviceHost from "./DeviceHost.ts";
import * as RemoteDeviceHost from "./RemoteDeviceHost.ts";
import { quoteRemoteArg, remoteDeviceEnvironment } from "./sshDeviceScript.ts";

const FORWARDS_HELD = "t3-device-forwards-held";

/** The host bootstrap failed on a host identified as Windows. */
export class SshWindowsHostError extends Schema.TaggedError<SshWindowsHostError>()(
  "SshWindowsHostError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "Connected over SSH, but this host runs Windows, and SSH device hosts currently need macOS or Linux. To use this machine's devices, run Necode on it and connect to that environment.";
  }
}
export const isSshWindowsHostError = Schema.is(SshWindowsHostError);

/** ssh itself refused the connection before the host bootstrap ran. */
export class SshConnectError extends Schema.TaggedError<SshConnectError>()("SshConnectError", {
  reason: Schema.Literals(["host_key_unknown", "host_key_changed", "auth", "resolve", "connect"]),
  target: Schema.String,
  /** The ssh diagnostic line that identified the reason. */
  detail: Schema.String,
  cause: Schema.Defect(),
}) {
  override get message(): string {
    const here = "the machine running this Necode server";
    const detail = this.detail.replace(/\.$/u, "");
    switch (this.reason) {
      case "host_key_unknown":
        return `SSH encountered an untrusted host key while connecting to ${this.target} from ${here}. Connect once with ssh from there to identify the host and verify its key before accepting it.`;
      case "host_key_changed":
        return `SSH encountered a changed host key while connecting to ${this.target} from ${here}. Connect once with ssh from there to identify the affected host. If the change is expected, remove that host's old key with \`ssh-keygen -R\`, then verify and accept its new key.`;
      case "auth":
        return `SSH login failed while connecting to ${this.target}: ${detail}. SSH from ${here} must log in without a prompt.`;
      case "resolve":
        return `Could not resolve the host name ${this.target} from ${here}: ${detail}.`;
      case "connect":
        return `Could not reach ${this.target} from ${here}: ${detail}. Check that the host is on, its SSH server is running, and the address and port are right.`;
    }
  }
}
export const isSshConnectError = Schema.is(SshConnectError);

const targetFor = (config: SshDeviceHostConfig) => ({
  alias: config.target,
  hostname: config.target,
  username: null,
  port: config.port ?? null,
});
const identityArgs = (config: SshDeviceHostConfig) =>
  config.identityFile ? ["-i", config.identityFile] : [];
const commandArgs = (script: string) => [
  "sh",
  "-c",
  quoteRemoteArg(remoteDeviceEnvironment + script),
];

const isSshCommandError = Schema.is(SshCommandError);

// ssh exits 255 for its own failures; the remote bootstrap never does.
const SSH_CONNECT_FAILURES: ReadonlyArray<readonly [SshConnectError["reason"], RegExp]> = [
  ["host_key_changed", /REMOTE HOST IDENTIFICATION HAS CHANGED/u],
  ["host_key_unknown", /^Host key verification failed\.$/u],
  [
    "auth",
    /^\S+: (?:Permission denied \(|No supported authentication methods)|: Too many authentication failures$/u,
  ],
  ["resolve", /^ssh: Could not resolve hostname /u],
  ["connect", /^ssh: connect to host /u],
];
const explainSshConnectFailure = (
  config: SshDeviceHostConfig,
  error: DeviceHost.DeviceHostError,
): DeviceHost.DeviceHostError => {
  const cause = error.cause;
  if (!isSshCommandError(cause) || cause.exitCode !== 255) return error;
  const lines = cause.stderr.split(/\r?\n/u).map((line) => line.trim());
  for (const [reason, pattern] of SSH_CONNECT_FAILURES) {
    const detail = lines.find((line) => pattern.test(line));
    if (detail === undefined) continue;
    return new DeviceHost.DeviceHostError({
      hostId: config.id,
      step: error.step,
      cause: new SshConnectError({
        reason,
        target: config.target,
        detail,
        cause,
      }),
    });
  }
  return error;
};

// cmd expands only %OS% and PowerShell only $env:OS; POSIX shells expand neither to Windows_NT.
const explainWindowsHost = Effect.fn("SshDeviceHost.explainWindowsHost")(function* (
  config: SshDeviceHostConfig,
  error: DeviceHost.DeviceHostError,
) {
  const cause = error.cause;
  // Windows ssh.exe preserves full remote exit statuses such as 9009.
  if (
    !isSshCommandError(cause) ||
    cause.exitCode === null ||
    cause.exitCode < 1 ||
    (cause.exitCode > 254 && cause.exitCode !== 9009)
  )
    return yield* error;
  let windows = yield* runSshCommand(targetFor(config), {
    preHostArgs: identityArgs(config),
    remoteCommandArgs: ["echo %OS% $env:OS"],
    timeoutMs: 15_000,
  }).pipe(
    Effect.map(({ stdout }) => /(?:^|\s)Windows_NT(?:\s|$)/u.test(stdout)),
    Effect.orElseSucceed(() => false),
  );
  if (!windows) {
    // Git Bash does not expand Windows shell variables, but its Node still reports win32.
    windows = yield* runSshCommand(targetFor(config), {
      preHostArgs: identityArgs(config),
      remoteCommandArgs: ["node", "-p", "process.platform"],
      timeoutMs: 15_000,
    }).pipe(
      Effect.map(({ stdout }) => stdout.trim() === "win32"),
      Effect.orElseSucceed(() => false),
    );
  }
  if (!windows) return yield* error;
  return yield* new DeviceHost.DeviceHostError({
    hostId: config.id,
    step: error.step,
    cause: new SshWindowsHostError({ cause }),
  });
});

const sshTransport = Effect.fn("SshDeviceHost.transport")(function* (
  config: SshDeviceHostConfig,
  owner: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const server = yield* ServerConfig.ServerConfig;
  // Only forwarding needs it; probing a host does not.
  const net = yield* Effect.serviceOption(NetService.NetService);
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const ssh = yield* resolveSshCommand;
  const provide = <A, E>(
    effect: Effect.Effect<
      A,
      E,
      | FileSystem.FileSystem
      | Path.Path
      | ChildProcessSpawner.ChildProcessSpawner
      | ServerConfig.ServerConfig
    >,
  ) =>
    effect.pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.provideService(ServerConfig.ServerConfig, server),
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
    );

  const run: DeviceHost.DeviceHostReady["run"] = (command, args, options) =>
    provide(
      runSshCommand(targetFor(config), {
        preHostArgs: identityArgs(config),
        // Match the hub cwd so relative executables and PATH entries resolve identically.
        remoteCommandArgs: commandArgs(
          `cd "$HOME/.t3/device/hosts/${owner}" && exec ${[command, ...args].map(quoteRemoteArg).join(" ")}`,
        ),
        keepErrorOutputTail: true,
        ...(options?.stdin === undefined ? {} : { stdin: options.stdin }),
        ...(options?.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
      }),
    ).pipe(
      Effect.map((result) => ({ ...result, code: 0 })),
      Effect.catch((error) =>
        Effect.succeed({
          stdout: "stdout" in error ? (error.stdout ?? "") : "",
          stderr: error.message,
          code: "exitCode" in error ? (error.exitCode ?? 127) : 127,
        }),
      ),
    );

  return {
    unreachableReason: "Cannot reach device host. Test its SSH connection in Settings.",
    explainProbeFailure: (error) =>
      provide(explainWindowsHost(config, explainSshConnectFailure(config, error))),
    bootstrap: (script, mode) =>
      provide(
        runSshCommand(targetFor(config), {
          preHostArgs: identityArgs(config),
          remoteCommandArgs: commandArgs(
            'command -v node >/dev/null 2>&1 || { echo "Node is missing from the non-interactive SSH PATH" >&2; exit 1; }; exec node',
          ),
          stdin: script,
          timeoutMs: mode === "start" || mode === "agent-start" ? 1_300_000 : 45_000,
        }),
      ),
    run,
    forward: (ports, scope) =>
      Effect.gen(function* () {
        const localPorts: Array<number> = [];
        if (Option.isNone(net)) return yield* Effect.die("NetService is required to forward ports");
        for (const _ of ports) localPorts.push(yield* net.value.reserveLoopbackPort("127.0.0.1"));
        const child = yield* spawner
          .spawn(
            ChildProcess.make(
              ssh,
              [
                ...baseSshArgs(targetFor(config), { batchMode: "yes" }),
                ...identityArgs(config),
                "-o",
                "ExitOnForwardFailure=yes",
                // A user's config could clear the -L forwards, which ssh would then never bind
                // while still running the command that prints the marker.
                "-o",
                "ClearAllForwardings=no",
                // Multiplexed clients exit after handing forwards to the master; own this connection.
                "-o",
                "ControlMaster=no",
                "-o",
                "ControlPath=none",
                "-o",
                "ControlPersist=no",
                "-o",
                "ServerAliveInterval=10",
                "-o",
                "ServerAliveCountMax=3",
                "-T",
                ...ports.flatMap((port, index) => [
                  "-L",
                  `127.0.0.1:${localPorts[index]}:127.0.0.1:${port}`,
                ]),
                config.target,
                // The server holds the only write end of this stdin, so when it exits for any
                // reason the remote `cat` sees EOF and ssh exits once its forwarded connections
                // close, instead of being orphaned.
                "sh",
                "-c",
                quoteRemoteArg(`echo ${FORWARDS_HELD}; exec cat >/dev/null`),
              ],
              { stdin: "pipe", stdout: "pipe", stderr: "pipe" },
            ),
          )
          .pipe(Effect.provideService(Scope.Scope, scope));
        let stderr = "";
        yield* child.stderr.pipe(
          Stream.decodeText(),
          Stream.runForEach((chunk) =>
            Effect.sync(() => {
              stderr = (stderr + chunk).slice(-2000);
            }),
          ),
          Effect.forkIn(scope),
        );
        // The reserved ports were free only for a moment, and another OS account may listen on
        // one now. OpenSSH binds every -L listener before it starts the remote command, and with
        // ExitOnForwardFailure it exits instead when one cannot bind. So nothing, not even a
        // readiness probe, reaches the ports until the remote command reports in.
        const forwardsHeld = yield* child.stdout.pipe(
          Stream.decodeText(),
          Stream.splitLines,
          Stream.filter((line) => line === FORWARDS_HELD),
          Stream.runHead,
          Effect.timeoutOption("15 seconds"),
          Effect.map(Option.flatten),
          Effect.orElseSucceed(Option.none),
        );
        if (Option.isNone(forwardsHeld)) {
          return yield* Effect.fail(
            new Error(stderr || "SSH did not confirm its forwarded ports."),
          );
        }
        return {
          localPorts,
          closed: child.exitCode.pipe(Effect.ignore),
          // The marker vouches for the ports only while ssh holds them.
          alive: child.isRunning.pipe(Effect.orElseSucceed(() => false)),
          diagnostics: () => stderr,
        };
      }),
  } satisfies RemoteDeviceHost.RemoteDeviceTransport;
});

const optionsFor = (config: SshDeviceHostConfig, owner: string) =>
  sshTransport(config, owner).pipe(
    Effect.map((transport): RemoteDeviceHost.RemoteDeviceHostOptions => ({
      id: config.id,
      label: config.label,
      kind: "ssh",
      transport,
    })),
  );

export const probe = Effect.fn("SshDeviceHost.probe")(function* (
  config: SshDeviceHostConfig,
  owner?: string,
) {
  const resolvedOwner = owner ?? (yield* RemoteDeviceHost.ownerFor(config.id));
  return yield* RemoteDeviceHost.probe(yield* optionsFor(config, resolvedOwner), resolvedOwner);
});

export const make = Effect.fn("SshDeviceHost.make")(function* (
  config: SshDeviceHostConfig,
  onReady?: Parameters<typeof RemoteDeviceHost.make>[2],
  onStatus?: Parameters<typeof RemoteDeviceHost.make>[3],
) {
  const owner = yield* RemoteDeviceHost.ownerFor(config.id);
  return yield* RemoteDeviceHost.make(yield* optionsFor(config, owner), owner, onReady, onStatus);
});
