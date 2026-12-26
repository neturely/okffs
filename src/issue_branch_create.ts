// Create an issue's branch and record it on the issue. Shared by create_issue,
// create_issues_from_list and plan. By this point the issue already exists, so a
// failure is returned rather than thrown: an error would hide the created issue
// and a retry would duplicate it (#374).
import { createBranch, updateIssueBody, summarizeGitHubError } from "./github.js";

export interface IssueBranchOutcome {
  /** The issue's body, with the **Branch:** line once the branch exists. */
  body: string;
  created: boolean;
  /** What went wrong, for the tool result. */
  note: string | null;
}

export async function createIssueBranch(
  issueNumber: number,
  branchName: string,
  base: { branch: string; sha: string },
  issueBody: string
): Promise<IssueBranchOutcome> {
  const exists = `Issue #${issueNumber} exists, so don't create it again.`;
  try {
    await createBranch(branchName, base.sha);
  } catch (err) {
    const error = summarizeGitHubError(err);
    console.warn(`[okffs] Failed to create branch ${branchName}:`, error);
    return {
      body: issueBody,
      created: false,
      note:
        `⚠ Branch \`${branchName}\` was not created — ${error}. ${exists} ` +
        `Create the branch with \`git push origin origin/${base.branch}:refs/heads/${branchName}\`; commit_and_update links it to the issue on first use.`,
    };
  }
  const body = `${issueBody}\n\n**Branch:** \`${branchName}\``;
  try {
    await updateIssueBody(issueNumber, body);
  } catch (err) {
    const error = summarizeGitHubError(err);
    console.warn(`[okffs] Failed to record ${branchName} on #${issueNumber}:`, error);
    return {
      body,
      created: true,
      note: `Branch: \`${branchName}\`\n⚠ The branch was created, but not written on the issue — ${error}. ${exists} commit_and_update links the branch on first use.`,
    };
  }
  return { body, created: true, note: null };
}
