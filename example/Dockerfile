# Packs the plugin the same way npm does, so the example uses what would be published.
FROM node:24-slim AS plugin
WORKDIR /plugin
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY tsconfig.json tsconfig.build.json README.md LICENSE ./
COPY src ./src
RUN npm pack --silent && mv vendure-plugin-iyzico-*.tgz /plugin.tgz

FROM node:24-slim
WORKDIR /shop
COPY example/package.json example/package-lock.json ./
RUN npm ci
COPY --from=plugin /plugin.tgz /plugin.tgz
RUN npm install --no-save --no-audit --no-fund /plugin.tgz
COPY example/ ./
RUN npx tsc --noEmit && npx vite build
USER node
CMD ["node", "server.mts"]
