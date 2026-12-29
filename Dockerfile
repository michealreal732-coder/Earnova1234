FROM node:26-alpine

RUN echo "os-refresh 2026-12-29" && apk upgrade --no-cache

WORKDIR /app

ENV NODE_ENV=production \
    PORT=3000

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

COPY server.js ./
COPY server ./server
COPY assets ./assets
COPY index.html admin.html ./
COPY scripts ./scripts

RUN mkdir -p /app/data && chown -R node:node /app

USER node

EXPOSE 3000

CMD ["node", "server.js"]
