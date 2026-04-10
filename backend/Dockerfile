FROM node:22-slim

# PostgreSQL client tools for pg_dump (used by backup-scheduler)
RUN apt-get update && apt-get install -y --no-install-recommends postgresql-client && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install dependencies first (layer-cached unless package.json changes)
COPY package.json ./
RUN npm install --omit=dev

# Copy source files
COPY . .

# Persistent data directory for backups
RUN mkdir -p /data/backups
ENV DATA_DIR=/data

EXPOSE 4000

# Use cluster.js for multi-core utilisation. Falls back to single-process server.js if preferred.
CMD ["node", "cluster.js"]
