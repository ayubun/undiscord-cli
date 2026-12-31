# setup layer
FROM node:24-alpine AS setup

WORKDIR /app

COPY package*.json ./
COPY src/ ./src/

RUN npm ci --omit=dev && npm cache clean --force

# runtime layer
FROM node:24-alpine AS runtime

# the cli never runs a package manager, and theirs bring vulnerable packages
RUN apk upgrade --no-cache \
    && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn* /opt/yarn*

WORKDIR /app

COPY --from=setup /app/package.json ./
COPY --from=setup /app/src/ ./src/
COPY --from=setup /app/node_modules/ ./node_modules/

ENTRYPOINT ["node", "src/cli.js"]

CMD ["--help"]