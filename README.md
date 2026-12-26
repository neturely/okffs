# okffs

[![npm version](https://img.shields.io/npm/v/@neturely/okffs.svg)](https://www.npmjs.com/package/@neturely/okffs)
[![license: MIT](https://img.shields.io/npm/l/@neturely/okffs.svg)](https://github.com/neturely/okffs/blob/main/LICENSE)
[![MCP](https://img.shields.io/badge/MCP-server-blue.svg)](https://modelcontextprotocol.io)

**Turn a conversation with Claude into GitHub issues, branches, and pull requests — without leaving Claude Code.**

okffs is a [Model Context Protocol](https://modelcontextprotocol.io) server that gives Claude Code a clean **issue → branch → PR → close** workflow on GitHub. Talk through the work in plain language; okffs creates the issues, matching branches, and pull requests, keeps them linked, and (optionally) syncs a GitHub Projects board — all in one shot.

- **One-shot planning** — describe a chunk of work and get every issue + branch created, with relationships wired up.
- **The whole loop** — create, comment, commit, open PRs, handle review feedback, and close, each as a simple ask.
- **Sensible defaults** — Claude infers labels, priority, and effort from the task; GitHub stays the single source of truth.
- **Little to no config** — signed in with the `gh` CLI inside your repo? You're ready.

## Quick start

**1. Run the setup wizard** from your project root:

```bash
npx @neturely/okffs setup
```

It walks you through auth, repo, and any optional features, writes a `.env`, then runs a quick GitHub sanity check. Re-run it any time (e.g. after upgrading okffs) — it only asks about options that are new since your last run. If you're happy relying on the [GitHub CLI](https://cli.github.com/) (`gh auth login`) and working inside the repo you want to manage, you can skip this step entirely — okffs works with **no config at all**.

> **Already in Claude Code?** Once okffs is connected you can configure it conversationally instead — run the **`/okffs:setup`** slash command and Claude will interview you and write the `.env` for you (no terminal needed). okffs also nudges you to run it after an upgrade introduces new options.

**2. Add a `.mcp.json`** to your project root:

```json
{
  "mcpServers": {
    "okffs": {
      "command": "npx",
      "args": ["@neturely/okffs@latest"]
    }
  }
}
```

That's it — `npx` fetches okffs on first use, and Claude Code picks up the tools automatically. To use a token or a different repo instead of the `gh`/auto-detect defaults, run `okffs setup` (above) or edit `.env` by hand — see [Configuration](#configuration).

Now just ask Claude:

- *"Create an issue called 'Fix login button' and start a branch for it."*
- *"Plan the work for adding user authentication and create the issues."*
- *"Create issues from this task list: …"*
- *"List all open issues."*
- *"Mark issue #5 as blocked by issue #3."*
- *"Done with issue #42 — open a PR and close it."*
- *"Address the review comments on PR #42."*

Claude infers labels (`bug`, `enhancement`, …) from the title and description and merges them with any you've set as defaults.

## Tools

| Tool | What it does |
|------|-------------|
| `create_issue` | Creates an issue and a matching branch (an **Epic** gets no branch or draft PR — work lands on its children). Infers labels, a board `priority`/`effort`, and a native Issue Type from the task (toggle with `OKFFS_INFER_PRIORITY`/`OKFFS_INFER_EFFORT`/`OKFFS_INFER_TYPE`). Optional `assignees`, `labels`, `milestone`, `priority`, `effort`, `type`. Opens a draft PR immediately when `OKFFS_AUTO_PR=true`. |
| `create_issues_from_list` | Creates many issues + branches from a task list in one shot. Confirms first. Per-task `labels`, `assignees`, `milestone`, `priority`, `effort`, `type`. |
| `plan` | Give it a free-text description plus the breakdown Claude generates (titles, descriptions, labels, priority/effort/type, relationships); it creates every issue + branch, wires up relationships, and opens draft PRs when `OKFFS_AUTO_PR=true`. Confirms first. |
| `list_issues` | Lists open issues with branch, linked PR, board column, `priority:`/`effort:`, native `type:`, and relationships as a tree — ordered by priority so the most important work is on top. |
| `get_issue` | Full details for one issue: title, body, labels, assignees, branch, status. |
| `comment_issue` | Posts a comment — handy for logging what a branch did. |
| `link_issues` | Links two issues (`blocked_by`, `blocking`, `parent`), stored under a `## Relationships` section. |
| `close_issue` | Closes an issue and tips you to `/clear` before the next one. |
| `create_pull_request` | Opens a PR for an issue branch — generates the title/body, pushes the branch, always includes `Closes #N`, and comments back. Can write changelog fragments when `OKFFS_UPDATE_DOCS=true`. Pass `allow_empty: true` to backfill a **draft** tracking PR on a branch with no commits (pushes an empty init commit to diverge it). |
| `commit_and_update` | Stages tracked changes (untracked need `include_untracked: true`), commits (your `message` verbatim, or an auto-generated one), pushes, and posts a progress comment to the issue. Refuses secret-looking files. |
| `merge_pull_request` | Autonomously merges a green, review-resolved issue PR into the **base** branch (e.g. `develop`) using `OKFFS_BASE_MERGE_METHOD`, then closes the issue. Opt-in (`OKFFS_AUTO_MERGE_BASE=true`) and heavily gated — never touches `OKFFS_PROTECTED_BRANCH`, independently verifies checks/mergeability/threads. `wait_for_checks: true` waits (bounded, default 90s) for pending checks instead of refusing. |
| `get_pr_checks` | Read-only: lists a PR's statuses and check runs with their states, plus the last ~50 log lines of each failed GitHub Actions job (needs Actions: read). Pass `ref` (a tag, branch or sha) to watch the deploy run a push or tag triggered, `wait_for_checks` to wait (bounded) for it, and `log_match` (a regex, e.g. `\[health\] applied`) to confirm a line appeared in the run's log. |
| `fix_into_base` | Opens (and, under the same `OKFFS_AUTO_MERGE_BASE` gates, merges) an **issue-less** fix PR into the base branch — for small cleanups such as review-comment fixes. Never targets `OKFFS_PROTECTED_BRANCH`. |
| `promote_branch` | Opens the issue-less **promotion PR** (e.g. `develop → main`), boards it, optionally requests reviewers, and lists the **releases it carries** per app. A re-run reports unresolved review threads and — when you opt in — **merges** the gate PR (`OKFFS_AUTO_MERGE_PROTECTED`) and **tags** the merged release(s) (`OKFFS_TAG_RELEASE`). See [Releases and the promotion gate](#releases-and-the-promotion-gate). |
| `tag_release` | Tags a release that is **already merged** into the protected branch and creates its GitHub Release — and nothing else: no new pull request, merge or review, even when `develop` has newer work. Takes the latest promotion, or an older one by `pr_number`. Previews first, needs `confirmed: true`. |
| `list_pr_review_comments` | Fetches a PR's inline review threads and summaries. |
| `reply_to_review_comment` | Replies to an inline review thread by id. |
| `resolve_review_thread` | Resolves a review thread — only when `OKFFS_RESOLVE_THREADS=true`. |
| `prepare_release` | Bumps the version (`package.json`, or a plain `VERSION` file when there is none — created on the first release), rolls the CHANGELOG, commits on a release branch, and opens a PR. Confirms first; does not tag or publish. Per app under [multisite](#multisite-several-apps-in-one-repo). |
| `update_project_status` | Moves an issue between board columns (`Backlog`, `Ready`, `In Progress`, `Review`). Needs `OKFFS_PROJECT_ENABLED`. |
| `set_issue_fields` | Sets board Priority/Effort **and/or the native Issue Type** on an **existing** issue. Priority/Effort handle project-native and org-level Issue Fields (needs `OKFFS_PROJECT_ENABLED`); `type` is org-native and works independently. `create_issue` only sets these at creation; use this afterwards. Status stays with `update_project_status`. |
| `update_issue` | Edits an **existing** issue's core fields — `title`, `assignees`, `labels`, `milestone`, `body` — via one PATCH with the configured token. `labels`/`assignees` replace the whole set (`[]` clears). For Priority/Effort/Type use `set_issue_fields`; for Status use `update_project_status`. |
| `configure` | Writes okffs config to `.env` — the backend for the `/okffs:setup` prompt. Reuses the `okffs setup` wizard's manifest/serializer: updates only okffs's marked block, preserving your own variables and comments. `app: "finance"` writes `finance/.env` instead; makes sure `.gitignore` covers `.env` at every depth. Usually driven by `/okffs:setup`, not called directly. |
| `delete_issue` | Closes an issue **and** deletes its branch. Destructive — needs `confirmed: true`. |
| `delete_branch` | Deletes a branch **and** closes its issue. Destructive — needs `confirmed: true`. |

Destructive tools (`delete_issue`, `delete_branch`) always warn on the first call and only act when re-called with `confirmed: true`, posting a comment to the issue before doing anything.

## Handling PR reviews

okffs has a built-in loop for review feedback — just ask (*"address the review comments on PR #42"*). Claude reads the threads, fixes the valid ones, commits and pushes, replies per thread, and posts a summary. Claude brings the judgment and the fixes; okffs handles the GitHub plumbing. There's also a slash command, **`/okffs:address_pr_review`** (takes a PR number), that runs the same loop.

By default review threads are left open for you to resolve; set `OKFFS_RESOLVE_THREADS=true` to have okffs resolve them once addressed.

## Autopilot (minimum interference)

For a hands-off session, ask Claude to *"fully handle this"* (or *"minimum interference"*) — or set `OKFFS_AUTOPILOT=true` to make it the default. In autopilot, Claude stops asking you to choose between options for **reversible** decisions, takes the recommended option at each fork, and drives an issue all the way to a PR into the base branch (and a base merge when `OKFFS_AUTO_MERGE_BASE=true`) — then posts an **"Autopilot decisions"** report (one line per choice, with a one-line why) to the PR and the issue, so you can redirect anything in a single message.

It removes confirmation friction; it does **not** grant new powers. The hard stops always interrupt, even in autopilot: destructive tools (`delete_issue` / `delete_branch`), and anything into `OKFFS_PROTECTED_BRANCH` (merge/tag/publish), billable, or irreversible **that you have not opted into**. An explicit env opt-in is the consent and is never re-asked: `OKFFS_PROMOTION_AUTO_REVIEW` (the Copilot review is your own GitHub billing choice), `OKFFS_AUTO_MERGE_PROTECTED`, `OKFFS_TAG_RELEASE`. Correctness stops — a failing check, a pending review, an unresolved thread, a moved branch tip — are never overridden by a flag. And for a real *missing-information* call — where only you hold the context — Claude still asks one quick question rather than guess. Off by default.

## Releases and the promotion gate

`prepare_release` bumps the version and rolls the changelog on a `release/X.Y.Z` branch into your base branch. `promote_branch` then opens the issue-less promotion PR (e.g. `develop → main`), boards it, optionally requests reviewers such as Copilot, and lists the releases the promotion carries. From there, each further step is your call, or an explicit opt-in:

| Step | Manual (default) | Opt-in |
|------|------------------|--------|
| Review feedback | Re-run `promote_branch` to see unresolved threads; fix via `/okffs:address_pr_review` + `fix_into_base`. | — |
| Merge the gate PR | You merge it on GitHub. | `OKFFS_AUTO_MERGE_PROTECTED=true` — a re-run merges once every gate passes (checks green, review landed, threads resolved). |
| Tag the release | Ask Claude to tag it: `tag_release` shows the tag and commit, and creates them once you agree (`v0.13.0`, or `finance-1.3.0` per app). | `OKFFS_TAG_RELEASE=true` — the re-run after the merge tags the release(s) on the merge commit. |
| Sync back | You merge `main → develop` with a merge commit. | `OKFFS_SYNC_BACK=true` — the same run opens and merges the `main → develop` PR as a merge commit (never squash) and checks it has 2 parents. |

With both flags on, the loop is: `promote_branch` → review lands → address it → re-run `promote_branch` merges **and** tags. okffs still refuses, and tells you why, when a check fails, a requested review is pending, a thread is open, or the target branch moved past the merge commit. A tag usually triggers your CI publish, which cannot be undone — turn these on deliberately.

To tag an older release after `main` has moved on, give `tag_release` the number of the pull request that carried it. The tag goes on that pull request's merge commit, and the release isn't marked as the latest one when `main` already has a newer version. In a Claude cloud session that last part needs the current `okffs-cloud.yml`: if yours is from okffs 0.16.0 or earlier, run the [setup command](#claude-cloud-sessions-beta) again.

## Keeping CLAUDE.md in sync

The **`/okffs:update_guidance`** slash command reviews the changes on the current branch and maintains one okffs-owned section of your `CLAUDE.md` — `## Project Guidance (okffs usage)`, delimited by HTML markers — without ever touching your hand-written content. It's guidance curation (tools, env vars, conventions), not a changelog. Set `OKFFS_UPDATE_GUIDANCE=true` to have `create_pull_request` nudge Claude to run it at PR time; the command is always available.

## Automatic doc updates

With `OKFFS_UPDATE_DOCS=true`, `create_pull_request` writes doc updates onto the branch so they land in the PR diff:

- **CHANGELOG.md** — a per-issue [Keep a Changelog](https://keepachangelog.com/en/1.0.0/) **fragment** under `.changes/unreleased/`, assembled into `CHANGELOG.md` at release time by `prepare_release`. Uniquely-named fragments avoid merge conflicts across parallel branches.
- **SECURITY.md** — updated when security-related keywords are detected (only if the file exists).

`CLAUDE.md`, `CONTRIBUTING.md`, and `README.md` are intentionally left for you to maintain. Exclude specific files per repo with `OKFFS_EXCLUDE_DOCS` (valid: `CHANGELOG.md`, `SECURITY.md`).

## GitHub Projects v2

okffs can keep a **Projects v2** board in step with your workflow. It's opt-in with zero overhead when off:

```env
OKFFS_PROJECT_ENABLED=true
OKFFS_PROJECT_ID=PVT_kwHO...     # the board's GraphQL node ID
```

Once enabled, `list_issues` shows each issue's column, priority, and effort (ordered by priority); `update_project_status` moves issues between `Backlog`, `Ready`, `In Progress`, and `Review`; and `create_issue` can set priority/effort and an initial column. **`Done` is deliberately left to GitHub's native automation** (PR merge / issue close → Done) so two systems never fight over the terminal state.

**Priority & Effort** work as either a project-native single-select field (any Projects-capable token) or a GitHub org-level Issue Field. Org-level Issue Fields live outside the project and need a **classic PAT with `admin:org`** plus `OKFFS_CLASSIC_PAT=true` — fine-grained PATs can't reach them yet, so okffs skips that path and asks you to set the value in the UI. Claude infers priority/effort per task by default, falling back to the `OKFFS_DEFAULT_*` values.

**Auto-add** (`OKFFS_PROJECT_AUTO_ADD`) is a fallback for boards without GitHub's native "Auto-add to project" workflow — leave it `false` if your board already auto-adds.

**Token permission:** Projects v2 is GraphQL-only and needs a Projects-capable token — a fine-grained PAT with *Organization → Projects: Read and write*, or a classic PAT with the `project` scope. A single classic token with `repo` + `project` + `admin:org` covers everything, including org-level Issue Fields. Missing permission surfaces a clear `[okffs]` error naming what's needed.

## Multisite (several apps in one repo)

One repository can host several apps — say `finance/` and `health/` — that share the issue tracker, board, branches and token but need **independent versions, changelogs, fragments, tags and release lines**. okffs calls this multisite. Off unless you configure it; a flat single-app repo behaves exactly as before.

```
repo/
├── .env            # shared: token, board, branches, merge methods, OKFFS_APPS=finance,health
├── finance/
│   ├── .env        # OKFFS_APP=finance  (inherits ../.env — a value here wins)
│   ├── package.json  or  VERSION
│   ├── CHANGELOG.md
│   └── .changes/unreleased/
└── health/
    └── …
```

- **Each app directory has its own `.env`** naming the app (`OKFFS_APP`). It inherits the git-root `.env`, so shared values live once. Start Claude Code (or `okffs`) **inside the app directory**, with a `.mcp.json` there or okffs registered at user scope, and that session acts as that app.
- **`OKFFS_APPS`** in the root `.env` is the registry — used to validate app names, drive the migration warnings, and let `promote_branch` name every app's release.
- With an app active: tags are **`{app}-X.Y.Z`** (no `v`), release branches `release/{app}-X.Y.Z`, the app name is always an **issue label** and the default branch identifier (`42-finance-add-budget-view`), and the changelog, fragments and version file live under the app directory. `create_issue` / `plan` / `create_issues_from_list` accept a per-call `app` override; `list_issues` shows `app:` per issue.
- **Versioning**: `package.json` if the app has one, else a plain `VERSION` file that `prepare_release` creates on the app's first release.
- **Root as an app**: set `OKFFS_APP` in the root `.env` too. Leave it unset and a root session keeps the plain `v` tag and root changelog.
- **Setup**: `okffs setup` at the root asks for `OKFFS_APPS` and offers to write each app's `.env`; run inside an app directory it configures just that app. Both make sure `.gitignore` ignores `.env` at **every depth** — an anchored `/.env` would leave `finance/.env` committable.

**Migrating an existing repo.** Only needed when you turn multisite on. Move each app's changelog, `.changes/unreleased/` fragments and version file under its directory; okffs warns at startup about pending root fragments no app release would assemble, an `OKFFS_APP` missing from `OKFFS_APPS`, and a root session with a registry but no `OKFFS_APP`. Existing `vX.Y.Z` tags stay as they are; an app's first release links its tag rather than a compare range. Single-site users need do nothing.

## Claude cloud sessions (beta)

okffs also runs in [Claude cloud sessions](https://code.claude.com/docs/en/claude-code-on-the-web), including the threads of a Claude project. **This is a beta feature that is still being tested.** Local use is unchanged: okffs detects a cloud session by itself, always tries the normal GitHub route first, and uses a cloud route only when the session refuses the normal one.

**Set up a repo once.** Paste this into Claude, on your computer or in the cloud:

> Set up okffs for Claude cloud in this repo: run `npx -y @neturely/okffs@latest setup --cloud`, show me what changed, then open a pull request with those files.

Merge that pull request and you're done. There is nothing to add to the cloud environment, and no token is needed because Claude's cloud signs in to GitHub for you. The command writes these files:

| File | What it's for |
|---|---|
| `.okffs-cloud` | Your okffs settings, copied from `.env` without the token. Read only in cloud sessions, so it never affects local use |
| `.mcp.json` | Starts okffs in ordinary cloud sessions (left alone if okffs is already there) |
| `CLAUDE.md` | A marked note at the top telling Claude to use okffs for GitHub work, and how to run it in project threads, which don't start `.mcp.json` servers |
| `.github/workflows/okffs-cloud.yml` | Lets okffs create tags and releases and delete branches from the cloud. **Read the next section before you merge it** |

The files are committed, so check them before merging, especially in a public repo.

**Tags, releases and deleting branches.** Claude's cloud [blocks these for every tool](https://code.claude.com/docs/en/cloud-environments#github-proxy) on purpose. The `okffs-cloud.yml` workflow lets okffs ask GitHub Actions to do them instead, so merging that file is your decision to allow them. Set up okffs before this existed? Run the setup command again to get the file.

- It works once the file is on the repo's **default branch**. Delete the file to turn it off, or run setup with `--no-workflow` to leave it out.
- Besides board changes (below), it accepts only those three steps. It never deletes the default branch, your base or protected branches, or `main`, `master` and `develop`. okffs still asks for confirmation before deleting.
- Each step usually takes 15 to 40 seconds. In a private repo it uses your GitHub Actions minutes.
- GitHub doesn't start other workflows for a tag made this way. If you publish when a tag is pushed, start that workflow by hand, or publish when a release reaches `main` instead.

### The Projects board from the cloud

Skip this if you don't use a GitHub Projects board. From the cloud, okffs sets Priority, Effort and Issue Type on the issue itself, so they need no board, token or settings. Your organization must have those fields, and at least one recent issue in the repo must already have a Priority or Effort, because that is how okffs finds them.

Claude's cloud can't reach the board, and GitHub's built-in workflow token has no access to Projects. So the same `okffs-cloud.yml` workflow needs a token of yours, saved once on GitHub. **Never paste this token into Claude.**

1. [Create a fine-grained token](https://github.com/settings/personal-access-tokens/new?name=okffs-cloud&description=Use+okffs+within+your+Claude+cloud+projects&expires_in=90&organization_projects=write&issues=read&pull_requests=read). Choose the organization that owns the board as the resource owner. Under **Repository access**, choose the repos you use okffs in. Under **Permissions**, check that Repositories has **Issues: Read-only** and **Pull requests: Read-only**, and Organizations has **Projects: Read and write**, and add nothing else. Copy the token.
2. In your repo, open **Settings → Environments → New environment** and name it `okffs-cloud`.
3. Under **Deployment branches and tags**, choose **Selected branches and tags** and add your default branch only. This keeps a workflow on any other branch from reading the token.
4. Under **Environment secrets**, add a secret named `OKFFS_CLOUD_TOKEN` and paste the token there.
5. Check that your board is in the workflow: `okffs-cloud.yml` has a `BOARDS` line with your `OKFFS_PROJECT_ID`. If it's empty, set `OKFFS_PROJECT_ID` in `.env` or `.okffs-cloud`, run the setup command again and merge the changed files.

Things to know:

- **Protect your default branch.** Anyone who can push to it directly could change the workflow and read the token.
- The token can change every Projects board you can edit in that organization, not only this one, because GitHub can't limit it to one board. okffs's workflow uses it only for the boards on its `BOARDS` line, so other people with write access to the repo can start the workflow, but only for this repo's issues on those boards.
- In a public repo, okffs refuses to use the token until step 3 is done. The run's log shows the issue number and the column or priority you asked for, but what okffs reads from the board is encrypted.
- Private repos on GitHub's Free plan can't have environment secrets. There you can save `OKFFS_CLOUD_TOKEN` as a normal repository secret, but any workflow in the repo can then read it.
- A board owned by a personal account needs a [classic token](https://github.com/settings/tokens/new?scopes=project&description=okffs-cloud) with the `project` scope, because fine-grained tokens can't reach those boards.
- Made your token for okffs 0.16.0? [Edit it](https://github.com/settings/personal-access-tokens) and add **Pull requests: Read-only**. Without it, okffs can't put pull requests from a private repo on the board. The secret stays the same.
- When the token expires, okffs says so. Make a new one and replace the secret.
- `list_issues` also takes 15 to 40 seconds longer from the cloud, because the columns come through the workflow.

### When a cloud step can't be done

okffs on your own computer still can. okffs gives Claude the exact command. Claude runs it there if it can reach your computer (for example with Remote Control), and otherwise gives it to you. For this you need a copy of the repo on that computer with Node.js 20.12 or newer, and okffs signed in to GitHub there through `.env` or `gh auth login`. Board moves also need your board settings in that `.env`, and tagging needs `OKFFS_TAG_RELEASE=true`.

### Running a tool from the shell

This works anywhere: `npx @neturely/okffs tools` lists the tools, and `npx @neturely/okffs call get_issue '{"issue_number": 42}'` runs one.

## Configuration

The quickest way to configure okffs is the wizard — `npx @neturely/okffs setup` — which writes and maintains the `.env` described below for you. The rest of this section documents what it (or you, by hand) can set.

okffs resolves a **token** and a **target repository** with fallbacks, so most users need little config.

**Token** (first match wins):
1. `GITHUB_TOKEN` in a `.env` file — either a [fine-grained PAT](https://github.com/settings/personal-access-tokens/new) (recommended; least privilege) with **Issues**, **Contents**, **Pull requests** (read/write), **Metadata** (read), and **Administration** (read/write) on the repo, or a [classic PAT](https://github.com/settings/tokens/new?scopes=repo&description=okffs) with the `repo` scope (broader — grants access across all your repos).
2. Otherwise the **GitHub CLI** token — if you've run `gh auth login`, it just works.

**Repository** (first match wins):
1. `GITHUB_OWNER` / `GITHUB_REPO` in `.env`.
2. Otherwise **auto-detected** from the `origin` git remote of the directory okffs runs in.

okffs loads `.env` automatically from that directory — no `--env-file` flag needed. A minimal explicit `.env`:

```env
GITHUB_TOKEN=ghp_your_token_here
# Optional — auto-detected from the git origin remote when omitted:
GITHUB_OWNER=your-github-username
GITHUB_REPO=your-repo-name
```

### Optional settings

All optional; unset unless noted. Grouped by concern — the same groups appear in [`.env.example`](.env.example), a copyable template. (`GITHUB_TOKEN` / `GITHUB_OWNER` / `GITHUB_REPO` are covered under [Setup](#setup) above.)

**Branching & pull requests**

| Variable | Default | Purpose |
|----------|---------|---------|
| `OKFFS_BASE_BRANCH` | repo default | Branch new issue branches are created from. |
| `OKFFS_PROTECTED_BRANCH` | — | A branch okffs never autonomously **merges**, tags, or publishes into (e.g. `main`) unless you opt in with `OKFFS_AUTO_MERGE_PROTECTED` / `OKFFS_TAG_RELEASE`. Governs *merging*, not PR *creation*: okffs will freely **open** a PR targeting it (opening is safe — the merge is already gated by branch protection + your manual merge) and just adds a reminder that the merge/tag stay with you. |
| `OKFFS_IDENTIFIER` | — | Prefix for branch names: `{number}-{identifier}-{slug}`. |
| `OKFFS_AUTO_PR` | `false` | Open a draft PR when a new issue branch is created. |
| `OKFFS_BASE_MERGE_METHOD` / `OKFFS_PROTECTED_MERGE_METHOD` | `squash` / `merge` | PR merge method per branch tier (`squash`/`merge`/`rebase`). Records the convention; grants no merge permission. |
| `OKFFS_AUTO_MERGE_BASE` | `false` | Let `merge_pull_request` autonomously merge a green, threads-resolved issue PR into the base branch. Never merges `OKFFS_PROTECTED_BRANCH`. |

**Issue defaults & inference**

| Variable | Default | Purpose |
|----------|---------|---------|
| `OKFFS_DEFAULT_ASSIGNEES` | — | Comma-separated usernames assigned to every new issue. |
| `OKFFS_DEFAULT_LABELS` | — | Comma-separated labels merged with inferred ones. |
| `OKFFS_DEFAULT_PRIORITY` / `OKFFS_DEFAULT_EFFORT` | — | Board Priority/Effort fallback when none is inferred or given. |
| `OKFFS_INFER_PRIORITY` / `OKFFS_INFER_EFFORT` | `true` | Let Claude infer priority/effort from the task. |
| `OKFFS_INFER_TYPE` | `true` | Let Claude infer the native GitHub Issue Type (Task/Bug/Feature/…) from the task. Org-level; skipped cleanly on user repos. |
| `OKFFS_DEFAULT_TYPE` | — | Native Issue Type fallback when none is inferred or given (e.g. `Task`). |
| `OKFFS_PROMPT_METADATA` | `true` | Set `false` to hide the assignees/labels tip. |

**PR review**

| Variable | Default | Purpose |
|----------|---------|---------|
| `OKFFS_RESOLVE_THREADS` | `false` | Auto-resolve PR review threads after they're addressed. |

**Docs & changelog**

| Variable | Default | Purpose |
|----------|---------|---------|
| `OKFFS_UPDATE_DOCS` | `false` | Auto-write CHANGELOG/SECURITY updates on `create_pull_request`. |
| `OKFFS_EXCLUDE_DOCS` | — | Comma-separated docs to skip (`CHANGELOG.md`, `SECURITY.md`). |
| `OKFFS_UPDATE_GUIDANCE` | `false` | Nudge Claude to keep `CLAUDE.md` in sync at PR time. |

**GitHub Projects v2 (board)**

| Variable | Default | Purpose |
|----------|---------|---------|
| `OKFFS_PROJECT_ENABLED` | `false` | Enable the GitHub Projects v2 integration. |
| `OKFFS_PROJECT_ID` | — | The board's GraphQL node ID (required when enabled). |
| `OKFFS_PROJECT_AUTO_ADD` | `false` | Add new issues to the board (fallback when the board has no native auto-add). |
| `OKFFS_PROJECT_INITIAL_STATUS` | — | Column a freshly added issue lands in (e.g. `Backlog`). |
| `OKFFS_CLASSIC_PAT` | `false` | Set `true` only with a classic `admin:org` PAT — enables org-level Issue Field Priority/Effort (broad token; security tradeoff). |

**Branch promotion & releases** (`promote_branch`)

| Variable | Default | Purpose |
|----------|---------|---------|
| `OKFFS_PROMOTION_STATUS` | — | Board Status column the promotion PR card lands in (e.g. `Review`). Needs `OKFFS_PROJECT_ENABLED`. |
| `OKFFS_PROMOTION_REVIEWERS` | — | Comma-separated reviewers to request on the gate PR (e.g. `copilot-pull-request-reviewer[bot]`). Only acted on when `OKFFS_PROMOTION_AUTO_REVIEW=true`. |
| `OKFFS_PROMOTION_AUTO_REVIEW` | `false` | Opt in to auto-request those reviewers, **on gate-PR creation only** (never on re-runs). **⚠️ Cost:** Copilot code review is billable, so this charges per newly-created promotion PR. |
| `OKFFS_TAG_RELEASE` | `false` | After you merge the promotion PR, a `promote_branch` re-run tags the release(s) it carried on the merge commit (`vX.Y.Z`, or `{app}-X.Y.Z` per app). **⚠️ Irreversible:** a tag usually triggers CI publishing. |
| `OKFFS_AUTO_MERGE_PROTECTED` | `false` | Let a `promote_branch` **re-run** merge the gate PR into `OKFFS_PROTECTED_BRANCH` once every gate passes (checks green, no pending requested review, threads resolved). With `OKFFS_TAG_RELEASE` it then tags — the fully handled promotion. The only way okffs merges the protected branch. |
| `OKFFS_SYNC_BACK` | `false` | `promote_branch` syncs the protected branch back into the base branch (`main → develop`) once it has commits the base lacks — opens/reuses the PR and merges it with a **merge commit** (never squash; a squash causes phantom conflicts on the next promotion) under the usual gates, then checks it has 2 parents. |

**Multisite** (several apps in one repo)

| Variable | Default | Purpose |
|----------|---------|---------|
| `OKFFS_APPS` | — | Root `.env`: comma-separated registry of app directories (`finance,health`). |
| `OKFFS_APP` | — | An app directory's `.env` (inherits the root's): the app this directory is. Sets the tag prefix `{app}-`, release-branch prefix, default label and identifier. In the root `.env` only when the root is itself an app. |

**Autopilot (minimum interference)**

| Variable | Default | Purpose |
|----------|---------|---------|
| `OKFFS_AUTOPILOT` | `false` | Default the session to [autopilot](#autopilot-minimum-interference): take the recommended option at each reversible fork, drive to a base-branch PR, and report the decisions. Hard stops (destructive tools, and anything protected/billable/irreversible you have not opted into) still interrupt. Per-request activation (*"fully handle this"*) works regardless. |

## Conventions

- **Branches:** `{issue-number}-{kebab-title-slug}` (title truncated to ~5 words), e.g. `42-add-hero-section-to-homepage`.
- **PRs:** titled `Close #42 - Add hero section to homepage`; the body always includes `Closes #42`. GitHub auto-closes the issue when the PR merges into the repo's **default branch**. If `OKFFS_BASE_BRANCH` points at a non-default branch (e.g. `develop`), close the issue manually with `close_issue` — `create_pull_request` flags this.
- Destructive tools require `confirmed: true`; bulk-creating tools confirm first.
- GitHub is always the source of truth for issue state — never local.
- **Prefer okffs tools over raw `git`/`gh`.** When an okffs tool covers the action — issues, PRs, comments, review threads (`resolve_review_thread` / `address_pr_review`), releases, project status — use it and honour its env toggles (`OKFFS_RESOLVE_THREADS`, `OKFFS_BASE_BRANCH`, `OKFFS_PROTECTED_BRANCH`, …) rather than re-deriving the behaviour. Fall back to raw `git`/`gh` only when no okffs tool fits.

## Getting help

- **Setup or connection problems:** run `npx @neturely/okffs setup` again. It checks your token, repo and branches against GitHub and tells you what's wrong.
- **Questions and bugs:** search the [open issues](https://github.com/neturely/okffs/issues) first, then [open a new one](https://github.com/neturely/okffs/issues/new). Include what you asked Claude to do, the full error message, and your okffs and Node.js versions.

Issues are public, so never paste your GitHub token or the contents of your `.env`.

## Contributing

Bug reports, feature ideas, and PRs are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md) for development setup, how to add a tool, commit/branch conventions, and publishing. Release notes live in [CHANGELOG.md](CHANGELOG.md) and on the [Releases](https://github.com/neturely/okffs/releases) page.

## License

[MIT](LICENSE)
