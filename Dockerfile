FROM node:22-slim

# Prisma's query engine needs OpenSSL.
RUN apt-get update -y \
  && apt-get install -y --no-install-recommends openssl \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
COPY prisma ./prisma
RUN npm ci

COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
# The browser widget is served as-is (no build step); the server reads it at startup.
COPY widget ./widget
RUN npm run build && npm prune --omit=dev

ENV NODE_ENV=production
EXPOSE 3000

# Apply any pending migrations, then start the API.
# "exec" makes node replace the shell, so it receives Docker's stop signal and shuts down cleanly.
CMD ["sh", "-c", "npx prisma migrate deploy && exec node dist/server.js"]
