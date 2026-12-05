'use strict';

/**
 * Réponse Open-Meteo simulée (même structure que l'API, timezone=auto, Paris UTC+1) :
 * averse dans 2 h, vent qui forcit l'après-midi.
 */
function pad(n) { return String(n).padStart(2, '0'); }
function localKey(ms, off) {
  const d = new Date(ms + off * 1000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

function fakeWeather(nowMs = Date.now(), { rainNow = false } = {}) {
  const off = 3600;
  const q = Math.floor(nowMs / 900000) * 900000;
  const h0 = Math.floor((nowMs + off * 1000) / 86400000) * 86400000 - off * 1000; // minuit local
  const m15 = { time: [], precipitation: [] };
  for (let i = -1; i <= 8; i += 1) {
    m15.time.push(localKey(q + i * 900000, off));
    m15.precipitation.push(rainNow ? 0.5 : (i >= 7 ? 0.3 : 0));
  }
  const hourly = {
    time: [], precipitation: [], wind_gusts_10m: [], weather_code: [], temperature_2m: [],
  };
  for (let i = 0; i < 72; i += 1) {
    const t = h0 + i * 3600000;
    const rel = (t - nowMs) / 3600000;
    hourly.time.push(localKey(t, off));
    const rain = rel > 1.5 && rel < 5 ? [0.4, 1.8, 2.6, 0.9][Math.floor(rel - 1.5)] || 0.5 : (rel > 14 && rel < 16 ? 0.3 : 0);
    hourly.precipitation.push(rainNow && rel > -1 && rel < 1 ? 2 : rain);
    hourly.wind_gusts_10m.push(Math.round(25 + 30 * Math.max(0, Math.sin((rel / 24) * Math.PI * 2))));
    hourly.weather_code.push(rel > 14 && rel < 16 ? 95 : (rain > 0 ? 61 : 3));
    hourly.temperature_2m.push(Math.round((6 + 5 * Math.sin(((rel - 4) / 24) * Math.PI * 2)) * 10) / 10);
  }
  return {
    latitude: 43.3, longitude: 5.4, utc_offset_seconds: off, timezone: 'Europe/Paris', elevation: 50,
    current: {
      time: localKey(q, off),
      temperature_2m: 9.4,
      relative_humidity_2m: 81,
      apparent_temperature: 6.8,
      precipitation: rainNow ? 2 : 0,
      weather_code: rainNow ? 63 : 3,
      wind_speed_10m: 18.3,
      wind_direction_10m: 290,
      wind_gusts_10m: 41.0,
    },
    minutely_15: m15,
    hourly,
    daily: {
      time: [localKey(h0, off).slice(0, 10)],
      precipitation_sum: [6.2],
      temperature_2m_max: [12.1],
      temperature_2m_min: [4.3],
      wind_gusts_10m_max: [58.7],
    },
  };
}

module.exports = { fakeWeather };

/**
 * Carte de vigilance simulée (format Météo-France « cdp_carte_externe », dates UTC) :
 * département 13 en jaune vent de +3 h à +14 h (sur J et J+1), littoral 1310 en jaune vagues-submersion.
 */
function fakeVigilance(nowMs = Date.now()) {
  const h = (n) => new Date(Math.floor(nowMs / 3600000) * 3600000 + n * 3600000).toISOString().replace('.000Z', 'Z');
  const green = (id) => ({ phenomenon_id: String(id), phenomenon_max_color_id: 1, timelaps_items: [{ begin_time: h(-6), end_time: h(18), color_id: 1 }] });
  return {
    product: {
      warning_type: 'vigilance',
      type_cdp: 'cdp_carte_externe',
      update_time: h(-1),
      periods: [
        {
          echeance: 'J',
          timelaps: {
            domain_ids: [
              {
                domain_id: '13',
                max_color_id: 2,
                phenomenon_items: [
                  { phenomenon_id: '1', phenomenon_max_color_id: 2, timelaps_items: [{ begin_time: h(-6), end_time: h(3), color_id: 1 }, { begin_time: h(3), end_time: h(8), color_id: 2 }] },
                  green(2), green(3),
                ],
              },
              { domain_id: '1310', max_color_id: 2, phenomenon_items: [{ phenomenon_id: '9', phenomenon_max_color_id: 2, timelaps_items: [{ begin_time: h(5), end_time: h(9), color_id: 2 }] }] },
              { domain_id: '83', max_color_id: 3, phenomenon_items: [{ phenomenon_id: '2', phenomenon_max_color_id: 3, timelaps_items: [{ begin_time: h(1), end_time: h(6), color_id: 3 }] }] },
            ],
          },
        },
        {
          echeance: 'J1',
          timelaps: {
            domain_ids: [
              { domain_id: '13', max_color_id: 2, phenomenon_items: [{ phenomenon_id: '1', phenomenon_max_color_id: 2, timelaps_items: [{ begin_time: h(8), end_time: h(14), color_id: 2 }, { begin_time: h(14), end_time: h(30), color_id: 1 }] }] },
            ],
          },
        },
      ],
    },
  };
}

module.exports.fakeVigilance = fakeVigilance;
