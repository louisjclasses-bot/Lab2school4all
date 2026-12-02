// Scoville Deck (SD). Conçu par Jeremy Louis, développé avec Claude (Anthropic). Tous droits réservés. Licence à définir.
// Scène : pure vue. Elle affiche la dernière vue reçue de la console ; aucune donnée n'y est saisie.
import { loadStrings, applyI18n, t, lang } from "./i18n.js";
import { CardLibrary, cardsBase, fetchJSON } from "./cards.js";
import { Link } from "./link.js";
import { Stage } from "./stage.js";
import { displayInfo } from "./util.js";
import { TableauScene } from "./tableau_scene.js";

const outil = await fetchJSON("config/outil.json");
const manifest = await fetchJSON(outil.manifest);
const root = document.getElementById("root");
await loadStrings("fr"); applyI18n();

let tbl = null, tblHost = null;
Object.defineProperty(window, "__tbl", { get: () => tbl });          // pour les tests et le diagnostic          // tableau d'adaptations (profil avec tableau) : créé à la première vue qui le demande
let lib = null, stage = null, curLang = null, curManifest = null, epoch = null, lastRev = -1, latest = null, busy = false, lastApplied = "";
const SID = new URLSearchParams(location.search).get("s");          // identifiant de la séance (plusieurs FG en parallèle : chaque scène n'écoute que sa console)
const link = new Link(m => {
  if (m.k === "view") {
    if (m.epoch !== epoch) { epoch = m.epoch; lastRev = -1; }
    if (m.rev <= lastRev) return;
    lastRev = m.rev; latest = m.view; apply();
  }
  if (m.k === "tbl" && tbl) tbl.handle(m);          // dessin du modérateur (lecture seule ici)
  if (m.k === "ping_scene") hello();
}, SID);
// Tableau : couche plein écran au-dessus de la scène des cartes ; la scène normale reprend dès que la vue ne le demande plus.
async function showTableau(on) {
  if (on && !tbl) {
    tblHost = document.createElement("div"); tblHost.className = "tbl-scene"; tblHost.hidden = true; document.body.append(tblHost);
    tbl = new TableauScene({ host: tblHost, langue: lang() === "en" ? "en" : "fr-FR", mots: { original: t("tableau.original") }, onReady: () => link.send({ k: "tbl_hello" }) });
  }
  if (!tbl) return;
  tblHost.hidden = !on; root.hidden = on;
  if (on) { try { await tbl.start(); } catch (e) { console.error("tableau", e); return; } tbl.attached(); link.send({ k: "tbl_hello" }); }
}
function hello() {
  link.send({ k: "hello", hashes: lib ? lib.hashes() : null, lang: curLang, errors: lib ? lib.errors : [], display: displayInfo(), total: lib ? lib.defs.length : 0, epoch, rev: lastRev, visible: document.visibilityState === "visible" });
}
async function apply() {
  if (busy || !latest) return;
  busy = true;
  try {
    while (latest) {
      const v = latest; latest = null;
      const mpath = v.manifeste || outil.manifest;          // le jeu de cartes de la séance (le profil peut en désigner un autre)
      if (v.lang !== curLang || mpath !== curManifest) {
        await loadStrings(v.lang); applyI18n(); curLang = v.lang; curManifest = mpath;
        const man = mpath === outil.manifest ? manifest : await fetchJSON(mpath);
        lib = new CardLibrary(cardsBase(outil, man), man, v.lang, { descriptions: false });
        await lib.preload();
        root.replaceChildren(); stage = new Stage(root, { cards: lib }); lastApplied = "";
        hello();
      }
      const sj = JSON.stringify(v); if (sj === lastApplied) continue; lastApplied = sj;      // vue identique : rien à redessiner
      if (v.tableau_pre || v.tableau) await showTableau(!!v.tableau); else await showTableau(false);
      await stage.update(v);
    }
  } finally { busy = false; }
}
hello();
setInterval(hello, 2000);
document.addEventListener("visibilitychange", () => { hello(); if (document.visibilityState === "visible" && tbl && !tblHost.hidden) tbl.attached(); });
window.addEventListener("focus", () => { if (tbl && !tblHost.hidden) tbl.attached(); });     // la console est prévenue tout de suite si la fenêtre de scène est recouverte ou réaffichée
if (new URLSearchParams(location.search).get("diag") === "1") {      // diagnostic (console du navigateur seulement) : vues reçues et visibilité
  document.addEventListener("visibilitychange", () => console.info("[diag scene] visibility", document.visibilityState, "last rev", lastRev));
  const old = link.onMessage; link.onMessage = m => { if (m.k === "view") console.info("[diag scene] view received, rev", m.rev, "visibility", document.visibilityState); old(m); };
}          // signal de présence pour la console
