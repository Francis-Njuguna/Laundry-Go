# Build from the MONOREPO ROOT, not backend/:
#   docker build -f backend/Dockerfile .
# The backend imports @laundrygo/shared, a workspace sibling, so the build
# context must include packages/ or the import cannot resolve.
FROM node:20-alpine AS builder
WORKDIR /app

# Manifests first so the dependency layer caches independently of source.
COPY package.json package-lock.json ./
COPY backend/package.json ./backend/
COPY packages/shared/package.json ./packages/shared/

# npm workspaces, not yarn — this repo has no yarn.lock.
RUN npm ci

COPY packages/shared ./packages/shared
COPY backend ./backend

# Runs backend's prebuild first, emitting the CommonJS build of
# @laundrygo/shared that the compiled backend requires at runtime.
RUN npm run build --workspace backend

FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production

# Production dependency tree only — no typescript/ts-node in the final image.
COPY package.json package-lock.json ./
COPY backend/package.json ./backend/
COPY packages/shared/package.json ./packages/shared/
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=builder /app/backend/dist ./backend/dist
COPY --from=builder /app/packages/shared/dist ./packages/shared/dist

EXPOSE 4000
CMD ["node", "backend/dist/index.js"]
