import { execFile } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { ensureIsolatedMacKeychain } from "./acp-client.js";
import { DEFAULT_COCKPIT_CLI_PATH, fetchCockpitQuota } from "./cockpit-bridge.js";
import { readProfileTokenMeta } from "./state-store.js";

const execFileAsync = promisify(execFile);

const inFlightUsage = new Map();

/**
 * Validates an optional per-account HTTP/HTTPS proxy URL.
 */
export function normalizeProxyUrl(proxyUrl) {
  if (typeof proxyUrl !== "string") return "";
  const trimmed = proxyUrl.trim();
  if (!trimmed) return "";
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid proxy URL: ${trimmed}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Proxy URL must use http:// or https:// protocol");
  }
  return trimmed;
}

/**
 * Builds an isolated subprocess environment for one account.
 * Injects HOME, isolated macOS keychain, and optional per-account HTTP/HTTPS proxy.
 */
export function buildAccountEnv(account, logger) {
  ensureIsolatedMacKeychain(account.homeDir, logger);
  const env = {
    ...process.env,
    ...(account.env ?? {}),
    HOME: account.homeDir,
    AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "1",
    AGY_CLI_NONINTERACTIVE_HEADLESS: "1",
    AGY_CLI_DISABLE_AUTO_UPDATE: "1",
  };
  const proxy = typeof account.proxyUrl === "string" ? account.proxyUrl.trim() : "";
  if (proxy) {
    env.HTTP_PROXY = proxy;
    env.HTTPS_PROXY = proxy;
    env.http_proxy = proxy;
    env.https_proxy = proxy;
    delete env.ALL_PROXY;
    delete env.all_proxy;
  }
  return env;
}

function parseUsagePayload(stdout) {
  let payload;
  try {
    payload = JSON.parse(stdout);
  } catch (err) {
    throw new Error(`Failed to parse agy usage JSON: ${err instanceof Error ? err.message : String(err)}`);
  }

  if (payload?.status && payload.status !== "SUCCESS") {
    throw new Error(payload?.response || `agy usage returned status ${payload.status}`);
  }

  const rawGroups = payload?.command?.data?.groups;
  const groups = Array.isArray(rawGroups)
    ? rawGroups.map((group) => ({
        name: typeof group?.name === "string" ? group.name : "Models",
        description: typeof group?.description === "string" ? group.description : "",
        buckets: Array.isArray(group?.buckets)
          ? group.buckets.map((bucket) => {
              const frac = Number.isFinite(bucket?.remaining_fraction)
                ? Math.max(0, Math.min(1, bucket.remaining_fraction))
                : 0;
              return {
                id: typeof bucket?.id === "string" ? bucket.id : "",
                name: typeof bucket?.name === "string" ? bucket.name : "",
                description: typeof bucket?.description === "string" ? bucket.description : "",
                window: typeof bucket?.window === "string" ? bucket.window : "",
                remainingFraction: frac,
                remainingPercent: Math.round(frac * 100),
                resetTime: typeof bucket?.reset_time === "string" ? bucket.reset_time : null,
              };
            })
          : [],
      }))
    : [];

  return {
    description: typeof payload?.command?.data?.description === "string" ? payload.command.data.description : "",
    groups,
  };
}

/**
 * Fetches quota usage for one account.
 * Prefers official Cockpit Tools CLI when cockpitId is bound so percentages stay 100% consistent
 * with Cockpit UI; falls back to official `agy usage --json` only when no cockpitId is present.
 */
export async function refreshAccountUsage({
  account,
  agyPath = path.join(os.homedir(), ".local", "bin", "agy"),
  cockpitCliPath = DEFAULT_COCKPIT_CLI_PATH,
  refresh = true,
  timeoutMs = 35000,
  logger,
}) {
  if (account?.cockpitId) {
    const res = await fetchCockpitQuota({
      cockpitId: account.cockpitId,
      refresh,
      cliPath: cockpitCliPath,
      timeoutMs,
    });
    const meta = readProfileTokenMeta(account.homeDir);
    return {
      ...res,
      actualEmail: meta.email,
    };
  }

  const existing = inFlightUsage.get(account.id);
  if (existing) return existing;

  const task = (async () => {
    const fetchedAt = Date.now();
    try {
      const env = buildAccountEnv(account, logger);
      const { stdout, stderr } = await execFileAsync(agyPath, ["usage", "--json"], {
        env,
        timeout: timeoutMs,
        maxBuffer: 2 * 1024 * 1024,
      });
      const parsed = parseUsagePayload(stdout);
      const meta = readProfileTokenMeta(account.homeDir);
      return {
        ok: true,
        source: "agy-cli",
        fetchedAt,
        updatedAt: fetchedAt,
        credits: [],
        actualEmail: meta.email,
        description: parsed.description,
        groups: parsed.groups,
        error: null,
        stderr: stderr ? String(stderr).slice(-300) : "",
      };
    } catch (err) {
      const meta = readProfileTokenMeta(account.homeDir);
      const msg =
        (typeof err?.stderr === "string" && err.stderr.trim()) ||
        (err instanceof Error ? err.message : String(err));
      return {
        ok: false,
        source: "agy-cli",
        fetchedAt,
        updatedAt: null,
        credits: [],
        actualEmail: meta.email,
        description: "",
        groups: [],
        error: msg.slice(0, 400),
      };
    } finally {
      inFlightUsage.delete(account.id);
    }
  })();

  inFlightUsage.set(account.id, task);
  return task;
}

/**
 * Sequentially refreshes multiple accounts with a small spacing delay to avoid rate limits.
 */
export async function refreshAllSequentially({
  accounts,
  agyPath,
  cockpitCliPath = DEFAULT_COCKPIT_CLI_PATH,
  refresh = true,
  timeoutMs = 35000,
  delayMs = 300,
  logger,
  onEach,
}) {
  const results = [];
  for (let i = 0; i < accounts.length; i += 1) {
    const account = accounts[i];
    const result = await refreshAccountUsage({
      account,
      agyPath,
      cockpitCliPath,
      refresh,
      timeoutMs,
      logger,
    });
    results.push({ accountId: account.id, result });
    if (typeof onEach === "function") {
      await onEach(account.id, result);
    }
    if (i < accounts.length - 1 && delayMs > 0) {
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  return results;
}
