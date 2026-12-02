// Scoville Deck (SD). Conçu par Jeremy Louis, développé avec Claude (Anthropic). Tous droits réservés. Licence à définir.
// Tableau d'adaptations, côté console : Excalidraw éditable (vendorisé), un cadre verrouillé par carte, adaptations A, B, C en copies à droite, journal des gestes chaîné
// (SHA-256), écriture au fil de l'eau dans IndexedDB, synchronisation vers la scène en lecture seule. Le modérateur dessine ; le dessin est une donnée secondaire.
// Aucune dépendance autre que le bundle Excalidraw (window.SDExcalidraw) et le modèle (tableau.js).
import { FRAME_W, WORK_X, ROW_W, ROW_GAP, IMG_W, IMG_X, IMG_Y, LETTERS, MOTS, rid, sha256Hex, meta, sdOf, rowY, blocHeight, frameHeight, rawFrame, rawImage, cloneElements, layoutNextRow, fileRecord, blobToDataURL, imageSize,
  canon, diffElement, rejouer, etatCadre, chainer, verifierChaine, toJsonl, gestesCsv, elementsCsv, appStateInitial, tete, frameTitle } from "./tableau.js";
import { chargerExcalidraw, empreinteVendor, EXCALIDRAW_VERSION } from "./tableau_vendor.js";

// Touches d'Excalidraw qui ouvrent des outils masqués (laser, image) ou la palette de commandes : bloquées (aucune option d'Excalidraw ne le permet). P appartient à SD (carte à problème) : le tracé libre se choisit par 7 ou X.
const BLOQUEES = new Set(["k", "9"]);
// Règle des touches : les raccourcis d'Excalidraw (1 sélection, 2 rectangle, 4 ellipse, 5 flèche, 6 ligne, 8 texte, 0 gomme, V, R, O, A, L, T, E, H) marchent dès que la souris est sur le dessin
// (le dessin prend alors le focus clavier) ; ailleurs ce sont les touches de SD (1 à 3, R). N (carte suivante), M (repère) et P (carte à problème) restent à SD partout : Excalidraw ne s'en sert pas ou elles ouvrent un outil masqué.
const SD_TOUCHES = new Set(["n", "m", "p"]);
const STORE_V = 1;

export class TableauConsole {
  // opts : sid, host (élément permanent), send (liaison scène), cards (id -> { numero, png: { url, sha256, w, h } } ou null), mots, style, gesteMs, adaptationsMax, onChange, onJournal, onNav
  constructor(opts) {
    Object.assign(this, { gesteMs: 80, adaptationsMax: 3, style: "defaut", mots: MOTS, onChange() {}, onJournal() {}, onAlerte() {}, onSdKey: null, pointeur: true, memoire: false, langue: "fr-FR" }, opts);
    this.EX = null; this.API = null; this.ready = null;
    this.cards = [];                              // { id, numero, fileId, natW, natH, imgW, imgH, mime, y, h }
    this.cur = { card: null, version: "O" };
    this.sent = new Map(); this.sentFiles = new Set(); this.seq = 0; this.syncTimer = null; this.pendingCause = null; this.t0 = 0;
    this.journal = { events: [], prevHash: "", seq: 0, tZero: performance.now(), queue: Promise.resolve(), degrade: null, reprise: { etat: "aucune" } };
    this.logged = new Map(); this.loggedVer = new Map();
    this.input = { down: false, tDown: 0, tUp: 0, pointerType: null, tool: null, action: "programme", source: "programme" };
    this.flushTimer = null; this.editing = false; this.db = null; this.vendorSha = null; this.started = false;
  }
  // ---------- Démarrage : Excalidraw, base locale, journal (neuf ou repris) ----------
  start(restoreEvents = null) {
    if (this.ready) return this.ready;
    this.ready = (async () => {
      this.EX = await chargerExcalidraw();
      this.vendorSha = await empreinteVendor(sha256Hex);
      await this._openDb();
      await this._mount();
      this._listeners();
      let existants = []; if (this.db) { try { existants = await this._idbAll("events"); } catch (e) { this._degrade(e); } }
      const choisis = bestChain(existants, restoreEvents);
      if (choisis.length > 1) await this._reprendre(choisis); else await this._neuf();
      this.started = true; this.onChange();
    })();
    this.ready.catch(e => { this.journal.degrade = this.journal.degrade || String(e && e.message || e); this.onAlerte("erreur", String(e && e.message || e)); this.onChange(); });
    return this.ready;
  }
  async _mount() {
    const EX = this.EX, h = EX.React.createElement, FONT = EX.FONT_FAMILY["Liberation Sans"] || EX.FONT_FAMILY.Helvetica;
    const initialData = { elements: [], appState: appStateInitial(this.style, FONT) };
    await new Promise(res => {
      this.root = EX.createRoot(this.host); this.root.render(h(EX.Excalidraw, {
        excalidrawAPI: a => { this.API = a; window.__tableauReady = performance.now(); res(); },
        initialData, langCode: this.langue, theme: "light", onChange: (els, app) => this._onChange(els, app),
        UIOptions: { canvasActions: { loadScene: false, saveToActiveFile: false, export: false, saveAsImage: false, clearCanvas: false, changeViewBackgroundColor: false, toggleTheme: false }, tools: { image: false } },
        gridModeEnabled: false, autoFocus: false }));
    });
    // La zone de dessin peut changer de taille après son montage (mise en page de la console) : on la rafraîchit à chaque changement, sinon la carte n'apparaît qu'au premier redimensionnement de la fenêtre.
    if (typeof ResizeObserver === "function") { this.ro = new ResizeObserver(() => { try { this.API.refresh(); } catch (e) { /* sans effet */ } this._fitSonde(); }); this.ro.observe(this.host); }
  }
  // Après l'affichage d'une carte : on rafraîchit une fois la mise en page posée et l'image décodée (images ajoutées en même temps que les éléments).
  _apresMiseEnPage(cardId) { for (const d of [0, 150, 600]) setTimeout(() => { if (!this.API || this.cur.card !== cardId) return; this.attached(); }, d); }
  // ---------- Éléments et cadres ----------
  all() { return this.API.getSceneElementsIncludingDeleted(); }
  live() { return this.all().filter(e => !e.isDeleted); }
  frames() { return this.live().filter(e => e.type === "frame" && meta(e)); }
  framesOf(card) { return this.frames().filter(f => meta(f).carte === card.id).sort((a, b) => a.y - b.y); }
  frameFor(card, v) { return this.framesOf(card).find(f => meta(f).version === v); }
  curCard() { return this.cards.find(c => c.id === this.cur.card) || null; }
  curFrame() { const c = this.curCard(); return c ? this.frameFor(c, this.cur.version) : null; }
  versions() { const c = this.curCard(); return c ? this.framesOf(c).map(f => meta(f).version) : []; }
  // Contenu dessiné d'une version : ce qui est dans son cadre de travail, plus ce qui a été dessiné hors cadre dans sa rangée (le centre de l'élément fait foi).
  contenu(card, v) {
    const y = rowY(card, v), f = this.frameFor(card, v), fid = f && f.id, rf = this.live().find(e => e.type === "frame" && e.customData && e.customData.sd && e.customData.sd.ref && e.customData.sd.carte === card.id && e.customData.sd.version === v), rid_ = rf && rf.id, dedans = e => { const cx = e.x + e.width / 2, cy = e.y + e.height / 2; return cx >= 0 && cx <= ROW_W && cy >= y && cy <= y + card.h; };
    return this.live().filter(e => !(e.customData && e.customData.sd) && ((fid && e.frameId === fid) || (rid_ && e.frameId === rid_) || (!e.frameId && dedans(e))));
  }
  _update(elements, files) {
    Object.assign(this.input, { source: "programme", action: this.pendingCause || "programme", pointerType: null, tool: null, tDown: 0, tUp: 0 });
    if (files && files.length) this.API.addFiles(files);
    this.API.updateScene({ elements, captureUpdate: this.EX.CaptureUpdateAction.IMMEDIATELY });
    if (files && files.length) for (const d of [100, 400, 1200]) setTimeout(() => { try { this.API.refresh(); } catch (e) { /* sans effet */ } }, d);          // l'image se décode après l'ajout : on force un nouveau dessin
  }
  _restored(raw) { return this.EX.restoreElements(raw, null); }
  // Ajoute la carte au tableau (une fois) : image verrouillée dans le cadre « original ».
  ensureCard(id) {          // une seule création par carte, même si plusieurs rendus la demandent en même temps
    const dej = this.cards.find(c => c.id === id); if (dej) return Promise.resolve(dej);
    this.pendingCards = this.pendingCards || new Map();
    if (!this.pendingCards.has(id)) this.pendingCards.set(id, this._addCard(id).finally(() => this.pendingCards.delete(id)));
    return this.pendingCards.get(id);
  }
  async _addCard(id) {
    let card;
    const info = this.cardsInfo(id); if (!info) return null;
    const blob = await (await fetch(info.png.url)).blob(), dataURL = await blobToDataURL(blob), { w: natW, h: natH } = await imageSize(dataURL);
    const imgW = IMG_W, imgH = Math.round(natH * IMG_W / natW), fileId = "f" + info.png.sha256.slice(0, 40);
    card = { id, numero: String(info.numero), fileId, natW, natH, imgW, imgH, mime: blob.type || "image/png", y: layoutNextRow(this.cards), h: frameHeight(imgH), bloc: blocHeight(frameHeight(imgH), this.adaptationsMax), dataURL, sha: info.png.sha256 };
    this.cards.push(card);
    const frameId = "fr-" + rid();
    const els = this._restored([rawImage({ id: "im-" + rid(), frameId, fileId, x: IMG_X, y: card.y + IMG_Y, w: imgW, h: imgH }),
      rawFrame({ id: frameId, x: 0, y: card.y, w: FRAME_W, h: card.h, carte: id, version: "O", label: card.numero, mots: this.mots })]);
    this.pendingCause = "structure";
    const rec = fileRecord(fileId, dataURL, card.mime);
    this._update([...this.all(), ...els], [rec]);
    this.append({ type: "tableau_carte_ajoutee", t: new Date().toISOString(), carte: id, numero: card.numero, file_id: fileId, sha256_image: info.png.sha256, mime: card.mime, largeur_px: natW, hauteur_px: natH, y: card.y, h: card.h, bloc: card.bloc });
    return card;
  }
  // Prochaine lettre libre (A, B, C...) ou null si le plafond de la configuration est atteint.
  _nextLetter(card) {
    const used = new Set(this.framesOf(card).map(f => meta(f).version));
    if (used.size - (used.has("O") ? 1 : 0) >= this.adaptationsMax) return null;
    return LETTERS.find(l => !used.has(l)) || null;
  }
  // Une rangée par version (disposition « côte à côte ») : à gauche la carte de référence, verrouillée (copie de l'original) ; à droite le cadre de travail de l'adaptation, vide,
  // que l'on peut déplacer et redimensionner. Ce qui est dessiné hors du cadre est quand même rattaché à la version courante.
  _rangee(card, v) {
    const y = rowY(card, v), refId = "fr-" + rid(), workId = "fr-" + rid();
    const els = this._restored([rawImage({ id: "im-" + rid(), frameId: refId, fileId: card.fileId, x: IMG_X, y: y + IMG_Y, w: card.imgW, h: card.imgH }),
      rawFrame({ id: refId, x: 0, y, w: FRAME_W, h: card.h, carte: card.id, version: v, label: card.numero, mots: this.mots, ref: true }),
      rawFrame({ id: workId, x: WORK_X, y, w: FRAME_W, h: card.h, carte: card.id, version: v, label: card.numero, mots: this.mots, locked: false })]);
    return { els, workId, y };
  }
  newAdaptation() {
    const card = this.curCard(); if (!card) return { ok: false, raison: "pas_de_carte" };
    const v = this._nextLetter(card); if (!v) return { ok: false, raison: "adaptations_max" };
    const { els } = this._rangee(card, v);
    this.pendingCause = "structure"; this._update([...this.all(), ...els]);
    this.goto(card.id, v); return { ok: true, version: v };
  }
  // Dupliquer l'adaptation courante : nouvelle rangée, avec une copie du contenu du cadre de travail.
  duplicate() {
    const card = this.curCard(), f = this.curFrame(); if (!card || !f || this.cur.version === "O") return { ok: false, raison: "pas_de_carte" };
    const v = this._nextLetter(card); if (!v) return { ok: false, raison: "adaptations_max" };
    const { els, workId, y } = this._rangee(card, v), dy = y - rowY(card, this.cur.version);
    const copies = cloneElements(this.contenu(card, this.cur.version), { dx: 0, dy, frameId: workId, deFrameId: f.id });
    const work = els.find(e => e.id === workId); Object.assign(work, { x: f.x, width: f.width, height: f.height });
    this.pendingCause = "structure"; this._update([...this.all(), ...els, ...copies]);
    this.goto(card.id, v); return { ok: true, version: v };
  }
  // Pour le bilan de l'entraînement : nombre d'adaptations créées et de gestes de dessin faits.
  statsEntrainement() { return { adaptations: this.frames().filter(f => meta(f).version !== "O").length, dessins: this.journal.events.filter(e => e.type === "tableau_geste" && e.action === "geste").length }; }
  // Supprimer l'adaptation courante (rangée entière : carte de référence, cadre de travail et dessin). L'original ne se supprime jamais, et il reste toujours au moins une adaptation :
  // pour repartir de zéro, on en crée une nouvelle puis on supprime l'ancienne. La lettre libérée sera reprise par la prochaine adaptation.
  supprimerAdaptation() {
    const card = this.curCard(), v = this.cur.version; if (!card || v === "O") return { ok: false, raison: "pas_de_carte" };
    const autres = this.versions().filter(x => x !== "O" && x !== v); if (!autres.length) return { ok: false, raison: "adaptation_derniere" };
    const live = this.live(), cadres = live.filter(e => e.type === "frame" && e.customData && e.customData.sd && e.customData.sd.carte === card.id && e.customData.sd.version === v), fids = new Set(cadres.map(e => e.id));
    const ids = new Set([...fids, ...live.filter(e => fids.has(e.frameId)).map(e => e.id), ...this.contenu(card, v).map(e => e.id)]);
    const els = this.all().map(e => ids.has(e.id) ? { ...e, isDeleted: true, version: e.version + 1, versionNonce: Math.floor(Math.random() * 2147483647) } : e);
    this.pendingCause = "structure"; this._update(els);
    this.goto(card.id, autres[0]); return { ok: true, version: v };
  }
  // ---------- Navigation ----------
  // Cadre une zone de la scène en laissant libre la bande du haut où Excalidraw pose sa barre d'outils flottante (elle ne doit jamais masquer la carte).
  _fitSonde(n = 40) {
    if (this._sonde || !this._fitEnAttente) return; this._sonde = setTimeout(() => {
      this._sonde = 0; const r = this._fitEnAttente; if (!r || !this.API) return;
      const a = this.API.getAppState(); if (a.width && a.height) this.fitRect(r); else if (n > 0) this._fitSonde(n - 1);
    }, 100);
  }
  fitRect(r) {
    if (!this.API) return;
    const st = this.API.getAppState(), W = st.width, H = st.height;
    if (!W || !H) { this._fitEnAttente = r; this._fitSonde(); return; }          // zone de dessin pas encore mise en page : le cadrage est refait dès qu'elle a une taille
    this._fitEnAttente = null;
    const top = Math.min(72, H * 0.16), bas = 8, z = Math.max(0.05, Math.min(2, (W * 0.97) / r.w, (H - top - bas) / r.h));
    const y = top + (H - top - bas - r.h * z) / 2, sx = W / (2 * z) - r.x - r.w / 2, sy = y / z - r.y;
    if (![z, sx, sy].every(Number.isFinite)) return;          // jamais de zoom ou de défilement invalide (NaN)
    this.API.updateScene({ appState: { zoom: { value: z }, scrollX: sx, scrollY: sy }, captureUpdate: this.EX.CaptureUpdateAction.NEVER });
  }
  // Rangée de la version courante : carte à gauche, cadre de travail à droite. C'est ce cadrage que la scène reprend (voir _sendVue).
  fit() { const c = this.curCard(); if (c) this.fitRect({ x: 0, y: rowY(c, this.cur.version), w: ROW_W, h: c.h }); }
  // Vue d'ensemble : toutes les rangées de la carte, pour comparer l'original et les adaptations.
  overview() { const c = this.curCard(); if (!c) return; const n = this.versions().length; this.fitRect({ x: 0, y: c.y, w: ROW_W, h: n * c.h + (n - 1) * ROW_GAP }); }
  // La scène montre exactement ce que la console montre : zone visible de la scène (coordonnées de la scène), renvoyée à chaque changement de défilement ou de zoom.
  _sendVue(force = false) {
    if (!this.API) return; const a = this.API.getAppState();
    if (![a.zoom.value, a.scrollX, a.scrollY].every(Number.isFinite)) { this.fit(); return; }          // vue devenue invalide (zoom « NaN % ») : on recadre tout de suite
    if (!a.width || !a.height) return;
    const k = [a.scrollX, a.scrollY, a.zoom.value, a.width, a.height].join("|"); if (!force && k === this.vueKey) return; this.vueKey = k;
    this.send({ k: "tbl", t: "vue", x: -a.scrollX, y: -a.scrollY, w: a.width / a.zoom.value, h: a.height / a.zoom.value });
  }
  goto(cardId, v = "O", { silent = false } = {}) {
    const card = this.cards.find(c => c.id === cardId); if (!card || !this.API) return;
    const changed = this.cur.card !== cardId || this.cur.version !== v;
    this.cur = { card: cardId, version: v };
    this.fit(); this._sendNav(); this._persist("meta", { k: "cur", card: cardId, version: v });
    if (changed && !silent) { this.checkpoint("changement_de_carte"); this.onChange(); }
  }
  // Appelé par la console quand l'étape ou la carte de SD change : le tableau suit la carte courante (version « original » à chaque nouvelle carte).
  async show(cardId) {
    await this.start();
    if (!cardId) return;
    const card = await this.ensureCard(cardId); if (!card) return;
    if (this.cur.card !== cardId) this.goto(cardId, "O"); else if (!this.curFrame()) this.goto(cardId, "O");
    this._apresMiseEnPage(cardId);
  }
  version(v) { const c = this.curCard(); if (c && this.frameFor(c, v)) this.goto(c.id, v); }
  // Pointeur : c'est la scène qui le dessine, quand la souris du modérateur passe sur sa propre fenêtre (partagée avec les participants). La console ne fait que l'autoriser ou l'interdire.
  setPointeur(on) { this.pointeur = !!on; try { this.send({ k: "tbl", t: "ptr_on", on: this.pointeur }); } catch (e) { /* liaison absente */ } }
  _sendNav() { const f = this.curFrame(); this.send({ k: "tbl", t: "nav", carte: this.cur.card, version: this.cur.version, frameId: f ? f.id : null, pointeur: this.pointeur }); }
  // ---------- Synchronisation vers la scène ----------
  _pushSync(full) {
    const els = this.all(), changed = [];
    for (const e of els) if (full || this.sent.get(e.id) !== e.version) { changed.push(e); this.sent.set(e.id, e.version); }
    const files = this.API.getFiles(), newFiles = [];
    for (const id in files) if (full || !this.sentFiles.has(id)) { newFiles.push(files[id]); this.sentFiles.add(id); }
    if (!changed.length && !newFiles.length && !full) return;
    this.send({ k: "tbl", t: "sync", seq: ++this.seq, order: els.map(e => e.id), changed, files: newFiles, full: !!full });
  }
  fullSync() { if (!this.API) return; this.sent.clear(); this.sentFiles.clear(); this._pushSync(true); this._sendNav(); this._sendVue(true); }
  _onChange(_els, appState) {
    if (!this.syncTimer) this.syncTimer = setTimeout(() => { this.syncTimer = null; this._pushSync(false); }, 0);
    this.editing = !!(appState && appState.editingTextElement);
    if (!this.vueRaf) this.vueRaf = requestAnimationFrame(() => { this.vueRaf = 0; this._sendVue(); });
    this._armFlush();
  }
  // ---------- Écouteurs d'entrée (phase de capture : on voit l'entrée avant Excalidraw), limités à ce qui se passe dans le tableau ----------
  _listeners() {
    const host = this.host, inHost = e => e.target && e.target.nodeType === 1 && host.contains(e.target), I = this.input;
    const on = (type, fn) => { addEventListener(type, fn, true); (this.off = this.off || []).push(() => removeEventListener(type, fn, true)); };
    on("pointerdown", e => {
      if (!inHost(e)) return;
      I.down = true; I.tDown = performance.now(); I.tUp = 0; I.pointerType = e.pointerType; I.source = "pointeur"; I.tool = this.API ? this.API.getAppState().activeTool.type : null;
      const b = e.target.closest && e.target.closest('[data-testid="button-undo"],[data-testid="button-redo"]');
      I.action = b ? (b.dataset.testid === "button-undo" ? "annuler" : "retablir") : "geste";
    });
    // Survol : le dessin prend le focus clavier (sans lui Excalidraw ignore ses raccourcis) ; en le quittant le focus est rendu, pour que les touches de SD fonctionnent.
    const conteneur = () => this.host.querySelector(".excalidraw"), saisie = () => /^(TEXTAREA|INPUT|SELECT)$/.test((document.activeElement || {}).tagName || "");
    this.survol = false;
    this.host.addEventListener("pointerenter", () => { this.survol = true; const c = conteneur(); if (c && !saisie() && document.activeElement !== c) c.focus({ preventScroll: true }); });
    this.host.addEventListener("pointerleave", e => { this.survol = false; if (!I.down && !saisie() && this.host.contains(document.activeElement) && e.buttons === 0) document.activeElement.blur(); });
    // Excalidraw peut prendre le focus tout seul (montage, mise à jour) alors que la souris est ailleurs : ses raccourcis (1, 2, 4...) voleraient alors les touches de SD. On le rend aussitôt.
    this.host.addEventListener("focusin", e => { const c = conteneur(); if (e.target === c && !this.survol && !I.down && !saisie()) setTimeout(() => { if (document.activeElement === c && !this.survol) c.blur(); }, 0); });
    const up = () => { if (!I.down) return; I.down = false; I.tUp = performance.now(); this._armFlush(); };
    on("pointerup", up); on("pointercancel", up);
    on("keydown", e => {
      if (!inHost(e)) return;
      const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
      if (!/^(TEXTAREA|INPUT)$/.test(e.target.tagName) && !mod && !e.altKey && !e.shiftKey && SD_TOUCHES.has(k)) { e.preventDefault(); e.stopPropagation(); if (!e.repeat && this.onSdKey) this.onSdKey(e); return; }
      if (!/^(TEXTAREA|INPUT)$/.test(e.target.tagName) && ((!mod && !e.altKey && BLOQUEES.has(k)) || (mod && k === "/"))) { e.preventDefault(); e.stopPropagation(); return; }
      if (/^(TEXTAREA|INPUT)$/.test(e.target.tagName)) return;
      let a = null;
      if (mod && k === "z") a = e.shiftKey ? "retablir" : "annuler"; else if (mod && k === "y") a = "retablir";
      else if (mod && k === "v") a = "coller"; else if (mod && k === "x") a = "couper"; else if (mod && k === "d") a = "dupliquer";
      else if (!mod && (k === "delete" || k === "backspace")) a = "supprimer";
      if (a) { I.action = a; I.source = "clavier"; I.pointerType = null; I.tool = null; I.tDown = I.tUp = performance.now(); }
    });
  }
  // ---------- Journal par geste ----------
  append(ev) {                                         // sérialisé : la chaîne de hachage dépend de l'ordre
    const J = this.journal;
    J.queue = J.queue.then(async () => {
      ev.seq = ++J.seq; ev.h = await chainer(J.prevHash, ev); J.prevHash = ev.h; J.events.push(ev); await this._persist("events", ev); this.onJournal(ev);
    });
    return J.queue;
  }
  _armFlush() { clearTimeout(this.flushTimer); this.flushTimer = setTimeout(() => { this.flushTimer = null; this._flush(); }, this.gesteMs); }
  async _flush() {
    const I = this.input; if (I.down || this.editing || !this.API) return;
    const els = this.all(), byId = new Map(els.map(e => [e.id, e])), groups = new Map(), cf = this.curFrame();
    const push = (fid, op) => { if (!groups.has(fid)) groups.set(fid, []); groups.get(fid).push(op); };
    const travail = new Map(); for (const e of els) if (e.type === "frame" && !e.isDeleted && meta(e)) travail.set(meta(e).carte + "|" + meta(e).version, e.id);
    const svc = id => { const f = id && byId.get(id); const s = f && f.type === "frame" && f.customData && f.customData.sd; return !s ? null : s.ref ? (travail.get(s.carte + "|" + s.version) || null) : id; };          // cadre de SD : un dessin sur la carte de référence compte pour la version
    const frameOf = e => { const fid = e.type === "frame" ? e.id : e.frameId; return svc(fid) || (cf && cf.id) || "hors-cadre"; };          // hors de tout cadre de SD : rattaché à la version courante
    for (const e of els) {
      if (this.loggedVer.get(e.id) === e.version) continue;
      const c = canon(e), p = this.logged.get(e.id);
      if (!p) push(frameOf(e), { id: e.id, op: "c", el: c });
      else { const { d, del } = diffElement(p, c); if (Object.keys(d).length || del.length) push(frameOf(e), del.length ? { id: e.id, op: "m", d, del } : { id: e.id, op: "m", d }); }
      this.logged.set(e.id, c); this.loggedVer.set(e.id, e.version);
    }
    for (const id of [...this.logged.keys()]) if (!byId.has(id)) { push(this.logged.get(id).frameId || "hors-cadre", { id, op: "s" }); this.logged.delete(id); this.loggedVer.delete(id); }
    if (!groups.size) return;
    const snap = { ...I }; Object.assign(I, { down: false, tDown: 0, tUp: 0, pointerType: null, tool: null, action: "programme", source: "programme" }); this.pendingCause = null;
    const tEnd = performance.now(), t = new Date().toISOString();
    for (const [fid, ops] of groups) {
      const fr = this.logged.get(fid), m = fr && fr.customData && fr.customData.sd, mine = [...this.logged.values()].filter(e => !e.isDeleted && e.frameId === fid && e.type !== "image");
      this.append({ type: "tableau_geste", t, t_ms: Math.round(tEnd - this.journal.tZero), duree_ms: snap.tDown ? Math.max(0, Math.round((snap.tUp || tEnd) - snap.tDown)) : 0,
        carte: m ? m.carte : null, version: m ? m.version : null, entree: snap.source === "pointeur" ? snap.pointerType : snap.source, outil: snap.tool, action: snap.action,
        ops, n_elements: mine.length, sha256_cadre: await sha256Hex(etatCadre(this.logged, fid)) });
    }
  }
  async flushNow() { clearTimeout(this.flushTimer); this.flushTimer = null; await this._flush(); await this.journal.queue; }
  // Point de contrôle : empreinte de toute la scène (éléments non supprimés), pour vérifier un rejeu complet. Retourne la tête de la chaîne.
  async checkpoint(cause) {
    await this.flushNow();
    const vivants = [...this.logged.values()].filter(e => !e.isDeleted).sort((a, b) => (a.id < b.id ? -1 : 1));
    await this.append({ type: "tableau_instantane", t: new Date().toISOString(), cause, n_elements_scene: vivants.length, sha256_scene: await sha256Hex(JSON.stringify(vivants)) });
    return tete(this.journal.events);
  }
  async _neuf() {
    await this.append({ type: "tableau_entete", format: 1, session: this.sid, outil: "SD", excalidraw: EXCALIDRAW_VERSION, sha256_sommes_vendor: this.vendorSha, debut: new Date().toISOString(), geste_ms: this.gesteMs, style: this.style, adaptations_max: this.adaptationsMax });
  }
  // Reprise : le journal relu rebâtit cartes, cadres et dessins ; les images reviennent de la bibliothèque de cartes (empreinte vérifiée) ; la chaîne est revérifiée.
  async _reprendre(events) {
    events.sort((a, b) => a.seq - b.seq);
    const bad = await verifierChaine(events), tronque = bad !== -1; if (tronque) events = events.slice(0, bad);
    const J = this.journal; J.events = events; J.seq = events[events.length - 1].seq; J.prevHash = events[events.length - 1].h;
    const { elements, cartes } = rejouer(events), fichiers = [], ecarts = [];
    for (const c of cartes) {
      const info = this.cardsInfo(c.carte); let dataURL = null;
      if (info) { dataURL = await blobToDataURL(await (await fetch(info.png.url)).blob()); if (info.png.sha256 !== c.sha256_image) ecarts.push(c.carte); fichiers.push(fileRecord(c.file_id, dataURL, c.mime)); }
      this.cards.push({ id: c.carte, numero: String(c.numero), fileId: c.file_id, natW: c.largeur_px, natH: c.hauteur_px, imgW: IMG_W, imgH: Math.round(c.hauteur_px * IMG_W / c.largeur_px), mime: c.mime, y: c.y, h: c.h, bloc: c.bloc || blocHeight(c.h, this.adaptationsMax), dataURL, sha: c.sha256_image });
    }
    if (fichiers.length) this.API.addFiles(fichiers);
    for (const [id, e] of elements) { this.logged.set(id, JSON.parse(JSON.stringify(e))); this.loggedVer.set(id, 1); }
    const els = [...elements.values()].sort((a, b) => (a.index < b.index ? -1 : 1)).map(e => ({ ...JSON.parse(JSON.stringify(e)), version: 1, versionNonce: 1 }));
    this.input.source = "programme"; this.input.action = "reprise";
    this.API.updateScene({ elements: els, captureUpdate: this.EX.CaptureUpdateAction.NEVER });
    const m0 = this.db ? (await this._idbAll("meta").catch(() => [])).find(m => m.k === "cur") : null;
    await this.append({ type: "tableau_reprise", t: new Date().toISOString(), evenements_relus: events.length, tronque, evenement_invalide: tronque ? bad : null, images_differentes: ecarts });
    J.reprise = { etat: "faite", evenements: events.length, tronque };
    if (m0 && this.cards.some(c => c.id === m0.card)) this.cur = { card: m0.card, version: m0.version };
    else if (this.cards.length) this.cur = { card: this.cards[0].id, version: "O" };
    if (this.cur.card && !this.curFrame()) this.cur.version = "O";
  }
  // ---------- Base locale (IndexedDB) : chaque événement y est écrit dès qu'il est chaîné ----------
  _openDb() {
    if (this.memoire) return Promise.resolve();          // entraînement : rien n'est conservé dans le navigateur
    return new Promise(res => {
      try {
        const r = indexedDB.open(`sd-tableau-${this.sid}`, STORE_V);
        r.onupgradeneeded = () => { for (const [n, k] of [["events", "seq"], ["meta", "k"]]) r.result.createObjectStore(n, { keyPath: k }); };
        r.onsuccess = () => { this.db = r.result; res(); }; r.onerror = () => { this._degrade(r.error); res(); }; r.onblocked = () => { this._degrade(new Error("idb_blocked")); res(); };
      } catch (e) { this._degrade(e); res(); }
    });
  }
  _tx(store, mode, fn) { return new Promise((res, rej) => { const t = this.db.transaction(store, mode), out = fn(t.objectStore(store)); t.oncomplete = () => res(out && out.result); t.onerror = t.onabort = () => rej(t.error || new Error("idb_aborted")); }); }
  _idbAll(store) { return this._tx(store, "readonly", o => o.getAll()); }
  async _persist(store, v) { if (!this.db || this.journal.degrade) return; try { await this._tx(store, "readwrite", o => o.put(v)); } catch (e) { this._degrade(e); } }
  _degrade(e) { if (this.journal.degrade) return; this.journal.degrade = String(e && e.message || e); this.onAlerte("sauvegarde", this.journal.degrade); this.onChange(); }
  async supprimerBase() { try { if (this.db) { this.db.close(); this.db = null; } indexedDB.deleteDatabase(`sd-tableau-${this.sid}`); } catch (e) { /* sans effet */ } }
  // ---------- Exports ----------
  jsonl() { return toJsonl(this.journal.events); }
  stats() { const par = {}; for (const e of this.journal.events) par[e.type] = (par[e.type] || 0) + 1; return { evenements: this.journal.events.length, par_type: par, octets_jsonl: new TextEncoder().encode(this.jsonl()).length }; }
  exportPart() {                                        // copie du journal pour le fichier de sauvegarde de SD (seconde copie, rejouable)
    return { format: 1, excalidraw: EXCALIDRAW_VERSION, sha256_sommes_vendor: this.vendorSha, journal: this.journal.events, degrade: this.journal.degrade };
  }
  sceneJson() { return this.EX.serializeAsJSON(this.all().filter(e => !e.isDeleted), this.API.getAppState(), this.API.getFiles(), "local"); }
  // Image d'une version : la rangée entière (carte de référence, cadre de travail et dessin).
  async pngOf(frame) {
    const m = meta(frame), card = this.cards.find(c => c.id === m.carte), v = m.version, live = this.live(), byId = new Map(live.map(e => [e.id, e]));
    const refs = live.filter(e => { const t = sdOf(e, byId); return t && t.carte === m.carte && t.version === v && (t.ref || v === "O"); });
    const els = [...refs, frame, ...this.contenu(card, v)];
    return this.EX.exportToBlob({ elements: [...new Map(els.map(e => [e.id, e])).values()], appState: { exportBackground: true, viewBackgroundColor: "#ffffff", exportWithDarkMode: false }, files: this.API.getFiles(), mimeType: "image/png", exportPadding: 24 });
  }
  async pngs() {                                        // [{ nom, blob }] : un PNG par version (original et adaptations)
    const out = [];
    for (const c of this.cards) for (const f of this.framesOf(c)) out.push({ nom: `carte-${c.id}-${meta(f).version}.png`, blob: await this.pngOf(f) });
    return out;
  }
  gestesCsv() { return gestesCsv(this.journal.events); }
  elementsCsv() { return elementsCsv(this.journal.events); }
  dispose() { (this.off || []).forEach(f => f()); this.off = []; clearTimeout(this.flushTimer); clearTimeout(this.syncTimer); try { this.root && this.root.unmount(); } catch (e) { /* déjà démonté */ } this.API = null; }
  attached() {
    if (!this.API) return; try { this.API.refresh(); } catch (e) { /* sans effet */ }
    const c = this.host.querySelector(".excalidraw"); if (c && document.activeElement === c && !this.survol && !this.input.down) c.blur();          // focus pris par Excalidraw alors que la souris est ailleurs : on le rend à SD
  }
}
// Choisit la chaîne la plus longue entre la base locale et la copie du fichier de sauvegarde (toutes deux vérifiées par leur chaîne de hachage au moment de la reprise).
function bestChain(a, b) { const x = a || [], y = b || []; return y.length > x.length ? y : x; }
