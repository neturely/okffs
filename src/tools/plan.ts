import { z } from "zod";
import {
  createIssue,
  updateIssueBody,
  getDefaultBranch,
  getRef,
  buildBranchName,
  createDraftPullRequest,
  summarizeGitHubError,
} from "../github.js";
import { config } from "../config.js";
import { issueAppFor } from "../multisite.js";
import { isEpicType, epicNoBranchNote } from "../epic.js";
import { git, currentBranch } from "../git.js";
import {
  boardAutoAddEnabled,
  addIssueToBoard,
  setFieldsWithoutBoard,
  applyInitialStatus,
  renderBoardLines,
  type BoardAddResult,
  type InitialStatusResult,
  type BoardFieldOutcome,
} from "../board.js";
import { createIssueBranch, branchFailedNote } from "../issue_branch_create.js";
import { applyIssueType } from "../issue_types.js";
import { resolveIssueBody } from "../issue_body.js";

export const name = "plan";

export const description =
  "Plan a piece of work and create all the resulting GitHub issues (with branches, draft PRs when OKFFS_AUTO_PR=true, and board placement when OKFFS_PROJECT_AUTO_ADD=true) in one shot. Given a free-text description of the work, break it down yourself into a structured list of issues — each with a title, description, inferred labels, an inferred priority/effort where you can judge it, an inferred native GitHub Issue Type (Task/Bug/Feature/… — commonly Epic for the overall effort and Task/Story/Feature/Bug for its children), and any relationships between them — and pass that breakdown as the tasks array. Infer labels from GitHub's defaults: bug, documentation, duplicate, enhancement, good first issue, help wanted, invalid, question, wontfix. Express dependencies via per-task relationships, referencing other tasks by their 1-based position in the list. Two-step confirmation: call once to preview the plan, then re-call with confirmed: true to create everything.";

const relationshipSchema = z.object({
  type: z
    .enum(["blocked_by", "blocking", "parent"])
    .describe(
      "blocked_by: this task is blocked by the target. blocking: this task is blocking the target. parent: the target is the parent of this task."
    ),
  target: z
    .number()
    .int()
    .positive()
    .describe("1-based index of the related task within this same tasks list"),
});

const taskSchema = z.object({
  title: z.string().describe("Issue title"),
  // `body` is the canonical name (#282); the per-task `description` alias was
  // removed in #297, and `body` is required in the schema so a missing one
  // fails validation up front (PR #300 review). Note the top-level
  // `description` input (the free-text work description) is a different field
  // and is unaffected.
  body: z.string().describe("Issue body"),
  assignees: z.array(z.string()).optional().describe("GitHub usernames to assign"),
  labels: z.array(z.string()).optional().describe("Labels to apply to this issue"),
  app: z.string().optional().describe("Optional multisite app this issue belongs to (one of OKFFS_APPS, e.g. finance) — adds the app label and uses the app as the branch identifier unless OKFFS_IDENTIFIER is set explicitly. Defaults to the session's OKFFS_APP; single-site repos never need it."),
  milestone: z.number().int().optional().describe("Milestone number to assign"),
  priority: z.string().optional().describe(
    "Optional Project board Priority (e.g. Urgent, High, Medium, Low). Only applied when OKFFS_PROJECT_AUTO_ADD=true; falls back to OKFFS_DEFAULT_PRIORITY when omitted."
  ),
  effort: z.string().optional().describe(
    "Optional Project board Effort (e.g. High, Medium, Low). Only applied when OKFFS_PROJECT_AUTO_ADD=true; falls back to OKFFS_DEFAULT_EFFORT when omitted."
  ),
  type: z.string().optional().describe(
    "Optional native GitHub Issue Type (e.g. Task, Bug, Feature, Epic, Story) — matched against the org's enabled Issue Types. Skipped cleanly when unavailable; falls back to OKFFS_DEFAULT_TYPE when omitted."
  ),
  relationships: z
    .array(relationshipSchema)
    .optional()
    .describe("Relationships to other tasks in this list, referenced by 1-based index"),
});

export const inputSchema = z.object({
  description: z
    .string()
    .describe("Free-text description of the work to plan and break down into issues"),
  tasks: z
    .array(taskSchema)
    .min(1)
    .describe("The issue breakdown you generated from the description"),
  confirmed: z.boolean().optional().describe("Must be true to proceed with creation"),
});

const RELATIONSHIP_LABELS: Record<string, string> = {
  blocked_by: "Blocked by",
  blocking: "Blocking",
  parent: "Parent:",
};

export async function handler(input: z.infer<typeof inputSchema>) {
  // Resolve each task's body up front (#282) so a bad task errors at preview
  // time, before anything is created.
  const bodyErrors: string[] = [];
  const taskBodies: string[] = [];
  input.tasks.forEach((t, i) => {
    const res = resolveIssueBody(t, `plan task ${i + 1}`);
    if (!res.ok) {
      bodyErrors.push(res.error);
      taskBodies.push("");
    } else {
      taskBodies.push(res.body);
    }
  });
  if (bodyErrors.length > 0) {
    return { content: [{ type: "text" as const, text: bodyErrors.join("\n") }] };
  }

  if (!input.confirmed) {
    const preview = input.tasks
      .map((t, i) => {
        const labels = t.labels?.length ? ` [${t.labels.join(", ")}]` : "";
        const rels =
          t.relationships?.length
            ? "\n" +
              t.relationships
                .map((r) => `     ↳ ${RELATIONSHIP_LABELS[r.type]} task ${r.target}`)
                .join("\n")
            : "";
        return `${i + 1}. ${t.title}${labels}${rels}`;
      })
      .join("\n");

    return {
      content: [
        {
          type: "text" as const,
          text:
            `Plan for: ${input.description}\n\n` +
            `About to create ${input.tasks.length} issue(s):\n\n${preview}\n\n` +
            `Re-call plan with confirmed: true to create them.`,
        },
      ],
    };
  }

  const defaultBranch = await getDefaultBranch();
  const ref = await getRef(defaultBranch);

  // First pass: create every issue and its branch so we have real issue numbers
  // before wiring up relationships (which reference tasks by list index).
  const created: Array<{
    number: number;
    html_url: string;
    branchName: string | null;
    branchNote: string;
    body: string;
    relationships: z.infer<typeof relationshipSchema>[];
    resolvedPriority?: string | null;
    resolvedEffort?: string | null;
    resolvedType?: string | null;
    boardAdd: BoardAddResult | null;
    boardError: string | null;
    initialStatus: InitialStatusResult | null;
    typeOutcome: BoardFieldOutcome | null;
  }> = [];

  // Multisite (#309): validate every per-task `app` before creating anything.
  for (const [i, t] of input.tasks.entries()) {
    const check = issueAppFor(t.app);
    if (check.error) return { content: [{ type: "text" as const, text: `Task ${i + 1} ("${t.title}"): ${check.error}` }] };
  }

  for (const [taskIndex, task] of input.tasks.entries()) {
    const taskBody = taskBodies[taskIndex];
    const resolvedAssignees = task.assignees ?? config.defaultAssignees;
    const taskApp = issueAppFor(task.app); // validated up front, before any creation
    const resolvedLabels = [...new Set([...(task.labels ?? []), ...config.defaultLabels, ...(taskApp.label ? [taskApp.label] : [])])];
    const resolvedPriority = task.priority ?? config.defaultPriority;
    const resolvedEffort = task.effort ?? config.defaultEffort;
    const resolvedType = task.type ?? config.defaultType;

    const issue = await createIssue(
      task.title,
      taskBody,
      resolvedAssignees,
      resolvedLabels,
      task.milestone
    );
    // Epics get no branch / **Branch:** line / draft PR (#323).
    let branchName: string | null = isEpicType(resolvedType) ? null : buildBranchName(issue.number, task.title, taskApp.identifier);
    let branchNote = branchName ? `Branch: \`${branchName}\`` : `Branch: ${epicNoBranchNote()}`;
    let body = taskBody;
    if (branchName) {
      const outcome = await createIssueBranch(issue.number, branchName, ref.object.sha, taskBody);
      body = outcome.body;
      if (outcome.error) {
        branchNote = branchFailedNote(issue.number, branchName, defaultBranch, outcome.error);
        branchName = null; // nothing to push to or open a draft PR from
      }
    }

    // Native Issue Type — non-fatal per task, surfaced in the result below.
    let typeOutcome: BoardFieldOutcome | null = null;
    if (resolvedType) {
      typeOutcome = await applyIssueType(issue.number, resolvedType);
    }

    // Add to the board + set Priority/Effort now; the initial Status is applied
    // in a later pass, after any draft PR, so it wins GitHub's linked-PR
    // "In Progress" promotion (#103). Non-fatal and surfaced per issue (#144).
    let boardAdd: BoardAddResult | null = null;
    let boardError: string | null = null;
    if (boardAutoAddEnabled()) {
      try {
        boardAdd = await addIssueToBoard(issue.node_id, { priority: resolvedPriority, effort: resolvedEffort }, issue.number);
      } catch (err) {
        boardError = err instanceof Error ? err.message : String(err);
        console.warn(`[okffs] Failed to add #${issue.number} to project board:`, boardError);
      }
    } else {
      boardAdd = await setFieldsWithoutBoard(issue.number, { priority: resolvedPriority, effort: resolvedEffort });
    }

    created.push({
      number: issue.number,
      html_url: issue.html_url,
      branchName,
      branchNote,
      body,
      relationships: task.relationships ?? [],
      resolvedPriority,
      resolvedEffort,
      resolvedType,
      boardAdd,
      boardError,
      initialStatus: null,
      typeOutcome,
    });
  }

  // Second pass: resolve relationship targets (1-based task indices) to issue
  // numbers and append a Relationships section to the relevant issue bodies.
  for (let i = 0; i < created.length; i++) {
    const entry = created[i];
    const lines = entry.relationships
      .filter((r) => r.target >= 1 && r.target <= created.length && r.target !== i + 1)
      .map((r) => `- ${RELATIONSHIP_LABELS[r.type]} #${created[r.target - 1].number}`);

    if (lines.length === 0) continue;

    const newBody = `${entry.body}\n\n## Relationships\n${lines.join("\n")}`;
    await updateIssueBody(entry.number, newBody);
  }

  // Optionally open a draft PR per branch. Mirrors create_issue: push an empty
  // init commit so the branch diverges from base, then open the draft PR.
  const draftPRs: Record<number, string> = {};
  const draftPRErrors: Record<number, string> = {};
  if (config.autoPR) {
    const previousBranch = currentBranch();
    try {
      git(["fetch", "origin"]);
      for (const entry of created) {
        if (!entry.branchName) continue; // epic — nothing to diverge
        try {
          git(["checkout", entry.branchName]);
          git(["commit", "--allow-empty", "-m", `chore: init branch for #${entry.number}`]);
          git(["push", "origin", entry.branchName]);
        } catch (err) {
          console.warn(
            `[okffs] Failed to push init commit for #${entry.number}:`,
            err instanceof Error ? err.message : err
          );
        }
      }
    } finally {
      if (previousBranch && !created.some((e) => e.branchName === previousBranch)) {
        try {
          git(["checkout", previousBranch]);
        } catch (err) {
          console.warn(
            "[okffs] Failed to restore branch:",
            err instanceof Error ? err.message : err
          );
        }
      }
    }

    for (const [i, entry] of created.entries()) {
      if (!entry.branchName) continue; // epic — no draft PR
      try {
        const pr = await createDraftPullRequest(
          `WIP: #${entry.number} - ${input.tasks[i].title}`,
          `Closes #${entry.number}`,
          entry.branchName,
          defaultBranch
        );
        draftPRs[entry.number] = pr.html_url;
      } catch (err) {
        // Surface the per-issue failure as data in the response — never only to
        // stderr — so a bulk run can't look like a silent partial success when a
        // draft PR wasn't created (the #146 convention, applied to the bulk path
        // like create_issue's single path — #247 review).
        draftPRErrors[entry.number] = summarizeGitHubError(err);
        console.warn(
          `[okffs] Failed to create draft PR for #${entry.number}:`,
          draftPRErrors[entry.number]
        );
      }
    }
  }

  // Apply the initial board Status now — after any draft PR — so it wins the
  // linked-PR "In Progress" promotion, matching create_issue's ordering (#103).
  for (const entry of created) {
    if (entry.boardAdd) {
      entry.initialStatus = await applyInitialStatus(entry.boardAdd.itemId);
    }
  }

  const results = created.map((entry, i) => {
    const lines = [
      `#${entry.number} — ${input.tasks[i].title}`,
      `  ${entry.branchNote}`,
      `  ${entry.html_url}`,
    ];
    if (draftPRs[entry.number]) {
      lines.push(`  Draft PR: ${draftPRs[entry.number]}`);
    } else if (draftPRErrors[entry.number]) {
      lines.push(
        `  ⚠ Auto-PR failed — ${draftPRErrors[entry.number]}`,
        `    (Non-fatal: the issue + branch exist. create_pull_request backfills the draft PR later.)`
      );
    }
    lines.push(
      ...renderBoardLines({
        addedToBoard: Boolean(entry.boardAdd?.itemId),
        boardUnavailable: entry.boardAdd?.unavailable,
        boardError: entry.boardError,
        requestedPriority: entry.resolvedPriority,
        priority: entry.boardAdd?.priority ?? null,
        requestedEffort: entry.resolvedEffort,
        effort: entry.boardAdd?.effort ?? null,
        requestedStatus: config.projectInitialStatus,
        initialStatus: entry.initialStatus,
        indent: "  ",
      })
    );
    if (entry.typeOutcome) {
      lines.push(
        "applied" in entry.typeOutcome
          ? `  Type: ${entry.typeOutcome.applied}`
          : `  ⚠ Type "${entry.resolvedType}" not set — ${entry.typeOutcome.skipped}`
      );
    }
    return lines.join("\n");
  });

  return {
    content: [
      {
        type: "text" as const,
        text:
          `Created ${results.length} issue(s) from the plan:\n\n${results.join("\n\n")}`,
      },
    ],
  };
}
