import { z } from "zod";
import { addIssueComment, deleteBranch, deleteBranchInCloud, closeIssue, owner, repo } from "../github.js";
import { isCloudSession, localFallback, notAnIssueBranchNote } from "../cloud.js";
import { keptBranches } from "../cloud_workflow.js";
import { config } from "../config.js";

export const name = "delete_branch";

export const description =
  "Delete a branch and close its matching GitHub issue. Destructive — requires confirmed: true.";

export const inputSchema = z.object({
  branch_name: z.string().describe("The branch name to delete (e.g. 42-add-hero-section)"),
  confirmed: z.boolean().optional().describe("Must be true to proceed with the destructive action"),
});

export async function handler(input: z.infer<typeof inputSchema>) {
  const issueNumber = parseInt(input.branch_name.split("-")[0], 10);

  if (Number.isNaN(issueNumber)) {
    return {
      content: [{
        type: "text" as const,
        text: notAnIssueBranchNote(owner!, repo!, input.branch_name, keptBranches(config.baseBranch, config.protectedBranch)),
      }],
    };
  }

  if (!input.confirmed) {
    return {
      content: [{
        type: "text" as const,
        text: `⚠️  This will delete branch \`${input.branch_name}\` and close issue #${issueNumber}.\nRe-call delete_branch with confirmed: true to proceed.`,
      }],
    };
  }

  // A cloud session may refuse the deletion (#373), so there try it before
  // writing it down. Elsewhere the comment still goes first.
  const note = isCloudSession() ? await deleteBranchInCloud(input.branch_name) : null;
  if (note) {
    await addIssueComment(issueNumber, `Issue closed via okffs. ${note}`);
    await closeIssue(issueNumber);
    const fallback = localFallback("delete_branch", { branch_name: input.branch_name, confirmed: true });
    return { content: [{ type: "text" as const, text: `Issue #${issueNumber} closed.\n⚠️ ${note}\n${fallback}` }] };
  }

  await addIssueComment(
    issueNumber,
    `Branch \`${input.branch_name}\` was deleted. No working branch remains for this issue. Issue closed via okffs.`
  );
  if (!isCloudSession()) await deleteBranch(input.branch_name);
  await closeIssue(issueNumber);

  // No changelog fragment here: deleting a branch is cleanup, not a functionality
  // change. create_pull_request is the single source of auto-changelog fragments
  // (matches close_issue's behaviour) — #160.

  return {
    content: [{
      type: "text" as const,
      text: `Branch \`${input.branch_name}\` deleted.\nIssue #${issueNumber} closed.`,
    }],
  };
}
