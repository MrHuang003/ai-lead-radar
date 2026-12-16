FROM node:22-slim

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY src ./src
COPY lib ./lib
COPY scripts ./scripts
COPY public ./public
COPY server.mjs ./

RUN mkdir -p /app/data

ENTRYPOINT ["node", "--no-warnings", "src/mcp/server.mjs"]
