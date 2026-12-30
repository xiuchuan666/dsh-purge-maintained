#!/usr/bin/env bash
# install.sh — dsh-purge 一键安装 / 更新 / 回滚（macOS / Linux / Git Bash）
#
# 用法：
#   ./install.sh                      # 从当前仓库安装 / 更新（默认 desktop profile）
#   ./install.sh -a                   # 装完立刻应用补丁（dsh-purge --apply）
#   ./install.sh -p web               # 装到 web profile
#   ./install.sh -f ./pkg.zip         # 用本地离线 zip
#   ./install.sh -n                   # Dry-run：只检查不落盘
#   ./install.sh -l                   # 列出回滚点
#   ./install.sh -r 20261230-201530   # 回滚到某个回滚点
#   ./install.sh -d                   # 只读诊断
#   ./install.sh --remote             # 即使当前在仓库里也从 GitHub 拉最新 main.zip
#
# 真正的逻辑在 scripts/oneclick.mjs（Node）。这个脚本只负责：找 node、
# 必要时下载并解压 main.zip（或 -f 本地 zip）、把参数转发给引擎。
#
# 注意：macOS 自带 bash 3.2 在双引号里遇到 "$var" 紧跟中文时会把后续字节并进变量名，
# 所以 $var 后面接中文一律写成 ${var}中文。
set -euo pipefail

PLUGIN="dsh-purge"
REPO="${DSH_PURGE_REPO:-xiuchuan666/dsh-purge-maintained}"
PROFILE="desktop"
DHOME=""
ZIP=""
DRY=0
FORCE=0
APPLY=0
NO_BACKUP=0
NO_RESTART=0
LIST=0
DOCTOR=0
REMOTE=0
RESTORE=""

usage() {
  cat <<'EOF'
用法：./install.sh [选项]
  -p, --profile <name>   profile 名（默认 desktop）
      --home <dir>       DSH_HOME（默认 $DSH_HOME 或 ~/.dsh）
  -f, --zip <path>       用本地离线 zip
  -n, --dry-run          只检查，不落盘
  -F, --force            已是最新也重装
  -a, --apply            装完立刻应用补丁（dsh-purge --apply）
  -l, --list-backups     列出回滚点
  -r, --restore <stamp>  回滚到某个回滚点
  -d, --doctor           只读诊断
      --no-backup        不写回滚点
      --no-restart       不自动关闭 / 重启宿主
      --remote           即使当前在仓库里也从 GitHub 拉最新 main.zip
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
    -f|--zip) need_arg "$@"; ZIP="$2"; shift 2 ;;
    -n|--dry-run) DRY=1; shift ;;
    -F|--force) FORCE=1; shift ;;
    -a|--apply) APPLY=1; shift ;;
    -l|--list-backups) LIST=1; shift ;;
    -r|--restore) need_arg "$@"; RESTORE="$2"; shift 2 ;;
    -d|--doctor) DOCTOR=1; shift ;;
    --no-backup) NO_BACKUP=1; shift ;;
    --no-restart) NO_RESTART=1; shift ;;
    --remote) REMOTE=1; shift ;;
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

SRC=""
USE_REMOTE=0
if [ -n "$ZIP" ] || [ "$REMOTE" = "1" ] || ! is_repo "$SCRIPT_DIR"; then USE_REMOTE=1; fi
if [ "$USE_REMOTE" = "0" ]; then
  SRC="$SCRIPT_DIR"
else
  TMP="$(mktemp -d "${TMPDIR:-/tmp}/dsh-purge-oneclick.XXXXXX")"
  ZPATH=""
  if [ -n "$ZIP" ]; then
    if [ ! -f "$ZIP" ]; then echo "[X] zip 不存在：$ZIP" >&2; exit 3; fi
    ZPATH="$ZIP"
    echo "==> 使用本地包 $ZPATH"
  else
    ZPATH="$TMP/dsh-purge-main.zip"
    URL="https://github.com/${REPO}/archive/refs/heads/main.zip"
    echo "==> 从 GitHub 下载最新版：$URL"
    if command -v curl >/dev/null 2>&1; then
      curl -fL --retry 3 -o "$ZPATH" "$URL" || { echo "[X] 下载失败：$URL（可先 git clone 仓库再运行仓库里的 install.sh，或用 -f 离线包）" >&2; exit 3; }
    elif command -v wget >/dev/null 2>&1; then
      wget -O "$ZPATH" "$URL" || { echo "[X] 下载失败：$URL" >&2; exit 3; }
    else
      echo "[X] 需要 curl 或 wget 下载源码包" >&2
      exit 3
    fi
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

CMD="install"
if [ "$DOCTOR" = "1" ]; then CMD="doctor"; fi
if [ "$LIST" = "1" ]; then CMD="backups"; fi
if [ -n "$RESTORE" ]; then CMD="restore"; fi

ARGS=("$SRC/scripts/oneclick.mjs" "$CMD")
if [ "$CMD" = "restore" ]; then ARGS+=("$RESTORE"); fi
if [ "$CMD" = "install" ] || [ "$CMD" = "doctor" ]; then
  if [ -n "$DHOME" ]; then ARGS+=(--home "$DHOME"); fi
  ARGS+=(--profile "$PROFILE")
elif [ "$CMD" = "backups" ] || [ "$CMD" = "restore" ]; then
  if [ -n "$DHOME" ]; then ARGS+=(--home "$DHOME"); fi
fi
if [ "$CMD" = "install" ]; then
  if [ "$SRC" != "$SCRIPT_DIR" ]; then ARGS+=(--src "$SRC"); fi
  if [ "$DRY" = "1" ]; then ARGS+=(--dry-run); fi
  if [ "$FORCE" = "1" ]; then ARGS+=(--force); fi
  if [ "$APPLY" = "1" ]; then ARGS+=(--apply); fi
  if [ "$NO_BACKUP" = "1" ]; then ARGS+=(--no-backup); fi
  if [ "$NO_RESTART" = "1" ]; then ARGS+=(--no-restart); fi
elif [ "$CMD" = "restore" ] && [ "$NO_RESTART" = "1" ]; then
  ARGS+=(--no-restart)
fi

set +e
"$NODE_BIN" "${ARGS[@]}"
CODE=$?
set -e
exit "$CODE"
