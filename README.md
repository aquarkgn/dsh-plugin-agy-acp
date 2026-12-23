# dsh-plugin-agy-acp

> **把 Cockpit Tools 中的多账号直接扫描接入 DeepSeek Harness 独立管理。**  
> 零重复登录、额度 100% 同步、主账号物理隔离，复用官方 `agy acp --stdio` 与 `cockpit-cli-bundled`，开源 MIT。

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![Latest Release](https://img.shields.io/github/v/release/aquarkgn/dsh-plugin-agy-acp?label=Release&color=3b82f6)](https://github.com/aquarkgn/dsh-plugin-agy-acp/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/aquarkgn/dsh-plugin-agy-acp/total?label=Downloads&color=10b981)](https://github.com/aquarkgn/dsh-plugin-agy-acp/releases)
[![Pages](https://img.shields.io/badge/Website-GitHub%20Pages-6366f1)](https://aquarkgn.github.io/dsh-plugin-agy-acp/)
[![Stats Archive](https://img.shields.io/badge/Stats-stats--archive-0ea5e9)](https://github.com/aquarkgn/dsh-plugin-agy-acp/tree/stats-archive)

### 一键安装（macOS / Linux）

```bash
curl -fsSL https://raw.githubusercontent.com/aquarkgn/dsh-plugin-agy-acp/main/install.sh | bash
```

> 自动拉取最新 GitHub Release 压缩包、校验 `SHA256SUMS.txt`、安装至 `~/.dsh/plugins/dsh-plugin-agy-acp` 并自动调用 `dsh plugin --profile desktop add` 注册插件。如希望从源码安装，见下方[安装与启用](#安装与启用)。

## 功能演示：3 步从 Cockpit Tools 接入 DeepSeek Harness

### 第 1 步：Cockpit Tools 多账号池统一托管

在 Cockpit Tools 中集中查看多套 Google Antigravity 账号（支持 ULTRA 5X / PRO 等套餐）的 5h 与 Weekly 实时额度状态，无需在终端反复切号。

![Cockpit Tools 多账号池与额度状态](docs/assets/01-cockpit-accounts.jpg)

### 第 2 步：主动扫描导入至 DeepSeek Harness 独立管理

在 DSH 左侧栏打开 **Antigravity** 工作台，点击 **从 Cockpit 导入** 即可通过官方 `cockpit-cli-bundled` 主动扫描本地账号与隔离目录：零复制凭据、免登录就绪、宿主主账号自动识别并物理保护。

![DeepSeek Harness 中主动扫描导入 Cockpit Tools 账号](docs/assets/02-dsh-cockpit-import.jpg)

### 第 3 步：模型选择器按账号独立分组调用

导入并启用后，热更新至 DSH 聊天输入框的模型选择器，按 `Antigravity PRO` 等账号独立分组展示 `Gemini Helium`、`Gemini Hydrogen` 等可用模型，随选随用、互不干扰。

![DeepSeek Harness 模型选择器按账号分组调用](docs/assets/03-dsh-model-picker.png)

## 项目定位

本插件面向已经在本地通过 Cockpit Tools 管理多个 Google Antigravity 账号、并希望在 DeepSeek Harness 中独立使用各个账号的用户：

- 直接复用官方 `agy acp --stdio` 协议与官方 `cockpit-cli-bundled` 命令。
- 每个账号绑定各自独立的 `HOME` 隔离目录与独立 macOS 钥匙串，互不覆盖，也不污染宿主默认 `~/.gemini/antigravity-cli` 主账号。
- 额度展示、套餐标签、账号状态直接来自 Cockpit Tools CLI，无需在插件中重复登录或手动复制凭据。

## 核心特性与边界

| 维度 | 支持能力 | 设计边界 |
| :--- | :--- | :--- |
| 多账号物理隔离 | 按账号启动独立 `agy acp --stdio` 子进程，隔离 `HOME` 与 `Library/Keychains/agy-profile.keychain`，并启用 `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1` | 不修改宿主 `~/.gemini` 默认账号与系统 `login.keychain-db` |
| Cockpit Tools 联动 | 调用官方 `cockpit-cli-bundled` 的 `doctor`、`account list`、`account quota` 接口读取账号列表与 5h / Weekly 额度 | 不读取、不解密 Cockpit 密文凭据文件 |
| 可视化工作台 | 在 DSH 左侧栏注册 `Antigravity` 面板，提供导入、同步状态、额度进度条、AI 积分、单账号代理配置、ACP 握手探测与启停开关 | 不提供自动切号池、429 自动轮询或设备指纹伪造 |
| 热生效与零重启动 | 启停账号、编辑代理与导入更新后通过 Cordis `replace()` 热更新模型选择器 | 不阻塞 DSH 启动，`listModels()` 即时返回缓存/默认模型 |
| 凭据安全 | `~/.dsh/agy-acp/state.json` 权限为 `0600`，仅保存账号 ID、目录路径、套餐与额度缓存等非敏感元数据 | 绝不存储或打印 `access_token`、`refresh_token`、`id_token` |
| 工具调用桥接 | 内置回环地址（`127.0.0.1:0`）临时 HTTP MCP 桥接，将 DSH 工具转发给 ACP 并在调用时交由 DSH 审批执行 | 禁用原生 `agy` 工具权限回调，确保副作用统一由 DSH 管控 |

## 系统架构

```mermaid
flowchart LR
    DSH["DeepSeek Harness Desktop"] --> UI["lib/client.js (Antigravity 面板)"]
    UI -- "/api/agy-acp/* (connection.admit 鉴权)" --> API["lib/http-api.js"]
    API --> Store["lib/state-store.js (~/.dsh/agy-acp/state.json)"]
    API --> Scanner["lib/cockpit-scanner.js"]
    API --> Bridge["lib/cockpit-bridge.js"]
    Bridge --> Cockpit["Cockpit Tools CLI (cockpit-cli-bundled)"]
    Scanner --> Profiles["~/.antigravity_cockpit/antigravity_cli_profiles/*"]
    DSH --> Adapter["lib/adapter.js (LlmAdapter)"]
    Adapter --> Client["lib/acp-client.js (per-account HOME 隔离)"]
    Client --> Agy["官方 agy acp --stdio"]
    Client --> MCP["lib/mcp-tool-bridge.js (127.0.0.1:0)"]
```

### 模块说明

| 文件路径 | 职责说明 |
| :--- | :--- |
| `lib/index.js` | Cordis 插件入口，注册 LLM 适配器与 HTTP API，使用 `ctx.effect` 清理子进程，拦截未就绪或主账号冲突目录 |
| `lib/adapter.js` | 继承 DSH `LlmAdapter`，支持 `syncAccounts()` 热增删与流式事件转换 |
| `lib/acp-client.js` | 单账号 `agy acp --stdio` NDJSON JSON-RPC 客户端，管理隔离 `HOME`、独立 macOS 钥匙串与 `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1` |
| `lib/mcp-tool-bridge.js` | 仅监听 `127.0.0.1:0` 的临时 HTTP MCP 服务，捕获模型工具调用回传 DSH |
| `lib/prompt-serializer.js` | 将 DSH 消息、系统提示词与工具描述序列化为 ACP Prompt 块 |
| `lib/cockpit-bridge.js` | 封装官方 `cockpit-cli-bundled` 的健康检查、账号列表与额度查询（含并发去重） |
| `lib/cockpit-scanner.js` | 优先通过 CLI 读取 Cockpit 账号，断连时回退只读 `antigravity_accounts.sqlite`，并与隔离 CLI 目录匹配分类 |
| `lib/usage-service.js` | 统一额度刷新入口（有 `cockpitId` 时优先走 Cockpit CLI，否则回退 `agy usage --json`）与代理 URL 校验 |
| `lib/state-store.js` | `0600` 原子写入的零密钥状态存储，计算 `emailMismatch`、`isHostPrimaryCollision` 与 `readyForAcp` |
| `lib/http-api.js` | 挂载 `/api/agy-acp/*` REST 接口，受 `ctx.connection.admit(req)` 鉴权保护 |
| `lib/client.js` | 零构建 React 前端面板，注册 `sidebar.panellist`（`agy-acp-accounts`）与 `main` 槽位，内置热重载去重守卫 |
| `cordis.patch.yml` | DSH Bundle 补丁声明，默认 `accounts: []`，账号由工作台导入 |
| `test/verify.mjs` | 离线合成测试（默认）与本机实时只读检查（`--live`） |

## 环境要求

| 依赖项 | 版本 / 说明 |
| :--- | :--- |
| DeepSeek Harness Desktop | `>= 0.2.0-0` |
| Node.js | `>= 22.0.0`（使用了内置 `node:sqlite` 与 `node:test` 兼容特性） |
| Google Antigravity CLI | 已安装官方 `agy`，默认路径 `~/.local/bin/agy` |
| Cockpit Tools | 已安装并运行于本地，默认 CLI 路径 `/Applications/Cockpit Tools.app/Contents/MacOS/cockpit-cli-bundled`（macOS） |

## 安装与启用

1. 克隆仓库到本地：

```bash
git clone https://github.com/aquarkgn/dsh-plugin-agy-acp.git
cd dsh-plugin-agy-acp
```

2. 使用 DeepSeek Harness 自带的 `dsh` CLI 安装插件（将 `<插件目录绝对路径>` 替换为上一步克隆的目录）：

```bash
"/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh" \
  plugin --profile desktop add "link:<插件目录绝对路径>"
```

3. 重启 DeepSeek Harness Desktop，使后端插件与左侧栏面板生效。

4. 若你的 `agy` 或 `cockpit-cli-bundled` 不在默认路径，可在 `~/.dsh/agy-acp/state.json` 或通过 `/api/agy-acp/settings` 调整 `settings.agyPath` 与 `settings.cockpitCliPath`。

## 使用流程

1. 确保本地 Cockpit Tools 正在运行。
2. 打开 DeepSeek Harness 左侧栏的 `Antigravity` 面板，顶部状态徽章应显示 `Cockpit 已连接`。
3. 点击右上角 **从 Cockpit 导入**：
   - 插件会调用官方 Cockpit CLI 读取账号列表，并匹配 `~/.antigravity_cockpit/antigravity_cli_profiles/*` 中的隔离目录。
   - 状态标签说明：`免登录就绪` 可直接勾选绑定；`隔离目录邮箱冲突` 与 `待初始化 CLI 目录` 绑定后保持停用以防串号；`宿主主账号（已保护）` 禁止导入隔离列表。
4. 导入完成后，可在卡片上执行以下操作：
   - **开关切换**：热启用或热停用账号，无需重启 DSH。
   - **刷新额度**：通过 Cockpit CLI 刷新 5h / Weekly 额度与 AI 积分。
   - **检测 ACP**：使用隔离环境探测 `agy acp --stdio` 握手、套餐等级与可用模型列表。
   - **编辑**：修改显示名称、标签、备注以及仅作用于该账号子进程的 HTTP/HTTPS 代理。
5. 点击聊天输入框右下角的模型选择器，即可按账号分组选择对应的 Antigravity 模型开始对话。

## 隔离与安全机制

- **环境变量隔离**：启动每个账号的 `agy` 子进程时，强制注入该账号专属 `HOME` 与以下官方环境变量，避免回退读取系统钥匙串或触发自动更新：
  - `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1`
  - `AGY_CLI_NONINTERACTIVE_HEADLESS=1`
  - `AGY_CLI_DISABLE_AUTO_UPDATE=1`
- **独立 macOS 钥匙串**：`ensureIsolatedMacKeychain()` 会在隔离目录下创建并解锁专属 `agy-profile.keychain`，绝不改动宿主 `/Users/<用户名>/Library/Keychains/login.keychain-db`。
- **主账号防串号护栏**：`state-store.js`、`http-api.js` 与 `index.js` 三层校验隔离目录的 `id_token_email`；一旦发现目录凭据缺失、与预期邮箱不一致或与宿主主账号邮箱相同，自动阻止启用及注册到模型选择器。
- **REST 接口鉴权**：所有 `/api/agy-acp/*` 端点均通过 DSH 内置 `ctx.connection.admit(req)` 校验连接凭证。
- **单账号代理隔离**：代理仅接受 `http://` 与 `https://` 协议，并仅注入对应账号的子进程环境变量（同时清除继承的 `ALL_PROXY` / `all_proxy`）。

## HTTP API 概览

所有接口挂载于 `/api/agy-acp` 前缀下，需通过 DSH 连接鉴权：

| 方法与路径 | 说明 |
| :--- | :--- |
| `GET /api/agy-acp/state` | 获取账号列表、隔离健康状态、额度缓存与 Cockpit 连接状态 |
| `POST /api/agy-acp/scan-cockpit` | 调用 Cockpit CLI 扫描并匹配本地隔离 CLI 目录 |
| `POST /api/agy-acp/import` | 批量绑定所选 Cockpit 隔离目录并拉取缓存额度 |
| `POST /api/agy-acp/sync-cockpit` | 一键同步已导入账号的套餐信息与 Cockpit 缓存额度 |
| `POST /api/agy-acp/refresh-all` | 串行刷新全部账号额度（调用 Cockpit CLI `--refresh`） |
| `PATCH /api/agy-acp/settings` | 更新 `agyPath`、`cockpitCliPath`、`refreshUsageAfterChat` |
| `PATCH /api/agy-acp/accounts/:id` | 更新账号显示名、标签、备注、代理或启停状态 |
| `DELETE /api/agy-acp/accounts/:id` | 从 DSH 列表移除账号（不删除 Cockpit 原始目录） |
| `POST /api/agy-acp/accounts/:id/refresh-usage` | 刷新单个账号额度 |
| `POST /api/agy-acp/accounts/:id/test` | 探测单个账号的 ACP 握手、套餐与模型目录 |

## 本地验证

默认离线验证（不依赖真实账号与网络，使用临时合成目录）：

```bash
npm test
```

本机实时只读检查（若本机已运行 Cockpit Tools 并存在 `~/.dsh/agy-acp/state.json`，额外验证 CLI 连通性与状态文件零密钥）：

```bash
node test/verify.mjs --live
```

## 常见问题

| 现象 | 常见原因 | 处理建议 |
| :--- | :--- | :--- |
| 左侧栏未显示 `Antigravity` | 插件未安装到当前 profile 或未重启 DSH | 确认 `~/.dsh/profiles/desktop/package.json` 已包含 `dsh-plugin-agy-acp`，重启 DSH |
| 顶部显示 `Cockpit 未运行` | Cockpit Tools 未启动或 CLI 路径不一致 | 启动 Cockpit Tools，并检查 `settings.cockpitCliPath` |
| 账号卡片提示 `隔离目录邮箱冲突` | 该隔离目录下的 `antigravity-oauth-token` 与预期邮箱不符 | 保持停用以防串号，先恢复该隔离目录的正确凭据后再点 `同步 Cockpit 状态` |
| macOS 弹窗提示找不到钥匙串 | 隔离目录缺少独立钥匙串 | 通过插件触发 `检测 ACP` 或重启 DSH，插件会自动初始化隔离钥匙串并启用纯文件存储模式 |
| 对话报错但额度正常 | `agy` 子进程代理配置异常或网络不通 | 在卡片 `编辑` 中检查单账号 HTTP/HTTPS 代理地址 |

## 发布与数据统计

本项目采用纯 GitHub 原生零后端架构，参考 `OhMySkills` 的多分支自动化实践：

| 分支 / 通道 | 作用 | 更新机制 |
| :--- | :--- | :--- |
| `main` | 插件源码、推广首页 `README.md`、官网源码 `site/` 与安装脚本 `install.sh` | 人工开发与推送 |
| `gh-pages` | 独立推广官网静态页面（[访问官网](https://aquarkgn.github.io/dsh-plugin-agy-acp/)） | `.github/workflows/pages.yml` 在 `site/`、`docs/assets/` 变更或发版时自动构建推送 |
| `stats-archive` | 安装与流量统计归档分支（[查看看板](https://github.com/aquarkgn/dsh-plugin-agy-acp/tree/stats-archive)） | `.github/workflows/stats-archive.yml` 每日 UTC 00:05 归档 Stars、Forks、Release 安装包下载量与 14 天 Traffic 数据 |
| GitHub Releases | 分发压缩包 `dsh-plugin-agy-acp-v<ver>.tar.gz` 与 `SHA256SUMS.txt` | `.github/workflows/release.yml` 监听 `v*` 标签，先执行 `npm test`，再打包校验并发布 |

## 协议与免责声明

- 本项目基于 [MIT License](LICENSE) 开源。
- 本项目为第三方本地集成插件，与 Google、DeepSeek 或 Cockpit Tools 官方无隶属关系。使用时请遵守对应服务的使用条款与合规要求。
