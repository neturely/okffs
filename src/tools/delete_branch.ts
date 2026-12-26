import { z } from "zod";
import { addIssueComment, deleteBranch, closeIssue, closeOpenPullRequestsForBranch, owner, repo } from "../github.js";
import { branchNotDeletedNote, isCloudSession } from "../cloud.js";

export const name = "delete_branch";

export const description =
  "Delete a branch and close its matching GitHub issue. Destructive — requires confirmed: true.";

export const inputSchema = z.object({
  branch_name: z.string().describe("The branch name to delete (e.g. 42-add-hero-section)"),
  confirmed: z.boolean().optional().describe("Must be true to proceed with the destructive action"),
});

export async function handler(input: z.infer<typeof inputSchema>) {
  const issueNumber = parseInt(input.branch_name.split("-")[0], 10);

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
  if (isCloudSession() && !(await deleteBranch(input.branch_name))) {
    const note = branchNotDeletedNote(owner!, repo!, input.branch_name, await closeOpenPullRequestsForBranch(input.branch_name));
    await addIssueComment(issueNumber, `Issue closed via okffs. ${note}`);
    await closeIssue(issueNumber);
    return { content: [{ type: "text" as const, text: `Issue #${issueNumber} closed.\n⚠️ ${note}` }] };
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
