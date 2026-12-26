import { z } from "zod";
import { getIssue, addIssueComment, closeIssue, deleteBranch, deleteBranchInCloud, extractBranchFromBody } from "../github.js";
import { isCloudSession, localFallback } from "../cloud.js";

export const name = "delete_issue";

export const description =
  "Close a GitHub issue and delete its matching branch. Destructive — requires confirmed: true.";

export const inputSchema = z.object({
  issue_number: z.number().int().positive().describe("The issue number to close and whose branch to delete"),
  confirmed: z.boolean().optional().describe("Must be true to proceed with the destructive action"),
});

export async function handler(input: z.infer<typeof inputSchema>) {
  const issue = await getIssue(input.issue_number);
  const branchName = extractBranchFromBody(issue.body);

  if (!input.confirmed) {
    const branchNote = branchName ? `and delete branch \`${branchName}\`` : "(no branch found in issue body)";
    return {
      content: [{
        type: "text" as const,
        text: `⚠️  This will close issue #${input.issue_number} ${branchNote}.\nRe-call delete_issue with confirmed: true to proceed.`,
      }],
    };
  }

  // The comment always goes first. A cloud session may still refuse the deletion
  // (#373), so there it says what okffs is doing, not that it is done.
  const cloud = isCloudSession();
  if (branchName) {
    await addIssueComment(
      input.issue_number,
      cloud ? `Closing this issue and deleting branch \`${branchName}\` via okffs.` : `Issue closed and branch \`${branchName}\` deleted via okffs.`
    );
  }
  const note = branchName && cloud ? await deleteBranchInCloud(branchName) : null;
  if (note) {
    await addIssueComment(input.issue_number, note);
    await closeIssue(input.issue_number);
    const fallback = localFallback("delete_issue", { issue_number: input.issue_number, confirmed: true });
    return { content: [{ type: "text" as const, text: `Issue #${input.issue_number} closed.\n⚠️ ${note}\n${fallback}` }] };
  }

  await closeIssue(input.issue_number);
  if (branchName && !cloud) {
    await deleteBranch(branchName);
  }

  // No changelog fragment here: deleting an issue is cleanup, not a functionality
  // change. create_pull_request is the single source of auto-changelog fragments
  // (matches close_issue's behaviour) — #160.

  const lines = [`Issue #${input.issue_number} closed.`];
  if (branchName) lines.push(`Branch \`${branchName}\` deleted.`);

  return {
    content: [{ type: "text" as const, text: lines.join("\n") }],
  };
}
