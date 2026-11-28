#!/bin/bash
# 双击这个文件就能启动「冰知」。关掉窗口即停止。
cd "$(dirname "$0")/app" || exit 1

echo ""
echo "  冰知 · 正在启动"
echo ""

if ! command -v node >/dev/null 2>&1; then
  echo "  没有找到 Node.js。先装一个：https://nodejs.org （选 LTS，v22 以上）"
  echo ""
  read -r -p "  按回车关闭…" _
  exit 1
fi

NODE_MAJOR=$(node -e "console.log(process.versions.node.split('.')[0])")
if [ "$NODE_MAJOR" -lt 22 ]; then
  echo "  当前 Node 版本 $(node -v) 太旧，需要 v22.5 以上。"
  echo "  去 https://nodejs.org 装最新的 LTS 版本。"
  echo ""
  read -r -p "  按回车关闭…" _
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "  第一次运行，安装前端依赖（约 1 分钟）…"
  npm install --silent || { echo "  安装失败，检查网络后重试"; read -r -p "  按回车关闭…" _; exit 1; }
fi

if [ ! -f web/dist/index.html ]; then
  echo "  构建前端…"
  npm run build --silent >/dev/null 2>&1 || { echo "  构建失败"; read -r -p "  按回车关闭…" _; exit 1; }
fi

PORT=$(node -e "console.log(process.env.BINGZHI_PORT||8787)")
( sleep 2; open "http://127.0.0.1:$PORT" ) &

node server/index.js

echo ""
echo "  已停止。"
read -r -p "  按回车关闭窗口…" _
