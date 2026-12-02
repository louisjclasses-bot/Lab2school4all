// Scoville Deck (SD). Conçu par Jeremy Louis, développé avec Claude (Anthropic). Tous droits réservés. Licence à définir.
// Chargement d'Excalidraw (code tiers vendorisé dans vendor/excalidraw/, version épinglée 0.18.1, aucune requête externe) : à la demande, seulement quand un profil active le tableau.
// Le bundle définit window.SDExcalidraw (React, createRoot, Excalidraw, restoreElements, exportToBlob...).
const BASE = new URL("../vendor/excalidraw/", import.meta.url).href;
let promesse = null;
export const VENDOR_BASE = BASE;
export const EXCALIDRAW_VERSION = "0.18.1";
export function chargerExcalidraw() {
  if (window.SDExcalidraw) return Promise.resolve(window.SDExcalidraw);
  if (promesse) return promesse;
  promesse = new Promise((res, rej) => {
    window.EXCALIDRAW_ASSET_PATH = BASE;          // polices et ressources lues sur place
    const css = document.createElement("link"); css.rel = "stylesheet"; css.href = BASE + "excalidraw.css"; document.head.append(css);
    const sc = document.createElement("script"); sc.type = "module"; sc.src = BASE + "excalidraw.js";
    sc.onload = () => { const t0 = Date.now(); (function att() { if (window.SDExcalidraw) res(window.SDExcalidraw); else if (Date.now() - t0 > 20000) rej(new Error("excalidraw_absent")); else setTimeout(att, 20); })(); };
    sc.onerror = () => rej(new Error("excalidraw_introuvable"));
    document.head.append(sc);
  });
  promesse.catch(() => { promesse = null; });          // un échec peut être réessayé
  return promesse;
}
// Empreinte du contenu vendorisé : SHA-256 du fichier SHA256SUMS.txt (lui-même liste les empreintes de chaque fichier). Consignée dans l'en-tête de l'export.
export async function empreinteVendor(sha256Text) {
  try { const r = await fetch(BASE + "SHA256SUMS.txt", { cache: "no-cache" }); if (!r.ok) return null; return await sha256Text(await r.text()); } catch (e) { return null; }
}
