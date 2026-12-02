#!/bin/bash
# 双击这个文件打开「冰知」。
#
# 服务是常驻的（macOS launchd 托管）：关掉这个窗口、关掉浏览器、合上盖子
# 都不影响；进程万一挂了会被自动拉起，开机也会自己起。想真正停掉：
#   app/tools/service.sh stop

cd "$(dirname "$0")/app" || exit 1

# 双击启动时环境变量很干净，nvm 装的 node 可能不在 PATH 里，先补齐
for d in /opt/homebrew/bin /usr/local/bin "$HOME"/.nvm/versions/node/*/bin; do
  [ -x "$d/node" ] && PATH="$d:$PATH"
done
export PATH

PORT=${BINGZHI_PORT:-8787}
pause() { read -r -p "  按回车关闭…" _; }
up() { curl -s -m 2 "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1; }
open_it() { ( sleep 0.4; open "http://127.0.0.1:$PORT" ) & }

echo ""
echo "  冰知 · 正在启动"
echo ""

if ! command -v node >/dev/null 2>&1; then
  echo "  没有找到 Node.js。先装一个：https://nodejs.org （选 LTS，v22.5 以上）"
  echo ""
  pause
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "  第一次运行，安装前端依赖（约 1 分钟）…"
  npm install --silent || { echo "  安装失败，检查网络后重试"; pause; exit 1; }
fi

# 构建产物不在就构建一次（约 1 秒）。改过前端后跑 npm run build 即可，
# 服务不用重启：静态文件是每次请求现读的。
if [ ! -d web/dist ]; then
  echo "  构建界面…"
  if ! npm run build --silent >/tmp/bingzhi-build.log 2>&1; then
    echo "  构建失败，最后几行日志："
    tail -12 /tmp/bingzhi-build.log | sed 's/^/    /'
    echo "  日志全文：/tmp/bingzhi-build.log"
    echo ""
    pause
    exit 1
  fi
fi

# 已经在跑：直接开浏览器
if up; then
  echo "  已在运行，直接打开 http://127.0.0.1:$PORT"
  open_it
  sleep 1
  exit 0
fi

echo "  启动常驻服务…"
if ./tools/service.sh start 2>/dev/null | grep -q "已启动"; then
  open_it
  sleep 1
  exit 0
fi

# 守护进程还没装（或没起来）：装一次，之后就不用管了
if ./tools/service.sh install | grep -q "已装好"; then
  open_it
  sleep 1
  exit 0
fi

# 兜底：守护进程装不上时，前台运行 + 自动重启循环。
# 窗口别关（关掉就停），但服务自己崩了会在 2 秒后回来。
echo ""
echo "  常驻方式没装上，改用前台运行（这个窗口别关）。"
echo "  想装成开机自启：双击根目录的「安装常驻.command」"
echo ""
( sleep 1; open "http://127.0.0.1:$PORT" ) &
while true; do
  node server/index.js
  code=$?
  # 退出码 0 = 正常退出（比如端口已被占用），不该重启
  [ $code -eq 0 ] && break
  echo ""
  echo "  服务异常退出（$code），2 秒后自动重启…（Ctrl+C 停止）"
  sleep 2
done
echo ""
echo "  已停止。"
pause
