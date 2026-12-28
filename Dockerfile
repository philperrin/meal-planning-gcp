# Multi-stage Node 24 Dockerfile for Google Cloud Run (Project: meal-planning-app-507921)
# Canonical MHDV Full-Stack TypeScript Container (React 19 + Node 24/Express + Firestore)

FROM node:24-slim AS builder
WORKDIR /app

COPY package.json package-lock.json ./
COPY shared/package.json ./shared/
COPY server/package.json ./server/
COPY client/package.json ./client/

RUN npm ci

COPY shared ./shared
COPY server ./server
COPY client ./client

RUN npm run build

FROM node:24-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8080
ENV DATA_STORE=firestore

COPY package.json package-lock.json ./
COPY shared/package.json ./shared/
COPY server/package.json ./server/
COPY client/package.json ./client/

RUN npm ci --omit=dev --workspace=shared --workspace=server

COPY --from=builder /app/shared/dist ./shared/dist
COPY --from=builder /app/server/dist ./server/dist
COPY --from=builder /app/client/dist ./client/dist

# Non-root user for container hardening
RUN chown -R node:node /app
USER node

EXPOSE 8080
CMD ["node", "server/dist/index.js"]
