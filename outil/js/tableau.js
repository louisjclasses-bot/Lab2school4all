// Scoville Deck (SD). Conçu par Jeremy Louis, développé avec Claude (Anthropic). Tous droits réservés. Licence à définir.
// Modèle de données du tableau d'adaptations (0.8.0). Fonctions communes à la console, à la scène et à la page de rejeu.
// Un tableau par séance. Une carte = un cadre (« original ») qui contient l'image de la carte, verrouillée.
// Une adaptation = une copie du cadre placée à droite de l'original (versions A, B, C...).
// Aucune dépendance : le code d'Excalidraw n'est utilisé que par les pages (vendor/excalidraw).

export const FRAME_W = 1100;          // largeur d'un cadre (unités de la scène)
export const COL_W = 1300;            // (ancien pas horizontal, conservé pour les anciens journaux)
export const WORK_X = 1200;           // abscisse du cadre de travail d'une adaptation : à droite de la carte de référence
export const ROW_W = 2300;            // largeur d'une rangée : carte de référence puis cadre de travail
export const ROW_GAP = 220;           // espace vertical entre deux cartes
export const IMG_W = 1000;            // largeur de l'image de la carte dans le cadre
export const IMG_X = 50, IMG_Y = 60;  // position de l'image dans le cadre
export const FRAME_MIN_H = 700;
export const ROOM_BELOW = 300;        // place sous la carte pour dessiner (réduite par rapport au spike : sur une console de 650 px de haut, la carte s'affiche ainsi plus grande)
export const LETTERS = ["O", "A", "B", "C", "D", "E", "F", "G"];   // O = original

export const MOTS = { carte: "Carte", original: "original" };          // mots du titre d'un cadre (la console les remplace par les chaînes de la langue)
export const versionLabel = (v, mots = MOTS) => (v === "O" ? mots.original : v);
export const frameTitle = (carteLabel, v, mots = MOTS) => `${mots.carte} ${carteLabel} : ${versionLabel(v, mots)}`;
export const now = () => performance.timeOrigin + performance.now();      // horloge commune aux deux fenêtres, en ms

export function rid() { return Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 6); }
export function rseed() { return Math.floor(Math.random() * 2 ** 31); }

export async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
}

// Métadonnées d'un cadre, stockées dans l'élément lui-même (donc dans l'export JSON et dans le presse-papiers).
// Les cadres « de référence » (copie verrouillée de la carte placée à gauche de chaque adaptation) portent sd.ref et ne comptent pas comme versions.
export const meta = el => (el && el.type === "frame" && el.customData && el.customData.sd && !el.customData.sd.ref ? el.customData.sd : null);
// Carte, version et rôle d'un élément quelconque (cadre de travail, cadre de référence ou contenu d'un cadre) ; null s'il n'appartient à aucune carte.
export function sdOf(el, byId) {
  const own = el && el.customData && el.customData.sd; if (own && own.carte) return own;
  const f = el && el.frameId && byId && byId.get(el.frameId); return (f && f.customData && f.customData.sd) || null;
}
// Une rangée par version, empilées : O, A, B... ; le bloc d'une carte réserve la place de toutes les rangées possibles.
export const rowY = (card, v) => card.y + Math.max(0, LETTERS.indexOf(v)) * (card.h + ROW_GAP);
export const blocHeight = (h, adaptationsMax) => (1 + adaptationsMax) * (h + ROW_GAP);

export function frameHeight(imgH) { return Math.max(FRAME_MIN_H, imgH + IMG_Y + ROOM_BELOW); }

// Élément brut : restoreElements() complète les champs absents (valeurs par défaut d'Excalidraw).
export function rawFrame({ id, x, y, w, h, carte, version, label, mots, locked = true, ref = false }) {
  return { id, type: "frame", x, y, width: w, height: h, name: frameTitle(label, ref ? "O" : version, mots), locked,   // verrouillé : l'original et ses copies de référence ne bougent pas ; le cadre de travail d'une adaptation se déplace
    customData: { sd: { carte, version, label, ...(ref ? { ref: true } : {}) } } };
}
export function rawImage({ id, frameId, fileId, x, y, w, h }) {
  return { id, type: "image", x, y, width: w, height: h, fileId, status: "saved", scale: [1, 1], crop: null,
    frameId, locked: true };
}

// Copie d'éléments (duplication d'une adaptation). Les identifiants, groupes, liaisons et conteneurs de texte sont remappés.
export function cloneElements(elements, { dx = 0, dy = 0, frameId = null, deFrameId = null } = {}) {          // deFrameId : seuls les éléments de ce cadre vont dans le nouveau cadre, les autres restent hors cadre
  const idMap = new Map(), groupMap = new Map();
  for (const e of elements) idMap.set(e.id, rid());
  const g = id => { if (!groupMap.has(id)) groupMap.set(id, rid()); return groupMap.get(id); };
  const bind = b => (b && idMap.has(b.elementId) ? { ...b, elementId: idMap.get(b.elementId) } : null);
  return elements.map(e => {
    const c = JSON.parse(JSON.stringify(e));
    c.id = idMap.get(e.id); c.x += dx; c.y += dy; c.seed = rseed(); c.version = 1; c.versionNonce = rseed(); c.updated = Date.now();
    c.index = null;                                              // recalculé par Excalidraw (indices fractionnaires)
    if (frameId) c.frameId = !deFrameId || e.frameId === deFrameId ? frameId : null;
    c.groupIds = (e.groupIds || []).map(g);
    c.boundElements = e.boundElements ? e.boundElements.filter(b => idMap.has(b.id)).map(b => ({ ...b, id: idMap.get(b.id) })) : null;
    if (e.containerId) c.containerId = idMap.has(e.containerId) ? idMap.get(e.containerId) : null;
    if ("startBinding" in e) c.startBinding = bind(e.startBinding);
    if ("endBinding" in e) c.endBinding = bind(e.endBinding);
    return c;
  });
}

// Descripteurs de cartes : { id, label, fileId, natW, natH, y, h }
export function layoutNextRow(cards) {
  if (!cards.length) return 0;
  const last = cards[cards.length - 1];
  return last.y + (last.bloc || last.h) + ROW_GAP;
}

// Fichier de l'image de la carte dans les « files » d'Excalidraw.
export function fileRecord(fileId, dataURL, mimeType) {
  return { id: fileId, mimeType, dataURL, created: Date.now() };
}

export async function blobToDataURL(blob) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });
}
export function imageSize(dataURL) {
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res({ w: i.naturalWidth, h: i.naturalHeight }); i.onerror = rej; i.src = dataURL; });
}

// Appartenance d'un élément à une carte : via le cadre (frameId) ou, pour un cadre, via ses métadonnées.
export function cardOfElement(el, framesById) {
  const m = meta(el) || (el.frameId && meta(framesById.get(el.frameId)));
  return m ? m.carte : null;
}

// ---------- Journal par geste : différences, rejeu, chaîne de hachage, exports CSV ----------
// Un événement « tableau_geste » décrit ce qu'un geste a changé dans UN cadre : des opérations par élément.
//   { id, op: "c", el }            élément créé (état canonique complet)
//   { id, op: "m", d, del? }       élément modifié : seulement les propriétés qui changent (del : propriétés retirées)
//   { id, op: "s" }                élément retiré de la scène (cas rare : Excalidraw marque d'abord isDeleted)
// L'état « canonique » d'un élément ignore les champs qui changent à chaque modification sans porter d'information : version, versionNonce, updated.
export const VOLATILES = ["version", "versionNonce", "updated"];
export function canon(el) {
  const o = {};
  for (const k of Object.keys(el).sort()) if (!VOLATILES.includes(k)) o[k] = el[k];
  return JSON.parse(JSON.stringify(o));
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export function diffElement(prev, cur) {                    // prev, cur : états canoniques
  const d = {}, del = [];
  for (const k of Object.keys(cur)) if (!(k in prev) || !same(prev[k], cur[k])) d[k] = cur[k];
  for (const k of Object.keys(prev)) if (!(k in cur)) del.push(k);
  return { d, del };
}
export function applyOps(map, ops) {                        // map : id -> état canonique ; modifie map
  for (const op of ops) {
    if (op.op === "c") map.set(op.id, JSON.parse(JSON.stringify(op.el)));
    else if (op.op === "m") { const e = map.get(op.id); Object.assign(e, JSON.parse(JSON.stringify(op.d))); for (const k of op.del || []) delete e[k]; }
    else if (op.op === "s") map.delete(op.id);
  }
}
export function rejouer(events, upTo = Infinity) {          // état reconstruit à partir du seul journal
  const map = new Map(), cartes = [];
  for (const ev of events) {
    if (ev.seq > upTo) break;
    if (ev.type === "tableau_geste") applyOps(map, ev.ops);
    else if (ev.type === "tableau_carte_ajoutee") cartes.push(ev);
  }
  return { elements: map, cartes };
}
// Empreinte de l'état d'un cadre : éléments non supprimés du cadre (et le cadre), triés par identifiant.
export function etatCadre(map, frameId) {
  return JSON.stringify([...map.values()].filter(e => !e.isDeleted && (e.id === frameId || e.frameId === frameId)).sort((a, b) => (a.id < b.id ? -1 : 1)));
}
// Chaîne de hachage : h = SHA-256(h précédent + événement sans h). Toute modification d'un événement casse la chaîne à partir de lui.
export async function chainer(prev, ev) {
  const { h, ...rest } = ev; return sha256Hex(prev + JSON.stringify(rest));
}
export async function verifierChaine(events) {              // retourne l'indice du premier événement incohérent, ou -1
  let prev = "";
  for (let i = 0; i < events.length; i++) { const h = await chainer(prev, events[i]); if (h !== events[i].h) return i; prev = h; }
  return -1;
}
export const toJsonl = events => events.map(e => JSON.stringify(e)).join("\n") + "\n";
export const fromJsonl = txt => txt.split("\n").filter(Boolean).map(l => JSON.parse(l));

const csvCell = v => { const s = v === null || v === undefined ? "" : String(v); return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
const csv = (cols, rows) => [cols.join(","), ...rows.map(r => cols.map(c => csvCell(r[c])).join(","))].join("\n") + "\n";
// gestes.csv : une ligne par geste (analyse des durées, des outils, des types d'entrée)
export function gestesCsv(events) {
  const rows = events.filter(e => e.type === "tableau_geste").map(e => {
    const crees = e.ops.filter(o => o.op === "c"), types = {};
    for (const o of crees) types[o.el.type] = (types[o.el.type] || 0) + 1;
    return { seq: e.seq, t_iso: e.t, t_ms: e.t_ms, duree_ms: e.duree_ms, carte: e.carte, version: e.version, entree: e.entree, outil: e.outil, action: e.action,
      nb_crees: crees.length, nb_modifies: e.ops.filter(o => o.op === "m" && !(o.d && o.d.isDeleted === true && Object.keys(o.d).length === 1)).length,
      nb_supprimes: e.ops.filter(o => (o.op === "m" && o.d && o.d.isDeleted === true) || o.op === "s").length,
      types_crees: Object.entries(types).map(([k, v]) => `${k}:${v}`).join(" "), nb_elements_cadre_apres: e.n_elements, sha256_cadre: e.sha256_cadre };
  });
  return csv(["seq", "t_iso", "t_ms", "duree_ms", "carte", "version", "entree", "outil", "action", "nb_crees", "nb_modifies", "nb_supprimes", "types_crees", "nb_elements_cadre_apres", "sha256_cadre"], rows);
}
// elements.csv : état final de chaque élément dessiné, reconstruit par REJEU du journal (coordonnées relatives au cadre)
export function elementsCsv(events) {
  const { elements } = rejouer(events), cadres = new Map(), creeA = new Map(), modifA = new Map();
  for (const e of elements.values()) if (e.type === "frame") cadres.set(e.id, e);
  for (const ev of events) if (ev.type === "tableau_geste") for (const o of ev.ops) { if (o.op === "c") creeA.set(o.id, ev.seq); modifA.set(o.id, ev.seq); }
  const rows = [];
  for (const e of elements.values()) {
    if (e.type === "frame" || e.type === "image") continue;
    const f = cadres.get(e.frameId), m = f && meta(f);
    rows.push({ carte: m ? m.carte : "", carte_numero: m ? m.label : "", version: m ? m.version : "", id: e.id, type: e.type, x_rel: f ? Math.round((e.x - f.x) * 10) / 10 : e.x, y_rel: f ? Math.round((e.y - f.y) * 10) / 10 : e.y,
      largeur: Math.round(e.width * 10) / 10, hauteur: Math.round(e.height * 10) / 10, couleur_trait: e.strokeColor, couleur_fond: e.backgroundColor, epaisseur: e.strokeWidth,
      opacite: e.opacity, texte: e.type === "text" ? e.text : "", cree_a_seq: creeA.get(e.id), derniere_modif_seq: modifA.get(e.id), supprime: e.isDeleted ? 1 : 0 });
  }
  return csv(["carte", "carte_numero", "version", "id", "type", "x_rel", "y_rel", "largeur", "hauteur", "couleur_trait", "couleur_fond", "epaisseur", "opacite", "texte", "cree_a_seq", "derniere_modif_seq", "supprime"], rows);
}

// Styles de dessin proposés par configuration (profil, champ tableau.style). « defaut » : le trait de dessin à main levée d'Excalidraw ; « net » : trait sans tremblé, angles vifs.
// Dans les deux cas : trait épais, police Arimo seule (les autres familles ne sont pas livrées), fond blanc. Proposition non étayée, à essayer par Jeremy.
export const STYLES = ["defaut", "net"];
export function appStateInitial(style, fontFamily) {
  const net = style === "net";
  return { viewBackgroundColor: "#ffffff", currentItemStrokeWidth: 4, currentItemRoughness: net ? 0 : 1, currentItemRoundness: net ? "sharp" : "round", currentItemFillStyle: "solid",
    currentItemFontFamily: fontFamily, currentItemFontSize: 28, currentItemStrokeColor: "#1e1e1e", currentItemBackgroundColor: "transparent", currentItemStrokeStyle: "solid", currentItemOpacity: 100 };
}
// Empreinte du journal : tête de la chaîne (dernier h) et nombre d'événements, pour le point consigné dans le journal de séance.
export const tete = events => ({ n: events.length, h: events.length ? events[events.length - 1].h : "" });
