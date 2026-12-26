// Pure file transforms for `okffs setup --cloud` (#373).

/** Committed settings file, read only in Claude cloud sessions. Never holds a token. */
export const CLOUD_SETTINGS_FILE = ".okffs-cloud";

/** Settings that must never be written to a committed file. */
export const NEVER_COMMIT = new Set(["GITHUB_TOKEN"]);

export function committable(values: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(values).filter(([k, v]) => v !== "" && !NEVER_COMMIT.has(k)));
}

/** Add okffs to an .mcp.json, keeping everything else. Null when okffs is already there. Throws on invalid JSON. */
export function addToMcpJson(content: string | null): string | null {
  const json = content?.trim() ? JSON.parse(content) : {};
  if (typeof json !== "object" || json === null || Array.isArray(json)) throw new Error("not a JSON object");
  if (json.mcpServers?.okffs) return null;
  json.mcpServers = { ...json.mcpServers, okffs: { command: "npx", args: ["-y", "@neturely/okffs@latest"] } };
  return JSON.stringify(json, null, 2) + "\n";
}

const START = "<!-- okffs:cloud:start -->";
const END = "<!-- okffs:cloud:end -->";

const GUIDANCE = `${START}
## okffs in Claude cloud sessions

If this is a Claude cloud session and the okffs MCP tools aren't available (project threads don't start \`.mcp.json\` servers), run okffs from the shell instead of using raw \`git\`/\`gh\`:

- \`npx -y @neturely/okffs@latest tools\` lists the tools; add a tool name for its arguments.
- \`npx -y @neturely/okffs@latest call <tool> '<json arguments>'\` runs one. Use \`-\` to read the JSON from stdin.
${END}`;

/** Add or refresh okffs's marked block in CLAUDE.md, leaving the rest untouched. */
export function withCloudGuidance(content: string | null): string {
  const text = content ?? "";
  const start = text.indexOf(START);
  const end = text.indexOf(END);
  if (start !== -1 && end > start) return text.slice(0, start) + GUIDANCE + text.slice(end + END.length);
  return (text.trim() ? text.replace(/\s+$/, "") + "\n\n" : "") + GUIDANCE + "\n";
}

/** Base/protected branches to assume when nothing is configured: only for a develop + main (or master) repo. */
export function defaultBranchSettings(heads: string[]): Record<string, string> {
  const main = ["main", "master"].find((b) => heads.includes(b));
  return heads.includes("develop") && main ? { OKFFS_BASE_BRANCH: "develop", OKFFS_PROTECTED_BRANCH: main } : {};
}
