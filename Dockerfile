# Production image: one Node process serves the API (/api) and the built web app (everything else).
# Two stages: everything is built in the first; the second has only Node, the server bundle, its
# production dependencies, the migrations, the invoice fonts and the web app. No package managers,
# compilers or dev tools ship, and `scripts/scan-image.sh` checks what does for known vulnerabilities.
# Bases pinned by digest, each at least 10 days old (supply-chain rule).

# Build: Node 22.23.5 (released 2026-11-11), image built 2026-11-24.
FROM node:22.23.5-bookworm-slim@sha256:d20a7b8b4184bf74fe77499b5460a3d69e582bc733d50287e40c3fe791764851 AS build
# pnpm comes from Corepack, which checks it against the sha512 in package.json's packageManager.
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable pnpm
WORKDIR /src
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
RUN corepack install
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
COPY packages/invoice-doc/package.json packages/invoice-doc/
RUN pnpm install --frozen-lockfile
COPY . .
# Public client config (Supabase URL + publishable key) comes from .env.<WEB_MODE>: .env.production when
# deployed; the black-box test environment builds the same image with WEB_MODE=blackbox (local Supabase).
ARG WEB_MODE=production
RUN pnpm --filter @invoices/web build --mode "$WEB_MODE" \
 && pnpm --filter @invoices/api bundle \
 && pnpm --filter @invoices/api deploy --prod --legacy /out \
 && rm -rf /out/src /out/test /out/scripts

# Runtime: Google's distroless Node (no shell, package manager or OS tools), running as a non-root user.
# Node 22.23.5; image published 2026-11-25.
FROM gcr.io/distroless/nodejs22-debian13:nonroot@sha256:df9874dc88ade797f8d64afe03815591fc71eb3d8d4a86bf2bda04275b21dab1
WORKDIR /app
COPY --from=build /out/package.json ./
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /src/apps/api/dist ./dist
COPY --from=build /src/apps/api/drizzle ./drizzle
COPY --from=build /src/packages/invoice-doc/fonts ./fonts
COPY --from=build /src/apps/web/dist ./web
ENV NODE_ENV=production PORT=8080 WEB_DIST=/app/web MIGRATIONS_DIR=/app/drizzle INVOICE_FONTS_DIR=/app/fonts \
    MIGRATE_ON_START=true
EXPOSE 8080
CMD ["--enable-source-maps", "dist/server.mjs"]
