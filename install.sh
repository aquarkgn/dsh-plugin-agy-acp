#!/bin/bash
# dsh-plugin-agy-acp - 一键安装脚本（纯 GitHub Release 分发 + SHA-256 校验，零外部后端）
# Usage: curl -fsSL https://raw.githubusercontent.com/aquarkgn/dsh-plugin-agy-acp/main/install.sh | bash
set -euo pipefail

REPO="${DSH_AGY_REPO:-aquarkgn/dsh-plugin-agy-acp}"
REQUESTED_TAG="${DSH_AGY_VERSION:-}"
INSTALL_DIR="${DSH_AGY_INSTALL_DIR:-${HOME}/.dsh/plugins/dsh-plugin-agy-acp}"
PROFILE="${DSH_PROFILE:-desktop}"
DEFAULT_DSH_CLI="/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh"
DSH_CLI_BIN="${DSH_CLI_BIN:-}"

for cmd in curl tar; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "错误: 未找到必需命令 '$cmd'，请先安装后重试。" >&2
    exit 1
  fi
done

if command -v node >/dev/null 2>&1; then
  NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]" 2>/dev/null || echo 0)"
  if [ "$NODE_MAJOR" -lt 22 ]; then
    echo "提示: 检测到 Node.js v$(node -v | tr -d 'v')，本插件要求 Node.js >= 22。" >&2
  fi
fi

if [ -z "$DSH_CLI_BIN" ]; then
  if [ -x "$DEFAULT_DSH_CLI" ]; then
    DSH_CLI_BIN="$DEFAULT_DSH_CLI"
  elif command -v dsh >/dev/null 2>&1; then
    DSH_CLI_BIN="$(command -v dsh)"
  fi
fi

if [ -n "$REQUESTED_TAG" ]; then
  case "$REQUESTED_TAG" in
    v*) TARGET_TAG="$REQUESTED_TAG" ;;
    *)  TARGET_TAG="v${REQUESTED_TAG}" ;;
  esac
else
  TARGET_TAG="$(curl -fsSL "https://api.github.com/repos/${REPO}/releases/latest" 2>/dev/null \
    | sed -n 's/.*"tag_name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1 || true)"
fi

if [ -z "$TARGET_TAG" ]; then
  echo "错误: 未能获取到 ${REPO} 的最新 Release 标签。" >&2
  echo "你也可以直接通过源码安装:" >&2
  echo "  git clone https://github.com/${REPO}.git \"${INSTALL_DIR}\"" >&2
  echo "  \"${DEFAULT_DSH_CLI}\" plugin --profile ${PROFILE} add \"link:${INSTALL_DIR}\"" >&2
  exit 1
fi

ARCHIVE_NAME="dsh-plugin-agy-acp-${TARGET_TAG}.tar.gz"
DOWNLOAD_BASE="https://github.com/${REPO}/releases/download/${TARGET_TAG}"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

echo "正在下载 ${REPO} ${TARGET_TAG} (${ARCHIVE_NAME})..."
if ! curl -fsSL "${DOWNLOAD_BASE}/${ARCHIVE_NAME}" -o "${TMP_DIR}/${ARCHIVE_NAME}"; then
  echo "错误: 下载 ${DOWNLOAD_BASE}/${ARCHIVE_NAME} 失败。" >&2
  echo "请确认该版本 Release 资产已发布，或使用 git clone 源码安装。" >&2
  exit 1
fi

if curl -fsSL "${DOWNLOAD_BASE}/SHA256SUMS.txt" -o "${TMP_DIR}/SHA256SUMS.txt" 2>/dev/null; then
  EXPECTED="$(grep " ${ARCHIVE_NAME}\$" "${TMP_DIR}/SHA256SUMS.txt" | awk '{print $1}' | head -n 1 || true)"
  if [ -n "$EXPECTED" ]; then
    if command -v shasum >/dev/null 2>&1; then
      ACTUAL="$(shasum -a 256 "${TMP_DIR}/${ARCHIVE_NAME}" | awk '{print $1}')"
    elif command -v sha256sum >/dev/null 2>&1; then
      ACTUAL="$(sha256sum "${TMP_DIR}/${ARCHIVE_NAME}" | awk '{print $1}')"
    else
      ACTUAL="$EXPECTED"
      echo "提示: 未找到 shasum/sha256sum，跳过本地校验。" >&2
    fi
    if [ "$ACTUAL" != "$EXPECTED" ]; then
      echo "错误: SHA-256 校验失败: expected=${EXPECTED}, actual=${ACTUAL}" >&2
      exit 1
    fi
    echo "已完成 SHA-256 校验。"
  fi
else
  echo "提示: 未找到 SHA256SUMS.txt，跳过校验。" >&2
fi

EXTRACT_DIR="${TMP_DIR}/extract"
mkdir -p "$EXTRACT_DIR"
tar -xzf "${TMP_DIR}/${ARCHIVE_NAME}" -C "$EXTRACT_DIR" --strip-components=1

PARENT_DIR="$(dirname "$INSTALL_DIR")"
STAGE_DIR="${PARENT_DIR}/.dsh-plugin-agy-acp.stage.$$"
BACKUP_DIR="${PARENT_DIR}/.dsh-plugin-agy-acp.bak.$$"
mkdir -p "$PARENT_DIR"
cp -R "$EXTRACT_DIR" "$STAGE_DIR"

if [ -e "$INSTALL_DIR" ] || [ -L "$INSTALL_DIR" ]; then
  mv "$INSTALL_DIR" "$BACKUP_DIR"
fi
if mv "$STAGE_DIR" "$INSTALL_DIR"; then
  rm -rf "$BACKUP_DIR"
else
  if [ -e "$BACKUP_DIR" ]; then
    mv "$BACKUP_DIR" "$INSTALL_DIR"
  fi
  echo "错误: 写入安装目录 ${INSTALL_DIR} 失败，已回滚。" >&2
  exit 1
fi

echo "已安装插件文件至: ${INSTALL_DIR}"

if [ -n "$DSH_CLI_BIN" ] && [ -x "$DSH_CLI_BIN" ]; then
  echo "正在注册插件至 DeepSeek Harness (profile=${PROFILE})..."
  "$DSH_CLI_BIN" plugin --profile "$PROFILE" add "link:${INSTALL_DIR}"
  echo "安装完成！请重启 DeepSeek Harness Desktop 使插件与左侧栏 Antigravity 面板生效。"
else
  echo "未自动检测到 dsh CLI，请手动执行以下命令完成注册:"
  echo "  \"${DEFAULT_DSH_CLI}\" plugin --profile ${PROFILE} add \"link:${INSTALL_DIR}\""
fi
