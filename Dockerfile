FROM node:22-alpine@sha256:2dcba0c1231f6aeb65339ab6c76a46f4c1e5f697de5a48243abdcbf50edbc498

LABEL org.opencontainers.image.title="gmv-email-lifecycle-klaviyo-mcp" \
      org.opencontainers.image.description="Six offline Klaviyo email lifecycle tools over stdio" \
      org.opencontainers.image.url="https://gmv.dev/tools/gmv-email-lifecycle-klaviyo-mcp" \
      org.opencontainers.image.source="https://github.com/gmvdotdev/email-lifecycle-klaviyo-mcp" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.version="1.0.0" \
      io.modelcontextprotocol.server.name="dev.gmv/email-lifecycle-klaviyo-mcp"

ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
# An optional archive of lockfile-matched npm cache blobs supports air-gapped builds.
RUN --mount=type=bind,target=/context \
    if [ -r /context/.npm-cache.tar ]; then \
      mkdir -p /root/.npm && tar -xf /context/.npm-cache.tar -C /root/.npm && export npm_config_offline=true; \
    fi && npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY src ./src
COPY bin ./bin
USER node
ENTRYPOINT ["node", "/app/bin/email-lifecycle-klaviyo-mcp.mjs"]
