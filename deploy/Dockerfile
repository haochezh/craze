# The CRAZE backend: scores, trends and trading. Build from the repository root.
FROM node:22-bookworm-slim
WORKDIR /craze
COPY package.json package-lock.json ./
COPY sdk ./sdk
COPY app ./app
RUN npm ci --no-audit --no-fund && npm run build
ENV NODE_ENV=production DATA_DIR=/data
# The disk belongs to root when it is attached, so hand it over and then stop being root.
CMD ["sh", "-c", "mkdir -p /data && chown -R node:node /data && cd app && exec setpriv --reuid=node --regid=node --init-groups node server.mjs"]
