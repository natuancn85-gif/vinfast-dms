# Ảnh chạy API trên máy chủ cửa hàng (T17). Dựng từ thư mục gốc repo:
#   docker build -f deploy/Dockerfile -t vin-dms-api .
FROM node:22-bookworm-slim
WORKDIR /app
RUN corepack enable
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages ./packages
COPY apps ./apps
RUN pnpm install --frozen-lockfile \
 && pnpm --filter "./packages/**" build \
 && pnpm --filter @vin/api build \
 && rm -rf packages/dms/fixtures
ENV NODE_ENV=production PORT=3100
USER node
EXPOSE 3100
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD node -e "fetch('http://localhost:3100/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Chạy migration rồi bật API (migration chạy lại không sao).
CMD ["sh", "-c", "node packages/db/dist/migrate.js && node apps/api/dist/main.js"]
