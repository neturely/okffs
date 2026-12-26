// `okffs setup --cloud` (#373, beta): write the files a repo needs so okffs works
// in Claude cloud sessions. Non-interactive, so Claude can run it for the user
// and open the PR. Touches only the working tree; it never commits.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { findGitRoot } from "../env_load.js";
import { parseCommaList } from "../config.js";
import { isValidAppName } from "../apps.js";
import { PACKAGE, packageSpec, packageVersion } from "../package_spec.js";
import { allKeys } from "./manifest.js";
import { parseEnv, serializeEnv, writeEnv, type Collected } from "./env.js";
import { CLOUD_SETTINGS_FILE, addToMcpJson, committable, defaultBranchSettings, withCloudGuidance } from "./cloud_files.js";
import { BOARD_SETUP_URL } from "../cloud_board.js";
import { CLOUD_WORKFLOW_PATH, allowedBoards, cloudWorkflow, keptBranches } from "../cloud_workflow.js";

const read = (path: string): string | null => (existsSync(path) ? readFileSync(path, "utf8") : null);

function originHeads(root: string): string[] {
  try {
    const out = execFileSync("git", ["ls-remote", "--heads", "origin", "develop", "main", "master"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    return out.split("\n").map((l) => l.split("refs/heads/")[1]).filter(Boolean);
  } catch {
    return [];
  }
}

function isGitIgnored(root: string, file: string): boolean {
  try {
    execFileSync("git", ["check-ignore", "-q", file], { cwd: root, stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/** Write one directory's settings file from its .env (when present) over what the file already holds. */
function writeSettings(dir: string, extra: Record<string, string>): Record<string, string> {
  const path = join(dir, CLOUD_SETTINGS_FILE);
  const current = parseEnv(path);
  const values = committable({ ...extra, ...current.values, ...parseEnv(join(dir, ".env")).values });
  const collected: Collected = Object.fromEntries(Object.entries(values).map(([k, value]) => [k, { state: "set" as const, value }]));
  writeEnv(path, serializeEnv(collected, current.preamble, current.postamble, packageVersion(), true));
  return values;
}

export function runCloudSetup(args: string[] = [], cwd: string = process.cwd()): number {
  const root = findGitRoot(cwd);
  if (!root) {
    console.error("Run this inside a git repository.");
    return 1;
  }

  // Validate .mcp.json before writing anything.
  const mcpPath = join(root, ".mcp.json");
  let mcp: string | null;
  try {
    mcp = addToMcpJson(read(mcpPath), packageVersion());
  } catch (err) {
    console.error(`.mcp.json could not be read (${err instanceof Error ? err.message : err}). Fix it, then run this again. Nothing was changed.`);
    return 1;
  }

  const files: string[] = [CLOUD_SETTINGS_FILE];
  const values = writeSettings(root, defaultBranchSettings(originHeads(root)));
  const boards = [values.OKFFS_PROJECT_ID];
  for (const app of parseCommaList(values.OKFFS_APPS).map((a) => a.toLowerCase()).filter(isValidAppName)) {
    if (!existsSync(join(root, app))) continue;
    boards.push(writeSettings(join(root, app), { OKFFS_APP: app }).OKFFS_PROJECT_ID);
    files.push(`${app}/${CLOUD_SETTINGS_FILE}`);
  }

  if (mcp) {
    writeFileSync(mcpPath, mcp, "utf8");
    files.push(".mcp.json");
  }

  const guide = !existsSync(join(root, "CLAUDE.md")) && existsSync(join(root, ".claude/CLAUDE.md")) ? ".claude/CLAUDE.md" : "CLAUDE.md";
  writeFileSync(join(root, guide), withCloudGuidance(read(join(root, guide)), packageVersion()), "utf8");
  files.push(guide);

  // The owner's opt-in is merging this file (#402).
  const withWorkflow = !args.includes("--no-workflow");
  if (withWorkflow) {
    const path = join(root, CLOUD_WORKFLOW_PATH);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, cloudWorkflow(keptBranches(values.OKFFS_BASE_BRANCH, values.OKFFS_PROTECTED_BRANCH), allowedBoards(...boards)), "utf8");
    files.push(CLOUD_WORKFLOW_PATH);
  }

  const ignored = [...files, ".mcp.json"].filter((f, i, all) => all.indexOf(f) === i && existsSync(join(root, f)) && isGitIgnored(root, f));
  const unattended = ["OKFFS_AUTO_MERGE_BASE", "OKFFS_AUTO_MERGE_PROTECTED", "OKFFS_TAG_RELEASE"].filter((k) => values[k] === "true");
  console.log(
    [
      "okffs is ready for Claude cloud sessions (beta) once these files are merged:",
      ...files.map((f) => `  ${f}`),
      "",
      "Settings, used only in cloud sessions:",
      ...(Object.keys(values).length ? allKeys().filter((k) => values[k]).map((k) => `  ${k}=${values[k]}`) : ["  (none — okffs's defaults apply)"]),
      "",
      ...(unattended.length
        ? [`⚠ ${unattended.join(" and ")} came along, so okffs may merge or tag by itself from the cloud too. Take ${unattended.length > 1 ? "them" : "it"} out of ${CLOUD_SETTINGS_FILE} if you don't want that.`, ""]
        : []),
      ...(ignored.length ? [`⚠ Ignored by .gitignore, so cloud sessions won't see: ${ignored.join(", ")}. Un-ignore them if you want them there.`, ""] : []),
      ...(withWorkflow
        ? [
            `⚠ Read this before merging ${CLOUD_WORKFLOW_PATH}:`,
            "  Claude's cloud blocks tags, releases and branch deletion on purpose. This file lets okffs do those",
            "  three through GitHub Actions instead, so merging it is your decision to allow them. It never deletes",
            "  the default branch, your base or protected branches, or main, master and develop.",
            "  It works once it is on the default branch. Private repos use Actions minutes for each step.",
            `  To use a Projects board from the cloud too, save a token for it on GitHub: ${BOARD_SETUP_URL}`,
            "  Leave it out with --no-workflow; okffs then tells you which steps to do by hand.",
            "",
          ]
        : ["Without okffs's workflow, tags, releases and branch deletion can't be done from cloud sessions.", ""]),
      "No token is included; Claude's cloud signs in to GitHub for you.",
      "Next: review these files, commit them on a branch and open a pull request.",
      ...(packageSpec().endsWith("@next") ? [`This is a preview of okffs. After the release, run \`npx -y ${PACKAGE}@latest setup --cloud\` to move these files to it.`] : []),
    ].join("\n")
  );
  return 0;
}
