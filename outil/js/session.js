// Scoville Deck (SD). Conçu par Jeremy Louis, développé avec Claude (Anthropic). Tous droits réservés. Licence à définir.
// Session : journal d'événements + commandes (garde-fous). Les commandes retournent {ok, raison?}.
// Les raisons sont des identifiants de chaînes (clé i18n "err.<raison>"), jamais du texte.
import { initState, reduce, replay, currentPhase, phaseCardId, presentCount, placedTokens, computeSelection,
  shiftPos, pas, CALIB, groupZoom, needsZoom, RELEVE_DEFAUT, echangeRang, openIncident, presentList, isCartes } from "./state.js";
import { phaseActiveMs } from "./timers.js";
import { isoNow, clone, CASES } from "./util.js";
import { champParId, champsManquants, estVide } from "./journal_logic.js";

const OK = { ok: true };
const KO = raison => ({ ok: false, raison });
const NEXT_REASON_SKIP_MOTIFS = ["temps", "incident", "autre"];

export const ETIQUETTES_REPERE = ["nom_cite", "desaccord", "orientation", "fatigue"];          // repères étiquetés (0.9.0)
export class Session {
  constructor({ header, cfg, order, participants, events = [], clock = () => Date.now(), validator = null }) {
    this.header = header; this.cfg = cfg; this.order = order; this.participants = participants;
    this.clock = clock; this.validator = validator;
    this.events = []; this.listeners = new Set();
    this.state = initState(cfg, order, participants);
    events.forEach(e => { this.events.push(e); reduce(this.state, e); });
  }
  static restore(header, events, opts = {}) {
    return new Session({ header, cfg: header.config, order: header.order, participants: header.participants, events, ...opts });
  }
  onEvent(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  now() { return this.clock(); }
  get s() { return this.state; }

  dispatch(type, data = {}) {
    const ms = this.now(), s = this.state;
    const p = currentPhase(s);
    const ev = { n: this.events.length + 1, t: isoNow(ms), el: s.go ? ms - s.go : null, phase: p ? p.id : null, type, data };
    if (this.validator) this.validator(ev);
    reduce(s, ev);
    this.events.push(ev);
    this.listeners.forEach(fn => fn(ev));
    return ev;
  }
  exportObject() { return { header: this.header, events: this.events, state: clone(this.state) }; }

  // ---------- séance ----------
  create() { this.dispatch("session_creee", { fg_id: this.header.fg_id, tool_version: this.header.tool_version }); }
  setPresent(pid, present) {
    if (this.s.present[pid] === present) return OK;
    const next = { ...this.s.present, [pid]: present };
    this.dispatch("presents", { participant: pid, present, total_presents: Object.values(next).filter(Boolean).length });
    return OK;
  }
  setBackup(mode, fichier = null) { this.dispatch("sauvegarde_choisie", { mode, fichier }); return OK; }
  // Avant le Go (0.9.0) : « Enregistrement de la visio lancé » pose la marque de synchronisation (console seulement, rien sur la scène) ;
  // l'audio local de secours est déclaré lancé, ou absent (choix explicite). Un nouveau clic remplace la valeur (le dernier événement fait foi).
  syncAudio() { this.dispatch("sync_audio"); return OK; }
  audioLocal(etat) { if (etat !== "lance" && etat !== "absent") return KO("valeur_inconnue"); this.dispatch("audio_local", { etat }); return OK; }
  // Étape 0 : résultat des vérifications de démarrage, enregistré au Go (resultats : [{id, statut}]), avec résolution, ratio de pixels et échelle de l'interface.
  recordStartup(data) { this.dispatch("verifications_demarrage", data); return OK; }
  sceneOpened(data) { this.dispatch("scene_ouverte", data); return OK; }
  canGo() { return this.s.status === "setup" && !!this.s.backup.mode; }
  go() {
    if (this.s.status !== "setup") return KO("deja_demarre");
    if (!this.s.backup.mode) return KO("sauvegarde_requise");
    this.dispatch("go");
    this.startPhase(0);
    return OK;
  }
  pause() {
    if (this.s.status !== "running") return KO("pas_en_cours");
    const p = this.curPhase(); if (p && p.module === "pause") return KO("dans_une_pause");          // une étape de pause a déjà son propre compte à rebours
    this.dispatch("pause_debut"); return OK;
  }
  // Étape de pause : le modérateur la démarre (« Démarrer la pause ») ; la scène affiche alors le compte à rebours du temps restant.
  startBreak() {
    const p = this.curPhase();
    if (this.s.status !== "running" || !p || p.module !== "pause") return KO("pas_une_pause");
    if (p.pause_started) return OK;
    this.dispatch("etape_pause_debut", { phase: p.id, prevue_min: p.planned_min }); return OK;
  }
  resume() {
    if (this.s.status !== "paused") return KO("pas_en_pause");
    this.dispatch("pause_fin", { duree_ms: this.now() - this.s.pausedSince });
    if (!this.s.pause_confirmee) this.confirmPresents("implicite", "pause");          // la reprise n'est jamais bloquée : sans clic, les présents du moment sont enregistrés (mode implicite)
    return OK;
  }
  // Présents à la reprise d'une pause (globale ou étape de pause) : liste, total, mode explicite ou implicite.
  confirmPresents(mode = "explicite", source = null) {
    const s = this.s, p = this.curPhase();
    if (s.status === "setup" || s.status === "ended") return KO("pas_en_cours");
    source = source || (s.status === "paused" ? "pause" : p && p.module === "pause" ? "pause_programmee" : null);
    if (!source) return KO("pas_de_pause");
    const liste = presentList(s);
    this.dispatch("presents_reprise", { phase: p ? p.id : null, liste, total: liste.length, mode, source }); return OK;
  }
  presentsConfirmed(phaseId = null) { const s = this.s; return phaseId ? s.presents_reprise.some(r => r.phase === phaseId && r.source === "pause_programmee") : s.pause_confirmee; }
  // Repère : horodate un instant (heure de séance et heure réelle), avec une note facultative saisie ensuite.
  repere(texte = null) {
    const s = this.s; if (s.status !== "running" && s.status !== "paused") return KO("pas_en_cours");
    const id = "R" + (s.reperes.length + 1), t = (texte || "").trim();
    this.dispatch("repere", { id, carte: this.curCard(), texte: t || null }); return { ok: true, id };
  }
  // Étiquette d'un repère (0.9.0) : un clic la pose, un second la retire. Liste fermée, pour que le journal du modérateur puisse s'en servir.
  repereEtiquette(id, etiquette) {
    const r = this.s.reperes.find(x => x.id === id); if (!r) return KO("repere_inconnu");
    if (!ETIQUETTES_REPERE.includes(etiquette)) return KO("valeur_inconnue");
    this.dispatch("repere_etiquette", { id, etiquette, actif: !(r.etiquettes || []).includes(etiquette) }); return OK;
  }
  repereNote(id, texte) {
    texte = (texte || "").trim(); if (!texte) return KO("note_vide");
    if (!this.s.reperes.some(r => r.id === id)) return KO("repere_inconnu");
    this.dispatch("repere_note", { id, texte }); return OK;
  }
  // Incident technique : le début est horodaté tout de suite ; le type est précisé ensuite ; « Incident terminé » horodate la fin et la durée.
  startIncident(type = "non_precise") {
    if (this.s.status !== "running" && this.s.status !== "paused") return KO("pas_en_cours");
    const open = openIncident(this.s); if (open) return { ok: true, id: open.id };
    const id = "I" + (this.s.incidents.length + 1);
    this.dispatch("incident_debut", { id, type, carte: this.curCard() }); return { ok: true, id };
  }
  setIncidentType(id, type) {
    const i = this.s.incidents.find(x => x.id === id); if (!i) return KO("incident_inconnu");
    if (i.type === type) return OK;
    this.dispatch("incident_type", { id, type }); return OK;
  }
  endIncident(id = null) {
    const i = id ? this.s.incidents.find(x => x.id === id) : openIncident(this.s);
    if (!i || i.fin) return KO("incident_inconnu");
    this.dispatch("incident_fin", { id: i.id, duree_ms: Math.max(0, this.now() - Date.parse(i.t)) }); return OK;
  }
  addNote(texte) {
    texte = (texte || "").trim(); if (!texte) return KO("note_vide");
    const q = this.curQuestion();         // dans un échange libre, la note est rattachée à la question en cours
    this.dispatch("note", { texte, carte: this.curCard(), ...(q ? { question: q } : {}) }); return OK;
  }
  incident(type = "technique", note) { this.dispatch("incident", { type, note: note || null }); return OK; }

  // ---------- phases ----------
  curPhase() { return currentPhase(this.s); }
  curCard() { const p = this.curPhase(); return p ? phaseCardId(this.s, p.id) : null; }
  // ---------- consignes de l'étape (accueil : consigne de dissidence), console seulement ----------
  consignes(phaseId = null) { const p = phaseId ? this.s.phases.find(x => x.id === phaseId) : this.curPhase(); return p && this.header && this.header.consignes ? this.header.consignes[p.id] || null : null; }
  // La consigne de dissidence est lue une seule fois à l'accueil : le clic horodate la lecture (une seconde lecture est consignée aussi).
  consigneLue(consigne) {
    const p = this.curPhase(); if (!p || this.s.status !== "running") return KO("pas_en_cours");
    const c = this.consignes(p.id), l = c && c.contenu && (c.contenu.lignes || []).find(x => x.id === consigne);
    if (!l) return KO("consigne_inconnue");
    this.dispatch("consigne_lue", { phase: p.id, consigne }); return OK;
  }
  // Tête du journal du tableau (nombre d'événements et dernier hachage) consignée dans le journal de séance : relie les deux journaux (fin d'étape, clôture, export).
  tableauPoint(cause, tete, carte = null) { if (this.s.status === "setup") return KO("pas_en_cours"); this.dispatch("tableau_point", { cause, n_evenements: tete.n, h_dernier: tete.h, ...(carte ? { carte } : {}) }); return OK; }
  // ---------- module « cartes » : l'exercice original en lecture seule ; réponses légitimes (étiquettes rapides) et relance neutre, journalisées ----------
  inCartes() { const p = this.curPhase(); return !!p && p.module === "cartes" && this.s.status === "running" && !!this.curCard(); }
  reponsesCartes(phaseId = null) { const c = this.consignes(phaseId); return c && c.contenu && c.contenu.reponses ? c.contenu.reponses.map(r => r.id) : []; }
  reponseActive(carte, reponse) { const x = this.s.cards[carte] && this.s.cards[carte].pratique; return !!x && x.reponses.filter(r => r.reponse === reponse).reduce((a, r) => r.actif, false); }
  // Active ou retire l'étiquette de réponse (actif = null : bascule). Chaque changement est un événement.
  setReponse(reponse, actif = null) {
    if (!this.inCartes()) return KO("pas_de_cartes");
    if (!this.reponsesCartes().includes(reponse)) return KO("reponse_inconnue");
    const id = this.curCard(), now = this.reponseActive(id, reponse); if (actif === null) actif = !now; if (actif === now) return OK;
    this.dispatch("reponse_carte", { carte: id, reponse, actif }); return OK;
  }
  // statut « passee » : la relance n'a pas été posée, le modérateur passe à la carte suivante avec un motif (même règle que « Passer sans la question »).
  relance(statut = "posee", motif = null) {
    if (!this.inCartes()) return KO("pas_de_cartes");
    if (statut === "passee" && !NEXT_REASON_SKIP_MOTIFS.includes(motif)) return KO("motif_requis");
    this.dispatch("relance_carte", statut === "passee" ? { carte: this.curCard(), statut, motif } : { carte: this.curCard() }); return OK;
  }
  relanceFaite() { const id = this.curCard(), x = id && this.s.cards[id].pratique; return !!x && (x.relances.length > 0 || !!x.relance_passee); }
  // Carte à problème : repère posé pendant la séance, à bascule (un second appui le retire), repris dans le journal du modérateur.
  toggleProbleme() {
    if (!this.inCartes() || this.s.status !== "running") return KO("pas_de_cartes");
    const id = this.curCard(), x = this.s.cards[id].pratique; this.dispatch("carte_probleme", { carte: id, actif: !x.probleme }); return OK;
  }
  // ---------- discussion : exercice original puis adaptation ----------
  hasAdaptation(id) { const c = this.header && this.header.cards && this.header.cards.find(x => x.id === id); return !c || !!c.html; }
  // Bascule la scène entre l'exercice original et l'adaptation de la carte en discussion. Chaque carte commence par l'original.
  toggleDiscussionView(vers = null) {
    const p = this.curPhase(), id = this.curCard(), s = this.s;
    if (!p || p.module !== "discussion" || !id || s.status !== "running") return KO("pas_de_discussion");
    if (!this.hasAdaptation(id)) return KO("pas_d_adaptation");
    const x = s.cards[id].disc; vers = vers || (x.vue === "original" ? "adaptation" : "original");
    if (!["original", "adaptation"].includes(vers)) return KO("pas_de_discussion");
    if (x.vue === vers) return OK;
    this.dispatch("discussion_bascule", { carte: id, vers, depuis: x.vue, duree_ms: this.now() - x.vue_depuis }); return OK;
  }
  // ---------- échanges libres ----------
  echange() { const p = this.curPhase(); return p && p.module === "echange_libre" ? (this.header && this.header.echanges && this.header.echanges[p.id]) || { questions: [] } : null; }
  inEchange() { return !!this.echange() && this.s.status === "running"; }
  curQuestion() { const e = this.echange(); if (!e) return null; const r = echangeRang(this.s, this.curPhase().id); return r >= 0 && e.questions[r] ? e.questions[r].id : null; }
  // Affiche la question de rang r (0 = la première) : un nouvel affichage est consigné, y compris pour un retour à une question déjà posée.
  showQuestion(r) {
    if (!this.inEchange()) return KO("pas_un_echange");
    const e = this.echange(); if (!e.questions.length) return KO("pas_de_question");
    if (r < 0 || r >= e.questions.length) return KO(r < 0 ? "pas_de_precedente" : "derniere_question");
    if (echangeRang(this.s, this.curPhase().id) === r) return OK;
    this.dispatch("question_libre_affichee", { phase: this.curPhase().id, question: e.questions[r].id, rang: r + 1, langue: e.langue || this.header.language || "" });
    return OK;
  }
  nextQuestion() { return this.inEchange() ? this.showQuestion(echangeRang(this.s, this.curPhase().id) + 1) : KO("pas_un_echange"); }
  prevQuestion() { return this.inEchange() ? this.showQuestion(echangeRang(this.s, this.curPhase().id) - 1) : KO("pas_un_echange"); }
  untreated() {
    const p = this.curPhase(), s = this.s; if (!p || p.module === "tutoriel") return [];
    if (p.module === "echange_libre") {      // questions jamais affichées : consignées comme non traitées
      const e = this.echange(), shown = new Set(s.echanges[p.id].affichages.map(a => a.question));
      return e.questions.map((q, i) => ({ question: q.id, rang: i + 1, duree_ms: 0 })).filter(x => !shown.has(x.question));
    }
    const seq = s.seq[p.id] || [], out = [];
    seq.forEach((id, i) => {
      if (!isDone(s, p.id, id)) out.push({ carte: id, rang: i + 1, duree_ms: i === s.cursor[p.id] ? this.cardElapsed() : 0 });
    });
    return out;
  }
  startPhase(i) {
    const s = this.s;
    const p = this.curPhase();
    if (p && p.started && !p.ended) {
      if (p.module === "pause" && p.pause_started && !this.presentsConfirmed(p.id)) this.confirmPresents("implicite", "pause_programmee");     // fin de pause sans clic : présents du moment, mode implicite
      this.leaveZoom();
      const dur = phaseActiveMs(s, this.now()), plan = p.planned_min * 60000;
      this.dispatch("phase_fin", { phase: p.id, prevue_min: p.planned_min, duree_ms: dur, depassement_ms: Math.max(0, dur - plan), non_traitees: this.untreated() });
    }
    while (i < s.phases.length && s.phases[i].actif === false) i++;          // étapes inactives (« actif »: false) : listées dans le plan, sautées à l'exécution
    if (i >= s.phases.length) { this.dispatch("fin_seance"); return; }
    const np = s.phases[i];
    if (np.module === "journal") { this.dispatch("fin_seance"); return; }          // fin de la séance : le journal s'ouvre ensuite, par « Ouvrir le journal » (openJournal)
    this.dispatch("phase_debut", { phase: np.id, module: np.module, rang: i, prevue_min: np.planned_min });
    if (np.module === "discussion") {
      const detail = computeSelection(s);
      // Entraînement : l'étape de jugement doit toujours être pratiquable, quel que soit le tri de la personne qui s'entraîne.
      const forced = this.header && this.header.entrainement && this.header.config && this.header.config.force_eligible;
      if (!detail.length && forced && s.cards[forced]) detail.push({ carte: forced, rang_tri: s.order.indexOf(forced) + 1, impossible: 0, difficile: 0, cases: [], force: true });
      this.dispatch("selection", { cartes: detail.map(d => d.carte), detail });
    }
    if (["tutoriel", "tri", "discussion", "jugement", "cartes"].includes(np.module) && s.seq[np.id].length) {
      this.dispatch("carte_debut", { phase: np.id, carte: s.seq[np.id][0], rang: 1 });
    }
  }
  nextPhase() {
    if (this.s.status !== "running") return KO("pas_en_cours");
    this.startPhase(this.s.phaseIdx + 1); return OK;
  }
  nextActive() { const s = this.s; for (let i = s.phaseIdx + 1; i < s.phases.length; i++) if (s.phases[i].actif !== false) return s.phases[i]; return null; }
  isLastPhase() { const n = this.nextActive(); return !n || n.module === "journal"; }      // le journal n'est pas une étape de séance

  // ---------- journal du modérateur (après « fin de la séance ») ----------
  journalDef() { return (this.header && this.header.journal_def) || null; }
  journalPhaseIdx() { return this.s.phases.findIndex(p => p.module === "journal"); }
  hasJournal() { return this.journalPhaseIdx() >= 0 && !!this.journalDef(); }
  inJournal() { const p = this.curPhase(); return !!p && p.module === "journal"; }
  // Ouvre le journal : seulement une fois la séance terminée. La scène est alors fermée par la console.
  openJournal(propositions = []) {
    const s = this.s, i = this.journalPhaseIdx();
    if (s.status !== "ended") return KO("journal_apres_fin");
    if (!this.hasJournal()) return KO("pas_de_journal");
    if (s.phases[i].started) return OK;
    this.dispatch("phase_debut", { phase: s.phases[i].id, module: "journal", rang: i, prevue_min: null });
    // 0.9.0 : propositions calculées par la console (journal_logic.propositions), une seule fois, à la première ouverture
    const def = this.journalDef();
    for (const p of propositions) if (champParId(def, p.champ) && !estVide(p.valeur)) this.dispatch("journal_propose", { champ: p.champ, valeur: p.valeur, source: p.source || null });
    return OK;
  }
  // Confirmer une valeur proposée par SD sans la changer (bouton « ✓ ») : elle devient celle du modérateur.
  confirmJournal(champ) {
    if (!this.inJournal()) return KO("pas_de_journal");
    if ((this.s.journal.origine || {})[champ] !== "sd") return OK;
    const v = this.s.journal.valeurs[champ];
    if (this.s.journal.cloture) this.dispatch("journal_modifie", { champ, valeur: v ?? null, avant: v ?? null });
    else this.dispatch("journal_champ", { champ, valeur: v ?? null });
    return OK;
  }
  // Un champ du journal change. Avant la clôture : « journal_champ » (brouillon). Après : « journal_modifie », horodaté, avec l'ancienne valeur.
  // Les identifiants « <champ>.rien » portent la case « Rien à signaler » (booléen).
  setJournal(champ, valeur) {
    if (!this.inJournal()) return KO("pas_de_journal");
    const def = this.journalDef(), base = champ.endsWith(".rien") ? champ.slice(0, -5) : champ;
    if (!def || !champParId(def, base)) return KO("champ_inconnu");
    if (champ !== base && !champParId(def, base).rien) return KO("champ_inconnu");
    const avant = this.s.journal.valeurs[champ];
    if (JSON.stringify(avant ?? null) === JSON.stringify(valeur ?? null) || (estVide(avant) && estVide(valeur))) return (this.s.journal.origine || {})[champ] === "sd" ? this.confirmJournal(champ) : OK;          // même valeur : confirme une proposition, sinon rien
    if (this.s.journal.cloture) this.dispatch("journal_modifie", { champ, valeur: valeur ?? null, avant: avant ?? null });
    else this.dispatch("journal_champ", { champ, valeur: valeur ?? null });
    return OK;
  }
  journalMissing() { return champsManquants(this.journalDef(), this.s.journal.valeurs, this.s.journal.origine || {}); }
  // Clôture : possible quand les champs obligatoires sont remplis ; peut être répétée (le journal reste modifiable).
  closeJournal() {
    if (!this.inJournal()) return KO("pas_de_journal");
    if (this.journalMissing().length) return KO("journal_incomplet");
    this.dispatch("journal_cloture", { n_champs: Object.keys(this.s.journal.valeurs).filter(k => !estVide(this.s.journal.valeurs[k])).length }); return OK;
  }
  journalExported(formats) { if (!this.inJournal() || !this.s.journal.cloture) return KO("journal_non_cloture"); this.dispatch("journal_exporte", { formats }); return OK; }

  // ---------- carte courante ----------
  cardElapsed() {
    const p = this.curPhase(), id = this.curCard(), s = this.s; if (!p || !id) return 0;
    const t0 = p.module === "cartes" ? s.cards[id].entered :  p.id === "discussion" ? s.cards[id].disc?.entered : p.id === "jugement" ? s.adapt[id]?.entered : s.cards[id].entered;
    return t0 ? this.now() - t0 : 0;
  }
  // À chaque changement de carte ou de phase, le zoom revient au zoom retenu pour le groupe (100 % si personne n'en a besoin). Chaque changement est journalisé.
  leaveZoom() {
    const z = this.s.zoom, g = groupZoom(this.s);
    if (z.niveau !== g || z.region !== 4) this.setZoom(g, 4);
  }
  advance(type, extra = {}) {
    const p = this.curPhase(), s = this.s, id = this.curCard();
    const rang = s.cursor[p.id] + 1;
    this.leaveZoom();
    this.dispatch(type, { phase: p.id, carte: id, rang, duree_ms: this.cardElapsed(), ...extra });
    const seq = s.seq[p.id], nxt = s.cursor[p.id] + 1;
    if (nxt < seq.length) this.dispatch("carte_debut", { phase: p.id, carte: seq[nxt], rang: nxt + 1 });
    else this.nextPhase();
  }
  isLastCard() { const p = this.curPhase(); return !!p && this.s.cursor[p.id] >= this.s.seq[p.id].length - 1; }
  canNext() {
    const p = this.curPhase(), id = this.curCard(), s = this.s;
    if (!p || !id || s.status !== "running") return false;
    if (p.module === "tri") return !!s.cards[id].question.statut;
    if (p.module === "jugement") { const a = s.adapt[id]; return a.tokens.filter(t => t.kind === "adapted").every(t => t.validated); }
    return p.module === "discussion" || p.module === "cartes";
  }
  canPrev() { const p = this.curPhase(); return !!p && p.module === "cartes" && this.s.status === "running" && this.s.cursor[p.id] > 0; }
  // Retour à la carte précédente (module « cartes » seulement) : les réponses, relances et la carte à problème déjà notées sont conservées.
  prevCard() {
    if (!this.canPrev()) return KO("pas_de_carte_precedente");
    const p = this.curPhase(), s = this.s, id = this.curCard(), i = s.cursor[p.id] - 1;
    this.leaveZoom(); this.dispatch("carte_retour", { phase: p.id, carte: id, vers: s.seq[p.id][i], rang: i + 1, duree_ms: this.cardElapsed() }); return OK;
  }
  nextCard() {
    if (!this.canNext()) {
      const p = this.curPhase();
      return KO(p && p.module === "tri" ? "question_requise" : "validation_requise");
    }
    this.advance("carte_suivante"); return OK;
  }
  skipCard(motif) {
    const p = this.curPhase();
    if (!p || !["tri", "discussion", "jugement", "cartes"].includes(p.module) || this.s.status !== "running") return KO("pas_de_carte");
    if (!NEXT_REASON_SKIP_MOTIFS.includes(motif)) return KO("motif_requis");
    this.advance("carte_sautee", { motif }); return OK;
  }

  // ---------- tri (et démo du tutoriel) ----------
  inTriLike() { const p = this.curPhase(); return !!p && (p.module === "tri" || p.module === "tutoriel") && this.s.status === "running"; }
  placeToken(tokenId, caseName) {
    if (!this.inTriLike()) return KO("pas_de_tri");
    if (!CASES.includes(caseName)) return KO("case_inconnue");
    const id = this.curCard(), c = this.s.cards[id], z = this.s.zoom;
    const existing = tokenId ? c.tokens.find(t => t.id === tokenId) : null;
    if (existing && existing.case === caseName) return OK;
    if (c.tokens.some(t => t.case === caseName && t !== existing)) return KO("case_occupee");
    if (!existing && c.tokens.length >= CASES.length) return KO("trop_de_miniatures");
    const miniature = existing ? existing.id : String(c.tokens.reduce((m, t) => Math.max(m, +t.id), 0) + 1);
    const source = existing && existing.case ? "repositionne" : (placedTokens(c).length ? "second" : "premier");
    this.dispatch("placement", { carte: id, miniature, case: caseName, source, zoom_niveau: z.niveau, zoom_region: z.region });
    return OK;
  }
  removeToken(tokenId) {
    if (!this.inTriLike()) return KO("pas_de_tri");
    const id = this.curCard(), c = this.s.cards[id];
    if (!c.tokens.some(t => t.id === tokenId)) return KO("miniature_inconnue");
    this.dispatch("retrait", { carte: id, miniature: tokenId }); return OK;
  }
  setCounts(counts) {
    if (!this.inTriLike()) return KO("pas_de_tri");
    const id = this.curCard(), c = this.s.cards[id];
    if (placedTokens(c).length < 2) return KO("effectifs_apres_deux");
    const e = {}; let total = 0;
    [...CASES, "abstention"].forEach(k => { e[k] = Math.max(0, Math.floor(+counts[k] || 0)); total += e[k]; });
    this.dispatch("effectifs", { carte: id, effectifs: e, presents: presentCount(this.s), total });
    return OK;
  }
  confirmQuestion() {
    if (!this.inTriLike() || this.curPhase().module !== "tri") return KO("pas_de_tri");
    const id = this.curCard(), c = this.s.cards[id];
    if (!placedTokens(c).length) return KO("placement_requis");
    if (c.question.statut) return KO("question_deja");
    this.dispatch("question_rituelle", { carte: id, statut: "posee", motif: null, presents: presentCount(this.s) });
    return OK;
  }
  skipQuestion(motif) {
    if (!this.inTriLike() || this.curPhase().module !== "tri") return KO("pas_de_tri");
    const id = this.curCard(), c = this.s.cards[id];
    if (!NEXT_REASON_SKIP_MOTIFS.includes(motif)) return KO("motif_requis");
    if (!placedTokens(c).length) return KO("placement_requis");
    if (c.question.statut) return KO("question_deja");
    this.dispatch("question_rituelle", { carte: id, statut: "passee", motif, presents: presentCount(this.s) });
    return OK;
  }

  // ---------- zoom ----------
  setZoom(niveau, region) {
    const z = this.s.zoom, id = this.curCard();
    if (!id || ![100, 150, 200].includes(niveau) || region < 0 || region > 8) return KO("zoom_invalide");
    if (niveau === 100) region = 4;
    if (z.niveau === niveau && z.region === region) return OK;
    this.dispatch("zoom", { carte: id, niveau, region, niveau_precedent: z.niveau, region_precedente: z.region,
      duree_precedente_ms: z.since ? this.now() - z.since : 0 });
    return OK;
  }

  // ---------- jugement des adaptations ----------
  inJuge() { const p = this.curPhase(); return !!p && p.module === "jugement" && this.s.status === "running"; }
  adaptToken(tokenId) { const a = this.s.adapt[this.curCard()]; return a && a.tokens.find(t => t.id === tokenId && t.kind === "adapted"); }
  moveAdapted(tokenId, caseName, zone) {
    if (!this.inJuge()) return KO("pas_de_jugement");
    const t = this.adaptToken(tokenId); if (!t) return KO("miniature_inconnue");
    if (!CASES.includes(caseName) || zone < 0 || zone > 2) return KO("case_inconnue");
    if (t.case === caseName && t.zone === zone) return OK;
    const z = this.s.zoom;
    this.dispatch("adaptation_placement", { carte: this.curCard(), miniature: tokenId, case: caseName, zone, pas: pas(caseName, zone), zoom_niveau: z.niveau, zoom_region: z.region });
    return OK;
  }
  shiftAdapted(tokenId, dir) {
    const t = this.adaptToken(tokenId); if (!t) return KO("miniature_inconnue");
    const p = shiftPos(t.case, t.zone, dir);
    return this.moveAdapted(tokenId, p.case, p.zone);
  }
  duplicateAdapted(tokenId) {
    if (!this.inJuge()) return KO("pas_de_jugement");
    const t = this.adaptToken(tokenId); if (!t) return KO("miniature_inconnue");
    const a = this.s.adapt[this.curCard()];
    this.dispatch("adaptation_duplication", { carte: this.curCard(), miniature: "a" + a.nextA, depuis: t.id, case: t.case, zone: t.zone, pas: pas(t.case, t.zone) });
    return OK;
  }
  removeAdapted(tokenId) {
    if (!this.inJuge()) return KO("pas_de_jugement");
    const t = this.adaptToken(tokenId); if (!t) return KO("miniature_inconnue");
    if (!t.duplique_de) return KO("retrait_interdit");
    this.dispatch("adaptation_retrait", { carte: this.curCard(), miniature: tokenId }); return OK;
  }
  validateAdapted(tokenId) {
    if (!this.inJuge()) return KO("pas_de_jugement");
    const t = this.adaptToken(tokenId); if (!t) return KO("miniature_inconnue");
    if (t.validated) return OK;
    this.dispatch("validation_adaptation", { carte: this.curCard(), miniature: tokenId, case: t.case, zone: t.zone, pas: pas(t.case, t.zone),
      depart_defaut: t.default_start, position_original: originalPos(this.s.adapt[this.curCard()], t) });
    return OK;
  }
  setGhost(visible) {
    if (!this.inJuge()) return KO("pas_de_jugement");
    const id = this.curCard(); if (this.s.adapt[id].ghost === visible) return OK;
    this.dispatch("repere_fantome", { carte: id, visible }); return OK;
  }

  // ---------- tutoriel ----------
  // Relevé : valeur nulle = retour à la valeur par défaut (marquée comme telle dans l'export)
  setReleve(participant, champ, valeur) {
    if (!(champ in RELEVE_DEFAUT) || !(participant in this.s.releve)) return KO("releve_invalide");
    const cur = this.s.releve[participant][champ];
    if ((valeur ?? null) === null && cur.par_defaut) return OK;
    if (valeur !== null && valeur !== undefined && cur.valeur === valeur && !cur.par_defaut) return OK;
    this.dispatch("releve", { participant, champ, valeur: valeur ?? null }); return OK;
  }
  // Zoom retenu pour le groupe (100 % ou 150 %) : appliqué tout de suite à la carte partagée, puis à chaque carte.
  setZoomGroupe(niveau) {
    if (![100, 150].includes(niveau)) return KO("zoom_invalide");
    if (this.s.zoom_groupe.niveau !== niveau || this.s.zoom_groupe.par_defaut) this.dispatch("zoom_groupe", { niveau });
    if (this.curCard()) this.setZoom(groupZoom(this.s), 4);
    return OK;
  }
}

function originalPos(a, t) {
  let cur = t;
  while (cur.duplique_de) cur = a.tokens.find(x => x.id === cur.duplique_de) || { id: cur.duplique_de };
  const o = a.tokens.find(x => x.kind === "original" && x.id === "o" + cur.id.slice(1));
  return o ? o.case + ":centre" : "inconnue";
}
function isDone(s, phaseId, id) {
  if (phaseId === "tri" || phaseId === "tutoriel" || isCartes(s, phaseId)) return s.cards[id].done;
  if (phaseId === "discussion") return !!s.cards[id].disc?.done;
  return !!s.adapt[id]?.done;
}
export { replay, CALIB };
