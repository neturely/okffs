// Post-merge release tagging (#310). Pure — no imports — so the "should this
// merged promotion be tagged, and with what?" decision is unit-testable.
//
// okffs never merges the protected branch itself (that is the user's gate, or
// #311's explicit opt-in), so the tag can only land AFTER the promotion PR is
// merged: a promote_branch re-run finds the latest merged head→base PR, probes
// each app's version at the merge commit and at its first parent, and tags
// exactly the apps whose version changed in that promotion. The checks below
// are correctness stops, not consent prompts — OKFFS_TAG_RELEASE=true is the
// consent, and a moved tip or a mismatched tag must never be tagged blindly.

export interface AppVersionProbe {
  /** App name (null = single-site). */
  name: string | null;
  /** "v" or "{app}-". */
  tagPrefix: string;
  /** Version at the merge commit, or null when the app has no version file there. */
  versionAtMerge: string | null;
  /** Version at the merge commit's first parent (the tip before the merge), or null. */
  versionAtParent: string | null;
}

export interface TagContext {
  mergeCommitSha: string;
  protectedTipSha: string;
  /** Existing tags (name → sha) for the candidate tag names. */
  existingTags: Map<string, string>;
  /** tag_release only (#443): the user confirms the exact commit, so a moved tip doesn't stop it. */
  allowMovedTip?: boolean;
}

export type TagDecision =
  | { action: "tag"; tag: string; sha: string; app: string | null }
  | { action: "already"; tag: string; app: string | null }
  | { action: "skip"; tag: string | null; app: string | null; reason: string; silent: boolean };

/** Parse a version out of a package.json text or a VERSION file text. */
export function versionFromFiles(files: { packageJson?: string | null; versionFile?: string | null }): string | null {
  // A package.json, once present, is the source of truth — a malformed one
  // yields no version rather than silently falling back to VERSION, matching
  // readVersionSource (which errors) so tagging can't diverge from prepare_release.
  if (files.packageJson) {
    try {
      const v = JSON.parse(files.packageJson).version;
      return typeof v === "string" && /^\d+\.\d+\.\d+/.test(v) ? v : null;
    } catch {
      return null;
    }
  }
  if (files.versionFile) {
    const v = files.versionFile.trim();
    if (/^\d+\.\d+\.\d+$/.test(v)) return v;
  }
  return null;
}

export function decideTags(probes: AppVersionProbe[], ctx: TagContext): TagDecision[] {
  return probes.map((p) => {
    const label = p.name ?? "release";
    if (!p.versionAtMerge) {
      return { action: "skip", tag: null, app: p.name, reason: `${label}: no version file at the merge commit.`, silent: true };
    }
    const tag = `${p.tagPrefix}${p.versionAtMerge}`;
    if (p.versionAtParent === p.versionAtMerge) {
      return { action: "skip", tag, app: p.name, reason: `${label}: version ${p.versionAtMerge} unchanged by this promotion.`, silent: true };
    }
    const existing = ctx.existingTags.get(tag);
    if (existing === ctx.mergeCommitSha) {
      return { action: "already", tag, app: p.name };
    }
    if (existing) {
      return { action: "skip", tag, app: p.name, reason: `${tag} already exists on ${existing.slice(0, 7)}, not on the merge commit ${ctx.mergeCommitSha.slice(0, 7)} — leaving it alone; move it by hand if that is intended.`, silent: false };
    }
    if (!ctx.allowMovedTip && ctx.protectedTipSha !== ctx.mergeCommitSha) {
      return { action: "skip", tag, app: p.name, reason: `${tag} not created — the target branch tip (${ctx.protectedTipSha.slice(0, 7)}) has moved past the promotion's merge commit (${ctx.mergeCommitSha.slice(0, 7)}). Use tag_release if you still want that commit tagged.`, silent: false };
    }
    return { action: "tag", tag, sha: ctx.mergeCommitSha, app: p.name };
  });
}

/** Human report for the promote_branch notes — null when there is nothing worth saying. */
export function renderTagReport(prNumber: number, decisions: TagDecision[], failures: Array<{ tag: string; error: string }> = []): string | null {
  const lines: string[] = [];
  for (const d of decisions) {
    if (d.action === "tag") {
      const failed = failures.find((f) => f.tag === d.tag);
      lines.push(failed ? `⚠️ Could not create tag ${d.tag}: ${failed.error}` : `🏷️ Tagged ${d.tag} at ${d.sha.slice(0, 7)} (promotion PR #${prNumber} merged)${d.app ? ` — make sure your release workflow triggers on \`${d.tag.split("-")[0]}-*\` tags, not only \`v*\`` : " — CI publishes on the tag"}.`);
    } else if (d.action === "already") {
      lines.push(`🏷️ ${d.tag} already points at PR #${prNumber}'s merge commit — nothing to do.`);
    } else if (!d.silent) {
      lines.push(`⚠️ ${d.reason}`);
    }
  }
  return lines.length > 0 ? lines.join("\n") : null;
}

/** tag_release's preview, or why there is nothing to do (#443). `missingReleases`: existing tags without a GitHub Release. */
export function renderTagPreview(input: {
  prNumber: number;
  prUrl: string;
  target: string;
  mergeCommitSha: string;
  protectedTipSha: string;
  decisions: TagDecision[];
  missingReleases: string[];
  cloud: boolean;
}): { actionable: boolean; text: string } {
  const { prNumber, decisions, missingReleases } = input;
  const sha = input.mergeCommitSha.slice(0, 7);
  const todo: string[] = [];
  const rest: string[] = [];
  for (const d of decisions) {
    if (d.action === "tag") todo.push(`- Create tag \`${d.tag}\` on ${sha}, and its GitHub Release if there is none`);
    else if (d.action === "skip") rest.push(`- ${d.reason}`);
    else if (missingReleases.includes(d.tag)) todo.push(`- Create the missing GitHub Release for \`${d.tag}\` (the tag is already on ${sha})`);
    else rest.push(`- \`${d.tag}\` is already tagged on ${sha} and has a GitHub Release.`);
  }
  const from = `PR #${prNumber}, merged into \`${input.target}\` as ${sha}: ${input.prUrl}`;
  if (todo.length === 0) {
    return {
      actionable: false,
      text: `Nothing to tag for ${from}\n${rest.join("\n")}\n\nIf another pull request carried the release, pass its number as pr_number.`,
    };
  }
  const lines = [`Release tagging preview for ${from}`, ...todo, ...rest];
  if (input.protectedTipSha !== input.mergeCommitSha) {
    lines.push("", `ℹ️ \`${input.target}\` has moved on to ${input.protectedTipSha.slice(0, 7)} since. The tag still goes on ${sha}, the commit this pull request produced.`);
  }
  if (decisions.some((d) => d.action === "tag")) {
    lines.push(
      "",
      input.cloud
        ? "⚠️ GitHub doesn't start other workflows for a tag made from a cloud session. If this repo publishes when a tag is pushed, start that workflow by hand afterwards."
        : "⚠️ If this repo publishes when a tag is pushed, creating the tag starts that, and it usually can't be undone."
    );
  }
  lines.push("", `Nothing has been created yet. Once the user agrees, re-call tag_release with pr_number: ${prNumber} and confirmed: true.`);
  return { actionable: true, text: lines.join("\n") };
}
