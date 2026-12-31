'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { startApp } = require('../bench/sim');
const { SeasonManager } = require('../lib/manager');
const { mockHomey } = require('../bench/sim');

test('gestionnaire : relevés, passage au printemps par la température, Flows', () => {
  const homey = mockHomey({ settings: { state: { auto: { season: 'winter', since: '2026-12-01' } } } });
  const m = new SeasonManager({ homey });
  const events = [];
  m.on('season', (s, p) => events.push(['season', s, p]));
  m.on('heatwave', (on) => events.push(['heatwave', on]));
  m.evaluate(new Date('2027-02-01T12:00:00Z'));
  // 5 jours doux (12 °C) du 5 au 9 février, 30 relevés par jour
  for (let d = 5; d <= 9; d += 1) {
    for (let h = 0; h < 30; h += 1) m.sample(12, new Date(`2027-02-0${d}T${String(h % 24).padStart(2, '0')}:10:00Z`));
  }
  const eff = m.evaluate(new Date('2027-02-10T08:00:00Z'));
  assert.strictEqual(eff.season, 'spring');
  assert.deepStrictEqual(events, [['season', 'spring', 'winter']]);
  assert.strictEqual(m.state().auto.reason, 'temperature');
  assert.strictEqual(m.sample('x'), false);
  assert.strictEqual(m.sample(99), false);
});

test('gestionnaire : saison imposée, canicule forcée seulement en été, effacée à la fin de l’été', () => {
  const homey = mockHomey({ settings: { state: { auto: { season: 'spring', since: '2027-03-01' } } } });
  const m = new SeasonManager({ homey });
  const now = new Date('2027-04-10T12:00:00Z');
  assert.throws(() => m.setHeatwave(true, now), /not_summer/);
  assert.throws(() => m.setSeason('monsoon', now), /invalid_season/);
  let eff = m.setSeason('summer', now);
  assert.deepStrictEqual([eff.season, eff.seasonSource], ['summer', 'manual']);
  eff = m.setHeatwave(true, now);
  assert.deepStrictEqual([eff.heatwave, eff.heatwaveSource], [true, 'manual']);
  eff = m.setSeason(null, now); // retour au printemps automatique
  assert.deepStrictEqual([eff.season, eff.heatwave], ['spring', false]);
  assert.strictEqual(m.state().heatwave.manual, null);
});

test('application : appareil, tuile, cartes Flow, jetons', async () => {
  const sim = await startApp({ lang: 'fr', now: '2026-12-05T12:00:00Z' });
  try {
    const [dev] = sim.devices;
    const season = dev.getCapabilityValue('seasonplan_season');
    assert.ok(['autumn', 'winter'].includes(season));
    assert.strictEqual(dev.getCapabilityValue('seasonplan_auto'), true);
    assert.strictEqual(typeof dev.getCapabilityValue('seasonplan_mean'), 'number');

    await dev._toggle('seasonplan_season', 'summer');
    assert.strictEqual(dev.getCapabilityValue('seasonplan_season'), 'summer');
    assert.strictEqual(dev.getCapabilityValue('seasonplan_auto'), false);
    assert.ok(sim.homey._triggers.some(([id, t]) => id === 'season_changed' && t.label === 'Été'));

    await dev._toggle('seasonplan_heatwave', true);
    assert.strictEqual(dev.getCapabilityValue('seasonplan_heatwave'), true);
    assert.ok(sim.homey._triggers.some(([id]) => id === 'heatwave_started'));
    assert.strictEqual(await sim.homey._cards.is_heatwave.run({}), true);
    assert.strictEqual(await sim.homey._cards.season_is.run({ season: 'summer' }), true);

    await sim.homey._cards.set_auto.run({});
    assert.strictEqual(dev.getCapabilityValue('seasonplan_auto'), true);
    assert.strictEqual(dev.getCapabilityValue('seasonplan_heatwave'), false);
    await assert.rejects(() => sim.homey._cards.set_heatwave.run({ value: 'on' }), /qu’en été/);
    await assert.rejects(() => dev._toggle('seasonplan_heatwave', true), /qu’en été/);
    assert.strictEqual(sim.homey._tokens.season, sim.app.label(dev.getCapabilityValue('seasonplan_season')));
  } finally {
    await sim.stop();
  }
});

test('application : canicule automatique en été', async () => {
  const sim = await startApp({ lang: 'fr', kind: 'summer' });
  try {
    const st = sim.app.apiStatus();
    assert.strictEqual(st.season, 'summer');
    assert.strictEqual(st.heatwave, true);
    assert.strictEqual(st.heatwaveSource, 'auto');
    assert.ok(st.indicator.max >= 33);
  } finally {
    await sim.stop();
  }
});

test('application : météo et vigilance lues dans l’app Météo France', async () => {
  const sim = await startApp({ lang: 'fr', now: '2026-12-05T12:00:00Z' });
  try {
    const st = sim.app.widgetState();
    assert.strictEqual(st.linked, true);
    assert.strictEqual(st.weather.temperature, 9.4);
    assert.strictEqual(st.weather.gusts, 41);
    assert.deepStrictEqual(st.vigilance, {
      place: 'Vigilance 06', level: 'orange', alerts: [{ phenomenon: 'rain', level: 'orange' }, { phenomenon: 'wind', level: 'yellow' }],
    });
    // Global Scheduler lit les vigilances en cours par GET /alerts
    const first = await require('../api').getAlerts({ homey: sim.app.homey });
    assert.deepStrictEqual(first.alerts.map((x) => [x.id, x.phenomenon, x.level]), [['mf-rain-orange', 'rain', 'orange'], ['mf-wind-yellow', 'wind', 'yellow']]);
    assert.ok(first.alerts.every((x) => x.begin <= first.now && x.end > first.now && x.beginText && x.endText));
    // la commune est proposée comme sonde, sans ses températures prévues
    const sensors = await sim.app.sensors();
    assert.deepStrictEqual([sensors[0].device, sensors[0].capability, sensors[0].value], ['commune', 'measure_temperature', 9.4]);
    assert.strictEqual(sensors.filter((s) => s.device === 'commune').length, 1);
    // une valeur change : le lien le signale
    sim.homeyDevices.commune.capabilitiesObj.pluie_imminente.value = true;
    assert.strictEqual(await sim.app.meteo.refresh(), true);
    assert.strictEqual(sim.app.widgetState().weather.rainSoon, true);
    assert.strictEqual(await sim.app.meteo.refresh(), false);
  } finally {
    await sim.stop();
  }
});

test('application : mise à jour depuis la 1.0.0, l’ancien « Service météo » devient la commune', async () => {
  const sensor = { device: '__weather__', capability: 'measure_temperature' };
  const old = { config: { sensor, window: 10 }, mf_api_key: 'x', weather: { temperature: 3 }, alerts_seen: {} };
  let sim = await startApp({ settings: old });
  try {
    const cfg = sim.app.manager.config();
    assert.deepStrictEqual(cfg.sensor, { device: 'commune', capability: 'measure_temperature' });
    assert.strictEqual(cfg.window, 10);
    assert.strictEqual(await sim.app.readSensor(), 9.4);
    ['mf_api_key', 'weather', 'alerts_seen'].forEach((k) => assert.ok(!(k in sim.homey._store), k));
  } finally {
    await sim.stop();
  }
  // sans l'app Météo France : dates de référence, et le choix attend l'installation
  sim = await startApp({ settings: old, meteoFrance: false });
  try {
    assert.strictEqual(await sim.app.readSensor(), null);
    assert.strictEqual(sim.app.apiStatus().sensorConfigured, false);
    assert.strictEqual((await sim.app.sensors())[0].device, '__weather__');
    assert.strictEqual(sim.app.widgetState().linked, false);
  } finally {
    await sim.stop();
  }
});
