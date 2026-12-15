'use strict';

const test = require('node:test');
const assert = require('node:assert');
const S = require('../lib/season');

const cfg = S.normalizeConfig({});

/** Jours remplis avec une moyenne (et min/max) donnés. */
function fill(days, from, n, mean, spread = 4) {
  let out = days || {};
  for (let i = 0; i < n; i += 1) {
    const k = S.addDays(from, i);
    for (let j = 0; j < 30; j += 1) out = S.addSample(out, k, mean + (j % 2 ? spread : -spread));
  }
  return out;
}

test('réglages : valeurs par défaut et bornes', () => {
  assert.deepStrictEqual(cfg.dates, {
    winter: '12-01', spring: '03-01', summer: '06-01', autumn: '09-01',
  });
  const c = S.normalizeConfig({
    window: 99, meanDays: 0, dates: { spring: '02-30', summer: '05-15' }, sensor: { device: 'x', capability: 'onoff' },
  });
  assert.strictEqual(c.window, 45);
  assert.strictEqual(c.meanDays, 1);
  assert.strictEqual(c.dates.spring, '03-01');
  assert.strictEqual(c.dates.summer, '05-15');
  assert.strictEqual(c.sensor, null);
});

test('saison calendrier', () => {
  assert.deepStrictEqual(S.nominalSeason('2026-12-05', cfg.dates), { season: 'winter', since: '2026-12-01' });
  assert.deepStrictEqual(S.nominalSeason('2027-02-28', cfg.dates), { season: 'winter', since: '2026-12-01' });
  assert.deepStrictEqual(S.nominalSeason('2027-03-01', cfg.dates), { season: 'spring', since: '2027-03-01' });
  assert.deepStrictEqual(S.nominalSeason('2026-11-30', cfg.dates), { season: 'autumn', since: '2026-09-01' });
  assert.deepStrictEqual(S.nextNominal('winter', '2026-11-20', cfg.dates), { season: 'spring', date: '2027-03-01' });
});

test('sans température : dates de référence exactes ; avec moyenne, passage forcé en fin de fenêtre', () => {
  const start = S.autoSeason(null, '2027-02-20', null, cfg);
  assert.strictEqual(start.season, 'winter');
  assert.strictEqual(start.reason, 'start');
  // sans moyenne (pas de sonde, pas de mesures), le printemps arrive le 1er mars
  assert.strictEqual(S.autoSeason(start, '2027-02-28', null, cfg).season, 'winter');
  const sp = S.autoSeason(start, '2027-03-01', null, cfg);
  assert.deepStrictEqual([sp.season, sp.since, sp.reason], ['spring', '2027-03-01', 'date']);
  // rattrapage sans moyenne : chaque saison démarre à sa date de référence
  const late = S.autoSeason(start, '2027-06-10', null, cfg);
  assert.deepStrictEqual([late.season, late.since], ['summer', '2027-06-01']);
  // avec une moyenne qui ne remplit pas la condition, le printemps attend le 22 mars (1er mars + 21 j)
  assert.strictEqual(S.autoSeason(start, '2027-03-21', 5, cfg).season, 'winter');
  const forced = S.autoSeason(start, '2027-03-22', 5, cfg);
  assert.deepStrictEqual([forced.season, forced.since, forced.reason], ['spring', '2027-03-22', 'date']);
  // prochain passage annoncé
  assert.deepStrictEqual(S.upcoming(start, cfg, true), {
    season: 'spring', earliest: '2027-03-01', nominal: '2027-03-01', latest: '2027-03-01', fixed: true, threshold: 10, direction: 'above',
  });
  assert.strictEqual(S.upcoming(start, cfg).fixed, false);
  // fenêtre 0 : dates fixes
  const fixed = S.normalizeConfig({ window: 0 });
  assert.strictEqual(S.autoSeason(start, '2027-03-01', null, fixed).season, 'spring');
});

test('avance et retard selon la moyenne', () => {
  const w = { season: 'winter', since: '2026-12-01' };
  // trop tôt : 7 février, même s'il fait doux
  assert.strictEqual(S.autoSeason(w, '2027-02-07', 14, cfg).season, 'winter');
  // dans la fenêtre (à partir du 8 février) avec moyenne ≥ 10 °C
  const sp = S.autoSeason(w, '2027-02-08', 10, cfg);
  assert.deepStrictEqual([sp.season, sp.since, sp.reason], ['spring', '2027-02-08', 'temperature']);
  // pas de retour en arrière : un coup de froid ne ramène pas l'hiver
  assert.strictEqual(S.autoSeason(sp, '2027-02-20', 2, cfg).season, 'spring');
  // l'été attend 18 °C de moyenne
  assert.strictEqual(S.autoSeason(sp, '2027-05-20', 17.9, cfg).season, 'spring');
  assert.strictEqual(S.autoSeason(sp, '2027-05-20', 18, cfg).season, 'summer');
  // automne : moyenne < 15 °C
  const su = { season: 'summer', since: '2027-06-01' };
  assert.strictEqual(S.autoSeason(su, '2027-08-15', 14, cfg).season, 'autumn');
  assert.strictEqual(S.autoSeason(su, '2027-08-10', 14, cfg).season, 'summer'); // avant la fenêtre (11 août)
});

test('rattrapage après un long arrêt', () => {
  // sans mesures pendant l'arrêt : chaque saison a démarré à sa date de référence
  const r = S.autoSeason({ season: 'autumn', since: '2026-09-01' }, '2027-07-01', null, cfg);
  assert.strictEqual(r.season, 'summer');
  assert.strictEqual(r.since, '2027-06-01');
});

test('moyenne glissante : jours complets seulement', () => {
  let days = fill({}, '2026-11-25', 5, 8);
  assert.strictEqual(S.rollingMean(days, '2026-11-30', 5), 8);
  assert.strictEqual(S.rollingMean(days, '2026-11-30', 6), null);
  days = S.addSample(days, '2026-11-30', 30); // jour en cours ignoré
  assert.strictEqual(S.rollingMean(days, '2026-11-30', 5), 8);
  // un jour incomplet est sauté, on cherche plus loin
  days = fill(days, '2026-11-20', 1, 2);
  days['2026-11-27'].n = 3;
  assert.strictEqual(S.rollingMean(days, '2026-11-30', 5), 6.8);
  // seulement 35 jours conservés
  const kept = S.addSample(days, '2027-01-10', 1);
  assert.ok(!kept['2026-11-20']);
});

test('canicule : indicateur sur 3 jours, 18 h, hystérésis', () => {
  const hw = cfg.heatwave;
  let days = fill({}, '2027-07-10', 3, 27, 7); // min 20, max 34
  const ind = S.heatIndicator(days, '2027-07-13', 10, 3); // avant 18 h : jusqu'à hier
  assert.deepStrictEqual(ind, { max: 34, min: 20, end: '2027-07-12' });
  assert.strictEqual(S.heatwaveAuto(false, ind, hw), true);
  assert.deepStrictEqual(S.heatIndicator(days, '2027-07-13', 19, 3), ind); // 1.0.0 : aujourd'hui sans relevés → jusqu'à hier
  // fin : moyenne des maxima < 32 °C (33 − 1)
  days = fill(days, '2027-07-13', 1, 22, 5); // min 17, max 27
  const ind2 = S.heatIndicator(days, '2027-07-13', 19, 3);
  assert.strictEqual(ind2.max, 31.7);
  assert.strictEqual(S.heatwaveAuto(true, ind2, hw), false);
  assert.strictEqual(S.heatwaveAuto(true, { max: 32.5, min: 19.5 }, hw), true); // dans l'hystérésis
  assert.strictEqual(S.heatwaveAuto(true, null, hw), true); // pas de mesure : on garde
  assert.strictEqual(S.heatwaveAuto(true, ind, { ...hw, auto: false }), false);
});

test('état en vigueur : manuel, canicule seulement en été', () => {
  const st = S.normalizeState({ auto: { season: 'summer', since: '2027-06-01' }, heatwave: { auto: true } });
  assert.deepStrictEqual(S.effective(st), {
    season: 'summer', seasonSource: 'auto', heatwave: true, heatwaveSource: 'auto',
  });
  st.heatwave.manual = false;
  assert.strictEqual(S.effective(st).heatwave, false);
  assert.strictEqual(S.effective(st).heatwaveSource, 'manual');
  st.manual = 'autumn';
  assert.deepStrictEqual(S.effective(st), {
    season: 'autumn', seasonSource: 'manual', heatwave: false, heatwaveSource: 'auto',
  });
});
