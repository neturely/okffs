// Create an issue's branch and record it on the issue. Shared by create_issue,
// create_issues_from_list and plan. By this point the issue already exists, so a
// failure is returned rather than thrown: an error would hide the created issue
// and a retry would duplicate it (#374).
import { createBranch, updateIssueBody, summarizeGitHubError } from "./github.js";

export async function createIssueBranch(
  issueNumber: number,
  branchName: string,
  baseSha: string,
  issueBody: string
): Promise<{ body: string; error: string | null }> {
  try {
    await createBranch(branchName, baseSha);
  } catch (err) {
    const error = summarizeGitHubError(err);
    console.warn(`[okffs] Failed to create branch ${branchName}:`, error);
    return { body: issueBody, error };
  }
  const body = `${issueBody}\n\n**Branch:** \`${branchName}\``;
  await updateIssueBody(issueNumber, body);
  return { body, error: null };
}

export function branchFailedNote(issueNumber: number, branchName: string, baseBranch: string, error: string): string {
  return (
    `⚠ Branch \`${branchName}\` was not created — ${error}. Issue #${issueNumber} exists, so don't create it again. ` +
    `Create the branch with \`git push origin origin/${baseBranch}:refs/heads/${branchName}\`; commit_and_update links it to the issue on first use.`
  );
}
