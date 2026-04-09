FROM node:22-slim

# better-sqlite3 requires native compilation
RUN apt-get update && apt-get install -y python3 make g++ && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install dependencies first (layer-cached unless package.json changes)
COPY package.json ./
RUN npm install --omit=dev

# Copy source files
COPY . .

# Persistent data directory (mount a named volume here)
RUN mkdir -p /data
ENV DATA_DIR=/data

EXPOSE 4000

CMD ["node", "server.js"]
