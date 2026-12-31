'use strict';

const Homey = require('homey');
const { HomeyAPI } = require('homey-api');
const { SeasonManager } = require('./lib/manager');
const S = require('./lib/season');
const MF = require('./lib/meteofrance');

const SAMPLE_EVERY = 10 * 60000;
const WEATHER_SENSOR = '__weather__'; // ancien choix « Service météo », remplacé par la commune de l'app Météo France
// réglages de la météo intégrée (jusqu'à la 1.0.0), désormais inutiles
const OLD_SETTINGS = ['weather', 'weather_location', 'alerts_config', 'alerts_seen', 'mf_api_key'];

/**
 * SeasonPlan : une saison unique (hiver, printemps, été, automne) et un état
 * canicule, pour ThermoPlan, GlobalScheduler et les Flows.
 * Cahier des charges : docs/CAHIER-DES-CHARGES.md
 */
class SeasonPlanApp extends Homey.App {

  async onInit() {
    this.log(`Démarrage v${this.homey.manifest.version}`);
    this.manager = new SeasonManager({ homey: this.homey, log: (...a) => this.log(...a) });
    this.meteo = new MF.MeteoFranceLink({ homey: this.homey, getApi: () => this.api, log: (...a) => this.log(...a) });
    OLD_SETTINGS.forEach((k) => { if (this.homey.settings.get(k) !== null) this.homey.settings.unset(k); });
    try {
      this.api = await HomeyAPI.createAppAPI({ homey: this.homey });
    } catch (e) {
      this.log('API Homey', e.message);
    }

    this.manager.on('season', (season, prev) => this.onSeason(season, prev).catch((e) => this.log('Flow saison', e.message)));
    this.manager.on('heatwave', (on) => this.onHeatwave(on).catch((e) => this.log('Flow canicule', e.message)));
    this.manager.on('update', (eff) => { this.applyDevices(eff); this.pushWidget(); });

    this.registerFlow();
    await this.registerTokens();

    this.homey.settings.on('set', (key) => {
      if (key === 'config') this.soon(true);
    });

    await this.meteoCycle(true);
    this.meteoTimer = this.homey.setInterval(() => this.meteoCycle(false).catch(() => {}), MF.REFRESH);
    await this.cycle(true);
    this.timer = this.homey.setInterval(() => this.cycle(true).catch(() => {}), SAMPLE_EVERY);
    // recalcul à chaque changement de jour sans attendre le relevé suivant
    this.minuteTimer = this.homey.setInterval(() => {
      const { hour, minute } = this.manager.local(new Date());
      if ((hour === 0 && minute === 0) || (hour === 18 && minute === 0)) this.cycle(false).catch(() => {});
    }, 60000);
    this.log('Prêt');
  }

  async onUninit() {
    if (this.timer) this.homey.clearInterval(this.timer);
    if (this.minuteTimer) this.homey.clearInterval(this.minuteTimer);
    if (this.meteoTimer) this.homey.clearInterval(this.meteoTimer);
  }

  // ------------------------------------------------------------------ sonde extérieure

  async readSensor() {
    const { sensor } = this.manager.config();
    if (!sensor || sensor.device === WEATHER_SENSOR || !this.api) return null;
    try {
      const dev = await this.api.devices.getDevice({ id: sensor.device });
      if (!dev || dev.available === false) return null;
      const cap = dev.capabilitiesObj && dev.capabilitiesObj[sensor.capability];
      return cap && typeof cap.value === 'number' ? cap.value : null;
    } catch (e) {
      this.log('Sonde', e.message);
      return null;
    }
  }

  async sensors() {
    if (!this.api) return [];
    const [devices, zones] = await Promise.all([
      this.api.devices.getDevices(),
      this.api.zones.getZones().catch(() => ({})),
    ]);
    const out = [];
    const { sensor } = this.manager.config();
    if (sensor && sensor.device === WEATHER_SENSOR) { // pas encore de commune Météo France pour le remplacer
      out.push({
        device: WEATHER_SENSOR, capability: 'measure_temperature', name: this.homey.__('weather.source'), detail: null, zone: null, value: null, weather: true,
      });
    }
    for (const d of Object.values(devices || {})) {
      const weather = MF.kindOf(d) !== null;
      for (const cap of d.capabilities || []) {
        if (!/^measure_temperature/.test(cap)) continue;
        if (weather && cap !== 'measure_temperature') continue; // prévisions, pas des mesures
        const o = (d.capabilitiesObj && d.capabilitiesObj[cap]) || {};
        out.push({
          device: d.id,
          capability: cap,
          name: d.name,
          detail: weather ? 'Météo France' : cap === 'measure_temperature' ? null : (o.title || cap.split('.').slice(1).join('.')),
          zone: zones[d.zone] ? zones[d.zone].name : null,
          value: typeof o.value === 'number' ? o.value : null,
          weather,
        });
      }
    }
    // les communes Météo France, puis les sondes « extérieures » d'abord
    const outdoor = (s) => /out|ext/i.test(`${s.capability} ${s.detail || ''} ${s.name}`);
    return out.sort((a, b) => (!!b.weather - !!a.weather) || (outdoor(b) - outdoor(a)) || a.name.localeCompare(b.name));
  }

  /** Relevé (si demandé) puis recalcul. */
  async cycle(sample) {
    try {
      if (sample) {
        const v = await this.readSensor();
        if (v !== null) this.manager.sample(v);
      }
      const eff = this.manager.evaluate(new Date());
      this.applyDevices(eff); // la moyenne change même quand la saison ne change pas
      await this.updateTokens();
    } catch (e) {
      this.log('Calcul', e.message);
    }
  }

  // ------------------------------------------------------------------ météo (app Météo France)

  /** Relit les appareils de l'app Météo France ; prévient les widgets si quelque chose a changé. */
  async meteoCycle(force) {
    if (await this.meteo.refresh({ force })) this.pushWidget();
    // l'ancien choix « Service météo » devient la commune de l'app Météo France
    const cfg = this.manager.config();
    const commune = this.meteo.selected('commune');
    if (commune && cfg.sensor && cfg.sensor.device === WEATHER_SENSOR) {
      this.manager.setConfig({ ...cfg, sensor: { device: commune.id, capability: 'measure_temperature' } });
      this.log(`Sonde extérieure : ${commune.name} (Météo France)`);
    }
  }

  soon(sample) {
    if (this.soonTimer) return;
    this.soonTimer = this.homey.setTimeout(() => {
      this.soonTimer = null;
      this.cycle(sample).catch(() => {});
    }, 1000);
  }

  // ------------------------------------------------------------------ appareil

  devices() {
    try { return this.homey.drivers.getDriver('season').getDevices(); } catch (e) { return []; }
  }

  applyDevices(eff) {
    const mean = this.manager.lastMean;
    this.devices().forEach((d) => d.applyState(eff, mean).catch((e) => this.log('Appareil', e.message)));
  }

  current() {
    return this.manager.last || this.manager.evaluate(new Date());
  }

  label(season) {
    return season ? this.homey.__(`season.${season}`) : '';
  }

  // ------------------------------------------------------------------ Flows

  async onSeason(season, prev) {
    const tokens = { season, label: this.label(season), previous: this.label(prev) };
    await this.seasonChanged.trigger(tokens).catch(this.error);
    await this.seasonBecomes.trigger({}, { season }).catch(this.error);
    await this.updateTokens();
  }

  async onHeatwave(on) {
    await (on ? this.heatwaveStarted : this.heatwaveEnded).trigger({}).catch(this.error);
  }

  registerFlow() {
    const flow = this.homey.flow;
    this.seasonChanged = flow.getTriggerCard('season_changed');
    this.seasonBecomes = flow.getTriggerCard('season_becomes');
    this.seasonBecomes.registerRunListener(async (args, state) => args.season === state.season);
    this.heatwaveStarted = flow.getTriggerCard('heatwave_started');
    this.heatwaveEnded = flow.getTriggerCard('heatwave_ended');

    flow.getConditionCard('season_is').registerRunListener(async ({ season }) => this.current().season === season);
    flow.getConditionCard('is_heatwave').registerRunListener(async () => this.current().heatwave === true);
    flow.getConditionCard('is_auto').registerRunListener(async () => this.current().seasonSource === 'auto');

    flow.getActionCard('set_season').registerRunListener(async ({ season }) => {
      this.manager.setSeason(season);
      await this.updateTokens();
    });
    flow.getActionCard('set_auto').registerRunListener(async () => {
      this.manager.setSeason(null);
      await this.updateTokens();
    });
    flow.getActionCard('set_heatwave').registerRunListener(async ({ value }) => {
      const v = value === 'auto' ? null : value === 'on';
      try {
        this.manager.setHeatwave(v);
      } catch (e) {
        throw new Error(this.homey.__(`errors.${e.message}`));
      }
    });
  }

  async registerTokens() {
    try {
      this.tokens = {
        season: await this.homey.flow.createToken('season', { type: 'string', title: this.homey.__('tokens.season') }),
        mean: await this.homey.flow.createToken('mean', { type: 'number', title: this.homey.__('tokens.mean') }),
      };
    } catch (e) {
      this.log('Jetons', e.message);
    }
  }

  async updateTokens() {
    if (!this.tokens) return;
    const eff = this.current();
    await this.tokens.season.setValue(this.label(eff.season)).catch(() => {});
    if (this.manager.lastMean !== null) await this.tokens.mean.setValue(this.manager.lastMean).catch(() => {});
  }

  // ------------------------------------------------------------------ widget « Saison et météo »

  /** État compact pour le widget. */
  widgetState() {
    const st = this.manager.status(new Date());
    const { weather, vigilance, linked } = this.meteo.status();
    return {
      season: st.season,
      seasonSource: st.seasonSource,
      autoSeason: st.auto ? st.auto.season : null,
      heatwave: st.heatwave,
      mean: st.mean,
      upcoming: st.upcoming,
      linked,
      weather,
      vigilance,
    };
  }

  /** Mise à jour en direct des widgets ouverts (une fois par seconde au plus). */
  pushWidget() {
    if (this.widgetTimer || !this.manager) return;
    this.widgetTimer = this.homey.setTimeout(() => {
      this.widgetTimer = null;
      try { this.homey.api.realtime('stateChanged', this.widgetState()); } catch (e) { /* pas de widget ouvert */ }
    }, 1000);
  }

  // ------------------------------------------------------------------ API

  apiStatus() {
    const st = this.manager.status(new Date());
    const sensor = st.config.sensor;
    return {
      version: this.homey.manifest.version,
      timezone: this.manager.tz(),
      devices: this.devices().length,
      sensorConfigured: !!sensor && sensor.device !== WEATHER_SENSOR,
      ...st,
    };
  }

  apiAlerts() {
    const now = Date.now();
    const fmt = (ms) => new Date(ms).toLocaleString(this.homey.__('settings.locale'), {
      timeZone: this.manager.tz(), day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
    });
    return {
      now,
      alerts: this.meteo.alerts(now).map((a) => ({
        ...a, active: true, beginText: fmt(a.begin), endText: '…',
      })),
    };
  }

  apiSensors() {
    return this.sensors();
  }

  apiPutConfig(body) {
    const cfg = this.manager.setConfig(body || {});
    this.soon(true);
    return cfg;
  }

  apiSetSeason(body) {
    const s = body && Object.prototype.hasOwnProperty.call(body, 'season') ? body.season : null;
    if (s !== null && !S.SEASONS.includes(s)) throw new Error(this.homey.__('errors.invalid_season'));
    this.manager.setSeason(s);
    this.updateTokens().catch(() => {});
    return this.apiStatus();
  }

  apiSetHeatwave(body) {
    const v = body && typeof body.value === 'boolean' ? body.value : null;
    try {
      this.manager.setHeatwave(v);
    } catch (e) {
      throw new Error(this.homey.__(`errors.${e.message}`));
    }
    return this.apiStatus();
  }

  async apiWeather({ refresh } = {}) {
    if (refresh) await this.meteoCycle(true);
    return this.meteo.status();
  }

  async apiSetWeatherSource(body) {
    this.meteo.setChoice(body);
    await this.meteoCycle(true);
    this.pushWidget();
    return this.meteo.status();
  }

  apiBackup() {
    return { app: 'SeasonPlan', version: this.homey.manifest.version, config: this.manager.config() };
  }

  apiRestore(body) {
    if (!body || !body.config) throw new Error(this.homey.__('errors.bad_backup'));
    return this.apiPutConfig(body.config);
  }

}

module.exports = SeasonPlanApp;
