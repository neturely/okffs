import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { checkoutBranch, pushNewBranch } from "./git.js";

const run = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const commit = (cwd: string, msg: string) => run(cwd, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "commit", "--allow-empty", "-m", msg);

test("pushNewBranch creates the branch at a sha this clone lacks, and never moves an existing one", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "okffs-git-"));
  const origin = path.join(dir, "origin");
  const clone = path.join(dir, "clone");
  run(dir, "init", "-q", "-b", "develop", origin);
  commit(origin, "one");
  const first = run(origin, "rev-parse", "HEAD");
  run(dir, "clone", "-q", origin, clone);
  commit(origin, "two"); // origin moves on after the clone
  const tip = run(origin, "rev-parse", "HEAD");

  const cwd = process.cwd();
  process.chdir(clone);
  try {
    pushNewBranch("1-new", tip);
    assert.equal(run(origin, "rev-parse", "1-new"), tip);
    run(origin, "branch", "2-existing", first);
    assert.throws(() => pushNewBranch("2-existing", tip), /git push of new branch 2-existing failed/);
    assert.equal(run(origin, "rev-parse", "2-existing"), first);
  } finally {
    process.chdir(cwd);
  }
});

test("checkoutBranch finds a new branch in a clone that follows only one branch", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "okffs-git-"));
  const origin = path.join(dir, "origin");
  const clone = path.join(dir, "clone");
  run(dir, "init", "-q", "-b", "develop", origin);
  commit(origin, "one");
  run(dir, "clone", "-q", "--depth", "1", `file://${origin}`, clone);
  run(origin, "branch", "1-new");

  const cwd = process.cwd();
  process.chdir(clone);
  try {
    checkoutBranch("1-new");
    assert.equal(run(clone, "rev-parse", "--abbrev-ref", "HEAD"), "1-new");
    checkoutBranch("develop");
    assert.throws(() => checkoutBranch("2-missing"));
    assert.equal(run(clone, "rev-parse", "--abbrev-ref", "HEAD"), "develop");
  } finally {
    process.chdir(cwd);
  }
});
