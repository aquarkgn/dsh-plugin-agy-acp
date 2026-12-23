import path from "node:path";
import { ensureIsolatedMacKeychain } from "./acp-client.js";
import {
  checkCockpitHealth,
  fetchCockpitQuota,
  listCockpitAccounts,
} from "./cockpit-bridge.js";
import { scanCockpitViaCli } from "./cockpit-scanner.js";
import { readPrimaryHostEmail, readProfileTokenMeta, slugifyAccountId } from "./state-store.js";
import {
  normalizeProxyUrl,
  refreshAccountUsage,
  refreshAllSequentially,
} from "./usage-service.js";

const API_PREFIX = "/api/agy-acp";

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let bytes = 0;
    req.on("data", (chunk) => {
      bytes += chunk.length;
      if (bytes > 2 * 1024 * 1024) {
        reject(new Error("Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      if (!text.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(text));
      } catch (err) {
        reject(new Error(`Invalid JSON body: ${err instanceof Error ? err.message : String(err)}`));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(body),
  });
  res.end(body);
}

function ensureUniqueId(baseId, existingIds) {
  const safeBase = baseId.replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "agy-account";
  if (!existingIds.has(safeBase)) return safeBase;
  let i = 2;
  while (existingIds.has(`${safeBase}-${i}`)) i += 1;
  return `${safeBase}-${i}`;
}

function parseTags(input) {
  if (Array.isArray(input)) return input.map((t) => String(t).trim()).filter(Boolean);
  if (typeof input === "string") {
    return input
      .split(/[,，\s]+/)
      .map((t) => t.trim())
      .filter(Boolean);
  }
  return [];
}

function isProfileSafeForAcp(homeDir, expectedEmail, primaryHostEmail) {
  const meta = readProfileTokenMeta(homeDir);
  if (!meta.exists || !meta.email) return false;
  if (expectedEmail && meta.email.toLowerCase() !== expectedEmail.toLowerCase()) return false;
  if (primaryHostEmail && meta.email.toLowerCase() === primaryHostEmail.toLowerCase()) return false;
  return true;
}

/**
 * Registers authenticated REST endpoints under /api/agy-acp on DSH's WebServer.
 * Strictly centered on Cockpit Tools CLI integration — no empty-account creation or OAuth copy-paste flow.
 */
export function registerHttpApi(
  ctx,
  { store, adapter, syncLlmRegistrations, updateUsageCache, updateTierCache, logger },
) {
  const buildStatePayload = async () => {
    const state = store.getEnrichedState();
    const cockpitStatus = await checkCockpitHealth({
      cliPath: state.settings.cockpitCliPath,
    });
    return {
      ...state,
      cockpitStatus,
    };
  };

  ctx.inject(["webServer"], (webCtx) => {
    const handler = async (req, res) => {
      const connection = webCtx.get("connection");
      if (connection && typeof connection.admit === "function") {
        const admission = connection.admit(req);
        if (admission && "rejection" in admission) {
          sendJson(res, admission.rejection || 401, {
            ok: false,
            error: admission.rejection === 403 ? "Forbidden" : "Unauthorized",
          });
          return;
        }
      }

      const url = new URL(req.url || "/", "http://127.0.0.1");
      const subPath = url.pathname.startsWith(API_PREFIX)
        ? url.pathname.slice(API_PREFIX.length) || "/"
        : url.pathname;
      const method = (req.method || "GET").toUpperCase();

      try {
        // GET /state
        if (method === "GET" && subPath === "/state") {
          sendJson(res, 200, { ok: true, data: await buildStatePayload() });
          return;
        }

        // POST /scan-cockpit
        if (method === "POST" && subPath === "/scan-cockpit") {
          const snap = store.getSnapshot();
          const result = await scanCockpitViaCli({
            cockpitCliPath: snap.settings.cockpitCliPath,
            existingAccounts: snap.accounts,
          });
          sendJson(res, 200, { ok: true, data: result });
          return;
        }

        // POST /sync-cockpit (refresh plan/id/cached quota for all imported accounts)
        if (method === "POST" && subPath === "/sync-cockpit") {
          const snap = store.getSnapshot();
          const cockpitStatus = await checkCockpitHealth({
            cliPath: snap.settings.cockpitCliPath,
          });
          if (!cockpitStatus.connected) {
            sendJson(res, 200, {
              ok: true,
              data: {
                syncedCount: 0,
                cockpitStatus,
                state: { ...store.getEnrichedState(), cockpitStatus },
              },
            });
            return;
          }

          const cockpitAccounts = await listCockpitAccounts({
            cliPath: snap.settings.cockpitCliPath,
          });
          const byId = new Map(cockpitAccounts.map((a) => [a.cockpitId, a]));
          const byEmail = new Map(cockpitAccounts.map((a) => [a.email.toLowerCase(), a]));
          const primaryHostEmail = readPrimaryHostEmail();

          let syncedCount = 0;
          const quotaTargets = [];
          store.update((draft) => {
            for (const acc of draft.accounts) {
              const matched =
                (acc.cockpitId && byId.get(acc.cockpitId)) ||
                (acc.expectedEmail && byEmail.get(acc.expectedEmail.toLowerCase())) ||
                null;
              if (!matched) continue;
              acc.cockpitId = matched.cockpitId;
              acc.cockpitPlan = matched.plan || acc.cockpitPlan || null;
              if (!acc.expectedEmail) acc.expectedEmail = matched.email;
              if (acc.tags.length === 0 && /pro/i.test(matched.plan || "")) {
                acc.tags = ["PRO"];
              }
              if (!isProfileSafeForAcp(acc.homeDir, acc.expectedEmail, primaryHostEmail)) {
                acc.enabled = false;
              }
              acc.updatedAt = Date.now();
              syncedCount += 1;
              quotaTargets.push({ accountId: acc.id, cockpitId: matched.cockpitId });
            }
          });

          for (const target of quotaTargets) {
            const quotaRes = await fetchCockpitQuota({
              cockpitId: target.cockpitId,
              refresh: false,
              cliPath: snap.settings.cockpitCliPath,
            });
            updateUsageCache(target.accountId, quotaRes);
          }

          syncLlmRegistrations();
          sendJson(res, 200, {
            ok: true,
            data: {
              syncedCount,
              cockpitStatus,
              state: { ...store.getEnrichedState(), cockpitStatus },
            },
          });
          return;
        }

        // PATCH /settings
        if (method === "PATCH" && subPath === "/settings") {
          const body = await readJsonBody(req);
          store.update((draft) => {
            if (typeof body.refreshUsageAfterChat === "boolean") {
              draft.settings.refreshUsageAfterChat = body.refreshUsageAfterChat;
            }
            if (typeof body.agyPath === "string" && body.agyPath.trim()) {
              draft.settings.agyPath = body.agyPath.trim();
            }
            if (typeof body.cockpitCliPath === "string" && body.cockpitCliPath.trim()) {
              draft.settings.cockpitCliPath = body.cockpitCliPath.trim();
            }
          });
          syncLlmRegistrations();
          sendJson(res, 200, { ok: true, data: await buildStatePayload() });
          return;
        }

        // POST /import (strictly linked to Cockpit Tools isolated directories)
        if (method === "POST" && subPath === "/import") {
          const body = await readJsonBody(req);
          const items = Array.isArray(body?.items) ? body.items : [];
          if (items.length === 0) {
            sendJson(res, 400, { ok: false, error: "未选择任何 Cockpit 账号" });
            return;
          }

          const snap = store.getSnapshot();
          const primaryHostEmail = readPrimaryHostEmail();
          const imported = [];
          const updated = [];
          const skipped = [];
          const quotaTargets = [];

          store.update((draft) => {
            const existingIds = new Set(draft.accounts.map((a) => a.id));

            for (const item of items) {
              const cockpitId =
                typeof item?.cockpitId === "string" && item.cockpitId.trim()
                  ? item.cockpitId.trim()
                  : null;
              const email =
                typeof item?.email === "string" && item.email.trim() ? item.email.trim() : null;
              const plan =
                typeof item?.plan === "string" && item.plan.trim() ? item.plan.trim() : null;
              const sourceHomeDir =
                typeof item?.sourceHomeDir === "string" && item.sourceHomeDir.trim()
                  ? item.sourceHomeDir.trim()
                  : null;
              const existingAccountId =
                typeof item?.existingAccountId === "string" && item.existingAccountId.trim()
                  ? item.existingAccountId.trim()
                  : null;

              if (email && primaryHostEmail && email.toLowerCase() === primaryHostEmail.toLowerCase()) {
                skipped.push({ email, reason: "宿主主账号禁止导入隔离列表" });
                continue;
              }
              if (!sourceHomeDir) {
                skipped.push({ email: email || cockpitId, reason: "该账号尚未生成 CLI 隔离目录" });
                continue;
              }

              ensureIsolatedMacKeychain(sourceHomeDir, logger);
              const tokenMeta = readProfileTokenMeta(sourceHomeDir);
              const safeForAcp = isProfileSafeForAcp(
                sourceHomeDir,
                email || tokenMeta.email,
                primaryHostEmail,
              );

              let target = existingAccountId
                ? draft.accounts.find((a) => a.id === existingAccountId)
                : null;
              if (!target && cockpitId) {
                target = draft.accounts.find((a) => a.cockpitId === cockpitId) || null;
              }
              if (!target) {
                const resolvedSource = path.resolve(sourceHomeDir);
                target = draft.accounts.find((a) => path.resolve(a.homeDir) === resolvedSource) || null;
              }
              if (!target && email) {
                target =
                  draft.accounts.find(
                    (a) => a.expectedEmail && a.expectedEmail.toLowerCase() === email.toLowerCase(),
                  ) || null;
              }

              const now = Date.now();
              const defaultTags = parseTags(item?.tags);
              if (defaultTags.length === 0 && /pro/i.test(plan || "")) defaultTags.push("PRO");

              if (target) {
                target.cockpitId = cockpitId || target.cockpitId || null;
                target.cockpitPlan = plan || target.cockpitPlan || null;
                target.homeDir = sourceHomeDir;
                target.mode = "linked";
                target.sourceProfileHash = item?.profileHash || path.basename(sourceHomeDir);
                target.expectedEmail = email || target.expectedEmail || tokenMeta.email || null;
                target.enabled = safeForAcp;
                if (item?.proxyUrl !== undefined) {
                  target.proxyUrl = normalizeProxyUrl(item.proxyUrl || "");
                }
                if (target.tags.length === 0 && defaultTags.length > 0) {
                  target.tags = defaultTags;
                }
                target.tierCache = null;
                target.updatedAt = now;
                updated.push(target);
                if (target.cockpitId) {
                  quotaTargets.push({ accountId: target.id, cockpitId: target.cockpitId });
                }
                continue;
              }

              const baseId = item?.id
                ? String(item.id)
                : slugifyAccountId(email || path.basename(sourceHomeDir));
              const id = ensureUniqueId(baseId, existingIds);
              existingIds.add(id);

              const labelLocal = (email || tokenMeta.email || id).split("@")[0];
              const displayName =
                typeof item?.displayName === "string" && item.displayName.trim()
                  ? item.displayName.trim()
                  : `Antigravity PRO (${labelLocal})`;

              const record = {
                id,
                displayName,
                cockpitId,
                cockpitPlan: plan,
                expectedEmail: email || tokenMeta.email || null,
                homeDir: sourceHomeDir,
                mode: "linked",
                sourceProfileHash: item?.profileHash || path.basename(sourceHomeDir),
                enabled: safeForAcp,
                note: typeof item?.note === "string" ? item.note : "",
                tags: defaultTags,
                proxyUrl: normalizeProxyUrl(item?.proxyUrl || ""),
                usageCache: null,
                tierCache: null,
                createdAt: now,
                updatedAt: now,
              };
              draft.accounts.push(record);
              imported.push(record);
              if (cockpitId) {
                quotaTargets.push({ accountId: id, cockpitId });
              }
            }
          });

          for (const target of quotaTargets) {
            const quotaRes = await fetchCockpitQuota({
              cockpitId: target.cockpitId,
              refresh: false,
              cliPath: snap.settings.cockpitCliPath,
            });
            updateUsageCache(target.accountId, quotaRes);
          }

          syncLlmRegistrations();
          sendJson(res, 200, {
            ok: true,
            data: {
              importedCount: imported.length,
              updatedCount: updated.length,
              skipped,
              state: await buildStatePayload(),
            },
          });
          return;
        }

        // POST /refresh-all (sequential, via Cockpit CLI --refresh)
        if (method === "POST" && subPath === "/refresh-all") {
          const snap = store.getSnapshot();
          const targets = snap.accounts.filter((a) => a.cockpitId || a.enabled);
          const results = await refreshAllSequentially({
            accounts: targets,
            agyPath: snap.settings.agyPath,
            cockpitCliPath: snap.settings.cockpitCliPath,
            refresh: true,
            logger,
            onEach: async (accountId, usageResult) => {
              updateUsageCache(accountId, usageResult);
            },
          });
          sendJson(res, 200, {
            ok: true,
            data: { results, state: await buildStatePayload() },
          });
          return;
        }

        // Match /accounts/:id/*
        const accountMatch = subPath.match(/^\/accounts\/([^/]+)(?:\/([a-z-]+))?$/);
        if (accountMatch) {
          const accountId = decodeURIComponent(accountMatch[1]);
          const action = accountMatch[2] || "";

          // PATCH /accounts/:id
          if (method === "PATCH" && !action) {
            const body = await readJsonBody(req);
            const primaryHostEmail = readPrimaryHostEmail();
            let found = false;
            let guardError = null;
            store.update((draft) => {
              const target = draft.accounts.find((a) => a.id === accountId);
              if (!target) return;
              found = true;
              if (typeof body.displayName === "string" && body.displayName.trim()) {
                target.displayName = body.displayName.trim();
              }
              if (typeof body.expectedEmail === "string") {
                target.expectedEmail = body.expectedEmail.trim() || null;
              }
              if (typeof body.note === "string") {
                target.note = body.note;
              }
              if ("tags" in body) {
                target.tags = parseTags(body.tags);
              }
              if ("proxyUrl" in body) {
                target.proxyUrl = normalizeProxyUrl(body.proxyUrl || "");
              }
              if (typeof body.enabled === "boolean") {
                if (
                  body.enabled &&
                  !isProfileSafeForAcp(target.homeDir, target.expectedEmail, primaryHostEmail)
                ) {
                  guardError = "隔离目录凭据异常或与宿主主账号冲突，已阻止启用以防串号";
                  target.enabled = false;
                } else {
                  target.enabled = body.enabled;
                }
              }
              target.updatedAt = Date.now();
            });
            if (!found) {
              sendJson(res, 404, { ok: false, error: `Account not found: ${accountId}` });
              return;
            }
            if (guardError) {
              sendJson(res, 409, { ok: false, error: guardError });
              return;
            }
            syncLlmRegistrations();
            sendJson(res, 200, { ok: true, data: await buildStatePayload() });
            return;
          }

          // DELETE /accounts/:id (never deletes Cockpit source directories)
          if (method === "DELETE" && !action) {
            let removed = null;
            store.update((draft) => {
              const idx = draft.accounts.findIndex((a) => a.id === accountId);
              if (idx < 0) return;
              removed = draft.accounts.splice(idx, 1)[0];
            });
            if (!removed) {
              sendJson(res, 404, { ok: false, error: `Account not found: ${accountId}` });
              return;
            }
            syncLlmRegistrations();
            sendJson(res, 200, { ok: true, data: await buildStatePayload() });
            return;
          }

          // POST /accounts/:id/refresh-usage
          if (method === "POST" && action === "refresh-usage") {
            const snap = store.getSnapshot();
            const target = snap.accounts.find((a) => a.id === accountId);
            if (!target) {
              sendJson(res, 404, { ok: false, error: `Account not found: ${accountId}` });
              return;
            }
            const usageResult = await refreshAccountUsage({
              account: target,
              agyPath: snap.settings.agyPath,
              cockpitCliPath: snap.settings.cockpitCliPath,
              refresh: true,
              logger,
            });
            updateUsageCache(accountId, usageResult);
            sendJson(res, 200, {
              ok: true,
              data: { result: usageResult, state: await buildStatePayload() },
            });
            return;
          }

          // POST /accounts/:id/test (ACP handshake + tier + model list refresh)
          if (method === "POST" && action === "test") {
            const snap = store.getSnapshot();
            const target = snap.accounts.find((a) => a.id === accountId);
            if (!target) {
              sendJson(res, 404, { ok: false, error: `Account not found: ${accountId}` });
              return;
            }
            const primaryHostEmail = readPrimaryHostEmail();
            if (!isProfileSafeForAcp(target.homeDir, target.expectedEmail, primaryHostEmail)) {
              sendJson(res, 409, {
                ok: false,
                error: "隔离目录凭据缺失、邮箱不匹配或与宿主主账号冲突，已跳过 ACP 探测",
              });
              return;
            }
            let tempClient = null;
            let client = adapter.clients.get(accountId);
            if (!client) {
              const { AcpAccountClient } = await import("./acp-client.js");
              tempClient = new AcpAccountClient({
                account: target,
                agyPath: snap.settings.agyPath,
                idleTimeoutMs: 10000,
                requestTimeoutMs: 30000,
                logger,
              });
              client = tempClient;
            }
            try {
              const catalog = await client.discoverCatalog(undefined, { force: true });
              if (!catalog.fallback) {
                updateTierCache(accountId, catalog);
              }
              sendJson(res, 200, {
                ok: true,
                data: {
                  catalog: {
                    tier: catalog.tier,
                    models: catalog.models,
                    efforts: catalog.efforts,
                    fallback: Boolean(catalog.fallback),
                    error: catalog.error || null,
                  },
                  state: await buildStatePayload(),
                },
              });
            } finally {
              if (tempClient) tempClient.dispose();
            }
            return;
          }
        }

        sendJson(res, 404, { ok: false, error: `Unknown endpoint: ${method} ${subPath}` });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        logger?.warn?.(`llm-agy-acp api error [${method} ${subPath}]: ${message}`);
        sendJson(res, 400, { ok: false, error: message });
      }
    };

    const disposeRoute = webCtx.webServer.register({
      kind: "prefix",
      path: API_PREFIX,
      handler,
    });

    webCtx.effect(() => () => {
      disposeRoute?.();
    });
  });
}
