'use strict';

/**
 * Alertes météo datées :
 *  - vigilance officielle de Météo-France (API « DPVigilance », clé gratuite du portail
 *    portail-api.meteofrance.fr), par département (+ littoral « dd10 ») ;
 *  - alertes locales calculées sur les prévisions horaires AROME / ARPEGE, à vos seuils
 *    (rafales, forte pluie, orage, neige, gel).
 * Une alerte : { id, source: 'vigilance'|'forecast', phenomenon, level, begin, end, peak }
 *   level : 'info' (prévision locale), 'yellow', 'orange', 'red' ; begin/end en ms UTC.
 */

const VIGILANCE_URL = 'https://public-api.meteofrance.fr/public/DPVigilance/v1/cartevigilance/encours';
const GEO_URL = 'https://geo.api.gouv.fr/communes';
const VIGILANCE_REFRESH = 30 * 60000;

const PHENOMENA = ['wind', 'rain', 'storm', 'flood', 'snow', 'heat', 'cold', 'avalanche', 'waves', 'frost'];
// identifiants Météo-France → phénomènes de l'application
const MF_PHENOMENA = {
  1: 'wind', 2: 'rain', 3: 'storm', 4: 'flood', 5: 'snow', 6: 'heat', 7: 'cold', 8: 'avalanche', 9: 'waves',
};
const MF_COLORS = { 2: 'yellow', 3: 'orange', 4: 'red' };
const LEVELS = ['info', 'yellow', 'orange', 'red'];
const levelRank = (l) => LEVELS.indexOf(l) + 1; // info 1 … red 4

const FORECAST_DEFAULTS = Object.freeze({
  wind: { enabled: true, threshold: 50 }, // rafales km/h (stores, parasols…)
  rain: { enabled: true, threshold: 4 }, // mm/h
  storm: { enabled: true },
  snow: { enabled: true },
  frost: { enabled: false, threshold: 0 }, // °C
});

function normalizeAlertConfig(c) {
  const i = c && typeof c === 'object' ? c : {};
  const n = (v, min, max, d) => {
    const x = Number(v);
    return Number.isFinite(x) ? Math.min(max, Math.max(min, Math.round(x * 10) / 10)) : d;
  };
  const f = (k) => i[k] || {};
  return {
    wind: { enabled: f('wind').enabled !== false, threshold: n(f('wind').threshold, 10, 200, 50) },
    rain: { enabled: f('rain').enabled !== false, threshold: n(f('rain').threshold, 0.5, 100, 4) },
    storm: { enabled: f('storm').enabled !== false },
    snow: { enabled: f('snow').enabled !== false },
    frost: { enabled: f('frost').enabled === true, threshold: n(f('frost').threshold, -20, 5, 0) },
    department: /^(\d{2}|2[AB]|97\d)$/.test(String(i.department || '')) ? String(i.department) : null,
  };
}

// ------------------------------------------------------------------ vigilance Météo-France

/**
 * Lit la carte de vigilance pour un département : épisodes jaune / orange / rouge,
 * créneaux consécutifs de même couleur fusionnés (y compris entre J et J+1).
 */
function parseVigilance(json, department) {
  const product = json && json.product;
  if (!product || !Array.isArray(product.periods)) throw new Error('carte de vigilance illisible');
  const domains = [department, `${department}10`];
  const slots = []; // {phenomenon, level, begin, end, domain}
  product.periods.forEach((p) => {
    const ids = (p.timelaps && p.timelaps.domain_ids) || [];
    ids.filter((d) => domains.includes(String(d.domain_id))).forEach((d) => {
      (d.phenomenon_items || []).forEach((ph) => {
        const phenomenon = MF_PHENOMENA[Number(ph.phenomenon_id)];
        if (!phenomenon) return;
        (ph.timelaps_items || []).forEach((t) => {
          const level = MF_COLORS[Number(t.color_id)];
          const begin = Date.parse(t.begin_time);
          const end = Date.parse(t.end_time);
          if (!level || !Number.isFinite(begin) || !Number.isFinite(end)) return;
          slots.push({
            phenomenon, level, begin, end, domain: String(d.domain_id),
          });
        });
      });
    });
  });
  slots.sort((a, b) => a.phenomenon.localeCompare(b.phenomenon) || a.level.localeCompare(b.level) || a.begin - b.begin);
  const out = [];
  slots.forEach((s) => {
    const last = out[out.length - 1];
    if (last && last.phenomenon === s.phenomenon && last.level === s.level && s.begin <= last.end) {
      last.end = Math.max(last.end, s.end);
    } else {
      out.push({ ...s });
    }
  });
  return {
    updatedAt: Date.parse(product.update_time) || null,
    alerts: out.map((a) => ({
      id: `mf-${a.phenomenon}-${a.level}-${a.begin}`,
      source: 'vigilance',
      phenomenon: a.phenomenon,
      level: a.level,
      begin: a.begin,
      end: a.end,
      peak: null,
      coastal: a.domain.length > 3,
    })),
  };
}

// ------------------------------------------------------------------ alertes locales (prévisions)

const isStorm = (code) => typeof code === 'number' && code >= 95;
const isSnow = (code) => typeof code === 'number' && ((code >= 71 && code <= 77) || code === 85 || code === 86);

/**
 * Épisodes sur les prévisions horaires [{t, rain, gusts, code, temp}] (heure de début de chaque créneau).
 * Un épisode = heures consécutives au-dessus du seuil ; peak = valeur la plus forte.
 */
function forecastAlerts(hours, cfg, nowMs = Date.now()) {
  const rules = [
    ['wind', cfg.wind.enabled, (h) => (typeof h.gusts === 'number' && h.gusts >= cfg.wind.threshold ? h.gusts : null)],
    ['rain', cfg.rain.enabled, (h) => (typeof h.rain === 'number' && h.rain >= cfg.rain.threshold ? h.rain : null)],
    ['storm', cfg.storm.enabled, (h) => (isStorm(h.code) ? h.code : null)],
    ['snow', cfg.snow.enabled, (h) => (isSnow(h.code) ? (h.rain || 0) : null)],
    ['frost', cfg.frost.enabled, (h) => (typeof h.temp === 'number' && h.temp <= cfg.frost.threshold ? h.temp : null)],
  ];
  const out = [];
  rules.forEach(([phenomenon, enabled, test]) => {
    if (!enabled) return;
    let cur = null;
    (hours || []).forEach((h) => {
      if (h.t + 3600000 <= nowMs) return;
      const v = test(h);
      if (v !== null) {
        if (cur && h.t <= cur.end) {
          cur.end = h.t + 3600000;
          cur.peak = phenomenon === 'frost' ? Math.min(cur.peak, v) : Math.max(cur.peak, v);
        } else {
          if (cur) out.push(cur);
          cur = {
            source: 'forecast', phenomenon, level: 'info', begin: h.t, end: h.t + 3600000, peak: v,
          };
        }
      }
    });
    if (cur) out.push(cur);
  });
  // identifiant stable : phénomène + jour/heure de début (une prévision qui glisse d'une heure reste la même alerte)
  return out.map((a) => ({
    ...a,
    id: `fc-${a.phenomenon}-${Math.round(a.begin / (3 * 3600000))}`,
    peak: a.phenomenon === 'storm' ? null : Math.round(a.peak * 10) / 10,
  }));
}

/** Liste triée (début, puis gravité), sans les alertes terminées. */
function mergeAlerts(lists, nowMs = Date.now()) {
  return [].concat(...lists)
    .filter((a) => a.end > nowMs)
    .sort((a, b) => a.begin - b.begin || levelRank(b.level) - levelRank(a.level));
}

const active = (a, nowMs) => a.begin <= nowMs && a.end > nowMs;

/**
 * Suivi d'une alerte d'un calcul à l'autre. L'identifiant dépend du début, or le début
 * glisse : les heures passées sortent des prévisions, une prévision avance d'une heure,
 * la carte de vigilance repart de minuit quand J+1 devient J. Une alerte dont
 * l'identifiant est nouveau reprend donc celui d'une alerte déjà suivie de même source,
 * phénomène et niveau dont la période la recouvre ou la touche ; si celle-ci a déjà
 * commencé, son début d'origine est gardé.
 * @param {object[]} list alertes du calcul en cours
 * @param {object} seen réglage 'alerts_seen' : { id: { alert, … } }
 */
function carryIds(list, seen, nowMs = Date.now()) {
  const known = seen && typeof seen === 'object' ? seen : {};
  const used = new Set(list.filter((a) => known[a.id]).map((a) => a.id));
  const prev = Object.entries(known)
    .filter(([id, s]) => !used.has(id) && s && s.alert)
    .map(([id, s]) => ({ id, a: s.alert }));
  return list.map((a) => {
    if (known[a.id]) return a;
    const p = prev.find(({ id, a: o }) => !used.has(id) && o.source === a.source && o.phenomenon === a.phenomenon
      && o.level === a.level && a.begin <= o.end && a.end >= o.begin);
    if (!p) return a;
    used.add(p.id);
    const begin = p.a.begin < a.begin && p.a.begin <= nowMs ? p.a.begin : a.begin;
    return { ...a, id: p.id, begin };
  });
}

/** Filtre Flow : phénomène ('any' ou un phénomène) et niveau minimum ('any', 'yellow'…). */
function matches(a, phenomenon, minLevel) {
  if (phenomenon && phenomenon !== 'any' && a.phenomenon !== phenomenon) return false;
  if (minLevel && minLevel !== 'any' && levelRank(a.level) < levelRank(minLevel)) return false;
  return true;
}

/** Niveau de vigilance Météo-France en cours (green si aucun). */
function vigilanceNow(alerts, nowMs = Date.now()) {
  let best = 1;
  alerts.forEach((a) => { if (a.source === 'vigilance' && active(a, nowMs)) best = Math.max(best, levelRank(a.level)); });
  return best <= 1 ? 'green' : LEVELS[best - 1];
}

// ------------------------------------------------------------------ service

async function defaultRequest(url, headers) {
  if (typeof fetch === 'function') {
    const res = await fetch(url, { headers });
    if (res.status === 401 || res.status === 403) throw new Error('bad_key');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }
  return new Promise((resolve, reject) => {
    require('https').get(url, { headers }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (ch) => { data += ch; });
      res.on('end', () => {
        if (res.statusCode === 401 || res.statusCode === 403) { reject(new Error('bad_key')); return; }
        if (res.statusCode !== 200) { reject(new Error(`HTTP ${res.statusCode}`)); return; }
        try { resolve(JSON.parse(data)); } catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}

/**
 * Vigilance Météo-France : clé dans le réglage 'mf_api_key', département dans
 * 'alerts_config'.department sinon déduit de la position (geo.api.gouv.fr, gardé en cache).
 */
class VigilanceService {

  constructor({ homey, log, request }) {
    this.homey = homey;
    this.log = log || (() => {});
    this.request = request || defaultRequest;
    const cache = homey.settings.get('vigilance');
    this.data = cache && Array.isArray(cache.alerts) ? cache : null;
    this.error = null;
  }

  key() {
    return this.homey.settings.get('mf_api_key') || null;
  }

  async department(loc) {
    const cfg = normalizeAlertConfig(this.homey.settings.get('alerts_config'));
    if (cfg.department) return { code: cfg.department, source: 'manual' };
    if (!loc) return null;
    const cached = this.homey.settings.get('department_auto');
    if (cached && cached.lat === loc.lat && cached.lon === loc.lon) return { code: cached.code, name: cached.name, source: 'auto' };
    const url = `${GEO_URL}?lat=${loc.lat.toFixed(4)}&lon=${loc.lon.toFixed(4)}&fields=nom,codeDepartement&format=json`;
    const list = await this.request(url, { Accept: 'application/json' });
    const c = Array.isArray(list) && list[0];
    if (!c || !c.codeDepartement) return null;
    this.homey.settings.set('department_auto', {
      lat: loc.lat, lon: loc.lon, code: c.codeDepartement, name: c.nom,
    });
    return { code: c.codeDepartement, name: c.nom, source: 'auto' };
  }

  async refresh({ loc, force = false, now = Date.now() } = {}) {
    if (!this.key()) { this.error = 'no_key'; return this.data; }
    if (!force && this.data && this.data.fetchedAt && now - this.data.fetchedAt < VIGILANCE_REFRESH - 30000) return this.data;
    try {
      const dep = await this.department(loc);
      if (!dep) throw new Error('no_department');
      const json = await this.request(VIGILANCE_URL, { accept: '*/*', apikey: this.key() });
      const v = parseVigilance(json, dep.code);
      this.data = {
        ...v, department: dep, fetchedAt: now,
      };
      this.error = null;
      this.homey.settings.set('vigilance', this.data);
    } catch (e) {
      this.error = e.message;
      this.log('Vigilance', e.message);
    }
    return this.data;
  }

  /** Alertes de vigilance utilisables (données de moins de 6 h). */
  alerts(now = Date.now()) {
    if (!this.key() || !this.data || !this.data.fetchedAt || now - this.data.fetchedAt > 6 * 3600000) return [];
    return this.data.alerts;
  }

}

module.exports = {
  VIGILANCE_URL,
  GEO_URL,
  PHENOMENA,
  LEVELS,
  FORECAST_DEFAULTS,
  levelRank,
  normalizeAlertConfig,
  parseVigilance,
  forecastAlerts,
  mergeAlerts,
  active,
  carryIds,
  matches,
  vigilanceNow,
  VigilanceService,
};
