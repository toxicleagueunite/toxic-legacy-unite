const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root=__dirname, dataDir=path.join(root,'data');
fs.mkdirSync(dataDir,{recursive:true});
const keyPath=path.join(dataDir,'admin-key.txt');
if(!fs.existsSync(keyPath))fs.writeFileSync(keyPath,crypto.randomBytes(18).toString('hex'),{flag:'wx'});
const adminKey=(process.env.ADMIN_KEY||fs.readFileSync(keyPath,'utf8')).trim();
const base=process.env.SUPABASE_URL.replace(/\/$/,'')+'/rest/v1';
const secret=process.env.SUPABASE_SECRET_KEY||process.env.SUPABASE_SERVICE_ROLE_KEY;
const authHeaders=secret.startsWith('sb_secret_')?{apikey:secret}:{apikey:secret,Authorization:`Bearer ${secret}`};
const db=async(route,method='GET',body,prefer='return=representation')=>{
  const res=await fetch(base+route,{method,headers:{...authHeaders,'Content-Type':'application/json',Prefer:prefer},body:body===undefined?undefined:JSON.stringify(body)});
  const raw=await res.text();let out;try{out=raw?JSON.parse(raw):null;}catch{out=raw;}
  if(!res.ok)throw new Error(out?.message||out?.error||'Error de Supabase');return out;
};
const setting=async key=>(await db(`/settings?key=eq.${encodeURIComponent(key)}&select=value`))?.[0]?.value;
const setSetting=(key,value)=>db(`/settings?key=eq.${encodeURIComponent(key)}`,'PATCH',{value});
const publicTeam=t=>({id:t.id,name:t.name,tag:t.tag,logo:t.logo,players:t.players.map(p=>({name:p.name,gameId:p.gameId})),status:t.status});
const state=async admin=>{
  const [teams,matches,settings]=await Promise.all([db('/teams?select=*&order=created_at.desc'),db('/matches?select=*&order=round.asc,slot.asc'),db('/settings?select=*')]);
  const config=Object.fromEntries(settings.map(s=>[s.key,s.value]));
  return {teams:teams.filter(t=>admin||t.status==='approved').map(t=>admin?{...publicTeam(t),captain:t.captain,discord:t.discord,players:t.players,createdAt:t.created_at}:publicTeam(t)),matches:matches.map(m=>({id:m.id,round:m.round,slot:m.slot,teamA:m.team_a,teamB:m.team_b,winner:m.winner,scoreA:m.score_a,scoreB:m.score_b})),bracketPublished:config.bracketPublished==='true',registrationOpen:config.registrationOpen!=='false'};
};
const send=(res,code,body)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(body));};
const authorized=req=>{const given=req.headers['x-admin-key'];return typeof given==='string'&&given.length===adminKey.length&&crypto.timingSafeEqual(Buffer.from(given),Buffer.from(adminKey));};
const readBody=async req=>{let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>7_500_000)throw new Error('Solicitud demasiado grande');}return JSON.parse(raw||'{}');};
const clean=(value,max)=>typeof value==='string'?value.trim().slice(0,max):'';
const uploadLogo=async data=>{
  if(typeof data!=='string')return null;
  const match=data.match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/);
  if(!match)return null;
  const bytes=Buffer.from(match[2],'base64');
  if(bytes.length>5*1024*1024)throw new Error('El logo supera el máximo de 5 MB');
  const type=match[1], extension=type==='jpeg'?'jpg':type;
  const filename=`${crypto.randomUUID()}.${extension}`;
  const res=await fetch(`${process.env.SUPABASE_URL.replace(/\/$/,'')}/storage/v1/object/team-logos/${filename}`,{method:'POST',headers:{...authHeaders,'Content-Type':`image/${type}`,'Cache-Control':'3600'},body:bytes});
  if(!res.ok){const error=await res.text();throw new Error(`No se pudo guardar el logo: ${error.slice(0,200)}`);}
  return `${process.env.SUPABASE_URL.replace(/\/$/,'')}/storage/v1/object/public/team-logos/${filename}`;
};
const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.png':'image/png','.svg':'image/svg+xml'};
http.createServer(async(req,res)=>{
  try{
    const url=new URL(req.url,'http://localhost');
    if(url.pathname.startsWith('/api/')){
      if(req.method==='GET'&&url.pathname==='/api/state'){
        if(Object.hasOwn(req.headers,'x-admin-key')&&!authorized(req))return send(res,401,{error:'Contraseña de administración incorrecta'});
        return send(res,200,await state(authorized(req)));
      }
      if(req.method==='POST'&&url.pathname==='/api/register'){
        if(await setting('registrationOpen')==='false')return send(res,403,{error:'Las inscripciones están cerradas'});
        const b=await readBody(req),name=clean(b.name,60),tag=clean(b.tag,10),captain=clean(b.captain,60),discord=clean(b.discord,100);
        if(!name||!tag||!captain||!discord||!Array.isArray(b.players)||b.players.length<5||b.players.length>10)return send(res,400,{error:'Completa el equipo y registra entre 5 y 10 jugadores'});
        const players=b.players.map(p=>({name:clean(p.name,60),gameId:clean(p.gameId,60),discordId:clean(p.discordId,100),documentNumber:clean(p.documentNumber,20)}));
        if(players.some(p=>Object.values(p).some(v=>!v)))return send(res,400,{error:'Completa todos los datos de cada jugador'});
        if(players.some(p=>!/^[0-9]{1,20}$/.test(p.documentNumber)))return send(res,400,{error:'El número de identificación debe contener solo dígitos'});
        if(new Set(players.map(p=>p.gameId.toLowerCase())).size!==players.length)return send(res,400,{error:'Los ID de juego no pueden repetirse'});
        const logo=await uploadLogo(b.logo);
        await db('/teams','POST',{name,tag,captain,discord,logo,players,status:'pending'});
        return send(res,201,{ok:true,message:'Inscripción enviada. Aparecerá cuando la organización la apruebe.'});
      }
      if(!authorized(req))return send(res,401,{error:'Clave de administración incorrecta'});
      if(req.method==='POST'&&url.pathname==='/api/admin/team/edit'){
        const b=await readBody(req),name=clean(b.name,60),tag=clean(b.tag,10),captain=clean(b.captain,60),discord=clean(b.discord,100);
        if(!(await db(`/teams?id=eq.${encodeURIComponent(b.id)}&select=id`)).length)return send(res,404,{error:'Equipo no encontrado'});
        if(!name||!tag||!captain||!discord)return send(res,400,{error:'Completa nombre, TAG, capitán y Discord del equipo'});
        if(!Array.isArray(b.players)||b.players.length<5||b.players.length>10)return send(res,400,{error:'El equipo debe tener entre 5 y 10 integrantes'});
        const players=b.players.map(p=>({name:clean(p.name,60),gameId:clean(p.gameId,60),discordId:clean(p.discordId,100),documentNumber:clean(p.documentNumber,20)}));
        if(players.some(p=>p.documentNumber && !/^[0-9]{1,20}$/.test(p.documentNumber)))return send(res,400,{error:'El número de identificación debe contener solo dígitos'});
        const gameIds=players.map(p=>p.gameId.toLowerCase()).filter(Boolean);
        if(new Set(gameIds).size!==gameIds.length)return send(res,400,{error:'Los ID de juego no pueden repetirse'});
        const changes={name,tag,captain,discord,players};
        if(b.logo!==undefined){if(typeof b.logo!=='string'||!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(b.logo))return send(res,400,{error:'Formato de logo inválido'});changes.logo=await uploadLogo(b.logo);}
        await db(`/teams?id=eq.${encodeURIComponent(b.id)}`,'PATCH',changes);return send(res,200,await state(true));
      }
      if(req.method==='POST'&&url.pathname==='/api/admin/team'){
        const b=await readBody(req);if(!['approved','rejected','pending'].includes(b.status))return send(res,400,{error:'Estado inválido'});
        if(await setting('bracketPublished')==='true')return send(res,409,{error:'El bracket ya está publicado'});
        await db(`/teams?id=eq.${encodeURIComponent(b.id)}`,'PATCH',{status:b.status});return send(res,200,await state(true));
      }
      if(req.method==='POST'&&url.pathname==='/api/admin/bracket'){
        await db('/rpc/generate_bracket','POST',{});return send(res,200,await state(true));
      }
      if(req.method==='POST'&&url.pathname==='/api/admin/registration'){
        const b=await readBody(req);if(typeof b.open!=='boolean')return send(res,400,{error:'Valor inválido'});
        if(await setting('bracketPublished')==='true'&&b.open)return send(res,409,{error:'El bracket ya está publicado'});
        await setSetting('registrationOpen',String(b.open));return send(res,200,await state(true));
      }
      if(req.method==='POST'&&url.pathname==='/api/admin/result'){
        const b=await readBody(req);if(!Number.isInteger(b.scoreA)||!Number.isInteger(b.scoreB))return send(res,400,{error:'Marcador inválido'});
        await db('/rpc/record_result','POST',{match_id:b.id,winning_team:b.winner,points_a:b.scoreA,points_b:b.scoreB});return send(res,200,await state(true));
      }
      return send(res,404,{error:'Ruta no encontrada'});
    }
    const requested=url.pathname==='/'?'index.html':decodeURIComponent(url.pathname).replace(/^\/+/, '');
    const file=path.resolve(root,'docs',requested);
    if(!file.startsWith(path.join(root,'docs')+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);return res.end('No encontrado');}
    res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream','X-Content-Type-Options':'nosniff'});fs.createReadStream(file).pipe(res);
  }catch(e){send(res,400,{error:e.message||'Error inesperado'});}
}).listen(process.env.PORT||3000,()=>console.log(`Toxic Legacy + Supabase: http://localhost:${process.env.PORT||3000}\n${process.env.ADMIN_KEY?'Clave admin configurada en .env':`Clave admin: ${adminKey}`}`));
