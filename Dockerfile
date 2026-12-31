FROM node:24-slim AS build
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm install -g pnpm@12.26.0
WORKDIR /repo
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/contract/package.json packages/contract/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/mcp/package.json apps/mcp/
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm --filter @ilgam/contract build

FROM build AS build-api
RUN pnpm --filter @ilgam/api build && pnpm --filter @ilgam/api deploy --prod --legacy /out

FROM build AS build-web
RUN API_URL=http://api:4000 pnpm --filter @ilgam/web build

FROM node:24-slim AS api
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build-api /out/package.json ./
COPY --from=build-api /out/node_modules ./node_modules
COPY --from=build-api /out/dist ./dist
COPY --from=build-api /out/drizzle ./drizzle
USER node
CMD ["node", "dist/main.js"]

FROM node:24-slim AS web
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
WORKDIR /app
COPY --from=build-web --chown=node:node /repo/apps/web/.next/standalone ./
COPY --from=build-web --chown=node:node /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build-web --chown=node:node /repo/apps/web/public ./apps/web/public
USER node
CMD ["node", "apps/web/server.js"]
