import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { createAgyAcpAdapterClass } from "../lib/adapter.js";
import {
  DEFAULT_COCKPIT_CLI_PATH,
  checkCockpitHealth,
  fetchCockpitQuota,
  listCockpitAccounts,
} from "../lib/cockpit-bridge.js";
import { scanCockpitAccounts } from "../lib/cockpit-scanner.js";
import { createMcpToolBridge } from "../lib/mcp-tool-bridge.js";
import { buildPromptBlocks } from "../lib/prompt-serializer.js";
import { DEFAULT_STATE_PATH, StateStore } from "../lib/state-store.js";
import { normalizeProxyUrl } from "../lib/usage-service.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const LIVE_MODE = process.argv.includes("--live");

class MockLlmAdapter {
  providerInfo(provider) {
    return { id: provider, name: provider };
  }
}

class MockLlmError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
    this.name = "LlmError";
  }
}

const mockBrand = (s) => s;

function writeSyntheticProfile(root, hash, email) {
  const homeDir = path.join(root, "antigravity_cli_profiles", hash);
  const tokenDir = path.join(homeDir, ".gemini", "antigravity-cli");
  fs.mkdirSync(tokenDir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(
    path.join(tokenDir, "antigravity-oauth-token"),
    JSON.stringify({
      id_token_email: email,
      auth_method: "oauth",
    }),
    { mode: 0o600 },
  );
  return homeDir;
}

function checkManifestAndPatch() {
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8"));
  assert.equal(pkg.name, "dsh-plugin-agy-acp");
  assert.equal(pkg.type, "module");
  assert.equal(pkg.license, "MIT");
  assert.ok(pkg.engines?.dsh, "engines.dsh must be declared");
  assert.equal(pkg.dsh?.bundle?.patch, "./cordis.patch.yml");
  assert.equal(pkg.dsh?.client?.platform, "web");
  assert.equal(pkg.exports?.["./client"], "./lib/client.js");
  assert.equal(pkg.exports?.["./cordis.patch.yml"], "./cordis.patch.yml");
  assert.ok(fs.existsSync(path.join(rootDir, "lib/client.js")));
  assert.ok(fs.existsSync(path.join(rootDir, "lib/cockpit-bridge.js")));
  assert.ok(!fs.existsSync(path.join(rootDir, "lib/auth-manager.js")), "auth-manager.js should be removed");
  assert.ok(fs.existsSync(path.join(rootDir, "README.md")));
  assert.ok(fs.existsSync(path.join(rootDir, "LICENSE")));

  const patch = fs.readFileSync(path.join(rootDir, "cordis.patch.yml"), "utf8");
  assert.ok(patch.includes("- insert:"));
  assert.ok(patch.includes("id: llm-agy-acp"));
  assert.ok(patch.includes("accounts: []"), "public cordis.patch.yml must keep accounts empty");
  console.log("[PASS] manifest, client export, cockpit-bridge, and generic cordis.patch.yml");
}

function checkStateStoreAndScannerSynthetic() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-acp-verify-"));
  const statePath = path.join(tmpDir, "state.json");
  const cockpitDir = path.join(tmpDir, "cockpit");
  try {
    const homeAlpha = writeSyntheticProfile(cockpitDir, "hash-alpha", "alpha@example.com");
    const homeBeta = writeSyntheticProfile(cockpitDir, "hash-beta", "beta@example.com");
    const homeMismatch = writeSyntheticProfile(cockpitDir, "hash-gamma", "other@example.com");

    fs.writeFileSync(
      path.join(cockpitDir, "accounts.json"),
      JSON.stringify({
        accounts: [
          { id: "cid-alpha", email: "alpha@example.com", name: "Alpha" },
          { id: "cid-beta", email: "beta@example.com", name: "Beta" },
          { id: "cid-gamma", email: "gamma@example.com", name: "Gamma" },
          { id: "cid-delta", email: "delta@example.com", name: "Delta" },
        ],
      }),
    );

    const store = new StateStore(statePath);
    const snap = store.load({
      accounts: [
        {
          id: "agy-alpha",
          displayName: "Antigravity PRO (alpha@example.com)",
          homeDir: homeAlpha,
          enabled: true,
        },
        {
          id: "agy-gamma",
          displayName: "Antigravity PRO (gamma@example.com)",
          expectedEmail: "gamma@example.com",
          homeDir: homeMismatch,
          enabled: true,
        },
      ],
    });
    assert.equal(snap.accounts.length, 2);
    assert.ok(fs.existsSync(statePath));
    const rawText = fs.readFileSync(statePath, "utf8");
    assert.ok(!rawText.includes("refresh_token"), "state.json must never contain refresh_token");
    assert.ok(!rawText.includes("access_token"), "state.json must never contain access_token");
    assert.ok(!rawText.includes("id_token"), "state.json must never contain id_token");

    assert.equal(normalizeProxyUrl("http://127.0.0.1:7890"), "http://127.0.0.1:7890");
    assert.equal(normalizeProxyUrl("https://proxy.example.com:8443"), "https://proxy.example.com:8443");
    assert.throws(() => normalizeProxyUrl("socks5://127.0.0.1:1080"));

    const enriched = store.getEnrichedState();
    const alpha = enriched.accounts.find((a) => a.id === "agy-alpha");
    const gamma = enriched.accounts.find((a) => a.id === "agy-gamma");
    assert.equal(alpha.actualEmail, "alpha@example.com");
    assert.equal(alpha.expectedEmail, "alpha@example.com");
    assert.equal(alpha.emailMismatch, false);
    assert.equal(alpha.readyForAcp, true);
    assert.equal(gamma.actualEmail, "other@example.com");
    assert.equal(gamma.emailMismatch, true);
    assert.equal(gamma.readyForAcp, false);

    const scan = scanCockpitAccounts({
      cockpitDir,
      existingAccounts: snap.accounts,
    });
    assert.equal(scan.exists, true);
    assert.equal(scan.indexSource, "accounts.json");
    assert.equal(scan.cliProfiles.length, 3);
    const betaProfile = scan.cliProfiles.find((p) => p.homeDir === homeBeta);
    assert.ok(betaProfile && betaProfile.status === "ready" && !betaProfile.alreadyImported);
    const alphaProfile = scan.cliProfiles.find((p) => p.homeDir === homeAlpha);
    assert.ok(alphaProfile && alphaProfile.status === "imported" && alphaProfile.alreadyImported);
    assert.ok(scan.cockpitOnlyAccounts.some((a) => a.email === "delta@example.com"));

    console.log("[PASS] state store zero-secret, mismatch guard, proxy validation, and scanner");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function checkClientBundle() {
  const code = fs.readFileSync(path.join(rootDir, "lib/client.js"), "utf8");
  assert.ok(!code.includes("+ 新增隔离账号"), "client.js must not contain legacy create-account button");
  assert.ok(!code.includes("LoginModal"), "client.js must not contain legacy LoginModal");
  assert.ok(!code.includes("复制到独立托管目录"), "client.js must not contain managed-copy radio");

  const registrations = [];
  let loadCalls = 0;
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(mod) {
          loadCalls += 1;
          registrations.push(mod);
        },
      },
    },
    document: { getElementById: () => null, createElement: () => ({}), head: { appendChild: () => {} } },
    console,
  };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: "lib/client.js" });
  vm.runInContext(code, sandbox, { filename: "lib/client.js" });
  assert.equal(loadCalls, 1, "session guard must prevent duplicate factory registration");
  assert.equal(registrations[0].id, "dsh-plugin-agy-acp");

  const mockReact = {
    createElement: () => ({}),
    Fragment: Symbol("Fragment"),
    useState: (v) => [typeof v === "function" ? v() : v, () => {}],
    useEffect: () => {},
    useMemo: (fn) => fn(),
    useCallback: (fn) => fn,
    useRef: (v) => ({ current: v }),
  };
  const exportsObj = registrations[0].factory((id) => {
    if (id === "react") return mockReact;
    throw new Error(`unexpected require: ${id}`);
  });
  assert.equal(exportsObj.PANEL_ID, "agy-acp-accounts");
  assert.deepEqual([...exportsObj.inject], ["slots"]);

  const registeredSlots = [];
  exportsObj.apply({
    slots: {
      inject(name, fn) {
        fn();
      },
      register(opts, comp) {
        registeredSlots.push({ name: opts.name, id: opts.id, key: opts.key, comp });
      },
    },
  });
  assert.ok(registeredSlots.some((s) => s.name === "main" && s.key === "agy-acp-accounts"));
  assert.ok(registeredSlots.some((s) => s.name === "sidebar.panellist" && s.id === "agy-acp-accounts"));
  console.log("[PASS] client bundle syntax, session guard, and slot registration");
}

async function checkSerializerAndMcpBridge() {
  const blocks = buildPromptBlocks({
    system: "You are a helpful assistant.",
    messages: [
      { role: "user", content: [{ type: "text", text: "hi" }] },
      {
        role: "assistant",
        content: [
          { type: "reasoning", text: "let me think" },
          { type: "tool-call", id: "call-1", name: "read_file", arguments: '{"path":"a.txt"}' },
        ],
      },
      { role: "tool", toolCallId: "call-1", content: [{ type: "text", text: "hello" }] },
    ],
    tools: [
      {
        name: "read_file",
        description: "Read a file",
        parameters: { type: "object", properties: { path: { type: "string" } } },
      },
    ],
  });
  assert.equal(blocks.length, 1);
  assert.ok(blocks[0].text.includes("[Host Tool Policy]"));

  let captured = null;
  const bridge = await createMcpToolBridge({
    tools: [
      {
        name: "read_file",
        description: "Read a file",
        parameters: { type: "object", properties: { path: { type: "string" } } },
      },
    ],
    onToolCallCaptured: (call) => {
      captured = call;
    },
  });
  try {
    const callRes = await fetch(bridge.mcpServer.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "read_file", arguments: { path: "README.md" } },
      }),
    }).then((r) => r.json());
    assert.equal(callRes.result?.isError, false);
    assert.ok(captured && captured.name === "read_file");
  } finally {
    await bridge.close();
  }
  console.log("[PASS] prompt serializer and loopback MCP tool bridge");
}

function checkAdapterHotSyncLifecycle() {
  const AgyAcpAdapter = createAgyAcpAdapterClass({
    LlmAdapter: MockLlmAdapter,
    LlmError: MockLlmError,
    brandString: mockBrand,
  });

  const sampleAccounts = [
    { id: "agy-one", displayName: "One", homeDir: path.join(os.tmpdir(), "agy-one") },
    { id: "agy-two", displayName: "Two", homeDir: path.join(os.tmpdir(), "agy-two") },
    { id: "agy-three", displayName: "Three", homeDir: path.join(os.tmpdir(), "agy-three") },
  ];

  const adapter = new AgyAcpAdapter({
    accounts: sampleAccounts.slice(0, 2),
    agyPath: path.join(os.homedir(), ".local", "bin", "agy"),
    idleTimeoutMs: 60000,
    requestTimeoutMs: 60000,
    logger: console,
  });

  try {
    assert.equal(adapter.clients.size, 2);
    adapter.syncAccounts([sampleAccounts[1], sampleAccounts[2]]);
    assert.equal(adapter.clients.size, 2);
    assert.ok(!adapter.clients.has("agy-one"));
    assert.ok(adapter.clients.has("agy-two"));
    assert.ok(adapter.clients.has("agy-three"));
    console.log("[PASS] adapter.syncAccounts() hot-reload add/remove");
  } finally {
    adapter.dispose();
  }
}

function checkNoPersonalSecretsInRepo() {
  const files = [
    "package.json",
    "cordis.patch.yml",
    "README.md",
    "LICENSE",
    "test/verify.mjs",
    ...fs.readdirSync(path.join(rootDir, "lib")).filter((f) => f.endsWith(".js")).map((f) => path.join("lib", f)),
  ];
  const emailPattern = /[a-zA-Z0-9._%+-]+@gmail\.com/g;
  const homePattern = /\/Users\/[a-zA-Z0-9._-]+\//g;
  const hits = [];
  for (const rel of files) {
    const full = path.join(rootDir, rel);
    if (!fs.existsSync(full)) continue;
    const text = fs.readFileSync(full, "utf8");
    const emails = text.match(emailPattern);
    if (emails) hits.push(`${rel}: emails=${emails.join(",")}`);
    const homes = text.match(homePattern);
    if (homes) hits.push(`${rel}: paths=${homes.join(",")}`);
  }
  assert.equal(hits.length, 0, `unexpected personal data in repo: ${hits.join("; ")}`);
  console.log("[PASS] repo privacy check (no personal emails or /Users/<name>/ paths)");
}

async function checkLiveEnvironment() {
  const health = await checkCockpitHealth({ cliPath: DEFAULT_COCKPIT_CLI_PATH });
  if (!health.available || !health.connected) {
    console.log(`[SKIP] live Cockpit check skipped (${health.error || "not connected"})`);
  } else {
    const accounts = await listCockpitAccounts({ cliPath: DEFAULT_COCKPIT_CLI_PATH });
    assert.ok(Array.isArray(accounts), "listCockpitAccounts must return array");
    if (accounts.length > 0) {
      const quota = await fetchCockpitQuota({
        cockpitId: accounts[0].cockpitId,
        refresh: false,
        cliPath: DEFAULT_COCKPIT_CLI_PATH,
      });
      assert.equal(typeof quota.ok, "boolean");
    }
    console.log(`[PASS] live Cockpit CLI (connected=true, accounts=${accounts.length})`);
  }

  if (!fs.existsSync(DEFAULT_STATE_PATH)) {
    console.log(`[SKIP] live state.json not present at ${DEFAULT_STATE_PATH}`);
    return;
  }

  const raw = fs.readFileSync(DEFAULT_STATE_PATH, "utf8");
  assert.ok(!raw.includes("refresh_token"), "live state.json must never contain refresh_token");
  assert.ok(!raw.includes("access_token"), "live state.json must never contain access_token");
  assert.ok(!raw.includes("id_token"), "live state.json must never contain id_token");

  const store = new StateStore(DEFAULT_STATE_PATH);
  store.load();
  const enriched = store.getEnrichedState();
  const enabledAccounts = enriched.accounts.filter((a) => a.enabled);
  for (const acc of enabledAccounts) {
    assert.equal(acc.readyForAcp, true, `enabled account ${acc.id} must satisfy readyForAcp`);
  }
  console.log(
    `[PASS] live state.json zero-secret check (total=${enriched.accounts.length}, enabled=${enabledAccounts.length})`,
  );
}

async function main() {
  checkManifestAndPatch();
  checkStateStoreAndScannerSynthetic();
  checkClientBundle();
  await checkSerializerAndMcpBridge();
  checkAdapterHotSyncLifecycle();
  checkNoPersonalSecretsInRepo();
  if (LIVE_MODE) {
    await checkLiveEnvironment();
  }
  console.log(`[ALL PASS] dsh-plugin-agy-acp verification complete (mode=${LIVE_MODE ? "live" : "offline"})`);
}

main().catch((err) => {
  console.error("[FAIL]", err);
  process.exit(1);
});
