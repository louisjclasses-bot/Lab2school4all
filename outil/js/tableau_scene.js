// Scoville Deck (SD). Conçu par Jeremy Louis, développé avec Claude (Anthropic). Tous droits réservés. Licence à définir.
// Tableau d'adaptations, côté scène : même moteur (Excalidraw vendorisé), lecture seule, sans menu, fond blanc. Reçoit les modifications de la console et suit le cadre courant.
// Seules les cartes courantes sont montrées ; le titre d'un cadre est « Original », « A », « B », jamais le numéro de la carte.
import { meta, sdOf } from "./tableau.js";
import { chargerExcalidraw } from "./tableau_vendor.js";

export class TableauScene {
  // host : élément qui reçoit le dessin ; mots : { original } dans la langue de la scène
  constructor({ host, mots = { original: "Original" }, langue = "fr-FR", onReady = () => {} }) {
    Object.assign(this, { host, mots, langue, onReady });
    this.fileRecs = new Map();
    this.EX = null; this.API = null; this.map = new Map(); this.order = []; this.carte = null; this.frameId = null; this.pendingFiles = []; this.loading = null; this.bump = 0;
  }
  start() {
    if (this.loading) return this.loading;
    this.loading = (async () => {
      this.EX = await chargerExcalidraw();
      const h = this.EX.React.createElement;
      await new Promise(res => {
        this.EX.createRoot(this.host).render(h(this.EX.Excalidraw, {
          excalidrawAPI: a => { this.API = a; res(); },
          initialData: { elements: [], appState: { viewBackgroundColor: "#ffffff" } }, viewModeEnabled: true, zenModeEnabled: true, langCode: this.langue, theme: "light",
          UIOptions: { canvasActions: { loadScene: false, saveToActiveFile: false, export: false, saveAsImage: false, clearCanvas: false, changeViewBackgroundColor: false, toggleTheme: false } },
          handleKeyboardGlobally: false, gridModeEnabled: false }));
      });
      if (this.pendingFiles.length) { this.API.addFiles(this.pendingFiles); this.pendingFiles = []; this.bump++; }
      this.host.addEventListener("pointermove", e => { if (!this.ptrOn || !this.API) return; const a = this.API.getAppState(), z = a.zoom.value; this._ptr({ x: (e.clientX - (a.offsetLeft || 0)) / z - a.scrollX, y: (e.clientY - (a.offsetTop || 0)) / z - a.scrollY }); });
      document.addEventListener("pointerleave", () => this._ptr({ off: true })); this.host.addEventListener("pointerleave", () => this._ptr({ off: true }));
      this._render(); this.onReady();
    })();
    return this.loading;
  }
  // Un élément est montré s'il touche la zone visible chez le modérateur (marge d'un demi-cadre pour ne rien couper à l'arrondi).
  _dans(e, v) {
    const x0 = Math.min(e.x, e.x + e.width), x1 = Math.max(e.x, e.x + e.width), y0 = Math.min(e.y, e.y + e.height), y1 = Math.max(e.y, e.y + e.height);
    return x1 >= v.x && x0 <= v.x + v.w && y1 >= v.y && y0 <= v.y + v.h;
  }
  _visible() {
    const v = this.vue;
    const frames = new Map();
    for (const id of this.order) { const e = this.map.get(id); if (e && e.type === "frame") frames.set(id, e); }
    const out = [];
    for (const id of this.order) {
      const e = this.map.get(id); if (!e) continue;
      const m = sdOf(e, frames);
      if (m && (this.carte === null || m.carte !== this.carte)) continue;
      if (v && !this._dans(e, v)) continue;          // hors de la zone que montre la console : jamais montré (les rangées voisines restent cachées)          // les autres cartes ne sont jamais montrées ; sans carte courante, rien
      // Image : la version est décalée après chaque arrivée de fichier, sinon Excalidraw garde le dessin vide (« image en cours de chargement ») déjà mis en cache.
      out.push(e.type === "frame" && m ? { ...e, name: m.version === "O" || m.ref ? this.mots.original : m.version } : e.type === "image" ? { ...e, version: e.version + this.bump } : e);
    }
    return out;
  }
  _render() { if (!this.API) return; const els = this._visible(); this.visKey = els.map(e => e.id).join(); this.API.updateScene({ elements: els, captureUpdate: this.EX.CaptureUpdateAction.NEVER }); }
  // La scène reprend la vue de la console (zone de la scène visible chez le modérateur, centrée et agrandie au maximum dans cette fenêtre).
  fit() {
    if (!this.API) return;
    if (this.vue) { const a = this.API.getAppState(), W = a.width, H = a.height, v = this.vue; if (!W || !H) return; const z = Math.max(0.02, Math.min(W / v.w, H / v.h)); if (![z, v.x, v.y, v.w, v.h].every(Number.isFinite)) return;          // jamais de zoom ou de défilement invalide (NaN)
      this.API.updateScene({ appState: { zoom: { value: z }, scrollX: W / (2 * z) - v.x - v.w / 2, scrollY: H / (2 * z) - v.y - v.h / 2 }, captureUpdate: this.EX.CaptureUpdateAction.NEVER }); return; }
    const f = this.frameId && this.map.get(this.frameId); if (f) this.API.scrollToContent(f, { fitToViewport: true, viewportZoomFactor: 0.95, animate: false });
  }
  // Message de la console : { t: "sync" | "nav", ... }
  handle(m) {
    if (m.t === "sync") {
      if (m.full) this.map.clear();
      for (const e of m.changed) this.map.set(e.id, e);
      this.order = m.order; for (const id of [...this.map.keys()]) if (!this.order.includes(id)) this.map.delete(id);
      this._render();
      if (m.files && m.files.length) this._ingest(m.files);
    } else if (m.t === "nav") { this.carte = m.carte; this.frameId = m.frameId; this._render(); this.fit(); this._ptr({ off: true }); this.ptrOn = !!m.pointeur; }
    else if (m.t === "vue") { this.vue = { x: m.x, y: m.y, w: m.w, h: m.h }; this.fit(); const k = this._visible().map(e => e.id).join(); if (k !== this.visKey) this._render(); }
    else if (m.t === "ptr_on") { this.ptrOn = !!m.on; if (!this.ptrOn) this._ptr({ off: true }); }
  }
  // Pointeur du modérateur : quand sa souris passe sur cette fenêtre (celle que voient les participants), un point rouge la suit, avec une traînée qui s'efface
  // en une seconde environ, comme le laser d'Excalidraw. La traînée reste accrochée au dessin si la vue change.
  _ptr(m) {
    if (!this.API) return;
    const o = this.ptrEl || (this.ptrEl = Object.assign(document.createElement("div"), { className: "tbl-pointeur", hidden: true }));
    if (!o.isConnected) this.host.append(o);
    if (m.off) { o.hidden = true; this._trailRun(); return; }
    this.head = { x: m.x, y: m.y }; this.trail = this.trail || [];
    const n = performance.now(), l = this.trail[this.trail.length - 1];
    if (!l || Math.hypot(l.x - m.x, l.y - m.y) > 2) this.trail.push({ x: m.x, y: m.y, t: n });
    this._place(); o.hidden = false; this._trailRun();
  }
  _place() { const o = this.ptrEl, a = this.API.getAppState(), z = a.zoom.value; o.style.transform = `translate(${(this.head.x + a.scrollX) * z + (a.offsetLeft || 0)}px, ${(this.head.y + a.scrollY) * z + (a.offsetTop || 0)}px)`; }
  _trailRun() {
    if (this.trailRaf) return;
    const c = this.cvs || (this.cvs = Object.assign(document.createElement("canvas"), { className: "tbl-trainee" })); if (!c.isConnected) this.host.append(c);
    const DUREE = 900, tick = () => {
      this.trailRaf = 0; if (!this.API) return;
      const a = this.API.getAppState(), z = a.zoom.value, W = innerWidth, H = innerHeight, dpr = devicePixelRatio || 1;
      if (c.width !== W * dpr || c.height !== H * dpr) { c.width = W * dpr; c.height = H * dpr; }
      const g = c.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
      const n = performance.now(); this.trail = (this.trail || []).filter(p => n - p.t < DUREE);
      const sx = p => (p.x + a.scrollX) * z + (a.offsetLeft || 0), sy = p => (p.y + a.scrollY) * z + (a.offsetTop || 0);
      g.lineCap = "round"; g.lineJoin = "round";
      for (let i = 1; i < this.trail.length; i++) {
        const p = this.trail[i - 1], q = this.trail[i], k = 1 - (n - q.t) / DUREE;
        g.strokeStyle = `rgba(224, 49, 49, ${(0.75 * k).toFixed(3)})`; g.lineWidth = 4 + 18 * k;
        g.beginPath(); g.moveTo(sx(p), sy(p)); g.lineTo(sx(q), sy(q)); g.stroke();
      }
      if (this.head && !this.ptrEl.hidden) this._place();
      if (this.trail.length > 1 || (this.head && !this.ptrEl.hidden)) this.trailRaf = requestAnimationFrame(tick);
      else g.clearRect(0, 0, W, H);
    };
    this.trailRaf = requestAnimationFrame(tick);
  }
  // Fichiers d'images : décodés d'abord, puis donnés à Excalidraw, puis nouveau rendu (voir _visible).
  async _ingest(files) {
    for (const f of files) this.fileRecs.set(f.id, f);
    await Promise.all(files.map(f => new Promise(res => { const i = new Image(); i.onload = i.onerror = res; i.src = f.dataURL; })));
    if (this.API) this.API.addFiles(files); else this.pendingFiles.push(...files);
    this.bump++; this._render();
  }
  // Fenêtre (ré)affichée ou rendue active : un navigateur ne redessine pas une fenêtre recouverte, donc on remet tout à jour, plusieurs fois (le temps que les images se décodent).
  attached() {
    if (!this.API) return;
    for (const d of [0, 200, 800, 2000]) setTimeout(() => { if (!this.API) return; try { this.API.refresh(); if (this.fileRecs.size) this.API.addFiles([...this.fileRecs.values()]); } catch (e) { /* sans effet */ } this.fit(); this._render(); }, d);
  }
}
