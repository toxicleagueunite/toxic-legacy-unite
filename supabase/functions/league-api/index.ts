const supabaseUrl = Deno.env.get('SUPABASE_URL')?.replace(/\/$/, '') || '';
const secret = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const adminPassword = Deno.env.get('ADMIN_KEY') || '';
const headers = { apikey: secret, Authorization: `Bearer ${secret}` };
const allowedOrigins = new Set(['https://toxicleagueunite.github.io', 'http://localhost:3000', 'http://127.0.0.1:3000']);

function cors(req: Request) {
  const origin = req.headers.get('origin') || '';
  return {
    'Access-Control-Allow-Origin': allowedOrigins.has(origin) ? origin : 'https://toxicleagueunite.github.io',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'content-type, x-admin-key',
    'Vary': 'Origin',
  };
}
function json(req: Request, status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors(req), 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}
function authorized(req: Request) {
  const given = new TextEncoder().encode(req.headers.get('x-admin-key') || '');
  const expected = new TextEncoder().encode(adminPassword);
  if (!expected.length || given.length !== expected.length) return false;
  let mismatch = 0;
  for (let i = 0; i < given.length; i++) mismatch |= given[i] ^ expected[i];
  return mismatch === 0;
}
async function db(route: string, method = 'GET', body?: unknown) {
  const response = await fetch(`${supabaseUrl}/rest/v1${route}`, {
    method, headers: { ...headers, 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const raw = await response.text();
  let value: any = null;
  try { value = raw ? JSON.parse(raw) : null; } catch { value = raw; }
  if (!response.ok) throw new Error(value?.message || value?.error || 'Error de Supabase');
  return value;
}
async function setting(key: string) { return (await db(`/settings?key=eq.${encodeURIComponent(key)}&select=value`))?.[0]?.value; }
async function state(admin: boolean) {
  const [teams, matches, settings] = await Promise.all([
    db('/teams?select=*&order=created_at.desc'), db('/matches?select=*&order=round.asc,slot.asc'), db('/settings?select=*'),
  ]);
  const config = Object.fromEntries(settings.map((s: any) => [s.key, s.value]));
  const publicTeam = (t: any) => ({ id: t.id, name: t.name, tag: t.tag, logo: t.logo, players: t.players.map((p: any) => ({ name: p.name, gameId: p.gameId })), status: t.status });
  return {
    teams: teams.filter((t: any) => admin || t.status === 'approved').map((t: any) => admin ? { ...publicTeam(t), captain: t.captain, discord: t.discord, players: t.players, createdAt: t.created_at } : publicTeam(t)),
    matches: matches.map((m: any) => ({ id: m.id, round: m.round, slot: m.slot, teamA: m.team_a, teamB: m.team_b, winner: m.winner, scoreA: m.score_a, scoreB: m.score_b })),
    bracketPublished: config.bracketPublished === 'true', registrationOpen: config.registrationOpen !== 'false',
  };
}
const clean = (value: unknown, max: number) => typeof value === 'string' ? value.trim().slice(0, max) : '';
async function uploadLogo(data: unknown) {
  if (typeof data !== 'string') return null;
  const match = data.match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) return null;
  const binary = atob(match[2]);
  const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
  if (bytes.length > 5 * 1024 * 1024) throw new Error('El logo supera el máximo de 5 MB');
  const extension = match[1] === 'jpeg' ? 'jpg' : match[1];
  const filename = `${crypto.randomUUID()}.${extension}`;
  const response = await fetch(`${supabaseUrl}/storage/v1/object/team-logos/${filename}`, {
    method: 'POST', headers: { ...headers, 'Content-Type': `image/${match[1]}`, 'Cache-Control': '3600' }, body: bytes,
  });
  if (!response.ok) throw new Error('No se pudo guardar el logo');
  return `${supabaseUrl}/storage/v1/object/public/team-logos/${filename}`;
}
async function body(req: Request) {
  const raw = await req.text();
  if (raw.length > 7_500_000) throw new Error('Solicitud demasiado grande');
  return JSON.parse(raw || '{}');
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
  try {
    const path = new URL(req.url).pathname.split('/league-api').pop();
    if (req.method === 'GET' && path === '/api/state') {
      if (req.headers.has('x-admin-key') && !authorized(req)) return json(req, 401, { error: 'Contraseña de administración incorrecta' });
      return json(req, 200, await state(authorized(req)));
    }
    if (req.method === 'POST' && path === '/api/register') {
      if (await setting('registrationOpen') === 'false') return json(req, 403, { error: 'Las inscripciones están cerradas' });
      const b = await body(req), name = clean(b.name, 60), tag = clean(b.tag, 10), captain = clean(b.captain, 60), discord = clean(b.discord, 100);
      if (!name || !tag || !captain || !discord || !Array.isArray(b.players) || b.players.length < 5 || b.players.length > 10) return json(req, 400, { error: 'Completa el equipo y registra entre 5 y 10 jugadores' });
      const players = b.players.map((p: any) => ({ name: clean(p.name, 60), gameId: clean(p.gameId, 60), discordId: clean(p.discordId, 100), documentNumber: clean(p.documentNumber, 20) }));
      if (players.some((p: any) => Object.values(p).some(v => !v))) return json(req, 400, { error: 'Completa todos los datos de cada jugador' });
      if (players.some((p: any) => !/^[0-9]{1,20}$/.test(p.documentNumber))) return json(req, 400, { error: 'El número de identificación debe contener solo dígitos' });
      if (new Set(players.map((p: any) => p.gameId.toLowerCase())).size !== players.length) return json(req, 400, { error: 'Los ID de juego no pueden repetirse' });
      const logo = await uploadLogo(b.logo);
      await db('/teams', 'POST', { name, tag, captain, discord, logo, players, status: 'pending' });
      return json(req, 201, { ok: true, message: 'Inscripción enviada. Aparecerá cuando la organización la apruebe.' });
    }
    if (!authorized(req)) return json(req, 401, { error: 'Contraseña de administración incorrecta' });
    if (req.method === 'POST' && path === '/api/admin/team/edit') {
      const b = await body(req), name = clean(b.name, 60), tag = clean(b.tag, 10), captain = clean(b.captain, 60), discord = clean(b.discord, 100);
      if (!(await db(`/teams?id=eq.${encodeURIComponent(b.id)}&select=id`)).length) return json(req, 404, { error: 'Equipo no encontrado' });
      if (!name || !tag || !captain || !discord) return json(req, 400, { error: 'Completa nombre, TAG, capitán y Discord del equipo' });
      if (!Array.isArray(b.players) || b.players.length < 5 || b.players.length > 10) return json(req, 400, { error: 'El equipo debe tener entre 5 y 10 integrantes' });
      const players = b.players.map((p: any) => ({ name: clean(p.name, 60), gameId: clean(p.gameId, 60), discordId: clean(p.discordId, 100), documentNumber: clean(p.documentNumber, 20) }));
      if (players.some((p: any) => p.documentNumber && !/^[0-9]{1,20}$/.test(p.documentNumber))) return json(req, 400, { error: 'El número de identificación debe contener solo dígitos' });
      const gameIds = players.map((p: any) => p.gameId.toLowerCase()).filter(Boolean);
      if (new Set(gameIds).size !== gameIds.length) return json(req, 400, { error: 'Los ID de juego no pueden repetirse' });
      const changes: Record<string, unknown> = { name, tag, captain, discord, players };
      if (b.logo !== undefined) {
        if (typeof b.logo !== 'string' || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(b.logo)) return json(req, 400, { error: 'Formato de logo inválido' });
        changes.logo = await uploadLogo(b.logo);
      }
      await db(`/teams?id=eq.${encodeURIComponent(b.id)}`, 'PATCH', changes);
      return json(req, 200, await state(true));
    }
    if (req.method === 'POST' && path === '/api/admin/team') {
      const b = await body(req);
      if (!['approved', 'rejected', 'pending'].includes(b.status)) return json(req, 400, { error: 'Estado inválido' });
      if (await setting('bracketPublished') === 'true') return json(req, 409, { error: 'El bracket ya está publicado' });
      await db(`/teams?id=eq.${encodeURIComponent(b.id)}`, 'PATCH', { status: b.status });
      return json(req, 200, await state(true));
    }
    if (req.method === 'POST' && path === '/api/admin/bracket') { await db('/rpc/generate_bracket', 'POST', {}); return json(req, 200, await state(true)); }
    if (req.method === 'POST' && path === '/api/admin/registration') {
      const b = await body(req);
      if (typeof b.open !== 'boolean') return json(req, 400, { error: 'Valor inválido' });
      if (await setting('bracketPublished') === 'true' && b.open) return json(req, 409, { error: 'El bracket ya está publicado' });
      await db('/settings?key=eq.registrationOpen', 'PATCH', { value: String(b.open) });
      return json(req, 200, await state(true));
    }
    if (req.method === 'POST' && path === '/api/admin/result') {
      const b = await body(req);
      if (!Number.isInteger(b.scoreA) || !Number.isInteger(b.scoreB)) return json(req, 400, { error: 'Marcador inválido' });
      await db('/rpc/record_result', 'POST', { match_id: b.id, winning_team: b.winner, points_a: b.scoreA, points_b: b.scoreB });
      return json(req, 200, await state(true));
    }
    return json(req, 404, { error: 'Ruta no encontrada' });
  } catch (error) { return json(req, 400, { error: error instanceof Error ? error.message : 'Error inesperado' }); }
});
