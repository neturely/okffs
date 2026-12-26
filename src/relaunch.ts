// Re-launch okffs with Node's proxy support on, in Claude cloud sessions only
// (#373). stdio is inherited, so the MCP transport is untouched.
import { spawn } from "node:child_process";
import { needsProxyRelaunch } from "./cloud.js";

/** Runs the child to completion and returns its exit code, or null when no re-launch is needed. */
export async function relaunchForCloudProxy(): Promise<number | null> {
  if (!needsProxyRelaunch()) return null;
  if (!process.allowedNodeEnvironmentFlags.has("--use-env-proxy")) {
    console.warn(`[okffs] Node ${process.version} can't use this cloud session's proxy, so GitHub calls will fail. Use Node 22.21+ or 24.5+.`);
    return null;
  }
  const child = spawn(process.execPath, [...process.execArgv, ...process.argv.slice(1)], {
    stdio: "inherit",
    env: { ...process.env, NODE_USE_ENV_PROXY: "1", NODE_NO_WARNINGS: process.env.NODE_NO_WARNINGS ?? "1" },
  });
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(sig, () => child.kill(sig));
  return new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("exit", (code) => resolve(code ?? 1));
  });
}
