# syntax=docker/dockerfile:1
FROM node:26.15.0-bookworm-slim@sha256:4a5807762790d6e489c993634938788d597859e636be4c5219f4f3690119ba2f AS build
WORKDIR /app
COPY --chmod=0644 package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY . .
RUN node scripts/build.mjs

FROM node:26.15.0-bookworm-slim@sha256:4a5807762790d6e489c993634938788d597859e636be4c5219f4f3690119ba2f AS runtime
ENV NODE_ENV=production
LABEL org.opencontainers.image.source="https://github.com/tqer39/omnodi"
WORKDIR /app
COPY --chmod=0644 package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/examples ./examples
COPY --from=build --chown=node:node /app/src/assets/SIMPLE-ICONS-LICENSE.txt ./licenses/SIMPLE-ICONS-LICENSE.txt
COPY --from=build --chown=node:node /app/src/assets/flags/LICENSE.txt ./licenses/flag-icons-LICENSE.txt
COPY --from=build --chown=node:node /app/src/assets/manifest.json ./licenses/icons-manifest.json
COPY --from=build --chown=node:node /app/src/assets/flags/manifest.json ./licenses/flags-manifest.json
COPY --from=build --chown=node:node /app/docs/assets.md ./licenses/assets.md
COPY --from=build --chown=node:node /app/LICENSE ./LICENSE
COPY --from=build --chown=node:node /app/THIRD_PARTY_NOTICES.md ./THIRD_PARTY_NOTICES.md
USER node
EXPOSE 5180
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:5180/').then(async r=>{await r.arrayBuffer();if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
ENTRYPOINT ["node", "dist/cli.js"]
CMD ["preview", "examples/aws.infra", "--host", "0.0.0.0", "--port", "5180"]
