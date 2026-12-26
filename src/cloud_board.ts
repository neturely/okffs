// The Projects board from Claude cloud sessions (beta, #406). Pure — no imports from
// github.ts.
//
// The board needs GraphQL, which the cloud refuses, and a token with Projects
// access, which GitHub's built-in workflow token never has. So okffs's workflow
// runs BOARD_SCRIPT with a token the user saved once as a secret. That job runs in
// a GitHub environment limited to the default branch, so a workflow pushed to any
// other branch can't read the token.
//
// Workflow logs in a public repo are public, but its board may be private, so the
// script encrypts its answer to a key that only this okffs call holds.
import { createDecipheriv, generateKeyPairSync, privateDecrypt, type KeyObject } from "node:crypto";

export const CLOUD_ENVIRONMENT = "okffs-cloud";
export const CLOUD_SECRET = "OKFFS_CLOUD_TOKEN";
export const BOARD_SETUP_URL = "https://github.com/neturely/okffs#the-projects-board-from-the-cloud";

/** Add what the saved token needs when GitHub refused it for a missing permission, which its own message doesn't name. */
export function explainBoardRefusal(why: string): string {
  if (!/not accessible by personal access token/i.test(why)) return why;
  return (
    `${why} The saved board token is missing a permission. Edit it at https://github.com/settings/personal-access-tokens so that it covers this repo and has ` +
    `Issues: Read-only, Pull requests: Read-only and Projects: Read and write. The saved secret stays the same.`
  );
}

export type BoardRequest =
  | { op: "list"; project: string }
  | { op: "set"; project: string; number: number; add: boolean; fields: Record<string, string> };

/** What happened to one field. `orgField`: the board shows an org Issue Field, which is set on the issue instead. */
export type BoardFieldAnswer = { applied: string } | { skipped: string } | { orgField: true };

export interface BoardSetAnswer {
  onBoard: boolean;
  fields: Record<string, BoardFieldAnswer>;
}

// Plain JavaScript run by the workflow, embedded in a quoted here-document. No
// backticks or dollar-braces, because this is a template literal.
export const BOARD_SCRIPT = `
const { createCipheriv, publicEncrypt, createPublicKey, randomBytes } = require("crypto");
const env = process.env;
const stop = (why) => { console.log("::error title=okffs::" + String(why).replace(/\\s+/g, " ").slice(0, 400)); process.exit(1); };
// The token is optional, so a missing one is a note. A failed run would email the user for every issue.
const skip = (why) => { console.log("::notice title=okffs::" + why); process.exit(0); };

const rest = async (path) => {
  const res = await fetch("https://api.github.com/repos/" + env.GITHUB_REPOSITORY + path, { headers: { Authorization: "Bearer " + env.READ_TOKEN, Accept: "application/vnd.github+json" } });
  return { status: res.status, json: await res.json().catch(() => ({})) };
};

const graphql = async (query, variables) => {
  const res = await fetch("https://api.github.com/graphql", { method: "POST", headers: { Authorization: "Bearer " + env.BOARD_TOKEN, "Content-Type": "application/json" }, body: JSON.stringify({ query, variables }) });
  const json = await res.json().catch(() => ({}));
  if (res.status === 401) stop("GitHub didn't accept the saved board token. It may have expired. Save a new one: " + env.SETUP_URL);
  if (!res.ok || json.errors) stop("GitHub refused the board request: " + (json.errors ? json.errors.map((e) => e.message).join("; ") : "HTTP " + res.status));
  return json.data;
};

// In a public repo the token must be locked to the default branch, or any pushed workflow could read it.
const checkLock = async () => {
  if (env.PRIVATE === "true") return;
  const environment = await rest("/environments/okffs-cloud");
  const policy = environment.json.deployment_branch_policy;
  let locked = false;
  if (policy && policy.custom_branch_policies) {
    const list = await rest("/environments/okffs-cloud/deployment-branch-policies?per_page=100");
    const names = (list.json.branch_policies || []).map((p) => p.name);
    locked = names.length > 0 && names.every((n) => n === env.DEFAULT_BRANCH);
  }
  if (!locked) stop("The okffs-cloud environment must allow the " + env.DEFAULT_BRANCH + " branch only, so that no other branch can read the board token. Set it up: " + env.SETUP_URL);
};

// Anyone with write access can start this job, so it serves only the boards named in this file.
const checkBoard = (project) => {
  if ((env.BOARDS || "").split(" ").filter(Boolean).includes(project)) return;
  stop("okffs's cloud workflow isn't set up for this board. Set OKFFS_PROJECT_ID in .okffs-cloud, run okffs's setup --cloud again and merge the changed files: " + env.SETUP_URL);
};

const list = async (request) => {
  const [owner, repo] = env.GITHUB_REPOSITORY.split("/");
  const item = "nodes{ project{ id } status:fieldValueByName(name:\\"Status\\"){ ...v } priority:fieldValueByName(name:\\"Priority\\"){ ...v } effort:fieldValueByName(name:\\"Effort\\"){ ...v } } pageInfo{ hasNextPage }";
  const data = await graphql("fragment v on ProjectV2ItemFieldSingleSelectValue{ name } query($owner:String!,$repo:String!){ repository(owner:$owner,name:$repo){ issues(first:100,states:OPEN,orderBy:{field:CREATED_AT,direction:DESC}){ nodes{ number projectItems(first:10){ " + item + " } } } } }", { owner, repo });
  for (const issue of data.repository.issues.nodes) issue.projectItems.nodes = issue.projectItems.nodes.filter((n) => n.project.id === request.project);
  return data.repository.issues.nodes;
};

const set = async (request) => {
  const issue = await rest("/issues/" + Number(request.number));
  if (issue.status !== 200) stop("Issue " + Number(request.number) + " could not be read (HTTP " + issue.status + ").");
  const items = "projectItems(first:50){ nodes{ id project{ id } } }";
  const data = await graphql("query($p:ID!,$c:ID!){ project:node(id:$p){ ... on ProjectV2{ id fields(first:100){ nodes{ ... on ProjectV2SingleSelectField{ id name options{ id name } } } } } } content:node(id:$c){ ... on Issue{ " + items + " } ... on PullRequest{ " + items + " } } }", { p: request.project, c: issue.json.node_id });
  if (!data.project || !data.project.id) stop("The board was not found. Check OKFFS_PROJECT_ID, and that the saved token can use it.");
  if (!data.content || !data.content.projectItems) stop("The saved board token can't see this repo's issues. Give it Issues read access: " + env.SETUP_URL);
  let item = (data.content.projectItems.nodes.find((n) => n.project.id === request.project) || {}).id;
  if (!item && !request.add) return { onBoard: false, fields: {} };
  if (!item) {
    const added = await graphql("mutation($p:ID!,$c:ID!){ addProjectV2ItemById(input:{projectId:$p,contentId:$c}){ item{ id } } }", { p: request.project, c: issue.json.node_id });
    item = added.addProjectV2ItemById.item.id;
  }
  const answers = {};
  for (const [name, value] of Object.entries(request.fields)) {
    const field = data.project.fields.nodes.find((f) => f.name && f.name.toLowerCase() === name.toLowerCase());
    if (!field) { answers[name] = { skipped: "the board has no " + name + " field." }; continue; }
    if (!field.options || field.options.length === 0) { answers[name] = { orgField: true }; continue; }
    const option = field.options.find((o) => o.name === value);
    if (!option) { answers[name] = { skipped: "no matching option. Board " + name + " options: " + field.options.map((o) => o.name).join(", ") + "." }; continue; }
    await graphql("mutation($p:ID!,$i:ID!,$f:ID!,$o:String!){ updateProjectV2ItemFieldValue(input:{projectId:$p,itemId:$i,fieldId:$f,value:{singleSelectOptionId:$o}}){ projectV2Item{ id } } }", { p: request.project, i: item, f: field.id, o: option.id });
    answers[name] = { applied: value };
  }
  return { onBoard: true, fields: answers };
};

const answer = (value) => {
  const secret = randomBytes(32);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", secret, iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  const key = createPublicKey({ key: Buffer.from(env.KEY, "base64"), format: "der", type: "spki" });
  const sealed = publicEncrypt({ key, oaepHash: "sha256" }, secret);
  console.log("OKFFS_RESULT " + [sealed, iv, cipher.getAuthTag(), body].map((b) => b.toString("base64")).join("."));
};

(async () => {
  if (!env.BOARD_TOKEN) skip("No board token is saved in this repo yet. Set it up: " + env.SETUP_URL);
  const request = JSON.parse(env.REQUEST);
  checkBoard(request.project);
  await checkLock();
  if (request.op === "list") answer(await list(request));
  else if (request.op === "set") answer(await set(request));
  else stop("Unknown board request.");
})().catch((err) => stop(err && err.message));
`.trim();

export interface AnswerKey {
  /** Sent with the request, base64 (SPKI DER). */
  publicKey: string;
  privateKey: KeyObject;
}

export function newAnswerKey(): AnswerKey {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  return { publicKey: publicKey.export({ format: "der", type: "spki" }).toString("base64"), privateKey };
}

/** Read the script's encrypted answer out of a job log. Null when there is none. */
export function readAnswer<T>(log: string, privateKey: KeyObject): T | null {
  const m = log.match(/OKFFS_RESULT ([A-Za-z0-9+/=]+)\.([A-Za-z0-9+/=]+)\.([A-Za-z0-9+/=]+)\.([A-Za-z0-9+/=]+)/);
  if (!m) return null;
  const [sealed, iv, tag, body] = m.slice(1).map((p) => Buffer.from(p, "base64"));
  const secret = privateDecrypt({ key: privateKey, oaepHash: "sha256" }, sealed);
  const decipher = createDecipheriv("aes-256-gcm", secret, iv);
  decipher.setAuthTag(tag);
  return JSON.parse(Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8")) as T;
}
