import { execFile } from "node:child_process";
import fs from "node:fs";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const DEFAULT_COCKPIT_CLI_PATH =
  "/Applications/Cockpit Tools.app/Contents/MacOS/cockpit-cli-bundled";

const inFlightQuota = new Map();

function parseJsonSafe(text) {
  const trimmed = String(text || "").trim();
  if (!trimmed) {
    throw new Error("Cockpit CLI 返回空输出");
  }
  return JSON.parse(trimmed);
}

function normalizeError(err) {
  const stderr = typeof err?.stderr === "string" ? err.stderr.trim() : "";
  const stdout = typeof err?.stdout === "string" ? err.stdout.trim() : "";
  const msg = stderr || (err instanceof Error ? err.message : String(err)) || stdout;
  return msg.slice(0, 400);
}

function groupNameForModel(modelName) {
  const lower = String(modelName || "").toLowerCase();
  if (lower.startsWith("claude")) return "Claude Models";
  return "Gemini Models";
}

function windowForModel(modelName) {
  const lower = String(modelName || "").toLowerCase();
  if (lower.includes("5h")) return "5h";
  if (lower.includes("weekly")) return "weekly";
  return String(modelName || "");
}

function mapCockpitQuotaToUsageCache(payload) {
  const fetchedAt = Date.now();
  const quotaObj = payload?.quota;
  const status = quotaObj?.status;
  if (status && status !== "available") {
    return {
      ok: false,
      source: "cockpit",
      fetchedAt,
      updatedAt: Number.isFinite(quotaObj?.updatedAt) ? quotaObj.updatedAt * 1000 : null,
      credits: [],
      groups: [],
      error: `Cockpit 额度状态为 ${status}`,
    };
  }

  const rawModels = Array.isArray(quotaObj?.data?.models) ? quotaObj.data.models : [];
  const rawCredits = Array.isArray(quotaObj?.data?.credits) ? quotaObj.data.credits : [];

  const groupMap = new Map();
  for (const m of rawModels) {
    const modelName = typeof m?.name === "string" ? m.name : "";
    const groupName = groupNameForModel(modelName);
    if (!groupMap.has(groupName)) {
      groupMap.set(groupName, { name: groupName, description: "", buckets: [] });
    }
    const rawPct = Number.isFinite(m?.percentage) ? m.percentage : 0;
    const pct = Math.max(0, Math.min(100, Math.round(rawPct)));
    groupMap.get(groupName).buckets.push({
      id: modelName,
      name: typeof m?.display_name === "string" && m.display_name ? m.display_name : modelName,
      description: "",
      window: windowForModel(modelName),
      remainingFraction: pct / 100,
      remainingPercent: pct,
      resetTime: typeof m?.reset_time === "string" && m.reset_time ? m.reset_time : null,
      exhausted: Boolean(m?.summary_exhausted),
    });
  }

  const windowOrder = { "5h": 0, weekly: 1 };
  const groups = Array.from(groupMap.values()).map((g) => ({
    ...g,
    buckets: g.buckets.sort((a, b) => {
      const oa = Object.hasOwn(windowOrder, a.window) ? windowOrder[a.window] : 9;
      const ob = Object.hasOwn(windowOrder, b.window) ? windowOrder[b.window] : 9;
      return oa - ob;
    }),
  }));

  const credits = rawCredits.map((c) => ({
    creditType: typeof c?.credit_type === "string" ? c.credit_type : "AI_CREDITS",
    creditAmount: c?.credit_amount !== undefined ? String(c.credit_amount) : "0",
  }));

  return {
    ok: true,
    source: "cockpit",
    fetchedAt,
    updatedAt: Number.isFinite(quotaObj?.updatedAt) ? quotaObj.updatedAt * 1000 : fetchedAt,
    credits,
    groups,
    error: null,
  };
}

/**
 * Checks whether the local Cockpit Tools desktop app is reachable via its official CLI.
 */
export async function checkCockpitHealth({
  cliPath = DEFAULT_COCKPIT_CLI_PATH,
  timeoutMs = 10000,
} = {}) {
  if (!cliPath || !fs.existsSync(cliPath)) {
    return {
      available: false,
      connected: false,
      protocolVersion: null,
      error: `未找到 Cockpit CLI：${cliPath}`,
    };
  }
  try {
    const { stdout } = await execFileAsync(cliPath, ["doctor", "--json"], {
      timeout: timeoutMs,
      maxBuffer: 1024 * 1024,
    });
    const parsed = parseJsonSafe(stdout);
    const connected = Boolean(parsed?.connected);
    return {
      available: true,
      connected,
      protocolVersion: Number.isFinite(parsed?.protocolVersion) ? parsed.protocolVersion : null,
      error: connected ? null : "Cockpit Tools 未处于连接就绪状态",
    };
  } catch (err) {
    return {
      available: true,
      connected: false,
      protocolVersion: null,
      error: normalizeError(err),
    };
  }
}

/**
 * Lists active Antigravity accounts directly from Cockpit Tools official CLI.
 */
export async function listCockpitAccounts({
  cliPath = DEFAULT_COCKPIT_CLI_PATH,
  timeoutMs = 15000,
} = {}) {
  const { stdout } = await execFileAsync(cliPath, ["account", "list", "antigravity", "--json"], {
    timeout: timeoutMs,
    maxBuffer: 2 * 1024 * 1024,
  });
  const parsed = parseJsonSafe(stdout);
  if (!Array.isArray(parsed)) {
    throw new Error("Cockpit CLI account list 返回格式异常");
  }
  return parsed
    .filter((item) => item && typeof item.id === "string" && typeof item.email === "string")
    .map((item) => ({
      cockpitId: item.id.trim(),
      email: item.email.trim(),
      name: typeof item.name === "string" ? item.name.trim() : "",
      plan: typeof item.plan === "string" && item.plan.trim() ? item.plan.trim() : null,
      tags: Array.isArray(item.tags)
        ? item.tags.filter((t) => typeof t === "string" && t.trim()).map((t) => t.trim())
        : [],
    }));
}

/**
 * Fetches cached or refreshed Antigravity quota directly from Cockpit Tools CLI.
 * Deduplicated per cockpitId while a request is in flight.
 */
export async function fetchCockpitQuota({
  cockpitId,
  refresh = false,
  cliPath = DEFAULT_COCKPIT_CLI_PATH,
  timeoutMs = 35000,
} = {}) {
  const id = typeof cockpitId === "string" ? cockpitId.trim() : "";
  if (!id) {
    return {
      ok: false,
      source: "cockpit",
      fetchedAt: Date.now(),
      updatedAt: null,
      credits: [],
      groups: [],
      error: "缺少 cockpitId",
    };
  }

  const key = `${id}:${refresh ? "1" : "0"}`;
  const existing = inFlightQuota.get(key);
  if (existing) return existing;

  const task = (async () => {
    try {
      const args = ["account", "quota", "antigravity", id];
      if (refresh) args.push("--refresh");
      args.push("--json");
      const { stdout } = await execFileAsync(cliPath, args, {
        timeout: timeoutMs,
        maxBuffer: 2 * 1024 * 1024,
      });
      const parsed = parseJsonSafe(stdout);
      return mapCockpitQuotaToUsageCache(parsed);
    } catch (err) {
      return {
        ok: false,
        source: "cockpit",
        fetchedAt: Date.now(),
        updatedAt: null,
        credits: [],
        groups: [],
        error: normalizeError(err),
      };
    } finally {
      inFlightQuota.delete(key);
    }
  })();

  inFlightQuota.set(key, task);
  return task;
}
