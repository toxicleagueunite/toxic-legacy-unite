const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
  const match = line.match(/^([A-Z_]+)=(.*)$/);
  if (match && !process.env[match[1]]) process.env[match[1]] = match[2].trim();
}
if (process.env.SUPABASE_URL && (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY)) {
  require('./server-cloud');
  return;
}

const root = __dirname;
const dataDir = path.join(root, 'data');
fs.mkdirSync(dataDir, { recursive: true });
const keyPath = path.join(dataDir, 'admin-key.txt');
if (!fs.existsSync(keyPath)) fs.writeFileSync(keyPath, crypto.randomBytes(18).toString('hex'), { flag: 'wx' });
const adminKey = (process.env.ADMIN_KEY || fs.readFileSync(keyPath, 'utf8')).trim();
const db = new DatabaseSync(path.join(dataDir, 'league.sqlite'));
db.exec(`PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS teams (id TEXT PRIMARY KEY, name TEXT NOT NULL, tag TEXT NOT NULL, captain TEXT NOT NULL, discord TEXT NOT NULL, logo TEXT, players TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS matches (id TEXT PRIMARY KEY, round INTEGER NOT NULL, slot INTEGER NOT NULL, team_a TEXT, team_b TEXT, winner TEXT, score_a INTEGER, score_b INTEGER);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);`);
const getSetting = key => db.prepare('SELECT value FROM settings WHERE key=?').get(key)?.value;
const setSetting = (key, value) => db.prepare('INSERT INTO settings VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, value);
const send = (res, code, body) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
const publicTeam = t => ({ id:t.id, name:t.name, tag:t.tag, logo:t.logo, players:JSON.parse(t.players).map(p=>({ name:p.name, gameId:p.gameId })), status:t.status });
const allTeams = () => db.prepare('SELECT * FROM teams ORDER BY created_at DESC').all();
const state = admin => ({ teams:allTeams().filter(t=>admin || t.status==='approved').map(t=>admin ? {...publicTeam(t), captain:t.captain, discord:t.discord, players:JSON.parse(t.players), createdAt:t.created_at} : publicTeam(t)), matches:db.prepare('SELECT * FROM matches ORDER BY round,slot').all().map(m=>({id:m.id,round:m.round,slot:m.slot,teamA:m.team_a,teamB:m.team_b,winner:m.winner,scoreA:m.score_a,scoreB:m.score_b})), bracketPublished:getSetting('bracketPublished')==='true', registrationOpen:getSetting('registrationOpen')!=='false' });
const authorized = req => {
  const given = req.headers['x-admin-key'];
  return typeof given==='string' && given.length===adminKey.length && crypto.timingSafeEqual(Buffer.from(given),Buffer.from(adminKey));
};
const readBody = async req => {
  let raw='';
  for await (const chunk of req) { raw+=chunk; if (raw.length>7_500_000) throw new Error('Solicitud demasiado grande'); }
  return JSON.parse(raw || '{}');
};
const clean = (value,max) => typeof value==='string' ? value.trim().slice(0,max) : '';
const documentDir=path.join(dataDir,'identity-documents');
fs.mkdirSync(documentDir,{recursive:true});
const documentPathOk=value=>typeof value==='string'&&/^[0-9a-f-]{36}\.(png|jpg|pdf)$/.test(value);
const documentProof=(file,expires)=>crypto.createHmac('sha256',adminKey).update(`${file}:${expires}`).digest('hex');
const documentValid=p=>{
  if(!documentPathOk(p.documentPath)||!Number.isInteger(p.documentExpires)||p.documentExpires<Date.now()||p.documentExpires>Date.now()+3_600_000||typeof p.documentProof!=='string')return false;
  const expected=documentProof(p.documentPath,p.documentExpires);
  return p.documentProof.length===expected.length&&crypto.timingSafeEqual(Buffer.from(p.documentProof),Buffer.from(expected));
};
const readDocument=async req=>{
  const chunks=[];let length=0;
  for await(const chunk of req){length+=chunk.length;if(length>5*1024*1024)throw new Error('La identificación supera el máximo de 5 MB');chunks.push(chunk);}
  const bytes=Buffer.concat(chunks),type=(req.headers['content-type']||'').split(';')[0];
  const allowed={'image/png':'png','image/jpeg':'jpg','application/pdf':'pdf'};
  if(!allowed[type]||!bytes.length)throw new Error('Usa una imagen PNG, JPG o un PDF');
  const valid=type==='image/png'?bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')):type==='image/jpeg'?bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff:bytes.subarray(0,5).toString()==='%PDF-';
  if(!valid)throw new Error('El archivo no coincide con su formato');
  return {bytes,extension:allowed[type]};
};
const makeBracket = () => {
  const teams=db.prepare("SELECT id FROM teams WHERE status='approved'").all().map(x=>x.id);
  if(teams.length<2) throw new Error('Se necesitan al menos dos equipos aprobados');
  for(let i=teams.length-1;i>0;i--){const j=crypto.randomInt(i+1);[teams[i],teams[j]]=[teams[j],teams[i]];}
  const size=2**Math.ceil(Math.log2(teams.length));
  const rounds=Math.log2(size);
  db.exec('BEGIN');
  try {
    db.exec('DELETE FROM matches');
    const insert=db.prepare('INSERT INTO matches (id,round,slot,team_a,team_b,winner) VALUES (?,?,?,?,?,?)');
    for(let r=0;r<rounds;r++) for(let s=0;s<size/2**(r+1);s++) insert.run(`${r}-${s}`,r,s,null,null,null);
    for(let s=0;s<size/2;s++){
      const a=teams[s], b=teams[size-1-s] || null;
      db.prepare('UPDATE matches SET team_a=?,team_b=?,winner=? WHERE id=?').run(a,b,b?null:a,`0-${s}`);
    }
    for(let r=0;r<rounds-1;r++) for(let s=0;s<size/2**(r+1);s++) {
      const m=db.prepare('SELECT winner FROM matches WHERE id=?').get(`${r}-${s}`);
      if(m?.winner) db.prepare(`UPDATE matches SET ${s%2===0?'team_a':'team_b'}=? WHERE id=?`).run(m.winner,`${r+1}-${Math.floor(s/2)}`);
    }
    setSetting('bracketPublished','true'); setSetting('registrationOpen','false');
    db.exec('COMMIT');
  } catch(e) { db.exec('ROLLBACK'); throw e; }
};
const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.png':'image/png','.svg':'image/svg+xml','.ico':'image/x-icon'};
http.createServer(async(req,res)=>{
  try {
    const url=new URL(req.url,'http://localhost');
    if(url.pathname.startsWith('/api/')){
      if(req.method==='GET' && url.pathname==='/api/state') return send(res,200,state(authorized(req)));
      if(req.method==='POST' && url.pathname==='/api/upload-document'){
        if(getSetting('registrationOpen')==='false')return send(res,403,{error:'Las inscripciones están cerradas'});
        const file=await readDocument(req),filename=`${crypto.randomUUID()}.${file.extension}`;
        fs.writeFileSync(path.join(documentDir,filename),file.bytes,{flag:'wx'});
        const documentExpires=Date.now()+3_600_000;
        return send(res,201,{documentPath:filename,documentExpires,documentProof:documentProof(filename,documentExpires)});
      }
      if(req.method==='POST' && url.pathname==='/api/register'){
        if(getSetting('registrationOpen')==='false') return send(res,403,{error:'Las inscripciones están cerradas'});
        const b=await readBody(req), name=clean(b.name,60), tag=clean(b.tag,10), captain=clean(b.captain,60), discord=clean(b.discord,100);
        if(!name || !tag || !captain || !discord || !Array.isArray(b.players) || b.players.length<5 || b.players.length>10) return send(res,400,{error:'Completa el equipo y registra entre 5 y 10 jugadores'});
        const players=b.players.map(p=>({name:clean(p.name,60),gameId:clean(p.gameId,60),discordId:clean(p.discordId,100),documentNumber:clean(p.documentNumber,20)}));
        if(players.some(p=>Object.values(p).some(v=>!v))) return send(res,400,{error:'Completa todos los datos de cada jugador'});
        if(players.some(p=>!/^[0-9]{1,20}$/.test(p.documentNumber)))return send(res,400,{error:'El número de identificación debe contener solo dígitos'});
        if(new Set(players.map(p=>p.gameId.toLowerCase())).size!==players.length) return send(res,400,{error:'Los ID de juego no pueden repetirse'});
        const logo=typeof b.logo==='string' && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(b.logo) ? b.logo : null;
        if (logo && Buffer.from(logo.split(',')[1],'base64').length>5*1024*1024) return send(res,400,{error:'El logo supera el máximo de 5 MB'});
        db.prepare('INSERT INTO teams VALUES (?,?,?,?,?,?,?,?,?)').run(crypto.randomUUID(),name,tag,captain,discord,logo,JSON.stringify(players),'pending',new Date().toISOString());
        return send(res,201,{ok:true,message:'Inscripción enviada. Aparecerá cuando la organización la apruebe.'});
      }
      if(!authorized(req)) return send(res,401,{error:'Clave de administración incorrecta'});
      if(req.method==='GET'&&url.pathname==='/api/admin/document'){
        const file=url.searchParams.get('path');if(!documentPathOk(file))return send(res,400,{error:'Documento inválido'});
        const full=path.join(documentDir,file);if(!fs.existsSync(full))return send(res,404,{error:'Documento no encontrado'});
        res.writeHead(200,{'Content-Type':file.endsWith('.pdf')?'application/pdf':file.endsWith('.png')?'image/png':'image/jpeg','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
        fs.createReadStream(full).pipe(res);return;
      }
      if(req.method==='POST' && url.pathname==='/api/admin/team'){
        const b=await readBody(req);
        if(!['approved','rejected','pending'].includes(b.status)) return send(res,400,{error:'Estado inválido'});
        if(getSetting('bracketPublished')==='true') return send(res,409,{error:'El bracket ya está publicado'});
        db.prepare('UPDATE teams SET status=? WHERE id=?').run(b.status,b.id); return send(res,200,state(true));
      }
      if(req.method==='POST' && url.pathname==='/api/admin/bracket') { makeBracket(); return send(res,200,state(true)); }
      if(req.method==='POST' && url.pathname==='/api/admin/registration'){
        const b=await readBody(req); if(typeof b.open!=='boolean') return send(res,400,{error:'Valor inválido'});
        if(getSetting('bracketPublished')==='true' && b.open) return send(res,409,{error:'El bracket ya está publicado'});
        setSetting('registrationOpen',String(b.open)); return send(res,200,state(true));
      }
      if(req.method==='POST' && url.pathname==='/api/admin/result'){
        const b=await readBody(req), m=db.prepare('SELECT * FROM matches WHERE id=?').get(b.id);
        if(!m || !m.team_a || !m.team_b || ![m.team_a,m.team_b].includes(b.winner)) return send(res,400,{error:'Partido o ganador inválido'});
        if(!Number.isInteger(b.scoreA) || !Number.isInteger(b.scoreB) || b.scoreA<0 || b.scoreB<0 || b.scoreA===b.scoreB || (b.winner===m.team_a)!==(b.scoreA>b.scoreB)) return send(res,400,{error:'Marcador inválido'});
        const next=db.prepare('SELECT * FROM matches WHERE id=?').get(`${m.round+1}-${Math.floor(m.slot/2)}`);
        if(next?.winner) return send(res,409,{error:'La siguiente ronda ya tiene un resultado'});
        db.prepare('UPDATE matches SET winner=?,score_a=?,score_b=? WHERE id=?').run(b.winner,b.scoreA,b.scoreB,b.id);
        if(next) db.prepare(`UPDATE matches SET ${m.slot%2===0?'team_a':'team_b'}=? WHERE id=?`).run(b.winner,next.id);
        return send(res,200,state(true));
      }
      return send(res,404,{error:'Ruta no encontrada'});
    }
    const requested=url.pathname==='/'?'index.html':decodeURIComponent(url.pathname).replace(/^\/+/, '');
    const file=path.resolve(root,'docs',requested);
    if(!file.startsWith(path.join(root,'docs')+path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {res.writeHead(404);return res.end('No encontrado');}
    res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream','X-Content-Type-Options':'nosniff'});
    fs.createReadStream(file).pipe(res);
  } catch(e) { send(res,400,{error:e.message||'Error inesperado'}); }
}).listen(process.env.PORT||3000,()=>console.log(`Toxic Legacy: http://localhost:${process.env.PORT||3000}\n${process.env.ADMIN_KEY?'Clave admin configurada en .env':`Clave admin: ${adminKey}`}`));
