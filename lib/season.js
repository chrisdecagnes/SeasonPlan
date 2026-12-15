'use strict';

/**
 * Moteur de SeasonPlan (fonctions pures, sans Homey) :
 *  - saison automatique : dates de référence avancées / retardées selon la
 *    moyenne des températures extérieures journalières (fenêtre ± F jours) ;
 *  - indicateur canicule sur les D derniers jours (moyenne des maxima et des minima).
 * Cahier des charges : docs/CAHIER-DES-CHARGES.md
 */

const SEASONS = ['winter', 'spring', 'summer', 'autumn'];
const NEXT = {
  winter: 'spring', spring: 'summer', summer: 'autumn', autumn: 'winter',
};
const KEEP_DAYS = 35;
const MIN_SAMPLES_DAY = 24; // 4 h de relevés (toutes les 10 min) pour qu'un jour compte
const MIN_SAMPLES_HW = 12; // 2 h pour l'indicateur canicule
const HW_TODAY_HOUR = 18; // le jour en cours compte pour la canicule à partir de 18 h

const DEFAULTS = Object.freeze({
  sensor: null, // { device, capability }
  dates: {
    winter: '12-01', spring: '03-01', summer: '06-01', autumn: '09-01',
  },
  window: 21,
  meanDays: 5,
  thresholds: {
    spring: 10, summer: 18, autumn: 15, winter: 7,
  },
  heatwave: {
    auto: true, days: 3, max: 33, min: 20, hysteresis: 1,
  },
});

// ------------------------------------------------------------------ dates « AAAA-MM-JJ »

function isValidKey(k) {
  if (typeof k !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(k)) return false;
  const d = new Date(`${k}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === k;
}

function addDays(key, n) {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function isValidMonthDay(md) {
  return typeof md === 'string' && /^\d{2}-\d{2}$/.test(md) && md !== '02-29' && isValidKey(`2001-${md}`);
}

// ------------------------------------------------------------------ réglages

function num(v, min, max, def) {
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, Math.round(n * 10) / 10));
}

function normalizeConfig(c) {
  const i = c && typeof c === 'object' ? c : {};
  const d = DEFAULTS;
  const dates = {};
  SEASONS.forEach((s) => {
    const v = i.dates && i.dates[s];
    dates[s] = isValidMonthDay(v) ? v : d.dates[s];
  });
  const th = {};
  SEASONS.forEach((s) => { th[s] = num(i.thresholds && i.thresholds[s], -20, 40, d.thresholds[s]); });
  const hw = i.heatwave || {};
  const sensor = i.sensor && typeof i.sensor.device === 'string' && typeof i.sensor.capability === 'string'
    && /^measure_temperature/.test(i.sensor.capability)
    ? { device: i.sensor.device, capability: i.sensor.capability } : null;
  return {
    sensor,
    dates,
    window: Math.round(num(i.window, 0, 45, d.window)),
    meanDays: Math.round(num(i.meanDays, 1, 14, d.meanDays)),
    thresholds: th,
    heatwave: {
      auto: hw.auto !== false,
      days: Math.round(num(hw.days, 1, 7, d.heatwave.days)),
      max: num(hw.max, 20, 50, d.heatwave.max),
      min: num(hw.min, 10, 35, d.heatwave.min),
      hysteresis: num(hw.hysteresis, 0, 5, d.heatwave.hysteresis),
    },
  };
}

// ------------------------------------------------------------------ dates de référence

/** Saison « calendrier » d'un jour : la date de référence la plus récente ≤ ce jour. */
function nominalSeason(key, dates) {
  const y = Number(key.slice(0, 4));
  let best = null;
  SEASONS.forEach((s) => {
    let k = `${y}-${dates[s]}`;
    if (k > key) k = `${y - 1}-${dates[s]}`;
    if (!best || k > best.since) best = { season: s, since: k };
  });
  return best;
}

/** Date de référence de la saison qui suit `season`, strictement après `since`. */
function nextNominal(season, since, dates) {
  const next = NEXT[season];
  const y = Number(since.slice(0, 4));
  let k = `${y}-${dates[next]}`;
  if (k <= since) k = `${y + 1}-${dates[next]}`;
  return { season: next, date: k };
}

function conditionMet(next, mean, th) {
  if (mean == null) return false;
  if (next === 'spring') return mean >= th.spring;
  if (next === 'summer') return mean >= th.summer;
  if (next === 'autumn') return mean < th.autumn;
  return mean < th.winter;
}

/**
 * Saison automatique du jour `today`.
 * @param {{season, since}|null} prev état précédent
 * @param {string} today AAAA-MM-JJ (heure locale)
 * @param {number|null} mean moyenne glissante (°C) ; null = dates de référence exactes
 * @param {object} cfg réglages normalisés
 * @returns {{season, since, reason}} reason : 'start' | 'same' | 'date' | 'temperature'
 */
function autoSeason(prev, today, mean, cfg) {
  let cur;
  let reason = 'same';
  if (prev && SEASONS.includes(prev.season) && isValidKey(prev.since) && prev.since <= today) {
    cur = { season: prev.season, since: prev.since };
  } else {
    cur = nominalSeason(today, cfg.dates);
    reason = 'start';
  }
  for (let i = 0; i < 8; i += 1) {
    const nom = nextNominal(cur.season, cur.since, cfg.dates);
    const early = addDays(nom.date, -cfg.window);
    const late = addDays(nom.date, cfg.window);
    if (mean == null ? today >= nom.date : today >= late) {
      // sans moyenne (pas de sonde, pas assez de jours mesurés) : date de référence exacte ;
      // sinon passage forcé en fin de fenêtre
      cur = { season: nom.season, since: mean == null ? nom.date : late };
      reason = 'date';
    } else if (today >= early && conditionMet(nom.season, mean, cfg.thresholds)) {
      cur = { season: nom.season, since: today };
      reason = 'temperature';
    } else {
      break;
    }
  }
  return { ...cur, reason };
}

/**
 * Prochain passage possible : { season, earliest, nominal, latest, fixed }.
 * fixed (pas de moyenne ou fenêtre nulle) : passage à la date de référence.
 */
function upcoming(cur, cfg, noMean = false) {
  const nom = nextNominal(cur.season, cur.since, cfg.dates);
  const w = noMean ? 0 : cfg.window;
  return {
    season: nom.season,
    earliest: addDays(nom.date, -w),
    nominal: nom.date,
    latest: addDays(nom.date, w),
    fixed: w === 0,
    threshold: cfg.thresholds[nom.season],
    direction: nom.season === 'spring' || nom.season === 'summer' ? 'above' : 'below',
  };
}

// ------------------------------------------------------------------ relevés journaliers

/** Ajoute un relevé (renvoie un nouvel objet, ne garde que KEEP_DAYS jours). */
function addSample(days, key, value) {
  const out = { ...(days || {}) };
  const d = out[key] ? { ...out[key] } : {
    sum: 0, n: 0, min: value, max: value,
  };
  d.sum = Math.round((d.sum + value) * 100) / 100;
  d.n += 1;
  d.min = Math.min(d.min, value);
  d.max = Math.max(d.max, value);
  out[key] = d;
  const limit = addDays(key, -KEEP_DAYS);
  Object.keys(out).forEach((k) => { if (k < limit) delete out[k]; });
  return out;
}

function dayMean(d) {
  return d && d.n ? d.sum / d.n : null;
}

/** Moyenne des N derniers jours complets avant `today` (cherchés sur 2N jours), ou null. */
function rollingMean(days, today, n) {
  const vals = [];
  for (let i = 1; i <= 2 * n && vals.length < n; i += 1) {
    const d = days && days[addDays(today, -i)];
    if (d && d.n >= MIN_SAMPLES_DAY) vals.push(dayMean(d));
  }
  if (vals.length < n) return null;
  return Math.round((vals.reduce((a, b) => a + b, 0) / n) * 10) / 10;
}

/**
 * Indicateur canicule : moyennes des maxima et des minima des D derniers jours,
 * aujourd'hui compris à partir de 18 h (sinon jusqu'à hier). null si un jour manque.
 */
function heatIndicator(days, today, hour, d) {
  // 1.0.0 : sans assez de relevés aujourd'hui (redémarrage, sonde muette), on s'arrête à hier
  const todayOk = days && days[today] && days[today].n >= MIN_SAMPLES_HW;
  const end = hour >= HW_TODAY_HOUR && todayOk ? today : addDays(today, -1);
  let sMax = 0;
  let sMin = 0;
  for (let i = 0; i < d; i += 1) {
    const day = days && days[addDays(end, -i)];
    if (!day || day.n < MIN_SAMPLES_HW) return null;
    sMax += day.max;
    sMin += day.min;
  }
  return { max: Math.round((sMax / d) * 10) / 10, min: Math.round((sMin / d) * 10) / 10, end };
}

/** Canicule automatique, avec hystérésis. Sans indicateur : état précédent conservé. */
function heatwaveAuto(prev, ind, hw) {
  if (!hw.auto) return false;
  if (!ind) return !!prev;
  if (!prev) return ind.max >= hw.max && ind.min >= hw.min;
  return !(ind.max < hw.max - hw.hysteresis || ind.min < hw.min - hw.hysteresis);
}

// ------------------------------------------------------------------ état en vigueur

function normalizeState(s) {
  const i = s && typeof s === 'object' ? s : {};
  const auto = i.auto && SEASONS.includes(i.auto.season) && isValidKey(i.auto.since)
    ? { season: i.auto.season, since: i.auto.since, reason: i.auto.reason || 'same' } : null;
  const hw = i.heatwave || {};
  return {
    auto,
    manual: SEASONS.includes(i.manual) ? i.manual : null,
    heatwave: {
      auto: !!hw.auto,
      manual: typeof hw.manual === 'boolean' ? hw.manual : null,
      since: typeof hw.since === 'number' ? hw.since : null,
    },
  };
}

/** Saison et canicule en vigueur, avec leur source. */
function effective(state) {
  const season = state.manual || (state.auto ? state.auto.season : null);
  const summer = season === 'summer';
  const hwManual = state.heatwave.manual;
  return {
    season,
    seasonSource: state.manual ? 'manual' : 'auto',
    heatwave: summer ? (hwManual !== null ? hwManual : state.heatwave.auto) : false,
    heatwaveSource: hwManual !== null && summer ? 'manual' : 'auto',
  };
}

module.exports = {
  SEASONS,
  NEXT,
  DEFAULTS,
  KEEP_DAYS,
  MIN_SAMPLES_DAY,
  isValidKey,
  addDays,
  isValidMonthDay,
  normalizeConfig,
  nominalSeason,
  nextNominal,
  conditionMet,
  autoSeason,
  upcoming,
  addSample,
  dayMean,
  rollingMean,
  heatIndicator,
  heatwaveAuto,
  normalizeState,
  effective,
};
