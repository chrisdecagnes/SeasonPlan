'use strict';

const test = require('node:test');
const assert = require('node:assert');
const W = require('../lib/weather');
const { fakeWeather } = require('../bench/weather-fixture');

const NOW = Date.parse('2026-12-05T09:07:00Z'); // 10 h 07 à Paris

test('URL : modèles Météo-France, km/h, fuseau local', () => {
  const u = W.buildUrl(43.29651, 5.36978);
  assert.match(u, /^https:\/\/api\.open-meteo\.com\/v1\/forecast\?/);
  assert.match(u, /models=meteofrance_seamless/);
  assert.match(u, /latitude=43\.2965&longitude=5\.3698/);
  assert.match(u, /wind_speed_unit=kmh/);
  assert.match(u, /minutely_15=precipitation/);
});

test('lecture : sec maintenant, pluie dans ~2 h, vent, cumul du jour', () => {
  const w = W.parse(fakeWeather(NOW), NOW);
  assert.strictEqual(w.temperature, 9.4);
  assert.strictEqual(w.condition, 'cloudy');
  assert.strictEqual(w.raining, false);
  assert.strictEqual(w.rainRate, 0);
  assert.strictEqual(w.wind, 18.3);
  assert.strictEqual(w.gusts, 41);
  assert.strictEqual(w.windAngle, 290);
  assert.strictEqual(w.rainToday, 6.2);
  assert.strictEqual(w.gustsMaxToday, 58.7);
  assert.ok(w.hourly.length >= 24 && w.hourly.length <= 25);
  assert.ok(w.nextRain > NOW && w.nextRain <= NOW + 2.2 * 3600000, 'pluie affinée au quart d’heure dans les 2 h');
  assert.strictEqual(w.rainNext2h, 0.6);
  assert.strictEqual(W.rainWithin(w, 1, NOW), false);
  assert.strictEqual(W.rainWithin(w, 3, NOW), true);
});

test('lecture : il pleut (quart d’heure en cours ×4)', () => {
  const w = W.parse(fakeWeather(NOW, { rainNow: true }), NOW);
  assert.strictEqual(w.raining, true);
  assert.strictEqual(w.rainRate, 2);
  assert.strictEqual(w.nextRain, NOW);
  assert.strictEqual(w.condition, 'rain');
  assert.strictEqual(W.rainWithin(w, 1, NOW), true);
});

test('codes WMO', () => {
  assert.strictEqual(W.conditionOf(0), 'clear');
  assert.strictEqual(W.conditionOf(45), 'fog');
  assert.strictEqual(W.conditionOf(53), 'drizzle');
  assert.strictEqual(W.conditionOf(81), 'showers');
  assert.strictEqual(W.conditionOf(75), 'snow');
  assert.strictEqual(W.conditionOf(96), 'thunderstorm');
  assert.throws(() => W.parse({}), /incomplète/);
});

test('service : cache 15 min, position manuelle ou Homey, erreur réseau', async () => {
  const store = {};
  const homey = {
    settings: { get: (k) => store[k] ?? null, set: (k, v) => { store[k] = v; } },
    geolocation: { getLatitude: () => 48.85, getLongitude: () => 2.35 },
  };
  const urls = [];
  let fail = false;
  const svc = new W.WeatherService({
    homey,
    fetchJson: async (u) => { urls.push(u); if (fail) throw new Error('HTTP 503'); return fakeWeather(NOW); },
  });
  assert.strictEqual(svc.location().source, 'homey');
  await svc.refresh({ now: NOW });
  await svc.refresh({ now: NOW + 5 * 60000 }); // cache
  assert.strictEqual(urls.length, 1);
  assert.match(urls[0], /latitude=48\.8500/);
  store.weather_location = { lat: 43.1, lon: 6.0 };
  fail = true;
  const d = await svc.refresh({ now: NOW + 16 * 60000 });
  assert.strictEqual(svc.error, 'HTTP 503');
  assert.strictEqual(d.temperature, 9.4); // dernières données gardées
  assert.match(urls[1], /latitude=43\.1000/);
  assert.strictEqual(svc.current(NOW + 3 * 3600000), null); // trop vieilles
});
