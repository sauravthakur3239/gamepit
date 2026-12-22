// Arcade portal Worker.
//   /            static files from public/ (served by Cloudflare before this code runs)
//   /api/live    who is playing what, right now, gathered from each game's own room list
//
// Each game is its own Worker. Games list a "live" source in public/games.json:
//   { "service": "JETSTRIKE", "path": "/api/rooms" }  -> called through a service binding
//     (add the binding in wrangler.jsonc; Workers on the same account cannot reach each other's
//      workers.dev URL with a normal fetch, so bindings are the way)
//   { "url": "https://example.com/api/rooms" }         -> plain fetch, for games hosted elsewhere
// The source must return { rooms: [{ code, humans, bots?, map?, mode? }] }.
import catalog from '../public/games.json';

const CACHE_MS = 10000; // one lookup per game per 10 s per Worker instance, however many visitors
const TIMEOUT_MS = 3000;
let cache = { at: 0, body: null };
let inflight = null;

async function lookup(game, env) {
  const src = game.live;
  let res;
  if (src.service && env[src.service]) {
    res = await env[src.service].fetch(new Request('https://internal' + src.path), {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } else if (src.url) {
    res = await fetch(src.url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  } else return null;
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  const rooms = (Array.isArray(data.rooms) ? data.rooms : [])
    .slice(0, 50)
    .map((r) => ({
      code: String(r.code ?? '').slice(0, 16),
      humans: Math.max(0, r.humans | 0),
      bots: Math.max(0, r.bots | 0),
      map: r.map ? String(r.map).slice(0, 40) : '',
      mode: r.mode ? String(r.mode).slice(0, 10) : '',
    }))
    .filter((r) => r.code);
  return { playing: rooms.reduce((n, r) => n + r.humans, 0), rooms };
}

async function live(env) {
  if (cache.body && Date.now() - cache.at < CACHE_MS) return cache.body;
  if (inflight) return inflight;
  inflight = (async () => {
    const out = {};
    await Promise.all(
      catalog.games
        .filter((g) => g.live)
        .map(async (g) => {
          try {
            out[g.id] = await lookup(g, env);
          } catch (err) {
            console.error(`live lookup failed for ${g.id}:`, err.message);
            out[g.id] = null;
          }
        }),
    );
    const body = JSON.stringify({ at: Date.now(), games: out });
    cache = { at: Date.now(), body };
    return body;
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/live') {
      return new Response(await live(env), {
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'public, max-age=5, stale-while-revalidate=15',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }
    // a mistyped or old link: send people to the games instead of a dead end
    if (request.method === 'GET' && (request.headers.get('Accept') || '').includes('text/html'))
      return Response.redirect(new URL('/', url).href, 302);
    return new Response('Not found', { status: 404 });
  },
};
