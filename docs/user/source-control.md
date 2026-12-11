# Source control

Necode integrates with GitHub, GitLab, Forgejo, Gitea, Bitbucket, Azure DevOps, GitCafe, Cursor Origin, Linear, and Jira Cloud to clone/publish repos, review and merge pull requests, manage issues, and watch CI.

## Connect an account

Install Git and authenticate on the machine running your Necode server (for remote environments, do this on the remote machine), then click **Rescan** in **Settings → Source control & issues**.

| Host                               | Setup                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **GitHub**                         | 1) Save a token in **Settings → Source control & issues → GitHub**, 2) set `GH_TOKEN` (`GH_ENTERPRISE_TOKEN` + `GH_HOST` for Enterprise), or 3) sign in with [GitHub CLI](https://cli.github.com/) 2.81.0+ (`gh auth login`; use `--hostname` for Enterprise). Pick accounts or disable hosts in Settings when multiple `gh` logins exist.                                                                                |
| **GitLab**                         | Install [GitLab CLI](https://gitlab.com/gitlab-org/cli) and run `glab auth login`.                                                                                                                                                                                                                                                                                                                                        |
| **Forgejo / Gitea**                | Install [`fj`](https://codeberg.org/forgejo-contrib/forgejo-cli) (`fj --host https://your-server auth add-token`) or [`gt`](https://gitea.com/gitea/cli) 2.0+ (`gt auth login --host https://your-server`; it replaces the archived `tea`, so sign in again). Prefers `fj`, falls back to `gt` (use `gt` for subpath-hosted servers). Use full URLs when multiple servers exist.                                          |
| **Bitbucket**                      | Save a repo/project/workspace **Access token** or **Atlassian email + API token** (with repo/PR read-write, `read:user:bitbucket`, `read:workspace:bitbucket`) in **Settings → Source control & issues → Bitbucket**, or set `T3CODE_BITBUCKET_ACCESS_TOKEN` / `T3CODE_BITBUCKET_EMAIL` + `T3CODE_BITBUCKET_API_TOKEN` in the server env (or [`service.env`](./background-service.md#configure-the-service-environment)). |
| **Azure DevOps**                   | Install [Azure CLI](https://learn.microsoft.com/en-us/cli/azure/), run `az extension add --name azure-devops`, then `az login`.                                                                                                                                                                                                                                                                                           |
| **GitCafe**                        | Save a token in Settings, set `CAFE_TOKEN` (+ `CAFE_HOST`), or install `@gitcafe/cli` and run `cafe auth login --host https://git.cafe/api`. Line comments are not yet supported; stack merges/updates are native.                                                                                                                                                                                                        |
| **Cursor Origin**                  | Install [Origin CLI](https://cursor.com/docs/origin/cli) and run `origin auth login` (`origin auth setup-git` if push prompts for credentials). Uses private HTTPS repos; GitHub-mirrored PRs stay on GitHub.                                                                                                                                                                                                             |
| **TanStack Source** (private beta) | Set `T3CODE_FEATURE_FLAGS=tanstack_source` and restart the server. Save a token in Settings, set `SRC_TOKEN`, or run `src auth login --web`. Supports live CI logs, private PRs on public repos, and issues.                                                                                                                                                                                                              |

> Note: Git `push` and `clone` still require Git SSH/HTTPS credentials on the server, separate from API tokens.

> Note: With several `gt` servers and no `fj` login, `owner/repo` and newly published repositories go to `gt`'s default server (`gt config set default_host https://your-server`). With several `gt` accounts on one server, pick one with `gt auth switch <user> --host https://your-server`. If an SSH remote uses a different host name than the server's web address, run `gt config set ssh_host <ssh-host> --host https://your-server`.

## Start, clone, or publish a project

- **New project**: Run **New project** from the command palette (`Cmd/Ctrl+K`) or **Add Project** to initialize a new Git repo in `~/.t3/projects/<slug>` with a README, icon, and first commit (optionally creating a private GitHub repo).
- **Clone**: Use **Add Project** to pick a host (enable non-GitHub hosts in **Settings → Source control & issues**) or paste a Git URL or web page URL. Cloning runs in the background so you can draft your first prompt immediately; falls back to HTTPS if SSH auth fails, and to SSH if GitHub HTTPS auth fails. Enable **Clone into host folders** (**Settings → Threads**, or **Source control** on mobile) for `ghq`-style `<host>/<owner>/<repo>` paths.
- **Publish**: For a local repo without a remote, **Publish Repository** creates the remote, adds `origin`, and pushes commits.

## Work in tasks

A task is one branch in its own folder (a git worktree) with its own thread, so several agents can
work on the same repository at once without seeing each other's files. Tasks start from and merge
into the project's integration branch: `integrationBranch` in the repository's `t3.json`, else the
project setting **Rama de integración** in **Settings → Project**, else `staging` when it exists,
else the remote's default branch.

- **Nueva tarea** (branch menu under the composer) names the task and opens a new thread. The
  first message creates the branch `<prefix>/<name>` from the latest integration branch on origin,
  creates its folder under `~/.necode/worktrees/<repo>/<name>` and runs the `runOnWorktreeCreate`
  script from `t3.json` (waiting for it when `async` is `false`). The prefix is your first name in
  Git, or the one set in **Settings → Source control & issues → Tareas**. An empty name is taken from the
  first message.
- **Actualizar desde …** fetches the integration branch and merges it into the thread's folder,
  keeping uncommitted work.
- When work brought into a task (Actualizar desde, Pull or a merge) changes its lockfiles, Necode runs
  the setup script (`runOnWorktreeCreate`) again in that task before it is used or merged, so its
  dependencies match its code. If the reinstall fails, Necode says so and the merge does not go
  ahead.
- **Fusionar en …**, in a task, merges without checking the integration branch out anywhere: it
  brings the integration branch into the task's folder and shows a plain summary of what this task
  changes. If teammates merged since the task started, it first lists what each of them brought in,
  with the summary their merge recorded, and asks you to try every change, theirs and yours, by
  hand in the task's app and tick each one. **Pedir al agente cómo probarlo** has the task's agent
  run the automatic checks and explain how to try each item. Then it runs the project's pre-merge
  check (`preMergeCheck` in `t3.json`, or the script marked `runBeforeMerge`) with its log live, and
  builds the merge commit, which records this task's summary for whoever merges next, and pushes
  it. Uncommitted work, conflicts (left in the task's folder for its agent) and a failed check stop
  the merge with a way forward. Once merged, the task's folder and its branch are deleted,
  locally and on the remote, so finished tasks never pile up; writing in the thread again starts
  the task afresh from the integration branch. A folder with unsaved changes stays, and
  **Cerrar tarea** removes it when you are done.
- **Seguir en una tarea nueva**, after a merge or from the branch menu, keeps the thread and its
  whole conversation: the current task is closed and the same thread continues on a new branch and
  folder from the latest integration branch.
- **Permanent threads** suit work that never ends (UI, performance, the Mac app). Turn on
  **Hilo permanente** in **Nueva tarea**: the task starts as `name-v1`, and every merge continues
  the same thread in the next version (`name-v2`, `name-v3`…) with its whole conversation.
- **Duplicar en un hilo paralelo**, from the branch menu or the thread menu, opens a new thread with
  the same conversation in its own task, on any connected computer that has the project and with
  any agent ready there. Start from the integration branch or from where the thread is now (from
  another computer, its branch must be pushed). The same agent on the same computer carries its
  full context over (Claude and Codex); otherwise the copy gets the history and a written summary.
  Work in the copy never changes the original.

On mobile, the branch button next to **+** in the composer opens the Git overview, whose **Tarea**
section has the same actions. There, **Nueva tarea** names the task from the first message,
there is no **Hilo permanente** switch, and **Duplicar en un hilo paralelo** stays on the thread's
own computer.

Threads without their own folder share the project's checkout, so switching branches there
changes it for all of them; Necode warns before it does. If uncommitted edits would be overwritten,
choose **Stash and switch**: the edits are saved for that branch and come back when you switch to
it again. In that shared checkout, **Fusionar en …** checks the integration branch out, merges and
pushes, so commit first.

## Who commits are by

When several people work on one environment, each of them sets their Git name and email from their
own device in **Settings → Source control & issues → Quién firma tus commits**, one row per connected
environment (use an email of their GitHub account so GitHub links the commits to it; **También para
mis otros aparatos** copies it to the person's other devices there). The environment's owner can also
set anyone's from **Settings → Connections → Team → Git**. Commits a thread's agent, terminals and
**Fusionar en …** make are then signed by whoever sent the thread's latest message, and the tasks
they start are named after them (`roi/…`). Without one, commits use the machine's own Git identity.
Each commit asks who that is at the moment it is made, so a long-running thread that several people take turns on signs every commit as the right person.

## Git history

Open **Git** from the right panel (shortcut `G`) to see the project's history as a branch graph:
every local branch, remote branch and tag, who made each commit, and how the checked-out branch
stands against its remote (commits to push or pull, uncommitted files, stashes). Select a commit to
read its message and changes. **Fetch**, **Pull** and **Push** sit in the panel's header. The graph
refreshes when an agent commits or the background fetch brings in a teammate's work.

## Review turn changes

A turn's diff shows only that turn's own edits, commits, and conflict fixes—excluding unrelated files brought in by a pull, merge, or rebase. Use the branch comparison to view everything changed against your base branch.

- **Commits view** (web/desktop): Switch the Diff pane source picker to **Commits** to inspect the latest 100 local commits one by one.
- **Commit links**: Links to local commits open in the Diff pane (follows **Settings → Diffs → Open pull requests in Necode**; `Cmd/Ctrl+Click` opens in browser).
- **Multi-repo projects**: Use the repository picker in the Diff pane and expand per-repo rows in thread details. See [Projects with several repositories](./multi-repo-projects.md).

## Create, review, and merge pull requests

- **Create**: Commit, push, and open PRs from a thread's Git actions. Configure AI-generated commit/PR writing style in **Settings → Source control & issues → Commits & pull requests** (**Repository conventions** or **Custom instructions**).
- **Review**: Open **Pull requests** to inspect diffs, comments, checks, commits, and request reviewers. Draft line comments stay local until submitted. If new commits are pushed while you review, click **Load new commits** before merging or submitting.
- **Saved views**: Save and update filter/sort setups under **Views → Save current view** (stored per device).
- **Mark files viewed**: Check off files in the **Code** tab to collapse them (reopens as **Changed** on new pushes). Syncs natively with GitHub; stored on your Necode server for other hosts.
- **Mobile**: Open **Pull requests** across environments (cached lists, details, guides, and diffs stay readable offline). Tap **Work on PR** to start a worktree thread on the PR's branch.
- **Quick actions & options**:
  - Enable **Remove agent credits when merging** in **Settings → Source control & issues** to strip recognized agent co-author/generated-by trailers on GitHub merge/squash commits (keeps human co-authors).
  - Hold `Shift` in the GitHub PR list (web/desktop) to drag-close multiple PRs (`Esc` cancels).
  - GitHub, GitLab, and Azure DevOps support auto-merge; GitHub also supports approving fork workflows and opening revert PRs.
  - Azure DevOps comments must be edited on the host site; Bitbucket cannot reopen declined PRs.

### Review guides (beta)

Turn on **Settings → Source control & issues → Review guides** to add a **Guide** tab to pull requests. Click **Write guide** to have Claude or Codex read the PR in a temporary read-only checkout and produce an ordered tour of the change (highlighting **Look closely** spots and grouping mechanical changes at the end).

- Customize emphasis/ordering via **Review guide instructions** in **Settings → Source control & issues** (project-overridable).
- On web, select lines in any stop to add review comments or ask an agent about that stop.
- Agents can also generate guides for multiple PRs when asked. Choose **Rewrite guide** from the PR's **⋯** menu after new pushes.

### Pull request sharing across environments

Disabled by default. In **Settings → Environments → Pull request sharing** (**Pull request routing** on mobile), opt in trusted environments to **Read PRs** or **Read and act** so review reads/actions can route through another connected environment signed into the same account on the same host (credentials never leave their machines). Enable on both source and target environments; only grant **Read and act** to environments you control.

## Linked pull requests and watching

Threads can link multiple PRs (even across repos on the same host). Creating a PR via Git actions, `gh pr create`, `glab mr create`, or an agent's `link_pull_request` links it automatically; manage links from **Linked items** or the command palette.
For a custom review URL, give the agent the full URL, repository path, and numeric review ID.
Without a supported hosting integration, the link is saved but its status cannot be tracked.

- **Agent PR tools**: Agents can read, open, update, comment on, and merge PRs in the thread's repo using your configured sign-in (refusing merges if the head moved since last read).
- **Watch / babysit a PR**: Ask an agent to watch or babysit a PR (or toggle it in **Linked items** / click the eye icon in thread details). The server polls every 2 minutes and wakes the agent on failed checks, passed required checks, new comments/reviews from others, conflicts, merge-queue drops, or merge/close.
  - Watched threads stay in the **Working** section while checks run (or until merge/close if the agent is waiting to act) and never auto-settle.
  - Watching stops automatically on merge/close, Stop, settle/archive, 10 comment-only wakes in a row, or 8 consecutive read failures. Subagents cannot watch PRs—the parent thread watches instead.

## GitHub stacks

The Pull requests page displays stack layer positions and navigation:

- **Merge stack**: Merges the selected PR and every open layer below it together, respecting branch rules and merge queues.
- **Rebase stack**: Updates remote branches bottom-to-top without modifying your local checkout (may rewrite history and restart checks).

## Issues

Open **Issues** from the sidebar utility row or **Open issues** in the command palette to browse, filter, search, save views, comment, edit, and transition issues across GitHub, GitLab, Azure DevOps, Forgejo, Linear, and Jira Cloud.

- **Linear**: Connect an API key in **Settings → Source control & issues** and bind one or more teams per project (supports multiple Linear accounts). Agents file new issues in the first bound team unless another is named. An issue linked by its full URL needs no binding: any thread, No project threads included, can open and change an issue from a connected workspace, as far as your Linear account allows.
- **Jira Cloud**: Connect your site (`yourteam.atlassian.net`), account email, and an [API token](https://id.atlassian.com/manage-profile/security/api-tokens) in **Settings → Source control & issues**, then bind Jira projects (supports multiple Jira sites and accounts). Issues move along their workflow's transitions; reactions and linked pull requests are not available, and new issues are filed as a Task. On a Jira Service Management issue, a comment is an **Internal note** the customer never sees unless you switch it to **Reply to customer** before sending.
- **Link to threads**: Click **Link to this thread** on an issue beside a thread (or let agents call `link_issue`) to track it in **Linked items**.
- Remote issue writes require the `source-control:write` scope.

## Troubleshooting

- **Not authenticated**: Run the host's CLI login on the server and click **Rescan** (for Bitbucket/tokens, verify Settings or server env vars).
- **GitHub verification fails**: Upgrade `gh` to 2.81.0+ or save a token in Settings.
- **Push fails**: Check Git SSH/HTTPS credentials separately from API auth.
- **Fork PR badge missing**: Set upstream with `git branch --set-upstream-to=<remote>/<branch>`.
