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

// Un champ est-il à fournir, vu les valeurs saisies ? (obligatoire manquant = requis et vide)
export function champManque(f, valeurs) {
  const r = f.requis; if (!r) return false;
  const v = valeurs[f.id], vide = estVide(v), rien = !!valeurs[rienId(f.id)];
  switch (r.mode) {
    case "toujours": return vide;
    case "ou_rien": return vide && !rien;
    case "si_dans": return (r.valeurs || []).includes(valeurs[r.champ]) && vide;
    case "si_rempli": return !estVide(valeurs[r.champ]) && vide;
    case "coches_ou_motif": return (!Array.isArray(v) || v.length < f.options.length) && estVide(valeurs[r.motif]);
    default: return false;
  }
}
export const champsManquants = (def, valeurs) => tousLesChamps(def).filter(f => champManque(f, valeurs)).map(f => f.id);

// État d'un bloc pour la barre de progression : rempli | rien (tout est « Rien à signaler ») | a_remplir (rien de saisi) | manquant (obligatoire manquant : un champ saisi, ou une tentative de clôture)
export function statutBloc(def, blocId, valeurs, tentative = false) {
  const champs = def.blocs.find(b => b.id === blocId).champs;
  const manque = champs.some(f => champManque(f, valeurs));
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
  const etapes = s.phases.filter(p => p.module !== "journal" && p.started).map(p => {
    const reel = p.active_ms != null ? p.active_ms : null;
    return { id: p.id, module: p.module, prevu_min: p.planned_min, reel_min: min1(reel), ecart_min: reel != null && p.planned_min != null ? min1(reel - p.planned_min * 60000) : null, debut: new Date(p.started).toISOString(), actif: p.actif };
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
    reperes: s.reperes.map(r => ({ id: r.id, t: r.t, el: r.el, phase: r.phase, texte: r.texte })),
    zoom: { niveau_groupe: s.zoom_groupe.niveau, par_defaut: s.zoom_groupe.par_defaut }, releve_par_defaut: parDefaut,
  };
}

// ---------- Export du journal (clôture) ----------
export function journalExport(def, s, header) {
  const j = s.journal, valeurs = {}, rien = {};
  for (const f of tousLesChamps(def)) { if (!estVide(j.valeurs[f.id])) valeurs[f.id] = j.valeurs[f.id]; if (j.valeurs[rienId(f.id)]) rien[f.id] = true; }
  return { format: "sd-journal-1", fg_id: header.fg_id, session_id: header.session_id, version_champs: def._meta.version, cloture: j.cloture ? j.cloture.t : null,
    cloture_n: j.clotures.length, champs: valeurs, rien_a_signaler: rien, modifications: j.modifs.map(m => ({ t: m.t, champ: m.champ, avant: m.avant ?? null, apres: m.valeur ?? null })), bloc_a: bilanA(s, header) };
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
      else if (!estVide(v)) L.push("- **" + tr("journal.f." + f.id) + "** : " + val(f, v));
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
