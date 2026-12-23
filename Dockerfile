# Multi-stage Dockerfile for AetherOS Node.js Backend Server (hosted production)
# Includes optional dependencies so PDF.js retains its native Canvas binding.
# Local ONNX embeddings are never initialized when EMBEDDING_PROVIDER=cloudflare.
FROM node:22-slim AS builder

WORKDIR /app

COPY server/package*.json ./
RUN npm ci --include=dev --include=optional

COPY server/ ./
RUN npm run build

FROM node:22-slim AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV EMBEDDING_PROVIDER=cloudflare
ENV STORAGE_PROVIDER=gridfs

COPY server/package*.json ./
RUN npm ci --omit=dev --include=optional

COPY --from=builder /app/dist ./dist

EXPOSE 5000

CMD ["node", "dist/index.js"]
