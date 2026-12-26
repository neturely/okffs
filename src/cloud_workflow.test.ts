import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CLOUD_WORKFLOW_MISSING, CLOUD_WORKFLOW_OLD, cloudWorkflow, keptBranches, withoutCloudSteps, runStep, stepInputs, type CloudStepDeps } from "./cloud_workflow.js";

// ── The workflow's own script, run for real against a stand-in `gh` ─────────

const script = (() => {
  const body = cloudWorkflow(keptBranches("develop", "main", "stable"), []).split("        run: |\n")[1].split("\n\n  board:")[0];
  return body.split("\n").map((l) => l.slice(10)).join("\n");
})();

/** Run the script. `gh` answers from `answers` (matched on its arguments) and logs its calls. */
function run(env: Record<string, string>, answers: Array<[match: string, out: string, code: number]> = []) {
  const dir = mkdtempSync(join(tmpdir(), "okffs-wf-"));
  const log = join(dir, "calls");
  writeFileSync(log, "");
  const cases = answers.map(([m, out, code]) => `  *'${m}'*) echo '${out}'${code ? " >&2" : ""}; exit ${code};;`).join("\n");
  writeFileSync(join(dir, "gh"), `#!/bin/bash\necho "$*" >> '${log}'\ncase "$*" in\n${cases}\n  *) exit 0;;\nesac\n`);
  chmodSync(join(dir, "gh"), 0o755);
  let out: string;
  let ok = true;
  try {
    out = execFileSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", script], {
      encoding: "utf8",
      env: { PATH: `${dir}:${process.env.PATH}`, KEEP: "main master develop stable", DEFAULT_BRANCH: "trunk", GITHUB_REPOSITORY: "o/r", SHA: "", TITLE: "", NOTES: "", PRERELEASE: "false", ...env },
    });
  } catch (err) {
    ok = false;
    out = String((err as { stdout?: string }).stdout);
  }
  return { ok, out, calls: readFileSync(log, "utf8") };
}

const bash = process.platform === "win32" ? test.skip : test;

bash("the workflow deletes an ordinary branch", () => {
  const r = run({ STEP: "delete-branch", NAME: "42-fix-login" }, [["branches/42-fix-login", "false", 0]]);
  assert.ok(r.ok, r.out);
  assert.match(r.calls, /-X DELETE repos\/o\/r\/git\/refs\/heads\/42-fix-login/);
});

bash("the workflow never deletes a kept, default or protected branch", () => {
  for (const name of ["main", "master", "develop", "stable", "trunk"]) {
    const r = run({ STEP: "delete-branch", NAME: name }, [["branches/", "false", 0]]);
    assert.equal(r.ok, false, name);
    assert.doesNotMatch(r.calls, /DELETE/, name);
  }
  const r = run({ STEP: "delete-branch", NAME: "release" }, [["branches/release", "true", 0]]);
  assert.match(r.out, /::error title=okffs::release is a protected branch/);
  assert.doesNotMatch(r.calls, /DELETE/);
});

bash("a branch that is already gone is a success, any other lookup failure is not", () => {
  assert.ok(run({ STEP: "delete-branch", NAME: "42-x" }, [["branches/42-x", "gh: Branch not found (HTTP 404)", 1]]).ok);
  const r = run({ STEP: "delete-branch", NAME: "42-x" }, [["branches/42-x", "gh: Server Error (HTTP 500)", 1]]);
  assert.equal(r.ok, false);
  assert.doesNotMatch(r.calls, /DELETE/);
});

bash("odd names are refused before GitHub is called", () => {
  for (const name of ["", "a b", "a;id", "$(id)", "a/../../x", "a\nb", "a?b"]) {
    const r = run({ STEP: "delete-branch", NAME: name });
    assert.equal(r.ok, false, JSON.stringify(name));
    assert.equal(r.calls, "", JSON.stringify(name));
  }
});

bash("the workflow only creates release tags on a full commit id", () => {
  const SHA = "a".repeat(40);
  for (const NAME of ["v1.2.0", "health-0.2.0", "my-app-1.0.0-beta.1"]) assert.ok(run({ STEP: "create-tag", NAME, SHA }).ok, NAME);
  for (const NAME of ["latest", "1.2.0", "v1.2"]) assert.equal(run({ STEP: "create-tag", NAME, SHA }).ok, false, NAME);
  assert.equal(run({ STEP: "create-tag", NAME: "v1.2.0", SHA: "abc" }).ok, false);
  const r = run({ STEP: "create-tag", NAME: "v1.2.0", SHA }, [["git/refs", "gh: Reference already exists (HTTP 422)", 1]]);
  assert.match(r.out, /::error title=okffs::GitHub answered: gh: Reference already exists \(HTTP 422\)\.$/m);
});

bash("a release needs its tag, and a pre-release is never marked latest", () => {
  const env = { STEP: "create-release", NAME: "v1.2.0", TITLE: "v1.2.0", NOTES: "- `a` $(id)\n- b" };
  assert.equal(run(env, [["ref/tags", "gh: Not Found (HTTP 404)", 1]]).ok, false);
  const full = run(env);
  assert.ok(full.ok, full.out);
  assert.ok(full.calls.includes("body=- `a` $(id)\n- b"));
  assert.match(full.calls, /prerelease=false -f make_latest=true/);
  assert.match(run({ ...env, PRERELEASE: "true" }).calls, /prerelease=true -f make_latest=false/);
  assert.match(run({ ...env, LATEST: "true" }).calls, /make_latest=true/);
  assert.match(run({ ...env, LATEST: "false" }).calls, /prerelease=false -f make_latest=false/);
});

test("keptBranches adds configured branches once and drops unusable names", () => {
  assert.deepEqual(keptBranches("develop", "stable", null, undefined, 'x" y'), ["main", "master", "develop", "stable"]);
});

// ── okffs's side ────────────────────────────────────────────────────────────

const step = { step: "delete-branch", name: "42-x" } as const;
function deps(over: Partial<CloudStepDeps> = {}): CloudStepDeps {
  let t = 0;
  return {
    start: async () => ({ id: 1, url: "run-url" }),
    conclusion: async () => "success",
    stopReason: async () => null,
    sleep: async (ms) => { t += ms; },
    now: () => t,
    ...over,
  };
}

test("stepInputs sends strings and shortens notes GitHub would refuse", () => {
  const inputs = stepInputs({ step: "create-release", name: "v1.0.0", title: "t", notes: "n".repeat(70_000), prerelease: false });
  assert.equal(inputs.prerelease, "false");
  assert.ok(inputs.notes.length < 61_000);
});

test("runStep reports success only when the run succeeded", async () => {
  let polls = 0;
  assert.deepEqual(await runStep(step, deps({ conclusion: async () => (++polls < 3 ? null : "success") })), { ok: true, runId: 1 });
  assert.equal(polls, 3);
  const failed = await runStep(step, deps({ conclusion: async () => "failure", stopReason: async () => "It is protected." }));
  assert.deepEqual(failed, { ok: false, why: "It is protected. Run: run-url" });
  const noReason = await runStep(step, deps({ conclusion: async () => "cancelled", stopReason: async () => { throw new Error("x"); } }));
  assert.match(noReason.ok ? "" : noReason.why, /ended with "cancelled"/);
});

test("runStep explains a missing workflow, a refused start and a slow run", async () => {
  const start = (msg: string) => deps({ start: async () => { throw new Error(msg); } });
  assert.deepEqual(await runStep(step, start('GitHub API error 404: {"message":"Not Found"}')), { ok: false, why: CLOUD_WORKFLOW_MISSING });
  assert.deepEqual(await runStep(step, start('GitHub API error 422: {"message":"Unexpected inputs provided: [\\"latest\\"]"}')), { ok: false, why: CLOUD_WORKFLOW_OLD });
  const refused = await runStep(step, start("GitHub API error 403: no"));
  assert.match(refused.ok ? "" : refused.why, /could not be started \(GitHub API error 403: no\)/);
  const slow = await runStep(step, deps({ conclusion: async () => null }));
  assert.match(slow.ok ? "" : slow.why, /hasn't finished yet.*run-url/);
});

test("a failed status read doesn't end the wait", async () => {
  let n = 0;
  assert.deepEqual(await runStep(step, deps({ conclusion: async () => { if (++n === 1) throw new Error("blip"); return "success"; } })), { ok: true, runId: 1 });
});

test("okffs's own cloud steps don't count as a commit's checks", () => {
  const names = [...cloudWorkflow([], []).matchAll(/^    name: (.*)$/gm)].map((m) => m[1]);
  assert.equal(names.length, 2);
  const actions = { slug: "github-actions" };
  const others = [{ name: "test", app: actions }, { name: "board", app: actions }, { name: names[0], app: { slug: "other-ci" } }, { name: names[0], app: null }];
  assert.deepEqual(withoutCloudSteps([...names.map((name) => ({ name, app: actions })), ...others]), others);
});
