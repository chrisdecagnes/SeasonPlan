'use strict';

const Homey = require('homey');
const { HomeyAPI } = require('homey-api');
const { SeasonManager } = require('./lib/manager');
const S = require('./lib/season');
const W = require('./lib/weather');
const A = require('./lib/alerts');

const SAMPLE_EVERY = 10 * 60000;
const WEATHER_SENSOR = '__weather__'; // « sonde » = service météo

/**
 * SeasonPlan : une saison unique (hiver, printemps, été, automne) et un état
 * canicule, pour ThermoPlan, GlobalScheduler et les Flows.
 * Cahier des charges : docs/CAHIER-DES-CHARGES.md
 */
class SeasonPlanApp extends Homey.App {

  async onInit() {
    this.log(`Démarrage v${this.homey.manifest.version}`);
    this.manager = new SeasonManager({ homey: this.homey, log: (...a) => this.log(...a) });
    this.weather = new W.WeatherService({ homey: this.homey, log: (...a) => this.log(...a) });
    this.lastWeather = this.weather.data;
    this.vigilance = new A.VigilanceService({ homey: this.homey, log: (...a) => this.log(...a) });
    this.alerts = [];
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

    await this.weatherCycle(true);
    this.weatherTimer = this.homey.setInterval(() => this.weatherCycle(false).catch(() => {}), W.REFRESH);
    this.homey.settings.on('set', (key) => {
      if (key === 'weather_location') this.weatherCycle(true).catch(() => {});
    });
    await this.cycle(true);
    this.timer = this.homey.setInterval(() => this.cycle(true).catch(() => {}), SAMPLE_EVERY);
    // recalcul à chaque changement de jour sans attendre le relevé suivant
    this.minuteTimer = this.homey.setInterval(() => {
      const { hour, minute } = this.manager.local(new Date());
      if ((hour === 0 && minute === 0) || (hour === 18 && minute === 0)) this.cycle(false).catch(() => {});
      this.evaluateAlerts(Date.now()).catch((e) => this.log('Alertes', e.message));
    }, 60000);
    this.log('Prêt');
  }

  async onUninit() {
    if (this.timer) this.homey.clearInterval(this.timer);
    if (this.minuteTimer) this.homey.clearInterval(this.minuteTimer);
    if (this.weatherTimer) this.homey.clearInterval(this.weatherTimer);
  }

  // ------------------------------------------------------------------ sonde extérieure

  async readSensor() {
    const { sensor } = this.manager.config();
    if (sensor && sensor.device === WEATHER_SENSOR) {
      const w = this.weather.current();
      return w ? w.temperature : null;
    }
    if (!sensor || !this.api) return null;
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
    const w = this.weather.current();
    const out = [{
      device: WEATHER_SENSOR, capability: 'measure_temperature', name: this.homey.__('weather.source'), detail: null, zone: null, value: w ? w.temperature : null, weather: true,
    }];
    for (const d of Object.values(devices || {})) {
      for (const cap of d.capabilities || []) {
        if (!/^measure_temperature/.test(cap)) continue;
        const o = (d.capabilitiesObj && d.capabilitiesObj[cap]) || {};
        out.push({
          device: d.id,
          capability: cap,
          name: d.name,
          detail: cap === 'measure_temperature' ? null : (o.title || cap.split('.').slice(1).join('.')),
          zone: zones[d.zone] ? zones[d.zone].name : null,
          value: typeof o.value === 'number' ? o.value : null,
        });
      }
    }
    // les sondes « extérieures » d'abord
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

  // ------------------------------------------------------------------ météo

  async weatherCycle(force) {
    const prev = this.lastWeather;
    const w = await this.weather.refresh({ force });
    await this.alertsCycle(false).catch((e) => this.log('Alertes', e.message));
    if (!w || w === prev) return;
    this.lastWeather = w;
    this.pushWidget();
    this.weatherDevices().forEach((d) => d.applyWeather(w).catch((e) => this.log('Appareil météo', e.message)));
    await this.updateWeatherTokens(w);
    if (prev && prev.raining !== w.raining) {
      await (w.raining ? this.rainStarted : this.rainStopped).trigger({ rate: w.rainRate || 0 }).catch(this.error);
    }
    if (prev && typeof w.gusts === 'number') {
      await this.gustsAbove.trigger({ gusts: w.gusts }, { gusts: w.gusts, prev: typeof prev.gusts === 'number' ? prev.gusts : 0 }).catch(this.error);
    }
  }

  // ------------------------------------------------------------------ alertes

  alertConfig() {
    return A.normalizeAlertConfig(this.homey.settings.get('alerts_config'));
  }

  /** Vigilance (réseau, 30 min) puis recalcul des alertes. */
  async alertsCycle(force) {
    await this.vigilance.refresh({ loc: this.weather.location(), force });
    await this.evaluateAlerts(Date.now());
  }

  computeAlerts(now) {
    const w = this.weather.current(now);
    const fc = w ? A.forecastAlerts(w.forecast || [], this.alertConfig(), now) : [];
    return A.mergeAlerts([this.vigilance.alerts(now), fc], now);
  }

  /** Compare avec l'état mémorisé : annoncée, commence, se termine, « dans N h ». */
  async evaluateAlerts(now) {
    const seen = this.homey.settings.get('alerts_seen') || {};
    const list = A.carryIds(this.computeAlerts(now), seen, now);
    const next = {};
    const fire = [];
    list.forEach((a) => {
      const s = { ...(seen[a.id] || {}) };
      if (!s.announced) { s.announced = now; fire.push(['announced', a]); }
      if (A.active(a, now) && !s.started) { s.started = now; fire.push(['started', a]); }
      s.within = s.within || [];
      s.alert = a;
      next[a.id] = s;
    });
    Object.entries(seen).forEach(([id, s]) => {
      if (!next[id] && s.started && s.alert) fire.push(['ended', s.alert]);
    });
    this.alerts = list;
    this.alertsSeen = next;
    for (const [kind, a] of fire) await this.triggerAlert(kind, a, now);
    // « commence dans moins de N heures » : une fois par alerte et par réglage de carte
    for (const a of list) await this.alertSoon.trigger(this.alertTokens(a, now), { alert: a, now }).catch(this.error);
    const str = JSON.stringify(this.alertsSeen);
    if (str !== this.lastSeenStr) { this.lastSeenStr = str; this.homey.settings.set('alerts_seen', this.alertsSeen); }
    this.applyAlertDevices(now);
    await this.updateAlertToken(now);
  }

  async triggerAlert(kind, a, now) {
    const card = { announced: this.alertAnnounced, started: this.alertStarted, ended: this.alertEnded }[kind];
    if (!card) return;
    this.log(`Alerte ${kind} : ${a.phenomenon} ${a.level} ${new Date(a.begin).toISOString()} → ${new Date(a.end).toISOString()}`);
    await card.trigger(this.alertTokens(a, now), { alert: a, now }).catch(this.error);
  }

  fmtDateTime(ms) {
    const lang = (this.homey.i18n && this.homey.i18n.getLanguage && this.homey.i18n.getLanguage()) || 'fr';
    try {
      return new Date(ms).toLocaleString(this.homey.__('settings.locale') || lang, {
        timeZone: this.manager.tz(), weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
      });
    } catch (e) {
      return new Date(ms).toISOString();
    }
  }

  alertLabel(a) {
    return this.homey.__(`phenomenon.${a.phenomenon}`);
  }

  alertTokens(a, now) {
    return {
      phenomenon: this.alertLabel(a),
      level: this.homey.__(`level.${a.level}`),
      begin: this.fmtDateTime(a.begin),
      end: this.fmtDateTime(a.end),
      hours: Math.max(0, Math.round(((a.begin - now) / 3600000) * 10) / 10),
      peak: typeof a.peak === 'number' ? a.peak : 0,
    };
  }

  /** Texte court de la prochaine alerte (ou en cours). */
  nextAlertText(now) {
    const a = this.alerts[0];
    if (!a) return this.homey.__('alerts.none');
    const when = A.active(a, now)
      ? this.homey.__('alerts.until', { end: this.fmtDateTime(a.end) })
      : this.fmtDateTime(a.begin);
    const lvl = a.level === 'info' ? '' : ` (${this.homey.__(`level.${a.level}`)})`;
    return `${this.alertLabel(a)}${lvl} — ${when}`;
  }

  applyAlertDevices(now) {
    const sig = this.alerts.map((a) => `${a.id}:${A.active(a, now)}`).join('|');
    if (sig !== this.alertSig) { this.alertSig = sig; this.pushWidget(); }
    const state = {
      seasonplan_vigilance: A.vigilanceNow(this.alerts, now),
      seasonplan_alert: this.alerts.some((a) => A.active(a, now)),
      seasonplan_next_alert: this.nextAlertText(now),
    };
    this.weatherDevices().forEach((d) => d.applyAlerts(state).catch((e) => this.log('Appareil météo', e.message)));
  }

  async updateAlertToken(now) {
    if (this.tokens && this.tokens.nextAlert) await this.tokens.nextAlert.setValue(this.nextAlertText(now)).catch(() => {});
  }

  weatherDevices() {
    try { return this.homey.drivers.getDriver('weather').getDevices(); } catch (e) { return []; }
  }

  weatherNow() {
    const w = this.weather.current();
    if (!w) throw new Error(this.homey.__('errors.no_weather'));
    return w;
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

    this.rainStarted = flow.getTriggerCard('rain_started');
    this.rainStopped = flow.getTriggerCard('rain_stopped');
    this.gustsAbove = flow.getTriggerCard('gusts_above');
    this.gustsAbove.registerRunListener(async (args, st) => st.prev < args.speed && st.gusts >= args.speed);
    flow.getConditionCard('is_raining').registerRunListener(async () => this.weatherNow().raining);
    flow.getConditionCard('rain_expected').registerRunListener(async ({ hours }) => W.rainWithin(this.weatherNow(), hours));
    flow.getConditionCard('wind_above').registerRunListener(async ({ kind, speed }) => {
      const w = this.weatherNow();
      const v = kind === 'mean' ? w.wind : w.gusts;
      return typeof v === 'number' && v >= speed;
    });
    flow.getConditionCard('weather_is').registerRunListener(async ({ condition }) => this.weatherNow().condition === condition);

    const alertFilter = (args, st) => A.matches(st.alert, args.phenomenon, args.level);
    this.alertAnnounced = flow.getTriggerCard('alert_announced');
    this.alertAnnounced.registerRunListener(async (args, st) => alertFilter(args, st));
    this.alertStarted = flow.getTriggerCard('alert_started');
    this.alertStarted.registerRunListener(async (args, st) => alertFilter(args, st));
    this.alertEnded = flow.getTriggerCard('alert_ended');
    this.alertEnded.registerRunListener(async (args, st) => alertFilter(args, st));
    this.alertSoon = flow.getTriggerCard('alert_soon');
    this.alertSoon.registerRunListener(async (args, st) => {
      if (!alertFilter(args, st)) return false;
      if (st.alert.begin - st.now > args.hours * 3600000) return false;
      const sig = `${args.phenomenon}|${args.level}|${args.hours}`;
      const s = this.alertsSeen && this.alertsSeen[st.alert.id];
      if (!s || s.within.includes(sig)) return false;
      s.within.push(sig);
      this.homey.settings.set('alerts_seen', this.alertsSeen);
      return true;
    });
    flow.getConditionCard('alert_active').registerRunListener(async ({ phenomenon, level }) => {
      const now = Date.now();
      return this.computeAlerts(now).some((a) => A.active(a, now) && A.matches(a, phenomenon, level));
    });
    flow.getConditionCard('alert_expected').registerRunListener(async ({ phenomenon, level, hours }) => {
      const now = Date.now();
      return this.computeAlerts(now).some((a) => a.begin <= now + hours * 3600000 && A.matches(a, phenomenon, level));
    });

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
        wtemp: await this.homey.flow.createToken('weather_temperature', { type: 'number', title: this.homey.__('tokens.weather_temperature') }),
        gusts: await this.homey.flow.createToken('weather_gusts', { type: 'number', title: this.homey.__('tokens.weather_gusts') }),
        rainToday: await this.homey.flow.createToken('weather_rain_today', { type: 'number', title: this.homey.__('tokens.weather_rain_today') }),
        nextAlert: await this.homey.flow.createToken('next_alert', { type: 'string', title: this.homey.__('tokens.next_alert') }),
      };
      if (this.lastWeather) await this.updateWeatherTokens(this.lastWeather);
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

  async updateWeatherTokens(w) {
    if (!this.tokens || !w) return;
    const set = (t, v) => (typeof v === 'number' ? t.setValue(v).catch(() => {}) : null);
    await set(this.tokens.wtemp, w.temperature);
    await set(this.tokens.gusts, w.gusts);
    await set(this.tokens.rainToday, w.rainToday);
  }

  // ------------------------------------------------------------------ widget « Saison et météo »

  /** État compact pour le widget. */
  widgetState() {
    const now = Date.now();
    const st = this.manager.status(new Date(now));
    const w = this.weather.current(now);
    const alerts = this.computeAlerts(now);
    return {
      timezone: this.manager.tz(),
      today: st.today,
      season: st.season,
      seasonSource: st.seasonSource,
      autoSeason: st.auto ? st.auto.season : null,
      heatwave: st.heatwave,
      mean: st.mean,
      upcoming: st.upcoming,
      weather: w ? {
        temperature: w.temperature,
        apparent: w.apparent,
        condition: w.condition,
        raining: w.raining,
        rainRate: w.rainRate,
        nextRain: w.nextRain,
        rainToday: w.rainToday,
        wind: w.wind,
        gusts: w.gusts,
        windAngle: w.windAngle,
        tmin: w.tmin,
        tmax: w.tmax,
        hourly: (w.hourly || []).slice(0, 24),
      } : null,
      vigilance: A.vigilanceNow(alerts, now),
      alerts: alerts.slice(0, 3).map((a) => ({
        phenomenon: a.phenomenon,
        level: a.level,
        source: a.source,
        active: A.active(a, now),
        begin: a.begin,
        end: a.end,
        peak: a.peak,
      })),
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
      sensorConfigured: !!sensor,
      ...st,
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
    if (refresh) await this.weatherCycle(true);
    return this.weather.status();
  }

  apiSetLocation(body) {
    if (!body || body.lat == null || body.lon == null || body.lat === '' || body.lon === '') {
      this.homey.settings.unset('weather_location');
    } else {
      const lat = Number(body.lat);
      const lon = Number(body.lon);
      if (!(lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180)) throw new Error(this.homey.__('errors.bad_location'));
      this.homey.settings.set('weather_location', { lat, lon });
    }
    return this.apiWeather({ refresh: true });
  }

  async apiAlerts({ refresh } = {}) {
    if (refresh) await this.alertsCycle(true);
    const now = Date.now();
    const v = this.vigilance;
    return {
      now,
      alerts: this.computeAlerts(now).map((a) => ({
        ...a, active: A.active(a, now), beginText: this.fmtDateTime(a.begin), endText: this.fmtDateTime(a.end),
      })),
      vigilance: {
        hasKey: !!v.key(),
        error: v.error,
        department: v.data ? v.data.department : null,
        updatedAt: v.data ? v.data.updatedAt : null,
        fetchedAt: v.data ? v.data.fetchedAt : null,
        level: A.vigilanceNow(this.computeAlerts(now), now),
      },
      config: this.alertConfig(),
    };
  }

  async apiPutAlertsConfig(body) {
    this.homey.settings.set('alerts_config', A.normalizeAlertConfig(body || {}));
    await this.alertsCycle(true);
    return this.apiAlerts();
  }

  async apiPutKey(body) {
    const key = body && typeof body.key === 'string' ? body.key.trim() : '';
    if (key) this.homey.settings.set('mf_api_key', key);
    else this.homey.settings.unset('mf_api_key');
    this.vigilance.data = null;
    await this.alertsCycle(true);
    return this.apiAlerts();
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
