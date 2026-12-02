// Scoville Deck (SD). Conçu par Jeremy Louis, développé avec Claude (Anthropic). Tous droits réservés. Licence à définir.
// Profil de protocole : un fichier versionné (config/profils/*.json) décrit le nom et la version du profil, les étapes, les durées, les modules actifs et l'option d'ordre des cartes.
// Il est validé au chargement (erreur claire si une étape ou un module est inconnu) ; son empreinte (SHA-256 du fichier, octet pour octet) va dans l'export.
// Les réglages de site (langue, poste) restent dans la configuration du FG ; rien n'est sauvegardé dans le navigateur. Aucun texte visible ici : les erreurs sont des codes (chaînes « profil.err.<code> »).
import { sha256Text } from "./util.js";
import { STYLES } from "./tableau.js";

// Modules connus du moteur. Un module absent de cette liste est une erreur de profil (jamais ignoré en silence).
export const MODULES = ["plain", "echange_libre", "tutoriel", "tri", "discussion", "jugement", "pause", "journal", "cartes"];
export const ORDRES = ["fixe", "equilibre"];
export const POINTEURS = ["survol", "aucun"];          // pointeur du modérateur sur la scène : suit la souris au-dessus du dessin, ou jamais
export const PANNEAUX = ["auto", "ouvert", "replie"];          // panneau de consigne et de notes à côté du tableau : ouvert, replié, ou selon la largeur de l'écran

export async function fetchText(path) {
  const r = await fetch(new URL("../" + path, import.meta.url), { cache: "no-cache" });
  if (!r.ok) throw new Error(path + " : " + r.status);
  return r.text();
}

// Valide un profil déjà lu. Retourne la liste des erreurs [{code, ...paramètres}] (vide si le profil est valide).
// manifeste : manifeste du jeu de cartes (facultatif : permet de vérifier l'ordre fixe).
export function validerProfil(profil, manifeste = null) {
  const err = [], e = (code, p = {}) => err.push({ code, ...p });
  if (!profil || typeof profil !== "object") return [{ code: "format" }];
  const id = profil.profil;
  if (!id || typeof id.nom !== "string" || !id.nom || typeof id.version !== "string" || !id.version) e("identite");
  if (!Array.isArray(profil.phases) || !profil.phases.length) { e("etapes"); return err; }
  const vus = new Set();
  profil.phases.forEach((p, i) => {
    if (!p || typeof p.id !== "string" || !p.id) return e("etape_sans_id", { rang: i + 1 });
    if (vus.has(p.id)) e("id_double", { phase: p.id }); vus.add(p.id);
    if (!MODULES.includes(p.module)) e("module_inconnu", { phase: p.id, module: String(p.module) });
    if (p.planned_min != null && !(typeof p.planned_min === "number" && p.planned_min >= 0)) e("duree", { phase: p.id });
    if (p.module !== "journal" && p.planned_min == null) e("duree", { phase: p.id });
    if (p.module === "echange_libre" && !p.questions) e("fichier_requis", { phase: p.id, champ: "questions" });
    if (p.module === "cartes" && (!(p.parties >= 1) || !(p.partie >= 1 && p.partie <= p.parties))) e("partie", { phase: p.id });
  });
  const parties = profil.phases.filter(p => p.module === "cartes");
  // Les parties de cartes doivent former un ensemble complet : 1 à k, une seule fois chacune.
  if (parties.length && !err.some(x => x.code === "module_inconnu")) {
    const k = parties[0].parties;
    if (parties.some(p => p.parties !== k) || parties.length !== k || new Set(parties.map(p => p.partie)).size !== k) e("parties_incompletes");
  }
  if (profil.ordre != null) {
    const o = profil.ordre;
    if (!o || !ORDRES.includes(o.mode)) e("ordre_mode", { mode: String(o && o.mode) });
    else if (o.mode === "fixe" && o.cartes != null) {
      if (!Array.isArray(o.cartes) || !o.cartes.length || new Set(o.cartes).size !== o.cartes.length) e("ordre_liste");
      else if (manifeste) {
        const ids = manifeste.cards.filter(c => c.actif !== false).map(c => c.id);
        const inconnues = o.cartes.filter(c => !ids.includes(c)), manquantes = ids.filter(c => !o.cartes.includes(c));
        if (inconnues.length || manquantes.length) e("ordre_cartes", { inconnues: inconnues.join(", "), manquantes: manquantes.join(", ") });
      }
    }
  }
  // Tableau d'adaptations (0.8.0) : facultatif ; absent ou inactif = la scène montre l'image de la carte seule (version 1 du protocole).
  if (profil.tableau != null) {
    const b = profil.tableau;
    if (!b || typeof b !== "object" || typeof b.actif !== "boolean") e("tableau_actif");
    else if (b.actif) {
      if (b.style != null && !STYLES.includes(b.style)) e("tableau_style", { style: String(b.style) });
      if (b.adaptations_max != null && !(Number.isInteger(b.adaptations_max) && b.adaptations_max >= 1 && b.adaptations_max <= 7)) e("tableau_adaptations");
      if (b.geste_ms != null && !(Number.isInteger(b.geste_ms) && b.geste_ms >= 20 && b.geste_ms <= 2000)) e("tableau_geste");
      if (b.panneau != null && !PANNEAUX.includes(b.panneau)) e("tableau_panneau", { panneau: String(b.panneau) });
      if (b.pointeur != null && !POINTEURS.includes(b.pointeur)) e("tableau_pointeur", { pointeur: String(b.pointeur) });
      if (!parties.length) e("tableau_sans_cartes");
    }
  }
  if (parties.length && !profil.manifeste) e("manifeste_requis");
  return err;
}

// Lit le profil cité par la configuration du FG, le valide et retourne la configuration complète (étapes, durées, ordre, manifeste) avec l'identité du profil.
// Retourne { cfg, profil: {nom, version, statut, fichier, empreinte, ordre, manifeste}, erreurs }. Sans « profil » : configuration d'ancien format (étapes dans le fichier du FG), identité « inline ».
export async function resoudreProfil(config, { lireManifeste = null } = {}) {
  if (!config.profil) {
    const phases = config.phases || [];
    return { cfg: config, erreurs: [], profil: { nom: null, version: null, statut: null, fichier: null, empreinte: await sha256Text(JSON.stringify(phases)), origine: "configuration_du_fg", ordre: null, manifeste: config.manifest || null } };
  }
  let texte, p;
  try { texte = await fetchText(config.profil); p = JSON.parse(texte); } catch (x) { return { cfg: config, erreurs: [{ code: "fichier", fichier: config.profil }], profil: null }; }
  let manifeste = null;
  if (lireManifeste && p && p.manifeste) { try { manifeste = await lireManifeste(p.manifeste); } catch (x) { return { cfg: config, erreurs: [{ code: "manifeste", fichier: p.manifeste }], profil: null }; } }
  const erreurs = validerProfil(p, manifeste);
  if (erreurs.length) return { cfg: config, erreurs, profil: null };
  const cfg = { ...config, phases: p.phases, manifeste: p.manifeste || null, ordre: p.ordre || null, plan_total_min: p.plan_total_min ?? null, duree_seance_min: p.duree_seance_min ?? null,
    ...(p.total_work_min != null ? { total_work_min: p.total_work_min } : {}), ...(p.tableau && p.tableau.actif ? { tableau: { style: "defaut", adaptations_max: 3, geste_ms: 80, panneau: "auto", pointeur: "survol", ...p.tableau } } : {}) };
  const profil = { nom: p.profil.nom, version: p.profil.version, statut: p.profil.statut || null, fichier: config.profil, empreinte: await sha256Text(texte), origine: "profil", ordre: p.ordre || null, manifeste: p.manifeste || null };
  return { cfg, profil, erreurs: [] };
}

// Répartition de la liste des cartes entre les étapes « cartes » : la partie i de k reçoit les cartes de rang ceil((i-1)n/k) à ceil(in/k) (19 cartes en 2 parties : 10 puis 9).
export function decoupage(n, partie, parties) { return [Math.ceil((partie - 1) * n / parties), Math.ceil(partie * n / parties)]; }
