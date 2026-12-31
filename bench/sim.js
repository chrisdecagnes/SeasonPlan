'use strict';

/**
 * Banc d'essai : Homey simulé + vraie application SeasonPlan.
 * Aucun module npm requis : « homey » et « homey-api » sont remplacés ici.
 *
 *   const { startApp } = require('./bench/sim');
 *   const { app, homey } = await startApp({ lang: 'fr', now: '2027-07-14T15:00:00Z' });
 */
const path = require('path');
const Module = require('module');
const { EventEmitter } = require('events');
const S = require('../lib/season');
const ROOT = path.resolve(__dirname, '..');

function loadLocale(lang) {
  try { return require(path.join(ROOT, 'locales', `${lang}.json`)); } catch (e) { return require(path.join(ROOT, 'locales', 'en.json')); }
}
function translator(lang) {
  const dict = loadLocale(lang);
  const en = loadLocale('en');
  const get = (d, key) => key.split('.').reduce((n, p) => (n ? n[p] : undefined), d);
  return (key, tokens) => {
    let s = get(dict, key);
    if (typeof s !== 'string') s = get(en, key);
    if (typeof s !== 'string') return key;
    Object.entries(tokens || {}).forEach(([k, v]) => { s = s.split(`__${k}__`).join(v); });
    return s;
  };
}

function card(log, id) {
  return {
    registerRunListener(f) { this.run = f; return this; },
    trigger: async (tokens, st) => { log.push([id, tokens, st]); },
  };
}

// ------------------------------------------------------------------ appareils Homey simulés
function sensorDevices(temp) {
  return {
    daikin: {
      id: 'daikin', name: 'Clim salon (Daikin)', zone: 'z1', available: true,
      capabilities: ['measure_temperature', 'measure_temperature.outdoorTemperature', 'onoff'],
      capabilitiesObj: {
        measure_temperature: { value: 20.5 },
        'measure_temperature.outdoorTemperature': { value: temp, title: 'outdoor temperature' },
      },
    },
    meteo: {
      id: 'meteo', name: 'Station météo', zone: 'z2', available: true,
      capabilities: ['measure_temperature', 'measure_humidity'],
      capabilitiesObj: { measure_temperature: { value: temp + 0.4 } },
    },
  };
}

/** Appareils de l'app Météo France (com.rapinology.hmeteo 0.9.2), relevés sur une vraie Homey. */
function meteoFranceDevices() {
  const dev = (id, name, driver, values) => ({
    id, name, zone: 'z2', available: true, driverId: `homey:app:com.rapinology.hmeteo:${driver}`,
    capabilities: Object.keys(values),
    capabilitiesObj: Object.fromEntries(Object.entries(values).map(([k, value]) => [k, { value, title: k }])),
  });
  return {
    commune: dev('commune', 'Cagnes-sur-Mer', 'commune', {
      measure_temperature: 9.4, measure_humidity: 85, ressenti: 8.1, vent_vitesse: 22, vent_rafale: 41, vent_direction: 'NNO',
      pression: 1023.1, nebulosite: 90, meteo_description: 'Très nuageux', pluie_imminente: false, probabilite_pluie: 60,
      probabilite_gel: 0, temperature_min: 4.6, temperature_max: 16.5, precipitation_jour: 6.2, uv_index: 1,
      'measure_temperature.dans_5h': 8.2,
    }),
    departement: dev('departement', 'Vigilance 06', 'departement', {
      phenomene: 'orange', vigilance_vent: 'jaune', vigilance_pluie_inondation: 'orange', vigilance_orages: 'vert',
      vigilance_inondation: 'vert', vigilance_neige_verglas: 'vert', vigilance_canicule: null, vigilance_grand_froid: 'vert',
      vigilance_avalanches: 'vert', vigilance_vagues_submersion: null,
    }),
  };
}

function mockApi(devs) {
  return {
    devices: {
      getDevices: async () => devs,
      getDevice: async ({ id }) => devs[id],
    },
    zones: { getZones: async () => ({ z1: { name: 'Salon' }, z2: { name: 'Jardin' } }) },
  };
}

// ------------------------------------------------------------------ appareil « Saison » simulé
const devices = [];
class Device {
  constructor() { this._caps = {}; this._listeners = {}; }
  getData() { return { id: 'season' }; }
  getName() { return 'Saison'; }
  hasCapability(c) { return c in this._caps; }
  async addCapability(c) { this._caps[c] = null; }
  getCapabilityValue(c) { return this._caps[c]; }
  async setCapabilityValue(c, v) { this._caps[c] = v; }
  registerCapabilityListener(c, f) { this._listeners[c] = f; }
  async _toggle(c, v) { await this._listeners[c](v); }
  log() {}
  error(...a) { console.error('[device]', ...a); }
}

function mockHomey({ lang = 'fr', settings = {} } = {}) {
  const store = { ...settings };
  const ee = new EventEmitter();
  const timers = new Set();
  const triggers = [];
  const homey = {
    manifest: require(path.join(ROOT, 'app.json')),
    app: null,
    __: translator(lang),
    settings: {
      get: (k) => (k in store ? store[k] : null),
      set: (k, v) => { store[k] = v; ee.emit('set', k); },
      unset: (k) => { delete store[k]; ee.emit('unset', k); },
      on: (e, f) => ee.on(e, f),
    },
    clock: { getTimezone: () => 'Europe/Paris' },
    api: { realtime: (ev, data) => { homey._realtime.push([ev, data]); } },
    drivers: { getDriver: (id) => ({ getDevices: () => devices.filter((d) => d._driver === id) }) },
    flow: {
      createToken: async (id) => ({ setValue: async (v) => { homey._tokens[id] = v; } }),
      getTriggerCard: (id) => card(triggers, id),
      getActionCard: (id) => { homey._cards[id] = card(triggers, id); return homey._cards[id]; },
      getConditionCard: (id) => { homey._cards[id] = card(triggers, id); return homey._cards[id]; },
    },
    setTimeout: (f, ms) => { const t = setTimeout(f, ms); timers.add(t); return t; },
    clearTimeout: (t) => clearTimeout(t),
    setInterval: (f, ms) => { const t = setInterval(f, ms); timers.add(t); return t; },
    clearInterval: (t) => clearInterval(t),
    _store: store,
    _realtime: [],
    _triggers: triggers,
    _tokens: {},
    _cards: {},
    _stop: () => timers.forEach((t) => { clearTimeout(t); clearInterval(t); }),
  };
  return homey;
}

let currentApi = null;
const stubs = {
  homey: {
    App: class App {
      log(...a) { if (process.env.BENCH_LOG) console.log('[app]', ...a); }
      error(...a) { console.error('[app]', ...a); }
    },
    Driver: class Driver {},
    Device,
  },
  'homey-api': { HomeyAPI: { createAppAPI: async () => currentApi } },
};
const origLoad = Module._load;
Module._load = function load(request, parent, isMain) {
  if (Object.prototype.hasOwnProperty.call(stubs, request)) return stubs[request];
  return origLoad.call(this, request, parent, isMain);
};

/** 30 jours de relevés simulés (refroidissement d'automne, ou été chaud). */
function demoDays(today, kind) {
  let days = {};
  for (let i = 30; i >= 1; i -= 1) {
    const k = S.addDays(today, -i);
    const base = kind === 'summer' ? 26 + (i < 5 ? 3 : 0) : 13 - (30 - i) * 0.25 + 2 * Math.sin(i);
    for (let j = 0; j < 144; j += 1) days = S.addSample(days, k, Math.round((base + 6 * Math.sin((j / 144) * 2 * Math.PI - 2)) * 10) / 10);
  }
  return days;
}

/**
 * Horloge simulée : `new Date()` et `Date.now()` partent de `iso` puis avancent
 * normalement. Renvoie la fonction qui rétablit la vraie horloge.
 */
const RealDate = Date;
function installClock(iso) {
  const offset = RealDate.parse(iso) - RealDate.now();
  if (!Number.isFinite(offset)) throw new Error(`horloge simulée : date invalide ${iso}`);
  class SimDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(RealDate.now() + offset);
      else super(...args);
    }

    static now() {
      return RealDate.now() + offset;
    }
  }
  globalThis.Date = SimDate;
  return () => { globalThis.Date = RealDate; };
}

async function startApp(opts = {}) {
  const restoreClock = opts.now ? installClock(opts.now) : () => {};
  try {
    return await startSim(opts, restoreClock);
  } catch (e) {
    restoreClock();
    throw e;
  }
}

async function startSim(opts, restoreClock) {
  const today = opts.today || new Date().toISOString().slice(0, 10);
  const kind = opts.kind || 'autumn';
  const homeyDevices = { ...sensorDevices(kind === 'summer' ? 31 : 6.5), ...(opts.meteoFrance === false ? {} : meteoFranceDevices()) };
  currentApi = mockApi(homeyDevices);
  devices.length = 0;
  const homey = mockHomey({
    lang: opts.lang || 'fr',
    settings: {
      config: { sensor: { device: 'daikin', capability: 'measure_temperature.outdoorTemperature' } },
      days: opts.days === false ? undefined : demoDays(today, kind),
      state: kind === 'summer' ? { manual: 'summer' } : undefined,
      ...opts.settings,
    },
  });
  ['days', 'state'].forEach((k) => { if (homey._store[k] === undefined) delete homey._store[k]; });
  const App = require(path.join(ROOT, 'app.js'));
  const app = new App();
  app.homey = homey;
  homey.app = app;
  await app.onInit();
  const SeasonDevice = require(path.join(ROOT, 'drivers/season/device.js'));
  const d = new SeasonDevice();
  d.homey = homey;
  d._driver = 'season';
  devices.push(d);
  await d.onInit();
  return {
    app, homey, devices, homeyDevices,
    stop: async () => { await app.onUninit(); homey._stop(); restoreClock(); },
  };
}

module.exports = { startApp, mockHomey, translator, ROOT };
