import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import {
  branchNotDeletedNote,
  BOARD_UNAVAILABLE,
  CloudUnavailableError,
  asBoardError,
  buildCloudReview,
  cloudNote,
  cloudThreadId,
  fieldIdsFromIssues,
  isCloudGraphqlRefusal,
  isCloudPathRefusal,
  isCloudSession,
  localFallback,
  needsProxyRelaunch,
  newReleaseUrl,
  notAnIssueBranchNote,
  parseCloudThreadId,
  singleSelectValues,
} from "./cloud.js";
import { unresolvedThreadCount } from "./pr_gates.js";

const GRAPHQL = new Error('GitHub GraphQL error 403: {"message":"GitHub GraphQL is not available from Claude Code sessions; use the REST API"}');
const ORG = new Error('GitHub API error 403: {"message":"This GitHub API path is not available: sessions are bound to their configured repositories."}');
const WRITE = new Error('GitHub API error 403: {"message":"Write access to this GitHub API path is not permitted through this proxy."}');
const RELEASE = new Error('GitHub API error 403: {"message":"Creating, editing, or deleting releases is not permitted for this session type."}');

// The refusal checks read the session marker from the environment.
const wasRemote = process.env.CLAUDE_CODE_REMOTE;
beforeEach(() => { process.env.CLAUDE_CODE_REMOTE = "true"; });
after(() => { if (wasRemote === undefined) delete process.env.CLAUDE_CODE_REMOTE; else process.env.CLAUDE_CODE_REMOTE = wasRemote; });

test("outside a cloud session even the proxy's wording never triggers a cloud route", () => {
  delete process.env.CLAUDE_CODE_REMOTE;
  assert.equal(isCloudGraphqlRefusal(GRAPHQL), false);
  for (const err of [ORG, WRITE, RELEASE]) assert.equal(isCloudPathRefusal(err), false);
  assert.equal(asBoardError(GRAPHQL), GRAPHQL);
});

test("only the cloud proxy's own refusals are recognised", () => {
  assert.equal(isCloudGraphqlRefusal(GRAPHQL), true);
  assert.equal(isCloudPathRefusal(ORG), true);
  assert.equal(isCloudPathRefusal(WRITE), true);
  assert.equal(isCloudPathRefusal(RELEASE), true);
});

test("ordinary GitHub errors never trigger a cloud route", () => {
  for (const msg of [
    'GitHub GraphQL error 403: {"message":"Resource not accessible by personal access token"}',
    'GitHub GraphQL error 401: {"message":"Bad credentials"}',
    'GitHub GraphQL error: [{"type":"FORBIDDEN"}]',
    'GitHub API error 403: {"message":"Must have admin rights to Repository."}',
    'GitHub API error 403: {"message":"API rate limit exceeded"}',
    'GitHub API error 404: {"message":"Not Found"}',
    'GitHub API error 422: {"message":"Reference already exists"}',
    "GitHub request to https://api.github.com/graphql failed: fetch failed",
  ]) {
    assert.equal(isCloudGraphqlRefusal(new Error(msg)), false, msg);
    assert.equal(isCloudPathRefusal(new Error(msg)), false, msg);
    const err = new Error(msg);
    assert.equal(asBoardError(err), err);
  }
});

test("session detection, relaunch and instructions are off outside the cloud", () => {
  const local = { HTTPS_PROXY: "http://corp:8080" };
  assert.equal(isCloudSession(local), false);
  assert.equal(needsProxyRelaunch(local), false);
  assert.equal(cloudNote(local), "");

  const cloud = { CLAUDE_CODE_REMOTE: "true", HTTPS_PROXY: "http://127.0.0.1:1" };
  assert.equal(needsProxyRelaunch(cloud), true);
  assert.equal(needsProxyRelaunch({ ...cloud, NODE_USE_ENV_PROXY: "1" }), false);
  assert.equal(needsProxyRelaunch({ CLAUDE_CODE_REMOTE: "true" }), false);
  assert.match(cloudNote(cloud), /beta/);
});

test("the board refusal becomes a plain explanation", () => {
  const err = asBoardError(GRAPHQL);
  assert.ok(err instanceof CloudUnavailableError);
  assert.ok(err.message.includes(BOARD_UNAVAILABLE));
});

test("cloud thread ids round-trip and never match a GraphQL node id", () => {
  assert.deepEqual(parseCloudThreadId(cloudThreadId(368, 99)), { prNumber: 368, commentId: 99 });
  assert.equal(parseCloudThreadId("PRRT_kwDOStHB6c5abc"), null);
});

const comment = (id: number, over = {}) => ({ id, path: "a.ts", line: 3, body: `c${id}`, user: { login: "rev" }, ...over });

test("buildCloudReview joins threads with their comments and drops empty reviews", () => {
  const review = buildCloudReview(
    7,
    [
      { resolved: true, path: "a.ts", line: null, comment_ids: [1, 2] },
      { resolved: false, path: "a.ts", line: 3, comment_ids: [3] },
    ],
    [comment(1, { line: null, original_line: 9 }), comment(2, { in_reply_to_id: 1 }), comment(3)],
    [{ state: "COMMENTED", body: "", user: { login: "rev" } }, { state: "APPROVED", body: "ok", user: null }]
  );
  assert.equal(review.threads.length, 2);
  assert.equal(review.threads[0].comments[0].line, 9);
  assert.equal(review.threads[1].id, "cloud:7:3");
  assert.equal(unresolvedThreadCount(review), 1);
  assert.deepEqual(review.reviews, [{ author: "unknown", state: "APPROVED", body: "ok" }]);
});

test("incomplete cloud data counts as unresolved, never as resolved", () => {
  // An unresolved thread whose comment text is missing still blocks.
  assert.equal(unresolvedThreadCount(buildCloudReview(7, [{ resolved: false, path: "a.ts", line: 1, comment_ids: [50] }], [], [])), 1);
  // Comments no thread claims become one unresolved thread.
  const orphaned = buildCloudReview(7, [], [comment(1), comment(2, { in_reply_to_id: 1 })], []);
  assert.equal(unresolvedThreadCount(orphaned), 1);
  assert.equal(orphaned.threads[0].comments.length, 2);
  // A late reply joins its own thread instead of opening another.
  const late = buildCloudReview(7, [{ resolved: true, path: "a.ts", line: 1, comment_ids: [1] }], [comment(1), comment(2, { in_reply_to_id: 1 })], []);
  assert.equal(late.threads.length, 1);
  assert.equal(late.threads[0].comments.length, 2);
});

test("issue field ids and values are read off REST issues", () => {
  const values = [
    { issue_field_id: 11, issue_field_name: "Priority", single_select_option: { name: "High" } },
    { issue_field_id: 12, issue_field_name: "Due", single_select_option: null },
  ];
  assert.deepEqual([...singleSelectValues(values)], [["priority", "High"]]);
  assert.deepEqual([...singleSelectValues(undefined)], []);
  assert.equal(fieldIdsFromIssues([{}, { issue_field_values: values }]).get("priority"), 11);
});

test("newReleaseUrl pre-fills the tag and target", () => {
  assert.equal(newReleaseUrl("o", "r", "v1.2.0", "abc"), "https://github.com/o/r/releases/new?tag=v1.2.0&title=v1.2.0&target=abc");
});

test("branchNotDeletedNote gives the reason and names the PRs it closed, and only then", () => {
  const rest = "Branch `7-x` was not deleted. Why. To delete it by hand: https://github.com/o/r/branches/all?query=7-x";
  assert.equal(branchNotDeletedNote("o", "r", "7-x", "Why."), rest);
  assert.equal(branchNotDeletedNote("o", "r", "7-x", "Why.", [8]), `Closed its open PR #8. ${rest}`);
  assert.equal(branchNotDeletedNote("o", "r", "7-x", "Why.", [8, 9]), `Closed its open PRs #8, #9. ${rest}`);
});

test("localFallback gives a command that survives a quote in its arguments", () => {
  assert.ok(localFallback("delete_branch", { branch_name: "7-x", confirmed: true }).endsWith(`call delete_branch '{"branch_name":"7-x","confirmed":true}'`));
  assert.ok(localFallback("t", { a: "it's" }).endsWith(`call t '{"a":"it'\\''s"}'`));
});

test("a branch without an issue number is refused with a way forward", () => {
  const keep = ["main", "develop"];
  const local = notAnIssueBranchNote("o", "r", "it's-old", keep, false);
  assert.match(local, /Nothing was deleted/);
  assert.ok(local.endsWith(`run: git push origin --delete 'it'\\''s-old'`));
  const cloud = notAnIssueBranchNote("o", "r", "feature/x", keep, true);
  assert.match(cloud, /github\.com\/o\/r\/branches\/all\?query=feature%2Fx/);
  assert.doesNotMatch(cloud, /git push/);
});

test("no deletion command for the repo's main branches", () => {
  for (const cloud of [true, false]) {
    assert.doesNotMatch(notAnIssueBranchNote("o", "r", "main", ["main"], cloud), /git push|https:/);
  }
});
