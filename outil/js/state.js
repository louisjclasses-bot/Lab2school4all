// Scoville Deck (SD). Conçu par Jeremy Louis, développé avec Claude (Anthropic). Tous droits réservés. Licence à définir.
// Moteur : état dérivé du journal. reduce(state, event) est la seule façon de modifier l'état.
// Aucun texte visible ici.
import { CASES } from "./util.js";
import { decoupage } from "./profil.js";

export const CALIB = "__calibration__";
export const PARTICIPANTS_DEFAUT = ["P1", "P2", "P3", "P4", "P5", "P6"];

export function newCardState(id, rang) {
  return { id, rang, entered: null, left: null, spent_ms: 0, tokens: [], counts: null,
    question: { statut: null, motif: null, at: null }, skipped: null, done: false };
}

// Calibration v0.2 : un relevé par participant, pré-rempli. Chaque champ garde sa valeur et indique si c'est encore la valeur par défaut.
export const RELEVE_DEFAUT = { appareil: "ordinateur", taille: "moyen", besoin_zoom: "non" };
export const defaultReleve = () => Object.fromEntries(Object.entries(RELEVE_DEFAUT).map(([k, v]) => [k, { valeur: v, par_defaut: true }]));
// Zoom retenu pour le groupe : appliqué à chaque carte, mais seulement si au moins un participant en a besoin.
export const needsZoom = s => Object.values(s.releve).some(r => r.besoin_zoom.valeur === "oui");
export const groupZoom = s => (needsZoom(s) ? s.zoom_groupe.niveau : 100);

export function initState(cfg, order, participants = PARTICIPANTS_DEFAUT) {
  const cards = {};
  order.forEach((id, i) => { cards[id] = newCardState(id, i + 1); });
  cards[CALIB] = newCardState(CALIB, 0);
  const present = {}, releve = {};
  participants.forEach(p => { present[p] = true; releve[p] = defaultReleve(); });
  // Étapes « cartes » (profil « FG pratiques ») : elles se partagent la liste des cartes (partie i sur k), chacune avec son curseur.
  const seq = { tutoriel: [CALIB], tri: [...order], discussion: [], jugement: [] }, cursor = { tutoriel: -1, tri: -1, discussion: -1, jugement: -1 };
  cfg.phases.filter(p => p.module === "cartes").forEach(p => { const [a, b] = decoupage(order.length, p.partie || 1, p.parties || 1); seq[p.id] = order.slice(a, b); cursor[p.id] = -1; });
  return {
    schema: 1,
    status: "setup",                 // setup | running | paused | ended
    phases: cfg.phases.map(p => ({ id: p.id, module: p.module, planned_min: p.planned_min, started: null, ended: null,
      paused_at_start: 0, active_ms: null, overrun_ms: null, pause_started: null, actif: p.actif !== false })),
    phaseIdx: -1,
    go: null, endMs: null, pausedSince: null, pausedTotalMs: 0,
    present,
    backup: { mode: null, file: null },
    order: [...order],
    cards,
    seq, cursor,
    selection: null,
    adapt: {},
    zoom: { niveau: 100, region: 4, since: null, card: null },
    releve, zoom_groupe: { niveau: 100, par_defaut: true },
    notes: [], incidents: [], sync: { audio: null, local: null }, scene: { liaison: null },
    // Repères horodatés posés par le modérateur (console seulement, jamais sur la scène) : { id, t, el, phase, carte, texte, note_t }.
    reperes: [],
    // Effectif, dérivé des événements « presents » : effectif au Go, minimum atteint après le Go (et heure), effectif à la fin, mouvements horodatés.
    effectif: { au_go: null, au_go_par_defaut: null, minimum: null, a_la_fin: null, mouvements: [] },
    // Confirmations des présents à la reprise d'une pause : { t, phase, liste, total, mode (explicite | implicite), source }.
    presents_reprise: [], pause_confirmee: false,
    // Échanges libres : questions affichées (heure, durée) et notes rattachées, par étape. Les textes des questions sont dans l'en-tête (header.echanges).
    echanges: Object.fromEntries(cfg.phases.filter(p => p.module === "echange_libre").map(p => [p.id, { courante: null, affichages: [], notes: [] }])),
    // Consignes lues par le modérateur (accueil : consigne de dissidence) : { t, phase, consigne }.
    consignes_lues: [],
    tableau: { points: [] },
    // Journal du modérateur (étape 10, après la séance) : valeurs saisies par champ (voir js/journal_logic.js), heures de saisie, modifications après clôture, clôtures et exports.
    journal: { valeurs: {}, maj: {}, ouvert: null, cloture: null, clotures: [], modifs: [], exports: [], origine: {}, propositions: [] },          // origine (0.9.0) : « sd » (proposé, non confirmé) ou « moderateur »
    // Démarrage (étape 0) : résultat des vérifications au Go, résolution, ratio de pixels, échelle de l'interface, heure d'ouverture de la scène.
    demarrage: { verifications: null, fenetre: null, ratio: null, echelle: null, scene_ouverte: null, scene_ouvertures: 0 },
    resumes: 0, lastN: 0,
    // Enregistrement de secours (OBS) : dérivé du journal. Jamais de mot de passe ni de chemin complet, seulement des noms de fichiers.
    enregistrement_secours: { actif: false, debut_iso: null, fin_iso: null, fichiers: [], incidents: [], choix_sans_enregistrement: false, segments: [] }
  };
}

export const isCartes = (s, phaseId) => { const p = s.phases.find(x => x.id === phaseId); return !!p && p.module === "cartes"; };
export const currentPhase = s => (s.phaseIdx >= 0 ? s.phases[s.phaseIdx] : null);
export const phaseCardId = (s, phaseId = currentPhase(s)?.id) => {
  const c = s.cursor[phaseId]; return c >= 0 && s.seq[phaseId] ? s.seq[phaseId][c] ?? null : null;
};
// Échange libre : rang (0 = première question) de la question affichée, ou -1 tant qu'aucune n'est affichée
export const echangeRang = (s, phaseId) => { const ex = s.echanges[phaseId], a = ex && ex.affichages[ex.affichages.length - 1]; return a ? a.rang - 1 : -1; };
export const openIncident = s => s.incidents.find(i => !i.ancien && i.fin === null) || null;
export const presentList = s => Object.keys(s.present).filter(p => s.present[p]);
export const presentCount = s => Object.values(s.present).filter(Boolean).length;
export const placedTokens = card => card.tokens.filter(t => t.case);

// Effectif de chaque case pour une carte au tri (règle : voir DECISIONS_A_VALIDER)
//  - effectifs saisis : on les utilise
//  - un seul placement sans effectifs : tous les présents
//  - plusieurs placements sans effectifs : 1 par placement (seuil n = 1)
export function effectifsEffectifs(card, nPresents) {
  const out = { facile: 0, moyen: 0, difficile: 0, impossible: 0 };
  if (card.counts) { CASES.forEach(c => { out[c] = card.counts[c] || 0; }); return out; }
  const pl = placedTokens(card);
  if (pl.length === 1) out[pl[0].case] = nPresents;
  else pl.forEach(t => { out[t.case] += 1; });
  return out;
}

// Règle de sélection (section 7) : au moins un placement final en Difficile ou Impossible ;
// ordre : effectif en Impossible (décroissant), puis en Difficile, puis ordre du tri.
export function computeSelection(s) {
  const n = presentCount(s);
  const detail = [];
  s.order.forEach((id, idx) => {
    const c = s.cards[id];
    const pl = placedTokens(c);
    if (!pl.some(t => t.case === "difficile" || t.case === "impossible")) return;
    const e = effectifsEffectifs(c, n);
    detail.push({ carte: id, rang_tri: idx + 1, impossible: e.impossible, difficile: e.difficile, cases: pl.map(t => t.case) });
  });
  detail.sort((a, b) => b.impossible - a.impossible || b.difficile - a.difficile || a.rang_tri - b.rang_tri);
  return detail;
}

// --- Adaptations : 12 pas (case x zone) ---
export const pas = (caseName, zone) => CASES.indexOf(caseName) * 3 + zone + 1;
export function shiftPos(caseName, zone, dir) {
  const i = Math.max(0, Math.min(11, CASES.indexOf(caseName) * 3 + zone + dir));
  return { case: CASES[Math.floor(i / 3)], zone: i % 3 };
}

function initAdapt(s, id, ms) {
  const tri = s.cards[id];
  let pl = placedTokens(tri);
  if (!pl.length) pl = [{ id: "x1", case: "difficile" }];      // carte rendue éligible d'office (entraînement) mais jamais placée : départ en Difficile
  const toks = [];
  pl.forEach(t => toks.push({ id: "o" + t.id, kind: "original", case: t.case, zone: 1, validated: true, moved: false, default_start: true }));
  pl.forEach(t => toks.push({ id: "a" + t.id, kind: "adapted", case: t.case, zone: 1, validated: false, moved: false, default_start: true }));
  s.adapt[id] = { tokens: toks, ghost: false, nextA: pl.length + 1, entered: ms, left: null };
}

function reduceObs(s, ev) {
  const o = s.enregistrement_secours, d = ev.data, seg = n => o.segments.find(x => x.n === n);
  const addFile = (x, f) => { if (f) { x.fichier = f; if (!x.fichiers.includes(f)) x.fichiers.push(f); } };
  if (ev.type === "obs_choix") o.choix_sans_enregistrement = true;
  else if (ev.type === "obs_debut") { const x = { n: d.segment, debut_iso: ev.t, fin_iso: null, fichier: null, fichiers: [], cause: null }; addFile(x, d.fichier); o.segments.push(x); }
  else if (ev.type === "obs_fichier") { const x = seg(d.segment); if (x) addFile(x, d.fichier); }
  else if (ev.type === "obs_fin") { const x = seg(d.segment); if (x) { x.fin_iso = ev.t; x.cause = d.cause; addFile(x, d.fichier); } }
  else if (ev.type === "obs_incident") o.incidents.push({ t: ev.t, type: d.type, segment: d.segment ?? null });
  o.actif = o.segments.length > 0;
  o.debut_iso = o.segments.length ? o.segments[0].debut_iso : null;
  o.fin_iso = o.segments.length && o.segments.every(x => x.fin_iso) ? o.segments[o.segments.length - 1].fin_iso : null;
  o.fichiers = o.segments.flatMap(x => x.fichiers);
}

export function reduce(s, ev) {
  const ms = Date.parse(ev.t), d = ev.data;
  s.lastN = ev.n;
  const card = d && d.carte ? s.cards[d.carte] : null;
  switch (ev.type) {
    case "session_creee": break;
    case "reprise": s.resumes++; break;
    case "sauvegarde_choisie": s.backup = { mode: d.mode, file: d.fichier ?? null }; break;
    case "sauvegarde_echec": case "sauvegarde_retablie": break;
    case "scene_liaison": s.scene.liaison = { connectee: d.connectee, cartes_identiques: d.cartes_identiques }; break;
    case "sync_audio": s.sync.audio = ms; break;
    case "audio_local": s.sync.local = { etat: d.etat, ms }; break;          // audio local de secours : « lance » ou « absent » (0.9.0)
    case "obs_choix": case "obs_debut": case "obs_fichier": case "obs_fin": case "obs_incident": reduceObs(s, ev); break;
    case "scene_ouverte": s.demarrage.scene_ouvertures++; if (!s.demarrage.scene_ouverte) s.demarrage.scene_ouverte = ev.t; break;
    case "verifications_demarrage": s.demarrage.verifications = d.resultats.map(r => ({ ...r })); s.demarrage.fenetre = { largeur: d.largeur, hauteur: d.hauteur }; s.demarrage.ratio = d.ratio; s.demarrage.echelle = d.echelle ?? null; break;
    case "go": s.go = ms; s.status = "running"; s.effectif.au_go = presentCount(s); s.effectif.au_go_par_defaut = s.effectif.mouvements.length === 0; s.effectif.minimum = { n: presentCount(s), t: ev.t }; break;
    case "pause_debut": s.pausedSince = ms; s.status = "paused"; s.pause_confirmee = false; break;
    case "pause_fin": s.pausedTotalMs += d.duree_ms; s.pausedSince = null; s.status = "running"; break;
    case "fin_seance": s.status = "ended"; s.endMs = ms; s.effectif.a_la_fin = presentCount(s); break;
    case "presents": {
      s.present[d.participant] = d.present;
      const n = presentCount(s), e = s.effectif;
      e.mouvements.push({ t: ev.t, participant: d.participant, present: d.present, total: n, avant_go: !s.go });
      if (s.go && e.minimum && n < e.minimum.n) e.minimum = { n, t: ev.t };
      break;
    }
    case "presents_reprise": {
      s.presents_reprise.push({ t: ev.t, phase: ev.phase, liste: [...d.liste], total: d.total, mode: d.mode, source: d.source ?? null });
      if (d.source === "pause") s.pause_confirmee = true;
      break;
    }
    // Incident technique : début horodaté au premier clic (type « non_precise » modifiable), fin et durée à « Incident terminé ».
    // L'ancien événement « incident » (0.6.0 et avant) reste rejouable : incident de durée inconnue.
    case "incident": s.incidents.push({ id: null, t: ev.t, type: d.type, phase: ev.phase, carte: null, fin: null, duree_ms: null, ancien: true }); break;
    case "incident_debut": s.incidents.push({ id: d.id, t: ev.t, type: d.type, phase: ev.phase, carte: d.carte ?? null, fin: null, duree_ms: null, ancien: false }); break;
    case "incident_type": { const i = s.incidents.find(x => x.id === d.id); if (i) i.type = d.type; break; }
    case "incident_fin": { const i = s.incidents.find(x => x.id === d.id); if (i) { i.fin = ev.t; i.duree_ms = d.duree_ms; } break; }
    case "repere": s.reperes.push({ id: d.id, t: ev.t, el: ev.el, phase: ev.phase, carte: d.carte ?? null, texte: d.texte ?? null, note_t: null, etiquettes: [] }); break;
    // 0.9.0 : étiquette d'un repère (nom_cite, desaccord, orientation, fatigue), posée ou retirée ; elles pré-remplissent le journal du modérateur
    case "repere_etiquette": { const r = s.reperes.find(x => x.id === d.id); if (r) { r.etiquettes = (r.etiquettes || []).filter(e => e !== d.etiquette); if (d.actif) r.etiquettes.push(d.etiquette); } break; }
    case "repere_note": { const r = s.reperes.find(x => x.id === d.id); if (r) { r.texte = d.texte; r.note_t = ev.t; } break; }
    // Journal du modérateur : « journal_champ » avant la clôture (brouillon enregistré au fil de la saisie), « journal_modifie » après (modification horodatée avec l'ancienne valeur), « journal_cloture » à chaque clôture.
    case "journal_champ": s.journal.valeurs[d.champ] = d.valeur; s.journal.maj[d.champ] = ev.t; if (s.journal.origine) s.journal.origine[d.champ] = "moderateur"; break;
    case "journal_modifie": s.journal.modifs.push({ t: ev.t, champ: d.champ, avant: d.avant ?? null, valeur: d.valeur ?? null }); s.journal.valeurs[d.champ] = d.valeur; s.journal.maj[d.champ] = ev.t; if (s.journal.origine) s.journal.origine[d.champ] = "moderateur"; break;
    // 0.9.0 : valeur proposée par SD à l'ouverture du journal (déduite de la séance), à confirmer ou corriger par le modérateur
    case "journal_propose": s.journal.valeurs[d.champ] = d.valeur; s.journal.maj[d.champ] = ev.t; s.journal.origine[d.champ] = "sd"; s.journal.propositions.push({ t: ev.t, champ: d.champ, valeur: d.valeur, source: d.source }); break;
    case "journal_cloture": s.journal.cloture = { t: ev.t, n_champs: d.n_champs }; s.journal.clotures.push({ t: ev.t, n_champs: d.n_champs }); break;
    case "journal_exporte": s.journal.exports.push({ t: ev.t, formats: [...d.formats] }); break;
    case "note": {
      s.notes.push({ t: ev.t, texte: d.texte, carte: d.carte ?? null, question: d.question ?? null });
      const ex = ev.phase && s.echanges[ev.phase]; if (ex) ex.notes.push({ t: ev.t, texte: d.texte, question: d.question ?? null });
      break;
    }
    // Module « cartes » : réponse légitime notée (étiquette rapide, activée ou retirée) et relance neutre posée, par carte.
    case "reponse_carte": { const x = card && card.pratique; if (x) x.reponses.push({ t: ev.t, reponse: d.reponse, actif: d.actif }); break; }
    case "relance_carte": { const x = card && card.pratique; if (x) { if (d.statut === "passee") x.relance_passee = { t: ev.t, motif: d.motif }; else x.relances.push({ t: ev.t }); } break; }
    case "carte_probleme": { const x = card && card.pratique; if (x) { x.probleme = !!d.actif; x.probleme_t = ev.t; } break; }
    case "tableau_point": s.tableau.points.push({ t: ev.t, cause: d.cause, n: d.n_evenements, h: d.h_dernier, carte: d.carte || null }); break;          // tête du journal du tableau à cet instant (le dessin lui-même est dans son propre journal)
    case "consigne_lue": s.consignes_lues.push({ t: ev.t, phase: d.phase, consigne: d.consigne }); break;
    case "question_libre_affichee": {        // une question d'un échange libre s'affiche sur la scène (la précédente est refermée)
      const ex = s.echanges[d.phase]; if (!ex) break;
      closeAffichage(ex, ms);
      ex.affichages.push({ question: d.question, rang: d.rang, langue: d.langue, t: ev.t, fin: null, duree_ms: null });
      ex.courante = d.question;
      break;
    }
    case "phase_debut": {
      s.phaseIdx = d.rang;
      const p = s.phases[d.rang];
      p.started = ms; p.paused_at_start = s.pausedTotalMs + (s.pausedSince ? ms - s.pausedSince : 0);
      if (d.module === "journal") s.journal.ouvert = ms;
      break;
    }
    case "etape_pause_debut": { const p = s.phases.find(x => x.id === d.phase); if (p) p.pause_started = ms; break; }      // le modérateur démarre la pause : début du compte à rebours
    case "phase_fin": {
      const p = s.phases.find(x => x.id === d.phase);
      p.ended = ms; p.active_ms = d.duree_ms; p.overrun_ms = d.depassement_ms;
      closeCardTiming(s, ms);
      if (s.echanges[d.phase]) closeAffichage(s.echanges[d.phase], ms);
      if (d.phase === "discussion") { const cur = s.seq.discussion[s.cursor.discussion], x = cur && s.cards[cur].disc; if (x && !x.done) closeVue(x, ms); }      // carte restée ouverte à la fin de la phase
      break;
    }
    case "discussion_bascule": {         // la scène passe de l'exercice original à l'adaptation (ou revient) : bascule horodatée, temps passé dans chaque vue
      const x = s.cards[d.carte] && s.cards[d.carte].disc; if (!x || x.done) break;
      closeVue(x, ms); x.vue = d.vers; x.bascules.push({ t: ev.t, vers: d.vers });
      break;
    }
    case "selection": {
      s.selection = { cartes: d.cartes, detail: d.detail };
      s.seq.discussion = [...d.cartes]; s.seq.jugement = [...d.cartes];
      break;
    }
    case "carte_debut": {
      closeCardTiming(s, ms);
      const c = s.cards[d.carte];
      s.cursor[d.phase] = s.seq[d.phase].indexOf(d.carte);
      if (d.phase === "tri" || d.phase === "tutoriel") { c.entered = ms; c.left = null; }
      else if (isCartes(s, d.phase)) { c.entered = ms; c.left = null; if (!c.pratique || c.pratique.phase !== d.phase) c.pratique = { phase: d.phase, reponses: [], relances: [], relance_passee: null, probleme: false, probleme_t: null }; }          // une carte déjà vue (après un retour en arrière) garde ses réponses et relances          // module « cartes » : l'exercice original, en lecture seule
      else if (d.phase === "discussion") { s.cards[d.carte].disc = { entered: ms, left: null, skipped: null, done: false, vue: "original", vue_depuis: ms, bascules: [], temps: { original: 0, adaptation: 0 } }; }      // à chaque carte : l'exercice original d'abord
      else if (d.phase === "jugement") { initAdapt(s, d.carte, ms); }
      s.zoom = { niveau: groupZoom(s), region: 4, since: ms, card: d.carte };   // à chaque carte : le zoom retenu pour le groupe (100 % si personne n'en a besoin)
      break;
    }
    case "carte_retour": {          // module « cartes » : retour à la carte précédente, sans rien effacer de ce qui a été noté
      const c = s.cards[d.carte], b = s.cards[d.vers];
      c.left = ms; c.spent_ms += d.duree_ms;
      s.cursor[d.phase] = s.seq[d.phase].indexOf(d.vers);
      b.entered = ms; b.left = null; b.done = false;
      s.zoom = { niveau: groupZoom(s), region: 4, since: ms, card: d.vers };
      break;
    }
    case "carte_suivante": case "carte_sautee": {
      const c = s.cards[d.carte];
      if (d.phase === "tri" || d.phase === "tutoriel" || isCartes(s, d.phase)) {
        c.left = ms; c.spent_ms += d.duree_ms; c.done = true;
        if (ev.type === "carte_sautee") c.skipped = { motif: d.motif };
      } else if (d.phase === "discussion") {
        closeVue(c.disc, ms);
        Object.assign(c.disc, { left: ms, done: true, skipped: ev.type === "carte_sautee" ? d.motif : null, spent_ms: d.duree_ms });
      } else if (d.phase === "jugement") {
        const a = s.adapt[d.carte]; a.left = ms; a.done = true; a.spent_ms = d.duree_ms;
        a.skipped = ev.type === "carte_sautee" ? d.motif : null;
      }
      break;
    }
    case "placement": {
      let t = card.tokens.find(x => x.id === d.miniature);
      if (!t) { t = { id: d.miniature, case: null, history: [] }; card.tokens.push(t); }
      t.case = d.case; t.history.push({ t: ev.t, case: d.case, source: d.source });
      break;
    }
    case "retrait": card.tokens = card.tokens.filter(x => x.id !== d.miniature); card.counts = null; break;
    case "effectifs": card.counts = { ...d.effectifs }; break;
    case "question_rituelle": card.question = { statut: d.statut, motif: d.motif ?? null, at: ms }; break;
    case "zoom": s.zoom = { niveau: d.niveau, region: d.region, since: ms, card: d.carte }; break;
    case "tutoriel_etape": break;          // anciennes séances : étapes du tutoriel supprimées en 0.6.0
    case "releve": {                          // valeur nulle : retour à la valeur par défaut
      const r = s.releve[d.participant][d.champ];
      if (d.valeur == null) { r.valeur = RELEVE_DEFAUT[d.champ]; r.par_defaut = true; } else { r.valeur = d.valeur; r.par_defaut = false; }
      break;
    }
    case "zoom_groupe": s.zoom_groupe = { niveau: d.niveau, par_defaut: false }; break;
    case "description_affichee": s.cards[d.carte].description = { langue: d.langue, t: ev.t }; break;
    case "adaptation_placement": {
      const t = s.adapt[d.carte].tokens.find(x => x.id === d.miniature);
      t.case = d.case; t.zone = d.zone; t.moved = true; t.default_start = false; t.validated = false;
      break;
    }
    case "adaptation_duplication": {
      const a = s.adapt[d.carte];
      a.tokens.push({ id: d.miniature, kind: "adapted", case: d.case, zone: d.zone, validated: false, moved: false, default_start: false, duplique_de: d.depuis });
      a.nextA++;
      break;
    }
    case "adaptation_retrait": { const a = s.adapt[d.carte]; a.tokens = a.tokens.filter(x => x.id !== d.miniature); break; }
    case "repere_fantome": s.adapt[d.carte].ghost = d.visible; break;
    case "validation_adaptation": {
      const t = s.adapt[d.carte].tokens.find(x => x.id === d.miniature); t.validated = true; break;
    }
    default: throw new Error("unknown event type: " + ev.type);
  }
  return s;
}

function closeCardTiming(s, ms) { /* le temps par carte est fourni par les événements (duree_ms) */ }
function closeVue(x, ms) { if (x.vue_depuis != null) { x.temps[x.vue] += ms - x.vue_depuis; x.vue_depuis = ms; } }
function closeAffichage(ex, ms) {
  const a = ex.affichages[ex.affichages.length - 1];
  if (a && a.fin === null) { a.fin = new Date(ms).toISOString(); a.duree_ms = ms - Date.parse(a.t); }
}

export function replay(cfg, order, events, participants) {
  const s = initState(cfg, order, participants);
  events.forEach(e => reduce(s, e));
  return s;
}
