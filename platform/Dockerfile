FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production NITRO_HOST=0.0.0.0 NITRO_PORT=3000 TENON_DATA_DIR=/data
RUN mkdir -p /data && chown node:node /data
# Nitro 随产物复制运行时依赖；最终镜像不包含源码、开发依赖和测试数据。
COPY --from=build /app/.output ./.output
USER node
VOLUME ["/data"]
EXPOSE 3000
CMD ["node", ".output/server/index.mjs"]
