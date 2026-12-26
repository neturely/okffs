import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { explainBoardRefusal, newAnswerKey, readAnswer, type BoardRequest } from "./cloud_board.js";
import { allowedBoards, cloudWorkflow } from "./cloud_workflow.js";

// The board job's own script, run for real against a stand-in GitHub.

const script = cloudWorkflow([], ["PVT_1"]).split("\n  board:\n")[1].split("        run: |\n")[1].split("\n").map((l) => l.slice(10)).join("\n");

const LOCKED = { deployment_branch_policy: { protected_branches: false, custom_branch_policies: true } };
const PROJECT = {
  id: "PVT_1",
  fields: {
    nodes: [
      {},
      { id: "F_status", name: "Status", options: [{ id: "O_ready", name: "Ready" }, { id: "O_review", name: "Review" }] },
      { id: "F_priority", name: "Priority", options: [] },
    ],
  },
};

interface World {
  environment?: unknown;
  branches?: string[];
  items?: Array<{ id: string; project: { id: string } }>;
  env?: Record<string, string>;
  graphqlStatus?: number;
}

function run(request: BoardRequest, world: World = {}) {
  const dir = mkdtempSync(join(tmpdir(), "okffs-cloud-"));
  const log = join(dir, "mutations");
  writeFileSync(log, "");
  const replies = {
    environment: world.environment ?? LOCKED,
    policies: { branch_policies: (world.branches ?? ["develop"]).map((name) => ({ name })) },
    set: { data: { project: PROJECT, content: { projectItems: { nodes: world.items ?? [] } } } },
    list: { data: { repository: { issues: { nodes: [{ number: 7, projectItems: { nodes: [{ project: { id: "PVT_2" } }, { project: { id: "PVT_1" } }], pageInfo: { hasNextPage: false } } }] } } } },
    add: { data: { addProjectV2ItemById: { item: { id: "I_new" } } } },
    status: world.graphqlStatus ?? 200,
  };
  writeFileSync(
    join(dir, "stub.cjs"),
    `const r = ${JSON.stringify(replies)};
    const reply = (json, status = 200) => ({ ok: status < 400, status, json: async () => json });
    globalThis.fetch = async (url, init) => {
      if (url.endsWith("/environments/okffs-cloud")) return reply(r.environment);
      if (url.includes("deployment-branch-policies")) return reply(r.policies);
      if (url.includes("/issues/")) return reply({ node_id: "N_1" });
      const { query, variables } = JSON.parse(init.body);
      if (init.headers.Authorization !== "Bearer board-token") throw new Error("wrong token for GraphQL");
      if (query.startsWith("mutation")) require("fs").appendFileSync(${JSON.stringify(log)}, JSON.stringify(variables) + "\\n");
      return reply(query.includes("addProjectV2ItemById") ? r.add : query.includes("repository(") ? r.list : r.set, r.status);
    };`
  );
  const key = newAnswerKey();
  let out: string;
  let ok = true;
  try {
    out = execFileSync("bash", ["-e", "-c", script], {
      encoding: "utf8",
      env: {
        PATH: process.env.PATH, NODE_OPTIONS: `--require ${join(dir, "stub.cjs")}`, GITHUB_REPOSITORY: "o/r", DEFAULT_BRANCH: "develop", PRIVATE: "false",
        BOARDS: "PVT_1 PVT_3", BOARD_TOKEN: "board-token", READ_TOKEN: "read-token", SETUP_URL: "setup-url", REQUEST: JSON.stringify(request), KEY: key.publicKey, ...world.env,
      },
    });
  } catch (err) {
    ok = false;
    out = String((err as { stdout?: string }).stdout);
  }
  return { ok, out, answer: ok ? readAnswer<any>(out, key.privateKey) : null, mutations: readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) };
}

const set = (over: Partial<Extract<BoardRequest, { op: "set" }>> = {}): BoardRequest => ({ op: "set", project: "PVT_1", number: 42, add: false, fields: { Status: "Review" }, ...over });
const onBoard = [{ id: "I_other", project: { id: "PVT_2" } }, { id: "I_1", project: { id: "PVT_1" } }];
const bash = process.platform === "win32" ? test.skip : test;

bash("moves the card on our board, not another board's", () => {
  const r = run(set(), { items: onBoard });
  assert.deepEqual(r.answer, { onBoard: true, fields: { Status: { applied: "Review" } } }, r.out);
  assert.deepEqual(r.mutations, [{ p: "PVT_1", i: "I_1", f: "F_status", o: "O_review" }]);
});

bash("a move never adds a missing card, an add does", () => {
  const move = run(set());
  assert.deepEqual(move.answer, { onBoard: false, fields: {} });
  assert.deepEqual(move.mutations, []);
  const add = run(set({ add: true }));
  assert.equal(add.answer.onBoard, true);
  assert.deepEqual(add.mutations.map((m) => m.i ?? m.c), ["N_1", "I_new"]);
});

bash("each field that can't be set says why", () => {
  const r = run(set({ fields: { Status: "Nope", Priority: "High", Effort: "Low" } }), { items: onBoard });
  assert.match(r.answer.fields.Status.skipped, /Ready, Review/);
  assert.deepEqual(r.answer.fields.Priority, { orgField: true });
  assert.match(r.answer.fields.Effort.skipped, /no Effort field/);
  assert.deepEqual(r.mutations, []);
});

bash("board contents never appear readable in the log", () => {
  const r = run(set({ fields: { Status: "Nope" } }), { items: onBoard });
  assert.doesNotMatch(r.out, /Ready|Review/);
  assert.equal(readAnswer("no result here", newAnswerKey().privateKey), null);
  assert.throws(() => readAnswer(r.out, newAnswerKey().privateKey));
});

bash("lists the open issues' cards", () => {
  const [issue] = run({ op: "list", project: "PVT_1" }).answer;
  assert.equal(issue.number, 7);
  assert.deepEqual(issue.projectItems.nodes, [{ project: { id: "PVT_1" } }], "other boards stay out of the answer");
});

bash("only the boards named in the workflow file can be used", () => {
  for (const env of [{ BOARDS: "PVT_1" }, { BOARDS: "" }]) {
    for (const request of [set({ project: "PVT_2" }), { op: "list", project: "PVT_2" } as const]) {
      const r = run(request, { items: onBoard, env });
      assert.match(r.out, /isn't set up for this board/);
      assert.deepEqual(r.mutations, []);
    }
  }
  assert.match(cloudWorkflow([], allowedBoards("PVT_1", undefined, "PVT_1", 'x" $(id)', "PVT_3")), /BOARDS: "PVT_1 PVT_3"\n/);
});

bash("a public repo's token must be locked to the default branch", () => {
  const unlocked: World[] = [
    { environment: { message: "Not Found" } },
    { environment: { deployment_branch_policy: null } },
    { environment: { deployment_branch_policy: { protected_branches: true, custom_branch_policies: false } } },
    { branches: [] },
    { branches: ["develop", "*"] },
  ];
  for (const world of unlocked) {
    const r = run(set(), { ...world, items: onBoard });
    assert.match(r.out, /::error title=okffs::The okffs-cloud environment must allow the develop branch only/);
    assert.deepEqual(r.mutations, []);
  }
  assert.ok(run(set(), { environment: { message: "Not Found" }, items: onBoard, env: { PRIVATE: "true" } }).ok);
});

bash("a missing or expired token is explained", () => {
  // Optional, so the run stays green: a failed one would email the user for every issue.
  const noToken = run(set(), { env: { BOARD_TOKEN: "" } });
  assert.equal(noToken.ok, true);
  assert.equal(noToken.answer, null);
  assert.match(noToken.out, /::notice title=okffs::No board token is saved.*setup-url/);
  assert.match(run(set(), { graphqlStatus: 401 }).out, /may have expired/);
});

test("a token without the right permission is told which ones it needs", () => {
  const refused = "GitHub refused the board request: Resource not accessible by personal access token Run: https://run";
  const why = explainBoardRefusal(refused);
  assert.ok(why.startsWith(refused));
  for (const needed of ["Issues: Read-only", "Pull requests: Read-only", "Projects: Read and write"]) assert.ok(why.includes(needed));
  assert.equal(explainBoardRefusal("The board was not found."), "The board was not found.");
});

test("the README's token link asks for the permissions the board job needs", () => {
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  const link = new URL(readme.match(/https:\/\/github\.com\/settings\/personal-access-tokens\/new\?name=okffs-cloud[^)]*/)![0]);
  assert.equal(link.searchParams.get("organization_projects"), "write");
  assert.equal(link.searchParams.get("issues"), "read");
  assert.equal(link.searchParams.get("pull_requests"), "read");
});
