import { execFileSync } from "node:child_process";
import { config } from "./config.js";
import { isPrCreateRaceError, describeFetchError, isNetworkRequestError } from "./github_errors.js";
import { parseOwnerRepo } from "./remote.js";
import { pushNewBranch } from "./git.js";
import {
  CLOUD_TOKEN_PLACEHOLDER,
  CloudUnavailableError,
  branchNotDeletedNote,
  buildCloudReview,
  fieldIdsFromIssues,
  isCloudGraphqlRefusal,
  isCloudPathRefusal,
  isCloudSession,
  newReleaseUrl,
  parseCloudThreadId,
  singleSelectValues,
  type CloudReviewThread,
  type RestIssueFieldValue,
  type RestReview,
  type RestReviewComment,
} from "./cloud.js";
import { explainBoardRefusal, newAnswerKey, readAnswer, type BoardRequest } from "./cloud_board.js";
import { CLOUD_WORKFLOW_FILE, keptBranches, runStep, withoutCloudSteps, type CloudStep, type CloudStepResult } from "./cloud_workflow.js";

const BASE = "https://api.github.com";

const PAT_LINK =
  "https://github.com/settings/tokens/new?scopes=repo&description=okffs";

/** Run a command and return trimmed stdout, or null on any failure. */
function tryExec(cmd: string, args: string[]): string | null {
  try {
    const out = execFileSync(cmd, args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return out || null;
  } catch {
    return null;
  }
}

/**
 * Resolve a GitHub token. Prefers GITHUB_TOKEN, then falls back to the GitHub
 * CLI (`gh auth token`) so users already signed in with `gh` need no setup.
 */
function resolveToken(): string | null {
  return (
    process.env.GITHUB_TOKEN ||
    tryExec("gh", ["auth", "token"]) ||
    (isCloudSession() ? CLOUD_TOKEN_PLACEHOLDER : null)
  );
}

// parseOwnerRepo lives in remote.ts (pure, shared with cli/probe.ts — #259).

/**
 * Resolve owner/repo. Prefers explicit env vars, then auto-detects from the
 * `origin` git remote of the current working directory.
 */
function resolveOwnerRepo(): { owner?: string; repo?: string } {
  let owner = process.env.GITHUB_OWNER;
  let repo = process.env.GITHUB_REPO;
  if (!owner || !repo) {
    const remote = tryExec("git", ["remote", "get-url", "origin"]);
    const parsed = remote ? parseOwnerRepo(remote) : null;
    if (parsed) {
      owner = owner || parsed.owner;
      repo = repo || parsed.repo;
    }
  }
  return { owner, repo };
}

const token = resolveToken();
const resolved = resolveOwnerRepo();
// `let`, not `const`: ES-module live bindings mean every importer of
// owner/repo observes the values canonicalizeRepo() adopts at startup (#273).
export let owner = resolved.owner;
export let repo = resolved.repo;

if (!token) {
  throw new Error(
    `No GitHub token found. Quickest fix: run \`npx @neturely/okffs setup\` in your repo for a guided setup. ` +
      `Or set GITHUB_TOKEN in .env yourself — a fine-grained PAT (least privilege; ` +
      `Issues/Contents/Pull requests read-write, Metadata read, Administration read-write) or, for a quick start, ` +
      `a classic broad repo-scope token: ${PAT_LINK} — or sign in with the GitHub CLI (\`gh auth login\`).`
  );
}

if (!owner || !repo) {
  throw new Error(
    "Could not determine the GitHub repository. Quickest fix: run `npx @neturely/okffs setup` in your repo for a guided setup. " +
      "Or run okffs from inside a git repo with a GitHub `origin` remote, or set GITHUB_OWNER and GITHUB_REPO in .env."
  );
}

/**
 * Canonicalize owner/repo against the GitHub API (#273). After a repository
 * transfer (or rename), path-based REST calls keep working — fetch follows the
 * 301 — which masks the stale name; but anything embedding the owner OUTSIDE
 * the URL path, like the `head=owner:branch` PR filter, silently matches
 * nothing. One GET /repos/{owner}/{repo} at startup adopts GitHub's
 * `full_name`, so every subsequent call uses the canonical owner/repo.
 * Best-effort: on any failure the resolved values stay and startup proceeds
 * (a genuinely wrong repo surfaces on first use anyway).
 */
export async function canonicalizeRepo(): Promise<void> {
  try {
    const data = await request<{ full_name?: string }>(`/repos/${owner}/${repo}`);
    const [canonOwner, canonRepo] = (data.full_name ?? "").split("/");
    if (canonOwner && canonRepo && (canonOwner !== owner || canonRepo !== repo)) {
      console.warn(
        `[okffs] Repository resolved as ${owner}/${repo} but GitHub reports ${canonOwner}/${canonRepo} (transferred or renamed) — using the canonical name for this session. Update GITHUB_OWNER/GITHUB_REPO (or the origin remote) to silence this.`
      );
      owner = canonOwner;
      repo = canonRepo;
    }
  } catch (err) {
    console.warn(
      "[okffs] Could not canonicalize owner/repo at startup:",
      err instanceof Error ? err.message : err
    );
  }
}

// A hung GitHub fetch otherwise blocks a tool call for minutes before dying as
// an opaque "fetch failed" (#284). Every request gets a timeout; only reads
// (GET) are retried once — retrying a failed write could double-apply it
// (e.g. a duplicate issue comment) when the first attempt actually reached
// GitHub.
const FETCH_TIMEOUT_MS = 30_000;

async function timedFetch(url: string, options: RequestInit, retryable: boolean): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fetch(url, { ...options, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    } catch (err) {
      if (retryable && attempt === 0) continue;
      throw new Error(`GitHub request to ${url} failed: ${describeFetchError(err)}`);
    }
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const method = (options.method ?? "GET").toUpperCase();
  const res = await timedFetch(`${BASE}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json",
      ...options.headers,
    },
  }, method === "GET");

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`GitHub API error ${res.status}: ${body}`);
  }

  if (res.status === 204) {
    return undefined as unknown as T;
  }

  return res.json() as Promise<T>;
}

/** POST to a cloud-only pull-request route (#373). Only success matters; the body may be empty. */
async function cloudPullRequestAction(prNumber: number, action: string): Promise<void> {
  const res = await timedFetch(`${BASE}/repos/${owner}/${repo}/pulls/${prNumber}/ccr/${action}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" },
  }, false);
  if (!res.ok) throw new Error(`GitHub API error ${res.status}: ${await res.text()}`);
}

/** Every page of a REST list. */
async function requestAll<T>(path: string): Promise<T[]> {
  const all: T[] = [];
  for (let page = 1; ; page++) {
    const batch = await request<T[]>(`${path}?per_page=100&page=${page}`);
    all.push(...batch);
    if (batch.length < 100) return all;
  }
}

export async function graphqlRequest<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  // GraphQL is always POST, and mutations can't safely be retried — timeout only.
  const res = await timedFetch(`${BASE}/graphql`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ query, variables }),
  }, false);

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`GitHub GraphQL error ${res.status}: ${body}`);
  }

  const json = (await res.json()) as { data?: T; errors?: unknown };
  if (json.errors) {
    throw new Error(`GitHub GraphQL error: ${JSON.stringify(json.errors)}`);
  }
  return json.data as T;
}

// Moved to branch.ts (pure, unit-testable — #259); re-exported so existing
// importers keep working.
export { slugify, buildBranchName } from "./branch.js";

export async function createIssue(
  title: string,
  body: string,
  assignees?: string[],
  labels?: string[],
  milestone?: number
): Promise<{ number: number; html_url: string; node_id: string }> {
  return request(`/repos/${owner}/${repo}/issues`, {
    method: "POST",
    body: JSON.stringify({ title, body, assignees, labels, ...(milestone !== undefined && { milestone }) }),
  });
}

export async function updateIssueBody(issueNumber: number, body: string): Promise<void> {
  await request(`/repos/${owner}/${repo}/issues/${issueNumber}`, {
    method: "PATCH",
    body: JSON.stringify({ body }),
  });
}

// Mutate core issue fields on an existing issue (title/body/assignees/labels/
// milestone) via a single REST PATCH. Only the keys present in `fields` are sent
// — undefined keys are dropped by JSON.stringify, so omitted fields are left
// unchanged. Note GitHub's PATCH REPLACES the whole labels/assignees set (it does
// not merge), and milestone: null clears it. Returns the updated issue.
export async function updateIssue(
  issueNumber: number,
  fields: { title?: string; body?: string; assignees?: string[]; labels?: string[]; milestone?: number | null }
): Promise<{ number: number; html_url: string; title: string }> {
  return request(`/repos/${owner}/${repo}/issues/${issueNumber}`, {
    method: "PATCH",
    body: JSON.stringify(fields),
  });
}

export async function getDefaultBranch(): Promise<string> {
  if (config.baseBranch) return config.baseBranch;
  const data = await request<{ default_branch: string }>(`/repos/${owner}/${repo}`);
  return data.default_branch;
}

// The repository's actual default branch, ignoring OKFFS_BASE_BRANCH. GitHub's
// `Closes #N` only auto-closes the issue when a PR merges into this branch.
export async function getRepoDefaultBranch(): Promise<string> {
  const data = await request<{ default_branch: string }>(`/repos/${owner}/${repo}`);
  return data.default_branch;
}

export async function getRef(ref: string): Promise<{ object: { sha: string } }> {
  return request(`/repos/${owner}/${repo}/git/ref/heads/${ref}`);
}

export async function createBranch(branchName: string, sha: string): Promise<void> {
  try {
    await request(`/repos/${owner}/${repo}/git/refs`, {
      method: "POST",
      body: JSON.stringify({ ref: `refs/heads/${branchName}`, sha }),
    });
  } catch (err) {
    if (!isCloudPathRefusal(err)) throw err;
    pushNewBranch(branchName, sha); // cloud sessions allow branch pushes (#373)
  }
}

export interface IssueSummary {
  number: number;
  title: string;
  html_url: string;
  body: string | null;
  type: string | null; // native GitHub Issue Type name (e.g. Task/Bug/Feature), if set
  fieldValues: Map<string, string>; // org Issue Field values by lowercased name, when GitHub returns them
}

export async function listIssues(): Promise<IssueSummary[]> {
  // The issues endpoint also returns pull requests; filter them out via the
  // pull_request field that only PRs carry. Issue objects carry `type: {name}`
  // (org-level native Issue Type) when the org defines types and one is set.
  const raw = await request<Array<Omit<IssueSummary, "type" | "fieldValues"> & { pull_request?: unknown; type?: { name: string } | null; issue_field_values?: RestIssueFieldValue[] | null }>>(
    `/repos/${owner}/${repo}/issues?state=open&per_page=100`
  );
  return raw
    .filter((i) => !i.pull_request)
    .map(({ number, title, html_url, body, type, issue_field_values }) => ({
      number,
      title,
      html_url,
      body,
      type: type?.name ?? null,
      fieldValues: singleSelectValues(issue_field_values),
    }));
}

// Read the org's native Issue Types (Task/Bug/Feature/…). Org-level: 404s on a
// user-owned repo and needs an org-capable token. Callers treat any failure as
// "types unavailable" and skip cleanly (mirrors the Projects / org Issue Field
// gating). Returns the raw list; issue_types.ts memoizes + filters to enabled.
export async function getOrgIssueTypes(): Promise<Array<{ name: string; is_enabled: boolean }>> {
  try {
    return await request(`/orgs/${owner}/issue-types`);
  } catch (err) {
    if (!isCloudPathRefusal(err)) throw err;
    return request(`/repos/${owner}/${repo}/issue-types`); // same list, repo-scoped (#373)
  }
}

/**
 * Set an org-level Issue Field (Priority, Effort, …) through REST, for cloud
 * sessions where the GraphQL route is refused (#373). The field's id is learned
 * from values already set on this repo's issues. Returns false when no issue
 * carries the field yet, so its id can't be known.
 */
export async function setIssueFieldByName(issueNumber: number, fieldName: string, option: string): Promise<boolean> {
  const recent = await request<Array<{ issue_field_values?: RestIssueFieldValue[] | null }>>(
    `/repos/${owner}/${repo}/issues?state=all&per_page=100`
  );
  const fieldId = fieldIdsFromIssues(recent).get(fieldName.toLowerCase());
  if (fieldId === undefined) return false;
  await request(`/repos/${owner}/${repo}/issues/${issueNumber}/issue-field-values`, {
    method: "POST",
    body: JSON.stringify({ issue_field_values: [{ field_id: fieldId, value: option }] }),
  });
  return true;
}

// Set a native Issue Type on an issue by name (REST PATCH `type`). Passing null
// clears it. Verified against the org's enabled types before calling.
export async function setIssueType(issueNumber: number, type: string | null): Promise<void> {
  await request(`/repos/${owner}/${repo}/issues/${issueNumber}`, {
    method: "PATCH",
    body: JSON.stringify({ type }),
  });
}

export interface PullRequestSummary {
  number: number;
  html_url: string;
  draft: boolean;
  head: { ref: string };
  base: { ref: string };
}

export async function listOpenPullRequests(): Promise<PullRequestSummary[]> {
  return request(`/repos/${owner}/${repo}/pulls?state=open&per_page=100`);
}

// Moved to issue_body.ts (pure, unit-testable — #259); re-exported so existing
// importers keep working.
export { parseRelationships, type IssueRelationships } from "./issue_body.js";

export async function closeIssue(issueNumber: number): Promise<void> {
  await request(`/repos/${owner}/${repo}/issues/${issueNumber}`, {
    method: "PATCH",
    body: JSON.stringify({ state: "closed" }),
  });
}

export async function getIssue(issueNumber: number): Promise<{ number: number; title: string; html_url: string; body: string | null; node_id: string; type?: { name: string } | null; labels?: Array<{ name: string } | string> }> {
  return request(`/repos/${owner}/${repo}/issues/${issueNumber}`);
}

export async function addIssueComment(issueNumber: number, body: string): Promise<void> {
  await request(`/repos/${owner}/${repo}/issues/${issueNumber}/comments`, {
    method: "POST",
    body: JSON.stringify({ body }),
  });
}

// Marker-based comment upsert (#267): edit the existing comment carrying the
// hidden HTML-comment marker, or create it if absent — giving callers a single
// running status comment per issue instead of an append-only thread.
export async function upsertIssueCommentByMarker(
  issueNumber: number,
  marker: string,
  body: string
): Promise<{ action: "created" | "updated"; url: string }> {
  const tag = `<!-- okffs:comment:${marker} -->`;
  // Page newest-first until the marker is found or comments run out (bounded at
  // 10 pages / 1000 comments) — scanning only the newest 100 would duplicate the
  // marker comment on a busy issue once it aged past page 1 (PR #289 review).
  let existing: { id: number; body: string | null; html_url: string } | undefined;
  for (let page = 1; page <= 10; page++) {
    const comments = await request<Array<{ id: number; body: string | null; html_url: string }>>(
      `/repos/${owner}/${repo}/issues/${issueNumber}/comments?per_page=100&page=${page}&sort=created&direction=desc`
    );
    existing = comments.find((c) => c.body?.includes(tag));
    if (existing || comments.length < 100) break;
  }
  const fullBody = `${tag}\n${body}`;
  if (existing) {
    const updated = await request<{ html_url: string }>(
      `/repos/${owner}/${repo}/issues/comments/${existing.id}`,
      { method: "PATCH", body: JSON.stringify({ body: fullBody }) }
    );
    return { action: "updated", url: updated.html_url };
  }
  const created = await request<{ html_url: string }>(
    `/repos/${owner}/${repo}/issues/${issueNumber}/comments`,
    { method: "POST", body: JSON.stringify({ body: fullBody }) }
  );
  return { action: "created", url: created.html_url };
}

/**
 * Do one step through okffs's workflow in the user's repo (#402). Used only
 * after a cloud session's proxy has refused the normal route.
 */
async function runCloudStep(step: CloudStep): Promise<CloudStepResult> {
  const actions = `/repos/${owner}/${repo}/actions`;
  return runStep(step, {
    start: async (inputs) => {
      const run = await request<{ workflow_run_id?: number; html_url?: string } | undefined>(
        `${actions}/workflows/${CLOUD_WORKFLOW_FILE}/dispatches`,
        { method: "POST", body: JSON.stringify({ ref: await getRepoDefaultBranch(), inputs, return_run_details: true }) }
      );
      return run?.workflow_run_id ? { id: run.workflow_run_id, url: run.html_url ?? `https://github.com/${owner}/${repo}/actions/runs/${run.workflow_run_id}` } : null;
    },
    conclusion: async (id) => {
      const run = await request<{ status: string; conclusion: string | null }>(`${actions}/runs/${id}`);
      return run.status === "completed" ? run.conclusion ?? "unknown" : null;
    },
    stopReason: async (id) => {
      const job = await cloudJobId(id);
      return job === null ? null : cloudJobNote(job);
    },
  });
}

/** The reason okffs's workflow gave for not doing its step, when it gave one. */
async function cloudJobNote(jobId: number): Promise<string | null> {
  const notes = await request<Array<{ title: string | null; message: string }>>(`/repos/${owner}/${repo}/check-runs/${jobId}/annotations`);
  return notes.find((n) => n.title === "okffs")?.message ?? null;
}

/** The job that ran in one of okffs's workflow runs (the other one is skipped). */
async function cloudJobId(runId: number): Promise<number | null> {
  const { jobs } = await request<{ jobs: Array<{ id: number; conclusion: string | null }> }>(`/repos/${owner}/${repo}/actions/runs/${runId}/jobs`);
  return jobs.find((j) => j.conclusion !== "skipped")?.id ?? null;
}

/** Read or change the Projects board through okffs's workflow, from a cloud session only. Throws CloudUnavailableError with the reason. */
export async function runBoardRequest<T>(board: BoardRequest): Promise<T> {
  const { publicKey, privateKey } = newAnswerKey();
  const name = board.op === "set" ? `#${board.number}` : "open issues";
  const result = await runCloudStep({ step: "board", name, request: board, key: publicKey });
  if (!result.ok) throw new CloudUnavailableError(explainBoardRefusal(result.why));
  const job = await cloudJobId(result.runId);
  const answer = job === null ? null : readAnswer<T>(await getActionsJobLog(job), privateKey);
  const note = answer === null && job !== null ? await cloudJobNote(job).catch(() => null) : null;
  if (answer === null) throw new CloudUnavailableError(note ?? "The board step ran, but its answer couldn't be read. Check the board before trying again.");
  return answer;
}

/**
 * Delete a branch. Returns null once it is gone, or the reason when a cloud
 * session refused it and the workflow route didn't do it either (#373, #402).
 * Any other failure throws.
 */
export async function deleteBranch(branchName: string): Promise<string | null> {
  try {
    await request(`/repos/${owner}/${repo}/git/refs/heads/${branchName}`, {
      method: "DELETE",
    });
    return null;
  } catch (err) {
    if (!isCloudPathRefusal(err)) throw err;
    if (isKeptBranch(branchName)) return `${branchName} is a long-lived branch, so okffs doesn't delete it from a cloud session.`;
    const result = await runCloudStep({ step: "delete-branch", name: branchName });
    return result.ok ? null : result.why;
  }
}

const isKeptBranch = (branch: string): boolean => keptBranches(config.baseBranch, config.protectedBranch).includes(branch);

/**
 * deleteBranch for cloud sessions, which also closes the branch's open PRs.
 * GitHub does that itself for a normal deletion, but not when the branch stays,
 * nor when okffs's workflow deletes it. Returns null once the branch is gone,
 * else a note for the user.
 */
export async function deleteBranchInCloud(branchName: string): Promise<string | null> {
  const why = await deleteBranch(branchName);
  // A long-lived branch's PRs (a promotion, say) are not this issue's to close.
  const closed = isKeptBranch(branchName) ? [] : await closeOpenPullRequestsForBranch(branchName);
  if (why === null) return null;
  return branchNotDeletedNote(owner!, repo!, branchName, why, closed);
}

export async function getBranchCommits(branchName: string, baseBranch: string): Promise<Array<{ sha: string; commit: { message: string } }>> {
  return request(`/repos/${owner}/${repo}/compare/${baseBranch}...${branchName}`).then(
    (data: any) => data.commits ?? []
  );
}

/** Commits on `branchName` not on `baseBranch`, plus how many files differ (compare API; files cap at 300). */
export async function compareBranches(
  branchName: string,
  baseBranch: string
): Promise<{ commits: Array<{ sha: string; commit: { message: string } }>; filesChanged: number }> {
  const data = await request<{ commits?: Array<{ sha: string; commit: { message: string } }>; files?: unknown[] }>(
    `/repos/${owner}/${repo}/compare/${baseBranch}...${branchName}`
  );
  return { commits: data.commits ?? [], filesChanged: data.files?.length ?? 0 };
}

export async function getIssueComments(issueNumber: number): Promise<Array<{ body: string }>> {
  // Fetch newest-first so callers can reliably take the most recent N comments.
  return request(`/repos/${owner}/${repo}/issues/${issueNumber}/comments?per_page=100&sort=created&direction=desc`);
}

// GitHub can reject a PR POST with 422 "No commits between <base> and <head>"
// when the POST outruns GitHub's own indexing of a commit that was pushed moments
// earlier — the push→open-PR eventual-consistency race behind #247. It resolves
// within seconds, so retry PR creation a few times with a short backoff. Any other
// error (real "no commits", bad base, permissions, …) is rethrown immediately.
// Centralised here so every PR-open path benefits: create_issue's auto-PR, the
// allow_empty backfill (create_pull_request / commit_and_update), promote_branch,
// and fix_into_base — all go through createPullRequest / createDraftPullRequest.
// The error-summarising and race-detection helpers live in github_errors.ts
// (pure, import-safe without a configured env, unit-tested — #271); re-exported
// here so existing importers keep working.
export { summarizeGitHubError } from "./github_errors.js";

// A network-level failure (no HTTP response, e.g. a dropped keep-alive socket)
// gets one retry too (#345). The POST may still have landed, so first look for
// an open PR on head→base and return it if found; only otherwise re-POST.
async function withPrCreateRetry<T>(
  fn: () => Promise<T>,
  head: string,
  base: string,
  attempts = 4,
  delayMs = 1500
): Promise<T> {
  let networkRetried = false;
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (isNetworkRequestError(msg) && !networkRetried) {
        networkRetried = true;
        console.warn(`[okffs] PR creation failed at the network level (${msg}) — checking for the PR, then retrying once.`);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        let existing: Awaited<ReturnType<typeof getOpenPullRequestForBranch>>;
        try {
          existing = await getOpenPullRequestForBranch(head, base);
        } catch {
          throw err; // can't tell whether the POST landed — don't risk a duplicate attempt
        }
        if (existing) return existing as unknown as T;
        attempt--; // the network retry doesn't consume a race-retry attempt
        continue;
      }
      if (!isPrCreateRaceError(msg) || attempt >= attempts) throw err;
      console.warn(
        `[okffs] PR creation hit the push→POST indexing race (422) — retry ${attempt}/${attempts - 1} in ${delayMs}ms.`
      );
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

export async function createPullRequest(
  title: string,
  body: string,
  head: string,
  base: string
): Promise<{ number: number; html_url: string; node_id: string }> {
  return withPrCreateRetry(() =>
    request(`/repos/${owner}/${repo}/pulls`, {
      method: "POST",
      body: JSON.stringify({ title, head, base, body }),
    }),
    head,
    base
  );
}

// Request reviewers on a PR (REST). Used by promote_branch to put the configured
// reviewers (e.g. Copilot's `copilot-pull-request-reviewer[bot]`) on the
// develop→main gate PR. Bot/app reviewers go in `reviewers` alongside users.
export async function requestReviewers(prNumber: number, reviewers: string[]): Promise<void> {
  await request(`/repos/${owner}/${repo}/pulls/${prNumber}/requested_reviewers`, {
    method: "POST",
    body: JSON.stringify({ reviewers }),
  });
}

// Find the open PR (if any) whose head is the given branch. Used to reuse a
// draft PR created up front by create_issue under OKFFS_AUTO_PR=true. Pass
// `base` to also filter by target branch — required for long-lived heads like
// `develop`, which can have open PRs into several bases (promote_branch), so
// matching on head alone could return the wrong PR.
export async function getOpenPullRequestForBranch(
  branch: string,
  base?: string
): Promise<{ number: number; html_url: string; node_id: string; draft: boolean } | null> {
  const baseParam = base ? `&base=${base}` : "";
  const prs = await request<Array<{ number: number; html_url: string; node_id: string; draft: boolean }>>(
    `/repos/${owner}/${repo}/pulls?head=${owner}:${branch}${baseParam}&state=open&per_page=1`
  );
  return prs.length > 0 ? prs[0] : null;
}

// Full PR detail — includes the mergeability signals the autonomous-merge gate
// needs (`mergeable`, `mergeable_state`) that the list endpoint omits.
export interface PullRequestDetail {
  number: number;
  state: string; // "open" | "closed"
  draft: boolean;
  merged: boolean;
  merge_commit_sha: string | null;
  mergeable: boolean | null; // null while GitHub is still computing it
  mergeable_state: string; // clean | unstable | dirty | blocked | behind | draft | has_hooks | unknown
  html_url: string;
  head: { sha: string; ref: string };
  base: { ref: string };
  /** Reviewers whose requested review has not been submitted yet. */
  requested_reviewers?: Array<{ login: string }>;
  /** Teams whose requested review has not been submitted yet. */
  requested_teams?: Array<{ slug: string }>;
}

export async function getPullRequest(prNumber: number): Promise<PullRequestDetail> {
  return request(`/repos/${owner}/${repo}/pulls/${prNumber}`);
}

// Legacy combined commit status (the older Statuses API — e.g. many CI providers).
export interface CombinedStatus {
  state: "success" | "failure" | "pending" | "error";
  statuses: Array<{ state: string; context: string; target_url?: string | null; description?: string | null }>;
}
export async function getCombinedStatus(sha: string): Promise<CombinedStatus> {
  return request(`/repos/${owner}/${repo}/commits/${sha}/status?per_page=100`);
}

// Check runs (the newer Checks API — e.g. GitHub Actions). Independent of the
// Statuses API above; a commit can have either or both, so the merge gate checks
// both to decide "are the checks green".
export interface CheckRunsResult {
  total_count: number;
  check_runs: Array<{
    name: string;
    status: string;
    conclusion: string | null;
    id?: number;
    html_url?: string | null;
    app?: { slug: string } | null;
  }>;
}
export async function getCheckRuns(sha: string): Promise<CheckRunsResult> {
  const path = `/repos/${owner}/${repo}/commits/${sha}/check-runs?per_page=100`;
  const result = await request<CheckRunsResult>(path);
  // okffs's cloud steps can fill a page by themselves, so never judge by the first one alone.
  for (let page = 2, last = result; result.check_runs.length < result.total_count && last.check_runs.length > 0; page++) {
    last = await request<CheckRunsResult>(`${path}&page=${page}`);
    result.check_runs.push(...last.check_runs);
  }
  return { ...result, check_runs: withoutCloudSteps(result.check_runs) };
}

/** The commit sha a branch, tag or sha resolves to (commits API accepts all three; an annotated tag is peeled). */
export async function resolveCommitSha(ref: string): Promise<string> {
  const data = await request<{ sha: string }>(`/repos/${owner}/${repo}/commits/${encodeURIComponent(ref)}`);
  return data.sha;
}

// Raw log text of a GitHub Actions job (#348). A check run created by Actions
// shares its id with the job. The endpoint 302s to a short-lived signed URL,
// which fetch follows (dropping the Authorization header cross-origin, as the
// signed URL expects). Needs the token's Actions: read permission.
export async function getActionsJobLog(jobId: number): Promise<string> {
  const res = await timedFetch(`${BASE}/repos/${owner}/${repo}/actions/jobs/${jobId}/logs`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    },
  }, true);
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`GitHub API error ${res.status}: ${body.slice(0, 200)}`);
  }
  return res.text();
}

// Merge a PR with an explicit method (squash | merge | rebase). Throws on any
// GitHub refusal (405 not mergeable, 409 head moved, etc.) so the caller surfaces it.
export async function mergePullRequest(
  prNumber: number,
  mergeMethod: string
): Promise<{ sha: string; merged: boolean; message: string }> {
  return request(`/repos/${owner}/${repo}/pulls/${prNumber}/merge`, {
    method: "PUT",
    body: JSON.stringify({ merge_method: mergeMethod }),
  });
}

export async function updatePullRequest(
  prNumber: number,
  fields: { title?: string; body?: string }
): Promise<void> {
  await request(`/repos/${owner}/${repo}/pulls/${prNumber}`, {
    method: "PATCH",
    body: JSON.stringify(fields),
  });
}

export async function closePullRequest(prNumber: number): Promise<void> {
  await request(`/repos/${owner}/${repo}/pulls/${prNumber}`, {
    method: "PATCH",
    body: JSON.stringify({ state: "closed" }),
  });
}

// Deleting a branch makes GitHub close its open PRs. When a cloud session can't
// delete the branch (#373), this closes them instead. Returns the PR numbers.
export async function closeOpenPullRequestsForBranch(branch: string): Promise<number[]> {
  const prs = await request<Array<{ number: number }>>(
    `/repos/${owner}/${repo}/pulls?head=${owner}:${encodeURIComponent(branch)}&state=open&per_page=100`
  );
  for (const pr of prs) await closePullRequest(pr.number);
  return prs.map((pr) => pr.number);
}

// Mark a draft PR ready for review. The REST update endpoint cannot change the
// draft flag, so this uses the GraphQL markPullRequestReadyForReview mutation.
export async function markPullRequestReady(nodeId: string, prNumber: number): Promise<void> {
  try {
    await graphqlRequest(
      `mutation($id: ID!) { markPullRequestReadyForReview(input: { pullRequestId: $id }) { pullRequest { id } } }`,
      { id: nodeId }
    );
  } catch (err) {
    if (!isCloudGraphqlRefusal(err)) throw err;
    await cloudPullRequestAction(prNumber, "ready_for_review");
  }
}

export async function createDraftPullRequest(
  title: string,
  body: string,
  head: string,
  base: string
): Promise<{ number: number; html_url: string }> {
  return withPrCreateRetry(() =>
    request(`/repos/${owner}/${repo}/pulls`, {
      method: "POST",
      body: JSON.stringify({ title, head, base, body, draft: true }),
    }),
    head,
    base
  );
}

// Moved to issue_body.ts (pure, unit-testable — #295); re-exported so existing
// importers keep working. The extraction is now anchored to a line start, so a
// body that merely quotes the "**Branch:** `...`" pattern mid-prose no longer
// shadows the real metadata line.
export { extractBranchFromBody } from "./issue_body.js";

// ── PR review feedback ──────────────────────────────────────────────────────

export interface ReviewComment {
  id: number; // REST databaseId — used as in_reply_to when replying
  path: string | null;
  line: number | null;
  author: string;
  body: string;
}

export interface ReviewThread {
  id: string; // GraphQL node id — used to resolve the thread
  isResolved: boolean;
  comments: ReviewComment[];
}

export interface ReviewSummary {
  author: string;
  state: string;
  body: string;
}

export interface PullRequestReview {
  threads: ReviewThread[];
  reviews: ReviewSummary[];
}

// Fetch inline review threads (with resolved state + thread ids) and overall
// review summaries for a PR. Uses GraphQL so we get thread ids and resolved
// state, which the REST comments endpoint does not expose.
export async function getPullRequestReview(prNumber: number): Promise<PullRequestReview> {
  try {
    return await getPullRequestReviewGraphql(prNumber);
  } catch (err) {
    if (!isCloudGraphqlRefusal(err)) throw err;
    const pull = `/repos/${owner}/${repo}/pulls/${prNumber}`;
    const [threads, comments, reviews] = await Promise.all([
      request<CloudReviewThread[]>(`${pull}/ccr/review_threads`),
      requestAll<RestReviewComment>(`${pull}/comments`),
      requestAll<RestReview>(`${pull}/reviews`),
    ]);
    return buildCloudReview(prNumber, threads, comments, reviews);
  }
}

async function getPullRequestReviewGraphql(prNumber: number): Promise<PullRequestReview> {
  const data = await graphqlRequest<{
    repository: {
      pullRequest: {
        reviewThreads: {
          nodes: Array<{
            id: string;
            isResolved: boolean;
            comments: {
              nodes: Array<{
                databaseId: number;
                path: string | null;
                line: number | null;
                originalLine: number | null;
                body: string;
                author: { login: string } | null;
              }>;
            };
          }>;
        };
        reviews: {
          nodes: Array<{ state: string; body: string; author: { login: string } | null }>;
        };
      } | null;
    };
  }>(
    `query($owner:String!,$repo:String!,$pr:Int!){
      repository(owner:$owner,name:$repo){
        pullRequest(number:$pr){
          reviewThreads(first:100){ nodes{ id isResolved comments(first:50){ nodes{ databaseId path line originalLine body author{login} } } } }
          reviews(first:50){ nodes{ state body author{login} } }
        }
      }
    }`,
    { owner, repo, pr: prNumber }
  );

  const pr = data.repository.pullRequest;
  if (!pr) {
    // GitHub GraphQL returns pullRequest: null (no errors array) for an
    // unknown PR number — surface a clear message instead of a null deref.
    throw new Error(`Pull request #${prNumber} not found in ${owner}/${repo}.`);
  }
  const threads: ReviewThread[] = pr.reviewThreads.nodes.map((t) => ({
    id: t.id,
    isResolved: t.isResolved,
    comments: t.comments.nodes.map((c) => ({
      id: c.databaseId,
      path: c.path,
      line: c.line ?? c.originalLine,
      author: c.author?.login ?? "unknown",
      body: c.body,
    })),
  }));
  const reviews: ReviewSummary[] = pr.reviews.nodes
    .filter((r) => r.body && r.body.trim())
    .map((r) => ({ author: r.author?.login ?? "unknown", state: r.state, body: r.body }));

  return { threads, reviews };
}

// Reply to an inline review comment thread (REST in_reply_to).
export async function replyToReviewComment(
  prNumber: number,
  commentId: number,
  body: string
): Promise<{ id: number; html_url: string }> {
  return request(`/repos/${owner}/${repo}/pulls/${prNumber}/comments`, {
    method: "POST",
    body: JSON.stringify({ body, in_reply_to: commentId }),
  });
}

// Mark a review thread resolved (GraphQL — no REST equivalent, except the
// cloud-only route, whose thread ids come from getPullRequestReview's fallback).
export async function resolveReviewThread(threadId: string): Promise<void> {
  const cloud = parseCloudThreadId(threadId);
  if (cloud) return cloudPullRequestAction(cloud.prNumber, `comments/${cloud.commentId}/resolve`);
  await graphqlRequest(
    `mutation($id:ID!){ resolveReviewThread(input:{threadId:$id}){ thread{ id isResolved } } }`,
    { id: threadId }
  );
}

// --- Release tagging (#310) -------------------------------------------------

export interface MergedPullRequest {
  number: number;
  html_url: string;
  merge_commit_sha: string | null;
  merged_at: string | null;
}

/** The most recently merged PR for head→base, or null. The API can't sort by merge time, and a late comment changes the updated order. */
export async function getLatestMergedPullRequestForBranch(head: string, base: string): Promise<MergedPullRequest | null> {
  const prs = await request<MergedPullRequest[]>(
    `/repos/${owner}/${repo}/pulls?head=${owner}:${head}&base=${base}&state=closed&sort=updated&direction=desc&per_page=100`
  );
  return prs.filter((p) => p.merged_at).sort((a, b) => b.merged_at!.localeCompare(a.merged_at!))[0] ?? null;
}

/** First-parent sha of a commit (the base tip before a merge/squash landed), or null. */
export async function getCommitParentSha(sha: string): Promise<string | null> {
  const data = await request<{ parents?: Array<{ sha: string }> }>(`/repos/${owner}/${repo}/commits/${sha}`);
  return data.parents?.[0]?.sha ?? null;
}

/** Every parent sha of a commit — 2+ for a true merge commit. */
export async function getCommitParents(sha: string): Promise<string[]> {
  const data = await request<{ parents?: Array<{ sha: string }> }>(`/repos/${owner}/${repo}/commits/${sha}`);
  return (data.parents ?? []).map((p) => p.sha);
}

/**
 * The COMMIT sha a tag points at, or null when the tag doesn't exist. An
 * annotated tag's ref points at a tag object, which is dereferenced to its
 * target commit so the idempotency check compares commits with commits.
 */
export async function getTagSha(tag: string): Promise<string | null> {
  try {
    const ref = await request<{ object: { sha: string; type: string } }>(`/repos/${owner}/${repo}/git/ref/tags/${encodeURIComponent(tag)}`);
    if (ref.object.type === "tag") {
      const tagObj = await request<{ object: { sha: string } }>(`/repos/${owner}/${repo}/git/tags/${ref.object.sha}`);
      return tagObj.object.sha;
    }
    return ref.object.sha;
  } catch (err) {
    if (err instanceof Error && /GitHub API error 404/.test(err.message)) return null;
    throw err;
  }
}

/** Create a lightweight tag at `sha` (what `on: push: tags` CI triggers on). */
export async function createTag(tag: string, sha: string): Promise<void> {
  try {
    await request(`/repos/${owner}/${repo}/git/refs`, {
      method: "POST",
      body: JSON.stringify({ ref: `refs/tags/${tag}`, sha }),
    });
  } catch (err) {
    if (!isCloudPathRefusal(err)) throw err;
    const result = await runCloudStep({ step: "create-tag", name: tag, sha });
    if (!result.ok) throw new CloudUnavailableError(`${result.why} To create the tag and release by hand: ${newReleaseUrl(owner!, repo!, tag, sha)}`);
  }
}

/** A file's text content at a ref, or null when it doesn't exist there. */
export async function getFileContentAtRef(filePath: string, ref: string): Promise<string | null> {
  try {
    const data = await request<{ content?: string; encoding?: string }>(
      `/repos/${owner}/${repo}/contents/${filePath.split("/").map(encodeURIComponent).join("/")}?ref=${encodeURIComponent(ref)}`
    );
    if (!data.content) return null;
    return Buffer.from(data.content, data.encoding === "base64" ? "base64" : "utf8").toString("utf8");
  } catch (err) {
    if (err instanceof Error && /GitHub API error 404/.test(err.message)) return null;
    throw err;
  }
}

// --- GitHub Releases (#337) --------------------------------------------------

/** The release for a tag, or null when none exists. */
export async function getReleaseByTag(tag: string): Promise<{ html_url: string } | null> {
  try {
    return await request<{ html_url: string }>(`/repos/${owner}/${repo}/releases/tags/${encodeURIComponent(tag)}`);
  } catch (err) {
    if (err instanceof Error && /GitHub API error 404/.test(err.message)) return null;
    throw err;
  }
}

/** Create a GitHub Release for an existing tag. */
export async function createRelease(input: { tag: string; name: string; body: string; prerelease: boolean; latest: boolean }): Promise<{ html_url: string }> {
  try {
    return await request(`/repos/${owner}/${repo}/releases`, {
      method: "POST",
      body: JSON.stringify({ tag_name: input.tag, name: input.name, body: input.body, prerelease: input.prerelease, make_latest: String(input.latest) }),
    });
  } catch (err) {
    if (!isCloudPathRefusal(err)) throw err;
    const result = await runCloudStep({ step: "create-release", name: input.tag, title: input.name, notes: input.body, prerelease: input.prerelease, ...(input.latest || input.prerelease ? {} : { latest: false }) });
    if (!result.ok) throw new CloudUnavailableError(result.why);
    return (await getReleaseByTag(input.tag)) ?? { html_url: `https://github.com/${owner}/${repo}/releases/tag/${encodeURIComponent(input.tag)}` };
  }
}
