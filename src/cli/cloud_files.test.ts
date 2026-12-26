import { test } from "node:test";
import assert from "node:assert/strict";
import { addToMcpJson, committable, defaultBranchSettings, withCloudGuidance } from "./cloud_files.js";

test("the token and empty values never reach the committed file", () => {
  assert.deepEqual(committable({ GITHUB_TOKEN: "ghp_x", OKFFS_BASE_BRANCH: "develop", OKFFS_APP: "" }), { OKFFS_BASE_BRANCH: "develop" });
});

test("addToMcpJson keeps other servers, and leaves an existing okffs entry alone", () => {
  const out = JSON.parse(addToMcpJson('{"mcpServers":{"x":{"command":"y"}},"k":1}')!);
  assert.deepEqual(Object.keys(out.mcpServers), ["x", "okffs"]);
  assert.equal(out.k, 1);
  assert.ok(addToMcpJson(null)!.includes("@neturely/okffs@latest"));
  assert.equal(addToMcpJson('{"mcpServers":{"okffs":{"command":"node"}}}'), null);
  assert.throws(() => addToMcpJson("{nope"));
});

test("withCloudGuidance goes under the title once and preserves the user's text", () => {
  const once = withCloudGuidance("# Mine\n\ntext\n");
  assert.ok(once.startsWith("# Mine\n\n<!-- okffs:cloud:start -->\n## IMPORTANT"));
  assert.ok(once.endsWith("<!-- okffs:cloud:end -->\n\ntext\n"));
  assert.equal(withCloudGuidance(once), once);
  // Refreshing leaves the block where the user moved it.
  const moved = "# Mine\n\ntext\n\n<!-- okffs:cloud:start -->\nold\n<!-- okffs:cloud:end -->\n\nafter\n";
  assert.ok(withCloudGuidance(moved).startsWith("# Mine\n\ntext\n\n<!-- okffs:cloud:start -->\n## IMPORTANT"));
  assert.ok(withCloudGuidance(moved).endsWith("\n\nafter\n"));
});

test("withCloudGuidance handles a file with no title, or no file", () => {
  assert.ok(withCloudGuidance("## Rules\n\n- one\n").startsWith("<!-- okffs:cloud:start -->"));
  assert.ok(withCloudGuidance("## Rules\n\n- one\n").endsWith("-->\n\n## Rules\n\n- one\n"));
  assert.ok(withCloudGuidance(null).endsWith("<!-- okffs:cloud:end -->\n"));
});

test("branch defaults apply only to a develop + main/master repo", () => {
  assert.deepEqual(defaultBranchSettings(["develop", "main"]), { OKFFS_BASE_BRANCH: "develop", OKFFS_PROTECTED_BRANCH: "main" });
  assert.deepEqual(defaultBranchSettings(["main"]), {});
});
