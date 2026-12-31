'use strict';

/**
 * Lien avec l'application « Météo France » de Henri Dominique Rapin
 * (com.rapinology.hmeteo). SeasonPlan ne télécharge aucune donnée météo : il lit,
 * sans les modifier, les appareils « Commune » (météo) et « Vigilance » (département)
 * de cette application.
 */

const APP_ID = 'com.rapinology.hmeteo';
const STORE_URL = `https://homey.app/a/${APP_ID}`;
const DRIVERS = {
  commune: `homey:app:${APP_ID}:commune`,
  department: `homey:app:${APP_ID}:departement`,
};
const REFRESH = 5 * 60000; // l'application Météo France rafraîchit elle-même ses appareils
const ALERT_TTL = 15 * 60000; // validité annoncée d'une vigilance : l'app Météo France ne donne pas l'heure de fin
const SEARCH = 30 * 60000; // recherche des appareils quand il n'y en a pas

const LEVELS = ['green', 'yellow', 'orange', 'red'];
const LEVEL_OF = {
  vert: 'green', jaune: 'yellow', orange: 'orange', rouge: 'red',
};
const PHENOMENA = {
  vigilance_vent: 'wind',
  vigilance_pluie_inondation: 'rain',
  vigilance_orages: 'storm',
  vigilance_inondation: 'flood',
  vigilance_neige_verglas: 'snow',
  vigilance_canicule: 'heat',
  vigilance_grand_froid: 'cold',
  vigilance_avalanches: 'avalanche',
  vigilance_vagues_submersion: 'waves',
};

const kindOf = (d) => Object.keys(DRIVERS).find((k) => d && d.driverId === DRIVERS[k]) || null;
const raw = (d, cap) => {
  const o = d.capabilitiesObj && d.capabilitiesObj[cap];
  return o && o.value !== undefined ? o.value : null;
};
const num = (d, cap) => {
  const v = raw(d, cap);
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
};
const str = (d, cap) => {
  const v = raw(d, cap);
  return typeof v === 'string' && v ? v : null;
};

/** Icône du temps : d'après le texte de Météo France, sinon la nébulosité. */
function iconOf(text, cloud) {
  const s = (text || '').toLowerCase();
  if (/orage/.test(s)) return 'thunderstorm';
  if (/neige|verglas|grêle/.test(s)) return 'snow';
  if (/pluie|averse|bruine/.test(s)) return 'rain';
  if (/brouillard|brume/.test(s)) return 'fog';
  if (/éclaircie|peu nuageux|voilé/.test(s)) return 'partly_cloudy';
  if (/nuageux|couvert/.test(s)) return 'cloudy';
  if (/ensoleillé|clair|soleil/.test(s)) return 'clear';
  if (typeof cloud !== 'number') return null;
  if (cloud < 25) return 'clear';
  return cloud < 70 ? 'partly_cloudy' : 'cloudy';
}

/** Appareil « Commune » → météo du moment (null = valeur absente). */
function readWeather(d) {
  const condition = str(d, 'meteo_description');
  const rainSoon = raw(d, 'pluie_imminente');
  return {
    place: d.name,
    temperature: num(d, 'measure_temperature'),
    apparent: num(d, 'ressenti'),
    humidity: num(d, 'measure_humidity'),
    condition,
    icon: iconOf(condition, num(d, 'nebulosite')),
    rainSoon: typeof rainSoon === 'boolean' ? rainSoon : null,
    rainProbability: num(d, 'probabilite_pluie'),
    rainToday: num(d, 'precipitation_jour'),
    wind: num(d, 'vent_vitesse'),
    gusts: num(d, 'vent_rafale'),
    windDirection: str(d, 'vent_direction'),
    tmin: num(d, 'temperature_min'),
    tmax: num(d, 'temperature_max'),
  };
}

/** Appareil « Vigilance » → niveau du département et phénomènes au-dessus du vert, le pire d'abord. */
function readVigilance(d) {
  const rank = (l) => LEVELS.indexOf(l);
  const alerts = Object.entries(PHENOMENA)
    .map(([cap, phenomenon]) => ({ phenomenon, level: LEVEL_OF[raw(d, cap)] || null }))
    .filter((a) => rank(a.level) > 0)
    .sort((a, b) => rank(b.level) - rank(a.level));
  const worst = LEVEL_OF[raw(d, 'phenomene')] || null;
  const top = alerts.length ? alerts[0].level : null;
  return { place: d.name, level: rank(top) > rank(worst) ? top : worst, alerts };
}

/**
 * Suit un appareil « Commune » et un appareil « Vigilance ».
 * Réglage 'meteo_france' { commune, department } : identifiants choisis ; sans choix,
 * ou si l'appareil choisi n'existe plus, le premier par ordre alphabétique.
 */
class MeteoFranceLink {

  constructor({ homey, getApi, log }) {
    this.homey = homey;
    this.getApi = getApi;
    this.log = log || (() => {});
    this.devices = { commune: [], department: [] };
    this.data = { weather: null, vigilance: null };
    this.since = {}; // 'phénomène-niveau' → première lecture (ms)
    this.searchedAt = null;
    this.error = null;
  }

  choice() {
    const c = this.homey.settings.get('meteo_france') || {};
    return { commune: c.commune || null, department: c.department || null };
  }

  setChoice(body) {
    const id = (v) => (typeof v === 'string' && v ? v : null);
    this.homey.settings.set('meteo_france', { commune: id(body && body.commune), department: id(body && body.department) });
  }

  selected(kind) {
    const list = this.devices[kind];
    return list.find((d) => d.id === this.choice()[kind]) || list[0] || null;
  }

  async search(api, now) {
    const found = { commune: [], department: [] };
    Object.values(await api.devices.getDevices() || {}).forEach((d) => {
      const kind = kindOf(d);
      if (kind) found[kind].push({ id: d.id, name: d.name });
    });
    Object.values(found).forEach((l) => l.sort((a, b) => a.name.localeCompare(b.name)));
    this.devices = found;
    this.searchedAt = now;
  }

  async readOne(api, kind) {
    const sel = this.selected(kind);
    if (!sel) return null;
    const d = await api.devices.getDevice({ id: sel.id });
    if (!d || d.available === false) return null;
    return kind === 'commune' ? readWeather(d) : readVigilance(d);
  }

  /** Relit les appareils. Renvoie true si une valeur a changé. */
  async refresh({ force = false, now = Date.now() } = {}) {
    const before = JSON.stringify(this.data);
    const api = this.getApi();
    try {
      if (!api) throw new Error('no_api');
      const missing = !this.devices.commune.length || !this.devices.department.length;
      if (force || this.searchedAt === null || (missing && now - this.searchedAt >= SEARCH)) await this.search(api, now);
      const [weather, vigilance] = await Promise.all([this.readOne(api, 'commune'), this.readOne(api, 'department')]);
      this.data = { weather, vigilance };
      this.since = Object.fromEntries((vigilance ? vigilance.alerts : [])
        .map((a) => `${a.phenomenon}-${a.level}`).map((k) => [k, this.since[k] || now]));
      this.error = null;
    } catch (e) {
      // appareil supprimé ou API indisponible : pas de vieille météo affichée, nouvelle recherche au prochain passage
      this.log('Météo France', e.message);
      this.data = { weather: null, vigilance: null };
      this.error = e.message;
      this.searchedAt = null;
    }
    return JSON.stringify(this.data) !== before;
  }

  /**
   * Vigilances en cours, au format attendu par Global Scheduler (GET /alerts).
   * begin = première lecture ; end = prolongé à chaque appel tant que la vigilance dure.
   */
  alerts(now = Date.now()) {
    return (this.data.vigilance ? this.data.vigilance.alerts : []).map((a) => {
      const key = `${a.phenomenon}-${a.level}`;
      return { id: `mf-${key}`, source: 'vigilance', ...a, begin: this.since[key], end: now + ALERT_TTL };
    });
  }

  status() {
    const sel = (kind) => { const d = this.selected(kind); return d ? d.id : null; };
    return {
      ...this.data,
      linked: this.devices.commune.length + this.devices.department.length > 0,
      devices: this.devices,
      selected: { commune: sel('commune'), department: sel('department') },
      storeUrl: STORE_URL,
      error: this.error,
    };
  }

}

module.exports = {
  APP_ID, STORE_URL, DRIVERS, REFRESH, SEARCH, kindOf, iconOf, readWeather, readVigilance, MeteoFranceLink,
};
