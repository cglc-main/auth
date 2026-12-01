# Next.js standalone server for auth.bulbashenko.com. Also carries the admin scripts (scripts/*.mjs): the
# hydra-clients Job and bootstrap-admin run from this image.
FROM node:24.23.0-alpine@sha256:da569d43a16b0fb87cfd57abdbf55e8bf7175a19683ebca4328bbddb68061a4c AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:24.23.0-alpine@sha256:da569d43a16b0fb87cfd57abdbf55e8bf7175a19683ebca4328bbddb68061a4c AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:24.23.0-alpine@sha256:da569d43a16b0fb87cfd57abdbf55e8bf7175a19683ebca4328bbddb68061a4c AS runtime
LABEL org.opencontainers.image.title="auth.bulbashenko.com UI" \
      org.opencontainers.image.source="https://github.com/cglc-main/auth" \
      org.opencontainers.image.licenses="MIT"
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --chown=node:node scripts ./scripts
USER node
EXPOSE 3000
CMD ["node", "server.js"]
