// Every okffs tool, shared by the MCP server and `okffs call`.
import * as createIssue from "./tools/create_issue.js";
import * as listIssues from "./tools/list_issues.js";
import * as closeIssue from "./tools/close_issue.js";
import * as deleteIssue from "./tools/delete_issue.js";
import * as deleteBranch from "./tools/delete_branch.js";
import * as getIssue from "./tools/get_issue.js";
import * as commentIssue from "./tools/comment_issue.js";
import * as createIssuesFromList from "./tools/create_issues_from_list.js";
import * as plan from "./tools/plan.js";
import * as linkIssues from "./tools/link_issues.js";
import * as createPullRequest from "./tools/create_pull_request.js";
import * as commitAndUpdate from "./tools/commit_and_update.js";
import * as listPrReviewComments from "./tools/list_pr_review_comments.js";
import * as replyToReviewComment from "./tools/reply_to_review_comment.js";
import * as resolveReviewThread from "./tools/resolve_review_thread.js";
import * as prepareRelease from "./tools/prepare_release.js";
import * as updateProjectStatus from "./tools/update_project_status.js";
import * as setIssueFields from "./tools/set_issue_fields.js";
import * as updateIssue from "./tools/update_issue.js";
import * as promoteBranch from "./tools/promote_branch.js";
import * as tagRelease from "./tools/tag_release.js";
import * as mergePullRequest from "./tools/merge_pull_request.js";
import * as getPrChecks from "./tools/get_pr_checks.js";
import * as fixIntoBase from "./tools/fix_into_base.js";
import * as configure from "./tools/configure.js";

export const tools = [createIssue, listIssues, closeIssue, deleteIssue, deleteBranch, getIssue, commentIssue, createIssuesFromList, plan, linkIssues, createPullRequest, commitAndUpdate, listPrReviewComments, replyToReviewComment, resolveReviewThread, prepareRelease, updateProjectStatus, setIssueFields, updateIssue, promoteBranch, tagRelease, mergePullRequest, fixIntoBase, getPrChecks, configure];
