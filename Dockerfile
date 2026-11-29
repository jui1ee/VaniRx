# syntax=docker/dockerfile:1

###############################################################################
# VaniRx — multi-stage production image.
#
# Stage 1 installs dependencies and builds the Next.js standalone output.
# Stage 2 ships only the standalone server plus the static assets and the
# data directory, running as a non-root user.
###############################################################################

# ------------------------------- deps stage --------------------------------
FROM node:22-alpine AS deps
WORKDIR /app

# libc6-compat keeps native modules (if any) happy on Alpine.
RUN apk add --no-cache libc6-compat

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

# ------------------------------ builder stage ------------------------------
FROM node:22-alpine AS builder
WORKDIR /app

RUN apk add --no-cache libc6-compat

COPY --from=deps /app/node_modules ./node_modules
COPY . .

# The 31 MB source dataset is only needed to REBUILD the formulary, never at
# runtime. Keeping it out of the image keeps the final layer small.
RUN rm -rf data/source

# Build the standalone server.
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

# ------------------------------ runner stage -------------------------------
FROM node:22-alpine AS runner
WORKDIR /app

RUN apk add --no-cache libc6-compat

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

# `nextjs` is the unprivileged runtime user (uid 1001) shipped by the base image.
RUN addgroup --system --gid 1001 nodejs \
  && adduser --system --uid 1001 nextjs

COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

# NOTE: the standalone output already traces `public/` (it contains the
# committed signature.png), so this copies the directory CONTENTS rather than
# the directory itself — otherwise the result would be /app/public/public/.
COPY --from=builder --chown=nextjs:nodejs /app/public/ ./public/

# The runtime JSON store lives here and must be writable by the app user.
# Same trailing-slash trick as above, so there is no /app/data/data/.
COPY --from=builder --chown=nextjs:nodejs /app/data/ ./data/
RUN chown -R nextjs:nodejs /app/data \
  && chmod -R u+rwX,g+rwX /app/data

USER nextjs

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/capabilities').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.js"]
