import '../settings.js';
const json = (body, status = 200) => Response.json(body, {
  status,
  headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' },
});

export async function tokenHash(token) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('');
}

const text = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 200;
const strings = (value, max) => Array.isArray(value) && value.length <= max && value.every(text);
export function validState(s) {
  return s && typeof s === 'object' &&
    Array.isArray(s.roster) && s.roster.length <= 500 && s.roster.every(p =>
      p && text(p.name) && strings(p.usuals, 3) && p.usuals.length > 0 &&
      (p.groups === undefined || strings(p.groups, 100))) &&
    new Set(s.roster.map(p => p.name.toLowerCase())).size === s.roster.length &&
    strings(s.customs, 20) && strings(s.groups, 100) &&
    (s.hero === undefined || KopiSettings.validHero(s.hero)) &&
    Array.isArray(s.history) && s.history.length <= 60 && s.history.every(r =>
      r && Number.isSafeInteger(r.ts) && r.ts >= 0 && Array.isArray(r.orders) &&
      r.orders.length <= 1000 && r.orders.every(o => o && text(o.who) && text(o.drink)));
}

// Same-origin JSON only; streaming bodies are bounded because Content-Length is not trusted.
async function body(request, limit, tooLarge) {
  const origin = request.headers.get('Origin');
  if (origin && origin !== new URL(request.url).origin) return json({ error: 'Origin not allowed.' }, 403);
  if (!(request.headers.get('Content-Type') || '').startsWith('application/json')) return json({ error: 'JSON required.' }, 415);
  const reader = request.body?.getReader();
  if (!reader) return json({ error: 'Missing body.' }, 400);
  let size = 0;
  const chunks = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) { await reader.cancel(); return json({ error: tooLarge }, 413); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  let input;
  try { input = JSON.parse(new TextDecoder().decode(bytes)); }
  catch { return json({ error: 'Invalid JSON.' }, 400); }
  return input;
}

// Readout voices: Azure's Singapore English when its key is set, Workers AI's Aura-2 otherwise.
export const VOICES = {
  luna: { azure: 'en-SG-LunaNeural' }, wayne: { azure: 'en-SG-WayneNeural' },
  thalia: { aura: 'thalia' }, helena: { aura: 'helena' }, apollo: { aura: 'apollo' }, pandora: { aura: 'pandora' }, orion: { aura: 'orion' },
};
// Only order readouts are voiced, so the endpoint cannot be used as a general speech service.
export const spokenOrder = text => typeof text === 'string' && text.length <= 1500 &&
  /^Boss, order ah\. .+ That's all, gam sia boss!$/.test(text);
const xml = value => value.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

async function azure(env, text, name) {
  if (!env.AZURE_SPEECH_KEY || !name) return null;
  const response = await fetch(`https://${env.AZURE_SPEECH_REGION || 'southeastasia'}.tts.speech.microsoft.com/cognitiveservices/v1`, {
    method: 'POST',
    headers: { 'Ocp-Apim-Subscription-Key': env.AZURE_SPEECH_KEY, 'Content-Type': 'application/ssml+xml',
      'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3', 'User-Agent': 'kopi-run' },
    body: `<speak version="1.0" xml:lang="en-SG"><voice name="${name}">${xml(text)}</voice></speak>`,
  }).catch(() => null);
  return response?.ok ? response : null;
}

async function aura(env, text, speaker) {
  if (!env.AI) return null;
  const response = await env.AI.run('@cf/deepgram/aura-2-en', { text, speaker, encoding: 'mp3' }, { returnRawResponse: true }).catch(() => null);
  return response?.ok ? response : null;
}

async function speak(request, env) {
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
  if (!env.AI && !env.AZURE_SPEECH_KEY) return json({ error: 'Voice is not configured.' }, 503);
  const input = await body(request, 4096, 'Order is too long to read.');
  if (input instanceof Response) return input;
  const name = input?.voice ?? (env.AZURE_SPEECH_KEY ? 'luna' : 'thalia');
  if (!spokenOrder(input?.text) || !Object.hasOwn(VOICES, name)) return json({ error: 'Invalid order readout.' }, 400);
  const voice = VOICES[name];
  // Azure first for the local accent; Aura keeps the readout going if Azure is down or out of quota.
  let audio = await azure(env, input.text, voice.azure), used = name;
  if (!audio) { audio = await aura(env, input.text, voice.aura || 'thalia'); used = voice.aura || 'thalia'; }
  if (!audio) return json({ error: 'Voice is unavailable. Using the phone voice instead.' }, 502);
  return new Response(audio.body, { headers: {
    'Content-Type': 'audio/mpeg', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Kopi-Voice': used,
  } });
}


async function api(request, env) {
  // Fail closed: a missing deployment secret never makes the roster public.
  if (!/^[a-f0-9]{64}$/.test(env.TEAM_TOKEN_HASH || '')) return json({ error: 'Team access is not configured.' }, 503);
  const path = new URL(request.url).pathname;
  if (path === '/api/teams') return registerTeam(request, env);
  const token = request.headers.get('Authorization')?.match(/^Bearer ([A-Za-z0-9_-]{43,128})$/)?.[1];
  if (!token) return json({ error: 'Open the team invitation link to continue.' }, 401);
  if (!env.DB) return json({ error: 'Team storage is not configured.' }, 503);
  const hash = await tokenHash(token);
  const legacy = hash === env.TEAM_TOKEN_HASH;
  const registered = legacy ? null : await env.DB.prepare('SELECT name, version, data FROM registered_teams WHERE token_hash = ?').bind(hash).first();
  if (!legacy && !registered) return json({ error: 'Open the team invitation link to continue.' }, 401);
  if (path === '/api/speak') return speak(request, env);
  if (path === '/api/run') return run(request, env, legacy ? 'legacy' : hash);
  if (path !== '/api/team') return json({ error: 'Not found.' }, 404);
  if (request.method === 'GET') {
    const row = legacy ? await env.DB.prepare('SELECT version, data FROM team_state WHERE id = 1').first() : registered;
    if (!row) return json({ error: 'Run the database migration first.' }, 503);
    const state = JSON.parse(row.data);
    return json({ version: row.version, ...(registered ? { name: registered.name, teamId: hash } : {}), state: { ...state, hero: KopiSettings.hero(state.hero) } });
  }
  if (request.method !== 'PUT') return json({ error: 'Method not allowed.' }, 405);
  const input = await body(request, 256 * 1024, 'Team data is too large.');
  if (input instanceof Response) return input;
  if (!Number.isSafeInteger(input?.version) || input.version < 0 || !validState(input.state)) return json({ error: 'Invalid team data.' }, 400);
  const { roster, history, customs, groups, hero } = input.state;
  const fields = [JSON.stringify({ roster, history, customs, groups }), hero === undefined ? null : JSON.stringify(hero), JSON.stringify(KopiSettings.defaults())];
  const result = legacy
    ? await env.DB.prepare("UPDATE team_state SET data = json_set(?, '$.hero', json(COALESCE(?, json_extract(data, '$.hero'), ?))), version = version + 1, updated_at = CURRENT_TIMESTAMP WHERE id = 1 AND version = ?").bind(...fields, input.version).run()
    : await env.DB.prepare("UPDATE registered_teams SET data = json_set(?, '$.hero', json(COALESCE(?, json_extract(data, '$.hero'), ?))), version = version + 1, updated_at = CURRENT_TIMESTAMP WHERE token_hash = ? AND version = ?").bind(...fields, hash, input.version).run();
  if (!result.meta.changes) return json({ error: 'A colleague has saved newer changes. Load the latest team list before editing again.' }, 409);
  return json({ version: input.version + 1 });
}

// Today's run: who is in and what they drink, plus whether the buyer is at the counter.
// One row per person, so colleagues tapping at the same time never conflict.
export const ORDERING_MS = 20 * 60 * 1000;
const device = value => typeof value === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(value);
async function runState(env, team, day, now) {
  const picks = await env.DB.prepare('SELECT person_key AS key, who, drink, included, updated_at AS at FROM run_picks WHERE team_key = ? AND day = ?').bind(team, day).all();
  const status = await env.DB.prepare('SELECT device, started_at AS startedAt, until FROM run_status WHERE team_key = ? AND until > ?').bind(team, now).first();
  return json({ day, now, picks: picks.results.filter(p => p.included), paused: picks.results.filter(p => !p.included), ordering: status || null });
}
async function run(request, env, team) {
  const now = Date.now(), day = KopiSettings.singaporeDay(new Date(now)).date;
  if (request.method === 'GET') return runState(env, team, day, now);
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
  const input = await body(request, 2048, 'Request is too large.');
  if (input instanceof Response) return input;
  const db = env.DB;
  if (input?.action === 'pick') {
    if (!text(input.key) || !text(input.who) || !(input.drink === null || text(input.drink))) return json({ error: 'Invalid drink change.' }, 400);
    if (input.day && input.day !== day) return json({ error: 'This run has expired.' }, 409);
    await db.prepare('DELETE FROM run_picks WHERE team_key = ? AND day <> ?').bind(team, day).run();
    if (input.drink === null) {
      await db.prepare('UPDATE run_picks SET included = 0, updated_at = ? WHERE team_key = ? AND person_key = ? AND day = ?').bind(now, team, input.key, day).run();
    } else {
      const count = await db.prepare('SELECT COUNT(*) AS n FROM run_picks WHERE team_key = ? AND person_key <> ?').bind(team, input.key).first();
      if (count.n >= 500) return json({ error: 'Too many people in this run.' }, 400);
      await db.prepare('INSERT INTO run_picks (team_key, person_key, day, who, drink, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (team_key, person_key) DO UPDATE SET day = excluded.day, who = excluded.who, included = 1, drink = CASE WHEN ? AND run_picks.day = excluded.day THEN run_picks.drink ELSE excluded.drink END, updated_at = excluded.updated_at')
        .bind(team, input.key, day, input.who, input.drink, now, input.resume === true ? 1 : 0).run();
    }
  } else if (input?.action === 'ordering' && device(input.device) && typeof input.on === 'boolean') {
    if (input.on) {
      await db.prepare('INSERT INTO run_status (team_key, device, started_at, until) VALUES (?, ?, ?, ?) ON CONFLICT (team_key) DO UPDATE SET started_at = CASE WHEN run_status.device = excluded.device AND run_status.until > ? THEN run_status.started_at ELSE excluded.started_at END, device = excluded.device, until = excluded.until')
        .bind(team, input.device, now, now + ORDERING_MS, now).run();
    } else {
      await db.prepare('DELETE FROM run_status WHERE team_key = ? AND device = ?').bind(team, input.device).run();
    }
  } else if (input?.action === 'finish' && device(input.device)) {
    await db.prepare('DELETE FROM run_picks WHERE team_key = ?').bind(team).run();
    await db.prepare('DELETE FROM run_status WHERE team_key = ?').bind(team).run();
  } else {
    return json({ error: 'Invalid run update.' }, 400);
  }
  return runState(env, team, day, now);
}

async function registerTeam(request, env) {
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
  if (!env.DB) return json({ error: 'Team storage is not configured.' }, 503);
  const input = await body(request, 2048, 'Team name is too long.');
  if (input instanceof Response) return input;
  const name = typeof input?.name === 'string' ? input.name.trim() : '';
  if (!name || name.length > 80) return json({ error: 'Enter a team name of 1–80 characters.' }, 400);
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const creator = await tokenHash((request.headers.get('CF-Connecting-IP') || 'unknown') + '|' + env.TEAM_TOKEN_HASH);
  const hero = KopiSettings.defaults();
  hero.days = Object.fromEntries(KopiSettings.weekdays.map(day => [day, '']));
  const state = { roster: [], history: [], customs: [], groups: [], hero };
  const result = await env.DB.prepare("INSERT INTO registered_teams (token_hash, name, data, created_by) SELECT ?1, ?2, ?3, ?4 WHERE (SELECT COUNT(*) FROM registered_teams WHERE created_by = ?4 AND created_at > datetime('now', '-1 hour')) < 5")
    .bind(await tokenHash(token), name, JSON.stringify(state), creator).run();
  if (!result.meta.changes) return json({ error: 'Too many teams created recently. Please try again in an hour.' }, 429);
  return json({ token, name }, 201);
}

export default {
  async fetch(request, env) {
    try {
      const path = new URL(request.url).pathname;
      if (path.startsWith('/api/')) return await api(request, env);
      if (!path.startsWith('/assets/') && !['/', '/index.html', '/manifest-v2.webmanifest', '/settings.js', '/team.js', '/people.js', '/orders.js', '/run.js', '/speech.js', '/sw.js'].includes(path)) return new Response('Not found', { status: 404 });
      const response = await env.ASSETS.fetch(request);
      const headers = new Headers(response.headers);
      headers.set('Referrer-Policy', 'no-referrer');
      headers.set('X-Content-Type-Options', 'nosniff');
      headers.set('Cache-Control', 'no-cache');
      headers.set('X-Robots-Tag', 'noindex, nofollow');
      if (response.status === 304) return new Response(null, { status: 304, headers });
      if (path === '/' || path === '/index.html') {
        const body = (await response.text()).replace('<!-- cloudflare-team-mode -->', '<script>window.KOPI_TEAM_MODE = true;</script>');
        return new Response(body, { status: response.status, headers });
      }
      return new Response(response.body, { status: response.status, headers });
    } catch {
      return json({ error: 'Team storage is unavailable. Your changes have not been confirmed. Please retry.' }, 503);
    }
  },
};
