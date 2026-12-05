'use strict';

/**
 * Météo : modèles de Météo-France (AROME France 1,5–2,5 km, ARPEGE Europe)
 * servis par Open-Meteo (sans clé, usage non commercial, données CC BY 4.0).
 * Fonctions pures (URL, lecture de la réponse) + service de rafraîchissement.
 */

const API = 'https://api.open-meteo.com/v1/forecast';
const MODEL = 'meteofrance_seamless';
const REFRESH = 15 * 60000;
const RAIN_MIN = 0.1; // mm/h : en dessous, on considère qu'il ne pleut pas

/** Code WMO → condition simplifiée. */
const CONDITIONS = ['clear', 'partly_cloudy', 'cloudy', 'fog', 'drizzle', 'rain', 'showers', 'snow', 'thunderstorm'];
function conditionOf(code) {
  if (code == null) return null;
  if (code === 0 || code === 1) return 'clear';
  if (code === 2) return 'partly_cloudy';
  if (code === 3) return 'cloudy';
  if (code === 45 || code === 48) return 'fog';
  if (code >= 51 && code <= 57) return 'drizzle';
  if ((code >= 61 && code <= 67)) return 'rain';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  if (code >= 80 && code <= 82) return 'showers';
  if (code >= 95) return 'thunderstorm';
  return 'cloudy';
}

function buildUrl(lat, lon) {
  const p = new URLSearchParams({
    latitude: lat.toFixed(4),
    longitude: lon.toFixed(4),
    models: MODEL,
    timezone: 'auto',
    wind_speed_unit: 'kmh',
    forecast_days: '3',
    current: 'temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m',
    minutely_15: 'precipitation',
    forecast_minutely_15: '8',
    past_minutely_15: '1',
    hourly: 'precipitation,wind_gusts_10m,weather_code,temperature_2m',
    daily: 'precipitation_sum,temperature_2m_max,temperature_2m_min,wind_gusts_10m_max',
  });
  return `${API}?${p.toString()}`;
}

const r1 = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 10) / 10 : null);
const sum = (a) => r1((a || []).reduce((s, v) => s + (typeof v === 'number' ? v : 0), 0));

/** Heure locale « AAAA-MM-JJTHH:MM » (format Open-Meteo avec timezone=auto) → ms UTC. */
function localToMs(t, offsetSec) {
  return Date.parse(`${t}:00Z`) - (offsetSec || 0) * 1000;
}

/**
 * Lit la réponse Open-Meteo.
 * @returns {object} temperature, humidity, apparent, rainRate (mm/h), raining, condition, code,
 *   wind, gusts, windAngle, rainToday, rainNext2h, nextRain (ms|null), gustsMaxToday, tmax, tmin,
 *   hourly [{t, rain, gusts}] (24 h), observedAt (ms)
 */
function parse(json, nowMs = Date.now()) {
  if (!json || !json.current) throw new Error('réponse météo incomplète');
  const off = json.utc_offset_seconds || 0;
  const c = json.current;
  const m15 = json.minutely_15 || {};
  const times15 = (m15.time || []).map((t) => localToMs(t, off));
  const p15 = m15.precipitation || [];
  // quart d'heure en cours : le dernier qui a commencé
  let i15 = -1;
  times15.forEach((t, i) => { if (t <= nowMs) i15 = i; });
  const cur15 = i15 >= 0 ? p15[i15] : null;
  // intensité : quart d'heure en cours ×4, sinon précipitation « current » (valeur horaire)
  const rainRate = cur15 != null ? r1(cur15 * 4) : r1(c.precipitation);
  const next15 = p15.slice(i15 + 1, i15 + 9);

  const h = json.hourly || {};
  const ht = (h.time || []).map((t) => localToMs(t, off));
  const hourly = [];
  const forecast = []; // 48 h pour les alertes
  let nextRain = rainRate != null && rainRate >= RAIN_MIN ? nowMs : null;
  ht.forEach((t, i) => {
    if (t + 3600000 <= nowMs || t > nowMs + 48 * 3600000) return;
    const rain = r1(h.precipitation ? h.precipitation[i] : null);
    const gusts = r1(h.wind_gusts_10m ? h.wind_gusts_10m[i] : null);
    forecast.push({
      t, rain, gusts, code: h.weather_code ? h.weather_code[i] : null, temp: r1(h.temperature_2m ? h.temperature_2m[i] : null),
    });
    if (t > nowMs + 24 * 3600000) return;
    hourly.push({ t, rain, gusts });
    if (nextRain === null && rain != null && rain >= RAIN_MIN) nextRain = Math.max(t, nowMs);
  });
  // affinage au quart d'heure dans les 2 prochaines heures
  if (nextRain !== null && nextRain > nowMs) {
    const k = next15.findIndex((v) => v != null && v * 4 >= RAIN_MIN);
    if (k >= 0) nextRain = Math.min(nextRain, times15[i15 + 1 + k]);
  }

  const d = json.daily || {};
  const code = typeof c.weather_code === 'number' ? c.weather_code : null;
  return {
    observedAt: c.time ? localToMs(c.time, off) : nowMs,
    temperature: r1(c.temperature_2m),
    apparent: r1(c.apparent_temperature),
    humidity: r1(c.relative_humidity_2m),
    code,
    condition: conditionOf(code),
    rainRate,
    raining: rainRate != null && rainRate >= RAIN_MIN,
    rainNext2h: next15.length ? sum(next15) : null,
    nextRain,
    rainToday: d.precipitation_sum ? r1(d.precipitation_sum[0]) : null,
    tmax: d.temperature_2m_max ? r1(d.temperature_2m_max[0]) : null,
    tmin: d.temperature_2m_min ? r1(d.temperature_2m_min[0]) : null,
    gustsMaxToday: d.wind_gusts_10m_max ? r1(d.wind_gusts_10m_max[0]) : null,
    wind: r1(c.wind_speed_10m),
    gusts: r1(c.wind_gusts_10m),
    windAngle: typeof c.wind_direction_10m === 'number' ? Math.round(c.wind_direction_10m) : null,
    hourly,
    forecast,
    elevation: json.elevation,
    model: MODEL,
  };
}

/** Pluie attendue dans les N heures ? (prévision horaire + quart d'heure en cours) */
function rainWithin(w, hours, nowMs = Date.now()) {
  if (!w) return false;
  if (w.raining) return true;
  return w.nextRain !== null && w.nextRain !== undefined && w.nextRain <= nowMs + hours * 3600000;
}

// ------------------------------------------------------------------ service

async function defaultFetchJson(url) {
  if (typeof fetch === 'function') {
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }
  return new Promise((resolve, reject) => {
    require('https').get(url, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (ch) => { data += ch; });
      res.on('end', () => {
        if (res.statusCode !== 200) { reject(new Error(`HTTP ${res.statusCode}`)); return; }
        try { resolve(JSON.parse(data)); } catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}

/**
 * Rafraîchit la météo (cache dans le réglage 'weather') et signale les changements.
 * Emplacement : réglage 'weather_location' {lat, lon} sinon géolocalisation de Homey.
 */
class WeatherService {

  constructor({ homey, log, fetchJson }) {
    this.homey = homey;
    this.log = log || (() => {});
    this.fetchJson = fetchJson || defaultFetchJson;
    const cache = homey.settings.get('weather');
    this.data = cache && cache.temperature !== undefined ? cache : null;
    this.error = null;
    this.fetchedAt = this.data ? this.data.fetchedAt || null : null;
  }

  location() {
    const o = this.homey.settings.get('weather_location');
    if (o && Number.isFinite(o.lat) && Number.isFinite(o.lon)) return { lat: o.lat, lon: o.lon, source: 'manual' };
    try {
      const lat = this.homey.geolocation.getLatitude();
      const lon = this.homey.geolocation.getLongitude();
      if (Number.isFinite(lat) && Number.isFinite(lon) && !(lat === 0 && lon === 0)) return { lat, lon, source: 'homey' };
    } catch (e) { /* pas de géolocalisation */ }
    return null;
  }

  fresh(nowMs = Date.now()) {
    return !!(this.data && this.fetchedAt && nowMs - this.fetchedAt < REFRESH - 30000);
  }

  /** Télécharge si nécessaire ; renvoie les données (ou les dernières connues). */
  async refresh({ force = false, now = Date.now() } = {}) {
    if (!force && this.fresh(now)) return this.data;
    const loc = this.location();
    if (!loc) { this.error = 'no_location'; return this.data; }
    try {
      const json = await this.fetchJson(buildUrl(loc.lat, loc.lon));
      this.data = { ...parse(json, now), fetchedAt: now, location: loc };
      this.fetchedAt = now;
      this.error = null;
      this.homey.settings.set('weather', this.data);
    } catch (e) {
      this.error = e.message;
      this.log('Météo', e.message);
    }
    return this.data;
  }

  /** Données utilisables (moins de 2 h). */
  current(nowMs = Date.now()) {
    return this.data && this.fetchedAt && nowMs - this.fetchedAt < 2 * 3600000 ? this.data : null;
  }

  status() {
    return {
      location: this.location(), fetchedAt: this.fetchedAt, error: this.error, data: this.data,
    };
  }

}

module.exports = {
  API, MODEL, REFRESH, RAIN_MIN, CONDITIONS, conditionOf, buildUrl, parse, rainWithin, WeatherService,
};
