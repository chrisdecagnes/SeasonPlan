'use strict';

const test = require('node:test');
const assert = require('node:assert');
const app = require('../app.json');

// Homey refuse [[device]] dans titleFormatted et exige chaque argument (sauf l'appareil)
test('cartes Flow : titleFormatted conforme à `homey app validate`', () => {
  const bad = [];
  Object.values(app.flow || {}).forEach((cards) => cards.forEach((c) => {
    const names = (c.args || []).filter((a) => a.type !== 'device').map((a) => a.name);
    Object.entries(c.titleFormatted || {}).forEach(([l, v]) => {
      (v.match(/\[\[(\w+)\]\]/g) || []).map((m) => m.slice(2, -2)).forEach((m) => { if (!names.includes(m)) bad.push(`${c.id}.${l}: [[${m}]]`); });
      names.forEach((n) => { if (!v.includes(`[[${n}]]`)) bad.push(`${c.id}.${l}: manque [[${n}]]`); });
    });
  }));
  assert.deepStrictEqual(bad, []);
});
