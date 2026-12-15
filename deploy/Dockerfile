# Ảnh chạy API trên máy chủ cửa hàng (T17). Dựng từ thư mục gốc repo:
#   docker build -f deploy/Dockerfile -t vin-dms-api .
# W51 vòng 4 (tiêu chí 6.7): ghim ảnh gốc theo mã (Dependabot mở PR khi có bản mới).
FROM node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070
WORKDIR /app
RUN corepack enable
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages ./packages
COPY apps ./apps
RUN pnpm install --frozen-lockfile \
 && pnpm --filter "./packages/**" build \
 && pnpm --filter @vin/api build \
 && rm -rf packages/dms/fixtures
# Số phiên bản hiện ở /health và trong PM (cap-nhat.sh truyền thẻ git + mã commit).
ARG APP_VERSION=dev
ENV NODE_ENV=production PORT=3100 APP_VERSION=$APP_VERSION
USER node
EXPOSE 3100
# W51 vòng 7 (6.10): sẵn sàng = CSDL trả lời + đủ migration + không đang tắt (/health/live chỉ hỏi tiến trình).
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 CMD node -e "fetch('http://localhost:3100/api/v1/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Chạy migration rồi bật API (migration chạy lại không sao).
# W51 vòng 7 (6.9): `exec` để node nhận thẳng SIGTERM của docker stop (sh không chuyển tín hiệu) → tắt êm.
CMD ["sh", "-c", "node packages/db/dist/migrate.js && exec node apps/api/dist/main.js"]
