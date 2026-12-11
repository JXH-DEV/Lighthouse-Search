// Self-hosted server. Run `node server.js`, or add --demo to try the demo locally.
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SECURITY_HEADERS, createApi, json } from './src/api.js';
import { loadProfiles } from './src/profiles.js';
import { fileStore } from './src/store.js';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const PUBLIC = join(ROOT, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };

export function createApp({ env = process.env, demo = false } = {}) {
  const preset = env.POLICY_PRESET || 'islamic-academic';
  const api = createApi({
    env,
    ...(demo
      ? { profiles: loadProfiles() }
      : { store: fileStore(resolve(ROOT, env.POLICY_FILE || 'data/policy.json'), join(ROOT, 'presets', `${preset.replace(/[^a-z-]/g, '')}.json`)) }),
  });

  async function serveStatic(pathname, method, res) {
    if (method !== 'GET' && method !== 'HEAD') return send(res, json(405, { error: 'method not allowed' }));
    const name = pathname === '/' ? 'index.html' : pathname === '/admin' ? 'admin.html' : pathname.slice(1);
    const file = resolve(PUBLIC, name);
    const info = file.startsWith(PUBLIC + sep) && TYPES[extname(file)] ? await stat(file).catch(() => null) : null;
    if (!info?.isFile()) return send(res, json(404, { error: 'not found' }));
    res.writeHead(200, { ...SECURITY_HEADERS, 'content-type': TYPES[extname(file)], 'content-length': info.size, 'cache-control': 'no-cache' });
    if (method === 'HEAD') return res.end();
    createReadStream(file).pipe(res);
  }

  async function send(res, response) {
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  }

  const server = createServer(async (req, res) => {
    try {
      // glue the strings together: resolving against a base would read "//host/x" as another host
      const url = new URL(`http://localhost${req.url.startsWith('/') ? req.url : '/'}`);
      if (!url.pathname.startsWith('/api/')) return await serveStatic(url.pathname, req.method, res);
      // Anyone can fake X-Forwarded-For. TRUST_PROXY is how many proxies of ours sit in front,
      // and each one adds an entry, so the client is that many entries from the end.
      const hops = Number(env.TRUST_PROXY) || 0;
      const forwarded = req.headers['x-forwarded-for']?.split(',').map(entry => entry.trim());
      const ip = (hops > 0 && forwarded?.at(-hops)) || req.socket.remoteAddress;
      const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
      const request = new Request(url, {
        method: req.method,
        headers: Object.entries(req.headers).filter(([, v]) => typeof v === 'string'),
        ...(hasBody && { body: Readable.toWeb(req), duplex: 'half' }),
      });
      await send(res, await api(request, ip));
      // drain whatever a rejected request left unread
      if (!req.readableEnded) req.resume();
    } catch (error) {
      console.error('server error:', error);
      if (!res.headersSent) await send(res, json(400, { error: 'bad request' }));
      else res.end();
    }
  });
  server.requestTimeout = 30_000;
  server.headersTimeout = 10_000;
  return server;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const demo = process.argv.includes('--demo');
  const port = Number(process.env.PORT) || 8080;
  // localhost only unless HOST says otherwise (the Docker image sets 0.0.0.0)
  const host = process.env.HOST || '127.0.0.1';
  createApp({ demo }).listen(port, host, () => {
    console.log(`Lighthouse Search${demo ? ' (demo mode)' : ''} on http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
    if (!demo && !((process.env.ADMIN_TOKEN?.length ?? 0) >= 16)) console.log('Admin console is disabled: set ADMIN_TOKEN (16+ characters).');
    if (!demo && !process.env.ACCESS_TOKEN && host !== '127.0.0.1') console.log('Warning: no ACCESS_TOKEN set, anyone who can reach this port can search.');
  });
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(0));
}
