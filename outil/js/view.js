// Scoville Deck (SD). Conçu par Jeremy Louis, développé avec Claude (Anthropic). Tous droits réservés. Licence à définir.
// Modèle de vue : ce que la scène doit afficher, dérivé de l'état. Sérialisable (envoyé à la scène).
// La scène ne reçoit jamais d'effectifs, de compteurs, ni d'identifiant à afficher.
import { currentPhase, phaseCardId, placedTokens, CALIB, echangeRang } from "./state.js";

// echanges : textes des questions des échanges libres (header.echanges) ; seul le texte de la question en cours part vers la scène (ni numéro, ni relances).
export function sceneView(s, lang, echanges = null, tableau = false) {
  const p = currentPhase(s);
  const v = { lang, mode: "wait", phase: p ? p.id : null, card: null, tri: [], adapt: [], zoom: { niveau: s.zoom.niveau, region: s.zoom.region }, ghost: false, ended: s.status === "ended" };
  if (tableau) v.tableau_pre = true;          // la scène charge Excalidraw en avance (rien n'est montré avant l'étape de cartes)
  if (s.status === "setup" || !p) return v;
  if (s.status === "ended") { v.mode = "plain"; return v; }
  v.mode = p.module === "plain" ? "plain" : p.module;
  if (p.module === "pause") { v.pause = { fin: p.pause_started ? p.pause_started + Math.round(p.planned_min * 60000) : null }; return v; }       // heure de fin de la pause (null tant qu'elle n'est pas démarrée)
  if (p.module === "echange_libre") {
    const r = echangeRang(s, p.id), q = r >= 0 && echanges && echanges[p.id] ? echanges[p.id].questions[r] : null;
    v.echange = { texte: q ? q.texte : null }; return v;
  }
  const id = phaseCardId(s, p.id);
  if (p.module === "cartes") { if (id) v.card = id; if (tableau) v.tableau = true; return v; }          // avec le tableau : la scène montre le dessin (cadre de la carte courante) au lieu de l'image seule          // exercice original en lecture seule : l'image de la carte, rien d'autre (ni question, ni relance, ni étiquette)
  if (p.module === "tutoriel") {
    v.card = CALIB;
  } else if (p.module === "tri" && id) {
    v.card = id;
    v.tri = placedTokens(s.cards[id]).map(t => ({ id: t.id, case: t.case }));
  } else if ((p.module === "discussion" || p.module === "jugement") && id) {
    v.card = id;
    if (p.module === "discussion") v.discussion = { vue: (s.cards[id].disc && s.cards[id].disc.vue) || "original" };       // l'original d'abord ; l'adaptation seulement après la bascule du modérateur
    if (p.module === "jugement" && s.adapt[id]) {
      v.adapt = s.adapt[id].tokens.map(t => ({ id: t.id, kind: t.kind, case: t.case, zone: t.zone, validated: t.validated }));
          }
  }
  return v;
}

// Vue console : ajoute le repère fantôme (visible uniquement sur la console, jamais envoyé à la scène) et la miniature active
export function consoleView(s, lang, ui, echanges = null, tableau = false) {
  const v = sceneView(s, lang, echanges, tableau);
  v.ghost = true; v.active = ui.active || null; v.consoleOnly = true;
  return v;
}
