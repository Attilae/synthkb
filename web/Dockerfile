FROM node:22-slim AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm install --global pnpm@12.26.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./

FROM base AS dependencies
RUN pnpm install --frozen-lockfile --prod

FROM base AS build
RUN pnpm install --frozen-lockfile
COPY . .
# Pages from an older build reload instead of failing. Railway sets this.
ARG RAILWAY_GIT_COMMIT_SHA
ENV NEXT_DEPLOYMENT_ID=$RAILWAY_GIT_COMMIT_SHA
# Settings are read when the server runs, so the build needs none of them.
RUN pnpm build

FROM node:22-slim
WORKDIR /app
ARG RAILWAY_GIT_COMMIT_SHA
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 NEXT_DEPLOYMENT_ID=$RAILWAY_GIT_COMMIT_SHA
COPY --from=dependencies /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/.next ./.next
# There is no public folder. Copy it here too if one is added.
# The fonts for the pictures of shared links, read when the server runs.
COPY assets ./assets
COPY package.json next.config.ts tsconfig.json ./
# For `auth migrate` and `auth create-admin`, which load lib/auth.ts.
COPY lib ./lib
USER node
CMD ["node", "node_modules/next/dist/bin/next", "start"]
