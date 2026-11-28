# syntax=docker/dockerfile:1
# AMACCAO FLOW - 1 image gồm API + giao diện đã build. Dùng cùng docker-compose.yml

# ---------- Build giao diện ----------
FROM node:22-alpine AS web
WORKDIR /web
COPY frontend/package*.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ .
RUN npm run build

# ---------- API + phục vụ giao diện ----------
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=4000 TZ=Asia/Ho_Chi_Minh UPLOAD_DIR=/app/uploads
RUN apk add --no-cache tzdata
COPY backend/package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY backend/ .
COPY --from=web /web/dist ./public
RUN mkdir -p /app/uploads && chown -R node:node /app/uploads
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s \
  CMD wget -qO- http://127.0.0.1:4000/api/health >/dev/null || exit 1
# Tự cập nhật CSDL + tạo admin (nếu chưa có) rồi khởi động
CMD ["sh", "-c", "node scripts/migrate.js && node scripts/fix-supplier-codes.js && node scripts/seed.js && node src/index.js"]
