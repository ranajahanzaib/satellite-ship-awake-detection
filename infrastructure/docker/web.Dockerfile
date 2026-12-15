FROM node:22-bookworm-slim AS base
RUN npm install --global pnpm@10.6.3
WORKDIR /app

FROM base AS build
COPY apps/web/package.json apps/web/pnpm-lock.yaml apps/web/pnpm-workspace.yaml ./apps/web/
RUN pnpm --dir apps/web install --frozen-lockfile
COPY apps/web ./apps/web
COPY configs ./configs
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm --dir apps/web build

FROM base AS runtime
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=build --chown=node:node /app/apps/web ./apps/web
COPY --from=build --chown=node:node /app/configs ./configs
RUN mkdir -p /app/data/raw /app/data/manifests && chown -R node:node /app/data
USER node
WORKDIR /app/apps/web
EXPOSE 3000
CMD ["pnpm", "start", "--hostname", "0.0.0.0"]
