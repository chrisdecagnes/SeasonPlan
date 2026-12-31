'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const app = require('../app.json');

test('chaque route de app.json a sa fonction dans api.js', () => {
  const api = require('../api.js');
  for (const name of Object.keys(app.api)) assert.strictEqual(typeof api[name], 'function', name);
});

test('icônes et images déclarées présentes, traductions complètes', () => {
  const files = [];
  Object.values(app.capabilities).forEach((c) => c.icon && files.push(c.icon));
  Object.values(app.images).forEach((f) => files.push(f));
  app.drivers.forEach((d) => Object.values(d.images).forEach((f) => files.push(f)));
  files.forEach((f) => assert.ok(fs.existsSync(path.join(ROOT, f)), f));
  const keys = (o, p = '') => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? keys(v, `${p}${k}.`) : [`${p}${k}`])).sort();
  const fr = keys(require('../locales/fr.json'));
  ['en', 'nl', 'de'].forEach((l) => assert.deepStrictEqual(keys(require(`../locales/${l}.json`)), fr, l));
});

test('plus de météo propre à SeasonPlan : pas de géolocalisation ni d’appel réseau', () => {
  assert.deepStrictEqual(app.permissions, ['homey:manager:api']);
  assert.deepStrictEqual(app.drivers.map((d) => d.id), ['season']);
  const src = ['app.js', 'api.js', ...fs.readdirSync(path.join(ROOT, 'lib')).map((f) => `lib/${f}`)];
  src.forEach((f) => assert.doesNotMatch(fs.readFileSync(path.join(ROOT, f), 'utf8'), /open-meteo|api\.meteofrance|\bfetch\(|geolocation/, f));
});
