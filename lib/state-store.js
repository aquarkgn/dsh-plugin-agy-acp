import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const DEFAULT_STATE_PATH = path.join(os.homedir(), ".dsh", "agy-acp", "state.json");

export const DEFAULT_SETTINGS = {
  agyPath: path.join(os.homedir(), ".local", "bin", "agy"),
  cockpitCliPath: "/Applications/Cockpit Tools.app/Contents/MacOS/cockpit-cli-bundled",
  idleTimeoutMs: 900000,
  requestTimeoutMs: 300000,
  refreshUsageAfterChat: false,
};

/**
 * Safely reads ONLY non-sensitive metadata from an isolated profile's token file.
 * Never returns access_token, refresh_token, or id_token values.
 */
export function readProfileTokenMeta(homeDir) {
  if (!homeDir || typeof homeDir !== "string") {
    return { exists: false, email: null, authMethod: null, updatedAt: null };
  }
  const tokenPath = path.join(homeDir, ".gemini", "antigravity-cli", "antigravity-oauth-token");
  try {
    const stat = fs.statSync(tokenPath);
    const raw = JSON.parse(fs.readFileSync(tokenPath, "utf8"));
    return {
      exists: true,
      email: typeof raw?.id_token_email === "string" && raw.id_token_email.length > 0 ? raw.id_token_email : null,
      authMethod: typeof raw?.auth_method === "string" ? raw.auth_method : null,
      updatedAt: stat.mtimeMs,
    };
  } catch {
    return { exists: false, email: null, authMethod: null, updatedAt: null };
  }
}

export function hasIsolatedKeychain(homeDir) {
  if (process.platform !== "darwin" || !homeDir) return true;
  const base = path.join(homeDir, "Library", "Keychains", "agy-profile.keychain");
  return fs.existsSync(base) || fs.existsSync(`${base}-db`);
}

export function readPrimaryHostEmail() {
  return readProfileTokenMeta(os.homedir()).email;
}

function inferProfileHash(homeDir) {
  if (!homeDir) return null;
  const marker = `${path.sep}antigravity_cli_profiles${path.sep}`;
  const idx = homeDir.indexOf(marker);
  if (idx < 0) return null;
  const rest = homeDir.slice(idx + marker.length).split(path.sep)[0];
  return rest || null;
}

function sanitizeTags(tags) {
  if (!Array.isArray(tags)) return [];
  const seen = new Set();
  const out = [];
  for (const tag of tags) {
    if (typeof tag !== "string") continue;
    const trimmed = tag.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

function sanitizeAccount(raw, fallbackNow = Date.now()) {
  const id = typeof raw?.id === "string" ? raw.id.trim() : "";
  const homeDir = typeof raw?.homeDir === "string" ? raw.homeDir.trim() : "";
  if (!id || !homeDir) return null;
  const mode = raw?.mode === "managed" ? "managed" : "linked";
  const tokenMeta = readProfileTokenMeta(homeDir);
  const expectedEmail =
    typeof raw?.expectedEmail === "string" && raw.expectedEmail.trim().length > 0
      ? raw.expectedEmail.trim()
      : tokenMeta.email;

  return {
    id,
    displayName:
      typeof raw?.displayName === "string" && raw.displayName.trim().length > 0
        ? raw.displayName.trim()
        : id,
    cockpitId:
      typeof raw?.cockpitId === "string" && raw.cockpitId.trim().length > 0
        ? raw.cockpitId.trim()
        : null,
    cockpitPlan:
      typeof raw?.cockpitPlan === "string" && raw.cockpitPlan.trim().length > 0
        ? raw.cockpitPlan.trim()
        : null,
    expectedEmail: expectedEmail || null,
    homeDir,
    mode,
    sourceProfileHash:
      typeof raw?.sourceProfileHash === "string" && raw.sourceProfileHash.length > 0
        ? raw.sourceProfileHash
        : inferProfileHash(homeDir),
    enabled: raw?.enabled !== false,
    note: typeof raw?.note === "string" ? raw.note : "",
    tags: sanitizeTags(raw?.tags),
    proxyUrl: typeof raw?.proxyUrl === "string" ? raw.proxyUrl.trim() : "",
    usageCache: raw?.usageCache && typeof raw.usageCache === "object" ? raw.usageCache : null,
    tierCache: raw?.tierCache && typeof raw.tierCache === "object" ? raw.tierCache : null,
    createdAt: Number.isFinite(raw?.createdAt) ? raw.createdAt : fallbackNow,
    updatedAt: Number.isFinite(raw?.updatedAt) ? raw.updatedAt : fallbackNow,
  };
}

function sanitizeSettings(raw, seed = {}) {
  return {
    agyPath:
      typeof raw?.agyPath === "string" && raw.agyPath.trim().length > 0
        ? raw.agyPath.trim()
        : typeof seed?.agyPath === "string" && seed.agyPath.trim().length > 0
          ? seed.agyPath.trim()
          : DEFAULT_SETTINGS.agyPath,
    cockpitCliPath:
      typeof raw?.cockpitCliPath === "string" && raw.cockpitCliPath.trim().length > 0
        ? raw.cockpitCliPath.trim()
        : typeof seed?.cockpitCliPath === "string" && seed.cockpitCliPath.trim().length > 0
          ? seed.cockpitCliPath.trim()
          : DEFAULT_SETTINGS.cockpitCliPath,
    idleTimeoutMs:
      Number.isFinite(raw?.idleTimeoutMs) && raw.idleTimeoutMs >= 0
        ? raw.idleTimeoutMs
        : Number.isFinite(seed?.idleTimeoutMs)
          ? seed.idleTimeoutMs
          : DEFAULT_SETTINGS.idleTimeoutMs,
    requestTimeoutMs:
      Number.isFinite(raw?.requestTimeoutMs) && raw.requestTimeoutMs > 0
        ? raw.requestTimeoutMs
        : Number.isFinite(seed?.requestTimeoutMs)
          ? seed.requestTimeoutMs
          : DEFAULT_SETTINGS.requestTimeoutMs,
    refreshUsageAfterChat:
      typeof raw?.refreshUsageAfterChat === "boolean"
        ? raw.refreshUsageAfterChat
        : DEFAULT_SETTINGS.refreshUsageAfterChat,
  };
}

/**
 * Atomic, zero-secret JSON state store persisted at ~/.dsh/agy-acp/state.json.
 */
export class StateStore {
  constructor(statePath = DEFAULT_STATE_PATH) {
    this.statePath = statePath;
    this.state = null;
  }

  load(seedConfig = {}) {
    const now = Date.now();
    if (fs.existsSync(this.statePath)) {
      const parsed = JSON.parse(fs.readFileSync(this.statePath, "utf8"));
      const accounts = Array.isArray(parsed?.accounts)
        ? parsed.accounts.map((a) => sanitizeAccount(a, now)).filter(Boolean)
        : [];
      this.state = {
        version: 1,
        settings: sanitizeSettings(parsed?.settings, seedConfig),
        accounts,
      };
      return this.getSnapshot();
    }

    // First-run migration from cordis.patch.yml seed accounts
    const seedAccounts = Array.isArray(seedConfig?.accounts) ? seedConfig.accounts : [];
    const accounts = seedAccounts
      .map((acc) => {
        const display = typeof acc?.displayName === "string" ? acc.displayName : "";
        const emailFromDisplay = (() => {
          const m = display.match(/([^\s()]+@[^\s()]+)/);
          return m ? m[1] : null;
        })();
        const tags = /pro/i.test(display) ? ["PRO"] : /ultra/i.test(display) ? ["ULTRA"] : [];
        return sanitizeAccount(
          {
            ...acc,
            mode: "linked",
            expectedEmail: acc?.expectedEmail || emailFromDisplay || undefined,
            tags: acc?.tags ?? tags,
          },
          now,
        );
      })
      .filter(Boolean);

    this.state = {
      version: 1,
      settings: sanitizeSettings(seedConfig, DEFAULT_SETTINGS),
      accounts,
    };
    this.save(this.state);
    return this.getSnapshot();
  }

  getSnapshot() {
    if (!this.state) {
      throw new Error("StateStore not loaded");
    }
    return structuredClone(this.state);
  }

  save(nextState) {
    const dir = path.dirname(this.statePath);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const normalized = {
      version: 1,
      settings: sanitizeSettings(nextState?.settings, this.state?.settings ?? DEFAULT_SETTINGS),
      accounts: Array.isArray(nextState?.accounts)
        ? nextState.accounts.map((a) => sanitizeAccount(a)).filter(Boolean)
        : [],
    };
    const tmpPath = `${this.statePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    fs.writeFileSync(tmpPath, `${JSON.stringify(normalized, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(tmpPath, this.statePath);
    this.state = normalized;
    return this.getSnapshot();
  }

  update(mutator) {
    const draft = this.getSnapshot();
    const result = mutator(draft);
    const saved = this.save(result && typeof result === "object" && "accounts" in result ? result : draft);
    return saved;
  }

  /**
   * Returns enriched non-sensitive account views for UI rendering.
   */
  getEnrichedState() {
    const snap = this.getSnapshot();
    const primaryEmail = readPrimaryHostEmail();
    const accounts = snap.accounts.map((acc) => {
      const tokenMeta = readProfileTokenMeta(acc.homeDir);
      const dirExists = fs.existsSync(acc.homeDir);
      const keychainReady = hasIsolatedKeychain(acc.homeDir);
      const emailMismatch =
        Boolean(tokenMeta.email && acc.expectedEmail) &&
        tokenMeta.email.toLowerCase() !== acc.expectedEmail.toLowerCase();
      const isHostPrimaryCollision =
        Boolean(primaryEmail && tokenMeta.email) &&
        tokenMeta.email.toLowerCase() === primaryEmail.toLowerCase() &&
        path.resolve(acc.homeDir) !== path.resolve(os.homedir());
      return {
        ...acc,
        dirExists,
        tokenExists: tokenMeta.exists,
        actualEmail: tokenMeta.email,
        authMethod: tokenMeta.authMethod,
        tokenUpdatedAt: tokenMeta.updatedAt,
        keychainReady,
        emailMismatch,
        isHostPrimaryCollision,
        readyForAcp: Boolean(tokenMeta.exists && !emailMismatch && !isHostPrimaryCollision),
      };
    });

    return {
      version: snap.version,
      statePath: this.statePath,
      settings: snap.settings,
      primaryHostEmail: primaryEmail,
      accounts,
    };
  }
}

export function slugifyAccountId(emailOrName) {
  const local = String(emailOrName || "account")
    .split("@")[0]
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24);
  return `agy-${local || "account"}`;
}
