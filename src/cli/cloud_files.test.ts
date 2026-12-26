import { test } from "node:test";
import assert from "node:assert/strict";
import { addToMcpJson, committable, defaultBranchSettings, withCloudGuidance } from "./cloud_files.js";

test("the token and empty values never reach the committed file", () => {
  assert.deepEqual(committable({ GITHUB_TOKEN: "ghp_x", OKFFS_BASE_BRANCH: "develop", OKFFS_APP: "" }), { OKFFS_BASE_BRANCH: "develop" });
});

test("addToMcpJson keeps other servers, and leaves an existing okffs entry alone", () => {
  const out = JSON.parse(addToMcpJson('{"mcpServers":{"x":{"command":"y"}},"k":1}', "1.0.0")!);
  assert.deepEqual(Object.keys(out.mcpServers), ["x", "okffs"]);
  assert.equal(out.k, 1);
  assert.ok(addToMcpJson(null, "1.0.0")!.includes("@neturely/okffs@latest"));
  assert.equal(addToMcpJson('{"mcpServers":{"okffs":{"command":"node"}}}', "1.0.0"), null);
  assert.throws(() => addToMcpJson("{nope", "1.0.0"));
});

test("withCloudGuidance goes under the title once and preserves the user's text", () => {
  const once = withCloudGuidance("# Mine\n\ntext\n", "1.0.0");
  assert.ok(once.startsWith("# Mine\n\n<!-- okffs:cloud:start -->\n## IMPORTANT"));
  assert.ok(once.endsWith("<!-- okffs:cloud:end -->\n\ntext\n"));
  assert.equal(withCloudGuidance(once, "1.0.0"), once);
  // Refreshing leaves the block where the user moved it.
  const moved = "# Mine\n\ntext\n\n<!-- okffs:cloud:start -->\nold\n<!-- okffs:cloud:end -->\n\nafter\n";
  assert.ok(withCloudGuidance(moved, "1.0.0").startsWith("# Mine\n\ntext\n\n<!-- okffs:cloud:start -->\n## IMPORTANT"));
  assert.ok(withCloudGuidance(moved, "1.0.0").endsWith("\n\nafter\n"));
});

test("withCloudGuidance handles a file with no title, or no file", () => {
  assert.ok(withCloudGuidance("## Rules\n\n- one\n", "1.0.0").startsWith("<!-- okffs:cloud:start -->"));
  assert.ok(withCloudGuidance("## Rules\n\n- one\n", "1.0.0").endsWith("-->\n\n## Rules\n\n- one\n"));
  assert.ok(withCloudGuidance(null, "1.0.0").endsWith("<!-- okffs:cloud:end -->\n"));
});

test("a preview version points at npm's next tag, and a stable one moves back to latest", () => {
  const mcp = addToMcpJson(null, "1.0.0-rc.0")!;
  assert.ok(mcp.includes("@neturely/okffs@next"));
  assert.equal(addToMcpJson(mcp, "1.0.0-rc.1"), null);
  assert.ok(addToMcpJson(mcp, "1.0.0")!.includes("@neturely/okffs@latest"));
  // A preview never moves someone off the stable version.
  assert.equal(addToMcpJson(addToMcpJson(null, "1.0.0"), "1.1.0-rc.0"), null);
  const note = withCloudGuidance(null, "1.0.0-rc.0");
  assert.ok(note.includes("npx -y @neturely/okffs@next call"));
  assert.ok(withCloudGuidance(note, "1.0.0").includes("npx -y @neturely/okffs@latest call"));
});

test("branch defaults apply only to a develop + main/master repo", () => {
  assert.deepEqual(defaultBranchSettings(["develop", "main"]), { OKFFS_BASE_BRANCH: "develop", OKFFS_PROTECTED_BRANCH: "main" });
  assert.deepEqual(defaultBranchSettings(["main"]), {});
});
