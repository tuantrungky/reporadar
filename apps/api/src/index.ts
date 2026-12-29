import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { loadConfig } from './config.js';
import { openDatabase } from './db.js';
import { createAuthMiddleware } from './middleware/auth.js';
import { createApiRouter } from './routes.js';
import { recoverStaleQueueJobs } from './queue.js';
import {
  recoverStaleSyncRuns,
  startNewsScheduler,
  startSyncScheduler,
  startWeeklyInfographicScheduler,
} from './scheduler.js';
import { seedDatabaseIfEmpty } from './seed.js';
import { getEffectiveConfig, getOrCreateSessionSecret } from './settings.js';
import { startTelegramIngestBot } from './telegram-bot.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function createApp() {
  const config = loadConfig();
  const db = openDatabase(config.databasePath);
  seedDatabaseIfEmpty(db);
  recoverStaleSyncRuns(db);
  recoverStaleQueueJobs(db, config);

  const app = new Hono();
  const sessionSecret = getOrCreateSessionSecret(db);

  app.use(
    '/api/*',
    cors({
      origin: (origin) => {
        if (!origin) return '*';
        if (origin.startsWith('http://localhost:') || origin.startsWith('http://127.0.0.1:')) {
          return origin;
        }
        return '';
      },
      allowMethods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization', 'X-Radar-Passcode'],
    }),
  );

  app.use(
    '*',
    createAuthMiddleware(() => {
      const effective = getEffectiveConfig(db, config);
      return {
        mode: effective.authMode,
        user: effective.authUser,
        pass: effective.authPass,
        sessionSecret,
        trustProxy: Boolean(effective.trustProxy),
      };
    }),
  );

  app.route('/api', createApiRouter(db, config, { sessionSecret }));

  const candidates = [
    path.resolve(__dirname, '../../web/dist'),
    path.resolve(process.cwd(), 'apps/web/dist'),
    path.resolve(process.cwd(), '../web/dist'),
  ];
  const webDistDir = candidates.find((p) => fs.existsSync(path.join(p, 'index.html')));
  if (webDistDir) {
    app.use('/*', serveStatic({ root: path.relative(process.cwd(), webDistDir) }));
    app.get('*', (c) => {
      const indexPath = path.join(webDistDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        return c.html(fs.readFileSync(indexPath, 'utf8'));
      }
      return c.notFound();
    });
  }

  return { app, config, db };
}

const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  const { app, config, db } = createApp();
  if (config.authMode === 'none' && config.webBindIp === '0.0.0.0') {
    console.warn(
      '[SECURITY WARNING] AUTH_MODE=none while binding 0.0.0.0. Set AUTH_MODE=basic or passcode (plus AUTH_PASS) before exposing beyond trusted LAN.',
    );
  }
  startSyncScheduler(db, config);
  startNewsScheduler(db, config);
  startWeeklyInfographicScheduler(db, config);
  startTelegramIngestBot(db, config);
  console.log(
    `GoodAIList Daily Radar API listening on http://${config.webBindIp}:${config.webPort} (bridge=${config.bridgeMode}, auth=${config.authMode}, cron=${config.syncCron})`,
  );
  serve({
    fetch: app.fetch,
    hostname: config.webBindIp,
    port: config.webPort,
  });
}
