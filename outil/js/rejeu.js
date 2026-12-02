// Scoville Deck (SD). Conçu par Jeremy Louis, développé avec Claude (Anthropic). Tous droits réservés. Licence à définir.
// Rejeu d'un journal de gestes du tableau : reconstruit le tableau geste par geste à partir du seul journal (fichier .jsonl, ou fichier de sauvegarde .json qui porte une copie du journal).
// Les images des cartes ne sont pas dans le journal : on les fournit, et on les reconnaît par leur empreinte SHA-256. Textes : chaînes rejeu.* (i18n/fr.json).
import { fromJsonl, rejouer, meta, blobToDataURL, fileRecord, verifierChaine, rowY, ROW_W } from "./tableau.js";
import { chargerExcalidraw } from "./tableau_vendor.js";
import { loadStrings, applyI18n, t } from "./i18n.js";

const $ = s => document.querySelector(s);
const langue = new URLSearchParams(location.search).get("lang") === "en" ? "en" : "fr";
let API = null, EX = null, events = [], gestes = [], cartes = [], timer = null, chaine = -1;
const files = new Map();                                  // file_id -> enregistrement Excalidraw
const sha = async f => [...new Uint8Array(await crypto.subtle.digest("SHA-256", await f.arrayBuffer()))].map(x => x.toString(16).padStart(2, "0")).join("");

async function chargerJournal(f) {
  const txt = await f.text(), t = txt.trimStart();
  if (t.startsWith("{") && !t.split("\n")[0].includes('"type":"tableau_')) { const j = JSON.parse(txt); events = (j.tableau && j.tableau.journal) || []; } else events = fromJsonl(txt);
  gestes = events.filter(e => e.type === "tableau_geste"); cartes = events.filter(e => e.type === "tableau_carte_ajoutee"); chaine = await verifierChaine(events);
  const c = $("#curseur"); c.max = gestes.length; c.value = 0; c.disabled = !gestes.length; $("#b-lecture").disabled = !gestes.length;
  aller(0);
}
async function chargerImages(list) {
  const parHash = new Map(cartes.map(c => [c.sha256_image, c]));
  for (const f of list) { const c = parHash.get(await sha(f)); if (c) files.set(c.file_id, fileRecord(c.file_id, await blobToDataURL(f), f.type || c.mime)); }
  if (API && files.size) API.addFiles([...files.values()]);
  aller(Number($("#curseur").value));
}
function info(k) {
  const g = k ? gestes[k - 1] : null, manque = cartes.filter(c => !files.has(c.file_id)).length;
  const base = g ? t("rejeu.info.geste", { k, n: gestes.length, carte: g.carte, version: g.version === "O" ? t("rejeu.version.original") : t("rejeu.version.autre", { v: g.version }), outil: g.outil || g.entree, action: g.action, t: (g.t_ms / 1000).toFixed(1) }) : t("rejeu.info.total", { n: gestes.length });
  $("#info").textContent = base + (events.length ? " · " + (chaine === -1 ? t("rejeu.chaine.ok") : t("rejeu.chaine.ko", { i: chaine })) : "") + (manque ? " · " + t("rejeu.manque", { n: manque }) : "");
}
// État après le k-ième geste : on rejoue le journal jusqu'à son numéro d'ordre, puis on n'affiche que le cadre concerné.
function aller(k) {
  $("#curseur").value = k; info(k);
  if (!API) return;
  const g = k ? gestes[k - 1] : gestes[0]; if (!g) { API.updateScene({ elements: [], captureUpdate: EX.CaptureUpdateAction.NEVER }); return; }
  const { elements } = rejouer(events, k ? g.seq : 0);
  const tous = [...elements.values()], f = tous.find(e => e.type === "frame" && !e.isDeleted && meta(e) && meta(e).carte === g.carte && meta(e).version === g.version); if (!f) return;
  // La rangée de la version : cadre de travail, carte de référence verrouillée (avec ce qui y est dessiné) et dessin hors cadre.
  const ref = tous.filter(e => e.type === "frame" && !e.isDeleted && e.customData && e.customData.sd && e.customData.sd.ref && e.customData.sd.carte === g.carte && e.customData.sd.version === g.version);
  const ids = new Set([f.id, ...ref.map(r => r.id)]), c = cartes.find(x => x.carte === g.carte), y0 = c ? rowY({ y: c.y, h: c.h }, g.version) : null;
  const dedans = e => { if (y0 === null) return false; const cx = e.x + e.width / 2, cy = e.y + e.height / 2; return cx >= 0 && cx <= ROW_W && cy >= y0 && cy <= y0 + c.h; };
  const els = tous.filter(e => !e.isDeleted && (ids.has(e.id) || ids.has(e.frameId) || (!e.frameId && !(e.customData && e.customData.sd) && dedans(e)))).sort((a, b) => (a.index < b.index ? -1 : 1)).map(e => ({ ...e, version: k + 1, versionNonce: k + 1 }));
  API.updateScene({ elements: els, captureUpdate: EX.CaptureUpdateAction.NEVER });
  API.scrollToContent(els, { fitToViewport: true, viewportZoomFactor: 0.95, animate: false });
}
$("#f-journal").onchange = e => e.target.files[0] && chargerJournal(e.target.files[0]);
$("#f-images").onchange = e => chargerImages([...e.target.files]);
$("#curseur").oninput = e => aller(Number(e.target.value));
$("#b-lecture").onclick = () => {
  const b = $("#b-lecture");
  if (timer) { clearInterval(timer); timer = null; b.textContent = t("rejeu.lecture"); return; }
  b.textContent = t("rejeu.pause"); if (Number($("#curseur").value) >= gestes.length) aller(0);
  timer = setInterval(() => { const k = Number($("#curseur").value) + 1; if (k > gestes.length) { clearInterval(timer); timer = null; b.textContent = t("rejeu.lecture"); return; } aller(k); }, 400);
};
await loadStrings(langue); applyI18n(); $("#info").textContent = t("rejeu.invite");
chargerExcalidraw().then(ex => {
  EX = ex; const h = EX.React.createElement;
  EX.createRoot($("#root")).render(h(EX.Excalidraw, { excalidrawAPI: a => { API = a; window.SDRejeu = { get api() { return API; }, get gestes() { return gestes; }, files, aller }; },
    initialData: { elements: [], appState: { viewBackgroundColor: "#ffffff" } }, viewModeEnabled: true, zenModeEnabled: true, langCode: "fr-FR", theme: "light",
    UIOptions: { canvasActions: { loadScene: false, saveToActiveFile: false, export: false, saveAsImage: false, clearCanvas: false, changeViewBackgroundColor: false, toggleTheme: false } },
    handleKeyboardGlobally: false, gridModeEnabled: false }));
});
