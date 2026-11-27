import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

/**
 * Serves the api/ serverless functions from the Vite dev server.
 *
 * In production Vercel runs everything in api/ for us; locally `vite` serves
 * static files only, so every /api call 404s and the site cannot really be
 * checked before it goes out. This plugin loads the same handler files and
 * calls them with a shim of the request and response objects they expect, so
 * what you see on localhost is what the deployed site will do.
 *
 * Development only (`apply: 'serve'`): it is never part of a production build.
 */
export default function apiDev(): Plugin {
  return {
    name: 'brightminds-api-dev',
    apply: 'serve',

    configureServer(server) {
      // The handlers read process.env, which Vite does not populate for them.
      const envPath = path.resolve(process.cwd(), '.env');
      if (existsSync(envPath)) {
        for (const raw of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
          const line = raw.trim();
          if (!line || line.startsWith('#')) continue;
          const eq = line.indexOf('=');
          if (eq === -1) continue;
          const key = line.slice(0, eq).trim();
          let value = line.slice(eq + 1).trim();
          if (
            value.length > 1
            && ((value[0] === '"' && value.endsWith('"')) || (value[0] === "'" && value.endsWith("'")))
          ) {
            value = value.slice(1, -1);
          }
          if (!(key in process.env)) process.env[key] = value;
        }
      }

      server.middlewares.use(async (req, res, next) => {
        const url = req.url || '';
        if (!url.startsWith('/api/')) return next();

        const [pathname, search] = url.split('?');
        const name = pathname.replace(/^\/api\//, '').replace(/\/$/, '');
        const file = path.resolve(process.cwd(), 'api', `${name}.js`);
        if (!name || !existsSync(file)) return next();

        // Read the body before handing over, as the handlers expect it parsed.
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk as Buffer);
        const raw = Buffer.concat(chunks).toString('utf8');

        let body: unknown = raw;
        if (raw && (req.headers['content-type'] || '').includes('application/json')) {
          try {
            body = JSON.parse(raw);
          } catch {
            body = raw;
          }
        }

        const shim = Object.assign(req, {
          body,
          query: Object.fromEntries(new URLSearchParams(search || '')),
        });

        const reply = Object.assign(res, {
          status(code: number) {
            res.statusCode = code;
            return reply;
          },
          json(payload: unknown) {
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify(payload));
            return reply;
          },
          send(payload: unknown) {
            res.end(typeof payload === 'string' ? payload : Buffer.from(payload as Uint8Array));
            return reply;
          },
        });

        try {
          // Cache-busted so editing a handler takes effect without a restart.
          const mod = await import(`${pathToUrl(file)}?t=${Date.now()}`);
          await mod.default(shim, reply);
        } catch (error) {
          server.config.logger.error(`[api-dev] ${pathname} failed: ${(error as Error).message}`);
          if (!res.writableEnded) {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: (error as Error).message }));
          }
        }
      });

      server.config.logger.info('  \u001b[32m➜\u001b[0m  \u001b[1mapi\u001b[0m:      serving api/*.js from the dev server');
    },
  };
}

/** Windows paths must become file:// URLs before a dynamic import accepts them. */
const pathToUrl = (file: string) => new URL(`file://${file.replace(/\\/g, '/')}`).href;
