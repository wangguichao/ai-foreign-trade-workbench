ARG NODE_IMAGE=node:24.14.1-bookworm-slim
FROM ${NODE_IMAGE} AS deps
WORKDIR /ftw
ENV PNPM_HOME=/pnpm NEXT_TELEMETRY_DISABLED=1
RUN npm install --global pnpm@11.1.1
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/worker/package.json apps/worker/
COPY packages/contracts/package.json packages/contracts/
COPY packages/calculation/package.json packages/calculation/
COPY packages/persistence/package.json packages/persistence/
COPY packages/ai/package.json packages/ai/
COPY packages/connectors/package.json packages/connectors/
RUN pnpm install --frozen-lockfile
FROM deps AS build
COPY apps/web/src apps/web/src
COPY packages/contracts/src packages/contracts/src
COPY packages/calculation/src packages/calculation/src
COPY packages/persistence/src packages/persistence/src
COPY packages/ai/src packages/ai/src
COPY packages/connectors/src packages/connectors/src
COPY apps/web/tsconfig.json apps/web/
RUN pnpm --filter @ftw/contracts compile && pnpm --filter @ftw/web build
FROM ${NODE_IMAGE} AS runtime
WORKDIR /ftw
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
COPY --from=build --chown=node:node /ftw ./
USER node
WORKDIR /ftw/apps/web
CMD ["node","node_modules/next/dist/bin/next","start","-H","0.0.0.0","-p","3000"]
