import { z } from "zod";
import { getLatestMergedPullRequestForBranch, getPullRequest, getReleaseByTag, getRepoDefaultBranch } from "../github.js";
import { planTags, applyTags } from "../release_tagging.js";
import { renderTagPreview } from "../tagging.js";
import { isCloudSession, localFallback } from "../cloud.js";
import { config } from "../config.js";

export const name = "tag_release";

export const description =
  "Tag a release that is ALREADY merged into the protected branch (e.g. main) and create its GitHub Release. It does nothing else: it never opens, updates or merges a pull request and never requests a review, so it is safe when the base branch already has newer work. " +
  "Use this instead of promote_branch when the only thing left to do is the tag, and instead of raw `git tag` / `gh release create`. " +
  "By default it takes the latest merged promotion (OKFFS_BASE_BRANCH → OKFFS_PROTECTED_BRANCH); pass pr_number for an older one, or for any other pull request merged into that branch. " +
  "The tag (v1.2.0, or finance-1.2.0 per app whose version changed) goes on that pull request's merge commit. " +
  "Two-step: call once to preview, then re-call with the preview's pr_number and confirmed: true. A tag often starts a publish that can't be undone, so show the user the preview and confirm only after they agree, unless they already asked for this exact release to be tagged or set OKFFS_TAG_RELEASE=true.";

export const inputSchema = z.object({
  pr_number: z
    .number()
    .int()
    .positive()
    .optional()
    .describe("The merged pull request that carried the release into the protected branch. Defaults to the latest merged promotion. Required with confirmed: true."),
  confirmed: z.boolean().optional().describe("Must be true to create the tag and release (otherwise previews). Needs pr_number."),
});

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });

export async function handler(input: z.infer<typeof inputSchema>) {
  const target = config.protectedBranch ?? (await getRepoDefaultBranch());

  let pr: { number: number; html_url: string; merge_commit_sha: string | null };
  if (input.pr_number) {
    const detail = await getPullRequest(input.pr_number).catch((err: unknown) => {
      if (err instanceof Error && /^GitHub API error 404/.test(err.message)) return null;
      throw err;
    });
    if (!detail) return text(`There is no pull request #${input.pr_number} in this repo. pr_number takes a pull request's number, not an issue's.`);
    if (!detail.merged) return text(`PR #${detail.number} isn't merged, so there is no release to tag: ${detail.html_url}`);
    if (detail.base.ref !== target) {
      return text(`PR #${detail.number} was merged into \`${detail.base.ref}\`, not into \`${target}\`, so okffs won't tag it. Releases are tagged on \`${target}\`.`);
    }
    pr = detail;
  } else {
    const head = config.baseBranch;
    if (!head || head === target) {
      return text(`okffs can't tell which pull request carried the release into \`${target}\`. Pass its number as pr_number.`);
    }
    const latest = await getLatestMergedPullRequestForBranch(head, target);
    if (!latest) return text(`No merged pull request from \`${head}\` into \`${target}\` was found. Pass pr_number if another pull request carried the release.`);
    pr = latest;
  }
  if (!pr.merge_commit_sha) return text(`GitHub gives no merge commit for PR #${pr.number}, so okffs can't tag it: ${pr.html_url}`);

  const plan = await planTags(pr.number, pr.merge_commit_sha, target, { allowMovedTip: true });
  const missingReleases: string[] = [];
  for (const d of plan.decisions) {
    if (d.action === "already" && !(await getReleaseByTag(d.tag))) missingReleases.push(d.tag);
  }
  const preview = renderTagPreview({
    prNumber: pr.number,
    prUrl: pr.html_url,
    target,
    mergeCommitSha: plan.mergeCommitSha,
    protectedTipSha: plan.protectedTipSha,
    decisions: plan.decisions,
    missingReleases,
    cloud: isCloudSession(),
  });
  // Confirming needs the previewed PR's number: "the latest" can change in between.
  if (!preview.actionable || !input.confirmed || !input.pr_number) return text(preview.text);

  const report = await applyTags(plan, () => localFallback(name, { pr_number: pr.number, confirmed: true }));
  return text(report ?? preview.text);
}
