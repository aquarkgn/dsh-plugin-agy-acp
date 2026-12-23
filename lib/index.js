import os from "node:os";
import path from "node:path";
import z from "@deepseek-ai/schemastery";
import { brandString } from "@deepseek-ai/dsh-brand";
import { LlmAdapter, LlmError } from "@deepseek-ai/dsh-llm";
import { createAgyAcpAdapterClass } from "./adapter.js";
import { DEFAULT_COCKPIT_CLI_PATH } from "./cockpit-bridge.js";
import { registerHttpApi } from "./http-api.js";
import { StateStore, readPrimaryHostEmail, readProfileTokenMeta } from "./state-store.js";
import { refreshAccountUsage } from "./usage-service.js";

const AgyAcpAdapter = createAgyAcpAdapterClass({ LlmAdapter, LlmError, brandString });

export const name = "llm-agy-acp";
export const inject = ["llm"];

const AccountSchema = z.object({
  id: z.string().description("Unique provider route ID shown in DSH."),
  displayName: z.string().description("Display label shown in DSH model selector."),
  homeDir: z.string().description("Isolated HOME directory containing .gemini/antigravity-cli."),
  enabled: z.boolean().default(true),
  env: z.dict(z.string()).default({}),
});

export const Config = z.object({
  agyPath: z.string().default(path.join(os.homedir(), ".local", "bin", "agy")),
  cockpitCliPath: z.string().default(DEFAULT_COCKPIT_CLI_PATH),
  idleTimeoutMs: z.number().default(900000),
  requestTimeoutMs: z.number().default(300000),
  accounts: z.array(AccountSchema).default([]),
});

function isAccountReadyForAcp(account, primaryHostEmail) {
  if (!account?.enabled || !account?.id || !account?.homeDir) return false;
  const meta = readProfileTokenMeta(account.homeDir);
  if (!meta.exists || !meta.email) return false;
  if (
    account.expectedEmail &&
    meta.email.toLowerCase() !== account.expectedEmail.toLowerCase()
  ) {
    return false;
  }
  if (primaryHostEmail && meta.email.toLowerCase() === primaryHostEmail.toLowerCase()) {
    return false;
  }
  return true;
}

export function apply(ctx, config) {
  const store = new StateStore();
  store.load(config);

  const updateUsageCache = (accountId, usageResult) => {
    store.update((draft) => {
      const target = draft.accounts.find((a) => a.id === accountId);
      if (!target) return;
      target.usageCache = usageResult;
      target.updatedAt = Date.now();
    });
  };

  const updateTierCache = (accountId, catalog) => {
    if (!catalog) return;
    store.update((draft) => {
      const target = draft.accounts.find((a) => a.id === accountId);
      if (!target) return;
      target.tierCache = {
        tier: catalog.tier || null,
        models: catalog.models || [],
        efforts: catalog.efforts || [],
        fetchedAt: catalog.fetchedAt || Date.now(),
      };
      target.updatedAt = Date.now();
    });
  };

  const snap0 = store.getSnapshot();
  const primary0 = readPrimaryHostEmail();
  const adapter = new AgyAcpAdapter({
    accounts: snap0.accounts.filter((a) => isAccountReadyForAcp(a, primary0)),
    agyPath: snap0.settings.agyPath,
    idleTimeoutMs: snap0.settings.idleTimeoutMs,
    requestTimeoutMs: snap0.settings.requestTimeoutMs,
    logger: ctx.logger,
    onCatalogDiscovered: (accountId, catalog) => {
      if (!catalog?.fallback) updateTierCache(accountId, catalog);
    },
    onTurnCompleted: (accountId) => {
      const current = store.getSnapshot();
      if (!current.settings.refreshUsageAfterChat) return;
      const target = current.accounts.find((a) => a.id === accountId);
      if (!target) return;
      refreshAccountUsage({
        account: target,
        agyPath: current.settings.agyPath,
        cockpitCliPath: current.settings.cockpitCliPath,
        refresh: true,
        logger: ctx.logger,
      })
        .then((res) => updateUsageCache(accountId, res))
        .catch(() => {});
    },
  });

  let adapterHandle = null;
  let directoryHandle = null;

  const syncLlmRegistrations = () => {
    const current = store.getSnapshot();
    const primaryEmail = readPrimaryHostEmail();
    const activeAccounts = current.accounts.filter((a) => isAccountReadyForAcp(a, primaryEmail));
    adapter.syncAccounts(activeAccounts, current.settings);

    const providerIds = activeAccounts.map((a) => a.id);
    const directoryEntries = activeAccounts.map((acc) => ({
      provider: acc.id,
      displayName: acc.displayName || acc.id,
      settingsNs: name,
      settingsPath: ["accounts", acc.id],
      declared: true,
    }));

    if (providerIds.length === 0) {
      if (directoryHandle) {
        directoryHandle();
        directoryHandle = null;
      }
      if (adapterHandle) {
        adapterHandle();
        adapterHandle = null;
      }
      return;
    }

    if (adapterHandle) {
      adapterHandle.replace(providerIds);
    } else {
      adapterHandle = ctx.llm.registerAdapter(providerIds, adapter);
    }

    if (directoryHandle) {
      directoryHandle.replace(directoryEntries);
    } else {
      directoryHandle = ctx.llm.registerConfigurableProviders(directoryEntries);
    }
  };

  syncLlmRegistrations();

  registerHttpApi(ctx, {
    store,
    adapter,
    syncLlmRegistrations,
    updateUsageCache,
    updateTierCache,
    logger: ctx.logger,
  });

  ctx.effect(() => () => {
    if (directoryHandle) {
      directoryHandle();
      directoryHandle = null;
    }
    if (adapterHandle) {
      adapterHandle();
      adapterHandle = null;
    }
    adapter.dispose();
  });
}

export { AgyAcpAdapter };
