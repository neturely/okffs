# Changelog

All notable changes to this project will be documented in this file.
See [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).

## [Unreleased]

## [0.16.0] - 2026-12-26
### Changed
- `delete_branch` gives a clear answer for a branch without an issue number in its name: nothing is deleted, and it says how to delete the branch yourself
- okffs's own releases are now tagged and published automatically when a new version is merged to `main` ([#378](https://github.com/neturely/okffs/issues/378))
- Align CLAUDE.md with the global rules ([#370](https://github.com/neturely/okffs/issues/370))
### Added
- In the commands and files it gives you for the cloud, a preview version of okffs points at `@neturely/okffs@next`. Running `okffs setup --cloud` with a stable version moves the files back to `@latest`
- **Beta:** in Claude cloud sessions, okffs sets Priority and Effort on the issue itself, so they no longer need a Projects board or any settings ([#413](https://github.com/neturely/okffs/issues/413))
- Add Getting help section to README ([#411](https://github.com/neturely/okffs/issues/411))
- **Beta:** okffs can move and add cards and read columns on a GitHub Projects board from Claude cloud sessions. **You need to set this up:** save a GitHub token for the board once, in an environment only your default branch can use. Follow [the steps](https://github.com/neturely/okffs#the-projects-board-from-the-cloud) ([#406](https://github.com/neturely/okffs/issues/406))
- **Beta:** okffs can create tags and releases and delete branches from Claude cloud sessions. **You need to turn this on:** `okffs setup --cloud` writes `.github/workflows/okffs-cloud.yml`, and it works once you merge that file into your default branch. Claude's cloud blocks these steps on purpose, so read [what it allows](https://github.com/neturely/okffs#claude-cloud-sessions-beta) first ([#402](https://github.com/neturely/okffs/issues/402))
- When a step can't be done from the cloud, okffs gives the command to run with okffs on your own computer ([#402](https://github.com/neturely/okffs/issues/402))
- **Beta:** okffs works in Claude cloud sessions, including project threads. This part is still being tested. If you don't use Claude in the cloud, nothing changes and there is nothing to set up. **You need to set this up:** run `okffs setup --cloud` once per repo and merge the files it writes. ([#373](https://github.com/neturely/okffs/issues/373))
- `okffs tools` and `okffs call <tool>` run any okffs tool from a shell ([#373](https://github.com/neturely/okffs/issues/373))
### Fixed
- Committing, opening a pull request and `OKFFS_AUTO_PR` drafts work in a clone that follows only one branch (`git clone --depth 1` or `--single-branch`)
- `prepare_release` works when `package.json` is written without spaces ([#400](https://github.com/neturely/okffs/issues/400))
- Tools report what actually happened: a PR that is still a draft is no longer called ready, and a failed branch no longer hides the issue that was created ([#374](https://github.com/neturely/okffs/issues/374))
### Security
- Upgrade dependencies to clear all `npm audit` advisories, including zod 3 → 4 (tool schemas now come from zod's built-in JSON Schema output, so `zod-to-json-schema` is gone)
- The npm package now contains only the files listed in `package.json`, so a stray file such as an `.env` backup can't be packed from a working folder. No published version contained one.
- `.gitignore` covers every `.env` variant and backup on `develop` too, matching `main` ([#264](https://github.com/neturely/okffs/pull/264))

## [0.15.0] - 2026-11-03
### Added
- `get_pr_checks` watches a deploy: `ref` (tag/branch/sha), bounded `wait_for_checks`, and `log_match` to confirm a line (e.g. a migration) appeared in the run's log ([#362](https://github.com/neturely/okffs/issues/362))
- `OKFFS_SYNC_BACK=true`: `promote_branch` syncs the protected branch back into the base branch (`main → develop`) with a true merge commit — never squash — under the merge gates, and verifies it has 2 parents ([#361](https://github.com/neturely/okffs/issues/361))
- `commit_and_update` infers the issue branch from a checked-out `{issue}-…` branch (or a new explicit `branch` param) when the issue has no **Branch:** line, and backfills the line — the same evidence `create_pull_request` trusts ([#304](https://github.com/neturely/okffs/issues/304))
### Changed
- npm publishing now uses Trusted Publishing (GitHub OIDC) instead of an expiring `NPM_TOKEN` secret ([#329](https://github.com/neturely/okffs/issues/329))
### Fixed
- Changelog fragment type now comes from the issue's native Type and labels (security → Security, Bug → Fixed, Feature/enhancement → Added) before title keywords ([#359](https://github.com/neturely/okffs/issues/359))

## [0.14.0] - 2026-10-31
### Fixed
- wait_for_checks: grace period when no checks are registered yet ([#351](https://github.com/neturely/okffs/issues/351))
- Surface fetch-failed cause and retry PR creation on network errors ([#345](https://github.com/neturely/okffs/issues/345))
### Added
- get_pr_checks: report a PR's check runs with failing job log tails ([#348](https://github.com/neturely/okffs/issues/348))
- merge_pull_request: wait_for_checks option to wait for pending checks ([#347](https://github.com/neturely/okffs/issues/347))
### Changed
- CI: run npm test on pull requests ([#353](https://github.com/neturely/okffs/issues/353))

## [0.13.2] - 2026-09-18
### Added
- promote_branch: create the GitHub Release entry for each tag it creates ([#337](https://github.com/neturely/okffs/issues/337))
### Fixed
- prepare_release: link the section to the release page when the previous version has no tag under the app's prefix ([#339](https://github.com/neturely/okffs/issues/339))

## [0.13.1] - 2026-09-18
### Added
- create_pull_request: scope the changelog fragment by the issue's app label when the session has no OKFFS_APP ([#330](https://github.com/neturely/okffs/issues/330))
### Changed
- prepare_release: optional `app` argument; refuse from a root session with a registry but no OKFFS_APP ([#332](https://github.com/neturely/okffs/issues/332))

## [0.13.0] - 2026-09-18
**Multisite.** okffs now supports several apps in one repository — e.g. `finance/` and `health/` — sharing one issue tracker, board, branches and token while each keeps its own version, changelog, fragments, tags and release line. Alongside it, the promotion flow can now be fully handled: after the gate PR's review lands, a `promote_branch` re-run merges it and tags the release, each step an explicit opt-in. Single-site repos are unaffected — with `OKFFS_APP` / `OKFFS_APPS` unset, every path behaves exactly as before.

### Added
- **Multisite (multi-app monorepo) support** ([#306](https://github.com/neturely/okffs/issues/306)): `OKFFS_APPS=finance,health` in the git-root `.env` registers the apps; each app directory has its own `.env` with `OKFFS_APP=<name>` that inherits the root's (closer file wins, [#308](https://github.com/neturely/okffs/issues/308)). With an app set, tags are `{app}-X.Y.Z` (no `v`), release branches `release/{app}-X.Y.Z`, the app name is always an issue label and the default branch identifier, and the changelog, fragments and version file resolve under the app directory. `create_issue`, `plan` and `create_issues_from_list` take a per-call `app` override validated against the registry; `list_issues` shows `app:` per issue; startup warnings cover app/registry mismatches and pending root fragments that no app release would assemble (migration) ([#309](https://github.com/neturely/okffs/issues/309))
- `VERSION`-file versioning: when a repo (or app) has no `package.json`, `prepare_release` bumps a plain `VERSION` file, creating it on the first release with a warning; `package-lock.json` is bumped only when present ([#307](https://github.com/neturely/okffs/issues/307))
- `OKFFS_TAG_RELEASE=true`: after you merge a promotion PR, a `promote_branch` re-run tags the release(s) it carried on the merge commit — `vX.Y.Z`, or one `{app}-X.Y.Z` per app whose version changed in that promotion. Idempotent; refuses (and says why) when the tag exists elsewhere or the target tip has moved past the merge commit ([#310](https://github.com/neturely/okffs/issues/310))
- `OKFFS_AUTO_MERGE_PROTECTED=true`: a `promote_branch` re-run over an existing gate PR merges it into the protected branch once every gate passes — open, non-draft, conflict-free, all statuses and check runs green, **no pending requested review** (e.g. Copilot still running), every thread resolved — using `OKFFS_PROTECTED_MERGE_METHOD`; with `OKFFS_TAG_RELEASE` it then tags in the same call. The gates are shared with `merge_pull_request` (`src/pr_gates.ts`), which itself is unchanged and still never merges the protected branch ([#311](https://github.com/neturely/okffs/issues/311))
- Promotion PRs list the releases they carry: a `## Releases in this promotion` section (and a response note) names each app whose version differs between head and base, with the tag the merge will yield ([#312](https://github.com/neturely/okffs/issues/312))
- Setup for multisite: `okffs setup` offers to write each registry app's `.env`, switches to a site mode when run inside an app directory, and — like the `configure` tool (`app: "<name>"`) — makes sure `.gitignore` ignores `.env` at every depth, since an anchored `/.env` would leave `finance/.env` committable. New manifest keys: `OKFFS_APPS`, `OKFFS_APP`, `OKFFS_TAG_RELEASE`, `OKFFS_AUTO_MERGE_PROTECTED` ([#313](https://github.com/neturely/okffs/issues/313))

### Changed
- Autopilot: an explicit env opt-in now counts as consent and is never re-asked — `OKFFS_PROMOTION_AUTO_REVIEW` (the billable Copilot review is your own GitHub billing choice), `OKFFS_AUTO_MERGE_PROTECTED`, `OKFFS_TAG_RELEASE`. Correctness stops (failing check, pending review, unresolved thread, moved tip) are never overridden by a flag ([#311](https://github.com/neturely/okffs/issues/311))
- `.env` loading: the working directory's `.env` is loaded first and the enclosing git root's underneath it; when they are the same file (every single-site repo) it is loaded once, exactly as before. Nothing is written to stdout ([#308](https://github.com/neturely/okffs/issues/308))
- Release paths (changelog, fragments, version file, tag prefix, release branch) are resolved through one app-descriptor seam (`src/apps.ts`) whose single-site descriptor reproduces the previous layout byte for byte ([#307](https://github.com/neturely/okffs/issues/307))
### Fixed
- Epic issues no longer get a branch, **Branch:** line, init commit or draft PR — a draft PR's `Closes #N` could close the epic on merge while its children were still open. `create_issue`, `plan` and `create_issues_from_list` skip them for an `Epic` type; `commit_and_update` / `create_pull_request` on an epic point at its children instead of erroring ([#323](https://github.com/neturely/okffs/issues/323))

## [0.12.0] - 2026-08-21
### Added
- Promotion-PR review feedback is surfaced proactively: re-running `promote_branch` on an existing gate PR reports its unresolved review threads (count + reviewers + the `address_pr_review` loop to run) without re-requesting the billable review, and `list_issues` prints a "Release gate" header when the open base→protected PR has unresolved threads — even with zero open issues. Pure summarization in `src/review_gate.ts` ([#302](https://github.com/neturely/okffs/issues/302))
### Changed
- Pure-logic test coverage built out to 70 tests (#253 baseline): branch/version/remote/priority helpers, issue-body parsing, commit-message splitting, the CLI `.env` round-trip, and the #257 repo-scoped board transforms (fixture-proven against foreign-board leakage) now live in importable pure modules — `branch.ts`, `version.ts`, `remote.ts`, `priority.ts`, `projects_transform.ts` — with re-exports keeping every importer unchanged ([#259](https://github.com/neturely/okffs/issues/259))
### Fixed
- `update_issue` with a `body` no longer wipes okffs-owned issue metadata: the `**Branch:**` line and `## Relationships` section are re-appended automatically when the new body omits them (escape hatch: `preserve_metadata: false`), so `commit_and_update` / `merge_pull_request` / `create_pull_request` keep working after a body rewrite. `extractBranchFromBody` is now anchored to a line start, so a body that merely quotes the branch-line pattern mid-prose can't shadow the real branch line ([#295](https://github.com/neturely/okffs/issues/295))
### Removed
- The deprecated one-release aliases from 0.11.0: `hint` on `commit_and_update` (use `message`, #290), `description` on `create_issue` and the task objects of `plan` / `create_issues_from_list` (use `body`, #282), and `issue` on `update_project_status` (use `issue_number`, #278). Passing a removed name now returns an actionable error naming the canonical param ([#297](https://github.com/neturely/okffs/issues/297))

## [0.11.0] - 2026-08-12
### Security
- `commit_and_update` no longer silently sweeps untracked files into commits: staging defaults to tracked-modified only (`git add -u`), untracked files require `include_untracked: true`, a secrets deny-list (`.env*`, `*.pem`, `*.key`, `id_rsa*`, `*credentials*`, `*.p12`, `*.pfx`) refuses secret-looking filenames unless overridden, the caller's `hint` is used verbatim as the commit message, and the tool result lists every staged file untruncated with per-file +/- counts ([#265](https://github.com/neturely/okffs/issues/265))
### Added
- `comment_issue` can upsert: pass a `marker` to edit the existing comment carrying that hidden marker in place (or create it), enabling a single running status comment per issue instead of an append-only thread ([#267](https://github.com/neturely/okffs/issues/267))
### Changed
- `body` is now the canonical issue-body param across `create_issue`, `plan`, and `create_issues_from_list` (matching `update_issue` and GitHub's own field); `description` remains as a deprecated alias for one release — using it warns, passing both errors ([#282](https://github.com/neturely/okffs/issues/282))
- `message` is now the canonical commit-message param on `commit_and_update` (`hint` stays as a deprecated alias for one release), and unknown parameters like `commit_message` are rejected with an actionable error instead of being silently stripped — a mis-guessed param name previously discarded the caller's message and committed with the auto-generated fallback ([#290](https://github.com/neturely/okffs/issues/290))
### Fixed
- `commit_and_update` no longer surfaces a raw `MCP error -32603: fetch failed`: an issue-lookup failure returns a contextual error, a comment-post failure after the durable commit+push returns success-with-warning carrying the commit hash and branch, and all GitHub fetches now carry a 30s timeout (GETs retried once; writes never) ([#284](https://github.com/neturely/okffs/issues/284))

## [0.10.2] - 2026-08-11
### Changed
- update_project_status: rename `issue` param to `issue_number` for cross-tool consistency (`issue` stays as a deprecated alias for one release) ([#278](https://github.com/neturely/okffs/issues/278))

### Fixed
- Stale owner after repo transfer: head= filter silently matches nothing — canonicalize owner/repo at startup + name the… ([#273](https://github.com/neturely/okffs/issues/273))
- summarizeGitHubError drops the 422 errors[] detail; auto-PR retry predicate misses "Validation Failed" 422s ([#271](https://github.com/neturely/okffs/issues/271))
- commit_and_update no longer reports a false failure on retry — a clean tree whose HEAD already matches the remote tip is treated as an idempotent success ([#269](https://github.com/neturely/okffs/issues/269))

## [0.10.1] - 2026-07-16
### Changed
- list_issues board column is cross-repo unsafe — project: reports another repo's status on number collisions ([#257](https://github.com/neturely/okffs/issues/257))
- Harden env-var parsing: filter empty entries in comma-list vars + audit empty/missing values ([#253](https://github.com/neturely/okffs/issues/253))
### Fixed
- address_pr_review: route protected-head fixes through fix_into_base, not a follow-up issue + issue branch ([#255](https://github.com/neturely/okffs/issues/255))

## [0.10.0] - 2026-07-14
### Added
- Autopilot / "minimum interference" mode — autonomous issue → develop-PR with a decisions report ([#238](https://github.com/neturely/okffs/issues/238))
### Fixed
- Silent auto-PR failure in create_issue - swallowed to stderr, retry on 422 ([#247](https://github.com/neturely/okffs/issues/247))

## [0.9.0] - 2026-07-11
### Changed
- commit_and_update: empty commit subject from whitespace-only or leading-blank-line hint ([#236](https://github.com/neturely/okffs/issues/236))
### Added
- `/okffs:setup` prompt + `configure` tool — configure okffs conversationally inside Claude Code (the in-chat counterpart to the `okffs setup` CLI). Claude interviews you from the same manifest the CLI uses and persists via `configure`, which writes only okffs's marked `.env` block and preserves your own variables/comments. On startup the server also stamps the configuring version and, when okffs has been upgraded and new options exist, nudges you (once) to run `/okffs:setup` ([#242](https://github.com/neturely/okffs/issues/242))
- `okffs setup` — an interactive CLI wizard to create/update `.env` for a repo, with Quick/Full first-run modes and a sync mode that only prompts for options new since your last run (e.g. after an okffs upgrade). Runs a non-fatal GitHub sanity check and prints a config banner. Reach it via `npx @neturely/okffs setup` ([#240](https://github.com/neturely/okffs/issues/240))

## [0.8.0] - 2026-07-08
### Added
- Add an issue-less "fix PR into base branch" tool (open + merge into develop, the mirror of promote_branch) ([#226](https://github.com/neturely/okffs/issues/226))
- merge_pull_request: accept pr_number for issue-less fix PRs into the base branch (merge-only mode) ([#224](https://github.com/neturely/okffs/issues/224))
### Changed
- Harden reply_to_review_comment against reply-without-resolve footgun ([#230](https://github.com/neturely/okffs/issues/230))
- commit_and_update: split hint into subject + body instead of a blind 72-char slice ([#228](https://github.com/neturely/okffs/issues/228))
- Document fix_into_base + merge_pull_request pr_number mode; remove leaked INSTRUCTIONS.md and gitignore it ([#232](https://github.com/neturely/okffs/issues/232))

## [0.7.0] - 2026-07-06
### Added
- Address #217 review: allow clearing milestone in update_issue + accurate auth wording ([#218](https://github.com/neturely/okffs/issues/218))
- Add merge-method-per-tier config: OKFFS_BASE_MERGE_METHOD / OKFFS_PROTECTED_MERGE_METHOD ([#209](https://github.com/neturely/okffs/issues/209))
- create_pull_request: opt-in draft/empty-branch mode to backfill a PR for a branch with no commits ([#205](https://github.com/neturely/okffs/issues/205))
- Add update_issue tool — mutate title/assignees/labels/milestone on an existing issue ([#203](https://github.com/neturely/okffs/issues/203))
- Support GitHub native Issue Types: infer + set on create_issue, surface in list_issues ([#201](https://github.com/neturely/okffs/issues/201))
### Changed
- Autonomous base-branch merge for green issue PRs (opt-in, heavily gated; never touches protected) ([#211](https://github.com/neturely/okffs/issues/211))

## [0.6.0] - 2026-07-05
### Fixed
- Reorganise env vars into labelled groups across .env.example and README (and fix stale/missing entries) ([#196](https://github.com/neturely/okffs/issues/196))
- Address Copilot review on promote_branch (#187): match open PR by head+base, drop unused import, fix stale comment ([#190](https://github.com/neturely/okffs/issues/190))
- Fix OKFFS_PROTECTED_BRANCH semantics: govern merging, not PR creation ([#181](https://github.com/neturely/okffs/issues/181))
### Added
- promote_branch: gate auto reviewer-request behind OKFFS_PROMOTION_AUTO_REVIEW (create-only), document Copilot cost ([#194](https://github.com/neturely/okffs/issues/194))
- address_pr_review: complete the loop when the reviewed PR's head is a protected branch (promotion/gate PRs) ([#192](https://github.com/neturely/okffs/issues/192))
- Add promote_branch tool: issue-less develop→main PR added to the board ([#182](https://github.com/neturely/okffs/issues/182))
### Changed
- promote_branch: guard PR body against auto-closing issues when the promotion base is the default branch ([#188](https://github.com/neturely/okffs/issues/188))
- Strengthen guidance so Claude prefers okffs tools over raw gh/git ([#183](https://github.com/neturely/okffs/issues/183))

## [0.5.2] - 2026-07-04
### Added
- okffs now sends MCP server `instructions` in its `initialize` response, which hosts (Claude Code, etc.) surface to the agent each session — steering it to prefer okffs tools over raw git/gh and to honour the `OKFFS_*` toggles. The brief ships with the package version, so upgrading okffs automatically updates the guidance the agent sees (how new tools get adopted instead of old habits) ([#169](https://github.com/neturely/okffs/issues/169)).
- New `set_issue_fields` tool sets a board Priority and/or Effort on an **existing** issue (adding it to the board first if needed), handling both project-native single-selects and org-level Issue Fields (classic PAT). `create_issue` only sets these at creation time; Status stays with `update_project_status` ([#171](https://github.com/neturely/okffs/issues/171)).
### Fixed
- `create_pull_request` now handles issues whose branch okffs didn't create (no `**Branch:**` line — e.g. pre-okffs issues or a hand-made branch): pass an explicit `branch`, or check out a `{issue-number}-…` branch to have it inferred, and okffs backfills the `**Branch:**` link onto the issue so later calls resolve it ([#173](https://github.com/neturely/okffs/issues/173)).

## [0.5.1] - 2026-07-04
### Added
- publish.yml: create the GitHub Release automatically on stable tags ([#156](https://github.com/neturely/okffs/issues/156))
- Add OKFFS_PROTECTED_BRANCH — hard confirmation gate before okffs promotes into a protected branch ([#152](https://github.com/neturely/okffs/issues/152))
### Changed
- Guidance: agents using okffs should prefer its tools/env over raw gh/git (fallback only) ([#154](https://github.com/neturely/okffs/issues/154))
### Fixed
- `delete_branch` and `delete_issue` no longer write changelog fragments for pure cleanup — `create_pull_request` remains the single source of auto-changelog entries, matching `close_issue` ([#160](https://github.com/neturely/okffs/issues/160)).
- `close_issue` now cleans up an untouched `OKFFS_AUTO_PR` draft: when an issue is closed with no work, its empty draft PR is closed and the branch deleted (a ready PR, or a branch with real commits, is left untouched) ([#162](https://github.com/neturely/okffs/issues/162)).

## [0.5.0] - 2026-07-04
### Changed
- Rewrote the README for a friendlier first read: a plain-language intro and one-step quickstart up front, the internal build-phase "Status" section removed, and the scattered env-var documentation consolidated into a single Configuration reference table. Development setup, publishing, and codebase-search detail moved to CONTRIBUTING.md (#142).
- `create_issue` now injects the board's **real** Priority/Effort option names into its inference guidance (resolved at tools/list time), so Claude infers against the actual board options — e.g. a `P0/P1/P2` board — instead of the generic `Urgent/High/Medium/Low` scale. Falls back to the generic scale when the board is unreachable or the options can't be read (#133).
### Fixed
- Harden org Issue Field / Projects queries against pagination truncation: bump the org `issueFields` and per-issue `issueFieldValues` page sizes (and the project `fields` query) so Priority/Effort are reliably found on boards/orgs with many fields, rather than being missed past the first page (PR #140 review). Also corrected the `create_pull_request` tool description to reflect the fragment-based `OKFFS_UPDATE_DOCS` behaviour (it writes a `.changes/unreleased/` fragment, not a direct `CHANGELOG.md` edit).
- Board Priority/Effort/initial-status steps that are skipped or fail are now surfaced in the tool response instead of only being written to the server's stderr (`console.warn`), which the host and user never see. When a field is requested but not applied (e.g. the board's field is an org-level Issue Field needing a classic PAT, or the value has no matching option), `create_issue`, `create_issues_from_list`, and `plan` now print a `⚠` line explaining why — an enabled board step is never silently dropped (#146).
- The org-level Issue Fields preview API (used for `list_issues` Priority/Effort and `create_issue` option lookup) is now retried up to 3 times with a short backoff on transient failures, making it far less likely to intermittently drop Priority/Effort. Permission errors (403/FORBIDDEN) are still reported immediately without retry (#137).
### Added
- `create_issues_from_list` and `plan` now place each issue on the GitHub Projects v2 board like `create_issue` does — adding it, setting an inferred/default Priority and Effort, and applying `OKFFS_PROJECT_INITIAL_STATUS` — when `OKFFS_PROJECT_AUTO_ADD=true`. Both tools gained per-task `priority`/`effort` params. Board logic is now shared in `src/board.ts` (#144).

## [0.4.0] - 2026-07-03
### Added
- Priority-aware workflow: `list_issues` now shows each issue's `priority:` and **orders the listing by Priority** (Urgent → High → Medium → Low → unset) so the most important work surfaces first when deciding what to do next. New `OKFFS_DEFAULT_PRIORITY` env var applies a fallback Priority to new issues when `create_issue` isn't given one (mirrors `OKFFS_DEFAULT_LABELS`). Priority is read from a project-native field, or a GitHub org-level Issue Field when `OKFFS_CLASSIC_PAT=true`.
- Effort support, mirroring Priority: `create_issue` accepts an `effort` param (plus `OKFFS_DEFAULT_EFFORT`), and `list_issues` shows each issue's `effort:`. Works with both a project-native Effort field and a GitHub org-level Issue Field (via `OKFFS_CLASSIC_PAT`). The org Issue Field layer was generalized (`getOrgIssueField(name)`, name-keyed project metadata) so Priority, Effort, and any future single-select field share one code path.
- `create_issue` now asks Claude to **infer** an issue's `priority` and `effort` from the task itself (using the common scale), the same way it already infers labels — falling back to `OKFFS_DEFAULT_PRIORITY`/`OKFFS_DEFAULT_EFFORT` only when it can't judge. Toggle per field with `OKFFS_INFER_PRIORITY` / `OKFFS_INFER_EFFORT` (default on). Injecting each board's real option names for accurate inference on non-standard boards is tracked in [#133](https://github.com/neturely/okffs/issues/133).
- `OKFFS_CLASSIC_PAT` env flag (default `false`) — gates the org-level Issue Field Priority path (#91) behind an explicit opt-in that declares `GITHUB_TOKEN` is a classic PAT with `admin:org`. When off, okffs skips the org `organization.issueFields` call entirely and tells you to set Priority in the UI, avoiding a doomed API call and keeping the broad-scoped-token requirement opt-in for this public package ([#91](https://github.com/neturely/okffs/issues/91)).
- `create_issue`'s `priority` now supports GitHub **org-level Issue Fields** (e.g. Priority), not just project-native single-select fields. When the board's Priority field reports no options (the org Issue Field signature), okffs resolves the option via `organization.issueFields` and sets it on the issue with `setIssueFieldValue`. Requires a classic PAT with `admin:org` (fine-grained PATs get FORBIDDEN for this preview API); degrades gracefully with an actionable `[okffs]` message otherwise ([#91](https://github.com/neturely/okffs/issues/91)).
- `OKFFS_PROJECT_INITIAL_STATUS` — pins a freshly auto-added issue to a chosen board column (e.g. `Backlog`). `create_issue` sets it after the draft PR is created so it wins over GitHub's "PR linked to issue" workflow, which otherwise flips scaffolded issues straight to "In Progress" ([#103](https://github.com/neturely/okffs/issues/103)).

### Changed
- `OKFFS_UPDATE_DOCS` now writes a per-issue changelog **fragment** at `.changes/unreleased/{issue-number}-{slug}.md` instead of editing the shared `CHANGELOG.md` on each branch, so parallel issue branches no longer conflict on the changelog. `prepare_release` assembles the fragments into `CHANGELOG.md` and deletes them in the release commit (changesets/towncrier pattern) ([#105](https://github.com/neturely/okffs/issues/105)).

### Fixed
- Projects v2 auto-add no longer fails silently: `create_issue` now surfaces an auto-add failure in its response (not just the server log), and the Projects permission error now recognises the `INSUFFICIENT_SCOPES` case and points at the gh-CLI fallback token's missing `project` scope ([#101](https://github.com/neturely/okffs/issues/101)).

## [0.3.0] - 2026-07-01
### Changed
- Harden publish workflow: prerelease-safe npm tag + verify-only job ([#95](https://github.com/neturely/okffs/issues/95))
- Phase 5: document Projects v2 integration (env vars, token scope, conversational flow) ([#85](https://github.com/neturely/okffs/issues/85))
- Phase 5: enrich list_issues with current project column ([#84](https://github.com/neturely/okffs/issues/84))
- Phase 5: Projects v2 GraphQL foundation — config, projects.ts, field discovery ([#81](https://github.com/neturely/okffs/issues/81))
### Added
- Automated MCP Registry publish on tag via GitHub OIDC — a `vX.Y.Z` tag now publishes to both npm and the MCP Registry, with no stored registry token ([#79](https://github.com/neturely/okffs/pull/79))
- Phase 5: clearer create_issue warning when Priority is an org Issue Field ([#93](https://github.com/neturely/okffs/issues/93))
- Phase 5: add update_project_status tool (Backlog/Ready/In Progress/Review) ([#82](https://github.com/neturely/okffs/issues/82))
- Phase 5: create_issue auto-add to board + priority field ([#83](https://github.com/neturely/okffs/issues/83))

## [0.2.2] - 2026-06-30
### Added
- Published to the official MCP Registry (`io.github.neturely/okffs`): added `server.json` and an `mcpName` field to `package.json` for registry package-ownership verification.

## [0.2.1] - 2026-06-30
### Changed
- Migrated the project to the `neturely` GitHub organization; updated repository, homepage, and documentation links accordingly.
- Renamed the npm package from `okffs` to the scoped `@neturely/okffs` (published publicly via `publishConfig.access`). The unscoped `okffs` package is deprecated — install `@neturely/okffs` going forward.
- README: removed the "Work in progress" banner and led the auth docs with the fine-grained PAT (classic PAT demoted to a fallback).

## [0.2.0] - 2026-06-28
### Fixed
- The MCP server now reports the real package version instead of a hard-coded `0.0.1`.
- Auto-doc entries are now concise title-based one-liners instead of truncated summary dumps; CLAUDE.md and CONTRIBUTING.md are no longer auto-updated (CHANGELOG.md, plus SECURITY.md when relevant, are the only auto-doc targets) ([#60](https://github.com/2b9sa2owa/okffs/issues/60)).
- Corrected the stale `OKFFS_EXCLUDE_DOCS` example in the README (valid options are `CHANGELOG.md`, `SECURITY.md`) ([#62](https://github.com/2b9sa2owa/okffs/issues/62)).

### Added
- `prepare_release` tool — bumps the version (`package.json` + `package-lock.json`), rolls the CHANGELOG (`[Unreleased]` → a dated version section with updated compare links), commits on a release branch, and opens a PR. Two-step confirm; explicit `version`/`bump` or inferred. Does not tag or publish ([#68](https://github.com/2b9sa2owa/okffs/issues/68)).
- `update_guidance` MCP prompt (slash command) that intelligently maintains a bounded, okffs-owned `## Project Guidance (okffs usage)` section of CLAUDE.md (marker-delimited; never touches your other content) to reflect new/changed functionality, plus the `OKFFS_UPDATE_GUIDANCE` env var to nudge it at PR time ([#64](https://github.com/2b9sa2owa/okffs/issues/64), [#66](https://github.com/2b9sa2owa/okffs/issues/66)).
- A Changelog section in the README linking to Releases and `CHANGELOG.md` ([#62](https://github.com/2b9sa2owa/okffs/issues/62)).
- PR review-response workflow: new `list_pr_review_comments`, `reply_to_review_comment`, and `resolve_review_thread` tools, plus an `address_pr_review` MCP prompt (slash command) that reads a PR's review comments, fixes them, replies per thread, and posts a summary. Thread resolution is gated by the new `OKFFS_RESOLVE_THREADS` env var (default off) ([#58](https://github.com/2b9sa2owa/okffs/issues/58)).
- Reduced auth/setup friction: token resolves from `GITHUB_TOKEN` or falls back to `gh auth token`, and owner/repo auto-detect from the `origin` git remote when env vars are unset ([#56](https://github.com/2b9sa2owa/okffs/issues/56)).

## [0.1.6] - 2026-06-27
### Added
- `plan` tool — takes a free-text description plus the issue breakdown Claude generates from it (titles, descriptions, labels, inter-task relationships), previews the plan, and creates all issues + branches (and draft PRs when `OKFFS_AUTO_PR=true`) in one shot. Resolves relationships to issue numbers and writes them to each issue's `## Relationships` section ([#42](https://github.com/2b9sa2owa/okffs/issues/42)).
- Redesigned `list_issues` — each open issue now shows its branch + URL, any linked open/draft PR (matched by head branch), and its relationships (parent, children, blocked-by, blocking) as a tree ([#43](https://github.com/2b9sa2owa/okffs/issues/43)).
- `OKFFS_IDENTIFIER` env var — when set, branch names use `{issue-number}-{identifier}-{slug}` instead of `{issue-number}-{slug}` ([#41](https://github.com/2b9sa2owa/okffs/issues/41)).

### Changed
- `OKFFS_UPDATE_DOCS` auto-changelog now fires only on `create_pull_request`; `comment_issue` and `close_issue` no longer trigger doc updates, making `create_pull_request` the single source of changelog entries and eliminating noisy/duplicate entries ([#47](https://github.com/2b9sa2owa/okffs/issues/47)).
- `create_pull_request` now commits all updated docs (CLAUDE.md, CONTRIBUTING.md, SECURITY.md), not just CHANGELOG.md.

### Fixed
- `OKFFS_AUTO_PR=true` left the CHANGELOG with no auto-update trigger. `create_pull_request` now reuses an existing open PR for the branch (e.g. a draft opened by `create_issue`), updating it and marking it ready for review instead of erroring ([#49](https://github.com/2b9sa2owa/okffs/issues/49)).
- Docs incorrectly claimed `Closes #N` auto-closes on merge to `main`; it only fires when merging into the repo's default branch. Corrected the docs and added a warning in `create_pull_request` when the PR base isn't the default branch ([#51](https://github.com/2b9sa2owa/okffs/issues/51)).

## [0.1.5] - 2026-06-26
### Added
- New `commit_and_update` tool — stages all changes, builds a commit message from a hint (or the changed file list), commits, pushes to the issue branch, and posts a rich progress comment to the linked issue.
- `prepublishOnly` hook so `dist/` is always freshly built before publishing.
- `.github/instructions/okffs.instructions.md` Copilot instructions file.

### Changed
- Redesigned `OKFFS_AUTO_PR`: a draft PR is now opened at branch-creation time by `create_issue` (instead of on issue close), pushing an empty init commit first so GitHub accepts the draft immediately.
- `close_issue` now returns a `/clear` tip and no longer triggers a PR on close.
- `CHANGELOG.md` is now shipped in the npm package.

### Fixed
- `create_pull_request` commits the updated CHANGELOG onto the branch and pushes the branch before opening the PR, with non-blocking error handling ([#38](https://github.com/2b9sa2owa/okffs/issues/38)).
- All git operations now run via `execFileSync` with argument arrays (no shell), removing command-injection risk from branch names and commit hints; tools also checkout the target branch before committing/pushing and restore the original branch afterward.

[Unreleased]: https://github.com/neturely/okffs/compare/v0.16.0...HEAD
[0.16.0]: https://github.com/neturely/okffs/compare/v0.16.0-rc.0...v0.16.0
[0.15.0]: https://github.com/neturely/okffs/compare/v0.14.0...v0.15.0
[0.14.0]: https://github.com/neturely/okffs/compare/v0.13.2...v0.14.0
[0.13.2]: https://github.com/neturely/okffs/compare/v0.13.1...v0.13.2
[0.13.1]: https://github.com/neturely/okffs/compare/v0.13.0...v0.13.1
[0.13.0]: https://github.com/neturely/okffs/compare/v0.12.0...v0.13.0
[0.12.0]: https://github.com/neturely/okffs/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/neturely/okffs/compare/v0.10.2...v0.11.0
[0.10.2]: https://github.com/neturely/okffs/compare/v0.10.1...v0.10.2
[0.10.1]: https://github.com/neturely/okffs/compare/v0.10.0...v0.10.1
[0.10.0]: https://github.com/neturely/okffs/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/neturely/okffs/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/neturely/okffs/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/neturely/okffs/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/neturely/okffs/compare/v0.5.2...v0.6.0
[0.5.2]: https://github.com/neturely/okffs/compare/v0.5.1...v0.5.2
[0.5.1]: https://github.com/neturely/okffs/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/neturely/okffs/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/neturely/okffs/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/neturely/okffs/compare/v0.2.2...v0.3.0
[0.2.2]: https://github.com/neturely/okffs/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/neturely/okffs/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/neturely/okffs/compare/v0.1.6...v0.2.0
[0.1.6]: https://github.com/neturely/okffs/compare/v0.1.5...v0.1.6
[0.1.5]: https://github.com/neturely/okffs/compare/v0.1.4...v0.1.5
