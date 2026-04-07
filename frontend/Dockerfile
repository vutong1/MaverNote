# ── Stage 1: Build ──────────────────────────────────────────────────────────
FROM node:22-slim AS builder

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm install

COPY . .

# NEXT_PUBLIC_* vars are baked into the browser JS bundle at build time.
# Leave NEXT_PUBLIC_API_URL empty so API calls use relative paths (/api/*)
# which are handled by the Next.js rewrite proxy → backend container.
ARG NEXT_PUBLIC_API_URL=""
ARG NEXT_PUBLIC_API_TOKEN=""
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
ENV NEXT_PUBLIC_API_TOKEN=$NEXT_PUBLIC_API_TOKEN

# BACKEND_URL must be set at build time because Next.js rewrites() is evaluated
# during `next build` and the destination is baked into the route manifest.
ARG BACKEND_URL=http://backend:4000
ENV BACKEND_URL=$BACKEND_URL

RUN npm run build

# ── Stage 2: Run ─────────────────────────────────────────────────────────────
FROM node:22-slim AS runner

WORKDIR /app

ENV NODE_ENV=production
# Tell Next.js server to listen on all interfaces
ENV HOSTNAME=0.0.0.0
ENV PORT=3000

# BACKEND_URL is a server-side runtime var — used by next.config.ts rewrites.
# Override in docker-compose if your backend service has a different name.
ENV BACKEND_URL=http://backend:4000

# Copy standalone server bundle produced by `output: 'standalone'`
COPY --from=builder /app/public ./public
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static

EXPOSE 3000

CMD ["node", "server.js"]
