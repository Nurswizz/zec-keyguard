# The site and a watch-only wallet in one container, for a host with a single volume such as Railway.
# The wallet gets only a viewing key, so nobody who takes over the server can spend. See SETUP.md.
FROM node:22-trixie-slim AS build
WORKDIR /app
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web .
RUN npm run build && npm prune --omit=dev

FROM node:22-trixie-slim
ARG VERSION=0.11.0-rc1
ADD https://github.com/zecrocks/zecd/releases/download/v${VERSION}/zecd-${VERSION}-linux-amd64.tar.gz /tmp/zecd.tar.gz
COPY docker/zecd.sha256 /tmp/
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/* \
 && cd /tmp && sha256sum -c zecd.sha256 && tar xzf zecd.tar.gz --strip-components=1 -C /usr/local/bin --wildcards '*/zecd' && rm /tmp/zecd*
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build --chown=node:node /app ./
RUN rm -rf data && ln -s /data/site data
COPY docker/railway-start.sh /usr/local/bin/start
CMD ["bash", "/usr/local/bin/start"]
