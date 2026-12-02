#!/bin/bash
# 双击这个文件 = 把冰知装成常驻服务。
#
# 装好之后：
#   · 开机自动起，不用再双击任何东西
#   · 进程万一挂了，5 秒内被拉起来
#   · 关掉终端、关掉浏览器都不影响
#   · 想停：app/tools/service.sh stop
#
# 只需做一次。以后双击 bingzhi.command 只是打开界面。

cd "$(dirname "$0")/app" || exit 1

# 双击启动时环境变量很干净，nvm 装的 node 可能不在 PATH 里，先补齐
for d in /opt/homebrew/bin /usr/local/bin "$HOME"/.nvm/versions/node/*/bin; do
  [ -x "$d/node" ] && PATH="$d:$PATH"
done
export PATH

clear 2>/dev/null
echo ""
echo "  冰知 · 安装常驻服务"
echo ""

if ! command -v node >/dev/null 2>&1; then
  echo "  找不到 node。先装一个：https://nodejs.org （LTS，v22.5 以上）"
  echo ""
  read -r -p "  按回车关闭…" _
  exit 1
fi
echo "  node：$(command -v node)  $(node -v)"
echo ""

if [ ! -d node_modules ]; then
  echo "  安装依赖…"
  npm install --silent || { echo "  依赖装不上，检查网络"; read -r -p "  按回车关闭…" _; exit 1; }
fi

echo "  构建界面…"
npm run build --silent || {
  echo "  构建失败。日志：npm run build"
  read -r -p "  按回车关闭…" _
  exit 1
}
echo ""

./tools/service.sh install

echo ""
read -r -p "  按回车关闭这个窗口…" _
