# Pin exact Playwright version matching package.json (playwright@1.66.1)
FROM mcr.microsoft.com/playwright:v1.66.1-noble AS builder

WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json tsconfig.worker.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json

RUN npm ci

COPY apps ./apps
COPY worker ./worker
COPY tests/fixtures ./tests/fixtures

RUN npm run build && npm prune --omit=dev

FROM mcr.microsoft.com/playwright:v1.66.1-noble AS runtime

WORKDIR /app

ENV NODE_ENV=production
ENV DATABASE_PATH=/data/radar.db
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

COPY --from=builder /app/package.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/apps/api/package.json ./apps/api/package.json
COPY --from=builder /app/apps/api/dist ./apps/api/dist
COPY --from=builder /app/apps/web/dist ./apps/web/dist
COPY --from=builder /app/tests/fixtures ./tests/fixtures

RUN mkdir -p /data && chown -R pwuser:pwuser /data /app

USER pwuser

EXPOSE 8088
VOLUME ["/data"]

CMD ["node", "apps/api/dist/apps/api/src/index.js"]
