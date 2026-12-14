# 冰知 · 运行镜像
#
# 后端零依赖（node:http + 内置 node:sqlite），运行时不需要 node_modules：
# 前端在构建阶段打成静态文件，跑起来只有 server/ + observers/ + web/dist/。

FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
ENV BINGZHI_DATA_DIR=/data
ENV BINGZHI_PORT=8787

COPY --from=build /app/package.json ./package.json
COPY --from=build /app/server ./server
COPY --from=build /app/observers ./observers
COPY --from=build /app/web/dist ./web/dist

# 库和图片都在这里；挂卷出去，容器删了数据还在
RUN mkdir -p /data
VOLUME ["/data"]
EXPOSE 8787

# 首次启动用 BINGZHI_PASSWORD 设访问密码（已设过就跳过）
CMD ["node", "server/index.js"]
