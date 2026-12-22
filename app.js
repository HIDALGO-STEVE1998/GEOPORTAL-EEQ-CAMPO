/* Geoportal Medidores EEQ — búsqueda sin internet por medidor, cuenta contrato o CUEN */
'use strict';
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const COLS = ['c', 'm', 'u', 'di', 'pa', 'ca', 'mr', 'la', 'lo', 'ga', 'go', 'd'];
/* Archivo de la base (separado por ;): cuenta;medidor;cuen;direccion;parroquia;canton;mru;latCatastro;lonCatastro;latGeoportal;lonGeoportal;distancia_m */

/* ---------- Base de datos local ----------
   Las filas se guardan en bloques ordenados por medidor (1 bloque = 2000 filas). Para buscar por cuenta contrato o CUEN
   hay dos índices compactos (números ordenados) que apuntan al bloque. Así la carga es rápida y la búsqueda inmediata. */
const BLK = 2000; let DB; let IDX = null;   // IDX = { firsts, cc, uu, n }
function abrirDB() {
  return new Promise((ok, ko) => {
    const r = indexedDB.open('geoportal-medidores', 1);
    r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('b'); d.createObjectStore('a'); d.createObjectStore('kv'); };
    r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error);
  });
}
const rq = (r) => new Promise((ok, ko) => { r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error); });
const kvGet = (k) => rq(DB.transaction('kv').objectStore('kv').get(k));
const kvPut = (k, v) => rq(DB.transaction('kv', 'readwrite').objectStore('kv').put(v, k));
const stGet = (st, k) => rq(DB.transaction(st).objectStore(st).get(k));
const stPut = (st, k, v) => rq(DB.transaction(st, 'readwrite').objectStore(st).put(v, k));
const stClear = (st) => rq(DB.transaction(st, 'readwrite').objectStore(st).clear());
const keyM = (m) => String(m || '').trim().replace(/^0+/, '');
async function cargarIdx() {
  const meta = await kvGet('meta'); if (!meta || !meta.n) { IDX = null; return null; }
  const [firsts, cc, uu] = await Promise.all([kvGet('firsts'), kvGet('cc'), kvGet('uu')]);
  IDX = { firsts, cc: new Float64Array(cc), uu: new Float64Array(uu), n: meta.n, nA: meta.nA || 0 }; return IDX;
}
async function bloque(i) { const t = await stGet('b', i); return t ? t.split('\n').map(parseLinea).filter(Boolean) : []; }
function cota(arr, x) { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] < x) lo = m + 1; else hi = m; } return lo; }
async function porMedidor(q) {
  const k = keyM(q); if (!k || !IDX) return []; const f = IDX.firsts; let lo = 0, hi = f.length; while (lo < hi) { const m = (lo + hi) >> 1; if (f[m] < k) lo = m + 1; else hi = m; }
  const out = []; for (let i = Math.max(0, lo - 1); i < f.length; i++) { if (i >= lo && f[i] > k) break; (await bloque(i)).forEach((o) => { if (keyM(o.m) === k) out.push(o); }); } return out;
}
async function porPacked(arr, q, campo) {
  if (!/^\d{1,15}$/.test(q) || !IDX) return []; const base = +q * 1024; const bl = new Set(); for (let i = cota(arr, base); i < arr.length && arr[i] < base + 1024; i++) bl.add(arr[i] - base);
  const out = []; for (const b of bl) (await bloque(b)).forEach((o) => { if (o[campo] === q) out.push(o); }); return out;
}
const porCuenta = (q) => porPacked(IDX && IDX.cc, q, 'c'), porCuen = (q) => porPacked(IDX && IDX.uu, q, 'u');

/* ---------- Utilidades ---------- */
function haversine(a, b, c, d) {
  const R = 6371000, t = Math.PI / 180, x = (c - a) * t, y = (d - b) * t;
  const h = Math.sin(x / 2) ** 2 + Math.cos(a * t) * Math.cos(c * t) * Math.sin(y / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const num = (s) => { if (s === '' || s == null) return null; const n = parseFloat(s); return Number.isFinite(n) ? n : null; };
const enZona = (la, lo) => la != null && lo != null && la > -0.6 && la < 0.3 && lo > -79 && lo < -77.8;
const mtxt = (m) => (m == null ? '—' : m >= 1000 ? (m / 1000).toFixed(2) + ' km' : Math.round(m) + ' m');
function aviso(html) { $('#dlgBody').innerHTML = html; $('#dlg').hidden = false; }
$('#dlgOk').onclick = () => { $('#dlg').hidden = true; };

/* ---------- Importar la base ---------- */
function parseLinea(l) {
  const p = l.split(';'); if (p.length < 11) return null;
  const o = { c: p[0].trim(), m: p[1].trim(), u: p[2].trim(), di: p[3], pa: p[4], ca: p[5], mr: p[6], la: num(p[7]), lo: num(p[8]), ga: num(p[9]), go: num(p[10]), d: p[11] !== undefined && p[11] !== '' ? num(p[11]) : null };
  if (o.d == null && o.la != null && o.ga != null && enZona(o.la, o.lo)) o.d = Math.round(haversine(o.la, o.lo, o.ga, o.go) * 10) / 10;
  return o;
}
async function importar(file) {
  const out = $('#prog'); const t0 = Date.now(); let n = 0, malas = 0, bytes = 0;
  out.textContent = 'Preparando…';
  const contador = new TransformStream({ transform(ch, ctl) { bytes += ch.byteLength; ctl.enqueue(ch); } });
  let st = file.stream().pipeThrough(contador);
  if (/\.gz$/i.test(file.name)) { if (typeof DecompressionStream === 'undefined') { aviso('Este teléfono no puede abrir archivos .gz. Usa el archivo .csv.'); return; } st = st.pipeThrough(new DecompressionStream('gzip')); }
  const rd = st.pipeThrough(new TextDecoderStream('utf-8')).getReader();
  await kvPut('meta', null); IDX = null; await stClear('b'); await stClear('a');
  const CAP = 1600000, cc = new Float64Array(CAP), uu = new Float64Array(CAP); let nc = 0, nu = 0; const firsts = [], al = [];
  let blk = [], bi = 0, resto = '', cab = true, ordenOk = true, ultima = '';
  const cerrar = async () => { if (!blk.length) return; if (bi >= 1023) throw new Error('El archivo tiene demasiadas filas para esta versión.'); await stPut('b', bi, blk.join('\n')); bi++; blk = []; };
  const fila = async (l) => {
    const p = l.split(';', 3); if (p.length < 3 || l.split(';').length < 11) { malas++; return; }
    const k = keyM(p[1]); if (k < ultima) ordenOk = false; ultima = k;
    if (!blk.length) firsts[bi] = k;
    const c = +p[0], u = +p[2]; if (c > 0 && nc < CAP) cc[nc++] = c * 1024 + bi; if (u > 0 && nu < CAP) uu[nu++] = u * 1024 + bi;
    const d = parseFloat(l.slice(l.lastIndexOf(';') + 1)); if (d >= 50) al.push([d, l]);
    blk.push(l); n++; if (blk.length >= BLK) { await cerrar(); if (bi % 20 === 0) out.textContent = `Guardando… ${n.toLocaleString('es')} medidores (${Math.round(bytes / 1048576)} MB de ${Math.round(file.size / 1048576)} MB)`; }
  };
  for (;;) {
    const { value, done } = await rd.read(); if (done) break;
    const partes = (resto + value).split('\n'); resto = partes.pop();
    for (let l of partes) { l = l.replace(/\r$/, ''); if (cab) { cab = false; if (/cuenta/i.test(l)) continue; } if (l) await fila(l); }
  }
  if (resto.trim()) await fila(resto.replace(/\r$/, ''));
  await cerrar();
  if (!ordenOk) throw new Error('El archivo no está ordenado por medidor. Usa el archivo generado con build_base.py.');
  out.textContent = 'Ordenando índices…';
  const sc = cc.slice(0, nc).sort(), su = uu.slice(0, nu).sort();
  await kvPut('firsts', firsts); await kvPut('cc', sc.buffer); await kvPut('uu', su.buffer);
  al.sort((a, b) => b[0] - a[0]); let ai = 0; for (let i = 0; i < al.length; i += BLK) await stPut('a', ai++, al.slice(i, i + BLK).map((x) => x[1]).join('\n'));
  await kvPut('meta', { n, nA: al.length, malas, fecha: Date.now(), archivo: file.name });
  await cargarIdx();
  out.textContent = `Listo: ${n.toLocaleString('es')} medidores guardados en ${Math.round((Date.now() - t0) / 1000)} s.` + (malas ? ` Filas descartadas: ${malas}.` : '');
  await estadoBase();
}
async function estadoBase() {
  const m = await kvGet('meta'); const n = m ? m.n : 0;
  $('#baseInfo').textContent = n ? `${n.toLocaleString('es')} medidores guardados` + (m ? ` · archivo ${m.archivo} · cargado el ${new Date(m.fecha).toLocaleDateString('es')}` : '') : 'Sin base cargada.';
  $('#sinBase').hidden = n > 0; return n;
}
$('#fBase').onchange = async (e) => { const f = e.target.files[0]; if (!f) return; try { await importar(f); } catch (err) { $('#prog').textContent = 'No se pudo cargar: ' + err.message; } e.target.value = ''; };
$('#btnBorrar').onclick = async () => { if (!confirm('¿Borrar la base guardada en este teléfono? Podrás volver a cargarla.')) return; await stClear('b'); await stClear('a'); await kvPut('meta', null); IDX = null; await estadoBase(); $('#prog').textContent = 'Base borrada.'; };

/* ---------- Búsqueda ---------- */
async function buscar() {
  const q = $('#q').value.trim(); const modo = $('#modo').value; $('#res').innerHTML = ''; $('#lista').innerHTML = '';
  if (!q) return; if (!IDX) { $('#sinBase').hidden = false; return; }
  const fn = { m: porMedidor, c: porCuenta, u: porCuen };
  const orden = modo === 'auto' ? (q.length >= 11 ? ['c', 'm', 'u'] : ['m', 'u', 'c']) : [modo];
  let hay = [];
  for (const ix of orden) { const r = await fn[ix](q); r.forEach((x) => { if (!hay.some((h) => h.c === x.c && h.m === x.m && h.u === x.u)) hay.push(x); }); if (hay.length && modo === 'auto') break; }
  hay = hay.slice(0, 30);
  if (!hay.length) { $('#res').innerHTML = `<div class="card">No se encontró <b>${esc(q)}</b>. Revisa el número o prueba otra forma de búsqueda.</div>`; return; }
  if (hay.length === 1) return mostrar(hay[0]);
  $('#lista').innerHTML = `<p class="small muted">${hay.length} resultados. Toca uno:</p>` + hay.map((o, i) => `<div class="item" data-i="${i}"><div><b>Medidor ${esc(o.m)}</b><div class="small muted">Cuenta ${esc(o.c)} · CUEN ${esc(o.u)}<br>${esc(o.di)}</div></div></div>`).join('');
  $('#lista').querySelectorAll('.item').forEach((el) => (el.onclick = () => { mostrar(hay[+el.dataset.i]); window.scrollTo(0, 0); }));
}
$('#btnBuscar').onclick = buscar; $('#q').addEventListener('keydown', (e) => { if (e.key === 'Enter') buscar(); });

const gmaps = (la, lo) => `https://www.google.com/maps?q=${la},${lo}`;
let UMBRAL = 100;
function mostrar(o) {
  const tieneC = enZona(o.la, o.lo), tieneG = o.ga != null && o.go != null;
  const d = o.d != null ? o.d : (tieneC && tieneG ? haversine(o.la, o.lo, o.ga, o.go) : null);
  let al = '';
  if (!tieneG) al = '<div class="warn">Este medidor no aparece en el geoportal: no hay coordenada para comparar.</div>';
  else if (!tieneC) al = '<div class="warn">El catastro no tiene una coordenada válida para este medidor (vacía o fuera de Quito).</div>';
  else if (d > UMBRAL) al = `<div class="alerta">⚠ <b>Ubicación dudosa:</b> el catastro y el geoportal están a <b>${mtxt(d)}</b> uno del otro (límite ${UMBRAL} m).</div>`;
  else al = `<div class="ok">✔ Dentro del límite: el catastro y el geoportal están a ${mtxt(d)} (límite ${UMBRAL} m).</div>`;
  const pr = tieneG ? [o.ga, o.go] : tieneC ? [o.la, o.lo] : null;
  $('#res').innerHTML = `<div class="card">${al}
   <div class="kv"><b>Medidor</b><span>${esc(o.m) || '—'}</span><b>Cuenta contrato</b><span>${esc(o.c) || '—'}</span><b>CUEN</b><span>${esc(o.u) || '—'}</span><b>Dirección</b><span>${esc(o.di) || '—'}</span><b>Parroquia</b><span>${esc(o.pa) || '—'}${o.ca ? ' · ' + esc(o.ca) : ''}</span><b>MRU</b><span>${esc(o.mr) || '—'}</span>
   <b>Coordenada geoportal</b><span>${tieneG ? o.ga.toFixed(6) + ', ' + o.go.toFixed(6) : '—'}</span><b>Coordenada catastro</b><span>${tieneC ? o.la.toFixed(6) + ', ' + o.lo.toFixed(6) : o.la != null ? o.la.toFixed(6) + ', ' + o.lo.toFixed(6) + ' (fuera de Quito)' : '—'}</span><b>Diferencia</b><span>${mtxt(d)}</span><b>Deuda</b><span id="deudaTxt">—</span></div>
   <div class="btnRow">${pr ? `<a class="btn primary" target="_blank" rel="noopener" href="${gmaps(pr[0], pr[1])}">🧭 Ir en Google Maps</a>` : ''}<button id="btnDeuda" class="btn">💲 Consultar deuda</button></div>
   <div id="map"></div><p class="small muted" id="mapLey">🔵 catastro · 🔴 geoportal</p></div>`;
  $('#btnDeuda').onclick = () => deuda(o); pintaDeudaPrevia(o);
  dibujarMapa(o, tieneC, tieneG);
}

/* ---------- Deuda ---------- */
async function pintaDeudaPrevia(o) { const v = await kvGet('deuda|' + o.c); if (v && $('#deudaTxt')) $('#deudaTxt').textContent = `$ ${v.valor} (anotada el ${new Date(v.fecha).toLocaleDateString('es')})`; }
async function deuda(o) {
  const v = await kvGet('deuda|' + o.c);
  aviso(`<h3 style="margin-top:0">Deuda · cuenta ${esc(o.c)}</h3>
   <p class="small">La consulta de la EEQ necesita internet. Abre la página, consulta con el número de cuenta y anota aquí el valor para dejarlo guardado.</p>
   ${v ? `<p>Última deuda anotada: <b>$ ${esc(v.valor)}</b> (${new Date(v.fecha).toLocaleDateString('es')})</p>` : ''}
   <button class="btn" id="bCopia">Copiar cuenta contrato</button>
   <a class="btn" target="_blank" rel="noopener" href="https://nodejs.eeq.com.ec/consultafacturas">Abrir consulta de la EEQ</a>
   <label class="small" style="margin-top:8px">Valor de la deuda ($)<input id="dVal" inputmode="decimal" placeholder="Ej: 35.80 (0 si no debe)"></label>
   <button class="btn primary" id="bGuarda">Guardar valor</button>`);
  $('#bCopia').onclick = async () => { try { await navigator.clipboard.writeText(o.c); $('#bCopia').textContent = '✔ Copiada'; } catch (_) { $('#bCopia').textContent = o.c; } };
  $('#bGuarda').onclick = async () => { const val = $('#dVal').value.trim().replace(',', '.'); if (!/^\d+(\.\d+)?$/.test(val)) { $('#dVal').focus(); return; } await kvPut('deuda|' + o.c, { valor: val, fecha: Date.now() }); $('#dlg').hidden = true; pintaDeudaPrevia(o); };
}

/* ---------- Mapa ---------- */
let MAP = null, capa = null, base = null, calles = null, minorCells = null, minorOn = new Map(), roadsMajor = null; const CELL = 0.02;
function decodeRoads(arr) { return (arr || []).map((w) => { let la = w[0], lo = w[1]; const pts = [[la / 1e5, lo / 1e5]]; for (let i = 2; i < w.length; i += 2) { la += w[i]; lo += w[i + 1]; pts.push([la / 1e5, lo / 1e5]); } return pts; }); }
async function cargarCalles() {
  try {
    const r = await fetch('calles.json'); if (!r.ok) return; const d = await r.json();
    const rr = L.canvas({ pane: 'calles', padding: 0.3 }); const mayor = decodeRoads(d.major), menor = decodeRoads(d.minor);
    roadsMajor = mayor.length ? L.polyline(mayor, { renderer: rr, color: '#8a9ba5', weight: 3, interactive: false, smoothFactor: 1.5 }) : null;
    minorCells = new Map(); for (const p of menor) { const k = Math.floor(p[0][0] / CELL) + ',' + Math.floor(p[0][1] / CELL); if (!minorCells.has(k)) minorCells.set(k, []); minorCells.get(k).push(p); } minorCells.renderer = rr;
    ajustarCalles();
  } catch (_) {}
}
function ajustarCalles() {
  if (!MAP) return; const z = MAP.getZoom(); if (roadsMajor && !MAP.hasLayer(roadsMajor)) roadsMajor.addTo(MAP); if (!minorCells) return;
  if (z < 14) { minorOn.forEach((l) => MAP.removeLayer(l)); minorOn.clear(); return; }
  const b = MAP.getBounds().pad(0.4), want = new Set();
  for (let i = Math.floor(b.getSouth() / CELL); i <= Math.floor(b.getNorth() / CELL); i++) for (let j = Math.floor(b.getWest() / CELL); j <= Math.floor(b.getEast() / CELL); j++) { const k = i + ',' + j; if (minorCells.has(k)) want.add(k); }
  minorOn.forEach((l, k) => { if (!want.has(k)) { MAP.removeLayer(l); minorOn.delete(k); } });
  want.forEach((k) => { if (!minorOn.has(k)) minorOn.set(k, L.polyline(minorCells.get(k), { renderer: minorCells.renderer, color: '#b9c5cb', weight: 1.6, interactive: false, smoothFactor: 2 }).addTo(MAP)); });
}
function dibujarMapa(o, tieneC, tieneG) {
  if (typeof L === 'undefined') { $('#map').textContent = 'No se pudo cargar el mapa.'; return; }
  if (MAP) { MAP.remove(); MAP = null; minorOn = new Map(); roadsMajor = null; minorCells = null; }
  MAP = L.map('map', { zoomControl: true, preferCanvas: true, zoomSnap: 0.5, minZoom: 10, maxZoom: 19, attributionControl: false });
  MAP.createPane('calles').style.zIndex = 350;
  L.control.attribution({ prefix: false }).addAttribution('Calles © colaboradores de OpenStreetMap').addTo(MAP); L.control.scale({ imperial: false }).addTo(MAP);
  if (navigator.onLine) { base = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, opacity: 0.9 }).addTo(MAP); }
  const pts = [];
  if (tieneC) { L.circleMarker([o.la, o.lo], { radius: 9, color: '#fff', weight: 2, fillColor: '#1976d2', fillOpacity: 1 }).addTo(MAP).bindTooltip('Catastro'); pts.push([o.la, o.lo]); }
  if (tieneG) { L.circleMarker([o.ga, o.go], { radius: 9, color: '#fff', weight: 2, fillColor: '#c0392b', fillOpacity: 1 }).addTo(MAP).bindTooltip('Geoportal'); pts.push([o.ga, o.go]); }
  if (pts.length === 2) L.polyline(pts, { color: '#c0392b', weight: 2, dashArray: '6 6' }).addTo(MAP);
  if (pts.length === 2 && haversine(pts[0][0], pts[0][1], pts[1][0], pts[1][1]) > 15) MAP.fitBounds(pts, { padding: [40, 40], maxZoom: 18 }); else if (pts.length) MAP.setView(pts[0], 18); else MAP.setView([-0.15, -78.49], 11);
  MAP.on('zoomend moveend', ajustarCalles); cargarCalles();
  setTimeout(() => MAP && MAP.invalidateSize(), 80);
}

/* ---------- Alertas ---------- */
async function alertas(csv) {
  UMBRAL = Math.max(50, parseInt($('#umbral').value, 10) || 100); $('#umbral').value = UMBRAL; await kvPut('umbral', UMBRAL);
  if (!IDX) { $('#alInfo').textContent = 'Primero carga la base en la pestaña Datos.'; return; }
  const filtro = $('#fAl').value.trim().toUpperCase(); const filas = []; let total = 0; const max = csv ? Infinity : 150; let fin = false;
  for (let i = 0; i * BLK < IDX.nA && !fin; i++) {
    const t = await stGet('a', i); if (!t) break;
    for (const l of t.split('\n')) { const o = parseLinea(l); if (!o) continue; if (o.d < UMBRAL) { fin = true; break; } if (!filtro || (o.mr || '').toUpperCase().includes(filtro) || (o.pa || '').toUpperCase().includes(filtro)) { total++; if (filas.length < max) filas.push(o); } }
  }
  $('#alInfo').textContent = `${total.toLocaleString('es')} medidores con diferencia mayor a ${UMBRAL} m` + (filtro ? ' (con el filtro)' : '') + '.';
  if (csv) {
    const H = ['Medidor', 'Cuenta contrato', 'CUEN', 'Dirección', 'Parroquia', 'MRU', 'Lat catastro', 'Lon catastro', 'Lat geoportal', 'Lon geoportal', 'Diferencia (m)', 'Google Maps'];
    const q = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
    const txt = '\ufeff' + [H.map(q).join(';')].concat(filas.map((o) => [o.m, o.c, o.u, o.di, o.pa, o.mr, o.la, o.lo, o.ga, o.go, Math.round(o.d), gmaps(o.ga, o.go)].map(q).join(';'))).join('\r\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([txt], { type: 'text/csv' })); a.download = `Alertas_distancia_${UMBRAL}m_${new Date().toISOString().slice(0, 10)}.csv`; a.click(); return;
  }
  $('#alLista').innerHTML = filas.map((o, i) => `<div class="item" data-i="${i}"><div><b>Medidor ${esc(o.m)}</b> · cuenta ${esc(o.c)}<div class="small muted">${esc(o.di)}<br>MRU ${esc(o.mr)} · ${esc(o.pa)}</div></div><b style="color:#c0392b;white-space:nowrap">${mtxt(o.d)}</b></div>`).join('') + (total > filas.length ? `<p class="muted small">Se muestran ${filas.length}. Descarga el CSV para ver todos.</p>` : '');
  $('#alLista').querySelectorAll('.item').forEach((el) => (el.onclick = () => { setTab('buscar'); $('#lista').innerHTML = ''; mostrar(filas[+el.dataset.i]); window.scrollTo(0, 0); }));
}
$('#btnAl').onclick = () => alertas(false); $('#btnAlCsv').onclick = () => alertas(true);
$('#umbral').onchange = async () => { UMBRAL = Math.max(50, parseInt($('#umbral').value, 10) || 100); await kvPut('umbral', UMBRAL); };

/* ---------- Pestañas, sin internet, instalación ---------- */
function setTab(t) { document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === t)); $('#tBuscar').hidden = t !== 'buscar'; $('#tAlertas').hidden = t !== 'alertas'; $('#tDatos').hidden = t !== 'datos'; if (t === 'buscar' && MAP) setTimeout(() => MAP.invalidateSize(), 80); }
document.querySelectorAll('.tabs button').forEach((b) => (b.onclick = () => setTab(b.dataset.tab)));
function net() { $('#offChip').hidden = navigator.onLine; } addEventListener('online', net); addEventListener('offline', net);
let ip = null; addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); ip = e; $('#btnInstall').hidden = false; }); $('#btnInstall').onclick = async () => { if (ip) { ip.prompt(); ip = null; $('#btnInstall').hidden = true; } };
(async () => {
  DB = await abrirDB(); net();
  const u = await kvGet('umbral'); if (u) { UMBRAL = u; $('#umbral').value = u; }
  await cargarIdx(); const n = await estadoBase(); if (!n) setTab('datos');
  if ('serviceWorker' in navigator) { try { await navigator.serviceWorker.register('sw.js'); const c = await caches.open('geoportal-eeq-v2'); const ok = !!(await c.match('index.html')) && !!(await c.match('lib/leaflet.js')); $('#offInfo').textContent = ok ? '✔ Listo: la app abre sin internet.' : 'Abre la app una vez con internet para dejarla lista sin conexión.'; } catch (_) { $('#offInfo').textContent = 'No se pudo preparar el modo sin internet.'; } }
})();
