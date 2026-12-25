// The MCP server. Split out of index.ts so the CLI entrypoint can dispatch
// `okffs setup` WITHOUT importing this file — importing it pulls in the tool
// chain (→ github.ts), which resolves the token/owner/repo at import time and
// throws when unconfigured, which is exactly the state `okffs setup` runs in.
// index.ts only dynamically imports this module for a bare (no-arg) invocation,
// so the MCP server's behaviour is unchanged.
import { config } from "./config.js";
import { collectMultisiteWarnings } from "./multisite.js";
import { findGitRoot } from "./env_load.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ListPromptsRequestSchema,
  GetPromptRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { toolInputJsonSchema } from "./tool_schema.js";
import { isNewer } from "./version.js";

import * as createIssue from "./tools/create_issue.js";
import * as listIssues from "./tools/list_issues.js";
import * as closeIssue from "./tools/close_issue.js";
import * as deleteIssue from "./tools/delete_issue.js";
import * as deleteBranch from "./tools/delete_branch.js";
import * as getIssue from "./tools/get_issue.js";
import * as commentIssue from "./tools/comment_issue.js";
import * as createIssuesFromList from "./tools/create_issues_from_list.js";
import * as plan from "./tools/plan.js";
import * as linkIssues from "./tools/link_issues.js";
import * as createPullRequest from "./tools/create_pull_request.js";
import * as commitAndUpdate from "./tools/commit_and_update.js";
import * as listPrReviewComments from "./tools/list_pr_review_comments.js";
import * as replyToReviewComment from "./tools/reply_to_review_comment.js";
import * as resolveReviewThread from "./tools/resolve_review_thread.js";
import * as prepareRelease from "./tools/prepare_release.js";
import * as updateProjectStatus from "./tools/update_project_status.js";
import * as setIssueFields from "./tools/set_issue_fields.js";
import * as updateIssue from "./tools/update_issue.js";
import * as promoteBranch from "./tools/promote_branch.js";
import * as mergePullRequest from "./tools/merge_pull_request.js";
import * as getPrChecks from "./tools/get_pr_checks.js";
import * as fixIntoBase from "./tools/fix_into_base.js";
import * as configure from "./tools/configure.js";

import * as addressPrReview from "./prompts/address_pr_review.js";
import * as updateGuidance from "./prompts/update_guidance.js";
import * as setupPrompt from "./prompts/setup.js";

import { parseEnv } from "./cli/env.js";
import { allKeys } from "./cli/manifest.js";
import { canonicalizeRepo } from "./github.js";

const tools = [createIssue, listIssues, closeIssue, deleteIssue, deleteBranch, getIssue, commentIssue, createIssuesFromList, plan, linkIssues, createPullRequest, commitAndUpdate, listPrReviewComments, replyToReviewComment, resolveReviewThread, prepareRelease, updateProjectStatus, setIssueFields, updateIssue, promoteBranch, mergePullRequest, fixIntoBase, getPrChecks, configure];

const prompts = [addressPrReview, updateGuidance, setupPrompt];

// Read the package version so the server reports the real version (dist/server.js
// lives one level below package.json in both dev and the published package).
const version = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8")
).version;

// Server-level instructions: the MCP `initialize` result carries this string and
// hosts (Claude Code, etc.) surface it to the agent every session. It ships with
// the package version, so upgrading okffs automatically updates the guidance the
// agent sees — this is how new tools/behaviour get adopted instead of the agent
// defaulting to raw git/gh (#169). Keep it tight: it's always-on context. This is
// the machine-visible counterpart to the human-facing README/CLAUDE.md guidance.
const SERVER_INSTRUCTIONS = `okffs owns the GitHub issue → branch → PR → merge → close workflow (plus, when enabled, a GitHub Projects v2 board and releases).

ALWAYS reach for an okffs tool before raw git/gh/GraphQL when one covers the action — this is a correctness rule, not a style preference:
- Identity/permissions: okffs authenticates with the configured GITHUB_TOKEN (a PAT scoped for this repo, incl. Projects / org Issue Fields when set). Raw gh/git uses whatever ambient CLI token is signed in — often the wrong identity or missing the Projects/org scopes, so it fails or acts as the wrong user.
- Conventions: okffs applies branch naming ({issue}-{slug}), the **Branch:** issue link, Closes #N, board placement, changelog fragments, and the OKFFS_PROTECTED_BRANCH invariant. Hand-rolled gh/git silently skips all of that.
Fall back to raw git/gh ONLY when no okffs tool fits the action.

Common action → tool:
- Start work: create_issue (creates the issue, the linked branch, and the **Branch:** line that create_pull_request/commit_and_update rely on). Many at once: create_issues_from_list or plan.
- Progress: commit_and_update (stage + commit + push + issue comment) — prefer over raw git commit/push.
- Open/finalize an issue's PR (into the base branch): create_pull_request (always adds Closes #N).
- Promotion/release gate — a base→protected PR with no issue, e.g. develop→main: promote_branch (issue-less; adds the PR to the board; NEVER use raw \`gh pr create\` for this). When it auto-requests a review (e.g. Copilot), CHECK BACK for the feedback before handing the merge to the user: re-run promote_branch (a re-run reports the gate PR's unresolved review threads without re-requesting the billable review; list_issues surfaces them too) and address them via the address_pr_review loop — fixes land through fix_into_base, threads resolve only after the fix PR merges. With OKFFS_AUTO_MERGE_PROTECTED=true and OKFFS_TAG_RELEASE=true the same re-run then merges the gate PR (every gate green, review landed and resolved) and tags the release — the fully handled promotion: open → review lands → address → re-run merges + tags. With OKFFS_SYNC_BACK=true it then syncs main back into develop with a true merge commit (never squash) — never hand-roll that with raw gh.
- Edit an existing issue's core fields (title, assignees, labels, milestone, body): update_issue — prefer over raw \`gh issue edit\`. (Board Priority/Effort is set_issue_fields; Status column is update_project_status — those aren't issue fields.)
- Board: create_issue sets an inferred priority/effort at creation; set them on an EXISTING issue with set_issue_fields; move columns with update_project_status (Backlog/Ready/In Progress/Review — Done is GitHub's own automation).
- PR review: list_pr_review_comments → fix → reply_to_review_comment → resolve_review_thread (honours OKFFS_RESOLVE_THREADS); or the /okffs:address_pr_review prompt.
- Release prep: prepare_release (bumps version + rolls the changelog; does NOT tag or publish).
- Land an issue PR into the BASE branch (e.g. develop): merge_pull_request — the one okffs action that merges. Opt-in (OKFFS_AUTO_MERGE_BASE=true) and heavily gated; it verifies checks/threads itself and NEVER touches OKFFS_PROTECTED_BRANCH. Off by default → it just declines. Right after opening a PR, pass wait_for_checks: true so it waits (bounded) for pending checks instead of refusing — never poll raw \`gh pr checks\`. To diagnose a red check (states + failing Actions job log tail): get_pr_checks — never raw \`gh run view --log-failed\`. To watch the deploy run a tag/push triggered: get_pr_checks with ref (tag/branch/sha), wait_for_checks, and log_match (e.g. a migration line) — never raw \`gh run list\` / \`gh run watch\`.
- Land an ISSUE-LESS fix into the BASE branch (no issue, e.g. review-comment cleanups): fix_into_base — the mirror of promote_branch. Opens (always safe) then merges under the same OKFFS_AUTO_MERGE_BASE gating as merge_pull_request. Prefer over raw \`gh pr create\`/\`gh pr merge\`; never targets OKFFS_PROTECTED_BRANCH.

Setup/config: if the user needs to configure okffs — a missing token/repo, or turning on a feature like Projects — offer the /okffs:setup prompt, which configures okffs conversationally right here in Claude Code (it interviews the user and persists via the configure tool, no terminal needed). The equivalent terminal wizard is \`npx @neturely/okffs setup\` — a guided CLI that writes/updates .env preserving the user's own vars and comments, but being interactive it must be run in their own terminal, not via a tool or the \`!\` shell.

Autopilot (minimum-interference mode): a session interaction style — when ACTIVE, stop asking the user to choose between options for REVERSIBLE decisions; take the recommended/logical option at each fork and drive the issue all the way to a PR into the base branch (and a merge into the base branch where OKFFS_AUTO_MERGE_BASE=true), then report the choices. It removes confirmation friction — it does NOT escalate authorization: everything autopilot does, okffs was already permitted to do, and it stays entirely on the recoverable side of OKFFS_PROTECTED_BRANCH (which is why decide-then-report is safe). Activate it per-request when the user says something like "minimum interference", "fully handle this", "handle it end to end", or "autopilot"; it is also on by default when OKFFS_AUTOPILOT=true. When it is NOT active, keep asking as usual. Under autopilot:
- Decide-and-log (judgment calls): merge method, PR structure, whether a review nit is valid, changelog category, inferred priority/effort/type, and similar — pick the sensible default and record it; do not ask.
- Ask-or-flag (missing-information calls): when a wrong guess would waste real work because only the user holds the context (e.g. "which of my repos matter", product intent) — "minimum", not "zero": you may ask ONE quick question, or pick the most reversible option and flag it prominently in the report for a one-message course-correction. Prefer this over a blunt "never ask" that silently takes the wrong branch.
- HARD STOPS — always interrupt, even in autopilot: destructive tools (delete_issue/delete_branch confirmed:true); anything into OKFFS_PROTECTED_BRANCH (merge/tag/publish) that the user has NOT opted into; anything billable or irreversible the user has NOT opted into. An EXPLICIT ENV OPT-IN IS THE CONSENT — never re-ask for it: OKFFS_PROMOTION_AUTO_REVIEW=true means the (billable) review on a new promotion PR is the user's own GitHub billing choice, so request it without asking; OKFFS_AUTO_MERGE_PROTECTED=true means a promote_branch re-run merges the gate PR once every gate passes; OKFFS_TAG_RELEASE=true means the re-run tags the release. Correctness stops are never overridden by any flag — a failing check, a pending requested review, an unresolved thread, a moved branch tip: okffs refuses and reports, you relay and retry later.
- Decisions report (the safety valve that makes decide-then-report acceptable): at the end of a run emit a concise "Autopilot decisions" block — one line per fork, what you chose + a one-line why. Pass it as create_pull_request's \`autopilot_decisions\` (and to commit_and_update along the way) so okffs renders it into the PR body and the issue comment, and echo it in chat.
okffs also OFFERS autopilot when work starts (create_issue's closing prompt), mirroring an auto mode.

Rules: never merge, tag, or publish into OKFFS_PROTECTED_BRANCH autonomously UNLESS the user opted in by env — OKFFS_AUTO_MERGE_PROTECTED=true (promote_branch re-run merges the gate PR under the full merge gates) and/or OKFFS_TAG_RELEASE=true (the re-run tags the merged release). Without those flags, okffs may OPEN a PR into it (promote_branch), but the merge/tag are yours to hand back for. merge_pull_request only ever lands PRs into the base tier, never the protected branch. Destructive tools (delete_issue, delete_branch) require confirmed: true (call once to preview, again to act). These rules hold even under autopilot.`;

// Compare two dotted versions; >0 if a is newer than b. Prerelease suffixes are
// ignored (split on `.`/`-`), which is fine for the coarse "did we upgrade?" check.
// isNewer lives in version.ts (pure, unit-testable — #259).

// Upgrade nudge (#242): if this repo's .env was configured by an older okffs (or
// predates version stamping) AND this okffs version has config options not set
// here, append a one-time-per-session note so the agent can OFFER /okffs:setup.
// Gentle by construction — it lands in the always-on instructions read on connect,
// not a per-turn interruption, and self-resolves once the user runs setup (which
// stamps the current version and marks the new options known/declined).
function upgradeNudge(): string {
  try {
    // Look at the working directory's .env AND the inherited git-root .env
    // (#308), so an app session doesn't miss keys configured at the root.
    const parsed = parseEnv(join(process.cwd(), ".env"));
    const gitRoot = findGitRoot(process.cwd());
    const rootParsed = gitRoot && gitRoot !== process.cwd() ? parseEnv(join(gitRoot, ".env")) : null;
    if (!parsed.exists && !rootParsed?.exists) return "";
    for (const k of rootParsed?.known ?? []) parsed.known.add(k);
    const stamp = parsed.configuredVersion ?? rootParsed?.configuredVersion ?? null;
    const configuredCount = allKeys().filter((k) => parsed.known.has(k)).length;
    // Only for repos that actually use okffs config (a stamp, or some okffs vars);
    // don't pester a .env that just isn't an okffs-configured repo.
    if (!stamp && configuredCount === 0) return "";
    // Only when this okffs is newer than what configured the .env (or the .env
    // predates stamping — stamp === null).
    if (stamp && !isNewer(version, stamp)) return "";
    const newKeys = allKeys().filter((k) => !parsed.known.has(k));
    if (newKeys.length === 0) return "";
    const from = stamp ? `from ${stamp} ` : "";
    // Headline for the 0.13 feature set (#314): surfaced once, alongside the nudge,
    // until setup marks the multisite keys known/declined.
    const headline = newKeys.includes("OKFFS_APPS")
      ? ` New in okffs 0.13 — MULTISITE: several apps in one repo (e.g. finance/ and health/), each with its own version, changelog, tags and .env inheriting the root's; plus the fully handled promotion (OKFFS_AUTO_MERGE_PROTECTED + OKFFS_TAG_RELEASE). Single-site repos are unaffected. See the README's "Multisite" section.`
      : "";
    return `\n\nUPGRADE NUDGE: this repo's .env was configured ${from}with an older okffs; okffs ${version} has ${newKeys.length} config option(s) not set here.${headline} Once, offer to run the /okffs:setup prompt (sync) to review the new options — if the user declines, drop it, don't repeat.`;
  } catch {
    return "";
  }
}

// Autopilot banner (#238): when OKFFS_AUTOPILOT=true, append a one-line note so
// the agent knows minimum-interference mode is the session default and applies
// the autopilot rules above without waiting to be told each turn. Off → nothing
// (per-request activation via a phrase still works, and the guidance above still
// describes the mode). Kept in sync with config.ts via the same env var.
function autopilotBanner(): string {
  return process.env.OKFFS_AUTOPILOT === "true"
    ? `\n\nAUTOPILOT IS ACTIVE (OKFFS_AUTOPILOT=true): apply the minimum-interference rules above by default this session — take the recommended option at each reversible fork, drive to a base-branch PR, honour the hard stops, and end with an "Autopilot decisions" report.`
    : "";
}

// Multisite notes (#309): migration/consistency warnings for OKFFS_APP/OKFFS_APPS
// users — never emitted for single-site. Logged once at startup and appended to
// the instructions so the agent relays them.
function multisiteNote(): string {
  const warnings = collectMultisiteWarnings();
  if (warnings.length === 0) return "";
  for (const w of warnings) console.warn(`[okffs] ${w}`);
  const active = config.app ? `OKFFS_APP=${config.app}` : "no OKFFS_APP";
  return `\n\nMULTISITE (${active}; OKFFS_APPS=${config.apps.join(",") || "unset"}) — tell the user once:\n- ${warnings.join("\n- ")}`;
}

export async function startServer(): Promise<void> {
  // Adopt GitHub's canonical owner/repo before serving any tool call — after a
  // repo transfer the stale owner still works in URL paths (301 followed) but
  // silently breaks query-embedded uses like the head= PR filter (#273).
  await canonicalizeRepo();

  const server = new Server(
    { name: "okffs", version },
    { capabilities: { tools: {}, prompts: {} }, instructions: SERVER_INSTRUCTIONS + upgradeNudge() + autopilotBanner() + multisiteNote() }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    // A tool may export an async getDescription() to compute its description at
    // list time (e.g. create_issue injects the board's real Priority/Effort options
    // — #133). Fall back to the static description on absence or failure.
    tools: await Promise.all(
      tools.map(async (t) => {
        let description = t.description;
        const getDescription = (t as { getDescription?: () => Promise<string> }).getDescription;
        if (getDescription) {
          try {
            description = await getDescription();
          } catch (err) {
            console.warn(`[okffs] getDescription() failed for ${t.name}, using static description:`, err instanceof Error ? err.message : err);
          }
        }
        return {
          name: t.name,
          description,
          inputSchema: toolInputJsonSchema(t.inputSchema),
        };
      })
    ),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const tool = tools.find((t) => t.name === req.params.name);
    if (!tool) {
      throw new Error(`Unknown tool: ${req.params.name}`);
    }
    const input = tool.inputSchema.parse(req.params.arguments);
    return tool.handler(input as never);
  });

  server.setRequestHandler(ListPromptsRequestSchema, async () => ({
    prompts: prompts.map((p) => ({
      name: p.name,
      description: p.description,
      arguments: p.argumentDefs,
    })),
  }));

  server.setRequestHandler(GetPromptRequestSchema, async (req) => {
    const prompt = prompts.find((p) => p.name === req.params.name);
    if (!prompt) {
      throw new Error(`Unknown prompt: ${req.params.name}`);
    }
    return prompt.build(req.params.arguments ?? {});
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
}
