// Tag merged releases and create their GitHub Releases (#310, #337). Shared by
// promote_branch's re-run and tag_release (#443). The decisions are pure and
// live in tagging.ts / release_notes.ts; this is the GitHub side.

import {
  createRelease,
  createTag,
  getCommitParentSha,
  getFileContentAtRef,
  getRef,
  getReleaseByTag,
  getTagSha,
} from "./github.js";
import { probeAppVersions, type AppVersionPair } from "./app_versions.js";
import { decideTags, renderTagReport, type AppVersionProbe, type TagDecision } from "./tagging.js";
import { extractChangelogSection, isLatestRelease, isPrereleaseVersion, releaseNotes, releaseTitle } from "./release_notes.js";
import { isCloudSession } from "./cloud.js";

export interface TagPlan {
  prNumber: number;
  mergeCommitSha: string;
  protectedTipSha: string;
  /** Each app's version at the merge commit (A) and at its first parent (B). */
  pairs: AppVersionPair[];
  /** Each app's version at the target branch's tip. */
  versionsAtTip: Map<string | null, string | null>;
  decisions: TagDecision[];
}

/** What tagging a merged PR's release(s) would do. Reads only. */
export async function planTags(
  prNumber: number,
  mergeCommitSha: string,
  target: string,
  opts: { allowMovedTip?: boolean } = {}
): Promise<TagPlan> {
  const [parentSha, tip] = await Promise.all([getCommitParentSha(mergeCommitSha), getRef(target)]);
  const protectedTipSha = tip.object.sha;
  const pairs = await probeAppVersions(mergeCommitSha, parentSha);
  const tipPairs = protectedTipSha === mergeCommitSha ? pairs : await probeAppVersions(protectedTipSha, null);
  const probes: AppVersionProbe[] = pairs.map((p) => ({
    name: p.name,
    tagPrefix: p.tagPrefix,
    versionAtMerge: p.versionAtA,
    versionAtParent: p.versionAtB,
  }));
  const candidates = probes.filter((p) => p.versionAtMerge).map((p) => `${p.tagPrefix}${p.versionAtMerge}`);
  const existingTags = new Map<string, string>();
  for (const tag of candidates) {
    const sha = await getTagSha(tag);
    if (sha) existingTags.set(tag, sha);
  }
  return {
    prNumber,
    mergeCommitSha,
    protectedTipSha,
    pairs,
    versionsAtTip: new Map(tipPairs.map((p) => [p.name, p.versionAtA])),
    decisions: decideTags(probes, { mergeCommitSha, protectedTipSha, existingTags, allowMovedTip: opts.allowMovedTip }),
  };
}

/** Create the planned tags and their GitHub Releases. Null when there is nothing worth saying. */
export async function applyTags(plan: TagPlan, fallback: () => string): Promise<string | null> {
  const { decisions, pairs, mergeCommitSha } = plan;
  const failures: Array<{ tag: string; error: string }> = [];
  for (const d of decisions) {
    if (d.action !== "tag") continue;
    try {
      await createTag(d.tag, d.sha);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`[okffs] Failed to create tag ${d.tag}:`, msg);
      failures.push({ tag: d.tag, error: msg });
    }
  }
  const report = renderTagReport(plan.prNumber, decisions, failures);

  // GitHub Release entry per tag (#337): for every tag that now points at the
  // merge commit (just created, or already there), create the Release when
  // none exists — notes from the app's CHANGELOG section at the merge commit.
  // Idempotent, so a CI that also creates one (like okffs's publish.yml,
  // which skips when it exists) never conflicts. Best-effort per tag.
  const releaseLines: string[] = [];
  for (const d of decisions) {
    if (d.action !== "tag" && d.action !== "already") continue;
    if (d.action === "tag" && failures.some((f) => f.tag === d.tag)) continue;
    const pair = pairs.find((p) => p.name === d.app);
    const version = pair?.versionAtA ?? d.tag.replace(/^.*?(\d+\.\d+\.\d+.*)$/, "$1");
    try {
      if (await getReleaseByTag(d.tag)) {
        if (d.action === "tag") releaseLines.push(`📝 Release for ${d.tag} already exists.`);
        continue;
      }
      let section: string | null = null;
      for (const root of pair?.roots ?? [""]) {
        const cl = await getFileContentAtRef(`${root ? `${root}/` : ""}CHANGELOG.md`, mergeCommitSha);
        section = cl ? extractChangelogSection(cl, version) : null;
        if (section) break;
      }
      let rel: { html_url: string };
      try {
        rel = await createRelease({
          tag: d.tag,
          name: releaseTitle(d.app, version, d.tag),
          body: releaseNotes(section, d.app, version),
          prerelease: isPrereleaseVersion(version),
          latest: isLatestRelease(version, plan.versionsAtTip.get(d.app) ?? null),
        });
      } catch (err) {
        // Race with tag-triggered CI that also creates the Release (e.g. this
        // repo's publish.yml): created between our 404 and this POST → 422
        // "already_exists". Re-fetch and treat as the idempotent success it is.
        const msg = err instanceof Error ? err.message : String(err);
        const existing = /already_exists|GitHub API error 422/.test(msg) ? await getReleaseByTag(d.tag) : null;
        if (!existing) throw err;
        releaseLines.push(`📝 Release for ${d.tag} was created concurrently (by CI): ${existing.html_url}`);
        continue;
      }
      releaseLines.push(`📝 Release "${releaseTitle(d.app, version, d.tag)}" created: ${rel.html_url}${section ? "" : " (no changelog section found — fallback notes)"}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`[okffs] Failed to create the GitHub Release for ${d.tag}:`, msg);
      releaseLines.push(`⚠️ Could not create the GitHub Release for ${d.tag}: ${msg} — create it by hand (the tag stands).`);
    }
  }
  const cloudLines: string[] = [];
  if (isCloudSession()) {
    const tagged = decisions.some((d) => d.action === "tag" && !failures.some((f) => f.tag === d.tag));
    if (tagged) cloudLines.push("ℹ️ GitHub doesn't start other workflows for a tag made from a cloud session. If this repo publishes when a tag is pushed, start that workflow by hand.");
    if (failures.length || releaseLines.some((l) => l.startsWith("⚠️"))) cloudLines.push(fallback());
  }
  return [report, ...releaseLines, ...cloudLines].filter(Boolean).join("\n") || null;
}
