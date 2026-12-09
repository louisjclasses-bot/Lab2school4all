// Scoville Deck (SD). Conçu par Jeremy Louis, développé avec Claude (Anthropic). Tous droits réservés. Licence à définir.
// Journal du modérateur (étape 10) : la page. Construite une fois, puis mise à jour en place (jamais reconstruite pendant la saisie,
// pour ne pas perdre le curseur). Tous les textes viennent de i18n ; la logique est dans journal_logic.js ; l'état est dans le journal de séance.
// Contexte c : { session, header, t, el, fmtClock, training, onClose, onDownload, onError }.
//
// 0.9.0 (revue d'ergonomie du 8 décembre 2026, option J1) : une page en deux temps, décrite par data/journal/champs.json (version 0.2.0).
//   « Avant de partir » (bloc AV, quelques confirmations) ; « Ce que SD a noté » (bloc A, calculé, replié) ; « Si besoin, maintenant ou plus tard » (bloc PL, replié) ;
//   « Vérifications après la séance » (bloc VE). Les valeurs proposées par SD portent la mention « proposé par SD » et un bouton « Confirmer ».
//   Un journal d'une séance plus ancienne (définition 0.1.0, copiée dans son en-tête) s'affiche comme avant : blocs A à G ouverts.
import { aConfirmer, bilanA, champManque, champsManquants, estVide, estVisible, requisActif, rienId, sourceOptions, statutBloc } from "./journal_logic.js";

const ICO = { rempli: "check", rien: "circle", a_remplir: "circle", manquant: "warn" };
const domId = id => "jf-" + id.replace(/\./g, "-");
const nouvelleForme = def => def.blocs.some(b => b.affichage);          // définition 0.2.0 et suivantes

// Options (identifiant, libellé) d'une liste, d'une source de la configuration ou d'une série de cases
function options(f, c) {
  const def = c.session.journalDef(), t = c.t;
  if (f.liste) return def.listes[f.liste].map(v => [v, t("journal.o." + f.liste + "." + v)]);
  if (f.type === "coches") return f.options.map(v => [v, t("journal.o.verifs." + v)]);
  return sourceOptions(f.source, c.header).map(v => [v, f.source === "etapes" ? t("phase." + v) : v]);
}
function namesWarn(c) { return c.el("span", { class: "warnmsg" }, c.el("span", { class: "ico warn", "aria-hidden": "true" }), c.t("journal.names")); }

function field(f, c) {
  const { el, t, session: S } = c, v = S.s.journal.valeurs[f.id], id = domId(f.id), set = val => { const r = S.setJournal(f.id, val); if (!r.ok) c.onError(r); };
  const head = el("span", { class: "jf-l", id: id + "-l" }, t("journal.f." + f.id), el("span", { class: "jf-req", dataset: { req: f.id } }));
  let body;
  if (f.type === "liste" && f.rendu === "boutons") {          // une liste courte : un clic (le même bouton sur une valeur proposée la confirme)
    body = el("div", { class: "jf-btns", role: "group", "aria-labelledby": id + "-l" }, ...options(f, c).map(([val, lab]) =>
      el("button", { type: "button", class: "btn jf-btn", "aria-pressed": String(v === val), dataset: { champ: f.id, val }, onclick: () => set(val) }, lab)));
  } else if (f.type === "liste") {
    body = el("select", { id, dataset: { champ: f.id }, "aria-labelledby": id + "-l", onchange: e => set(e.target.value || null) },
      el("option", { value: "" }, t("journal.select.none")), ...options(f, c).map(([val, lab]) => el("option", { value: val, selected: v === val }, lab)));
  } else if (f.type === "texte" || f.type === "texte_court") {
    const tag = f.type === "texte" ? "textarea" : "input", a = { id, dataset: { champ: f.id }, "aria-labelledby": id + "-l", maxlength: f.type === "texte" ? "2000" : "200", autocomplete: "off" };
    if (tag === "textarea") a.rows = "2"; else a.type = "text";
    const x = el(tag, a); x.value = v || "";
    let timer = null;
    x.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(() => set(x.value), 700); });        // enregistrement automatique en brouillon
    x.addEventListener("blur", () => { clearTimeout(timer); set(x.value); });
    body = el("div", {}, x, namesWarn(c));
  } else {        // multi et coches : cases à cocher
    body = el("div", { class: "jf-checks", role: "group", "aria-labelledby": id + "-l" }, ...options(f, c).map(([val, lab], i) => el("label", { class: "jf-chk" },
      el("input", { type: "checkbox", id: id + "-" + i, dataset: { champ: f.id, val }, checked: Array.isArray(v) && v.includes(val),
        onchange: e => { const cur = new Set(S.s.journal.valeurs[f.id] || []); e.target.checked ? cur.add(val) : cur.delete(val); set(options(f, c).map(o => o[0]).filter(x => cur.has(x))); } }), lab)));
  }
  const rien = f.rien ? el("label", { class: "jf-chk jf-rien" }, el("input", { type: "checkbox", id: id + "-rien", dataset: { champ: rienId(f.id) }, checked: !!S.s.journal.valeurs[rienId(f.id)],
    onchange: e => { const r = S.setJournal(rienId(f.id), e.target.checked); if (!r.ok) c.onError(r); } }), t("journal.rien")) : null;
  // Valeur proposée par SD : mention, source, bouton « Confirmer » (mis à jour par refreshJournal)
  const prop = el("div", { class: "jf-prop", dataset: { prop: f.id }, hidden: true }, el("span", { class: "jf-prop-l" }, t("journal.propose")), el("span", { class: "jf-prop-src" }),
    el("button", { type: "button", class: "btn jf-ok", dataset: { act: "journal-confirm", confirm: f.id }, onclick: () => { const r = S.confirmJournal(f.id); if (!r.ok) c.onError(r); } }, t("journal.confirmer")));
  return el("div", { class: "jf", dataset: { field: f.id } }, head, prop, body, rien);
}

// Bloc A : récapitulatif calculé depuis l'état de la séance (lecture seule)
function blocA(c) {
  const { el, t, fmtClock } = c, A = bilanA(c.session.s, c.header), st = k => t("journal.a.st." + k), li = x => el("li", {}, x);
  const mouv = A.effectif.mouvements.filter(m => m.t >= (A.fg.debut || "")).map(m => t(m.present ? "journal.a.mouv.in" : "journal.a.mouv.out", { p: m.participant, at: fmtClock(Date.parse(m.t)) }));
  return el("div", { class: "jA" },
    el("p", { class: "hint" }, t("journal.a.readonly")),
    A.hors_temps && A.hors_temps.length ? el("p", { class: "jA-hors" }, el("strong", {}, t("journal.a.hors") + " : "), A.hors_temps.map(h => t("journal.a.hors." + h.sens, { nom: t("phase." + h.id), prevu: h.prevu_min, reel: h.reel_min })).join(" ; ")) : null,
    el("ul", {}, li(t("journal.a.fg", { id: A.fg.id, pays: A.fg.pays, langue: A.fg.langue, pop: A.fg.population })), li(t("journal.a.date", { date: (A.fg.debut || "").slice(0, 10) })),
      li(t("journal.a.versions", { outil: A.fg.outil, guide: A.fg.guide })),
      li(t("journal.a.effectif", { go: A.effectif.au_go ?? "?", min: A.effectif.minimum ? A.effectif.minimum.n : "?", fin: A.effectif.a_la_fin ?? "?" })),
      li(t("journal.a.mouvements", { liste: mouv.length ? mouv.join(", ") : t("journal.a.aucun") }))),
    el("h3", {}, t("journal.a.etapes")),
    el("ul", { class: "jA-etapes" }, ...A.etapes.map(e => li(t("journal.a.etape", { nom: t("phase." + e.id), prevu: e.prevu_min ?? "?", reel: e.reel_min ?? "?", ecart: e.ecart_min ?? "?" })))),
    el("ul", {}, li(t("journal.a.pauses", { liste: A.pauses.length ? A.pauses.map(p => t("phase." + p.id) + " " + (p.reel_min ?? "?") + " min").join(", ") : t("journal.a.aucun"), globale: A.pause_globale_min ?? 0 }))),
    el("h3", {}, t(A.cartes.some(k => k.cartes) ? "journal.a.cartes.pratiques" : "journal.a.cartes")),
    el("ul", { class: "jA-cartes" }, ...A.cartes.map(k => k.cartes ? li(t("journal.a.carte.pratiques", { id: k.id, statut: t("journal.a.st." + k.cartes), relances: k.relances })
      + (k.relance_passee ? " ; " + t("journal.a.relance.passee", { motif: t("motif." + k.relance_passee) }) : "") + (k.probleme ? " ; " + t("journal.a.probleme.carte") : "")) : li(t("journal.a.carte", { id: k.id, placements: k.placements.length ? k.placements.map(x => t("case." + x)).join(", ") : t("journal.a.aucun"), tri: st(k.tri),
      disc: k.discussion ? st(k.discussion) : t("journal.a.na"), juge: k.jugement ? st(k.jugement) : t("journal.a.na") })))),
    A.cartes.some(k => k.cartes) ? el("p", { class: "jA-problemes" }, el("strong", {}, t("journal.a.problemes") + " : "), A.cartes.filter(k => k.probleme).map(k => k.id).join(", ") || t("journal.a.aucun")) : null,
    el("ul", {}, li(t("journal.a.questions", { n: A.questions_passees.n, motifs: A.questions_passees.n ? " (" + A.questions_passees.motifs.map(m => m.carte + " : " + t("motif." + m.motif)).join(", ") + ")" : "" })),
      li(t("journal.a.incidents", { n: A.incidents.length })),
      ...A.incidents.map(i => li(t("journal.a.incident", { id: i.id || "-", at: fmtClock(Date.parse(i.debut)), type: t("incident.type." + i.type), duree: i.duree_min ?? "?", ouvert: i.ouvert ? t("journal.a.incident.open") : "" }))),
      li(t("journal.a.reperes", { n: A.reperes.length })),
      li(t("journal.a.zoom", { niveau: A.zoom.niveau_groupe, defaut: A.zoom.par_defaut ? t("journal.a.defaut") : "", releve: t(A.releve_par_defaut ? "journal.a.releve.defaut" : "journal.a.releve.saisi") }))),
    reperes(c));
}
// Repères horodatés, avec leurs étiquettes (0.9.0)
function reperes(c) {
  const { el, t, fmtClock, session: S } = c, list = S.s.reperes;
  return el("div", { class: "jrep" }, el("h3", {}, t("journal.reperes.title")), list.length ? el("ul", {}, ...list.map(r => el("li", {}, fmtClock(Date.parse(r.t)) + " · " + (r.phase ? t("phase." + r.phase) : "")
    + ((r.etiquettes || []).length ? " · " + r.etiquettes.map(k => t("repere.tag." + k)).join(", ") : "") + (r.texte ? " · " + r.texte : "")))) : el("p", { class: "hint" }, t("journal.reperes.none")));
}

export function buildJournal(c) {
  const { el, t, session: S, header } = c, def = S.journalDef(), neuf = nouvelleForme(def);
  const ordre = neuf ? def.blocs.flatMap(b => b.id === "AV" ? [b.id, "A"] : [b.id]) : ["A", ...def.blocs.map(b => b.id)];          // nouvelle forme : « Ce que SD a noté » après « Avant de partir »
  const nav = el("nav", { class: "jnav", "aria-label": t("journal.nav") }, ...ordre.map(b => el("a", { href: "#jb-" + b, class: "jlink", dataset: { bloc: b }, title: t("journal.go", { name: t("journal.b." + b) }) },
    el("span", { class: "ico circle", "aria-hidden": "true" }), el("span", { class: "jl-name" }, t("journal.b." + b)), el("span", { class: "jl-st" }))));
  const bar = el("header", { class: "bar jbar" }, el("strong", {}, header.fg_id), el("span", { class: "phase-name" }, t("journal.title")), nav, el("span", { class: "grow" }),
    el("span", { class: "jclose-hint", role: "status" }),
    el("button", { type: "button", class: "btn primary", dataset: { act: "journal-close" }, onclick: c.onClose }, t("journal.close")));
  const sections = ordre.map(id => {
    if (id === "A") {          // replié dans la nouvelle forme : tout y est calculé, rien à saisir
      return neuf ? el("details", { class: "card jbloc", id: "jb-A", dataset: { bloc: "A" } }, el("summary", {}, t("journal.b.A"), el("span", { class: "jsum-hint" }, t("journal.a.resume"))), blocA(c))
        : el("section", { class: "card jbloc", id: "jb-A", dataset: { bloc: "A" } }, el("h2", {}, t("journal.b.A")), blocA(c));
    }
    const b = def.blocs.find(x => x.id === id), champs = b.champs.map(f => field(f, c)), rep = !neuf && (b.id === "D" || b.id === "E") ? reperes(c) : null;
    if (b.affichage === "replie") return el("details", { class: "card jbloc", id: "jb-" + b.id, dataset: { bloc: b.id } }, el("summary", {}, t("journal.b." + b.id), el("span", { class: "jsum-hint", dataset: { sumProp: b.id } })), ...champs);
    return el("section", { class: "card jbloc", id: "jb-" + b.id, dataset: { bloc: b.id } }, el("h2", {}, t("journal.b." + b.id)), neuf ? el("p", { class: "hint" }, t("journal.b." + b.id + ".hint")) : null, rep, ...champs,
      b.id === "G" || b.id === "VE" ? el("p", { class: "hint jdate" }) : null);
  });
  const after = el("section", { class: "card jafter", dataset: { jafter: "1" }, hidden: true });
  return el("div", { class: "journal" + (neuf ? " jneuf" : "") }, bar, c.training ? el("p", { class: "jtrain", role: "note" }, t("journal.practice")) : null, el("main", { class: "jmain" }, el("p", { class: "hint" }, t("journal.draft")), ...sections, after));
}

// Mise à jour en place : valeurs (hors du champ en cours de saisie), propositions, visibilité, progression des blocs, champs obligatoires, bouton de clôture, état après clôture
export function refreshJournal(root, c) {
  const { el, t, session: S, fmtClock } = c, def = S.journalDef(), s = S.s, j = s.journal, tent = !!root.dataset.tentative, org = j.origine || {};
  const all = def.blocs.flatMap(b => b.champs), actif = document.activeElement;
  for (const b of def.blocs) {
    const a = root.querySelector(`.jlink[data-bloc=${b.id}]`), st = statutBloc(def, b.id, j.valeurs, tent, org);
    if (a) { a.dataset.st = st; a.querySelector(".ico").className = "ico " + ICO[st]; a.querySelector(".jl-st").textContent = t("journal.st." + st); }
    const sum = root.querySelector(`[data-sum-prop="${b.id}"]`);
    if (sum) { const n = b.champs.filter(f => aConfirmer(f, j.valeurs, org)).length; sum.textContent = n ? t("journal.sum.propose", { n }) : t("journal.sum.facultatif"); }
  }
  const la = root.querySelector(".jlink[data-bloc=A]"); if (la) { la.dataset.st = "rempli"; la.querySelector(".ico").className = "ico check"; la.querySelector(".jl-st").textContent = t("journal.a.readonly").split(":")[0]; }
  for (const f of all) {
    const v = j.valeurs[f.id], box = root.querySelector(`[data-field="${f.id}"]`); if (!box) continue;
    // valeurs : la page suit l'état (propositions arrivées après la construction, reprise), sauf le champ en cours de saisie
    for (const x of box.querySelectorAll("[data-champ]")) {
      if (x === actif) continue;
      const ch = x.dataset.champ, val = j.valeurs[ch];
      if (x.tagName === "BUTTON") x.setAttribute("aria-pressed", String(val === x.dataset.val));
      else if (x.type === "checkbox") x.checked = x.dataset.val ? Array.isArray(val) && val.includes(x.dataset.val) : !!val;
      else if ((x.value || "") !== (val ?? "")) x.value = val ?? "";
    }
    const prop = box.querySelector(`[data-prop="${f.id}"]`), propose = aConfirmer(f, j.valeurs, org);
    if (prop) { prop.hidden = !propose; const src = (j.propositions || []).filter(p => p.champ === f.id).pop(); prop.querySelector(".jf-prop-src").textContent = src && src.source ? t("journal.source." + src.source) : ""; }
    box.classList.toggle("propose", propose);
    box.hidden = !estVisible(f, j.valeurs);
    const req = root.querySelector(`[data-req="${f.id}"]`), manque = champManque(f, j.valeurs, org);
    const needed = requisActif(f, j.valeurs);
    if (req) req.textContent = needed ? " *" : "";
    box.classList.toggle("manque", manque && (tent || !estVide(v)) && !propose); box.dataset.manque = manque ? "1" : "0";
  }
  const missing = champsManquants(def, j.valeurs, org), closeBtn = root.querySelector("[data-act=journal-close]");
  const nConf = all.filter(f => champManque(f, j.valeurs, org) && aConfirmer(f, j.valeurs, org)).length, nVide = missing.length - nConf;
  closeBtn.disabled = missing.length > 0; closeBtn.textContent = t(j.cloture ? "journal.reclose" : "journal.close");
  root.querySelector(".jclose-hint").textContent = !missing.length ? "" : nConf && nVide ? t("journal.close.hint.deux", { n: nVide, c: nConf }) : nConf ? t("journal.close.hint.confirmer", { n: nConf }) : t("journal.close.hint", { n: nVide });
  const date = root.querySelector(".jdate"); if (date) date.textContent = t("journal.by.at", { at: new Date(S.now()).toLocaleString() });
  const after = root.querySelector("[data-jafter]"); after.hidden = !j.cloture;
  if (j.cloture) {
    after.replaceChildren(el("h2", {}, t("journal.closed", { at: new Date(j.cloture.t).toLocaleString() })),
      c.training ? null : el("button", { type: "button", class: "btn primary", dataset: { act: "journal-download" }, onclick: c.onDownload }, t("journal.export")), c.training ? null : el("p", { class: "hint" }, t("journal.export.hint")),
      j.modifs.length ? el("div", { class: "jmods" }, el("h3", {}, t("journal.mod.title", { n: j.modifs.length })), el("ul", {}, ...j.modifs.map(m => el("li", {}, fmtClock(Date.parse(m.t)) + " · " + t("journal.f." + m.champ.replace(/\.rien$/, "")))))) : null);
  }
}
export const markTentative = root => { root.dataset.tentative = "1"; };
