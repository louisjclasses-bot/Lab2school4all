// Scoville Deck (SD). Conçu par Jeremy Louis, développé avec Claude (Anthropic). Tous droits réservés. Licence à définir.
// Journal du modérateur (étape 10) : logique pure. Aucun DOM, aucun texte visible (les libellés sont des identifiants de chaînes).
// Spécification : docs/DEROULE_SD_v0.1.md, section 4. Les champs sont décrits dans data/journal/champs.json, copié dans l'en-tête de chaque séance.
//
// Valeurs : texte et liste = chaîne ; sélection multiple = tableau d'identifiants ; coches = tableau des cases cochées.
// La case « Rien à signaler » d'un champ est stockée sous l'identifiant « <champ>.rien » (booléen).

export const rienId = id => id + ".rien";
export const estVide = v => v == null || v === "" || v === false || (Array.isArray(v) && v.length === 0) || (typeof v === "string" && !v.trim());
export const tousLesChamps = def => def.blocs.flatMap(b => b.champs.map(c => ({ ...c, bloc: b.id })));
export const champParId = (def, id) => tousLesChamps(def).find(c => c.id === id) || null;

// Un champ est-il exigé, vu les valeurs saisies ? (indépendamment de sa valeur)
export function requisActif(f, valeurs) {
  const r = f.requis; if (!r) return false;
  switch (r.mode) {
    case "toujours": case "ou_rien": case "coches_ou_motif": return true;
    case "si_dans": return (r.valeurs || []).includes(valeurs[r.champ]);
    case "si_rempli": return !estVide(valeurs[r.champ]);
    default: return false;
  }
}
// Un champ est-il visible ? (0.2.0 : « visible_si » ; un champ caché n'est jamais exigé)
export const estVisible = (f, valeurs) => !f.visible_si || (f.visible_si.valeurs || []).includes(valeurs[f.visible_si.champ]);
// Un champ est-il à fournir, vu les valeurs saisies ? (obligatoire manquant = requis et vide)
// origine (0.2.0) : { champ: "sd" | "moderateur" } ; pour un champ exigé marqué « confirmation », une valeur proposée par SD et pas encore confirmée ne suffit pas.
export function champManque(f, valeurs, origine = {}) {
  const r = f.requis; if (!r) return false;
  const v = valeurs[f.id], vide = estVide(v), rien = !!valeurs[rienId(f.id)];
  let manque;
  switch (r.mode) {
    case "toujours": manque = vide; break;
    case "ou_rien": manque = vide && !rien; break;
    case "si_dans": manque = (r.valeurs || []).includes(valeurs[r.champ]) && vide; break;
    case "si_rempli": manque = !estVide(valeurs[r.champ]) && vide; break;
    case "coches_ou_motif": manque = (!Array.isArray(v) || v.length < f.options.length) && estVide(valeurs[r.motif]); break;
    default: manque = false;
  }
  return manque || (!vide && f.confirmation === true && origine[f.id] === "sd" && requisActif(f, valeurs));          // « confirmation » : choix du modérateur, une proposition ne suffit pas
}
export const aConfirmer = (f, valeurs, origine = {}) => !estVide(valeurs[f.id]) && origine[f.id] === "sd";
export const champsManquants = (def, valeurs, origine = {}) => tousLesChamps(def).filter(f => champManque(f, valeurs, origine)).map(f => f.id);

// État d'un bloc pour la barre de progression : rempli | rien (tout est « Rien à signaler ») | a_remplir (rien de saisi) | manquant (obligatoire manquant : un champ saisi, ou une tentative de clôture)
export function statutBloc(def, blocId, valeurs, tentative = false, origine = {}) {
  const champs = def.blocs.find(b => b.id === blocId).champs;
  const manque = champs.some(f => champManque(f, valeurs, origine));
  const saisi = champs.some(f => !estVide(valeurs[f.id]) || valeurs[rienId(f.id)]);
  if (manque) return saisi || tentative ? "manquant" : "a_remplir";
  const rienSeul = champs.filter(f => f.rien).length > 0 && champs.filter(f => f.rien).every(f => valeurs[rienId(f.id)]) && champs.filter(f => !f.rien).every(f => estVide(valeurs[f.id]));
  return rienSeul ? "rien" : saisi ? "rempli" : "a_remplir";
}

// Listes alimentées par la configuration de la séance : étapes (hors journal), participants P1 à P6, cartes du manifeste
export function sourceOptions(source, header) {
  if (source === "etapes") return header.config.phases.filter(p => p.module !== "journal" && p.actif !== false).map(p => p.id);
  if (source === "participants") return [...header.participants];
  if (source === "cartes") return header.cards.map(c => c.id);
  return [];
}

// ---------- Bloc A : récapitulatif en lecture seule, calculé depuis l'état de la séance (rien à retaper) ----------
const min1 = ms => (ms == null ? null : Math.round(ms / 6000) / 10);          // minutes, une décimale
export function bilanA(s, header) {
  const ratio = header.journal_def && header.journal_def.calculs ? header.journal_def.calculs.ecart_etape_ratio ?? null : null;
  const etapes = s.phases.filter(p => p.module !== "journal" && p.started).map(p => {
    const reel = p.active_ms != null ? p.active_ms : null;
    const prevu = p.planned_min != null ? p.planned_min * 60000 : null;
    // hors temps (0.2.0) : écart de plus de ecart_etape_ratio (20 %) avec la durée prévue ; pauses comprises ; null si le seuil n'est pas défini (anciennes séances)
    const hors = ratio == null || reel == null || !prevu ? null : reel > prevu * (1 + ratio) ? "longue" : reel < prevu * (1 - ratio) ? "courte" : null;
    return { id: p.id, module: p.module, prevu_min: p.planned_min, reel_min: min1(reel), ecart_min: reel != null && p.planned_min != null ? min1(reel - p.planned_min * 60000) : null, debut: new Date(p.started).toISOString(), actif: p.actif, hors_temps: hors };
  });
  const pauses = s.phases.filter(p => p.module === "pause" && p.started).map(p => ({ id: p.id, reel_min: min1(p.active_ms) }));
  const pratiques = s.phases.some(p => p.module === "cartes");          // profil « FG pratiques » : pas de tri, de discussion ni de jugement
  const cartes = s.order.map(id => {
    const c = s.cards[id], d = c.disc, a = s.adapt[id];
    if (pratiques) { const x = c.pratique; return { id, cartes: c.done ? (c.skipped ? "sautee" : "traitee") : "non_traitee", duree_ms: c.spent_ms || 0,
      reponses: x ? [...new Set(x.reponses.map(r => r.reponse))].filter(r => x.reponses.filter(y => y.reponse === r).reduce((acc, y) => y.actif, false)) : [], relances: x ? x.relances.length : 0,
      relance_passee: x && x.relance_passee ? x.relance_passee.motif : null, probleme: !!(x && x.probleme) }; }
    return { id, placements: c.tokens.filter(t => t.case).map(t => t.case), tri: c.done ? (c.skipped ? "sautee" : "traitee") : "non_traitee",
      question: c.question.statut, discussion: d ? (d.done ? (d.skipped ? "sautee" : "traitee") : "non_traitee") : null, jugement: a ? (a.done ? (a.skipped ? "sautee" : "traitee") : "non_traitee") : null };
  });
  const passees = s.order.map(id => ({ id, q: s.cards[id].question })).filter(x => x.q.statut === "passee");
  const releve = Object.values(s.releve), parDefaut = releve.every(r => Object.values(r).every(x => x.par_defaut));
  return {
    fg: { id: header.fg_id, pays: header.country, langue: header.language, population: header.population, outil: header.tool_version, guide: header.guide_version, debut: header.started_at, session: header.session_id },
    effectif: { au_go: s.effectif.au_go, minimum: s.effectif.minimum, a_la_fin: s.effectif.a_la_fin, mouvements: s.effectif.mouvements.map(m => ({ t: m.t, participant: m.participant, present: m.present })) },
    etapes, pauses, pause_globale_min: min1(s.pausedTotalMs), cartes,
    questions_passees: { n: passees.length, motifs: passees.map(x => ({ carte: x.id, motif: x.q.motif })) },
    incidents: s.incidents.map(i => ({ id: i.id, debut: i.t, type: i.type, duree_min: min1(i.duree_ms), ouvert: !i.ancien && i.fin === null })),
    reperes: s.reperes.map(r => ({ id: r.id, t: r.t, el: r.el, phase: r.phase, texte: r.texte, etiquettes: r.etiquettes || [] })),
    hors_temps: etapes.filter(e => e.hors_temps).map(e => ({ id: e.id, sens: e.hors_temps, prevu_min: e.prevu_min, reel_min: e.reel_min })),
    zoom: { niveau_groupe: s.zoom_groupe.niveau, par_defaut: s.zoom_groupe.par_defaut }, releve_par_defaut: parDefaut,
  };
}

// ---------- Propositions (0.2.0) : ce que SD peut déduire de la séance, à confirmer ou corriger par le modérateur ----------
// Fonction pure : s (état), header, ctx = { tr (chaînes), fmtClock (heure), exportOk (fichier final à jour), initiales (dernier « Rempli par » de ce poste) }.
// Retourne [{ champ, valeur, source }] ; « source » dit d'où vient la valeur (consigné dans l'événement journal_propose, puis dans l'export).
// Seuls les champs présents dans la définition du journal de la séance sont proposés.
export function propositions(s, header, ctx) {
  const def = header.journal_def; if (!def) return [];
  const connus = new Set(tousLesChamps(def).map(f => f.id)), out = [], tr = ctx.tr, heure = iso => ctx.fmtClock(Date.parse(iso)).slice(0, 5);
  const add = (champ, valeur, source) => { if (connus.has(champ) && !estVide(valeur)) out.push({ champ, valeur, source }); };
  const go = s.go ? new Date(s.go).toISOString() : "", tags = k => s.reperes.filter(r => (r.etiquettes || []).includes(k));
  const lieu = r => (r.phase ? tr("phase." + r.phase) : "") + (r.texte ? " : " + r.texte : "");
  // B. Statut : écourtée si une carte n'a pas été traitée ou a été sautée ; sinon menée en entier
  const nonTraitees = s.order.filter(id => !s.cards[id].done), sautees = s.order.filter(id => s.cards[id].done && s.cards[id].skipped);
  const statut = nonTraitees.length || sautees.length ? "ecourtee" : "entier";
  add("B.statut", statut, "cartes");
  if (statut === "ecourtee") add("B.statut_motif", tr("journal.p.statut_motif", { non: nonTraitees.length, sautees: sautees.length }), "cartes");
  // B. Données : à décider si l'effectif est descendu à 3 ou moins ; « oui » proposé pour une séance menée en entier
  const min = s.effectif.minimum;
  if (min && min.n <= 3) { add("B.donnees", "a_decider", "effectif"); add("B.donnees_motif", tr("journal.p.donnees_motif", { n: min.n, at: min.t ? heure(min.t) : "?" }), "effectif"); }
  else if (statut === "entier") add("B.donnees", "oui", "statut_et_effectif");
  // D. Fatigue : repères étiquetés « Fatigue »
  const fat = tags("fatigue");
  if (fat.length) { add("D.fatigue", "legere", "reperes"); add("D.fatigue_etape", [...new Set(fat.map(r => r.phase).filter(Boolean))], "reperes"); }
  // D. Dynamique et orientation : repères « Désaccord » et « Orientation possible »
  const des = tags("desaccord"), ori = tags("orientation");
  if (des.length) add("D.dynamique", tr("journal.p.desaccords", { liste: des.map(r => heure(r.t) + " " + lieu(r)).join(" ; ") }), "reperes");
  if (ori.length) add("D.orientation", ori.map(r => heure(r.t) + " " + lieu(r)).join(" ; "), "reperes");
  // E. Incidents non techniques : arrivées et départs après le Go, noms cités
  const mouv = s.effectif.mouvements.filter(m => go && m.t >= go), noms = tags("nom_cite"), types = [], desc = [];
  if (mouv.length) { types.push("arrivee_depart"); desc.push(mouv.map(m => tr(m.present ? "journal.p.arrivee" : "journal.p.depart", { p: m.participant, at: heure(m.t) })).join(", ")); }
  if (noms.length) { types.push("identifiant_cite"); desc.push(tr("journal.p.noms", { liste: noms.map(r => heure(r.t) + " " + lieu(r)).join(" ; ") })); }
  add("E.types", types, "presents_et_reperes"); add("E.description", desc.join(". "), "presents_et_reperes");
  // F. Cartes signalées « à problème » (touche P)
  add("F.cartes", s.order.filter(id => s.cards[id].pratique && s.cards[id].pratique.probleme), "cartes_a_probleme");
  // G. Vérifications que SD sait faire : fichier final à jour, marque de synchronisation posée
  add("G.verifs", [...(ctx.exportOk ? ["export_json"] : []), ...(s.sync.audio ? ["marque_sync"] : [])], "sd");
  if (ctx.initiales) add("G.rempli_par", ctx.initiales, "dernier_journal_de_ce_poste");
  return out;
}

// ---------- Export du journal (clôture) ----------
export function journalExport(def, s, header) {
  const j = s.journal, valeurs = {}, rien = {};
  for (const f of tousLesChamps(def)) { if (!estVide(j.valeurs[f.id])) valeurs[f.id] = j.valeurs[f.id]; if (j.valeurs[rienId(f.id)]) rien[f.id] = true; }
  return { format: "sd-journal-1", fg_id: header.fg_id, session_id: header.session_id, version_champs: def._meta.version, cloture: j.cloture ? j.cloture.t : null,
    cloture_n: j.clotures.length, champs: valeurs, rien_a_signaler: rien, modifications: j.modifs.map(m => ({ t: m.t, champ: m.champ, avant: m.avant ?? null, apres: m.valeur ?? null })), bloc_a: bilanA(s, header),
    // 0.2.0 : origine de chaque valeur (« sd » = proposée par SD et non confirmée, « moderateur » = saisie, confirmée ou corrigée) et propositions faites à l'ouverture
    origines: Object.fromEntries(Object.keys(valeurs).map(k => [k, (j.origine || {})[k] || "moderateur"])), propositions: (j.propositions || []).map(p => ({ t: p.t, champ: p.champ, valeur: p.valeur, source: p.source })) };
}
// Version lisible (Markdown). tr(clé, paramètres) vient de l'interface (i18n) ; aucun texte n'est écrit ici.
export function journalMarkdown(def, s, header, tr) {
  const j = s.journal, L = [], A = bilanA(s, header);
  const val = (f, v) => Array.isArray(v) ? v.map(x => optLabel(f, x, tr)).join(", ") : f.liste ? tr("journal.o." + f.liste + "." + v) : String(v);
  L.push("# " + tr("journal.md.title", { fg: header.fg_id }), "");
  L.push("## " + tr("journal.b.A"), "", "- " + tr("journal.md.fg", { id: A.fg.id, pays: A.fg.pays, langue: A.fg.langue, population: A.fg.population }),
    "- " + tr("journal.md.versions", { outil: A.fg.outil, guide: A.fg.guide }),
    "- " + tr("journal.md.effectif", { go: A.effectif.au_go ?? "?", min: A.effectif.minimum ? A.effectif.minimum.n : "?", fin: A.effectif.a_la_fin ?? "?" }),
    "- " + tr("journal.md.incidents", { n: A.incidents.length }), "- " + tr("journal.md.reperes", { n: A.reperes.length }), "");
  for (const b of def.blocs) {
    L.push("## " + tr("journal.b." + b.id), "");
    for (const f of b.champs) {
      const v = j.valeurs[f.id], r = j.valeurs[rienId(f.id)];
      if (r) L.push("- **" + tr("journal.f." + f.id) + "** : " + tr("journal.rien"));
      else if (!estVide(v)) L.push("- **" + tr("journal.f." + f.id) + "** : " + val(f, v) + ((j.origine || {})[f.id] === "sd" ? " " + tr("journal.md.propose") : ""));
    }
    L.push("");
  }
  if (j.modifs.length) { L.push("## " + tr("journal.md.modifs"), ""); j.modifs.forEach(m => L.push("- " + m.t + " : " + tr("journal.f." + m.champ))); L.push(""); }
  L.push("_" + tr("journal.md.close", { t: j.cloture ? j.cloture.t : "" }) + "_", "");
  return L.join("\n");
}
function optLabel(f, x, tr) {
  if (f.liste) return tr("journal.o." + f.liste + "." + x);
  if (f.type === "coches") return tr("journal.o.verifs." + x);
  return f.source === "etapes" ? tr("phase." + x) : x;
}
