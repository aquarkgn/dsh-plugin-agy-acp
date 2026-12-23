// Session guard: prevent duplicate factory registration errors during HMR / hot reloads.
(function installSessionGuard(marker) {
  if (typeof window === "undefined" || !window.__ModuleLoader__ || window.__ModuleLoader__[marker]) return;
  var loader = window.__ModuleLoader__;
  var original = loader.load;
  var seen = Object.create(null);
  loader.load = function guardedLoad(module) {
    var id = module && module.id;
    if (id) {
      if (seen[id]) return;
      seen[id] = true;
    }
    return original.apply(this, arguments);
  };
  loader[marker] = true;
})("__agyAcpDedupe");

window.__ModuleLoader__.load({
  id: "dsh-plugin-agy-acp",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

    const React = require("react");
    const h = React.createElement;
    const { useState, useEffect, useMemo, useCallback, useRef } = React;

    const PANEL_ID = "agy-acp-accounts";
    const STYLE_ID = "dsh-plugin-agy-acp/style";
    const API_BASE = "/api/agy-acp";

    const CSS = `
.agy-page{height:100%;width:100%;overflow-y:auto;padding:24px 28px 40px;box-sizing:border-box;color:var(--dsw-alias-label-primary,#f0f0f2);font-family:var(--dsw-font-family,system-ui,-apple-system,sans-serif);background:transparent}
.agy-page *{box-sizing:border-box}
.agy-wrap{max-width:1280px;margin:0 auto;display:flex;flex-direction:column;gap:16px}
.agy-header{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;flex-wrap:wrap}
.agy-title{margin:0;font-size:20px;font-weight:600;letter-spacing:-0.01em;color:var(--dsw-alias-label-primary,#f0f0f2)}
.agy-sub{margin:4px 0 0;font-size:12.5px;color:var(--dsw-alias-label-tertiary,#8e8e98)}
.agy-stats{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.agy-stat{display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border-radius:9px;background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,.04));border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.09));font-size:12px;color:var(--dsw-alias-label-secondary,#b8b8c2)}
.agy-stat strong{color:var(--dsw-alias-label-primary,#f0f0f2);font-weight:600}
.agy-stat-ok{border-color:rgba(34,197,94,.35);color:#86efac}
.agy-stat-warn{border-color:rgba(239,68,68,.4);color:#fca5a5}
.agy-toolbar{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:12px 14px;border-radius:12px;background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,.035));border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.09))}
.agy-toolbar-left,.agy-toolbar-right{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.agy-input,.agy-select,.agy-textarea{appearance:none;border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.12));background:var(--dsw-alias-bg-layer-1,rgba(0,0,0,.22));color:var(--dsw-alias-label-primary,#f0f0f2);border-radius:8px;padding:7px 11px;font:inherit;font-size:12.5px;outline:none;transition:border-color .15s}
.agy-input:focus,.agy-select:focus,.agy-textarea:focus{border-color:#4d6bfe}
.agy-search{min-width:210px}
.agy-textarea{width:100%;min-height:66px;resize:vertical}
.agy-btn{appearance:none;border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.12));background:var(--dsw-alias-bg-layer-3,rgba(255,255,255,.06));color:var(--dsw-alias-label-primary,#f0f0f2);border-radius:8px;padding:7px 12px;font:inherit;font-size:12.5px;font-weight:500;cursor:pointer;display:inline-flex;align-items:center;gap:6px;white-space:nowrap;transition:background .15s,border-color .15s,opacity .15s}
.agy-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(255,255,255,.11))}
.agy-btn:disabled{opacity:.5;cursor:not-allowed}
.agy-btn-primary{background:#4d6bfe;border-color:#4d6bfe;color:#ffffff}
.agy-btn-primary:hover:not(:disabled){background:#3b5bfe;border-color:#3b5bfe}
.agy-btn-ghost{background:transparent;border-color:transparent;color:var(--dsw-alias-label-secondary,#b8b8c2);padding:5px 8px}
.agy-btn-ghost:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(255,255,255,.08));color:var(--dsw-alias-label-primary,#f0f0f2)}
.agy-btn-sm{padding:5px 9px;font-size:12px}
.agy-chip-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.agy-chip{appearance:none;border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.1));background:transparent;color:var(--dsw-alias-label-secondary,#b8b8c2);border-radius:999px;padding:4px 10px;font:inherit;font-size:11.5px;cursor:pointer;transition:all .15s}
.agy-chip[data-active="true"]{background:#4d6bfe;border-color:#4d6bfe;color:#ffffff;font-weight:600}
.agy-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(350px,1fr));gap:14px}
.agy-list{display:flex;flex-direction:column;gap:10px}
.agy-card{display:flex;flex-direction:column;gap:12px;padding:16px;border-radius:14px;background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,.035));border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.09));transition:border-color .15s,opacity .15s}
.agy-card:hover{border-color:var(--dsw-alias-border-l2,rgba(255,255,255,.18))}
.agy-card[data-disabled="true"]{opacity:.72}
.agy-card-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px}
.agy-card-title-wrap{min-width:0;flex:1}
.agy-card-title{font-size:14px;font-weight:600;color:var(--dsw-alias-label-primary,#f0f0f2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.agy-card-email{margin-top:2px;font-size:12px;color:var(--dsw-alias-label-tertiary,#8e8e98);font-family:var(--dsw-font-markdown-code,ui-monospace,SFMono-Regular,Menlo,monospace);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.agy-badges{display:flex;align-items:center;gap:5px;flex-wrap:wrap;margin-top:6px}
.agy-badge{display:inline-flex;align-items:center;gap:4px;padding:2px 7px;border-radius:6px;font-size:10.5px;font-weight:600;letter-spacing:.02em;border:1px solid transparent}
.agy-badge-pro{background:rgba(59,130,246,.16);color:#60a5fa;border-color:rgba(59,130,246,.32)}
.agy-badge-ultra{background:rgba(245,158,11,.16);color:#fbbf24;border-color:rgba(245,158,11,.35)}
.agy-badge-free{background:rgba(148,163,184,.14);color:#94a3b8;border-color:rgba(148,163,184,.25)}
.agy-badge-linked{background:rgba(34,197,94,.12);color:#4ade80;border-color:rgba(34,197,94,.25)}
.agy-badge-tag{background:var(--dsw-alias-bg-layer-3,rgba(255,255,255,.07));color:var(--dsw-alias-label-secondary,#b8b8c2);font-weight:500}
.agy-badge-proxy{background:rgba(14,165,233,.12);color:#38bdf8;border-color:rgba(14,165,233,.28)}
.agy-badge-warn{background:rgba(239,68,68,.14);color:#f87171;border-color:rgba(239,68,68,.35)}
.agy-switch{position:relative;width:36px;height:20px;border-radius:999px;background:rgba(148,163,184,.34);border:0;cursor:pointer;padding:0;flex:0 0 36px;transition:background .15s}
.agy-switch[data-on="true"]{background:#4d6bfe}
.agy-switch:disabled{opacity:.4;cursor:not-allowed}
.agy-switch::after{content:"";position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:#ffffff;transition:transform .15s;box-shadow:0 1px 2px rgba(0,0,0,.3)}
.agy-switch[data-on="true"]::after{transform:translateX(16px)}
.agy-alert{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border-radius:9px;background:rgba(239,68,68,.1);border:1px solid rgba(239,68,68,.28);color:#fca5a5;font-size:12px;line-height:1.4}
.agy-alert-info{background:rgba(59,130,246,.1);border-color:rgba(59,130,246,.28);color:#93c5fd}
.agy-note{font-size:12px;color:var(--dsw-alias-label-secondary,#b8b8c2);line-height:1.45;word-break:break-word}
.agy-quota-box{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border-radius:10px;background:var(--dsw-alias-bg-layer-1,rgba(0,0,0,.16));border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.06))}
.agy-quota-group{display:flex;flex-direction:column;gap:6px}
.agy-quota-group-name{font-size:11px;font-weight:600;color:var(--dsw-alias-label-secondary,#b8b8c2)}
.agy-bucket{display:flex;flex-direction:column;gap:3px}
.agy-bucket-row{display:flex;align-items:center;justify-content:space-between;font-size:11.5px;color:var(--dsw-alias-label-secondary,#b8b8c2)}
.agy-bucket-pct{font-weight:600;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-primary,#f0f0f2)}
.agy-bar{height:6px;width:100%;border-radius:999px;background:rgba(148,163,184,.18);overflow:hidden}
.agy-bar-fill{height:100%;border-radius:999px;transition:width .25s ease}
.agy-bucket-meta{font-size:10.5px;color:var(--dsw-alias-label-tertiary,#8e8e98);display:flex;justify-content:space-between}
.agy-credits{font-size:11px;color:var(--dsw-alias-label-tertiary,#8e8e98);padding-top:2px}
.agy-card-foot{display:flex;align-items:center;justify-content:space-between;gap:6px;padding-top:6px;border-top:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.06));flex-wrap:wrap}
.agy-card-actions{display:flex;align-items:center;gap:4px;flex-wrap:wrap}
.agy-foot-time{font-size:10.5px;color:var(--dsw-alias-label-tertiary,#8e8e98)}
.agy-empty{padding:48px 20px;text-align:center;border-radius:14px;border:1px dashed var(--dsw-alias-border-l1,rgba(255,255,255,.16));color:var(--dsw-alias-label-tertiary,#8e8e98);font-size:13px}
.agy-modal-backdrop{position:fixed;inset:0;z-index:999;background:rgba(0,0,0,.58);display:flex;align-items:center;justify-content:center;padding:20px}
.agy-modal{width:100%;max-width:680px;max-height:85vh;display:flex;flex-direction:column;border-radius:14px;background:var(--dsw-specific-menu,var(--dsw-alias-bg-layer-1,#1e1e22));border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.14));box-shadow:0 24px 64px rgba(0,0,0,.45);overflow:hidden;color:var(--dsw-alias-label-primary,#f0f0f2)}
.agy-modal-head{display:flex;align-items:center;justify-content:space-between;padding:14px 18px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.1))}
.agy-modal-title{margin:0;font-size:15px;font-weight:600}
.agy-modal-body{padding:16px 18px;overflow-y:auto;display:flex;flex-direction:column;gap:12px}
.agy-modal-foot{display:flex;align-items:center;justify-content:flex-end;gap:8px;padding:12px 18px;border-top:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.1))}
.agy-field{display:flex;flex-direction:column;gap:5px}
.agy-label{font-size:12px;color:var(--dsw-alias-label-secondary,#b8b8c2);font-weight:500}
.agy-scan-row{display:flex;align-items:flex-start;gap:10px;padding:10px 12px;border-radius:10px;border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.1));background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,.03));cursor:pointer}
.agy-scan-row:hover{border-color:#4d6bfe}
.agy-scan-row[data-disabled="true"]{opacity:.6;cursor:not-allowed}
.agy-scan-row[data-disabled="true"]:hover{border-color:var(--dsw-alias-border-l1,rgba(255,255,255,.1))}
.agy-code-box{padding:10px;border-radius:8px;background:rgba(0,0,0,.28);border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.12));font-family:var(--dsw-font-markdown-code,ui-monospace,SFMono-Regular,Menlo,monospace);font-size:11.5px;word-break:break-all;color:var(--dsw-alias-label-primary,#f0f0f2)}
.agy-toast{position:fixed;right:20px;bottom:20px;z-index:1100;padding:10px 14px;border-radius:10px;background:var(--dsw-specific-menu,#25252a);border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.15));color:var(--dsw-alias-label-primary,#f0f0f2);font-size:12.5px;box-shadow:0 12px 32px rgba(0,0,0,.35)}
.agy-toggle-label{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--dsw-alias-label-secondary,#b8b8c2);cursor:pointer;user-select:none}
.agy-mono{font-family:var(--dsw-font-markdown-code,ui-monospace,SFMono-Regular,Menlo,monospace);font-size:11px;word-break:break-all;color:var(--dsw-alias-label-tertiary,#8e8e98)}
`;

    function ensureStyle() {
      if (typeof document === "undefined") return;
      if (document.getElementById(STYLE_ID)) return;
      const style = document.createElement("style");
      style.id = STYLE_ID;
      style.textContent = CSS;
      document.head.appendChild(style);
    }

    async function apiRequest(path, options = {}) {
      const res = await fetch(`${API_BASE}${path}`, {
        method: options.method || "GET",
        headers: {
          "content-type": "application/json",
          ...(options.headers || {}),
        },
        credentials: "same-origin",
        ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json || json.ok === false) {
        throw new Error((json && json.error) || `HTTP ${res.status}`);
      }
      return json.data;
    }

    function planBadgeMeta(plan, fallbackTags) {
      const name = plan || "";
      if (/ultra/i.test(name)) return { cls: "agy-badge-ultra", label: name };
      if (/pro/i.test(name)) return { cls: "agy-badge-pro", label: name };
      if (name) return { cls: "agy-badge-free", label: name };
      if (fallbackTags && fallbackTags.some((t) => /ultra/i.test(t))) return { cls: "agy-badge-ultra", label: "ULTRA" };
      if (fallbackTags && fallbackTags.some((t) => /pro/i.test(t))) return { cls: "agy-badge-pro", label: "PRO" };
      return null;
    }

    function barColor(pct) {
      if (pct >= 50) return "#22c55e";
      if (pct >= 20) return "#f59e0b";
      return "#ef4444";
    }

    function formatResetCountdown(iso) {
      if (!iso) return "";
      const target = Date.parse(iso);
      if (!Number.isFinite(target)) return "";
      const diffMs = target - Date.now();
      if (diffMs <= 0) return "即将重置";
      const totalMin = Math.floor(diffMs / 60000);
      const days = Math.floor(totalMin / (60 * 24));
      const hours = Math.floor((totalMin % (60 * 24)) / 60);
      const mins = totalMin % 60;
      if (days > 0) return `${days}d ${hours}h 后重置`;
      if (hours > 0) return `${hours}h ${mins}m 后重置`;
      return `${mins}m 后重置`;
    }

    function formatTimeAgo(ts) {
      if (!ts) return "未刷新";
      const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
      if (sec < 60) return `${sec} 秒前`;
      const min = Math.floor(sec / 60);
      if (min < 60) return `${min} 分钟前`;
      const hour = Math.floor(min / 60);
      if (hour < 24) return `${hour} 小时前`;
      return `${Math.floor(hour / 24)} 天前`;
    }

    function accountScore(acc) {
      const groups = acc.usageCache && acc.usageCache.ok ? acc.usageCache.groups : null;
      if (!groups || groups.length === 0) return -1;
      let minPct = 100;
      for (const g of groups) {
        for (const b of g.buckets || []) {
          if (typeof b.remainingPercent === "number" && b.remainingPercent < minPct) {
            minPct = b.remainingPercent;
          }
        }
      }
      return minPct;
    }

    function AgyPanelIcon(props) {
      const size = (props && props.size) || 16;
      return h(
        "svg",
        {
          width: size,
          height: size,
          viewBox: "0 0 24 24",
          fill: "none",
          stroke: "currentColor",
          strokeWidth: 1.8,
          strokeLinecap: "round",
          strokeLinejoin: "round",
        },
        h("path", { d: "M12 3L4 19h4.2l3.8-8 3.8 8H20L12 3z" }),
        h("circle", { cx: 12, cy: 17.5, r: 1.4 }),
      );
    }

    function Modal(props) {
      return h(
        "div",
        {
          className: "agy-modal-backdrop",
          onClick: (e) => {
            if (e.target === e.currentTarget && props.onClose) props.onClose();
          },
        },
        h(
          "div",
          { className: "agy-modal" },
          h(
            "div",
            { className: "agy-modal-head" },
            h("h3", { className: "agy-modal-title" }, props.title),
            h(
              "button",
              { className: "agy-btn agy-btn-ghost agy-btn-sm", onClick: props.onClose },
              "关闭",
            ),
          ),
          h("div", { className: "agy-modal-body" }, props.children),
          props.footer ? h("div", { className: "agy-modal-foot" }, props.footer) : null,
        ),
      );
    }

    function ScanImportModal({ onClose, onImported, showToast }) {
      const [loading, setLoading] = useState(true);
      const [scanData, setScanData] = useState(null);
      const [error, setError] = useState("");
      const [selected, setSelected] = useState({});
      const [importing, setImporting] = useState(false);

      const runScan = useCallback(async () => {
        setLoading(true);
        setError("");
        try {
          const data = await apiRequest("/scan-cockpit", { method: "POST" });
          setScanData(data);
          const initSel = {};
          for (const a of data.accounts || []) {
            if (!a.alreadyImported && a.readyForZeroLoginImport) {
              initSel[a.cockpitId || a.email] = true;
            }
          }
          setSelected(initSel);
        } catch (err) {
          setError(err.message);
        } finally {
          setLoading(false);
        }
      }, []);

      useEffect(() => {
        runScan();
      }, [runScan]);

      const toggleKey = (key, disabled) => {
        if (disabled) return;
        setSelected((prev) => ({ ...prev, [key]: !prev[key] }));
      };

      const handleImport = async () => {
        if (!scanData) return;
        const items = [];
        for (const a of scanData.accounts || []) {
          const key = a.cockpitId || a.email;
          if (!selected[key] || a.isPrimaryHost || !a.homeDir) continue;
          items.push({
            cockpitId: a.cockpitId,
            email: a.email,
            plan: a.plan,
            sourceHomeDir: a.homeDir,
            profileHash: a.profileHash,
            displayName: `Antigravity PRO (${a.email.split("@")[0]})`,
            existingAccountId: a.importedAccountId || null,
            tags: a.tags || [],
          });
        }
        if (items.length === 0) {
          showToast("请先勾选包含 CLI 隔离目录的 Cockpit 账号");
          return;
        }
        setImporting(true);
        try {
          const res = await apiRequest("/import", { method: "POST", body: { items } });
          const importedCount = res.importedCount || 0;
          const updatedCount = res.updatedCount || 0;
          showToast(`导入 ${importedCount} 个，更新 ${updatedCount} 个 Cockpit 账号`);
          onImported(res.state);
          onClose();
        } catch (err) {
          setError(err.message);
        } finally {
          setImporting(false);
        }
      };

      const selectedCount = Object.values(selected).filter(Boolean).length;
      const rows = (scanData && scanData.accounts) || [];

      return h(
        Modal,
        {
          title: "从 Cockpit Tools 导入 Antigravity 账号",
          onClose,
          footer: [
            h(
              "button",
              { key: "rescan", className: "agy-btn", onClick: runScan, disabled: loading || importing },
              "重新读取",
            ),
            h(
              "button",
              {
                key: "import",
                className: "agy-btn agy-btn-primary",
                onClick: handleImport,
                disabled: loading || importing || selectedCount === 0,
              },
              importing ? "正在同步..." : `绑定并同步已选 (${selectedCount})`,
            ),
          ],
        },
        h(
          "div",
          { className: "agy-alert agy-alert-info" },
          "直接联动官方 Cockpit Tools CLI 与现有隔离目录：零复制凭据、零重复登录、额度与 Cockpit 界面 100% 同步。",
        ),
        scanData
          ? h(
              "div",
              { className: "agy-sub", style: { margin: 0 } },
              `来源：${scanData.indexSource} · Cockpit 连接：${scanData.cockpitConnected ? "已连接" : "未连接（已回退 SQLite）"}`,
            )
          : null,
        error ? h("div", { className: "agy-alert" }, error) : null,
        loading
          ? h("div", { className: "agy-empty" }, "正在读取 Cockpit Tools 账号列表与隔离目录...")
          : rows.length === 0
            ? h("div", { className: "agy-empty" }, "未在 Cockpit Tools 中检测到 Antigravity 账号。")
            : rows.map((a) => {
                const key = a.cockpitId || a.email;
                const disabled = a.isPrimaryHost || !a.homeDir;
                const checked = !disabled && Boolean(selected[key]);
                const planBadge = planBadgeMeta(a.plan, a.tags);
                let statusBadge = null;
                if (a.profileStatus === "ready") {
                  statusBadge = h("span", { className: "agy-badge agy-badge-linked" }, "免登录就绪");
                } else if (a.profileStatus === "token_mismatch") {
                  statusBadge = h("span", { className: "agy-badge agy-badge-warn" }, "隔离目录邮箱冲突");
                } else if (a.profileStatus === "primary_account") {
                  statusBadge = h("span", { className: "agy-badge agy-badge-ultra" }, "宿主主账号（已保护）");
                } else {
                  statusBadge = h("span", { className: "agy-badge agy-badge-free" }, "待初始化 CLI 目录");
                }

                return h(
                  "label",
                  {
                    key,
                    className: "agy-scan-row",
                    "data-disabled": disabled ? "true" : "false",
                  },
                  h("input", {
                    type: "checkbox",
                    checked,
                    disabled,
                    onChange: () => toggleKey(key, disabled),
                    style: { marginTop: 3 },
                  }),
                  h(
                    "div",
                    { style: { flex: 1, minWidth: 0 } },
                    h(
                      "div",
                      { style: { display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" } },
                      h("strong", { style: { fontSize: 13 } }, a.email),
                      planBadge ? h("span", { className: `agy-badge ${planBadge.cls}` }, planBadge.label) : null,
                      statusBadge,
                      a.alreadyImported
                        ? h("span", { className: "agy-badge agy-badge-tag" }, "已导入")
                        : null,
                    ),
                    a.name ? h("div", { className: "agy-sub", style: { marginTop: 2 } }, a.name) : null,
                    a.profileStatus === "token_mismatch"
                      ? h(
                          "div",
                          { style: { marginTop: 4, fontSize: 11.5, color: "#fca5a5" } },
                          `目录当前凭据邮箱为 ${a.tokenEmail || "空"}，与 Cockpit 账号不一致，导入后将保持停用以防串号。`,
                        )
                      : null,
                    a.homeDir ? h("div", { className: "agy-mono", style: { marginTop: 4 } }, a.homeDir) : null,
                  ),
                );
              }),
      );
    }

    function AccountEditModal({ account, onClose, onSaved, showToast }) {
      const [displayName, setDisplayName] = useState(account.displayName || "");
      const [note, setNote] = useState(account.note || "");
      const [tags, setTags] = useState((account.tags || []).join(", "));
      const [proxyUrl, setProxyUrl] = useState(account.proxyUrl || "");
      const [saving, setSaving] = useState(false);
      const [error, setError] = useState("");

      const handleSubmit = async () => {
        setSaving(true);
        setError("");
        try {
          const nextState = await apiRequest(`/accounts/${encodeURIComponent(account.id)}`, {
            method: "PATCH",
            body: { displayName, note, tags, proxyUrl },
          });
          showToast("账号配置已保存并热生效");
          onSaved(nextState);
          onClose();
        } catch (err) {
          setError(err.message);
        } finally {
          setSaving(false);
        }
      };

      return h(
        Modal,
        {
          title: `编辑账号：${account.displayName}`,
          onClose,
          footer: [
            h("button", { key: "cancel", className: "agy-btn", onClick: onClose }, "取消"),
            h(
              "button",
              { key: "save", className: "agy-btn agy-btn-primary", onClick: handleSubmit, disabled: saving },
              saving ? "保存中..." : "保存并热生效",
            ),
          ],
        },
        error ? h("div", { className: "agy-alert" }, error) : null,
        h(
          "div",
          { className: "agy-field" },
          h("label", { className: "agy-label" }, "显示名称（模型选择器中的分组名）"),
          h("input", {
            className: "agy-input",
            value: displayName,
            onChange: (e) => setDisplayName(e.target.value),
          }),
        ),
        h(
          "div",
          { className: "agy-field" },
          h("label", { className: "agy-label" }, "标签（逗号分隔，例如：PRO, 工作, 备用）"),
          h("input", {
            className: "agy-input",
            value: tags,
            onChange: (e) => setTags(e.target.value),
          }),
        ),
        h(
          "div",
          { className: "agy-field" },
          h("label", { className: "agy-label" }, "单账号 HTTP/HTTPS 代理（可选，仅作用于本账号子进程）"),
          h("input", {
            className: "agy-input",
            value: proxyUrl,
            placeholder: "http://127.0.0.1:7890",
            onChange: (e) => setProxyUrl(e.target.value),
          }),
        ),
        h(
          "div",
          { className: "agy-field" },
          h("label", { className: "agy-label" }, "备注"),
          h("textarea", {
            className: "agy-textarea",
            value: note,
            placeholder: "记录用途或说明...",
            onChange: (e) => setNote(e.target.value),
          }),
        ),
        h(
          "div",
          { className: "agy-field" },
          h("label", { className: "agy-label" }, "Cockpit 隔离目录（只读引用）"),
          h("div", { className: "agy-code-box" }, account.homeDir),
        ),
      );
    }

    function AccountCard({ acc, busyMap, onToggle, onRefreshUsage, onTest, onEdit, onDelete }) {
      const planLabel = acc.cockpitPlan || (acc.tierCache && acc.tierCache.tier && acc.tierCache.tier.name) || "";
      const badge = planBadgeMeta(planLabel, acc.tags);
      const isBusy = Boolean(busyMap[acc.id]);
      const usage = acc.usageCache;
      const groups = usage && usage.ok && Array.isArray(usage.groups) ? usage.groups : [];
      const credits = usage && Array.isArray(usage.credits) ? usage.credits : [];
      const aiCredits = credits.find((c) => c.creditType === "AI_CREDITS");
      const notReady = !acc.readyForAcp;

      let alertText = "";
      if (!acc.tokenExists) {
        alertText = "隔离目录内暂无有效凭据，请先在 Cockpit 恢复该账号 CLI 目录。";
      } else if (acc.emailMismatch) {
        alertText = `隔离目录凭据（${acc.actualEmail}）与预期（${acc.expectedEmail}）冲突，已自动停用以防串号。`;
      } else if (acc.isHostPrimaryCollision) {
        alertText = `隔离目录凭据与宿主主账号（${acc.actualEmail}）相同，已自动停用以防串号。`;
      }

      return h(
        "div",
        { className: "agy-card", "data-disabled": acc.enabled ? "false" : "true" },
        h(
          "div",
          { className: "agy-card-head" },
          h(
            "div",
            { className: "agy-card-title-wrap" },
            h("div", { className: "agy-card-title" }, acc.displayName),
            h("div", { className: "agy-card-email" }, acc.expectedEmail || acc.actualEmail || "未知邮箱"),
            h(
              "div",
              { className: "agy-badges" },
              badge ? h("span", { className: `agy-badge ${badge.cls}` }, badge.label) : null,
              h("span", { className: "agy-badge agy-badge-linked" }, "Cockpit 联动"),
              acc.proxyUrl
                ? h("span", { className: "agy-badge agy-badge-proxy", title: acc.proxyUrl }, "独立代理")
                : null,
              notReady ? h("span", { className: "agy-badge agy-badge-warn" }, "待恢复凭据") : null,
              (acc.tags || [])
                .filter((tag) => !badge || tag.toLowerCase() !== badge.label.toLowerCase())
                .map((tag) => h("span", { key: tag, className: "agy-badge agy-badge-tag" }, tag)),
            ),
          ),
          h("button", {
            className: "agy-switch",
            "data-on": acc.enabled ? "true" : "false",
            disabled: notReady && !acc.enabled,
            title: notReady
              ? "隔离目录凭据异常，暂不可启用"
              : acc.enabled
                ? "点击停用（热生效）"
                : "点击启用（热生效）",
            onClick: () => onToggle(acc),
          }),
        ),
        notReady ? h("div", { className: "agy-alert" }, h("span", null, alertText)) : null,
        acc.note ? h("div", { className: "agy-note" }, acc.note) : null,
        h(
          "div",
          { className: "agy-quota-box" },
          groups.length > 0
            ? h(
                React.Fragment,
                null,
                groups.map((group) =>
                  h(
                    "div",
                    { key: group.name, className: "agy-quota-group" },
                    h("div", { className: "agy-quota-group-name" }, group.name),
                    (group.buckets || []).map((bucket) => {
                      const pct = typeof bucket.remainingPercent === "number" ? bucket.remainingPercent : 0;
                      return h(
                        "div",
                        { key: bucket.id || bucket.window, className: "agy-bucket" },
                        h(
                          "div",
                          { className: "agy-bucket-row" },
                          h(
                            "span",
                            null,
                            bucket.window === "5h"
                              ? "5h 限额"
                              : bucket.window === "weekly"
                                ? "Weekly 限额"
                                : bucket.name,
                          ),
                          h("span", { className: "agy-bucket-pct" }, `${pct}%`),
                        ),
                        h(
                          "div",
                          { className: "agy-bar" },
                          h("div", {
                            className: "agy-bar-fill",
                            style: { width: `${Math.max(0, Math.min(100, pct))}%`, background: barColor(pct) },
                          }),
                        ),
                        h(
                          "div",
                          { className: "agy-bucket-meta" },
                          h("span", null, formatResetCountdown(bucket.resetTime)),
                          h(
                            "span",
                            null,
                            bucket.resetTime ? bucket.resetTime.slice(5, 16).replace("T", " ") + " UTC" : "",
                          ),
                        ),
                      );
                    }),
                  ),
                ),
                aiCredits ? h("div", { className: "agy-credits" }, `可用 AI 积分：${aiCredits.creditAmount}`) : null,
              )
            : usage && !usage.ok
              ? h("div", { style: { fontSize: 11.5, color: "#fca5a5" } }, `额度查询失败：${usage.error || "未知错误"}`)
              : h("div", { className: "agy-sub", style: { margin: 0 } }, "暂无额度缓存，点击「同步 Cockpit 状态」或「刷新额度」。"),
        ),
        h(
          "div",
          { className: "agy-card-foot" },
          h(
            "div",
            { className: "agy-card-actions" },
            h(
              "button",
              { className: "agy-btn agy-btn-sm", disabled: isBusy, onClick: () => onRefreshUsage(acc) },
              isBusy ? "处理中..." : "刷新额度",
            ),
            h(
              "button",
              {
                className: "agy-btn agy-btn-sm agy-btn-ghost",
                disabled: isBusy || notReady,
                onClick: () => onTest(acc),
                title: notReady ? "需先恢复隔离目录凭据" : "探测官方 agy acp 握手与模型目录",
              },
              "检测 ACP",
            ),
            h(
              "button",
              { className: "agy-btn agy-btn-sm agy-btn-ghost", onClick: () => onEdit(acc) },
              "编辑",
            ),
            h(
              "button",
              { className: "agy-btn agy-btn-sm agy-btn-ghost", style: { color: "#f87171" }, onClick: () => onDelete(acc) },
              "移除",
            ),
          ),
          h(
            "span",
            { className: "agy-foot-time" },
            usage ? `更新于 ${formatTimeAgo(usage.updatedAt || usage.fetchedAt)}` : "未刷新",
          ),
        ),
      );
    }

    function AgyWorkspacePage() {
      ensureStyle();
      const [state, setState] = useState(null);
      const [loading, setLoading] = useState(true);
      const [error, setError] = useState("");
      const [query, setQuery] = useState("");
      const [activeTag, setActiveTag] = useState("ALL");
      const [sortBy, setSortBy] = useState("quota");
      const [viewMode, setViewMode] = useState("grid");
      const [busyMap, setBusyMap] = useState({});
      const [syncing, setSyncing] = useState(false);
      const [refreshingAll, setRefreshingAll] = useState(false);
      const [showScanModal, setShowScanModal] = useState(false);
      const [editAccount, setEditAccount] = useState(null);
      const [toast, setToast] = useState("");
      const toastTimer = useRef(null);

      const showToast = useCallback((msg) => {
        setToast(msg);
        if (toastTimer.current) clearTimeout(toastTimer.current);
        toastTimer.current = setTimeout(() => setToast(""), 3200);
      }, []);

      const loadState = useCallback(async () => {
        setLoading(true);
        setError("");
        try {
          const data = await apiRequest("/state");
          setState(data);
        } catch (err) {
          setError(err.message);
        } finally {
          setLoading(false);
        }
      }, []);

      useEffect(() => {
        loadState();
      }, [loadState]);

      const accounts = (state && state.accounts) || [];
      const cockpitConnected = Boolean(state && state.cockpitStatus && state.cockpitStatus.connected);
      const allTags = useMemo(() => {
        const set = new Set();
        for (const a of accounts) {
          for (const t of a.tags || []) set.add(t);
        }
        return ["ALL", ...Array.from(set)];
      }, [accounts]);

      const filteredAccounts = useMemo(() => {
        const q = query.trim().toLowerCase();
        const list = accounts.filter((acc) => {
          if (activeTag !== "ALL" && !(acc.tags || []).includes(activeTag)) return false;
          if (!q) return true;
          const hay = [acc.displayName, acc.id, acc.actualEmail, acc.expectedEmail, acc.note, ...(acc.tags || [])]
            .filter(Boolean)
            .join(" ")
            .toLowerCase();
          return hay.includes(q);
        });
        const sorted = [...list];
        if (sortBy === "quota") sorted.sort((a, b) => accountScore(b) - accountScore(a));
        else if (sortBy === "name") sorted.sort((a, b) => a.displayName.localeCompare(b.displayName));
        else if (sortBy === "updated") {
          sorted.sort(
            (a, b) =>
              ((b.usageCache && (b.usageCache.updatedAt || b.usageCache.fetchedAt)) || 0) -
              ((a.usageCache && (a.usageCache.updatedAt || a.usageCache.fetchedAt)) || 0),
          );
        }
        return sorted;
      }, [accounts, query, activeTag, sortBy]);

      const enabledCount = accounts.filter((a) => a.enabled && a.readyForAcp).length;
      const alertCount = accounts.filter((a) => !a.readyForAcp).length;

      const setAccountBusy = (id, flag) => {
        setBusyMap((prev) => ({ ...prev, [id]: flag }));
      };

      const handleToggle = async (acc) => {
        try {
          const next = await apiRequest(`/accounts/${encodeURIComponent(acc.id)}`, {
            method: "PATCH",
            body: { enabled: !acc.enabled },
          });
          setState(next);
          showToast(!acc.enabled ? `已启用 ${acc.displayName}（模型列表已热更新）` : `已停用 ${acc.displayName}`);
        } catch (err) {
          showToast(`切换失败：${err.message}`);
        }
      };

      const handleRefreshUsage = async (acc) => {
        setAccountBusy(acc.id, true);
        try {
          const res = await apiRequest(`/accounts/${encodeURIComponent(acc.id)}/refresh-usage`, {
            method: "POST",
          });
          setState(res.state);
          showToast(res.result.ok ? `${acc.displayName} 额度已与 Cockpit 同步` : `刷新失败：${res.result.error}`);
        } catch (err) {
          showToast(`刷新失败：${err.message}`);
        } finally {
          setAccountBusy(acc.id, false);
        }
      };

      const handleTest = async (acc) => {
        setAccountBusy(acc.id, true);
        try {
          const res = await apiRequest(`/accounts/${encodeURIComponent(acc.id)}/test`, {
            method: "POST",
          });
          setState(res.state);
          if (res.catalog.fallback) {
            showToast(`检测失败：${res.catalog.error || "未能连接到 ACP"}`);
          } else {
            const tierName = (res.catalog.tier && res.catalog.tier.name) || "未知套餐";
            showToast(`ACP 正常：${tierName}（${res.catalog.models.length} 个模型）`);
          }
        } catch (err) {
          showToast(`检测失败：${err.message}`);
        } finally {
          setAccountBusy(acc.id, false);
        }
      };

      const handleSyncCockpit = async () => {
        setSyncing(true);
        try {
          const res = await apiRequest("/sync-cockpit", { method: "POST" });
          setState(res.state);
          showToast(
            res.cockpitStatus && res.cockpitStatus.connected
              ? `已从 Cockpit 同步 ${res.syncedCount} 个账号状态与额度`
              : "Cockpit Tools 未运行，请先启动 Cockpit Tools",
          );
        } catch (err) {
          showToast(`同步失败：${err.message}`);
        } finally {
          setSyncing(false);
        }
      };

      const handleRefreshAll = async () => {
        setRefreshingAll(true);
        try {
          const res = await apiRequest("/refresh-all", { method: "POST" });
          setState(res.state);
          const okCount = (res.results || []).filter((r) => r.result.ok).length;
          showToast(`刷新完成：${okCount}/${(res.results || []).length} 个账号已与 Cockpit 同步`);
        } catch (err) {
          showToast(`全量刷新失败：${err.message}`);
        } finally {
          setRefreshingAll(false);
        }
      };

      const handleDelete = async (acc) => {
        const msg = `确定从 DSH 列表移除「${acc.displayName}」吗？（不会删除 Cockpit Tools 中的账号与目录）`;
        if (typeof window !== "undefined" && !window.confirm(msg)) return;
        try {
          const next = await apiRequest(`/accounts/${encodeURIComponent(acc.id)}`, {
            method: "DELETE",
          });
          setState(next);
          showToast(`已移除 ${acc.displayName}`);
        } catch (err) {
          showToast(`移除失败：${err.message}`);
        }
      };

      const handleToggleAutoRefresh = async () => {
        if (!state) return;
        const nextVal = !state.settings.refreshUsageAfterChat;
        try {
          const next = await apiRequest("/settings", {
            method: "PATCH",
            body: { refreshUsageAfterChat: nextVal },
          });
          setState(next);
          showToast(nextVal ? "已开启对话后自动同步该账号额度" : "已关闭对话后自动同步额度");
        } catch (err) {
          showToast(`保存失败：${err.message}`);
        }
      };

      return h(
        "div",
        { className: "agy-page" },
        h(
          "div",
          { className: "agy-wrap" },
          h(
            "div",
            { className: "agy-header" },
            h(
              "div",
              null,
              h("h1", { className: "agy-title" }, "Antigravity Cockpit 联动工作台"),
              h(
                "p",
                { className: "agy-sub" },
                "直接联动官方 Cockpit Tools CLI 与现有隔离目录，零重复登录、额度一致、主账号物理隔离。",
              ),
            ),
            h(
              "div",
              { className: "agy-stats" },
              state
                ? h(
                    "span",
                    { className: `agy-stat ${cockpitConnected ? "agy-stat-ok" : "agy-stat-warn"}` },
                    cockpitConnected ? "Cockpit 已连接" : "Cockpit 未运行",
                  )
                : null,
              h("span", { className: "agy-stat" }, "总数 ", h("strong", null, accounts.length)),
              h("span", { className: "agy-stat" }, "可用 ", h("strong", null, enabledCount)),
              alertCount > 0
                ? h(
                    "span",
                    { className: "agy-stat agy-stat-warn" },
                    "待处理 ",
                    h("strong", { style: { color: "#f87171" } }, alertCount),
                  )
                : null,
              state
                ? h(
                    "label",
                    { className: "agy-toggle-label" },
                    h("input", {
                      type: "checkbox",
                      checked: Boolean(state.settings.refreshUsageAfterChat),
                      onChange: handleToggleAutoRefresh,
                    }),
                    "对话后顺带刷新额度",
                  )
                : null,
            ),
          ),
          h(
            "div",
            { className: "agy-toolbar" },
            h(
              "div",
              { className: "agy-toolbar-left" },
              h("input", {
                className: "agy-input agy-search",
                value: query,
                placeholder: "搜索邮箱、名称、备注或标签...",
                onChange: (e) => setQuery(e.target.value),
              }),
              h(
                "select",
                { className: "agy-select", value: sortBy, onChange: (e) => setSortBy(e.target.value) },
                h("option", { value: "quota" }, "按剩余额度排序"),
                h("option", { value: "name" }, "按名称排序"),
                h("option", { value: "updated" }, "按最近刷新排序"),
              ),
              h(
                "button",
                {
                  className: "agy-btn agy-btn-sm",
                  onClick: () => setViewMode((v) => (v === "grid" ? "list" : "grid")),
                },
                viewMode === "grid" ? "列表视图" : "卡片视图",
              ),
            ),
            h(
              "div",
              { className: "agy-toolbar-right" },
              h(
                "button",
                { className: "agy-btn agy-btn-primary", onClick: () => setShowScanModal(true) },
                "从 Cockpit 导入",
              ),
              h(
                "button",
                { className: "agy-btn", onClick: handleSyncCockpit, disabled: syncing },
                syncing ? "同步中..." : "同步 Cockpit 状态",
              ),
              h(
                "button",
                { className: "agy-btn", onClick: handleRefreshAll, disabled: refreshingAll || accounts.length === 0 },
                refreshingAll ? "刷新中..." : "刷新全部额度",
              ),
            ),
          ),
          allTags.length > 1
            ? h(
                "div",
                { className: "agy-chip-row" },
                allTags.map((tag) =>
                  h(
                    "button",
                    {
                      key: tag,
                      className: "agy-chip",
                      "data-active": activeTag === tag ? "true" : "false",
                      onClick: () => setActiveTag(tag),
                    },
                    tag === "ALL" ? `全部 (${accounts.length})` : tag,
                  ),
                ),
              )
            : null,
          error ? h("div", { className: "agy-alert" }, error) : null,
          loading
            ? h("div", { className: "agy-empty" }, "正在加载 Cockpit 联动状态...")
            : filteredAccounts.length === 0
              ? h(
                  "div",
                  { className: "agy-empty" },
                  "当前没有匹配的账号，请点击「从 Cockpit 导入」。",
                )
              : h(
                  "div",
                  { className: viewMode === "grid" ? "agy-grid" : "agy-list" },
                  filteredAccounts.map((acc) =>
                    h(AccountCard, {
                      key: acc.id,
                      acc,
                      busyMap,
                      onToggle: handleToggle,
                      onRefreshUsage: handleRefreshUsage,
                      onTest: handleTest,
                      onEdit: (target) => setEditAccount(target),
                      onDelete: handleDelete,
                    }),
                  ),
                ),
        ),
        showScanModal
          ? h(ScanImportModal, {
              onClose: () => setShowScanModal(false),
              onImported: (nextState) => setState(nextState),
              showToast,
            })
          : null,
        editAccount
          ? h(AccountEditModal, {
              account: editAccount,
              onClose: () => setEditAccount(null),
              onSaved: (nextState) => setState(nextState),
              showToast,
            })
          : null,
        toast ? h("div", { className: "agy-toast" }, toast) : null,
      );
    }

    const inject = ["slots"];

    function apply(ctx) {
      ctx.slots.inject("main", () =>
        ctx.slots.register(
          {
            name: "main",
            key: PANEL_ID,
          },
          AgyWorkspacePage,
        ),
      );
      ctx.slots.inject("sidebar.panellist", () =>
        ctx.slots.register(
          {
            name: "sidebar.panellist",
            id: PANEL_ID,
            order: 2,
            label: () => "Antigravity",
          },
          AgyPanelIcon,
        ),
      );
    }

    exports.PANEL_ID = PANEL_ID;
    exports.inject = inject;
    exports.apply = apply;
    return module.exports;
  },
});
