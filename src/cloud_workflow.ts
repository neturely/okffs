// Tags, releases, branch deletion (#402) and the Projects board (#406) from Claude
// cloud sessions (beta).
// Pure — no imports from github.ts.
//
// The cloud's GitHub proxy refuses all of these but allows starting a
// workflow, so okffs asks a small workflow in the user's own repository to do
// them. It is opt-in: nothing happens until the owner merges the file that
// `okffs setup --cloud` writes. The checks inside the workflow guard against
// mistakes; they are not a security boundary, because anyone who can push a
// branch can already add a workflow.

import { packageSpec } from "./package_spec.js";
import { CLOUD_ENVIRONMENT, BOARD_SCRIPT, CLOUD_SECRET, BOARD_SETUP_URL, type BoardRequest } from "./cloud_board.js";

export const CLOUD_WORKFLOW_FILE = "okffs-cloud.yml";
export const CLOUD_WORKFLOW_PATH = `.github/workflows/${CLOUD_WORKFLOW_FILE}`;

/** Long-lived branches never deleted, whatever the repository's settings say. */
const ALWAYS_KEPT = ["main", "master", "develop"];
const SAFE_NAME = /^[A-Za-z0-9._/-]+$/;

/** Start of the names of the workflow's jobs, by which okffs knows them. */
const CLOUD_JOB = "okffs cloud ";

/**
 * Drop okffs's own cloud steps from a commit's check runs. GitHub hangs them on
 * the default branch's latest commit, where a failed or running step would look
 * like a failed or pending check of a PR from that branch (develop → main).
 */
export function withoutCloudSteps<T extends { name: string; app?: { slug?: string } | null }>(runs: T[]): T[] {
  return runs.filter((r) => !(r.app?.slug === "github-actions" && r.name.startsWith(CLOUD_JOB)));
}

/** The branches the cloud route refuses to delete: the usual long-lived ones plus the configured ones. */
export function keptBranches(...configured: Array<string | null | undefined>): string[] {
  return [...new Set([...ALWAYS_KEPT, ...configured.filter((b): b is string => Boolean(b) && SAFE_NAME.test(b!))])];
}

/** The boards the workflow serves: those in the repo's (and its apps') settings. */
export function allowedBoards(...configured: Array<string | null | undefined>): string[] {
  return [...new Set(configured.filter((b): b is string => Boolean(b) && /^[A-Za-z0-9_=-]+$/.test(b!)))];
}

/** The workflow file `okffs setup --cloud` writes. */
export function cloudWorkflow(kept: string[], boards: string[]): string {
  return `# Written by \`okffs setup --cloud\` (beta). Running that command again replaces this file.
#
# What it does: Claude cloud sessions can't create tags or releases, or delete
# branches. With this file on your default branch, okffs asks GitHub Actions to do
# those steps instead. Merging it is how you allow that. Delete it to turn it off.
#
# The board job stays unused until you save a token for the Projects board:
# ${BOARD_SETUP_URL}
name: okffs cloud
run-name: "okffs: \${{ inputs.step }} \${{ inputs.name }}"

on:
  workflow_dispatch:
    inputs:
      step:
        description: What to do
        required: true
        type: choice
        options: [delete-branch, create-tag, create-release, board]
      name:
        description: The branch, tag or issue
        required: true
        type: string
      sha:
        description: The commit to tag (create-tag)
        type: string
      title:
        description: The release title (create-release)
        type: string
      notes:
        description: The release notes (create-release)
        type: string
      prerelease:
        description: Mark it as a pre-release (create-release)
        type: boolean
        default: false
      latest:
        description: Mark it as the latest release (create-release)
        type: boolean
        default: true
      request:
        description: What to do on the board, as JSON (board)
        type: string
      key:
        description: The key to encrypt the board's answer with (board)
        type: string

permissions: {}

jobs:
  okffs:
    name: ${CLOUD_JOB}step
    if: inputs.step != 'board'
    permissions:
      contents: write
    runs-on: ubuntu-latest
    timeout-minutes: 5
    steps:
      - name: Do the step
        shell: bash
        env:
          # Branches this workflow never deletes, besides protected ones.
          KEEP: "${kept.join(" ")}"
          DEFAULT_BRANCH: \${{ github.event.repository.default_branch }}
          GH_TOKEN: \${{ github.token }}
          STEP: \${{ inputs.step }}
          NAME: \${{ inputs.name }}
          SHA: \${{ inputs.sha }}
          TITLE: \${{ inputs.title }}
          NOTES: \${{ inputs.notes }}
          PRERELEASE: \${{ inputs.prerelease }}
          LATEST: \${{ inputs.latest }}
        run: |
          stop() { echo "::error title=okffs::$1"; exit 1; }
          github_said() { stop "GitHub answered: $(tr '\\r\\n' '  ' <<< "$1" | sed 's/ *$//' | cut -c1-300)."; }
          api="repos/$GITHUB_REPOSITORY"

          [[ "$NAME" =~ ^[A-Za-z0-9._/-]+$ && "$NAME" != *..* ]] || stop "The name has characters this workflow doesn't accept."

          case "$STEP" in
            delete-branch)
              for branch in $KEEP "$DEFAULT_BRANCH"; do
                [[ "$NAME" != "$branch" ]] || stop "$NAME is a long-lived branch, so it is never deleted."
              done
              if ! protected=$(gh api "$api/branches/$NAME" --jq .protected 2>&1); then
                [[ "$protected" == *"HTTP 404"* ]] || github_said "$protected"
                echo "$NAME is already gone."
                exit 0
              fi
              [[ "$protected" == false ]] || stop "$NAME is a protected branch, so it is never deleted."
              out=$(gh api -X DELETE "$api/git/refs/heads/$NAME" 2>&1 >/dev/null) || github_said "$out"
              ;;
            create-tag)
              [[ "$NAME" =~ ^(v|[a-z0-9-]+-)[0-9]+\\.[0-9]+\\.[0-9]+(-[A-Za-z0-9.-]+)?$ ]] || stop "$NAME is not a release tag."
              [[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || stop "The commit to tag is missing or not a full commit id."
              out=$(gh api "$api/git/refs" -f ref="refs/tags/$NAME" -f sha="$SHA" 2>&1 >/dev/null) || github_said "$out"
              ;;
            create-release)
              out=$(gh api "$api/git/ref/tags/$NAME" 2>&1) || stop "The tag $NAME doesn't exist, so it can't be released."
              latest=true; [[ "$PRERELEASE" != true && "$LATEST" != false ]] || latest=false
              out=$(gh api "$api/releases" -f tag_name="$NAME" -f name="\${TITLE:-$NAME}" -f body="$NOTES" -F prerelease="$PRERELEASE" -f make_latest="$latest" 2>&1 >/dev/null) || github_said "$out"
              ;;
            *) stop "Unknown step." ;;
          esac
          echo "Done: $STEP $NAME"

  board:
    name: ${CLOUD_JOB}board
    if: inputs.step == 'board'
    # The token is saved in this environment, which only the default branch may use.
    environment:
      name: ${CLOUD_ENVIRONMENT}
      deployment: false
    permissions:
      actions: read
      issues: read
      pull-requests: read
    runs-on: ubuntu-latest
    timeout-minutes: 5
    steps:
      - name: Update or read the board
        shell: bash
        env:
          BOARD_TOKEN: \${{ secrets.${CLOUD_SECRET} }}
          READ_TOKEN: \${{ github.token }}
          PRIVATE: \${{ github.event.repository.private }}
          DEFAULT_BRANCH: \${{ github.event.repository.default_branch }}
          # The only boards this job reads or changes (OKFFS_PROJECT_ID).
          BOARDS: "${boards.join(" ")}"
          REQUEST: \${{ inputs.request }}
          KEY: \${{ inputs.key }}
          SETUP_URL: ${BOARD_SETUP_URL}
        run: |
          node - <<'OKFFS_SCRIPT'
${BOARD_SCRIPT.split("\n").map((l) => (l ? `          ${l}` : "")).join("\n")}
          OKFFS_SCRIPT
`;
}

export type CloudStep =
  | { step: "delete-branch"; name: string }
  | { step: "create-tag"; name: string; sha: string }
  | { step: "create-release"; name: string; title: string; notes: string; prerelease: boolean; /** Sent only when false: workflow files from before #443 refuse it. */ latest?: false }
  | { step: "board"; name: string; request: BoardRequest; key: string };

/** `why` is a full sentence for the user. */
export type CloudStepResult = { ok: true; runId: number } | { ok: false; why: string };

// GitHub caps all dispatch inputs together at 65,535 characters.
const MAX_NOTES = 60_000;

/** The dispatch inputs for a step. GitHub takes every value as a string. */
export function stepInputs(step: CloudStep): Record<string, string> {
  const inputs = Object.fromEntries(Object.entries(step).map(([k, v]) => [k, typeof v === "object" ? JSON.stringify(v) : String(v)]));
  if (inputs.notes?.length > MAX_NOTES) inputs.notes = `${inputs.notes.slice(0, MAX_NOTES)}\n\n(Shortened. See the changelog for the rest.)`;
  return inputs;
}

export const CLOUD_WORKFLOW_MISSING =
  `This repo doesn't have okffs's cloud workflow on its default branch yet. To turn it on, run \`npx -y ${packageSpec()} setup --cloud\` and merge the files it writes.`;

export const CLOUD_WORKFLOW_OLD =
  `This repo's okffs cloud workflow is from an older version that can't do this step. Run \`npx -y ${packageSpec()} setup --cloud\` again and merge the files it writes.`;

export interface CloudRun {
  id: number;
  url: string;
}

export interface CloudStepDeps {
  /** Start the workflow. Null when GitHub started it without saying which run it is. */
  start: (inputs: Record<string, string>) => Promise<CloudRun | null>;
  /** The run's conclusion, or null while it is still going. */
  conclusion: (runId: number) => Promise<string | null>;
  /** The reason the workflow gave for stopping, when it gave one. */
  stopReason: (runId: number) => Promise<string | null>;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export const STEP_TIMEOUT_MS = 120_000;
const POLL_MS = 3_000;

/** Start one step and wait for its real result. Never throws: every failure becomes a `why`. */
export async function runStep(step: CloudStep, deps: CloudStepDeps): Promise<CloudStepResult> {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = deps.now ?? Date.now;
  const text = (err: unknown) => (err instanceof Error ? err.message : String(err));

  let run: CloudRun | null;
  try {
    run = await deps.start(stepInputs(step));
  } catch (err) {
    if (/^GitHub API error 404/.test(text(err))) return { ok: false, why: CLOUD_WORKFLOW_MISSING };
    if (/^GitHub API error 422.*unexpected inputs/is.test(text(err))) return { ok: false, why: CLOUD_WORKFLOW_OLD };
    return { ok: false, why: `okffs's cloud workflow could not be started (${text(err)}).` };
  }
  if (!run) return { ok: false, why: "okffs's cloud workflow was started, but its result couldn't be followed. Check the repo's Actions tab." };

  const deadline = now() + STEP_TIMEOUT_MS;
  let lastError = "";
  while (now() < deadline) {
    await sleep(POLL_MS);
    let conclusion: string | null;
    try {
      conclusion = await deps.conclusion(run.id);
    } catch (err) {
      lastError = ` (${text(err)})`; // a failed read says nothing about the step, so keep looking
      continue;
    }
    if (conclusion === null) continue;
    if (conclusion === "success") return { ok: true, runId: run.id };
    const reason = await deps.stopReason(run.id).catch(() => null);
    return { ok: false, why: `${reason ?? `okffs's cloud workflow ended with "${conclusion}".`} Run: ${run.url}` };
  }
  return { ok: false, why: `okffs's cloud workflow hasn't finished yet${lastError}. Check its result before trying again: ${run.url}` };
}
