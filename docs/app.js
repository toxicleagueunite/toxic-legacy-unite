const $=s=>document.querySelector(s);
const apiBase=location.hostname==='toxicleagueunite.github.io'?'https://lqpalrxmfzcqvtkbbwew.supabase.co/functions/v1/league-api':'';
const escapeHtml=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let state={teams:[],matches:[],registrationOpen:true,bracketPublished:false};
let adminKey='';
let logo=null;
const api=async(path,method='GET',body,admin=false)=>{
  const res=await fetch(apiBase+path,{method,headers:{...(body?{'Content-Type':'application/json'}:{}),...(admin?{'x-admin-key':adminKey}:{})},body:body?JSON.stringify(body):undefined});
  const data=await res.json(); if(!res.ok)throw new Error(data.error||'Error de conexión'); return data;
};
const uploadDocument=async file=>{
  if(!file)throw new Error('Falta la identificación de un jugador');
  if(file.size>5*1024*1024)throw new Error('Cada identificación debe pesar máximo 5 MB');
  const type=file.type||({png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',pdf:'application/pdf'}[file.name.split('.').pop().toLowerCase()]);
  if(!['image/png','image/jpeg','application/pdf'].includes(type))throw new Error('La identificación debe ser PNG, JPG o PDF');
  const res=await fetch(apiBase+'/api/upload-document',{method:'POST',headers:{'Content-Type':type},body:file});
  const data=await res.json();if(!res.ok)throw new Error(data.error||'No se pudo subir la identificación');return data;
};
function addPlayer(){
  const list=$('#playersFields'); if(list.children.length>=7)return;
  const n=list.children.length+1, block=document.createElement('div');block.className='player-block';
  block.innerHTML=`<div class="player-block-title"><span>JUGADOR ${String(n).padStart(2,'0')}</span>${n>5?'<button type="button" class="remove-player">ELIMINAR ✕</button>':''}</div><div class="player-fields"><label>Nombre en el juego<input name="playerName" maxlength="60" placeholder="Nombre de entrenador" required></label><label>ID de juego<input name="gameId" maxlength="60" placeholder="ID de Pokémon UNITE" required></label><label>ID de Discord<input name="discordId" maxlength="100" placeholder="ID o usuario" required></label><label>Foto de identificación (PNG, JPG o PDF · máximo 5 MB)<input type="file" name="documentFile" accept=".png,.jpg,.jpeg,.pdf,image/png,image/jpeg,application/pdf" required></label></div>`;
  block.querySelector('.remove-player')?.addEventListener('click',()=>{block.remove();[...list.children].forEach((el,i)=>el.querySelector('.player-block-title span').textContent=`JUGADOR ${String(i+1).padStart(2,'0')}`);$('#addPlayer').hidden=false;});
  list.append(block);$('#addPlayer').hidden=list.children.length>=7;
}
for(let i=0;i<5;i++)addPlayer();
$('#addPlayer').addEventListener('click',addPlayer);
$('#logoInput').addEventListener('change',e=>{const file=e.target.files[0];if(!file)return;if(file.size>5*1024*1024){alert('El logo debe pesar máximo 5 MB');e.target.value='';return;}const reader=new FileReader();reader.onload=()=>{logo=reader.result;$('#logoPreview').innerHTML=`<img src="${logo}" alt="Vista previa del logo">`;};reader.readAsDataURL(file);});
$('#registrationForm').addEventListener('submit',async e=>{
  e.preventDefault();const form=e.currentTarget,msg=$('#formMessage'),submit=$('#submitButton');msg.textContent='Enviando inscripción…';msg.classList.remove('error');submit.disabled=true;
  const players=[...$('#playersFields').children].map(el=>({name:el.querySelector('[name=playerName]').value.trim(),gameId:el.querySelector('[name=gameId]').value.trim(),discordId:el.querySelector('[name=discordId]').value.trim(),documentFile:el.querySelector('[name=documentFile]').files[0]}));
  try{for(let i=0;i<players.length;i++){msg.textContent=`Subiendo identificación ${i+1} de ${players.length}…`;Object.assign(players[i],await uploadDocument(players[i].documentFile));delete players[i].documentFile;}const field=name=>form.elements.namedItem(name).value.trim();const result=await api('/api/register','POST',{name:field('name'),tag:field('tag'),captain:field('captain'),discord:field('discord'),logo,players});msg.textContent=result.message;form.reset();logo=null;$('#logoPreview').textContent='＋ SUBIR LOGO';$('#playersFields').innerHTML='';for(let i=0;i<5;i++)addPlayer();}
  catch(err){msg.textContent=err.message;msg.classList.add('error');}finally{submit.disabled=false;}
});
function render(){
  const teams=state.teams.filter(t=>t.status==='approved'),count=String(teams.length).padStart(2,'0');$('#teamCount').textContent=count;$('#teamCount2').textContent=count;
  $('#registrationStatus').textContent=state.registrationOpen?'INSCRIPCIONES':'REGISTRO CERRADO';$('#registrationSub').textContent=state.registrationOpen?'Abiertas ahora':'Sorteo en preparación';$('#submitButton').disabled=!state.registrationOpen;
  $('#registrationForm').querySelectorAll('input').forEach(input=>input.disabled=!state.registrationOpen);
  $('#teamsGrid').innerHTML=teams.length?teams.map(t=>`<article class="team-card"><div class="team-top">${t.logo?`<img class="team-logo" src="${t.logo}" alt="Logo de ${escapeHtml(t.name)}">`:`<div class="team-logo">${escapeHtml(t.tag.slice(0,2).toUpperCase())}</div>`}<div><small>ESCUADRÓN / ${escapeHtml(t.tag.toUpperCase())}</small><h3>${escapeHtml(t.name)}</h3><p>${t.players.length} JUGADORES REGISTRADOS</p></div></div><div class="team-roster">${t.players.map(p=>`<span>${escapeHtml(p.name)}</span>`).join('')}</div></article>`).join(''):`<div class="empty-state"><div class="empty-icon">♛</div><h3>LA ARENA ESPERA A SUS EQUIPOS</h3><p>Los equipos aprobados aparecerán aquí con sus logos y jugadores.</p><a class="button button-small" href="#registro">INSCRIBIR EQUIPO ↗</a></div>`;
  const content=$('#bracketContent');
  if(!state.bracketPublished||!state.matches.length){content.innerHTML='<div class="bracket-empty"><div><div class="empty-icon">⤨</div><h3>EL BRACKET ESTÁ POR REVELARSE</h3><p>Cuando cierren las inscripciones, la organización sorteará los enfrentamientos.</p></div></div>';return;}
  const names=Object.fromEntries(state.teams.map(t=>[t.id,t.name]));const max=Math.max(...state.matches.map(m=>m.round));
  content.innerHTML=`<div class="bracket-grid">${Array.from({length:max+1},(_,r)=>`<div class="round"><h3>${r===max?'GRAN FINAL':r===max-1?'SEMIFINAL':`RONDA ${String(r+1).padStart(2,'0')}`}</h3>${state.matches.filter(m=>m.round===r).map(m=>`<div class="match"><div class="match-team ${m.winner===m.teamA?'winner':''}"><span>${escapeHtml(names[m.teamA]||'Por definir')}</span><span>${m.scoreA??''}</span></div><div class="match-team ${m.winner===m.teamB?'winner':''}"><span>${escapeHtml(names[m.teamB]||(m.teamA&&r===0?'Pase libre':'Por definir'))}</span><span>${m.scoreB??''}</span></div></div>`).join('')}</div>`).join('')}</div>`;
}
async function load(){try{state=await api('/api/state');render();}catch(err){console.error(err);}}
$('#menuButton').addEventListener('click',()=>$('.site-header nav').classList.toggle('open'));
document.querySelectorAll('.site-header nav a').forEach(a=>a.addEventListener('click',()=>$('.site-header nav').classList.remove('open')));
$('#year').textContent=new Date().getFullYear();
$('#adminClose').addEventListener('click',()=>$('#adminDialog').close());
$('#adminHeaderOpen').addEventListener('click',()=>$('#adminDialog').showModal());
$('#adminLogin').addEventListener('click',async()=>{adminKey=$('#adminKey').value.trim();try{state=await api('/api/state','GET',null,true);$('#adminMessage').textContent='';$('#adminPanel').hidden=false;render();renderAdmin();}catch(err){$('#adminMessage').textContent=err.message;$('#adminMessage').classList.add('error');}});
function renderAdmin(){
  const panel=$('#adminPanel'); const pending=state.teams.filter(t=>t.status==='pending');
  panel.innerHTML=`<div class="admin-controls"><button data-action="registration">${state.registrationOpen?'CERRAR':'ABRIR'} INSCRIPCIONES</button><button data-action="bracket" ${state.bracketPublished?'disabled':''}>GENERAR BRACKET ALEATORIO</button></div><h3>SOLICITUDES PENDIENTES (${pending.length})</h3>${pending.length?pending.map(t=>`<div class="admin-row"><div><strong>${escapeHtml(t.name)} [${escapeHtml(t.tag)}]</strong><small>Capitán: ${escapeHtml(t.captain)} · Discord: ${escapeHtml(t.discord)} · ${t.players.length} jugadores</small><details><summary>Ver jugadores y documentos</summary>${t.players.map(p=>`<p>${escapeHtml(p.name)} · Juego: ${escapeHtml(p.gameId)} · Discord: ${escapeHtml(p.discordId)} · Documento: <button type="button" class="admin-document-button" data-document="${escapeHtml(p.documentPath)}">VER IDENTIFICACIÓN</button></p>`).join('')}</details></div><div><button data-action="approve" data-id="${t.id}">APROBAR</button><button class="reject" data-action="reject" data-id="${t.id}">RECHAZAR</button></div></div>`).join(''):'<p>Sin solicitudes pendientes.</p>'}<h3>RESULTADOS</h3>${state.matches.filter(m=>m.teamA&&m.teamB&&!m.winner).map(m=>`<div class="admin-row"><div><strong>${escapeHtml(state.teams.find(t=>t.id===m.teamA)?.name||'')} vs ${escapeHtml(state.teams.find(t=>t.id===m.teamB)?.name||'')}</strong><small>Ronda ${m.round+1}</small></div><div class="result-form"><input type="number" min="0" value="0" data-score="a" aria-label="Marcador A"><span>:</span><input type="number" min="0" value="0" data-score="b" aria-label="Marcador B"><select aria-label="Ganador"><option value="${m.teamA}">${escapeHtml(state.teams.find(t=>t.id===m.teamA)?.name||'A')}</option><option value="${m.teamB}">${escapeHtml(state.teams.find(t=>t.id===m.teamB)?.name||'B')}</option></select><button data-action="result" data-id="${m.id}">GUARDAR</button></div></div>`).join('')||'<p>No hay partidas pendientes.</p>'}`;
  const reviewed=state.teams.filter(t=>t.status!=='pending');
  panel.insertAdjacentHTML('beforeend',`<h3>EQUIPOS REGISTRADOS (${reviewed.length})</h3>${reviewed.map(t=>`<div class="admin-row"><div><strong>${escapeHtml(t.name)} [${escapeHtml(t.tag)}]</strong><small>Estado: ${escapeHtml(t.status)} · Capitán: ${escapeHtml(t.captain)}</small><details><summary>Ver jugadores y documentos</summary>${t.players.map(p=>`<p>${escapeHtml(p.name)} · Juego: ${escapeHtml(p.gameId)} · Discord: ${escapeHtml(p.discordId)} · <button type="button" class="admin-document-button" data-document="${escapeHtml(p.documentPath)}">VER IDENTIFICACIÓN</button></p>`).join('')}</details></div></div>`).join('')||'<p>Sin equipos revisados.</p>'}`);
  panel.querySelectorAll('[data-document]').forEach(btn=>btn.addEventListener('click',async()=>{
    const tab=window.open('','_blank');if(tab)tab.opener=null;
    try{const path=btn.dataset.document;if(!path)throw new Error('Este jugador no tiene documento adjunto');
      const response=await fetch(apiBase+'/api/admin/document?path='+encodeURIComponent(path),{headers:{'x-admin-key':adminKey}});
      if(!response.ok){const data=await response.json();throw new Error(data.error||'No se pudo abrir el documento');}
      const url=URL.createObjectURL(await response.blob());if(tab)tab.location.href=url;else window.open(url,'_blank');setTimeout(()=>URL.revokeObjectURL(url),300000);
    }catch(err){tab?.close();$('#adminMessage').textContent=err.message;$('#adminMessage').classList.add('error');}
  }));
  panel.querySelectorAll('button[data-action]').forEach(btn=>btn.addEventListener('click',async()=>{
    const action=btn.dataset.action;let endpoint,body;
    if(action==='registration'){endpoint='/api/admin/registration';body={open:!state.registrationOpen};}
    if(action==='bracket'){if(!confirm('Se cerrarán las inscripciones y se publicará el sorteo. ¿Continuar?'))return;endpoint='/api/admin/bracket';body={};}
    if(action==='approve'||action==='reject'){endpoint='/api/admin/team';body={id:btn.dataset.id,status:action==='approve'?'approved':'rejected'};}
    if(action==='result'){const row=btn.closest('.admin-row');endpoint='/api/admin/result';body={id:btn.dataset.id,scoreA:Number(row.querySelector('[data-score=a]').value),scoreB:Number(row.querySelector('[data-score=b]').value),winner:row.querySelector('select').value};}
    try{state=await api(endpoint,'POST',body,true);$('#adminMessage').textContent='Cambios guardados.';$('#adminMessage').classList.remove('error');render();renderAdmin();}catch(err){$('#adminMessage').textContent=err.message;$('#adminMessage').classList.add('error');}
  }));
}
load();
