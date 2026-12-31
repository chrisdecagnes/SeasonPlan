'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { mockHomey } = require('../bench/sim');
const MF = require('../lib/meteofrance');

const device = (id, name, kind, values = {}) => ({
  id, name, driverId: MF.DRIVERS[kind], available: true, capabilitiesObj: Object.fromEntries(Object.entries(values).map(([k, value]) => [k, { value }])),
});
function setup(list) {
  const devs = Object.fromEntries(list.map((d) => [d.id, d]));
  const calls = { search: 0 };
  const api = {
    devices: {
      getDevices: async () => { calls.search += 1; return devs; },
      getDevice: async ({ id }) => { if (!devs[id]) throw new Error('Not Found'); return devs[id]; },
    },
  };
  return { devs, calls, link: new MF.MeteoFranceLink({ homey: mockHomey(), getApi: () => api }) };
}

test('météo : valeurs absentes laissées à null, icône d’après le texte puis la nébulosité', () => {
  const w = MF.readWeather(device('a', 'Nice', 'commune', { measure_temperature: 12, vent_rafale: null }));
  assert.deepStrictEqual([w.temperature, w.gusts, w.rainSoon, w.condition, w.icon], [12, null, null, null, null]);
  assert.strictEqual(MF.iconOf('Pluies orageuses', 100), 'thunderstorm');
  assert.strictEqual(MF.iconOf('Très nuageux', 10), 'cloudy');
  assert.strictEqual(MF.iconOf('Peu nuageux', 90), 'partly_cloudy');
  assert.strictEqual(MF.iconOf('Heavy', 10), 'clear');
});

test('vigilance : tout vert, phénomènes non suivis, pire niveau', () => {
  assert.deepStrictEqual(MF.readVigilance(device('d', '06', 'department', { phenomene: 'vert', vigilance_vent: 'vert', vigilance_canicule: null })), { place: '06', level: 'green', alerts: [] });
  const v = MF.readVigilance(device('d', '06', 'department', { phenomene: 'jaune', vigilance_vent: 'jaune', vigilance_orages: 'rouge' }));
  assert.strictEqual(v.level, 'red');
  assert.deepStrictEqual(v.alerts.map((a) => a.phenomenon), ['storm', 'wind']);
  assert.strictEqual(MF.readVigilance(device('d', '06', 'department')).level, null);
});

test('lien : choix de la commune, appareil indisponible puis supprimé', async () => {
  const { link, devs } = setup([
    device('b', 'Nice', 'commune', { measure_temperature: 12 }), device('a', 'Antibes', 'commune', { measure_temperature: 11 }), device('x', '06', 'department'),
  ]);
  await link.refresh();
  assert.strictEqual(link.data.weather.place, 'Antibes');
  link.setChoice({ commune: 'b' });
  await link.refresh();
  assert.strictEqual(link.data.weather.place, 'Nice');
  devs.b.available = false;
  await link.refresh();
  assert.strictEqual(link.data.weather, null);
  delete devs.b;
  await link.refresh(); // erreur : rien d'affiché, nouvelle recherche ensuite
  assert.strictEqual(link.error, 'Not Found');
  await link.refresh();
  assert.strictEqual(link.data.weather.place, 'Antibes');
});

test('lien : sans l’app Météo France, recherche espacée ; trouvée après installation', async () => {
  const { link, devs, calls } = setup([]);
  await link.refresh({ now: 0 });
  await link.refresh({ now: MF.REFRESH });
  assert.strictEqual(calls.search, 1);
  assert.strictEqual(link.status().linked, false);
  devs.a = device('a', 'Nice', 'commune', { measure_temperature: 12 });
  await link.refresh({ now: MF.SEARCH });
  assert.strictEqual(link.data.weather.temperature, 12);
  assert.strictEqual(link.status().linked, true);
});
