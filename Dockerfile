FROM node:22-bookworm-slim

WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --prod --frozen-lockfile \
  && pnpm store prune

COPY server ./server
COPY deploy/russian-trusted-ca.pem /app/certs/russian-trusted-ca.pem

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3012
ENV WA_PROFILE=prod
ENV WA_AUTH_DIR=.wa-auth
ENV TZ=Europe/Moscow
ENV NODE_EXTRA_CA_CERTS=/app/certs/russian-trusted-ca.pem

EXPOSE 3012

CMD ["node", "server/index.mjs"]
