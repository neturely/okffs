import { z } from "zod";
import { join } from "node:path";
import { existsSync, statSync, readFileSync, writeFileSync } from "node:fs";

import { findGitRoot } from "../env_load.js";
import { isValidAppName } from "../apps.js";
import { gitignoreCoversEnv, appendEnvIgnore } from "../cli/gitignore.js";

import { allKeys } from "../cli/manifest.js";
import { parseEnv, serializeEnv, writeEnv, type Collected } from "../cli/env.js";
import { isCloudSession } from "../cloud.js";
import { CLOUD_SETTINGS_FILE, NEVER_COMMIT } from "../cli/cloud_files.js";
import { packageSpec, packageVersion } from "../package_spec.js";

export const name = "configure";

export const description =
  "Persist okffs configuration to the .env file in the current working directory — the write backend for the /okffs:setup conversational wizard. " +
  "Reuses the same manifest + serializer as the `okffs setup` CLI, so both paths produce identical files: okffs owns ONLY a marked block, and the user's own variables and comments outside it are preserved verbatim. " +
  "Pass `set` (a map of okffs env var → value) for variables to configure, and/or `declined` (a list of keys) for variables the user explicitly chose to skip (written as commented placeholders so a later sync won't re-ask them). " +
  "Existing configured values that you don't pass are left untouched. Keys are validated against the manifest — unknown keys are rejected. " +
  "Typically called by the /okffs:setup prompt after interviewing the user; not usually called directly. Secrets (GITHUB_TOKEN) are masked in the response. " +
  "Multisite: pass `app` to write `{app}/.env` (that app directory's own .env, which inherits the root's) instead — OKFFS_APP is set to the app automatically. " +
  "In a Claude cloud session it writes the committed .okffs-cloud file instead (never the token). " +
  "Unless `ensure_gitignore` is false, a missing depth-agnostic `.env` rule is appended to the repo's .gitignore so no .env (root or app) can be committed.";

export const inputSchema = z.object({
  set: z
    .record(z.string(), z.string())
    .optional()
    .describe("Map of okffs env var name → value to set, e.g. { OKFFS_BASE_BRANCH: \"develop\", OKFFS_AUTO_PR: \"true\" }. Booleans are the strings \"true\"/\"false\"."),
  declined: z
    .array(z.string())
    .optional()
    .describe("Env var names the user explicitly declined — written as `# KEY=` placeholders so sync mode treats them as asked-and-declined, not new."),
  app: z
    .string()
    .optional()
    .describe("Multisite: write this app directory's own .env (`{app}/.env` under the working directory) with OKFFS_APP set to it, instead of the root .env. The directory must exist."),
  ensure_gitignore: z
    .boolean()
    .optional()
    .describe("Append a depth-agnostic `.env` rule to the repo .gitignore when it lacks one (default true)."),
});

const SECRET_KEYS = new Set(["GITHUB_TOKEN"]);

function mask(v: string): string {
  if (v.length <= 8) return "•".repeat(v.length);
  return `${v.slice(0, 4)}${"•".repeat(6)}${v.slice(-4)}`;
}

export async function handler(input: z.infer<typeof inputSchema>) {
  const set = input.set ?? {};
  const declined = input.declined ?? [];

  // Validate every provided key against the manifest before touching the file.
  const known = new Set(allKeys());
  const unknown = [...Object.keys(set), ...declined].filter((k) => !known.has(k));
  if (unknown.length > 0) {
    return {
      content: [
        {
          type: "text" as const,
          text:
            `[okffs] Unknown config key(s): ${unknown.join(", ")}. ` +
            `configure only accepts okffs manifest variables (GITHUB_* / OKFFS_*). No changes were written.`,
        },
      ],
      isError: true,
    };
  }

  // Multisite (#313): target an app directory's .env.
  const app = input.app?.trim().toLowerCase();
  if (app !== undefined && app !== "") {
    if (!isValidAppName(app)) {
      return { content: [{ type: "text" as const, text: `[okffs] app "${input.app}" is not a valid app name (lowercase letters, digits, hyphens). No changes were written.` }], isError: true };
    }
    const dir = join(process.cwd(), app);
    if (!existsSync(dir) || !statSync(dir).isDirectory()) {
      return { content: [{ type: "text" as const, text: `[okffs] No ${app}/ directory under ${process.cwd()} — create it first. No changes were written.` }], isError: true };
    }
    set.OKFFS_APP = app;
  }
  // A .env written in a cloud session disappears with it, so write the committed
  // cloud settings file instead (#373). It must never receive the token.
  const cloud = isCloudSession();
  if (cloud) for (const key of NEVER_COMMIT) delete set[key];
  const fileName = cloud ? CLOUD_SETTINGS_FILE : ".env";
  const envPath = app ? join(process.cwd(), app, fileName) : join(process.cwd(), fileName);
  const parsed = parseEnv(envPath);
  const removed = cloud ? [...NEVER_COMMIT].filter((key) => parsed.values[key]) : [];

  // Seed from the existing file so untouched vars are preserved, then apply the
  // caller's changes on top.
  const collected: Collected = {};
  for (const key of parsed.known) {
    if (cloud && NEVER_COMMIT.has(key)) continue; // someone added it by hand
    const val = parsed.values[key];
    collected[key] = val !== undefined && val !== "" ? { state: "set", value: val } : { state: "declined", value: "" };
  }
  for (const [key, value] of Object.entries(set)) collected[key] = { state: "set", value };
  for (const key of declined) collected[key] = { state: "declined", value: "" };

  try {
    const contents = serializeEnv(collected, parsed.preamble, parsed.postamble, packageVersion(), cloud);
    writeEnv(envPath, contents);
  } catch (err) {
    return {
      content: [
        {
          type: "text" as const,
          text:
            `[okffs] Failed to write ${envPath}: ${err instanceof Error ? err.message : String(err)}. ` +
            `Check that the directory is writable and not read-only. No changes were made.`,
        },
      ],
      isError: true,
    };
  }

  // .gitignore must cover .env at every depth (root AND app directories).
  let gitignoreNote = "";
  if (input.ensure_gitignore !== false && !cloud) {
    try {
      const giPath = join(findGitRoot(process.cwd()) ?? process.cwd(), ".gitignore");
      const content = existsSync(giPath) ? readFileSync(giPath, "utf8") : "";
      if (!gitignoreCoversEnv(content)) {
        writeFileSync(giPath, appendEnvIgnore(content), "utf8");
        gitignoreNote = `Added a depth-agnostic \`.env\` rule to ${giPath} (it ${content.trim() ? "did not ignore .env files at every depth" : "did not exist"}).`;
      }
    } catch (err) {
      gitignoreNote = `⚠ Could not verify .gitignore covers .env: ${err instanceof Error ? err.message : String(err)} — make sure every .env is git-ignored.`;
    }
  }

  // Build a human-readable summary (masking secrets).
  const setLines = Object.entries(set).map(([k, v]) => `  ${k}=${SECRET_KEYS.has(k) ? mask(v) : v}`);
  const declinedLine = declined.length ? `  declined (left unset): ${declined.join(", ")}` : "";
  const summary = [
    `Wrote ${envPath} (okffs v${packageVersion()}).`,
    parsed.exists ? "Updated the okffs-managed block; your other variables and comments were preserved." : `Created a new ${fileName} with the okffs-managed block.`,
    setLines.length ? `Set ${setLines.length} variable(s):` : "",
    ...setLines,
    declinedLine,
    removed.length ? `⚠ Removed ${removed.join(", ")} from ${fileName}. If that file was ever committed, the value is still in the git history: revoke the token on GitHub now.` : "",
    cloud && set.OKFFS_PROJECT_ID ? `The board changed, so also run \`npx -y ${packageSpec()} setup --cloud\`: okffs's workflow only serves the board named in it.` : "",
    gitignoreNote,
    app ? `This is ${app}/${fileName} — it inherits the root ${fileName}; run okffs from inside ${app}/ to act as that app.` : "",
    "",
    cloud
      ? `Reminder: commit ${fileName} and merge it; new cloud sessions read it from there. It holds no token, because Claude's cloud signs in to GitHub for you.`
      : "Reminder: restart the MCP server (or Claude Code) so okffs re-reads .env.",
  ]
    .filter(Boolean)
    .join("\n");

  return { content: [{ type: "text" as const, text: summary }] };
}
