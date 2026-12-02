// Scoville Deck (SD). Conçu par Jeremy Louis, développé avec Claude (Anthropic). Tous droits réservés. Licence à définir.
// Plan du FG : somme des durées des étapes actives, contrôle contre la durée attendue (information, jamais un blocage).
// Une étape peut porter "actif": false : elle reste listée dans le plan mais est sautée à l'exécution.
export function planSummary(cfg, expected) {
  const act = cfg.phases.filter(p => p.actif !== false && p.planned_min != null);
  const total = act.reduce((a, p) => a + p.planned_min, 0), breaks = act.filter(p => p.module === "pause").reduce((a, p) => a + p.planned_min, 0);
  return { total, breaks, work: total - breaks, expected, ok: expected == null || total === expected };
}
