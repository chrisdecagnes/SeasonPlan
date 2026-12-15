'use strict';

const test = require('node:test');
const assert = require('node:assert');
const A = require('../lib/alerts');
const W = require('../lib/weather');
const { fakeWeather, fakeVigilance } = require('../bench/weather-fixture');
const { startApp } = require('../bench/sim');

const NOW = Date.parse('2026-12-05T09:07:00Z');
const H = 3600000;
const hourStart = Math.floor(NOW / H) * H;

test('vigilance : département + littoral, créneaux J et J+1 fusionnés, vert ignoré', () => {
  const v = A.parseVigilance(fakeVigilance(NOW), '13');
  assert.strictEqual(v.alerts.length, 2);
  const wind = v.alerts.find((a) => a.phenomenon === 'wind');
  assert.deepStrictEqual([wind.level, wind.begin, wind.end], ['yellow', hourStart + 3 * H, hourStart + 14 * H]);
  const waves = v.alerts.find((a) => a.phenomenon === 'waves');
  assert.strictEqual(waves.coastal, true);
  assert.strictEqual(A.parseVigilance(fakeVigilance(NOW), '83').alerts[0].level, 'orange');
  assert.strictEqual(A.parseVigilance(fakeVigilance(NOW), '75').alerts.length, 0);
  assert.throws(() => A.parseVigilance({}, '13'), /illisible/);
});

test('alertes locales : rafales, orage, gel, seuils réglables', () => {
  const w = W.parse(fakeWeather(NOW), NOW);
  const cfg = A.normalizeAlertConfig({ frost: { enabled: true, threshold: 2 } });
  const list = A.forecastAlerts(w.forecast, cfg, NOW);
  const wind = list.find((a) => a.phenomenon === 'wind');
  assert.ok(wind && wind.peak >= 50 && wind.begin > NOW && wind.end > wind.begin);
  assert.ok(list.some((a) => a.phenomenon === 'storm'));
  assert.ok(list.some((a) => a.phenomenon === 'frost' && a.peak <= 2));
  const calm = A.forecastAlerts(w.forecast, A.normalizeAlertConfig({ wind: { threshold: 80 }, storm: { enabled: false } }), NOW);
  assert.ok(!calm.some((a) => a.phenomenon === 'wind' || a.phenomenon === 'storm'));
  assert.strictEqual(A.normalizeAlertConfig({ department: '2A' }).department, '2A');
  assert.strictEqual(A.normalizeAlertConfig({ department: '999' }).department, null);
});

test('suivi : une alerte en cours garde son identifiant quand son début glisse', () => {
  const cfg = A.normalizeAlertConfig({});
  const base = Date.parse('2027-01-10T00:00:00Z');
  // rafales à 70 km/h de 13 h à 19 h (UTC), prévisions horaires sur 48 h
  const hours = [];
  for (let i = 0; i < 48; i += 1) {
    hours.push({
      t: base + i * H, rain: 0, gusts: i >= 13 && i < 19 ? 70 : 10, code: 1, temp: 5,
    });
  }
  // même logique que SeasonPlanApp.evaluateAlerts, toutes les 10 minutes de 10 h à 21 h
  let seen = {};
  const fired = { announced: 0, started: 0, ended: 0 };
  for (let m = 10 * 60; m <= 21 * 60; m += 10) {
    const now = base + m * 60000;
    const list = A.carryIds(A.mergeAlerts([A.forecastAlerts(hours, cfg, now)], now), seen, now);
    const next = {};
    list.forEach((a) => {
      const s = { ...(seen[a.id] || {}) };
      if (!s.announced) { s.announced = now; fired.announced += 1; }
      if (A.active(a, now) && !s.started) { s.started = now; fired.started += 1; }
      s.alert = a;
      next[a.id] = s;
      if (A.active(a, now)) assert.strictEqual(a.begin, base + 13 * H); // début d'origine gardé
    });
    Object.entries(seen).forEach(([id, s]) => { if (!next[id] && s.started) fired.ended += 1; });
    seen = next;
  }
  assert.deepStrictEqual(fired, { announced: 1, started: 1, ended: 1 });
  // deux épisodes distincts restent deux alertes ; un autre niveau n'est pas repris
  const two = [
    { id: 'x1', source: 'forecast', phenomenon: 'wind', level: 'info', begin: 0, end: 2 * H },
    { id: 'x2', source: 'forecast', phenomenon: 'wind', level: 'info', begin: 5 * H, end: 6 * H },
  ];
  const seenOne = { old: { alert: { ...two[0], id: 'old', begin: -H } } };
  assert.deepStrictEqual(A.carryIds(two, seenOne, H).map((a) => a.id), ['old', 'x2']);
  const orange = [{ ...two[0], source: 'vigilance', level: 'orange' }];
  const seenYellow = { y: { alert: { ...two[0], id: 'y', source: 'vigilance', level: 'yellow' } } };
  assert.strictEqual(A.carryIds(orange, seenYellow, H)[0].id, 'x1');
});

test('filtres et niveau de vigilance', () => {
  const al = [{ source: 'vigilance', phenomenon: 'wind', level: 'orange', begin: NOW - H, end: NOW + H }, { source: 'forecast', phenomenon: 'rain', level: 'info', begin: NOW + H, end: NOW + 2 * H }];
  assert.strictEqual(A.vigilanceNow(al, NOW), 'orange');
  assert.strictEqual(A.vigilanceNow(al, NOW + 1.5 * H), 'green');
  assert.ok(A.matches(al[0], 'any', 'yellow'));
  assert.ok(!A.matches(al[1], 'any', 'yellow'));
  assert.ok(A.matches(al[1], 'rain', 'any'));
  assert.ok(!A.matches(al[1], 'wind', 'any'));
});

test('service vigilance : clé absente, refusée, département déduit de la position', async () => {
  const store = {};
  const homey = { settings: { get: (k) => store[k] ?? null, set: (k, v) => { store[k] = v; } } };
  const calls = [];
  const svc = new A.VigilanceService({
    homey,
    request: async (url, headers) => {
      calls.push(url);
      if (url.startsWith(A.GEO_URL)) return [{ nom: 'Marseille', codeDepartement: '13' }];
      if (headers.apikey !== 'ok') throw new Error('bad_key');
      return fakeVigilance(NOW);
    },
  });
  await svc.refresh({ loc: { lat: 43.3, lon: 5.37 }, now: NOW });
  assert.strictEqual(svc.error, 'no_key');
  store.mf_api_key = 'ko';
  await svc.refresh({ loc: { lat: 43.3, lon: 5.37 }, now: NOW });
  assert.strictEqual(svc.error, 'bad_key');
  store.mf_api_key = 'ok';
  const d = await svc.refresh({ loc: { lat: 43.3, lon: 5.37 }, now: NOW, force: true });
  assert.strictEqual(d.department.code, '13');
  assert.strictEqual(d.department.name, 'Marseille');
  assert.strictEqual(svc.alerts(NOW).length, 2);
  await svc.refresh({ loc: { lat: 43.3, lon: 5.37 }, now: NOW + 60000, force: true });
  assert.strictEqual(calls.filter((u) => u.startsWith(A.GEO_URL)).length, 1, 'département gardé en cache');
});

test('application : alertes annoncées une fois, « dans moins de N h » une fois, début et fin', async () => {
  const sim = await startApp({ lang: 'fr', now: '2026-12-05T12:00:00Z' });
  try {
    const app = sim.app;
    const trig = sim.homey._triggers;
    const announced = trig.filter(([id]) => id === 'alert_announced');
    assert.ok(announced.some(([, t, st]) => st.alert.source === 'vigilance' && st.alert.phenomenon === 'wind'));
    assert.ok(announced.some(([, t, st]) => st.alert.source === 'forecast' && st.alert.phenomenon === 'wind'));
    const tok = announced[0][1];
    assert.match(tok.begin, /\d{2}:\d{2}/);
    // pas de nouvelle annonce au passage suivant
    const n = announced.length;
    await app.evaluateAlerts(Date.now());
    assert.strictEqual(trig.filter(([id]) => id === 'alert_announced').length, n);

    // « vent, vigilance jaune mini, dans moins de 4 h » : vrai une seule fois
    const soon = sim.homey._triggers.filter(([id]) => id === 'alert_soon');
    const vig = soon.find(([, , st]) => st.alert.source === 'vigilance' && st.alert.phenomenon === 'wind');
    const run = (st) => app.alertSoon.run({ phenomenon: 'wind', level: 'yellow', hours: 4 }, st);
    assert.ok(app.alertSoon.run, 'carte enregistrée');
    assert.strictEqual(await run(vig[2]), true);
    assert.strictEqual(await run(vig[2]), false);
    assert.strictEqual(await app.alertSoon.run({ phenomenon: 'wind', level: 'yellow', hours: 1 }, vig[2]), false);

    // conditions
    assert.strictEqual(await sim.homey._cards.alert_expected.run({ phenomenon: 'wind', level: 'any', hours: 12 }), true);
    assert.strictEqual(await sim.homey._cards.alert_active.run({ phenomenon: 'wind', level: 'orange' }), false);

    // l'alerte commence puis se termine
    const a = app.alerts.find((x) => x.source === 'vigilance' && x.phenomenon === 'wind');
    await app.evaluateAlerts(a.begin + 60000);
    assert.ok(trig.some(([id, , st]) => id === 'alert_started' && st.alert.id === a.id));
    await app.evaluateAlerts(a.end + 60000);
    assert.ok(trig.some(([id, , st]) => id === 'alert_ended' && st.alert.id === a.id));

    // appareil Météo
    const wd = sim.devices.find((d) => d._driver === 'weather');
    assert.ok(['green', 'yellow'].includes(wd.getCapabilityValue('seasonplan_vigilance')));
    assert.strictEqual(typeof wd.getCapabilityValue('seasonplan_next_alert'), 'string');

    // API
    const api = await app.apiAlerts();
    assert.strictEqual(api.vigilance.hasKey, true);
    assert.strictEqual(api.vigilance.department.code, '13');
    assert.ok(api.alerts.length >= 2 && api.alerts[0].beginText);
  } finally {
    await sim.stop();
  }
});

test('application : sans clé, seulement les alertes des prévisions', async () => {
  const sim = await startApp({ lang: 'fr', mfKey: null });
  try {
    const api = await sim.app.apiAlerts();
    assert.strictEqual(api.vigilance.hasKey, false);
    assert.ok(api.alerts.every((a) => a.source === 'forecast'));
  } finally {
    await sim.stop();
  }
});

test('widget « Saison et météo » : état et mise à jour en direct', async () => {
  const sim = await startApp({ lang: 'fr', now: '2026-12-05T12:00:00Z' });
  try {
    const w = sim.app.widgetState();
    assert.ok(['winter', 'autumn'].includes(w.season));
    assert.strictEqual(w.weather.temperature, 9.4);
    assert.ok(w.weather.hourly.length >= 24);
    assert.ok(w.alerts.length >= 1 && w.alerts.length <= 3);
    assert.ok(['green', 'yellow'].includes(w.vigilance));
    sim.app.manager.setSeason('summer');
    await new Promise((r) => setTimeout(r, 1200));
    assert.ok(sim.homey._realtime.some(([ev, d]) => ev === 'stateChanged' && d.season === 'summer'));
    const api = require('../widgets/saison-meteo/api.js');
    const wc = require('../widgets/saison-meteo/widget.compose.json');
    for (const name of Object.keys(wc.api)) assert.strictEqual(typeof api[name], 'function', name);
  } finally {
    await sim.stop();
  }
});
