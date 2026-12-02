// Scoville Deck (SD). Conçu par Jeremy Louis, développé avec Claude (Anthropic). Tous droits réservés. Licence à définir.
// Liaison console <-> scène sans serveur : BroadcastChannel + window.open/postMessage en repli.
// Le canal et les messages portent l'identifiant de la séance : plusieurs FG peuvent tourner en parallèle dans le même navigateur sans se mélanger
// (chaque scène ne reçoit que les messages de sa console, et inversement). Sans identifiant, on retrouve l'ancien canal unique.
const BASE = "fg-lab2school4all-v1";
export class Link {
  constructor(onMessage, sid = null) {
    this.onMessage = onMessage; this.win = null; this.seen = new Set(); this.bc = null; this.sid = null;
    this.setSession(sid);
    addEventListener("message", e => { if (e.origin === location.origin && e.data && e.data.fg) this._in(e.data); });
  }
  // Change de séance : le canal est rouvert sous un autre nom (la console le fait à chaque nouvelle séance).
  setSession(sid) {
    this.sid = sid || null; this.seen.clear();
    if (this.bc) { try { this.bc.close(); } catch (e) { /* déjà fermé */ } }
    try { this.bc = new BroadcastChannel(BASE + (this.sid ? "-" + this.sid : "")); this.bc.onmessage = e => this._in(e.data); } catch (e) { this.bc = null; }
  }
  _in(m) {
    if (!m || !m.fg) return;
    if ((m.sid || null) !== this.sid) return;                       // message d'une autre séance : ignoré
    if (m.id) { if (this.seen.has(m.id)) return; this.seen.add(m.id); if (this.seen.size > 500) this.seen.clear(); }
    this.onMessage(m);
  }
  send(msg) {
    const m = { fg: 1, sid: this.sid, id: Math.random().toString(36).slice(2), ...msg };
    if (this.bc) this.bc.postMessage(m);
    const w = this.win || (window.opener && window.opener !== window ? window.opener : null);
    if (w && !w.closed) { try { w.postMessage(m, location.origin); } catch (e) { /* ignoré */ } }
  }
}
