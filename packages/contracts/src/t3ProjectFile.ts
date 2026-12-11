import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";

import { ThreadEnvMode, WorktreeSubmodules } from "./environment.ts";
import { ProjectScriptIcon } from "./project.ts";
import type { ProjectScopedServerSettingKey, ServerSettings } from "./settings.ts";

export const T3_PROJECT_FILE_NAME = "t3.json";

export const T3_PROJECT_FILE_SCHEMA_URL = "https://t3.codes/schema/t3.json";

const T3_PROJECT_FILE_PATH_MAX_LENGTH = 512;
const T3_PROJECT_FILE_COMMAND_MAX_LENGTH = 4096;
const T3_PROJECT_FILE_MAX_SCRIPTS = 50;

// Encoded-side annotations survive into JSON Schema; decoding still trims and rejects empty strings.
const trimmedNonEmpty = (annotations: { readonly description: string }, maxLength?: number) => {
  const annotated = Schema.String.annotate(annotations);
  const encoded =
    maxLength === undefined
      ? annotated.check(Schema.isNonEmpty())
      : annotated.check(Schema.isNonEmpty(), Schema.isMaxLength(maxLength));
  return encoded.pipe(Schema.decodeTo(encoded, SchemaTransformation.trim()));
};

export const T3ProjectFileScript = Schema.Struct({
  name: trimmedNonEmpty({
    description: "Display name for the script, shown in the Necode scripts menu.",
  }),
  command: trimmedNonEmpty({
    description: "Shell command executed in a Necode terminal at the project root.",
  }),
  icon: Schema.optionalKey(
    ProjectScriptIcon.annotate({
      description: 'Icon shown next to the script in the scripts menu. Defaults to "play".',
    }),
  ),
  runOnWorktreeCreate: Schema.optionalKey(
    Schema.Boolean.annotate({
      description:
        "When true, the script runs automatically after a worktree is created for a new thread.",
    }),
  ),
  runOnSettle: Schema.optionalKey(
    Schema.Boolean.annotate({
      description:
        "When true, the script runs in the thread's worktree each time the thread settles, for example to delete build output. Threads without their own worktree skip it.",
    }),
  ),
  stopOnSettle: Schema.optionalKey(
    Schema.Boolean.annotate({
      description:
        "When true, T3 stops this action's terminal and child processes when its thread settles.",
    }),
  ),
  async: Schema.optionalKey(
    Schema.Boolean.annotate({
      description:
        "Only for runOnWorktreeCreate scripts. When true (the default), the agent starts while the script is still running. Set false to hold the agent until the script exits.",
    }),
  ),
  runBeforeMerge: Schema.optionalKey(
    Schema.Boolean.annotate({
      description:
        "When true, this script is the check that must pass before a task merges into the integration branch. Ignored when `preMergeCheck` is set.",
    }),
  ),
  previewUrl: Schema.optionalKey(
    trimmedNonEmpty({
      description:
        "URL opened in the in-app browser preview when this script runs. Only honored on the desktop build.",
    }),
  ),
  autoOpenPreview: Schema.optionalKey(
    Schema.Boolean.annotate({
      description:
        "When true, automatically open the preview panel at `previewUrl` the moment the script starts.",
    }),
  ),
}).annotate({
  description: "A project script that team members can import into Necode.",
});
export type T3ProjectFileScript = typeof T3ProjectFileScript.Type;

export const T3ProjectFileAgentAction = Schema.Struct({
  name: trimmedNonEmpty({
    description: 'Button label, e.g. "Ultra Deploy".',
  }),
  prompt: trimmedNonEmpty({
    description:
      "What the agent is asked to do. Pressing the button starts a new thread in the project's main folder with this message.",
  }),
}).annotate({
  description: "A Necode button that hands a fixed job to an agent in a new thread.",
});
export type T3ProjectFileAgentAction = typeof T3ProjectFileAgentAction.Type;

export const T3ProjectFile = Schema.Struct({
  $schema: Schema.optionalKey(
    Schema.String.annotate({
      description: `URL of the JSON Schema for this file, typically "${T3_PROJECT_FILE_SCHEMA_URL}".`,
    }),
  ),
  iconPath: Schema.optionalKey(
    trimmedNonEmpty(
      {
        description:
          'Workspace-relative path to the project icon (e.g. "assets/logo.svg"). Checked before Necode\'s built-in icon locations.',
      },
      T3_PROJECT_FILE_PATH_MAX_LENGTH,
    ),
  ),
  defaultThreadEnvMode: Schema.optionalKey(
    ThreadEnvMode.annotate({
      description:
        'Where new threads start for this repository: "worktree" for a fresh git worktree, "local" for the current checkout. A per-project setting in Necode overrides this; when neither is set, the global default applies.',
    }),
  ),
  worktreeSubmodules: Schema.optionalKey(
    WorktreeSubmodules.annotate({
      description:
        'How new worktrees populate git submodules: "recursive" (the default) initializes nested submodules too, "top-level" initializes only those declared by this repository, and "none" leaves every submodule empty for a setup script to handle. A project or environment setting in Necode overrides this.',
    }),
  ),
  integrationBranch: Schema.optionalKey(
    trimmedNonEmpty({
      description:
        'Branch that tasks start from and merge into, e.g. "staging". Defaults to "staging" when it exists, otherwise the remote\'s default branch. A per-project setting in Necode overrides this.',
    }),
  ),
  preMergeCheck: Schema.optionalKey(
    trimmedNonEmpty({
      description:
        'Shell command that must succeed before a task merges into the integration branch, run in the task\'s folder (e.g. "npm run verify").',
    }),
  ),
  macApp: Schema.optionalKey(
    Schema.Struct({
      build: trimmedNonEmpty({
        description:
          'Shell command that builds the macOS app in the thread\'s folder (e.g. "npm run build:apple:mac"). Necode then opens the result on your Mac, closing the copy that was running.',
      }),
      appPath: Schema.optionalKey(
        trimmedNonEmpty({
          description:
            "Path of the built .app, relative to the thread's folder or absolute. When absent, Necode uses the last .app path the build printed.",
        }),
      ),
    }).annotate({ description: "The project's macOS app, built and opened from Necode." }),
  ),
  iosSimulator: Schema.optionalKey(
    Schema.Struct({
      build: trimmedNonEmpty({
        description:
          "Shell command that builds a self-contained iOS simulator app (JavaScript bundled in, no dev server needed) in the thread's folder. Necode installs and opens it in the simulator of the Mac you are using.",
      }),
      appPath: Schema.optionalKey(
        trimmedNonEmpty({
          description:
            "Path of the built simulator .app, relative to the thread's folder or absolute. When absent, Necode uses the last .app path the build printed.",
        }),
      ),
      devBuild: Schema.optionalKey(
        trimmedNonEmpty({
          description:
            "Shell command that builds a development simulator app, which loads its JavaScript from the dev server on localhost:8081 so saved changes appear at once. It prints the built .app last. Detected for Expo and React Native apps when absent.",
        }),
      ),
      devServer: Schema.optionalKey(
        trimmedNonEmpty({
          description:
            "Shell command that starts the dev server (Metro) on port 8081 in the thread's folder, e.g. `npx expo start`. Detected for Expo and React Native apps when absent.",
        }),
      ),
    }).annotate({
      description: "The project's iOS app as a simulator build, run on the user's own Mac.",
    }),
  ),
  agentActions: Schema.optionalKey(
    Schema.Array(T3ProjectFileAgentAction)
      .annotate({
        description:
          "Buttons shown in every thread of this project, on desktop, web and mobile, that start an agent on a fixed job (deploys, releases).",
      })
      .check(Schema.isMaxLength(10)),
  ),
  ignoreRepositories: Schema.optionalKey(
    Schema.Array(Schema.String).annotate({
      description:
        "Repositories inside the project folder that Necode should leave out of the project, as paths relative to it, such as vendor/big. They are then neither reviewed on their own nor given worktrees.",
    }),
  ),
  worktreeLayout: Schema.optionalKey(
    Schema.Struct({
      create: trimmedNonEmpty(
        {
          description:
            "Shell command that lays out a thread's folder for a project tracking several repositories, in place of Necode's own worktrees and links. It runs in the project folder with T3_WORKTREE_ROOT (the folder to fill), T3_WORKTREE_PROJECT_PATH (where the project folder goes inside it), T3_WORKTREE_BRANCH, T3_WORKTREE_BASE, T3_WORKTREE_REPOSITORIES (the chosen repositories, one path per line) and T3_PROJECT_ROOT set. Each of the project's repositories it checks out at the same relative place is adopted as the thread's checkout of it, and must be a git worktree of that repository on T3_WORKTREE_BRANCH. It runs again when the folder goes missing, so it must cope with the branch already existing. It has ten minutes.",
        },
        T3_PROJECT_FILE_COMMAND_MAX_LENGTH,
      ),
      remove: Schema.optionalKey(
        trimmedNonEmpty(
          {
            description:
              "Shell command that takes the thread's folder down again, with the same variables. It can run on a folder that is partly gone, and should delete what create generated. Necode removes the checkouts it leaves behind.",
          },
          T3_PROJECT_FILE_COMMAND_MAX_LENGTH,
        ),
      ),
    }).annotate({
      description:
        "Lets the project create and remove a worktree thread's folder itself, for layouts with shared build output or workspace metadata.",
    }),
  ),
  worktreeSparsePatternsPath: Schema.optionalKey(
    trimmedNonEmpty(
      {
        description:
          'Repository-relative path to a git sparse-checkout pattern file in non-cone syntax (e.g. ".t3/sparse-checkout"). New worktrees check out only the files it matches. Both files are read from the branch being checked out; a missing pattern file fails the worktree instead of checking out everything.',
      },
      T3_PROJECT_FILE_PATH_MAX_LENGTH,
    ),
  ),
  scripts: Schema.optionalKey(
    Schema.Array(T3ProjectFileScript)
      .annotate({
        description: "Project scripts shared with everyone who opens this repository in Necode.",
      })
      .check(Schema.isMaxLength(T3_PROJECT_FILE_MAX_SCRIPTS)),
  ),
}).annotate({
  title: "T3 project file",
  description:
    "Checked-in project configuration for Necode (t3.json at the repository root). See https://t3.codes for documentation.",
});
export type T3ProjectFile = typeof T3ProjectFile.Type;

/** The command a task must pass before merging: `preMergeCheck`, else the `runBeforeMerge` script. */
export function resolvePreMergeCheck(file: T3ProjectFile | null | undefined): string | null {
  return (
    file?.preMergeCheck ?? file?.scripts?.find((script) => script.runBeforeMerge)?.command ?? null
  );
}

/** Keys must be nullable in ServerSettings so both environment and project overrides can inherit t3.json. */
export const PROJECT_FILE_BACKED_SETTINGS = {
  defaultThreadEnvMode: { field: "defaultThreadEnvMode", builtIn: "local" },
  worktreeSubmodules: { field: "worktreeSubmodules", builtIn: "recursive" },
} as const satisfies {
  // providerInstances overrides individual fields, so it cannot use whole-setting file inheritance.
  readonly [K in ProjectScopedServerSettingKey & keyof ServerSettings]?: {
    readonly field: {
      readonly [F in keyof T3ProjectFile]: T3ProjectFile[F] extends
        | Exclude<ServerSettings[K], null>
        | undefined
        ? F
        : never;
    }[keyof T3ProjectFile];
    readonly builtIn: Exclude<ServerSettings[K], null>;
  };
};
export type ProjectFileBackedSettingKey = keyof typeof PROJECT_FILE_BACKED_SETTINGS;

export type ResolvedServerSettings = Omit<ServerSettings, ProjectFileBackedSettingKey> & {
  readonly [K in ProjectFileBackedSettingKey]: Exclude<ServerSettings[K], null>;
};
