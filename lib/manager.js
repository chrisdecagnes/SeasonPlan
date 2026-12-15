'use strict';

const { EventEmitter } = require('events');
const S = require('./season');
const { localParts } = require('./time');

/**
 * État de SeasonPlan : relevés, saison automatique, forçages, canicule.
 * Réglages Homey : 'config', 'state', 'days'.
 * Événements : 'season' (season, prev, eff), 'heatwave' (on, eff), 'update' (eff).
 */
class SeasonManager extends EventEmitter {

  constructor({ homey, log }) {
    super();
    this.homey = homey;
    this.log = log || (() => {});
    this.last = null; // dernier état en vigueur émis
    this.lastMean = null;
    this.lastIndicator = null;
  }

  tz() {
    try { return this.homey.clock.getTimezone() || 'Europe/Paris'; } catch (e) { return 'Europe/Paris'; }
  }

  local(now) {
    return localParts(now || new Date(), this.tz());
  }

  config() {
    return S.normalizeConfig(this.homey.settings.get('config'));
  }

  setConfig(c) {
    const cfg = S.normalizeConfig(c);
    this.homey.settings.set('config', cfg);
    return cfg;
  }

  state() {
    return S.normalizeState(this.homey.settings.get('state'));
  }

  saveState(st) {
    this.homey.settings.set('state', st);
  }

  days() {
    const d = this.homey.settings.get('days');
    return d && typeof d === 'object' ? d : {};
  }

  /** Relevé de la sonde extérieure (°C). */
  sample(value, now = new Date()) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < -50 || value > 65) return false;
    const { dateKey } = this.local(now);
    this.homey.settings.set('days', S.addSample(this.days(), dateKey, Math.round(value * 10) / 10));
    return true;
  }

  /** Recalcule saison et canicule ; émet les changements. Renvoie l'état en vigueur. */
  evaluate(now = new Date()) {
    const cfg = this.config();
    const st = this.state();
    const { dateKey, hour } = this.local(now);
    const days = this.days();
    const mean = S.rollingMean(days, dateKey, cfg.meanDays);
    const auto = S.autoSeason(st.auto, dateKey, mean, cfg);
    if (!st.auto || auto.season !== st.auto.season || auto.since !== st.auto.since) {
      if (st.auto) this.log(`Saison automatique : ${st.auto.season} → ${auto.season} (${auto.reason})`);
      st.auto = auto;
    }
    const ind = S.heatIndicator(days, dateKey, hour, cfg.heatwave.days);
    const season = st.manual || st.auto.season;
    if (season === 'summer') {
      const hwAuto = S.heatwaveAuto(st.heatwave.auto, ind, cfg.heatwave);
      if (hwAuto !== st.heatwave.auto) this.log(`Canicule automatique : ${hwAuto ? 'début' : 'fin'}`);
      st.heatwave.auto = hwAuto;
    } else {
      st.heatwave.auto = false;
      st.heatwave.manual = null;
    }
    const eff = S.effective(st);
    if (eff.heatwave && !(this.last && this.last.heatwave)) st.heatwave.since = st.heatwave.since || now.getTime();
    if (!eff.heatwave) st.heatwave.since = null;
    this.saveState(st);
    this.lastMean = mean;
    this.lastIndicator = ind;
    this.emitChanges(eff);
    return eff;
  }

  emitChanges(eff) {
    const prev = this.last;
    this.last = eff;
    if (!prev) { this.emit('update', eff); return; }
    if (prev.season !== eff.season) this.emit('season', eff.season, prev.season, eff);
    if (prev.heatwave !== eff.heatwave) this.emit('heatwave', eff.heatwave, eff);
    if (prev.season !== eff.season || prev.heatwave !== eff.heatwave
      || prev.seasonSource !== eff.seasonSource || prev.heatwaveSource !== eff.heatwaveSource) this.emit('update', eff);
  }

  /** Impose une saison ; null = retour en automatique. */
  setSeason(season, now = new Date()) {
    if (season !== null && !S.SEASONS.includes(season)) throw new Error('invalid_season');
    const st = this.state();
    st.manual = season;
    this.saveState(st);
    this.log(season ? `Saison imposée : ${season}` : 'Retour à la saison automatique');
    return this.evaluate(now);
  }

  /** Force la canicule (true / false) ; null = automatique. Marche refusée hors été. */
  setHeatwave(value, now = new Date()) {
    if (value !== null && typeof value !== 'boolean') throw new Error('invalid_value');
    const st = this.state();
    const season = st.manual || (st.auto && st.auto.season);
    if (value === true && season !== 'summer') throw new Error('not_summer');
    st.heatwave.manual = season === 'summer' ? value : null;
    this.saveState(st);
    return this.evaluate(now);
  }

  status(now = new Date()) {
    const cfg = this.config();
    const eff = this.evaluate(now);
    const st = this.state();
    const { dateKey, hour } = this.local(now);
    const days = this.days();
    const history = [];
    for (let i = 29; i >= 0; i -= 1) {
      const k = S.addDays(dateKey, -i);
      const d = days[k];
      history.push(d ? {
        date: k, mean: Math.round(S.dayMean(d) * 10) / 10, min: d.min, max: d.max, n: d.n, complete: d.n >= S.MIN_SAMPLES_DAY,
      } : { date: k, mean: null });
    }
    return {
      today: dateKey,
      hour,
      ...eff,
      auto: st.auto,
      manual: st.manual,
      heatwaveAuto: st.heatwave.auto,
      heatwaveManual: st.heatwave.manual,
      heatwaveSince: st.heatwave.since,
      mean: this.lastMean,
      indicator: this.lastIndicator,
      upcoming: S.upcoming(st.auto, cfg, this.lastMean === null),
      history,
      config: cfg,
    };
  }

}

module.exports = { SeasonManager };
