import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  DEFAULT_COCKPIT_CLI_PATH,
  checkCockpitHealth,
  listCockpitAccounts,
} from "./cockpit-bridge.js";
import { hasIsolatedKeychain, readPrimaryHostEmail, readProfileTokenMeta } from "./state-store.js";

export const DEFAULT_COCKPIT_DIR = path.join(os.homedir(), ".antigravity_cockpit");

function readCockpitAccountsFromSqlite(cockpitDir) {
  const dbPath = path.join(cockpitDir, "antigravity_accounts.sqlite");
  if (!fs.existsSync(dbPath)) return null;
  let db = null;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    const rows = db
      .prepare("SELECT account_id, email, name, last_used FROM summaries ORDER BY position")
      .all();
    return rows
      .filter((row) => row && typeof row.email === "string" && row.email.trim().length > 0)
      .map((row) => ({
        cockpitId: typeof row.account_id === "string" ? row.account_id : null,
        email: row.email.trim(),
        name: typeof row.name === "string" ? row.name.trim() : "",
        lastUsed: row.last_used ?? null,
      }));
  } catch {
    return null;
  } finally {
    try {
      db?.close();
    } catch {}
  }
}

function readCockpitAccountsJson(cockpitDir) {
  const accountsPath = path.join(cockpitDir, "accounts.json");
  if (!fs.existsSync(accountsPath)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(accountsPath, "utf8"));
    const list = Array.isArray(raw?.accounts) ? raw.accounts : Array.isArray(raw) ? raw : [];
    return list
      .filter((item) => item && typeof item.email === "string" && item.email.trim().length > 0)
      .map((item) => ({
        cockpitId: typeof item.id === "string" ? item.id : null,
        email: item.email.trim(),
        name: typeof item.name === "string" ? item.name.trim() : "",
        lastUsed: item.last_used ?? null,
      }));
  } catch {
    return null;
  }
}

function readCockpitActiveAccounts(cockpitDir) {
  const sqliteRows = readCockpitAccountsFromSqlite(cockpitDir);
  if (sqliteRows !== null) {
    return { source: "sqlite", entries: sqliteRows };
  }
  const jsonRows = readCockpitAccountsJson(cockpitDir);
  if (jsonRows !== null) {
    return { source: "accounts.json", entries: jsonRows };
  }
  return { source: "none", entries: [] };
}

/**
 * Strictly read-only scanner for Cockpit Tools Antigravity isolated profiles.
 * Never copies or mutates anything under ~/.antigravity_cockpit and never exposes tokens.
 */
export function scanCockpitAccounts({ cockpitDir = DEFAULT_COCKPIT_DIR, existingAccounts = [] } = {}) {
  const scannedAt = Date.now();
  const exists = fs.existsSync(cockpitDir);
  if (!exists) {
    return {
      cockpitDir,
      exists: false,
      indexSource: "none",
      primaryHostEmail: readPrimaryHostEmail(),
      cliProfiles: [],
      cockpitOnlyAccounts: [],
      scannedAt,
    };
  }

  const primaryHostEmail = readPrimaryHostEmail();
  const { source: indexSource, entries: cockpitEntries } = readCockpitActiveAccounts(cockpitDir);
  const cockpitByEmail = new Map(
    cockpitEntries.map((entry) => [entry.email.toLowerCase(), entry]),
  );

  const byHomeDir = new Map();
  const byHash = new Map();
  const byEmail = new Map();
  for (const acc of existingAccounts) {
    if (acc.homeDir) byHomeDir.set(path.resolve(acc.homeDir), acc);
    if (acc.sourceProfileHash) byHash.set(acc.sourceProfileHash, acc);
    if (acc.expectedEmail) byEmail.set(acc.expectedEmail.toLowerCase(), acc);
  }

  const profilesRoot = path.join(cockpitDir, "antigravity_cli_profiles");
  const cliProfiles = [];
  const matchedEmails = new Set();

  if (fs.existsSync(profilesRoot)) {
    let entries = [];
    try {
      entries = fs.readdirSync(profilesRoot, { withFileTypes: true });
    } catch {
      entries = [];
    }

    for (const dirent of entries) {
      if (!dirent.isDirectory()) continue;
      const profileHash = dirent.name;
      const homeDir = path.join(profilesRoot, profileHash);
      const tokenMeta = readProfileTokenMeta(homeDir);
      const keychainReady = hasIsolatedKeychain(homeDir);

      const importedByHome = byHomeDir.get(path.resolve(homeDir));
      const importedByHash = byHash.get(profileHash);
      const importedByEmail = tokenMeta.email ? byEmail.get(tokenMeta.email.toLowerCase()) : undefined;
      const matchedExisting = importedByHome || importedByHash || importedByEmail || null;

      const cockpitMeta = tokenMeta.email ? cockpitByEmail.get(tokenMeta.email.toLowerCase()) : null;
      if (tokenMeta.email) matchedEmails.add(tokenMeta.email.toLowerCase());

      const collidesWithPrimary =
        Boolean(primaryHostEmail && tokenMeta.email) &&
        tokenMeta.email.toLowerCase() === primaryHostEmail.toLowerCase();

      const emailMismatchWarning =
        Boolean(matchedExisting?.expectedEmail && tokenMeta.email) &&
        matchedExisting.expectedEmail.toLowerCase() !== tokenMeta.email.toLowerCase();

      let status = "ready";
      if (!tokenMeta.exists) status = "missing_token";
      else if (matchedExisting) status = "imported";
      else if (collidesWithPrimary) status = "primary_collision";

      cliProfiles.push({
        profileHash,
        homeDir,
        email: tokenMeta.email,
        cockpitName: cockpitMeta?.name || "",
        authMethod: tokenMeta.authMethod,
        tokenExists: tokenMeta.exists,
        tokenUpdatedAt: tokenMeta.updatedAt,
        keychainReady,
        alreadyImported: Boolean(matchedExisting),
        importedAccountId: matchedExisting?.id || null,
        importedExpectedEmail: matchedExisting?.expectedEmail || null,
        emailMismatchWarning,
        collidesWithPrimary,
        status,
      });
    }
  }

  cliProfiles.sort((a, b) => {
    const labelA = a.email || a.profileHash;
    const labelB = b.email || b.profileHash;
    return labelA.localeCompare(labelB);
  });

  const cockpitOnlyAccounts = cockpitEntries
    .filter((entry) => !matchedEmails.has(entry.email.toLowerCase()))
    .map((entry) => {
      const matchedExisting = byEmail.get(entry.email.toLowerCase()) || null;
      return {
        cockpitId: entry.cockpitId,
        email: entry.email,
        name: entry.name,
        lastUsed: entry.lastUsed,
        alreadyImported: Boolean(matchedExisting),
        importedAccountId: matchedExisting?.id || null,
        status: matchedExisting ? "imported" : "no_cli_profile",
      };
    });

  return {
    cockpitDir,
    exists: true,
    indexSource,
    primaryHostEmail,
    cliProfiles,
    cockpitOnlyAccounts,
    scannedAt,
  };
}

function readIsolatedProfilesMap(cockpitDir) {
  const profilesRoot = path.join(cockpitDir, "antigravity_cli_profiles");
  const list = [];
  if (!fs.existsSync(profilesRoot)) return list;
  let entries = [];
  try {
    entries = fs.readdirSync(profilesRoot, { withFileTypes: true });
  } catch {
    return list;
  }
  for (const dirent of entries) {
    if (!dirent.isDirectory()) continue;
    const profileHash = dirent.name;
    const homeDir = path.join(profilesRoot, profileHash);
    const tokenMeta = readProfileTokenMeta(homeDir);
    list.push({
      profileHash,
      homeDir,
      tokenExists: tokenMeta.exists,
      tokenEmail: tokenMeta.email,
      authMethod: tokenMeta.authMethod,
      tokenUpdatedAt: tokenMeta.updatedAt,
      keychainReady: hasIsolatedKeychain(homeDir),
    });
  }
  return list;
}

/**
 * Primary Cockpit-centered scanner.
 * Prefers official `cockpit-cli-bundled` (`doctor` + `account list antigravity --json`),
 * falling back to read-only `antigravity_accounts.sqlite` when Cockpit is disconnected.
 * Pairs each Cockpit account with its isolated CLI profile directory (if any).
 */
export async function scanCockpitViaCli({
  cockpitDir = DEFAULT_COCKPIT_DIR,
  cockpitCliPath = DEFAULT_COCKPIT_CLI_PATH,
  existingAccounts = [],
} = {}) {
  const scannedAt = Date.now();
  const primaryHostEmail = readPrimaryHostEmail();
  const health = await checkCockpitHealth({ cliPath: cockpitCliPath });

  let indexSource = "none";
  let cockpitEntries = [];
  if (health.connected) {
    try {
      cockpitEntries = await listCockpitAccounts({ cliPath: cockpitCliPath });
      indexSource = "cockpit-cli";
    } catch {
      const fallback = readCockpitActiveAccounts(cockpitDir);
      indexSource = fallback.source;
      cockpitEntries = fallback.entries.map((e) => ({
        cockpitId: e.cockpitId,
        email: e.email,
        name: e.name,
        plan: null,
        tags: [],
      }));
    }
  } else {
    const fallback = readCockpitActiveAccounts(cockpitDir);
    indexSource = fallback.source;
    cockpitEntries = fallback.entries.map((e) => ({
      cockpitId: e.cockpitId,
      email: e.email,
      name: e.name,
      plan: null,
      tags: [],
    }));
  }

  const profiles = readIsolatedProfilesMap(cockpitDir);
  const profileByHash = new Map(profiles.map((p) => [p.profileHash, p]));

  const existingByCockpitId = new Map();
  const existingByEmail = new Map();
  const existingByHome = new Map();
  for (const acc of existingAccounts) {
    if (acc.cockpitId) existingByCockpitId.set(acc.cockpitId, acc);
    if (acc.expectedEmail) existingByEmail.set(acc.expectedEmail.toLowerCase(), acc);
    if (acc.homeDir) existingByHome.set(path.resolve(acc.homeDir), acc);
  }

  const usedHashes = new Set();
  const accounts = [];

  for (const entry of cockpitEntries) {
    const emailLower = entry.email.toLowerCase();
    const isPrimaryHost = Boolean(primaryHostEmail && emailLower === primaryHostEmail.toLowerCase());
    const matchedExisting =
      (entry.cockpitId && existingByCockpitId.get(entry.cockpitId)) ||
      existingByEmail.get(emailLower) ||
      null;

    // 1. Prefer profile whose token email matches this Cockpit account (non-primary collision safe).
    let matchedProfile = null;
    if (isPrimaryHost) {
      matchedProfile = null;
    } else {
      matchedProfile =
        profiles.find(
          (p) =>
            !usedHashes.has(p.profileHash) &&
            p.tokenExists &&
            p.tokenEmail &&
            p.tokenEmail.toLowerCase() === emailLower,
        ) || null;
      // 2. Otherwise check the previously linked sourceProfileHash so mismatches are surfaced honestly.
      if (!matchedProfile && matchedExisting?.sourceProfileHash) {
        const byHash = profileByHash.get(matchedExisting.sourceProfileHash);
        if (byHash && !usedHashes.has(byHash.profileHash)) {
          matchedProfile = byHash;
        }
      }
      // 3. Otherwise match by existing homeDir inside antigravity_cli_profiles.
      if (!matchedProfile && matchedExisting?.homeDir) {
        const resolved = path.resolve(matchedExisting.homeDir);
        const byHome = profiles.find(
          (p) => !usedHashes.has(p.profileHash) && path.resolve(p.homeDir) === resolved,
        );
        if (byHome) matchedProfile = byHome;
      }
    }

    if (matchedProfile) usedHashes.add(matchedProfile.profileHash);

    let profileStatus = "no_cli_profile";
    if (isPrimaryHost) {
      profileStatus = "primary_account";
    } else if (matchedProfile) {
      const tokenMatches =
        matchedProfile.tokenExists &&
        matchedProfile.tokenEmail &&
        matchedProfile.tokenEmail.toLowerCase() === emailLower;
      profileStatus = tokenMatches ? "ready" : "token_mismatch";
    }

    accounts.push({
      cockpitId: entry.cockpitId || null,
      email: entry.email,
      name: entry.name || "",
      plan: entry.plan || null,
      tags: Array.isArray(entry.tags) ? entry.tags : [],
      profileHash: matchedProfile?.profileHash || null,
      homeDir: matchedProfile?.homeDir || null,
      tokenExists: Boolean(matchedProfile?.tokenExists),
      tokenEmail: matchedProfile?.tokenEmail || null,
      tokenUpdatedAt: matchedProfile?.tokenUpdatedAt ?? null,
      keychainReady: Boolean(matchedProfile?.keychainReady),
      alreadyImported: Boolean(matchedExisting),
      importedAccountId: matchedExisting?.id || null,
      isPrimaryHost,
      profileStatus,
      readyForZeroLoginImport: profileStatus === "ready",
    });
  }

  // Sort: ready accounts first, then token_mismatch, no_cli_profile, primary_account last
  const statusOrder = { ready: 0, token_mismatch: 1, no_cli_profile: 2, primary_account: 3 };
  accounts.sort((a, b) => {
    const oa = Object.hasOwn(statusOrder, a.profileStatus) ? statusOrder[a.profileStatus] : 9;
    const ob = Object.hasOwn(statusOrder, b.profileStatus) ? statusOrder[b.profileStatus] : 9;
    if (oa !== ob) return oa - ob;
    return a.email.localeCompare(b.email);
  });

  // Also capture unlinked profiles (for diagnostic visibility)
  const unlinkedProfiles = profiles.filter((p) => {
    if (usedHashes.has(p.profileHash)) return false;
    if (existingByHome.has(path.resolve(p.homeDir))) return false;
    return true;
  });

  return {
    cockpitDir,
    exists: fs.existsSync(cockpitDir),
    cockpitConnected: health.connected,
    cockpitError: health.error,
    indexSource,
    primaryHostEmail,
    accounts,
    unlinkedProfiles,
    scannedAt,
  };
}
