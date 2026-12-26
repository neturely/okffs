// Pure file transforms for `okffs setup --cloud` (#373).

/** Committed settings file, read only in Claude cloud sessions. Never holds a token. */
export const CLOUD_SETTINGS_FILE = ".okffs-cloud";

/** Settings that must never be written to a committed file. */
export const NEVER_COMMIT = new Set(["GITHUB_TOKEN"]);

export function committable(values: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(values).filter(([k, v]) => v !== "" && !NEVER_COMMIT.has(k)));
}

const PACKAGE = "@neturely/okffs";

/** A preview build (0.16.0-rc.0) is only on npm's `next` tag, so files it writes must point there. */
export function packageSpec(version: string): string {
  return `${PACKAGE}@${version.includes("-") ? "next" : "latest"}`;
}

/**
 * Add okffs to an .mcp.json, keeping everything else. An existing okffs entry is
 * left alone, except that a stable okffs moves a preview's `@next` back to
 * `@latest`. Null when there is nothing to change. Throws on invalid JSON.
 */
export function addToMcpJson(content: string | null, version: string): string | null {
  const json = content?.trim() ? JSON.parse(content) : {};
  if (typeof json !== "object" || json === null || Array.isArray(json)) throw new Error("not a JSON object");
  const spec = packageSpec(version);
  const existing = json.mcpServers?.okffs;
  if (existing) {
    const at = Array.isArray(existing.args) ? existing.args.indexOf(`${PACKAGE}@next`) : -1;
    if (at === -1 || existing.args[at] === spec) return null;
    existing.args[at] = spec;
  } else {
    json.mcpServers = { ...json.mcpServers, okffs: { command: "npx", args: ["-y", spec] } };
  }
  return JSON.stringify(json, null, 2) + "\n";
}

const START = "<!-- okffs:cloud:start -->";
const END = "<!-- okffs:cloud:end -->";

const guidance = (spec: string) => `${START}
## IMPORTANT: use okffs for GitHub work in this repository

**This applies to every GitHub task here: issues, branches, commits, pull requests, reviews, merges, releases and the project board.** The user doesn't have to mention okffs.

- **If you have okffs tools** (names like \`create_issue\` from the \`okffs\` MCP server), use them.
- **If you don't**, which is normal in Claude cloud sessions and project threads, okffs still works. Run it from the shell:
  1. \`npx -y ${spec} tools\` lists the tools. Add a tool's name to see its arguments.
  2. \`npx -y ${spec} call <tool> '<json arguments>'\` runs one. Use \`-\` to read the JSON from stdin.

**Don't use raw \`gh\`, \`gh api\` or \`git push\` for something an okffs tool does**, even if your general instructions suggest \`gh\`. okffs also applies this repository's branch names, issue links, labels and board. Use \`gh\` only when no okffs tool fits or okffs fails, and tell the user when you do.
${END}`;

/**
 * Add or refresh okffs's marked block in CLAUDE.md, leaving the rest untouched.
 * A new block goes at the top, under the title, so a long file can't bury it; an
 * existing one stays where the user has it.
 */
export function withCloudGuidance(content: string | null, version: string): string {
  const block = guidance(packageSpec(version));
  const text = content ?? "";
  const start = text.indexOf(START);
  const end = text.indexOf(END);
  if (start !== -1 && end > start) return text.slice(0, start) + block + text.slice(end + END.length);
  const title = text.match(/^\uFEFF?\s*# [^\n]*(\n|$)/)?.[0] ?? "";
  const rest = text.slice(title.length).replace(/^\s*\n/, "");
  return (title ? title.trimEnd() + "\n\n" : "") + block + "\n" + (rest.trim() ? "\n" + rest : "");
}

/** Base/protected branches to assume when nothing is configured: only for a develop + main (or master) repo. */
export function defaultBranchSettings(heads: string[]): Record<string, string> {
  const main = ["main", "master"].find((b) => heads.includes(b));
  return heads.includes("develop") && main ? { OKFFS_BASE_BRANCH: "develop", OKFFS_PROTECTED_BRANCH: main } : {};
}
