// Shared GitHub Projects v2 board placement for issue-creating tools
// (create_issue, create_issues_from_list, plan). Centralises: adding an issue to
// the board, setting Priority/Effort (project-native single-select OR org-level
// Issue Field — #91), applying the initial Status, and rendering the outcome.
//
// Every skip/failure is returned as data and surfaced in the tool response, never
// only console.warn'd to stderr (which the host/user never sees) — #146. The add
// itself throwing is the one fatal-to-board case; callers catch it into
// `boardError`. Field writes are always non-fatal.

import { config } from "./config.js";
import { CloudUnavailableError, isCloudSession } from "./cloud.js";
import type { BoardFieldAnswer } from "./cloud_board.js";
import { setIssueFieldByName, summarizeGitHubError } from "./github.js";
import {
  addIssueToProject,
  getProjectMetadata,
  setProjectFieldValue,
  getOrgIssueField,
  setIssueFieldSingleSelect,
  setBoardFieldsInCloud,
  type ProjectMetadata,
} from "./projects.js";

// Outcome of a single board field write: applied, or skipped with a reason.
export type BoardFieldOutcome = { applied: string } | { skipped: string };

export interface BoardAddResult {
  itemId: string | null; // null when a cloud session couldn't reach the board (#373), or no board is used (#413)
  unavailable?: string; // why the board couldn't be reached
  priority: BoardFieldOutcome | null; // null when no priority was requested
  effort: BoardFieldOutcome | null;
}

export interface InitialStatusResult {
  applied: string | null;
  skipped: string | null;
}

// Whether create_* tools should attempt board auto-add at all.
export function boardAutoAddEnabled(): boolean {
  return Boolean(config.projectAutoAdd && config.projectEnabled);
}

// The board's real option names for a single-select field (e.g. "Priority") —
// project-native options if present, otherwise the org-level Issue Field options
// (only readable with a classic PAT). Returns null when the board is unreachable,
// the field is absent, or its options can't be read — callers then fall back to a
// generic scale. Cheap after the first call (metadata + org field are memoized).
// Used to inject real options into create_issue's inference guidance (#133).
export async function getBoardFieldOptions(label: string): Promise<string[] | null> {
  try {
    const meta = await getProjectMetadata();
    const native = meta.singleSelectByName.get(label.toLowerCase());
    if (native && native.options.size > 0) return [...native.options.keys()];
    // No project-native options → it's an org-level Issue Field, readable only
    // with a classic admin:org PAT (#91). Skip otherwise.
    if (config.classicPat) {
      const orgField = await getOrgIssueField(label);
      if (orgField && orgField.options.size > 0) return [...orgField.options.keys()];
    }
    return null;
  } catch {
    return null;
  }
}

// Set a board single-select field (Priority, Effort, …) to `value`. Handles both
// shapes: a project-native single-select (set on the project item), and a GitHub
// org-level Issue Field (project field reports no options → set on the issue via
// setIssueFieldSingleSelect, gated on OKFFS_CLASSIC_PAT — #91). Returns
// { skipped: reason } on any miss and { applied } on success; also warns to
// stderr for server logs, but the returned reason is what the caller surfaces.
async function applyBoardSingleSelect(
  label: string,
  value: string,
  itemId: string,
  issueNodeId: string,
  meta: ProjectMetadata
): Promise<BoardFieldOutcome> {
  const skip = (reason: string): BoardFieldOutcome => {
    console.warn(`[okffs] ${label} "${value}" not set: ${reason}`);
    return { skipped: reason };
  };

  const native = meta.singleSelectByName.get(label.toLowerCase());
  if (!native) {
    return skip(`the board has no ${label} field.`);
  }
  // Project-native single-select with resolvable options.
  if (native.options.size > 0) {
    const optionId = native.options.get(value);
    if (!optionId) {
      return skip(`no matching option. Board ${label} options: ${[...native.options.keys()].join(", ")}.`);
    }
    // Catch write failures here too — addIssueToBoard's contract is that field
    // writes never throw, so a failed set must degrade to a surfaced skip rather
    // than turning a successful board add into a full boardError.
    try {
      await setProjectFieldValue(itemId, native.fieldId, optionId);
      return { applied: value };
    } catch (err) {
      return skip(`write failed — ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  // No options via the project API → it's a GitHub org-level Issue Field.
  if (!config.classicPat) {
    return skip(
      `the board's ${label} is an org-level Issue Field, which okffs can only set with a classic ` +
        `PAT (\`admin:org\`) and OKFFS_CLASSIC_PAT=true (security tradeoff — see docs). Set it in the board UI for now.`
    );
  }
  try {
    const orgField = await getOrgIssueField(label);
    if (!orgField) {
      return skip(`no org-level ${label} Issue Field found.`);
    }
    const orgOptionId = orgField.options.get(value);
    if (!orgOptionId) {
      return skip(`no matching org Issue Field option. Options: ${[...orgField.options.keys()].join(", ")}.`);
    }
    await setIssueFieldSingleSelect(issueNodeId, orgField.fieldId, orgOptionId);
    return { applied: value };
  } catch (err) {
    // Permission (fine-grained PAT FORBIDDEN) / preview-API errors — never fatal.
    return skip(`org Issue Field write failed — ${err instanceof Error ? err.message : String(err)}`);
  }
}

// Cloud sessions only (#373): set Priority/Effort as an org Issue Field over REST.
// Null when the field isn't known in this repo.
async function tryIssueField(issueNumber: number, label: string, value: string): Promise<BoardFieldOutcome | null> {
  try {
    return (await setIssueFieldByName(issueNumber, label, value)) ? { applied: value } : null;
  } catch (err) {
    return { skipped: `write failed — ${summarizeGitHubError(err)}` };
  }
}

export async function applyIssueField(issueNumber: number, label: string, value: string): Promise<BoardFieldOutcome> {
  return (
    (await tryIssueField(issueNumber, label, value)) ?? {
      skipped: `no recent issue in this repo has a ${label} value, so okffs can't look the field up from a cloud session. Set it on GitHub.`,
    }
  );
}

/**
 * Set a new issue's Priority/Effort when okffs isn't adding issues to a board
 * (#413). Cloud sessions only: the values live on the issue there and need no
 * board or token. The agent infers these for every issue, so a repo without the
 * fields is skipped quietly. Null when there is nothing to report.
 */
export async function setFieldsWithoutBoard(
  issueNumber: number,
  opts: { priority?: string | null; effort?: string | null }
): Promise<BoardAddResult | null> {
  if (!isCloudSession()) return null;
  const priority = opts.priority ? await tryIssueField(issueNumber, "Priority", opts.priority) : null;
  const effort = opts.effort ? await tryIssueField(issueNumber, "Effort", opts.effort) : null;
  return priority || effort ? { itemId: null, priority, effort } : null;
}

// A card reached through okffs's workflow has no item id here, so the issue
// number stands in for it.
const CLOUD_ITEM = /^cloud:(\d+)$/;

async function addIssueToBoardInCloud(
  issueNumber: number,
  opts: { priority?: string | null; effort?: string | null }
): Promise<BoardAddResult> {
  const wanted: Record<string, string> = {};
  if (opts.priority) wanted.Priority = opts.priority;
  if (opts.effort) wanted.Effort = opts.effort;

  let answers: Record<string, BoardFieldAnswer> = {};
  let unavailable: string | undefined;
  try {
    answers = (await setBoardFieldsInCloud(issueNumber, wanted, true)).fields;
  } catch (err) {
    if (!(err instanceof CloudUnavailableError)) throw err;
    unavailable = err.message;
  }
  const outcome = async (label: string): Promise<BoardFieldOutcome | null> => {
    if (!wanted[label]) return null;
    const answer = answers[label];
    return answer && !("orgField" in answer) ? answer : applyIssueField(issueNumber, label, wanted[label]);
  };
  return { itemId: unavailable ? null : `cloud:${issueNumber}`, unavailable, priority: await outcome("Priority"), effort: await outcome("Effort") };
}

/** Put a pull request's card on the board from a cloud session. Returns the lines to report. */
export async function boardPullRequestInCloud(prNumber: number, status: string | null): Promise<string[]> {
  const { fields } = await setBoardFieldsInCloud(prNumber, status ? { Status: status } : {}, true);
  const lines = ["Added the PR to the project board."];
  if (fields.Status && "applied" in fields.Status) lines.push(`Moved the card to "${status}".`);
  else if (fields.Status) lines.push(`⚠️ The card wasn't moved to "${status}": ${"skipped" in fields.Status ? fields.Status.skipped : "the Status field has no columns."}`);
  return lines;
}

// Add an issue to the configured board and set Priority/Effort. Throws if the add
// itself fails (caller catches into boardError). Field writes never throw.
// A Claude cloud session goes through okffs's workflow instead. When that isn't
// possible either, itemId is null and Priority/Effort are set on the issue itself
// (REST Issue Fields) (#373).
// Does NOT set the initial Status — that must run after any draft PR (see
// applyInitialStatus) so it wins GitHub's linked-PR "In Progress" promotion (#103).
export async function addIssueToBoard(
  issueNodeId: string,
  opts: { priority?: string | null; effort?: string | null },
  issueNumber: number
): Promise<BoardAddResult> {
  let itemId: string;
  try {
    itemId = await addIssueToProject(issueNodeId);
  } catch (err) {
    if (!(err instanceof CloudUnavailableError)) throw err;
    return addIssueToBoardInCloud(issueNumber, opts);
  }
  let priority: BoardFieldOutcome | null = null;
  let effort: BoardFieldOutcome | null = null;
  if (opts.priority || opts.effort) {
    const meta = await getProjectMetadata();
    if (opts.priority) {
      priority = await applyBoardSingleSelect("Priority", opts.priority, itemId, issueNodeId, meta);
    }
    if (opts.effort) {
      effort = await applyBoardSingleSelect("Effort", opts.effort, itemId, issueNodeId, meta);
    }
  }
  return { itemId, priority, effort };
}

// Pin the board Status to OKFFS_PROJECT_INITIAL_STATUS for a freshly-added item.
// No-op (returns nulls) when the env var is unset. Non-fatal: any miss is returned
// as `skipped` and warned to stderr. Call AFTER the draft PR so it wins the race
// with GitHub's linked-PR automation (#103).
export async function applyInitialStatus(itemId: string | null): Promise<InitialStatusResult> {
  if (!itemId) return { applied: null, skipped: null };
  if (!config.projectInitialStatus) return { applied: null, skipped: null };
  const wanted = config.projectInitialStatus;
  try {
    const cloud = itemId.match(CLOUD_ITEM);
    if (cloud) {
      const answer = (await setBoardFieldsInCloud(Number(cloud[1]), { Status: wanted }, true)).fields.Status;
      if (answer && "applied" in answer) return { applied: wanted, skipped: null };
      return { applied: null, skipped: answer && "skipped" in answer ? answer.skipped : "the board's Status field has no columns." };
    }
    const meta = await getProjectMetadata();
    const optionId = meta.statusFieldId ? meta.statusOptions.get(wanted) : undefined;
    if (meta.statusFieldId && optionId) {
      await setProjectFieldValue(itemId, meta.statusFieldId, optionId);
      return { applied: wanted, skipped: null };
    }
    const skipped = !meta.statusFieldId
      ? "the board has no Status field."
      : `no matching Status option. Board Status options: ${[...meta.statusOptions.keys()].join(", ")}.`;
    console.warn(`[okffs] initial status "${wanted}" not set: ${skipped}`);
    return { applied: null, skipped };
  } catch (err) {
    const skipped = `Status write failed — ${err instanceof Error ? err.message : String(err)}`;
    console.warn(`[okffs] initial status "${wanted}" not set: ${skipped}`);
    return { applied: null, skipped };
  }
}

// Render board outcome lines for a tool response — shared by all three creators so
// applied fields and every skip read identically. `indent` prefixes each line
// (batch tools nest board lines under their per-issue entry).
export function renderBoardLines(args: {
  addedToBoard: boolean;
  boardUnavailable?: string; // cloud session: why no card was placed; fields may be set on the issue
  boardError: string | null;
  requestedPriority?: string | null;
  priority: BoardFieldOutcome | null;
  requestedEffort?: string | null;
  effort: BoardFieldOutcome | null;
  requestedStatus?: string | null;
  initialStatus: InitialStatusResult | null;
  indent?: string;
}): string[] {
  const ind = args.indent ?? "";
  const lines: string[] = [];

  if (args.addedToBoard || args.boardUnavailable || args.priority || args.effort) {
    const bits = [
      args.priority && "applied" in args.priority ? `priority: ${args.priority.applied}` : null,
      args.effort && "applied" in args.effort ? `effort: ${args.effort.applied}` : null,
      args.initialStatus?.applied ? `status: ${args.initialStatus.applied}` : null,
    ].filter(Boolean);
    if (args.addedToBoard) {
      lines.push(`${ind}Board: added to the project${bits.length ? ` (${bits.join(", ")})` : ""}`);
    } else {
      if (args.boardUnavailable) lines.push(`${ind}Board: skipped — ${args.boardUnavailable}`);
      if (bits.length) lines.push(`${ind}Set on the issue: ${bits.join(", ")}`);
    }

    // Surface any requested-but-not-applied field so an enabled board step is
    // never silently dropped (the issue is still created fine) — see #146.
    const skips = [
      args.priority && "skipped" in args.priority ? `Priority "${args.requestedPriority}" not set — ${args.priority.skipped}` : null,
      args.effort && "skipped" in args.effort ? `Effort "${args.requestedEffort}" not set — ${args.effort.skipped}` : null,
      args.initialStatus?.skipped ? `Initial status "${args.requestedStatus}" not set — ${args.initialStatus.skipped}` : null,
    ].filter(Boolean);
    for (const s of skips) lines.push(`${ind}  ⚠ ${s}`);
  } else if (args.boardError) {
    // Auto-add was enabled but the add itself failed. Surface it (not just the
    // server log) so an empty board doesn't look like success — see #101.
    lines.push(
      `${ind}Board: NOT added — auto-add is on but failed. The issue itself was created fine.`,
      `${ind}  ${args.boardError}`
    );
  }

  return lines;
}
