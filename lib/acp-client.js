import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";

const EMPTY_CWD = "/tmp/dsh-agy-acp-empty";
const DEFAULT_CONTEXT_WINDOW = 1048576;
const ISOLATED_KEYCHAIN_NAME = "agy-profile.keychain";
const ISOLATED_KEYCHAIN_PASS = "dsh-agy-isolated-local";

/**
 * Ensures an isolated per-HOME macOS Keychain exists and is unlocked so official `agy`
 * never triggers the GUI "Keychain Not Found" dialog or falls back to the host login keychain.
 * Refuses to touch the host's real home directory.
 */
export function ensureIsolatedMacKeychain(targetHome, logger) {
  if (process.platform !== "darwin" || !targetHome) return;
  const resolvedTarget = path.resolve(targetHome);
  const resolvedHost = path.resolve(os.homedir());
  if (resolvedTarget === resolvedHost) return;

  const keychainsDir = path.join(resolvedTarget, "Library", "Keychains");
  const prefsDir = path.join(resolvedTarget, "Library", "Preferences");
  const baseKcPath = path.join(keychainsDir, ISOLATED_KEYCHAIN_NAME);
  const dbKcPath = `${baseKcPath}-db`;
  const env = { ...process.env, HOME: resolvedTarget };

  const runSecurity = (args) => {
    execFileSync("/usr/bin/security", args, { env, stdio: "pipe" });
  };

  try {
    mkdirSync(keychainsDir, { recursive: true, mode: 0o700 });
    mkdirSync(prefsDir, { recursive: true, mode: 0o700 });

    if (!existsSync(baseKcPath) && !existsSync(dbKcPath)) {
      runSecurity(["create-keychain", "-p", ISOLATED_KEYCHAIN_PASS, baseKcPath]);
    }

    const activeKcPath = existsSync(baseKcPath) ? baseKcPath : dbKcPath;
    runSecurity(["set-keychain-settings", activeKcPath]);
    runSecurity(["list-keychains", "-d", "user", "-s", activeKcPath]);
    runSecurity(["default-keychain", "-d", "user", "-s", activeKcPath]);
    runSecurity(["unlock-keychain", "-p", ISOLATED_KEYCHAIN_PASS, activeKcPath]);
  } catch (err) {
    logger?.warn?.(
      `llm-agy-acp: failed to prepare isolated macOS keychain for "${resolvedTarget}": ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

export const FALLBACK_MODELS = [
  { id: "gemini-helium", name: "Gemini Helium" },
  { id: "gemini-4-hydrogen", name: "Gemini Hydrogen" },
];

export const FALLBACK_EFFORTS = [
  { id: "low", name: "Low" },
  { id: "medium", name: "Medium" },
  { id: "high", name: "High" },
  { id: "xhigh", name: "Extra" },
];

function ensureEmptyCwd() {
  mkdirSync(EMPTY_CWD, { recursive: true });
  return EMPTY_CWD;
}

function createAbortError(message = "Request aborted") {
  const err = new Error(message);
  err.name = "AbortError";
  return err;
}

/**
 * Parses model/thought_level options and tier metadata from an ACP session/new response.
 */
function extractCatalogFromSessionResult(result) {
  const configOptions = Array.isArray(result?.configOptions) ? result.configOptions : [];
  const modelOpt = configOptions.find((opt) => opt?.id === "model");
  const thoughtOpt = configOptions.find((opt) => opt?.id === "thought_level");

  let models = [];
  if (Array.isArray(modelOpt?.options) && modelOpt.options.length > 0) {
    models = modelOpt.options
      .filter((o) => typeof o?.value === "string" && o.value.length > 0)
      .map((o) => ({
        id: o.value,
        name: typeof o.name === "string" && o.name.length > 0 ? o.name : o.value,
        ...(typeof o.description === "string" ? { description: o.description } : {}),
      }));
  } else if (Array.isArray(result?.models?.availableModels)) {
    const seen = new Set();
    for (const m of result.models.availableModels) {
      if (typeof m?.modelId !== "string" || m.modelId.length === 0) continue;
      if (seen.has(m.modelId)) continue;
      seen.add(m.modelId);
      models.push({
        id: m.modelId,
        name: typeof m.name === "string" && m.name.length > 0 ? m.name : m.modelId,
      });
    }
  }

  let efforts = [];
  if (Array.isArray(thoughtOpt?.options) && thoughtOpt.options.length > 0) {
    efforts = thoughtOpt.options
      .filter((o) => typeof o?.value === "string" && o.value.length > 0)
      .map((o) => ({
        id: o.value,
        name: typeof o.name === "string" && o.name.length > 0 ? o.name : o.value,
        ...(typeof o.description === "string" ? { description: o.description } : {}),
      }));
  }

  const tier = result?._meta?.antigravity?.tier ?? null;
  const defaultModelId =
    typeof modelOpt?.currentValue === "string" ? modelOpt.currentValue : models[0]?.id;
  const defaultEffort =
    typeof thoughtOpt?.currentValue === "string" ? thoughtOpt.currentValue : efforts[0]?.id;

  return {
    models: models.length > 0 ? models : FALLBACK_MODELS,
    efforts: efforts.length > 0 ? efforts : FALLBACK_EFFORTS,
    defaultModelId,
    defaultEffort,
    contextWindow: DEFAULT_CONTEXT_WINDOW,
    tier,
    fetchedAt: Date.now(),
    fallback: models.length === 0,
  };
}

/**
 * Isolated per-account official `agy acp --stdio` client.
 * Never reads, copies, or logs OAuth credentials; isolates state solely via HOME.
 */
export class AcpAccountClient {
  constructor({
    account,
    agyPath,
    idleTimeoutMs = 900000,
    requestTimeoutMs = 300000,
    logger,
    onCatalogDiscovered,
    onTurnCompleted,
  }) {
    this.account = account;
    this.agyPath = agyPath;
    this.idleTimeoutMs = idleTimeoutMs;
    this.requestTimeoutMs = requestTimeoutMs;
    this.logger = logger;
    this.onCatalogDiscovered = onCatalogDiscovered;
    this.onTurnCompleted = onTurnCompleted;

    this.proc = null;
    this.rl = null;
    this.initialized = false;
    this.initPromise = null;
    this.nextId = 1;
    this.pending = new Map();
    this.sessionHandlers = new Map();
    this.idleTimer = null;
    this.queue = Promise.resolve();
    this.catalogCache = null;
    this.stderrTail = "";
    this.disposed = false;
    this.onHostExit = null;
  }

  updateAccount(nextAccount, runtimeSettings) {
    const prevHome = this.account?.homeDir;
    const prevProxy = this.account?.proxyUrl || "";
    const prevAgy = this.agyPath;
    this.account = nextAccount;
    if (runtimeSettings) {
      if (runtimeSettings.agyPath) this.agyPath = runtimeSettings.agyPath;
      if (Number.isFinite(runtimeSettings.idleTimeoutMs)) this.idleTimeoutMs = runtimeSettings.idleTimeoutMs;
      if (Number.isFinite(runtimeSettings.requestTimeoutMs)) this.requestTimeoutMs = runtimeSettings.requestTimeoutMs;
    }
    if (
      prevHome !== nextAccount.homeDir ||
      prevProxy !== (nextAccount.proxyUrl || "") ||
      prevAgy !== this.agyPath
    ) {
      this.catalogCache = null;
      this.stopProcess();
    }
  }

  getCachedCatalog() {
    return this.catalogCache;
  }

  clearIdleTimer() {
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  touchIdleTimer() {
    this.clearIdleTimer();
    if (this.disposed || this.idleTimeoutMs <= 0 || this.proc === null) return;
    this.idleTimer = setTimeout(() => {
      if (this.pending.size === 0) {
        this.stopProcess();
      }
    }, this.idleTimeoutMs);
    this.idleTimer.unref?.();
  }

  stopProcess() {
    this.clearIdleTimer();
    if (this.onHostExit) {
      process.removeListener("exit", this.onHostExit);
      this.onHostExit = null;
    }
    const proc = this.proc;
    const rl = this.rl;
    this.proc = null;
    this.rl = null;
    this.initialized = false;
    this.initPromise = null;

    if (rl) {
      try {
        rl.close();
      } catch {}
    }

    const closeError = new Error(`ACP process for account "${this.account.id}" stopped`);
    for (const [, waiter] of this.pending) {
      clearTimeout(waiter.timer);
      waiter.reject(closeError);
    }
    this.pending.clear();
    this.sessionHandlers.clear();

    if (proc && !proc.killed) {
      try {
        proc.kill("SIGTERM");
      } catch {}
      const forceTimer = setTimeout(() => {
        try {
          if (!proc.killed) proc.kill("SIGKILL");
        } catch {}
      }, 2000);
      forceTimer.unref?.();
    }
  }

  dispose() {
    this.disposed = true;
    this.stopProcess();
  }

  enqueue(fn) {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => {});
    return run;
  }

  spawnProcess() {
    if (this.disposed) {
      throw new Error(`ACP client for "${this.account.id}" has been disposed`);
    }
    if (this.proc !== null && this.proc.exitCode === null && !this.proc.killed) {
      return;
    }
    this.stderrTail = "";
    ensureIsolatedMacKeychain(this.account.homeDir, this.logger);
    const env = {
      ...process.env,
      ...(this.account.env ?? {}),
      HOME: this.account.homeDir,
      AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "1",
      AGY_CLI_NONINTERACTIVE_HEADLESS: "1",
      AGY_CLI_DISABLE_AUTO_UPDATE: "1",
    };
    const proxy = typeof this.account.proxyUrl === "string" ? this.account.proxyUrl.trim() : "";
    if (proxy) {
      env.HTTP_PROXY = proxy;
      env.HTTPS_PROXY = proxy;
      env.http_proxy = proxy;
      env.https_proxy = proxy;
      delete env.ALL_PROXY;
      delete env.all_proxy;
    }

    const proc = spawn(this.agyPath, ["acp", "--stdio"], {
      env,
      cwd: ensureEmptyCwd(),
      stdio: ["pipe", "pipe", "pipe"],
    });

    this.proc = proc;
    const onHostExit = () => {
      try {
        if (!proc.killed) proc.kill("SIGTERM");
      } catch {}
    };
    this.onHostExit = onHostExit;
    process.once("exit", onHostExit);
    const rl = readline.createInterface({ input: proc.stdout, crlfDelay: Infinity });
    this.rl = rl;

    rl.on("line", (line) => {
      if (!line.trim()) return;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      this.handleMessage(msg);
    });

    proc.stderr.on("data", (chunk) => {
      this.stderrTail = (this.stderrTail + chunk.toString("utf8")).slice(-2000);
    });

    proc.on("error", (err) => {
      this.logger?.warn?.(`llm-agy-acp[${this.account.id}]: process error: ${err.message}`);
      this.failAllPending(err);
      this.stopProcess();
    });

    proc.on("exit", (code, signal) => {
      const detail = this.stderrTail.trim();
      const err = new Error(
        `agy acp exited for "${this.account.id}" (code=${code ?? "null"}, signal=${signal ?? "null"})${detail ? `: ${detail.slice(-300)}` : ""}`,
      );
      if (this.proc === proc) {
        this.proc = null;
        this.rl = null;
        this.initialized = false;
        this.initPromise = null;
        this.clearIdleTimer();
      }
      this.failAllPending(err);
    });
  }

  failAllPending(err) {
    for (const [, waiter] of this.pending) {
      clearTimeout(waiter.timer);
      waiter.reject(err);
    }
    this.pending.clear();
  }

  handleMessage(msg) {
    // JSON-RPC response
    if (Object.hasOwn(msg, "id") && !Object.hasOwn(msg, "method")) {
      const waiter = this.pending.get(msg.id);
      if (!waiter) return;
      this.pending.delete(msg.id);
      clearTimeout(waiter.timer);
      if (msg.error) {
        const err = new Error(msg.error.message || "ACP JSON-RPC error");
        err.rpcCode = msg.error.code;
        err.rpcData = msg.error.data;
        waiter.reject(err);
      } else {
        waiter.resolve(msg.result);
      }
      this.touchIdleTimer();
      return;
    }

    // JSON-RPC notification
    if (!Object.hasOwn(msg, "id") && typeof msg.method === "string") {
      if (msg.method === "session/update") {
        const sessionId = msg.params?.sessionId;
        const handler = typeof sessionId === "string" ? this.sessionHandlers.get(sessionId) : undefined;
        if (handler) handler(msg.params.update);
      }
      return;
    }

    // Server-to-client JSON-RPC request
    if (Object.hasOwn(msg, "id") && typeof msg.method === "string") {
      if (msg.method === "session/request_permission") {
        // Deny/cancel native agy tool execution so DSH owns all approvals and side effects.
        this.writeRaw({
          jsonrpc: "2.0",
          id: msg.id,
          result: { outcome: { outcome: "cancelled" } },
        });
        return;
      }
      this.writeRaw({
        jsonrpc: "2.0",
        id: msg.id,
        error: { code: -32601, message: `Unsupported client method: ${msg.method}` },
      });
    }
  }

  writeRaw(payload) {
    if (!this.proc || !this.proc.stdin || this.proc.stdin.destroyed) {
      throw new Error(`ACP stdin is closed for "${this.account.id}"`);
    }
    this.proc.stdin.write(`${JSON.stringify(payload)}\n`);
  }

  sendNotification(method, params) {
    try {
      this.writeRaw({ jsonrpc: "2.0", method, params });
    } catch {}
  }

  sendRequest(method, params, { timeoutMs = this.requestTimeoutMs, signal } = {}) {
    if (signal?.aborted) {
      return Promise.reject(createAbortError());
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        if (timer !== null) clearTimeout(timer);
        if (signal && onAbort) signal.removeEventListener("abort", onAbort);
      };
      const timer = timeoutMs > 0
        ? setTimeout(() => {
            if (settled) return;
            settled = true;
            this.pending.delete(id);
            cleanup();
            reject(new Error(`ACP request "${method}" timed out after ${timeoutMs}ms`));
          }, timeoutMs)
        : null;
      const onAbort = signal
        ? () => {
            if (settled) return;
            settled = true;
            this.pending.delete(id);
            cleanup();
            reject(createAbortError());
          }
        : null;
      if (signal && onAbort) {
        signal.addEventListener("abort", onAbort, { once: true });
      }
      this.pending.set(id, {
        timer,
        resolve: (value) => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve(value);
        },
        reject: (err) => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(err);
        },
      });
      try {
        this.writeRaw({ jsonrpc: "2.0", id, method, params });
      } catch (err) {
        if (!settled) {
          settled = true;
          this.pending.delete(id);
          cleanup();
          reject(err);
        }
      }
    });
  }

  async ensureInitialized(signal) {
    if (this.initialized && this.proc !== null && this.proc.exitCode === null) {
      return;
    }
    if (this.initPromise) {
      return this.initPromise;
    }
    this.initPromise = (async () => {
      this.spawnProcess();
      await this.sendRequest(
        "initialize",
        {
          protocolVersion: 1,
          clientCapabilities: {
            fs: { readTextFile: false, writeTextFile: false },
            terminal: false,
          },
          clientInfo: {
            name: "dsh-plugin-agy-acp",
            version: "0.1.0",
          },
        },
        { timeoutMs: 30000, signal },
      );
      this.initialized = true;
      this.touchIdleTimer();
    })();
    try {
      await this.initPromise;
    } catch (err) {
      this.initPromise = null;
      throw err;
    }
  }

  async closeSessionSafe(sessionId) {
    if (!sessionId || !this.proc || this.proc.exitCode !== null) return;
    try {
      await this.sendRequest("session/close", { sessionId }, { timeoutMs: 5000 });
    } catch {}
  }

  /**
   * Discovers available models, reasoning efforts, and account tier via a clean session/new.
   */
  async discoverCatalog(signal, { force = false, maxAgeMs = 300000 } = {}) {
    if (!force && this.catalogCache && !this.catalogCache.fallback && Date.now() - this.catalogCache.fetchedAt < maxAgeMs) {
      return this.catalogCache;
    }
    return this.enqueue(async () => {
      if (!force && this.catalogCache && !this.catalogCache.fallback && Date.now() - this.catalogCache.fetchedAt < maxAgeMs) {
        return this.catalogCache;
      }
      this.clearIdleTimer();
      let sessionId = null;
      try {
        await this.ensureInitialized(signal);
        const result = await this.sendRequest(
          "session/new",
          { cwd: ensureEmptyCwd(), mcpServers: [] },
          { timeoutMs: 30000, signal },
        );
        sessionId = result?.sessionId ?? null;
        const catalog = extractCatalogFromSessionResult(result);
        this.catalogCache = catalog;
        if (typeof this.onCatalogDiscovered === "function") {
          Promise.resolve(this.onCatalogDiscovered(this.account.id, catalog)).catch(() => {});
        }
        return catalog;
      } catch (err) {
        // Keep previously discovered real catalog if refresh fails transiently.
        if (this.catalogCache && !this.catalogCache.fallback) {
          return this.catalogCache;
        }
        const fallback = {
          models: FALLBACK_MODELS,
          efforts: FALLBACK_EFFORTS,
          defaultModelId: FALLBACK_MODELS[0].id,
          defaultEffort: "high",
          contextWindow: DEFAULT_CONTEXT_WINDOW,
          tier: null,
          fetchedAt: Date.now(),
          fallback: true,
          error: err instanceof Error ? err.message : String(err),
        };
        this.catalogCache = fallback;
        return fallback;
      } finally {
        if (sessionId) {
          await this.closeSessionSafe(sessionId);
        }
        this.touchIdleTimer();
      }
    });
  }

  /**
   * Runs one isolated ACP prompt turn for this account.
   * Returns { stopReason, usage, sessionId }.
   */
  async runPrompt({ modelId, thoughtLevel, promptBlocks, mcpServers = [], onUpdate, onSessionReady, signal }) {
    return this.enqueue(async () => {
      this.clearIdleTimer();
      let sessionId = null;
      let cancelRequested = false;

      const cancelSession = () => {
        if (cancelRequested || !sessionId) return;
        cancelRequested = true;
        this.sendNotification("session/cancel", { sessionId });
      };

      const onAbort = () => cancelSession();
      if (signal) {
        if (signal.aborted) throw createAbortError();
        signal.addEventListener("abort", onAbort, { once: true });
      }

      try {
        await this.ensureInitialized(signal);
        const created = await this.sendRequest(
          "session/new",
          { cwd: ensureEmptyCwd(), mcpServers },
          { timeoutMs: 30000, signal },
        );
        sessionId = created?.sessionId;
        if (typeof sessionId !== "string" || sessionId.length === 0) {
          throw new Error("ACP session/new did not return a valid sessionId");
        }
        const catalog = extractCatalogFromSessionResult(created);
        if (!catalog.fallback) {
          this.catalogCache = catalog;
          if (typeof this.onCatalogDiscovered === "function") {
            Promise.resolve(this.onCatalogDiscovered(this.account.id, catalog)).catch(() => {});
          }
        }

        if (typeof onSessionReady === "function") {
          onSessionReady({ sessionId, cancel: cancelSession });
        }

        if (modelId && catalog.models.some((m) => m.id === modelId)) {
          await this.sendRequest(
            "session/set_config_option",
            { sessionId, configId: "model", value: modelId },
            { timeoutMs: 15000, signal },
          );
        }

        if (thoughtLevel && catalog.efforts.some((e) => e.id === thoughtLevel)) {
          await this.sendRequest(
            "session/set_config_option",
            { sessionId, configId: "thought_level", value: thoughtLevel },
            { timeoutMs: 15000, signal },
          );
        }

        this.sessionHandlers.set(sessionId, (update) => {
          if (typeof onUpdate === "function") onUpdate(update);
        });

        const promptResult = await this.sendRequest(
          "session/prompt",
          { sessionId, prompt: promptBlocks },
          { timeoutMs: this.requestTimeoutMs, signal },
        );

        if (typeof this.onTurnCompleted === "function") {
          Promise.resolve(this.onTurnCompleted(this.account.id)).catch(() => {});
        }

        return {
          stopReason: promptResult?.stopReason ?? "end_turn",
          usage: promptResult?.usage ?? null,
          sessionId,
        };
      } finally {
        if (signal) signal.removeEventListener("abort", onAbort);
        if (sessionId) {
          this.sessionHandlers.delete(sessionId);
          await this.closeSessionSafe(sessionId);
        }
        this.touchIdleTimer();
      }
    });
  }
}
