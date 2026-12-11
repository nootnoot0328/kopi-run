// Local stand-in for `wrangler dev` with no Cloudflare login: the real Worker,
// an in-memory D1 with every migration applied, and dist/ as the assets.
// Usage: npm run build && node scripts/local-server.mjs   (port 8787)
import http from 'node:http';
import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import worker, { tokenHash } from '../worker/index.js';

const port = Number(process.env.PORT || 8787);
const mf = new Miniflare(convertV4MiniflareOptions({ modules: true, script: 'export default { fetch() { return new Response("ok"); } }', d1Databases: ['DB'] }));
const DB = await mf.getD1Database('DB');
for (const file of (await readdir('migrations')).sort()) {
  const sql = (await readFile('migrations/' + file, 'utf8')).replace(/^--.*$/gm, '');
  for (const statement of sql.split(';').filter(s => s.trim())) await DB.prepare(statement).run();
}
await mkdir('artifacts', { recursive: true });
let token;
try { token = (await readFile('artifacts/team-token.txt', 'utf8')).trim(); } catch {}
if (!token) { token = randomBytes(32).toString('base64url'); await writeFile('artifacts/team-token.txt', token); }
const types = { '.html': 'text/html', '.js': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg', '.webmanifest': 'application/manifest+json' };
const ASSETS = { async fetch(request) {
  let path = new URL(request.url).pathname;
  if (path === '/') path = '/index.html';
  try { return new Response(await readFile('dist' + path), { headers: { 'Content-Type': types[path.slice(path.lastIndexOf('.'))] || 'application/octet-stream' } }); }
  catch { return new Response('Not found', { status: 404 }); }
} };
const env = { DB, ASSETS, TEAM_TOKEN_HASH: await tokenHash(token) };
http.createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  const body = ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks);
  const response = await worker.fetch(new Request(`http://127.0.0.1:${port}${req.url}`, { method: req.method, headers: req.headers, body }), env);
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}).listen(port, '127.0.0.1', () => console.log(`Kopi Run local: http://127.0.0.1:${port}/#team=${token}`));
