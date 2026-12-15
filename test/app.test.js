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

test('application : appareil Météo, Flows pluie et rafales, météo comme sonde', async () => {
  globalThis.__benchRainNow = false;
  const sim = await startApp({ lang: 'fr', now: '2026-12-05T12:00:00Z' });
  try {
    const wd = sim.devices.find((d) => d._driver === 'weather');
    assert.strictEqual(wd.getCapabilityValue('seasonplan_weather_temp'), 9.4);
    assert.strictEqual(wd.getCapabilityValue('seasonplan_raining'), false);
    assert.strictEqual(wd.getCapabilityValue('measure_gust_strength'), 41);
    assert.strictEqual(await sim.homey._cards.is_raining.run({}), false);
    assert.strictEqual(await sim.homey._cards.rain_expected.run({ hours: 3 }), true);
    assert.strictEqual(await sim.homey._cards.wind_above.run({ kind: 'gusts', speed: 40 }), true);
    assert.strictEqual(await sim.homey._cards.wind_above.run({ kind: 'mean', speed: 40 }), false);
    assert.strictEqual(sim.homey._tokens.weather_rain_today, 6.2);
    // la pluie arrive
    globalThis.__benchRainNow = true;
    await sim.app.weatherCycle(true);
    assert.strictEqual(wd.getCapabilityValue('seasonplan_raining'), true);
    assert.ok(sim.homey._triggers.some(([id, t]) => id === 'rain_started' && t.rate === 2));
    // sonde de saison = service météo
    const sensors = await sim.app.sensors();
    assert.strictEqual(sensors[0].device, '__weather__');
    sim.app.manager.setConfig({ sensor: { device: '__weather__', capability: 'measure_temperature' } });
    assert.strictEqual(await sim.app.readSensor(), 9.4);
  } finally {
    globalThis.__benchRainNow = false;
    await sim.stop();
  }
});
