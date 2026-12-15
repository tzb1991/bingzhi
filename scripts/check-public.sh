#!/bin/bash
# 发布前检查：确认没有把私人数据推到公开仓库。
#
#   ./scripts/check-public.sh
#
# 只读，不改任何文件。任何一项不通过就以非 0 退出。
set -u
cd "$(dirname "$0")/.." || exit 1

fail=0
ok()  { printf '  ✓ %s\n' "$*"; }
bad() { printf '  ✗ %s\n' "$*"; fail=1; }
title() { printf '\n%s\n' "$*"; }

title "1. 已跟踪文件里有没有私人数据"
hit=0
while IFS= read -r -d '' f; do
  case "$f" in
    *.db|*.db-wal|*.db-shm|*.env|*.log) hit=1; printf '    %s\n' "$f" ;;
    备份/*|app/data/*|app/.tmp/*|shaping/*|prd/*|prototype/*|flomo@*|.workbuddy/*|.research-charts/*)
      hit=1; printf '    %s\n' "$f" ;;
    冰知市场与商业产品规划.md|冰知市场分析图表/*) hit=1; printf '    %s\n' "$f" ;;
  esac
done < <(git ls-files -z)
[ "$hit" -eq 0 ] && ok "无" || bad "上面这些路径不该被跟踪"

title "2. 已跟踪文件内容里的密钥"
secrets=$(git grep -n -I -E 'sk-[A-Za-z0-9]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|-----BEGIN [A-Z ]+PRIVATE KEY-----' -- . 2>/dev/null)
if [ -n "$secrets" ]; then
  printf '%s\n' "$secrets" | sed 's/^/    /'
  bad "发现疑似密钥"
else
  ok "无"
fi

title "3. 已跟踪文件内容里的本机绝对路径"
paths=$(git grep -n -I -E '/Users/[A-Za-z0-9._-]+/' -- . 2>/dev/null)
if [ -n "$paths" ]; then
  printf '%s\n' "$paths" | sed 's/^/    /'
  bad "发现本机路径，换成相对路径或占位符"
else
  ok "无"
fi

title "4. 未跟踪的文件（确认里面没有该藏的）"
untracked=$(git status --porcelain --untracked-files=all 2>/dev/null | sed -n 's/^?? //p')
if [ -n "$untracked" ]; then
  printf '%s\n' "$untracked" | sed 's/^/    /'
  printf '    （以上不会被提交；有私人内容就补进 .gitignore）\n'
else
  ok "无"
fi

title "5. 历史里超过 5MB 的对象"
big=$(git rev-list --objects --all |
  git cat-file --batch-check='%(objecttype) %(objectname) %(objectsize) %(rest)' 2>/dev/null |
  awk '$1=="blob" && $3>5242880 { printf "    %.1f MB  %s\n", $3/1048576, $4 }')
if [ -n "$big" ]; then
  printf '%s\n' "$big"
  bad "仓库里有过大的文件"
else
  ok "无"
fi

title "6. 历史提交里是否出现过私人目录"
hist=$(git log --all --name-only --pretty=format: 2>/dev/null |
  sort -u |
  grep -E '(^|/)(app/data|备份|shaping|prd|prototype|flomo@|\.workbuddy|\.research-charts)|\.db$' |
  sed 's/^/    /')
if [ -n "$hist" ]; then
  printf '%s\n' "$hist"
  bad "历史里出现过私人文件，push 前必须处理"
else
  ok "干净"
fi

printf '\n'
if [ "$fail" -eq 0 ]; then
  echo "全部通过，可以推送。"
else
  echo "没通过，先处理上面标 ✗ 的项。"
fi
exit "$fail"
