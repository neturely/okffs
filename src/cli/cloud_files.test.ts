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

test("withCloudGuidance appends once and preserves the user's text", () => {
  const once = withCloudGuidance("# Mine\n\ntext\n");
  assert.ok(once.startsWith("# Mine\n\ntext\n\n<!-- okffs:cloud:start -->"));
  assert.equal(withCloudGuidance(once), once);
  assert.equal(withCloudGuidance(once + "\nafter\n"), once + "\nafter\n");
});

test("branch defaults apply only to a develop + main/master repo", () => {
  assert.deepEqual(defaultBranchSettings(["develop", "main"]), { OKFFS_BASE_BRANCH: "develop", OKFFS_PROTECTED_BRANCH: "main" });
  assert.deepEqual(defaultBranchSettings(["main"]), {});
});
