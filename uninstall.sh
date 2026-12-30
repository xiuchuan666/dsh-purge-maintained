#!/usr/bin/env bash
# uninstall.sh — dsh-purge 一键卸载（macOS / Linux / Git Bash）
#
# 做四件事：还原宿主补丁 / shim → 从 profile 摘掉依赖与 pnpm-lock 记录 →
# 删除插件目录与数据目录 → 重启宿主。不碰 sessions/、credentials、回滚点（除非 -P）。
#
# 用法：
#   ./uninstall.sh
#   ./uninstall.sh -p desktop -n       # dry-run
#   ./uninstall.sh -P                  # 连 plugin-backups/dsh-purge 一起清掉（不可恢复）
#   ./uninstall.sh --no-restart        # 不动宿主进程
set -euo pipefail

PLUGIN="dsh-purge"
REPO="${DSH_PURGE_REPO:-xiuchuan666/dsh-purge-maintained}"
PROFILE="desktop"
DHOME=""
DRY=0
PURGE=0
NO_RESTART=0

usage() {
  cat <<'EOF'
用法：./uninstall.sh [选项]
  -p, --profile <name>   profile 名（默认 desktop）
      --home <dir>       DSH_HOME（默认 $DSH_HOME 或 ~/.dsh）
  -n, --dry-run          只检查，不落盘
  -P, --purge-backups    连 plugin-backups/dsh-purge 一起删除（不可恢复）
      --no-restart       不自动关闭 / 重启宿主
      --repo <owner/repo> 覆盖 GitHub 仓库
  -h, --help             显示本说明
EOF
}

need_arg() {
  if [ "$#" -lt 2 ]; then
    echo "参数 $1 需要一个值" >&2
    exit 2
  fi
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    -p|--profile) need_arg "$@"; PROFILE="$2"; shift 2 ;;
    --home) need_arg "$@"; DHOME="$2"; shift 2 ;;
    -n|--dry-run) DRY=1; shift ;;
    -P|--purge-backups) PURGE=1; shift ;;
    --no-restart) NO_RESTART=1; shift ;;
    --repo) need_arg "$@"; REPO="$2"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "未知参数：$1" >&2; usage >&2; exit 2 ;;
  esac
done

SCRIPT_DIR=""
if [ -n "${BASH_SOURCE[0]:-}" ] && [ -f "${BASH_SOURCE[0]}" ]; then
  SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
fi

is_repo() {
  [ -n "${1:-}" ] && [ -f "$1/package.json" ] && [ -f "$1/scripts/oneclick.mjs" ] && grep -q '"name"[[:space:]]*:[[:space:]]*"dsh-purge"' "$1/package.json"
}

TMP=""
cleanup() {
  if [ -n "${TMP:-}" ] && [ -d "$TMP" ]; then rm -rf "$TMP"; fi
}
trap cleanup EXIT

SRC="$SCRIPT_DIR"
if ! is_repo "$SRC"; then
  # 不在仓库里（只拿了这一个脚本）：从 GitHub 拉 main.zip 取引擎
  TMP="$(mktemp -d "${TMPDIR:-/tmp}/dsh-purge-oneclick.XXXXXX")"
  ZPATH="$TMP/dsh-purge-main.zip"
  URL="https://github.com/${REPO}/archive/refs/heads/main.zip"
  echo "==> 从 GitHub 下载：$URL"
  if command -v curl >/dev/null 2>&1; then
    curl -fL --retry 3 -o "$ZPATH" "$URL" || { echo "[X] 下载失败：$URL" >&2; exit 3; }
  elif command -v wget >/dev/null 2>&1; then
    wget -O "$ZPATH" "$URL" || { echo "[X] 下载失败：$URL" >&2; exit 3; }
  else
    echo "[X] 需要 curl 或 wget 下载源码包（可先 git clone 仓库再运行仓库里的 uninstall.sh）" >&2
    exit 3
  fi
  echo "==> 解压"
  mkdir -p "$TMP/x"
  if command -v ditto >/dev/null 2>&1; then
    ditto -x -k "$ZPATH" "$TMP/x" || { echo "[X] 解压失败（ditto）" >&2; exit 3; }
  elif command -v python3 >/dev/null 2>&1; then
    python3 -c 'import zipfile,sys; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])' "$ZPATH" "$TMP/x" || { echo "[X] 解压失败（python3）" >&2; exit 3; }
  elif command -v unzip >/dev/null 2>&1; then
    unzip -q "$ZPATH" -d "$TMP/x" || { echo "[X] 解压失败（unzip）" >&2; exit 3; }
  else
    echo "[X] 需要 ditto / python3 / unzip 之一来解压" >&2
    exit 3
  fi
  SRC="$(find "$TMP/x" -maxdepth 2 -type f -name package.json -exec dirname {} \; | head -n 1)"
  if [ -z "$SRC" ] || ! is_repo "$SRC"; then echo "[X] zip 结构异常：找不到 dsh-purge 源码目录" >&2; exit 3; fi
fi

find_node() {
  if [ -n "${DSH_PURGE_NODE:-}" ] && [ -x "${DSH_PURGE_NODE}" ]; then printf '%s\n' "$DSH_PURGE_NODE"; return 0; fi
  local dh="${DHOME:-${DSH_HOME:-$HOME/.dsh}}"
  local c
  for c in \
    "$dh/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin/node" \
    "$dh/dsh-runtimes/dsh-primary-runtime/dependencies/node/node" \
    "/Applications/DeepSeek Harness.app/Contents/Resources/runtime/primary-runtime/dependencies/node/bin/node" \
    "$HOME/Applications/DeepSeek Harness.app/Contents/Resources/runtime/primary-runtime/dependencies/node/bin/node" \
    "/opt/DeepSeek Harness/resources/runtime/primary-runtime/dependencies/node/bin/node" \
    "$HOME/.local/share/DeepSeek Harness/resources/runtime/primary-runtime/dependencies/node/bin/node" \
    "/opt/deepseek-harness/resources/runtime/primary-runtime/dependencies/node/bin/node" \
    "$HOME/.local/share/deepseek-harness/resources/runtime/primary-runtime/dependencies/node/bin/node"; do
    if [ -x "$c" ]; then printf '%s\n' "$c"; return 0; fi
  done
  if command -v node >/dev/null 2>&1; then command -v node; return 0; fi
  for c in /opt/homebrew/bin/node /usr/local/bin/node "$HOME/.volta/bin/node" "$HOME/.asdf/shims/node" "$HOME/.local/share/mise/shims/node"; do
    if [ -x "$c" ]; then printf '%s\n' "$c"; return 0; fi
  done
  for c in "$HOME"/.nvm/versions/node/*/bin/node; do
    if [ -x "$c" ]; then printf '%s\n' "$c"; return 0; fi
  done
  return 1
}

NODE_BIN="$(find_node || true)"
if [ -z "$NODE_BIN" ]; then
  echo "[X] 找不到 node（需要 Node.js >= 24；或让 DSH 自带 node 位于 DSH_HOME/dsh-runtimes 下）" >&2
  exit 3
fi

ARGS=("$SRC/scripts/oneclick.mjs" "uninstall")
if [ -n "$DHOME" ]; then ARGS+=(--home "$DHOME"); fi
ARGS+=(--profile "$PROFILE")
if [ "$SRC" != "$SCRIPT_DIR" ]; then ARGS+=(--src "$SRC"); fi
if [ "$DRY" = "1" ]; then ARGS+=(--dry-run); fi
if [ "$PURGE" = "1" ]; then ARGS+=(--purge-backups); fi
if [ "$NO_RESTART" = "1" ]; then ARGS+=(--no-restart); fi

set +e
"$NODE_BIN" "${ARGS[@]}"
CODE=$?
set -e
exit "$CODE"
