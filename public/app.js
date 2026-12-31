'use strict';
/* Comparez & Emménagez (version perso : Où habiter) — carte des communes autour d'un lieu de travail. Tous les calculs de couleur sont ici ; api.php fournit les données. */

const $ = (s, p = document) => p.querySelector(s), $$ = (s, p = document) => [...p.querySelectorAll(s)];
const COULEUR = { vert: '#16a34a', orange: '#f59e0b', rouge: '#dc2626', gris: '#a8a8b5' };
const MAJORATION = 1.3;                                   // heure de pointe sans clé TomTom : hypothèse affichée dans l'interface
const PALIERS = Array.from({ length: 12 }, (_, i) => (i + 1) * 5); // zones en voiture de 5 à 60 min
const MARCHE = 1.3 / 75;                                  // minutes par mètre à vol d'oiseau (4,5 km/h, détours +30 %)
const RARE = .4;                                          // desservi sur moins de 40 % de la journée : jamais en vert
const SERVICES = { courses: 'courses', pain: 'boulangerie', pharmacie: 'pharmacie', medecin: 'médecin', ecole: 'école', poste: 'poste', banque: 'banque ou distributeur', resto: 'café ou restaurant' };
const INVITE = !!window.INVITE; // ouvert par le lien de partage
// Version (config.js) : perso, démo (exemples précalculés, aucun appel extérieur) ou téléchargeable
const OUH = Object.assign({ nom: 'Comparez & Emménagez', titre: null, intro: null, retour: null, annonces: true, partage: false, cleTomtom: false, demo: false, telecharger: '' }, window.OUH);
if (INVITE) Object.assign(OUH, { retour: null, partage: false, cleTomtom: false });
if (OUH.demo) Object.assign(OUH, { annonces: false, partage: false, cleTomtom: false });
// Worker de la carte servi en fichier (CSP stricte possible, sans blob:)
maplibregl.setWorkerUrl(new URL('vendor/maplibre-gl-csp-worker.js', document.currentScript.src).href);
const nf = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

/** Mardi à au moins 7 jours, hors vacances de Noël et d'été : horaires de bus normaux. */
function jourTest() {
  const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + 7);
  for (;;) {
    const j = (d.getMonth() + 1) * 100 + d.getDate();
    if (d.getDay() === 2 && !(j >= 1218 || j <= 104 || (j >= 701 && j <= 903))) break;
    d.setDate(d.getDate() + 1);
  }
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const R = { mode: 'tout', date: jourTest(), pointe: '1', vT: 20, vM: 5, tT: 35, tM: 15, bail: 'louer', type: 'petit', surface: 45,
  budget: { louer: { min: '', max: 700 }, acheter: { min: '', max: 200000 } }, tol: 20, poids: { t: 2, v: 1, p: 1, e: 1 }, relief: true };
let annonces = [], placement = null, popup = null;
let lieu = null, favoris = {}, tomtom = false, communes = [], arrets = [], prix = { loyers: {}, ventes: {} }, choisie = null, tour = 0, tourV = 0, tourT = 0, pret = false;
const etats = {}, zones = new Map();

// ── Données ──
// ── Démo : données d'un exemple précalculé, réglages et favoris dans le navigateur ──
let DEMO = null;
const memoire = {
  lire() { try { return JSON.parse(localStorage.getItem('ou-habiter') || 'null'); } catch { return null; } },
  ecrire(d) { try { localStorage.setItem('ou-habiter', JSON.stringify(d)); } catch { /* navigation privée */ } },
};
function demo(r, p, corps) {
  if (r === 'etat') { if (corps) { memoire.ecrire(corps); return { ok: true }; } return { etat: memoire.lire(), tomtom: false }; }
  if (!DEMO) throw new Error('Exemple non chargé.');
  if (r === 'communes') return { communes: DEMO.communes };
  if (r === 'zone') return { zone: DEMO.zones[Math.min(60, Math.max(5, Math.round(p.min / 5) * 5))] };
  if (r === 'transports') return { arrets: DEMO.arrets };
  if (r === 'services') return { services: DEMO.services };
  if (r === 'prix') return { ...DEMO.prix, erreurs: [] };
  throw new Error('Non disponible dans la démo.');
}
async function exemple(id) {
  const rep = await fetch('exemple.php?' + new URLSearchParams({ id })).catch(() => null);
  const d = await rep?.json().catch(() => null);
  if (!rep?.ok || !d) throw new Error(d?.erreur || 'Exemple indisponible pour le moment.');
  return d;
}
const hauteBande = () => document.body.style.setProperty('--haut', $('#bandeau').offsetHeight + 'px');
addEventListener('resize', () => OUH.demo && hauteBande());
async function choisirExemple(id, voler) {
  DEMO = await exemple(id);
  R.date = DEMO.date;
  const jour = new Date(DEMO.date + 'T12:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  $('#bandeau').innerHTML = `Démo de ${esc(OUH.nom)} : où habiter autour de son travail, villes calculées à l'avance (horaires du ${esc(jour)}). <a href="${esc(OUH.telecharger)}" target="_blank" rel="noopener">Télécharger l'outil</a> pour chercher autour de votre propre lieu.`;
  $('#exemple').value = id; hauteBande();
  const l = { ...DEMO.lieu, exemple: id };
  if (voler) aller(l); else lieu = l;
}

async function api(r, p = {}, corps) {
  if (OUH.demo) return demo(r, p, corps);
  const rep = await fetch('api.php?' + new URLSearchParams({ r, ...p }), corps ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps) } : {}).catch(() => null);
  const d = await rep?.json().catch(() => null);
  if (!d) throw new Error('Le serveur ne répond pas. Rechargez la page (votre session a peut-être expiré).');
  if (d.erreur) throw new Error(d.erreur);
  return d;
}
let attente;
function sauver() {
  clearTimeout(attente);
  attente = setTimeout(() => api('etat', {}, { lieu, reglages: R, favoris }).then(() => etat('Enregistrement', 'ok'), e => etat('Enregistrement', e.message)), 700);
}
function etat(nom, v) {
  etats[nom] = v;
  if (nom === 'Enregistrement' && v === 'ok') delete etats[nom];
  $('#sources').innerHTML = Object.entries(etats).map(([n, x]) => `<li><i class="pt ${x === 'ok' ? 'vert' : x === '…' ? '' : 'rouge'}"></i>${esc(n)} : ${x === 'ok' ? 'à jour' : x === '…' ? 'chargement…' : esc(x)}</li>`).join('');
  const err = Object.entries(etats).filter(([, x]) => x !== 'ok' && x !== '…'), enCours = Object.entries(etats).filter(([, x]) => x === '…').map(([n]) => n.toLowerCase());
  $('#alertes').textContent = err.map(([n, x]) => `${n} : ${x}`).join(' ') + (err.length && enCours.length ? ' ' : '') + (enCours.length ? `Chargement : ${enCours.join(', ')}…` : '');
}
const vraiTrafic = () => tomtom;
const facteur = () => R.pointe === '1' && !vraiTrafic() ? MAJORATION : 1;
/** Zone (MultiPolygon) à moins de « min » minutes sur la route, sans majoration. */
function zone(min) {
  const p = { lat: lieu.lat, lon: lieu.lon, min };
  if (vraiTrafic()) Object.assign(p, { pointe: R.pointe, date: R.date, heure: '18:00' });
  const k = JSON.stringify(p) + vraiTrafic();
  if (!zones.has(k)) { const q = api('zone', p).then(d => d.zone); zones.set(k, q); q.catch(() => zones.delete(k)); }
  return zones.get(k);
}
function dans([x, y], multi) {
  return multi.some(poly => poly.reduce((d, a) => {
    for (let i = 0, j = a.length - 1; i < a.length; j = i++) if ((a[i][1] > y) !== (a[j][1] > y) && x < (a[j][0] - a[i][0]) * (y - a[i][1]) / (a[j][1] - a[i][1]) + a[i][0]) d = !d;
    return d;
  }, false));
}
const metres = (a, b) => 111200 * Math.hypot(a[1] - b[1], (a[0] - b[0]) * Math.cos(a[1] * Math.PI / 180));

async function charger() {
  const t = ++tour, bon = () => t === tour;
  const suivi = async (nom, f) => { etat(nom, '…'); try { await f(); if (bon()) etat(nom, 'ok'); } catch (e) { if (bon()) etat(nom, e.message); } if (bon()) peindre(); };
  communes = []; arrets = []; choisie = null; fermerFiche();
  tourV++; tourT++; for (const n of ['Trajets en voiture', 'Transports en commun', 'Prix', 'Commerces']) delete etats[n]; // chargements du lieu précédent
  carte.getSource('communes').setData(vide);
  await suivi('Communes', async () => {
    const l = (await api('communes', { lat: lieu.lat, lon: lieu.lon })).communes;
    if (!bon()) return;
    communes = l;
    carte.getSource('communes').setData({ type: 'FeatureCollection', features: l.map(c => ({ type: 'Feature', properties: { code: c.code }, geometry: c.g })) });
  });
  if (!bon() || !communes.length) return;
  chargerVoiture(); chargerTransports();
  suivi('Prix', async () => {
    const deps = [...new Set(communes.map(c => c.code.startsWith('97') ? c.code.slice(0, 3) : c.code.slice(0, 2)))].join(',');
    const d = await api('prix', { deps });
    if (!bon()) return;
    prix = d;
    if (d.erreurs.length) throw new Error(d.erreurs.join(' '));
  });
  suivi('Commerces', async () => {
    const liste = communes, { services } = await api('services', { lat: lieu.lat, lon: lieu.lon });
    if (!bon()) return;
    const cadres = liste.map(c => { const p = c.g.coordinates.flat(c.g.type === 'Polygon' ? 1 : 2), x = p.map(q => q[0]), y = p.map(q => q[1]); c.e = {};
      return [c, c.g.type === 'Polygon' ? [c.g.coordinates] : c.g.coordinates, Math.min(...x), Math.max(...x), Math.min(...y), Math.max(...y)]; });
    for (const [type, lat, lon] of services) {
      const k = cadres.find(([, g, x1, x2, y1, y2]) => lon >= x1 && lon <= x2 && lat >= y1 && lat <= y2 && dans([lon, lat], g));
      if (k) k[0].e[type] = (k[0].e[type] || 0) + 1;
    }
  });
}
async function chargerVoiture() {
  if (!communes.length) return;
  const t = ++tourV, liste = communes;
  etat('Trajets en voiture', '…');
  liste.forEach(c => c.v = null);
  try {
    const file = [...PALIERS], res = {};
    await Promise.all([1, 2, 3].map(async () => { for (let m; (m = file.shift());) { res[m] = await zone(m); if (t !== tourV) return; } }));
    if (t !== tourV || liste !== communes) return;
    for (const c of liste) c.v = PALIERS.find(m => dans(c.p, res[m])) ?? Infinity;
    etat('Trajets en voiture', 'ok');
  } catch (e) { if (t === tourV) etat('Trajets en voiture', e.message); }
  if (t === tourV) peindre();
}
async function chargerTransports() {
  if (!communes.length) return;
  const t = ++tourT, liste = communes;
  etat('Transports en commun', '…');
  arrets = []; liste.forEach(c => c.t = null);
  try {
    const d = await api('transports', { lat: lieu.lat, lon: lieu.lon, date: R.date });
    if (t !== tourT || liste !== communes) return;
    arrets = d.arrets;
    for (const c of liste) {
      const o = { min: Infinity, marche: 0, arret: '', rare: false };
      const pied = metres(c.p, [lieu.lon, lieu.lat]) * MARCHE;
      if (pied <= 45) Object.assign(o, { min: pied, arret: 'à pied' });
      for (const [n, lat, lon, a, r, f] of arrets) {
        const m = metres(c.p, [lon, lat]); if (m > 1800) continue; // arrêt à moins de ~30 min à pied du centre
        const marche = m * MARCHE, min = marche + (a === null ? r : r === null ? a : (a + r) / 2), rare = f < RARE;
        if (min + (rare ? 15 : 0) < o.min + (o.rare ? 15 : 0)) Object.assign(o, { min, marche, arret: n, rare }); // à temps proche, l'arrêt le mieux desservi
      }
      c.t = o;
    }
    etat('Transports en commun', 'ok');
  } catch (e) { if (t === tourT) etat('Transports en commun', e.message); }
  if (t === tourT) peindre();
}

// ── Notes ── (null = donnée absente)
const niveau = (x, bon, max) => x <= bon + .5 ? 'vert' : x <= max + .5 ? 'orange' : 'rouge';
const tempsV = c => c.v == null ? null : c.v * facteur();
const tempsT = c => c.t ? c.t.min : null;
function coutM2(c) {
  if (R.bail === 'louer') return prix.loyers[c.code]?.[R.type] ?? null;
  return prix.ventes[c.code]?.[R.type === 'maison' ? 'm' : 'a'] ?? null;
}
const cout = c => { const m = coutM2(c); return m == null ? null : m * (+R.surface || 0); };
const budget = () => { const b = R.budget[R.bail]; return [+b.min || 0, b.max === '' ? Infinity : +b.max]; };
function notes(c) {
  const v = tempsV(c), t = tempsT(c), p = cout(c), [min, max] = budget(), k = R.tol / 100;
  const note = (x, bon, marge) => Math.max(0, Math.min(1, 1 - Math.max(0, x - bon) / (2 * marge)));
  const n = {
    v: v == null ? null : { q: niveau(v, R.vT, R.vT + R.vM), s: note(v, R.vT, R.vM) },
    t: t == null ? null : { q: niveau(t, R.tT, R.tT + R.tM), s: note(t, R.tT, R.tM) },
    p: p == null ? null : { q: p >= min && p <= max ? 'vert' : p >= min * (1 - k) && p <= max * (1 + k) ? 'orange' : 'rouge', s: p <= max ? 1 : note(p / max, 1, k) },
  };
  if (c.e) {
    const e = c.e, nb = Object.keys(e).length;
    n.e = { q: e.courses && e.pain && e.pharmacie && nb >= 6 ? 'vert' : e.courses || e.pain || nb >= 3 ? 'orange' : 'rouge', s: nb / 8 };
  }
  if (c.t?.rare && n.t) { if (n.t.q === 'vert') n.t.q = 'orange'; n.t.s = Math.min(n.t.s, .5); }
  let somme = 0, poids = 0, points = 0, bloque = false;
  for (const q of ['t', 'v', 'p', 'e']) {
    const w = +R.poids[q]; if (!w || !n[q]) continue;
    poids += w; somme += w * n[q].s; points += w * { vert: 1, orange: .5, rouge: 0 }[n[q].q];
    if (w === 2 && n[q].q === 'rouge') bloque = true;
  }
  n.score = poids ? somme / poids : -1;
  n.tout = poids ? { q: bloque ? 'rouge' : points / poids >= .8 ? 'vert' : points / poids >= .4 ? 'orange' : 'rouge' } : null;
  return n;
}
const texteV = c => c.v == null ? 'non calculé' : !isFinite(c.v) ? `plus de ${nf.format(60 * facteur())} min` : `${nf.format((c.v - 5) * facteur())} à ${nf.format(c.v * facteur())} min`;
const texteT = c => { const t = tempsT(c); return t == null ? 'non calculé' : isFinite(t) ? `environ ${nf.format(Math.round(t / 5) * 5 || 5)} min` : 'pas de trajet pratique'; };
const texteP = c => { const p = cout(c); return p == null ? 'prix inconnu' : `environ ${nf.format(R.bail === 'louer' ? Math.round(p / 10) * 10 : Math.round(p / 1000) * 1000)} €${R.bail === 'louer' ? '/mois' : ''}`; };
const texteE = c => c.e ? { vert: 'commune complète', orange: 'le minimum sur place', rouge: 'presque rien sur place' }[c.n.e.q] : 'non calculé';

// ── Carte ──
const vide = { type: 'FeatureCollection', features: [] };
const mobile = () => innerWidth < 820;
const carte = new maplibregl.Map({ container: 'carte', center: [2.6, 46.6], zoom: mobile() ? 4.6 : 5.4, maxPitch: 75, attributionControl: { compact: true },
  style: { version: 8, sources: {}, layers: [{ id: 'fond', type: 'background', paint: { 'background-color': '#eef0ee' } }] } });
const carteChargee = new Promise(ok => carte.once('load', ok)); // attendu plus tard : ne pas rater l'événement
carte.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), mobile() ? 'bottom-right' : 'top-right');
let repere;

async function fond() {
  try {
    const s = await (await fetch('https://tiles.openfreemap.org/styles/positron')).json();
    carte.setStyle(s, { diff: false });
  } catch { etat('Fond de carte', 'OpenFreeMap ne répond pas, les couleurs restent utilisables.'); carte.setStyle(carte.getStyle(), { diff: false }); }
  await new Promise(ok => carte.once('style.load', ok));
}
function couches() {
  const textes = carte.getStyle().layers.find(l => l.type === 'symbol')?.id;
  const q = ['coalesce', ['feature-state', 'c'], COULEUR.gris];
  carte.addSource('relief', { type: 'raster-dem', tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'], encoding: 'terrarium', tileSize: 256, maxzoom: 13, attribution: 'Relief : Terrain Tiles' });
  carte.addSource('ombres', { type: 'raster-dem', tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'], encoding: 'terrarium', tileSize: 256, maxzoom: 13 });
  carte.addSource('communes', { type: 'geojson', data: vide, promoteId: 'code' });
  carte.addSource('zones', { type: 'geojson', data: vide });
  carte.addSource('arrets', { type: 'geojson', data: vide });
  carte.addLayer({ id: 'ombres', type: 'hillshade', source: 'ombres', paint: { 'hillshade-exaggeration': .45, 'hillshade-shadow-color': '#5b6472', 'hillshade-highlight-color': '#fff' } }, textes);
  carte.addLayer({ id: 'communes', type: 'fill', source: 'communes', paint: { 'fill-color': q, 'fill-opacity': .42 } }, textes);
  carte.addLayer({ id: 'zones', type: 'fill', source: 'zones', paint: { 'fill-color': ['get', 'c'], 'fill-opacity': .42 } }, textes);
  carte.addLayer({ id: 'limites', type: 'line', source: 'communes', paint: { 'line-color': '#1e1b3a', 'line-opacity': .22, 'line-width': .7 } }, textes);
  carte.addLayer({ id: 'choisie', type: 'line', source: 'communes', filter: ['==', ['get', 'code'], ''], paint: { 'line-color': '#1e1b3a', 'line-width': 3 } }, textes);
  carte.addSource('annonces', { type: 'geojson', data: vide });
  carte.addLayer({ id: 'arrets', type: 'circle', source: 'arrets', minzoom: 9, paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 1.6, 14, 6], 'circle-stroke-color': '#fff', 'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 10, 0, 14, 1.5] } }, textes);
}
function coucheAnnonces() { // au-dessus de tout, textes compris
  carte.addLayer({ id: 'annonces', type: 'circle', source: 'annonces', paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 5, 13, 9], 'circle-color': ['get', 'c'], 'circle-stroke-color': '#1e1b3a', 'circle-stroke-width': 2.5 } });
}
function relief() {
  carte.setTerrain(R.relief ? { source: 'relief', exaggeration: 1.2 } : null);
  if (carte.getZoom() > 8) carte.easeTo({ pitch: R.relief ? 48 : 0 });
}
function volerVers() {
  repere?.remove();
  const el = document.createElement('div'); el.className = 'repere';
  repere = new maplibregl.Marker({ element: el }).setLngLat([lieu.lon, lieu.lat]).addTo(carte);
  carte.flyTo({ center: [lieu.lon, lieu.lat], zoom: mobile() ? 9.7 : 10.6, pitch: R.relief ? 48 : 0, duration: matchMedia('(prefers-reduced-motion:reduce)').matches ? 0 : 3200 });
}

const cleMode = () => ({ tout: 'tout', transports: 't', voiture: 'v', prix: 'p', commerces: 'e' })[R.mode];
let demande = 0, toutVoir = false;
function peindre() { cancelAnimationFrame(demande); demande = requestAnimationFrame(dessiner); }
function dessiner() {
  if (!pret || !lieu) return;
  const cle = cleMode();
  for (const c of communes) {
    c.n = notes(c);
    carte.setFeatureState({ source: 'communes', id: c.code }, { c: COULEUR[c.n[cle]?.q ?? 'gris'] });
  }
  const V = R.mode === 'voiture', T = R.mode === 'transports';
  carte.setPaintProperty('communes', 'fill-opacity', V ? 0 : T ? .3 : .42);
  carte.setLayoutProperty('zones', 'visibility', V ? 'visible' : 'none');
  carte.setLayoutProperty('arrets', 'visibility', T ? 'visible' : 'none');
  if (V) dessinerZones();
  if (T) {
    carte.getSource('arrets').setData({ type: 'FeatureCollection', features: arrets.map(a => ({ type: 'Feature', properties: { t: Math.max(a[4] === null ? a[3] : a[3] === null ? a[4] : (a[3] + a[4]) / 2, a[5] < RARE ? R.tT + 1 : 0) }, geometry: { type: 'Point', coordinates: [a[2], a[1]] } })) });
    carte.setPaintProperty('arrets', 'circle-color', ['step', ['get', 't'], COULEUR.vert, R.tT + .5, COULEUR.orange, R.tT + R.tM + .5, COULEUR.rouge]);
  }
  peindreAnnonces();
  textes();
}
let tourZ = 0;
async function dessinerZones() {
  const t = ++tourZ, f = facteur(), m = [R.vT, R.vT + R.vM, R.vT + R.vM + 15].map(x => Math.max(1, Math.round(x / f)));
  try {
    const [a, b, c] = await Promise.all(m.map(zone));
    if (t !== tourZ) return;
    const moins = (x, y) => { try { return polygonClipping.difference(x, y); } catch { return x; } };
    carte.getSource('zones').setData({ type: 'FeatureCollection', features: [[a, 'vert'], [moins(b, a), 'orange'], [moins(c, b), 'rouge']].map(([g, q]) => ({ type: 'Feature', properties: { c: COULEUR[q] }, geometry: { type: 'MultiPolygon', coordinates: g } })) });
  } catch (e) { if (t === tourZ) { carte.getSource('zones').setData(vide); etat('Trajets en voiture', e.message); } }
}

// ── Panneau ──
const ligneCommune = c => `<li><button class="com" data-code="${esc(c.code)}"><i class="pt ${c.n?.[cleMode()]?.q ?? ''}"></i><b>${esc(c.nom)}</b><small>${esc([['t', () => 'bus/train ' + texteT(c)], ['v', () => 'voiture ' + texteV(c)], ['p', () => texteP(c)], ['e', () => texteE(c)]].filter(([k]) => +R.poids[k] || k === cleMode()).map(([, f]) => f()).join(' · '))}</small></button></li>`;
function textes() {
  // Liste et compteur : toujours la vue affichée sur la carte
  const k = cleMode(), calcul = Object.values(etats).includes('…');
  const rang = { tout: c => -c.n.score, t: tempsT, v: tempsV, p: cout, e: c => -Object.keys(c.e).length }[k];
  const ordre = { vert: 0, orange: 1 }, top = communes.filter(c => c.n[k] && c.n[k].q !== 'rouge')
    .sort((a, b) => ordre[a.n[k].q] - ordre[b.n[k].q] || rang(a) - rang(b) || b.n.score - a.n.score);
  const verts = top.filter(c => c.n[k].q === 'vert').length, s = verts > 1 ? 's' : '';
  const long = Math.max(8, verts);
  $('#classement').innerHTML = top.slice(0, toutVoir ? long : 8).map(ligneCommune).join('') || `<li class="note">${calcul ? 'Calcul en cours…' : !communes.length ? 'Les communes n\'ont pas pu être chargées.' : 'Aucune commune ne remplit ces critères. Élargissez un temps de trajet ou le budget.'}</li>`;
  $('#tout-voir').hidden = verts <= 8; $('#tout-voir').textContent = toutVoir ? 'Réduire la liste' : `Voir les ${verts} communes vertes`;
  const vue = { tout: 'tous critères', transports: 'transports', voiture: 'voiture', prix: 'prix', commerces: 'commerces' }[R.mode];
  $('#titre-liste').textContent = R.mode === 'tout' ? 'Où regarder en premier' : `Les meilleures : ${vue}`;
  $('#note-liste').textContent = calcul || !communes.length ? '' : `${verts} commune${s} verte${s} sur ${communes.length}, à moins de 45 km. ` + (R.mode === 'voiture' ? 'Une commune compte si sa mairie est dans la zone verte.' : '');
  $('#resume').textContent = calcul ? 'Calcul en cours…' : `${verts} commune${s} au vert : ${vue}`;
  const fav = communes.filter(c => favoris[c.code]);
  $('#bloc-favoris').hidden = !fav.length;
  $('#favoris').innerHTML = fav.map(ligneCommune).join('');
  const [, max] = budget();
  $('#legende').innerHTML = { tout: ['Bien', 'Moyen', 'À éviter'], transports: [`≤ ${R.tT} min`, `≤ ${R.tT + R.tM} min`, 'Plus long'], voiture: [`≤ ${R.vT} min`, `≤ ${R.vT + R.vM} min`, 'Plus long'], prix: ['Dans le budget', `± ${R.tol} %`, 'Hors budget'], commerces: ['Complet', 'Minimum', 'Presque rien'] }[R.mode].map((x, i) => `<span><i class="${['vert', 'orange', 'rouge'][i]}"></i>${x}</span>`).join('');
  $('#note-trafic').textContent = vraiTrafic() ? (R.pointe === '1' ? `Trafic habituel en partant du travail à 18 h, jour testé (TomTom).` : 'Trafic habituel à 14 h, jour testé (TomTom).') : R.pointe === '1' ? 'Estimation : trajet sans bouchons + 30 % partout. Le vrai trafic demande une clé TomTom.' : 'Trajet théorique, sans bouchons (IGN).';
  $('#note-prix').textContent = R.bail === 'louer' ? 'Loyer d\'annonce estimé par commune, charges comprises, logement vide.' : 'Prix médian des ventes réelles de la commune sur environ 5 ans.';
  if (choisie) fiche();
}
function fiche() {
  const c = communes.find(x => x.code === choisie); if (!c) return fermerFiche();
  const el = $('#fiche'), n = c.n;
  const m = coutM2(c), v = prix.ventes[c.code], nb = R.bail === 'acheter' && v ? v[R.type === 'maison' ? 'nm' : 'na'] : null;
  const itin = mode => `https://www.google.com/maps/dir/?${new URLSearchParams({ api: 1, origin: `${c.p[1]},${c.p[0]}`, destination: `${lieu.lat},${lieu.lon}`, travelmode: mode })}`;
  const rangs = [
    ['t', 'Transports en commun', texteT(c), !c.t ? '' : !isFinite(c.t.min) ? 'Aucun arrêt utile à moins de 1,8 km du centre de la commune.' : c.t.arret === 'à pied' ? 'Le plus rapide est d\'y aller à pied.' : `${nf.format(c.t.marche)} min à pied du centre à l'arrêt « ${c.t.arret} », puis ${nf.format(c.t.min - c.t.marche)} min jusqu'à votre travail (trajet, correspondances et marche).${c.t.rare ? ' Attention, peu de passages dans la journée.' : ''}`],
    ['v', 'Voiture', texteV(c), R.pointe === '1' ? 'Heure de pointe' + (vraiTrafic() ? '.' : ', estimation + 30 %.') : 'Hors heure de pointe.'],
    ['p', R.bail === 'louer' ? 'Loyer' : 'Achat', texteP(c), m == null ? 'Pas de donnée publique pour ce type de logement.' : `${nf.format(R.surface)} m² à ${m.toLocaleString('fr-FR', { maximumFractionDigits: R.bail === 'louer' ? 1 : 0 })} €/m².` + (nb != null && nb < 10 ? ` Peu fiable : ${nb} vente${nb > 1 ? 's' : ''} seulement.` : '')],
  ];
  if (c.e) { const a = [], sans = []; for (const [k, t] of Object.entries(SERVICES)) c.e[k] ? a.push(c.e[k] > 1 ? `${t} (${c.e[k]})` : t) : sans.push(t);
    rangs.push(['e', 'Commerces et services', texteE(c), (a.length ? `Sur place : ${a.join(', ')}. ` : '') + (sans.length ? `Non trouvé : ${sans.join(', ')}.` : '')]); }
  const note = $('textarea', el), garde = note && el.dataset.code === c.code && document.activeElement === note;
  if (garde) return; // ne pas interrompre la saisie d'une note
  el.dataset.code = c.code;
  el.innerHTML = `<header><div><h1>${esc(c.nom)}</h1><span class="note">${esc(c.cp)} · ${nf.format(c.pop)} habitants</span></div><button class="fermer" aria-label="Fermer la fiche">✕</button></header>
    <dl>${rangs.map(([k, t, x, d]) => `<div><i class="pt ${n[k]?.q ?? ''}"></i><dt>${t} : ${esc(x)}</dt><dd>${esc(d)}</dd></div>`).join('')}</dl>
    <div class="boutons"><button class="favori" aria-pressed="${!!favoris[c.code]}">${favoris[c.code] ? '★ Dans mes favoris' : '☆ Ajouter aux favoris'}</button>
    <a href="${itin('transit')}" target="_blank" rel="noopener">Itinéraire bus/train</a><a href="${itin('driving')}" target="_blank" rel="noopener">Itinéraire voiture</a></div>
    ${favoris[c.code] ? `<textarea rows="3" maxlength="2000" aria-label="Mes notes" placeholder="Mes notes sur ${esc(c.nom)}">${esc(favoris[c.code].note)}</textarea>` : ''}`;
  el.hidden = false; $('#principal').hidden = true;
}
function choisir(code, voler) {
  choisie = code; carte.setFilter('choisie', ['==', ['get', 'code'], code]);
  document.activeElement?.blur(); fiche(); ouvrir(true); $('#contenu').scrollTop = 0;
  const c = communes.find(x => x.code === code);
  if (voler && c) carte.easeTo({ center: c.p, zoom: Math.max(carte.getZoom(), 11.3), offset: mobile() ? [0, -innerHeight * .2] : [190, 0], duration: 900 });
}
function fermerFiche() {
  choisie = null; $('#fiche').hidden = true; $('#principal').hidden = false;
  if (carte.getLayer('choisie')) carte.setFilter('choisie', ['==', ['get', 'code'], '']);
}
function ouvrir(o) { $('#panneau').classList.toggle('ouvert', o); $('#poignee').setAttribute('aria-expanded', o); }

function champs() {
  $$('[data-poids]').forEach(s => { s.innerHTML ||= '<option value="0">Ignorer</option><option value="1">Compte</option><option value="2">Indispensable</option>'; s.value = R.poids[s.dataset.poids]; });
  $$('[data-r]').forEach(i => {
    const k = i.dataset.r;
    if (i.type === 'checkbox') i.checked = R[k]; else if (i !== document.activeElement || i.type === 'range') i.value = R[k];
    const o = i.type === 'range' && $('output', i.parentNode); if (!o) return;
    const u = i.dataset.u; o.textContent = u === 'plus' ? `${R.tT + R.tM} min` : u === 'marge' ? `+ ${R[k]} min en orange` : R[k] + u;
  });
  $$('[data-budget]').forEach(i => { if (i !== document.activeElement) i.value = R.budget[R.bail][i.dataset.budget]; });
  $$('[data-choix]').forEach(b => b.setAttribute('aria-pressed', R[b.dataset.choix] === b.dataset.v));
  $$('[data-mode]').forEach(b => b.setAttribute('aria-pressed', R.mode === b.dataset.mode));
  $('#cle').open = false; $('#cle summary').textContent = tomtom ? 'Vrai trafic TomTom activé (changer la clé)' : 'Utiliser le vrai trafic (TomTom)';
}
let pause;
function change(k) {
  champs(); peindre(); sauver();
  if (k === 'relief') relief();
  if (k === 'date') { clearTimeout(pause); pause = setTimeout(() => { chargerTransports(); if (vraiTrafic()) chargerVoiture(); }, 900); }
  if (k === 'pointe' && vraiTrafic()) chargerVoiture();
}
$('#panneau').addEventListener('input', e => {
  const i = e.target, k = i.dataset.r;
  if (k) {
    if (i.type !== 'checkbox' && i.value === '') return; // champ en cours de saisie
    R[k] = i.type === 'checkbox' ? i.checked : ['range', 'number'].includes(i.type) ? +i.value : i.value; change(k);
  }
  else if (i.dataset.poids) { R.poids[i.dataset.poids] = +i.value; change(); }
  else if (i.dataset.budget) { R.budget[R.bail][i.dataset.budget] = i.value === '' ? '' : +i.value; change(); }
  else if (i.tagName === 'TEXTAREA' && choisie) { favoris[choisie].note = i.value; sauver(); }
});
document.addEventListener('click', e => {
  if (!e.target.closest('#cherche-commune')) boite(false);
  const b = e.target.closest('button'); if (!b) return;
  if (b.id === 'loupe') return boite($('#boite-commune').hidden);
  if (b.dataset.mode) { R.mode = b.dataset.mode; toutVoir = false; change(); }
  else if (b.id === 'ajout-annonce') formulaire(true);
  else if (b.id === 'annuler-annonce') formulaire(false);
  else if (b.id === 'placer') placer(true);
  else if (b.id === 'annuler-placement') placer(false);
  else if (b.dataset.annonce) montrerAnnonce(b.dataset.annonce, true);
  else if (b.dataset.suppr) { if (confirm('Supprimer cette annonce, pour vous deux ?')) api('annonce', {}, { suppr: b.dataset.suppr }).then(d => { annonces = d.annonces; popup?.remove(); peindreAnnonces(); }, x => alert(x.message)); }
  else if (b.id === 'partager' || b.id === 'supprimer-partage') partager(b.id === 'supprimer-partage');
  else if (b.id === 'tout-voir') { toutVoir = !toutVoir; textes(); }
  else if (b.dataset.choix) { R[b.dataset.choix] = b.dataset.v; change(b.dataset.choix); }
  else if (b.dataset.code) { boite(false); choisir(b.dataset.code, true); }
  else if (b.id === 'poignee') ouvrir(!$('#panneau').classList.contains('ouvert'));
  else if (b.classList.contains('fermer')) fermerFiche();
  else if (b.classList.contains('favori')) { if (favoris[choisie]) { if (favoris[choisie].note && !confirm('Retirer ce favori et sa note ?')) return; delete favoris[choisie]; } else favoris[choisie] = { note: '' }; sauver(); peindre(); }
  else if (b.id === 'garder-cle') api('tomtom', {}, { cle: $('#tomtom').value }).then(d => { tomtom = d.tomtom; $('#tomtom').value = ''; zones.clear(); champs(); chargerVoiture(); peindre(); }, x => alert(x.message));
});

async function partager(supprimer) {
  if (supprimer && !confirm('Supprimer le partage ? Le lien ne fonctionnera plus, et les réglages et favoris de la personne seront effacés.')) return;
  try {
    const { jeton } = await api('partage', {}, { supprimer });
    $('#supprimer-partage').hidden = !jeton;
    if (!jeton) { $('#lien-partage').textContent = 'Partage supprimé.'; return; }
    const url = `${location.origin}/ou-habiter/p/?k=${jeton}`;
    $('#lien-partage').textContent = url;
    if (navigator.share) await navigator.share({ title: OUH.nom, url }).catch(() => {});
    else if (await navigator.clipboard?.writeText(url).then(() => true, () => false)) $('#lien-partage').textContent = 'Lien copié : ' + url;
  } catch (e) { alert(e.message); }
}

// ── Annonces (communes au propriétaire et au lien partagé) ──
const communeDe = a => communes.find(c => c.code === a.code);
const site = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return 'annonce'; } };
const euros = (a) => a.prix ? `${nf.format(a.prix)} €${a.bail === 'louer' ? '/mois' : ''}` : 'prix ?';
/** Écart avec le prix moyen de la commune, en % (négatif = moins cher). */
function ecart(a) {
  if (!a.prix || !a.surface) return null;
  const ref = a.bail === 'louer' ? prix.loyers[a.code]?.[a.type === 'maison' ? 'maison' : a.surface <= 45 ? 'petit' : 'grand'] : prix.ventes[a.code]?.[a.type === 'maison' ? 'm' : 'a'];
  return ref ? Math.round((a.prix / a.surface / ref - 1) * 100) : null;
}
function texteEcart(a) {
  const e = ecart(a); if (e == null) return '';
  return Math.abs(e) < 5 ? 'Dans la moyenne de la commune.' : e < 0 ? `<span class="bon">${-e} % moins cher</span> que la moyenne de la commune.` : `<span class="cher">${e} % plus cher</span> que la moyenne de la commune.`;
}
function peindreAnnonces() {
  if (!pret) return;
  const k = cleMode();
  carte.getSource('annonces').setData({ type: 'FeatureCollection', features: annonces.map(a => ({ type: 'Feature', properties: { id: a.id, c: COULEUR[communeDe(a)?.n?.[k]?.q ?? 'gris'] }, geometry: { type: 'Point', coordinates: [a.lon, a.lat] } })) });
  const rang = a => communeDe(a)?.n?.score ?? -2;
  $('#annonces').innerHTML = [...annonces].sort((a, b) => rang(b) - rang(a)).map(a => `<li><button class="com" data-annonce="${esc(a.id)}"><i class="pt ${communeDe(a)?.n?.[k]?.q ?? ''}"></i><b>${esc(a.nom || site(a.url))} · ${esc(euros(a))}${a.surface ? ` · ${a.surface} m²` : ''}</b><small>${esc(site(a.url))}${a.note ? ' · ' + esc(a.note) : ''}</small></button></li>`).join('') || '<li class="note">Aucune annonce pour l\'instant.</li>';
}
async function chargerAnnonces() { try { annonces = (await api('annonces')).annonces; peindreAnnonces(); } catch (e) { etat('Annonces', e.message); } }
function montrerAnnonce(id, voler) {
  const a = annonces.find(x => x.id === id); if (!a) return;
  const c = communeDe(a), moi = a.par === (INVITE ? 'invite' : 'moi');
  const lignes = c?.n ? [['t', 'Bus/train', texteT(c)], ['v', 'Voiture', texteV(c)], ['e', 'Commerces', texteE(c)]].map(([k, t, x]) => `<i class="pt ${c.n[k]?.q ?? ''}"></i>${t} : ${esc(x)}`).join('<br>') : 'Commune hors de la zone calculée.';
  popup?.remove();
  popup = new maplibregl.Popup({ maxWidth: '290px', offset: 12 }).setLngLat([a.lon, a.lat]).setHTML(`<b>${esc(euros(a))}${a.surface ? ` · ${a.surface} m²` : ''}</b><br><span class="note">${a.type === 'maison' ? 'Maison' : 'Appartement'} · ${esc(a.nom)} · ${esc(site(a.url))}</span>
    ${texteEcart(a) ? `<p>${texteEcart(a)}</p>` : ''}<p>${lignes}</p>${a.note ? `<p>« ${esc(a.note)} »</p>` : ''}
    <p class="note">Ajoutée ${moi ? 'par vous' : 'par l\'autre personne'}${a.le ? ' le ' + new Date(a.le).toLocaleDateString('fr-FR') : ''}.</p>
    <div class="boutons"><a href="${esc(a.url)}" target="_blank" rel="noopener noreferrer">Voir l'annonce</a><button data-suppr="${esc(a.id)}">Supprimer</button></div>`).addTo(carte);
  if (voler) { if (mobile()) ouvrir(false); carte.easeTo({ center: [a.lon, a.lat], zoom: Math.max(carte.getZoom(), 12), offset: [0, mobile() ? 120 : 0], duration: 800 }); }
}
const form = $('#form-annonce');
function formulaire(ouvert) {
  form.hidden = !ouvert; $('#ajout-annonce').hidden = ouvert; placement = null;
  if (!ouvert) return form.reset();
  form.bail.value = R.bail; form.type.value = R.type === 'maison' ? 'maison' : 'appart'; libellePrix();
  $('#liste-communes').innerHTML = [...communes].sort((a, b) => a.nom.localeCompare(b.nom)).map(c => `<option value="${esc(c.nom)} (${esc(c.cp)})">`).join('');
  $('#position-annonce').textContent = 'Le point se place dans la commune. Pour plus de précision : « Placer sur la carte ».';
  form.url.focus();
}
const libellePrix = () => $('#libelle-prix').textContent = form.bail.value === 'louer' ? 'Loyer (€/mois)' : 'Prix (€)';
form.bail.addEventListener('change', libellePrix);
const trouverCommune = v => { v = v.trim().toLowerCase(); return communes.find(c => `${c.nom} (${c.cp})`.toLowerCase() === v) || communes.find(c => c.nom.toLowerCase() === v); };
function placer(oui) { $('#consigne').hidden = !oui; ouvrir(!oui); }
form.addEventListener('submit', async e => {
  e.preventDefault();
  let pos = placement, c = pos ? communes.find(x => dans([pos.lon, pos.lat], x.g.type === 'Polygon' ? [x.g.coordinates] : x.g.coordinates)) : trouverCommune(form.commune.value);
  if (!pos && !c) return alert('Choisissez une commune de la liste, ou placez le logement sur la carte.');
  if (!pos) { const r = () => (Math.random() - .5) * .006; pos = { lat: c.p[1] + r(), lon: c.p[0] + r() }; } // léger écart : plusieurs annonces par commune
  const d = Object.fromEntries(new FormData(form));
  try {
    annonces = (await api('annonce', {}, { ...d, code: c?.code ?? '', nom: c?.nom ?? '', lat: pos.lat, lon: pos.lon })).annonces;
    formulaire(false); peindreAnnonces(); montrerAnnonce(annonces.at(-1).id, true);
  } catch (x) { alert(x.message); }
});
document.addEventListener('visibilitychange', () => { if (!document.hidden && pret && OUH.annonces) chargerAnnonces(); }); // voir les ajouts de l'autre personne

// ── Recherche d'une commune sur la carte ──
const norm = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[-'’]/g, ' ');
function boite(o) {
  $('#boite-commune').hidden = !o; $('#loupe').setAttribute('aria-expanded', o);
  if (o) { $('#nom-commune').value = ''; chercherCommune(); $('#nom-commune').focus(); }
}
function chercherCommune() {
  const q = norm($('#nom-commune').value.trim()), k = cleMode();
  const l = !q ? [] : communes.filter(c => norm(c.nom).includes(q))
    .sort((a, b) => norm(b.nom).startsWith(q) - norm(a.nom).startsWith(q) || a.nom.length - b.nom.length).slice(0, 8);
  $('#resultats-commune').innerHTML = l.map(c => `<li><button class="com" data-code="${esc(c.code)}"><i class="pt ${c.n?.[k]?.q ?? ''}"></i><b>${esc(c.nom)}</b><small>${esc(c.cp)}</small></button></li>`).join('')
    || (q ? `<li class="note">${communes.length ? 'Aucune commune de ce nom à moins de 45 km de votre lieu de travail.' : 'Communes en cours de chargement…'}</li>` : '');
}
$('#nom-commune').addEventListener('input', chercherCommune);
$('#nom-commune').addEventListener('keydown', e => {
  if (e.key === 'Escape') boite(false);
  if (e.key === 'Enter') { e.preventDefault(); $('#resultats-commune button')?.click(); }
});

// ── Recherche d'adresse (IGN) ──
let props = [], rang = -1, delai, dernier = 0;
const menu = $('#propositions'), champ = $('#adresse');
function afficherProps(vide) {
  menu.innerHTML = props.map((p, i) => `<li role="option" data-i="${i}" aria-selected="${i === rang}">${esc(p.nom)}</li>`).join('') || (vide ? `<li aria-disabled="true">${esc(vide)}</li>` : '');
  menu.hidden = !menu.innerHTML; champ.setAttribute('aria-expanded', !menu.hidden);
}
async function chercher() {
  const q = champ.value.trim(), t = ++dernier; rang = -1;
  if (q.length < 3) { props = []; return afficherProps(); }
  try {
    const d = await (await fetch('https://data.geopf.fr/geocodage/search?' + new URLSearchParams({ q, limit: 6, autocomplete: 1 }))).json();
    if (t !== dernier) return;
    props = (d.features || []).map(f => ({ nom: f.properties.label, lon: +f.geometry.coordinates[0].toFixed(4), lat: +f.geometry.coordinates[1].toFixed(4) }));
    afficherProps('Aucune adresse trouvée');
  } catch { if (t === dernier) { props = []; afficherProps('La recherche d\'adresse IGN ne répond pas.'); } }
}
function aller(p) {
  dernier++; clearTimeout(delai); props = []; afficherProps(); lieu = p; champ.value = p.nom; champ.blur();
  document.body.classList.remove('vide'); sauver();
  if (pret) { volerVers(); charger(); }
}
champ.addEventListener('input', () => { clearTimeout(delai); delai = setTimeout(chercher, 300); });
champ.addEventListener('focus', () => champ.select());
champ.addEventListener('keydown', e => {
  if (e.key === 'Escape') { props = []; afficherProps(); }
  if (!props.length || !['ArrowDown', 'ArrowUp'].includes(e.key)) return;
  e.preventDefault(); rang = (rang + (e.key === 'ArrowDown' ? 1 : props.length - (rang < 0 ? 0 : 1))) % props.length; afficherProps();
});
$('#recherche').addEventListener('submit', async e => { e.preventDefault(); clearTimeout(delai); if (!props.length) await chercher(); if (props.length) aller(props[Math.max(0, rang)]); });
menu.addEventListener('mousedown', e => { e.preventDefault(); const l = e.target.closest('[data-i]'); if (l) aller(props[l.dataset.i]); });
champ.addEventListener('blur', () => { menu.hidden = true; champ.setAttribute('aria-expanded', false); if (lieu) champ.value = lieu.nom; });

// ── Démarrage ──
(async () => {
  if (OUH.titre) { document.title = OUH.nom; $('#accueil h1').textContent = OUH.titre; } // nom propre à la version (perso : Où habiter)
  if (OUH.intro) $('#accueil p').textContent = OUH.intro;
  $('.retour').hidden = !OUH.retour; if (OUH.retour) $('.retour').href = OUH.retour;
  $('#cle').hidden = !OUH.cleTomtom; $('#bloc-partage').hidden = !OUH.partage; $('#bloc-annonces').hidden = !OUH.annonces; $('#note-annonces').hidden = !OUH.partage && !INVITE;
  let liste = [];
  if (OUH.demo) {
    document.body.classList.add('demo'); $('#bandeau').hidden = false; $('#adresse').hidden = true; $('#exemple').hidden = false;
    $('[data-r=date]').closest('label').hidden = true;
    $('#bandeau').innerHTML = `Démo de ${esc(OUH.nom)} : où habiter autour de son travail, villes calculées à l'avance. <a href="${esc(OUH.telecharger)}" target="_blank" rel="noopener">Télécharger l'outil</a> pour chercher autour de votre propre lieu.`;
    hauteBande();
    liste = await exemple('liste').catch(() => []);
    $('#exemple').innerHTML = liste.map(x => `<option value="${esc(x.id)}">${esc(x.nom)}</option>`).join('');
    $('#exemple').addEventListener('change', e => choisirExemple(e.target.value, true).catch(x => alert(x.message)));
    if (!liste.length) { $('#accueil p').textContent = 'Les villes d\'exemple sont en cours de calcul : revenez dans quelques minutes.'; $('#recherche').hidden = true; }
  }
  champs();
  const [d] = await Promise.all([api('etat').catch(e => { etat('Réglages', e.message); return {}; }), carteChargee.then(fond)]);
  tomtom = !!d.tomtom; $('#supprimer-partage').hidden = !d.partage;
  if (d.etat) {
    const { reglages: r } = d.etat;
    if (r) { const date = r.date > new Date().toISOString().slice(0, 10) ? r.date : R.date; Object.assign(R, r, { date, poids: { ...R.poids, ...r.poids }, budget: { ...R.budget, ...r.budget } }); }
    favoris = d.etat.favoris && !Array.isArray(d.etat.favoris) ? d.etat.favoris : {};
    lieu = lieu ?? d.etat.lieu;
  }
  if (OUH.demo && liste.length) {
    const id = liste.some(x => x.id === lieu?.exemple) ? lieu.exemple : liste[0].id;
    await choisirExemple(id, false).catch(e => { lieu = null; $('#accueil p').textContent = e.message; $('#recherche').hidden = true; });
  }
  setTimeout(() => $('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show'), 6000); // les crédits restent derrière le bouton « i »
  if (!mobile()) ouvrir(true); // ordinateur : panneau ouvert, repliable
  couches(); pret = true; champs(); relief();
  coucheAnnonces(); if (OUH.annonces) chargerAnnonces();
  carte.on('click', e => {
    if (!$('#consigne').hidden) { // placement d'une annonce
      placement = { lat: +e.lngLat.lat.toFixed(5), lon: +e.lngLat.lng.toFixed(5) };
      const c = communes.find(x => dans([placement.lon, placement.lat], x.g.type === 'Polygon' ? [x.g.coordinates] : x.g.coordinates));
      if (c) form.commune.value = `${c.nom} (${c.cp})`;
      $('#position-annonce').textContent = `Placé sur la carte${c ? ', à ' + c.nom : ''}.`;
      return placer(false);
    }
    const a = carte.queryRenderedFeatures(e.point, { layers: ['annonces'] })[0];
    if (a) return montrerAnnonce(a.properties.id);
    const f = carte.queryRenderedFeatures(e.point, { layers: ['communes'] })[0]; if (f) choisir(f.properties.code); else fermerFiche();
  });
  carte.on('mouseenter', 'annonces', () => carte.getCanvas().style.cursor = 'pointer');
  carte.on('mousemove', 'communes', () => carte.getCanvas().style.cursor = 'pointer');
  carte.on('mouseleave', 'communes', () => carte.getCanvas().style.cursor = '');
  if (lieu) { document.body.classList.remove('vide'); champ.value = lieu.nom; volerVers(); charger(); } else champ.focus();
})();
