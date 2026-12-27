# For a future Cloud Run service. Not built or tested yet: Docker is not installed on the Mac mini.
# Build from the repository root: docker build -f mcp-server/deploy/Dockerfile .
FROM node:24-slim AS build
WORKDIR /app/mcp-server
COPY mcp-server/package.json mcp-server/package-lock.json ./
RUN npm ci
COPY mcp-server/ ./
COPY src/lib /app/src/lib
COPY src/types /app/src/types
RUN npm run build && npm prune --omit=dev

FROM node:24-slim
WORKDIR /app/mcp-server
ENV NODE_ENV=production LEDGERLY_MCP_CONTAINER=true LEDGERLY_MCP_HOST=0.0.0.0 LEDGERLY_MCP_PORT=8080
COPY --from=build --chown=node:node /app/mcp-server/package.json ./
COPY --from=build --chown=node:node /app/mcp-server/node_modules ./node_modules
COPY --from=build --chown=node:node /app/mcp-server/dist ./dist
USER node
EXPOSE 8080
CMD ["node", "dist/main-http.js"]
