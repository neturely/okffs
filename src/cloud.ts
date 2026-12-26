// Claude cloud session support (beta, #373). No imports from github.ts,
// so everything here is unit-testable without a configured environment.
//
// Cloud sessions reach GitHub through a proxy that refuses GraphQL, org-level
// REST paths, tag pushes and branch deletion:
// https://code.claude.com/docs/en/cloud-environments#github-proxy
//
// Rule: the normal route always goes first. A cloud route runs only when the
// session is a cloud session AND the error is one of the proxy's OWN refusals,
// recognised by its wording below. Nothing here can run on a local machine.

import { packageSpec } from "./package_spec.js";
import type { PullRequestReview, ReviewComment, ReviewThread } from "./github.js";

/** True inside a Claude cloud session. Claude sets this marker there and never locally. */
export function isCloudSession(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.CLAUDE_CODE_REMOTE === "true";
}

/** The token value the cloud proxy swaps for the user's real credentials. */
export const CLOUD_TOKEN_PLACEHOLDER = "proxy-injected";

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** The proxy's refusal of api.github.com/graphql. */
export function isCloudGraphqlRefusal(err: unknown): boolean {
  return isCloudSession() && /^GitHub GraphQL error 403:.*GitHub GraphQL is not available from Claude Code sessions/s.test(errorText(err));
}

/** The proxy's refusal of a REST path (org-level paths, git refs/tags writes, releases, …). */
export function isCloudPathRefusal(err: unknown): boolean {
  return isCloudSession() && /^GitHub API error 403:.*(not permitted through this proxy|not permitted for this session type|sessions are bound to their configured repositories)/s.test(errorText(err));
}

/** Thrown when an action has no cloud route at all. */
export class CloudUnavailableError extends Error {}

export const BOARD_UNAVAILABLE =
  "The Projects board can't be reached from Claude cloud sessions. Move the card on GitHub, rely on the board's own automation, or run okffs on your computer.";

/** Turn the proxy's GraphQL refusal into CloudUnavailableError; anything else passes through. */
export function asBoardError(err: unknown): unknown {
  return isCloudGraphqlRefusal(err) ? new CloudUnavailableError(`[okffs] ${BOARD_UNAVAILABLE}`) : err;
}

// ── Re-launch with proxy support ────────────────────────────────────────────

/**
 * Node's fetch ignores HTTPS_PROXY unless NODE_USE_ENV_PROXY=1 is present when
 * the process starts, so in a cloud session requests would bypass the proxy and
 * GitHub would answer a misleading 401. True when okffs must re-launch itself
 * with that variable. Always false outside a cloud session.
 */
export function needsProxyRelaunch(env: NodeJS.ProcessEnv = process.env): boolean {
  return isCloudSession(env) && Boolean(env.HTTPS_PROXY || env.https_proxy) && env.NODE_USE_ENV_PROXY === undefined;
}

// ── Review threads ──────────────────────────────────────────────────────────

/** GET /repos/{o}/{r}/pulls/{n}/ccr/review_threads */
export interface CloudReviewThread {
  resolved: boolean;
  outdated?: boolean;
  path: string | null;
  line: number | null;
  comment_ids: number[];
}

/** GET /repos/{o}/{r}/pulls/{n}/comments (the fields used here) */
export interface RestReviewComment {
  id: number;
  in_reply_to_id?: number;
  path: string | null;
  line?: number | null;
  original_line?: number | null;
  body: string;
  user: { login: string } | null;
}

/** GET /repos/{o}/{r}/pulls/{n}/reviews (the fields used here) */
export interface RestReview {
  state: string;
  body: string | null;
  user: { login: string } | null;
}

// The cloud route has no thread node id; it resolves by PR + comment id. Both
// are packed into the thread_id callers already pass around.
export function cloudThreadId(prNumber: number, commentId: number): string {
  return `cloud:${prNumber}:${commentId}`;
}

export function parseCloudThreadId(id: string): { prNumber: number; commentId: number } | null {
  const m = id.match(/^cloud:(\d+):(\d+)$/);
  return m ? { prNumber: Number(m[1]), commentId: Number(m[2]) } : null;
}

/**
 * Rebuild the GraphQL-shaped review from the cloud route + REST. Errs on the
 * strict side, because merge gates count unresolved threads from this: a thread
 * whose comments can't be found keeps placeholder comments, and a comment no
 * thread claims becomes an unresolved thread. Neither can silently pass a gate.
 */
export function buildCloudReview(
  prNumber: number,
  threads: CloudReviewThread[],
  comments: RestReviewComment[],
  reviews: RestReview[]
): PullRequestReview {
  const byId = new Map(comments.map((c) => [c.id, c]));
  const render = (c: RestReviewComment): ReviewComment => ({
    id: c.id,
    path: c.path,
    line: c.line ?? c.original_line ?? null,
    author: c.user?.login ?? "unknown",
    body: c.body,
  });

  const claimed = new Set<number>();
  const built: ReviewThread[] = threads
    .filter((t) => t.comment_ids.length > 0)
    .map((t) => ({
      id: cloudThreadId(prNumber, t.comment_ids[0]),
      isResolved: t.resolved === true,
      comments: t.comment_ids.map((id) => {
        claimed.add(id);
        const c = byId.get(id);
        return c ? render(c) : { id, path: t.path, line: t.line, author: "unknown", body: "(comment text unavailable)" };
      }),
    }));

  // Group unclaimed comments under their thread's first comment.
  const orphans = new Map<number, RestReviewComment[]>();
  for (const c of comments) {
    if (claimed.has(c.id)) continue;
    const root = c.in_reply_to_id ?? c.id;
    if (claimed.has(root)) {
      // A reply newer than the thread listing: attach it to its thread.
      built.find((t) => t.comments.some((x) => x.id === root))?.comments.push(render(c));
      continue;
    }
    orphans.set(root, [...(orphans.get(root) ?? []), c]);
  }
  for (const [root, cs] of orphans) {
    built.push({ id: cloudThreadId(prNumber, root), isResolved: false, comments: cs.map(render) });
  }

  return {
    threads: built,
    reviews: reviews
      .filter((r) => r.body && r.body.trim())
      .map((r) => ({ author: r.user?.login ?? "unknown", state: r.state, body: r.body! })),
  };
}

// ── Issue Fields (Priority / Effort) ────────────────────────────────────────

/** One entry of an issue's `issue_field_values` in the REST API. */
export interface RestIssueFieldValue {
  issue_field_id: number;
  issue_field_name?: string;
  single_select_option?: { name: string } | null;
}

/** Field id by lowercased name, learned from values already set on issues. */
export function fieldIdsFromIssues(issues: Array<{ issue_field_values?: RestIssueFieldValue[] | null }>): Map<string, number> {
  const ids = new Map<string, number>();
  for (const v of issues.flatMap((i) => i.issue_field_values ?? [])) {
    if (v.issue_field_name) ids.set(v.issue_field_name.toLowerCase(), v.issue_field_id);
  }
  return ids;
}

/** An issue's single-select field values keyed by lowercased field name. */
export function singleSelectValues(values: RestIssueFieldValue[] | null | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const v of values ?? []) {
    if (v.issue_field_name && v.single_select_option?.name) out.set(v.issue_field_name.toLowerCase(), v.single_select_option.name);
  }
  return out;
}

// ── Links for the steps the cloud can't do ──────────────────────────────────

export function branchesUrl(owner: string, repo: string, branch: string): string {
  return `https://github.com/${owner}/${repo}/branches/all?query=${encodeURIComponent(branch)}`;
}

export function branchNotDeletedNote(owner: string, repo: string, branch: string, why: string, closedPrs: number[] = []): string {
  const closed = closedPrs.length ? `Closed its open PR${closedPrs.length > 1 ? "s" : ""} ${closedPrs.map((n) => `#${n}`).join(", ")}. ` : "";
  return `${closed}Branch \`${branch}\` was not deleted. ${why} To delete it by hand: ${branchesUrl(owner, repo, branch)}`;
}

/** delete_branch's answer for a branch that belongs to no issue: refuse, and say how to delete it. */
export function notAnIssueBranchNote(owner: string, repo: string, branch: string, keep: string[], cloud = isCloudSession()): string {
  const refused = `[okffs] \`${branch}\` doesn't start with an issue number, so it isn't an okffs issue branch. Nothing was deleted.`;
  if (keep.includes(branch)) return `${refused} It is one of the repo's main branches, so leave it in place.`;
  const how = cloud
    ? `delete it on GitHub: ${branchesUrl(owner, repo, branch)} (a Claude cloud session can't push a branch deletion)`
    : `run: git push origin --delete '${branch.replace(/'/g, "'\\''")}'`;
  return `${refused}\nIf the user does want this branch gone, ${how}`;
}

/**
 * What to do when a step can't be done from the cloud (#402): okffs on the
 * user's own computer has none of the cloud's limits. For the agent, so it
 * belongs in tool results, not in GitHub comments.
 */
export function localFallback(tool: string, args: Record<string, unknown>, needs = ""): string {
  const json = JSON.stringify(args).replace(/'/g, "'\\''");
  return (
    `okffs on the user's own computer can do this${needs ? ` (${needs})` : ""}. If you can run commands there, for example with Remote Control, run this in the same folder of their copy of the repo; otherwise give it to them to run:\n` +
    `npx -y ${packageSpec()} call ${tool} '${json}'`
  );
}

export function newReleaseUrl(owner: string, repo: string, tag: string, target?: string): string {
  const q = new URLSearchParams({ tag, title: tag, ...(target ? { target } : {}) });
  return `https://github.com/${owner}/${repo}/releases/new?${q}`;
}

/** Added to the MCP instructions in cloud sessions only. */
export function cloudNote(env: NodeJS.ProcessEnv = process.env): string {
  if (!isCloudSession(env)) return "";
  return (
    "\n\nCLAUDE CLOUD SESSION (beta support): okffs switches to cloud-friendly GitHub routes by itself. " +
    "Creating tags and releases and deleting branches go through okffs's workflow in the repo, which takes up to a minute and works only once the user has merged the file from `okffs setup --cloud`. " +
    "The Projects board goes the same way, and also needs a token the user saves on GitHub; never ask them to paste it to you. " +
    "When okffs says a step wasn't done, don't retry it or work around it: follow the message, which gives the command to run with okffs on the user's computer. " +
    "Settings come from the committed .okffs-cloud file (written by `okffs setup --cloud` or the configure tool), not a .env file."
  );
}
