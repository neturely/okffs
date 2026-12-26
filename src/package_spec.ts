// Which okffs is running, and the npm spec that runs the same one through npx.
import { readFileSync } from "node:fs";

export function packageVersion(): string {
  try {
    // dist/package_spec.js → ../package.json is the package root in both the
    // published layout and local dist build.
    return JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
  } catch {
    return "unknown";
  }
}

export const PACKAGE = "@neturely/okffs";

/** A preview build (0.16.0-rc.0) is only on npm's `next` tag, so commands and files okffs writes must point there. */
export function packageSpec(version: string = packageVersion()): string {
  return `${PACKAGE}@${version.includes("-") ? "next" : "latest"}`;
}
