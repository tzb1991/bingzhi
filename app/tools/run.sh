#!/bin/bash
# launchd 真正执行的就是这个文件。
#
# 为什么不直接在 plist 里写 node 的绝对路径：node 是会被升级、会被卸载的
# （nvm 换版本、WorkBuddy 升级都会让老路径消失）。把「找 node」放在这里，
# 路径变了只改这一个文件，不用重装守护进程。

cd "$(dirname "$0")/.." || exit 1

NODE=""

# 0. 手动指派的优先（BINGZHI_NODE=/path/to/node）
if [ -n "$BINGZHI_NODE" ] && [ -x "$BINGZHI_NODE" ]; then
  NODE="$BINGZHI_NODE"
fi

# 1. Homebrew（系统级，最不会被清理）
if [ -z "$NODE" ]; then
  for c in /opt/homebrew/bin/node /usr/local/bin/node; do
    [ -x "$c" ] && NODE="$c" && break
  done
fi

# 2. nvm 里的 v24（本项目实测通过的版本），再退回任意版本
if [ -z "$NODE" ]; then
  for c in "$HOME"/.nvm/versions/node/v24*/bin/node; do
    [ -x "$c" ] && NODE="$c" && break
  done
fi
if [ -z "$NODE" ]; then
  for c in "$HOME"/.nvm/versions/node/*/bin/node; do
    [ -x "$c" ] && NODE="$c"
  done
fi

# 3. 最后才是 PATH 里的（WorkBuddy 自带的 node 会走这里）
if [ -z "$NODE" ]; then
  NODE="$(command -v node)"
fi

if [ -z "$NODE" ] || [ ! -x "$NODE" ]; then
  echo "$(date '+%Y-%m-%d %H:%M:%S') [FATAL] 找不到 node，检查 Homebrew 或 nvm 安装" >&2
  exit 127
fi

echo "$(date '+%Y-%m-%d %H:%M:%S') [BOOT] node=$NODE"
exec "$NODE" server/index.js
