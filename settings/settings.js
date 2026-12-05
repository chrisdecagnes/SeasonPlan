/* SeasonPlan – page de réglages */
(function () {
  'use strict';

  let H = null;
  const $ = (id) => document.getElementById(id);
  const SEASONS = ['winter', 'spring', 'summer', 'autumn'];
  const EMOJI = {
    winter: '❄️', spring: '🌱', summer: '☀️', autumn: '🍂',
  };
  const DEFAULTS = {
    sensor: null,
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
  };
  const COND_EMOJI = {
    clear: '☀️', partly_cloudy: '⛅', cloudy: '☁️', fog: '🌫️', drizzle: '🌦️', rain: '🌧️', showers: '🌦️', snow: '🌨️', thunderstorm: '⛈️',
  };
  const state = { status: null, sensors: [], weather: null };

  // ------------------------------------------------------------------ outils

  function __(key, tokens) {
    let s = H ? H.__(key) : key;
    if (!s) s = key;
    if (tokens) Object.keys(tokens).forEach((k) => { s = s.split(`__${k}__`).join(tokens[k]); });
    return s;
  }

  function api(method, path, body) {
    return new Promise((resolve, reject) => {
      H.api(method, path, body || null, (err, result) => (err ? reject(err) : resolve(result)));
    });
  }

  function el(tag, attrs, children) {
    const e = document.createElement(tag);
    Object.entries(attrs || {}).forEach(([k, v]) => {
      if (v == null || v === false) return;
      if (k === 'text') e.textContent = v;
      else if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'checked' || k === 'value') e[k] = v;
      else e.setAttribute(k, v === true ? '' : v);
    });
    (children || []).forEach((c) => { if (c != null) e.append(c); });
    return e;
  }

  let toastTimer = null;
  function toast(msg, isError) {
    const t = $('toast');
    t.textContent = msg;
    t.className = `toast${isError ? ' error' : ''}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.add('hidden'), isError ? 6000 : 2500);
  }

  const errorMessage = (e) => (e && e.message) || String(e);

  function translatePage() {
    document.querySelectorAll('[data-i18n]').forEach((n) => {
      const v = __(n.getAttribute('data-i18n'));
      if (v && v !== n.getAttribute('data-i18n')) n.textContent = v;
    });
  }

  /** « 2027-03-01 » → « 1 mars » (dans la langue de la page). */
  function fmtDate(key, withYear, short) {
    if (!key) return '';
    const d = new Date(`${key}T12:00:00Z`);
    const opts = { day: 'numeric', month: short ? 'short' : 'long', timeZone: 'UTC' };
    if (withYear) opts.year = 'numeric';
    try { return d.toLocaleDateString(__('settings.locale'), opts); } catch (e) { return key; }
  }

  const deg = (v) => (typeof v === 'number' ? `${v.toFixed(1).replace('.', __('settings.decimal'))} °C` : '—');
  const seasonName = (s) => __(`season.${s}`);

  // ------------------------------------------------------------------ onglet Saison

  function renderSeason() {
    const st = state.status;
    if (!st) return;
    $('s-emoji').textContent = st.heatwave ? '🔥' : EMOJI[st.season] || '';
    $('s-name').textContent = seasonName(st.season);
    if (st.seasonSource === 'manual') {
      $('s-source').textContent = __('settings.source_manual', { auto: seasonName(st.auto.season) });
    } else {
      $('s-source').textContent = __(`settings.source_${st.auto.reason === 'temperature' ? 'temperature' : 'date'}`, { date: fmtDate(st.auto.since) });
    }
    $('s-badge').classList.toggle('hidden', !st.heatwave);

    const seg = $('s-seg');
    seg.innerHTML = '';
    seg.append(el('button', {
      class: `chip${st.seasonSource === 'auto' ? ' sel' : ''}`, text: __('settings.auto_btn'), onclick: () => setSeason(null),
    }));
    SEASONS.forEach((s) => seg.append(el('button', {
      class: `chip${st.seasonSource === 'manual' && st.season === s ? ' sel' : ''}`,
      text: `${EMOJI[s]} ${seasonName(s)}`,
      onclick: () => setSeason(s),
    })));

    // canicule
    const summer = st.season === 'summer';
    const hw = $('h-seg');
    hw.innerHTML = '';
    const cur = st.heatwaveManual === null ? 'auto' : (st.heatwaveManual ? 'on' : 'off');
    [['auto', null], ['on', true], ['off', false]].forEach(([id, v]) => hw.append(el('button', {
      class: `chip${summer && cur === id ? ' sel' : ''}`,
      text: __(`settings.hw_btn_${id}`),
      disabled: !summer,
      onclick: () => setHeatwave(v),
    })));
    const ind = st.indicator;
    const hwc = st.config.heatwave;
    let info;
    if (!summer) info = __('settings.hw_not_summer');
    else if (ind) info = __('settings.hw_indicator', {
      days: hwc.days, max: deg(ind.max), min: deg(ind.min), tmax: deg(hwc.max), tmin: deg(hwc.min),
    });
    else info = __('settings.hw_no_data');
    if (summer && !hwc.auto) info += ` ${__('settings.hw_auto_off')}`;
    $('h-info').textContent = info;

    // mesures
    $('m-nosensor').classList.toggle('hidden', !!st.sensorConfigured);
    $('m-mean-label').textContent = __('settings.mean_label', { n: st.config.meanDays });
    $('m-mean').textContent = deg(st.mean);
    const up = st.upcoming;
    $('m-next-season').textContent = `${EMOJI[up.season]} ${seasonName(up.season)}`;
    $('m-next').textContent = st.config.window > 0
      ? __(`settings.next_${up.direction}`, {
        from: fmtDate(up.earliest), to: fmtDate(up.latest, true), t: deg(up.threshold),
      })
      : __('settings.next_fixed', { date: fmtDate(up.nominal, true) });
    if (st.seasonSource === 'manual') $('m-next').textContent = `${__('settings.next_auto_note')} ${$('m-next').textContent}`;
    renderChart(st);
  }

  function renderChart(st) {
    const svg = $('chart');
    const NS = 'http://www.w3.org/2000/svg';
    svg.innerHTML = '';
    const add = (tag, attrs, text) => {
      const n = document.createElementNS(NS, tag);
      Object.entries(attrs).forEach(([k, v]) => n.setAttribute(k, v));
      if (text != null) n.textContent = text;
      svg.append(n);
      return n;
    };
    const pts = st.history.filter((d) => d.mean !== null);
    const th = st.upcoming.threshold;
    const W = 360; const Hh = 170; const L = 30; const R = 6; const T = 8; const B = 22;
    if (!pts.length) {
      add('text', {
        x: W / 2, y: Hh / 2, 'text-anchor': 'middle', 'font-size': 13, fill: 'currentColor', opacity: 0.6,
      }, __('settings.no_data'));
      return;
    }
    let lo = Math.min(th, ...pts.map((d) => d.min));
    let hi = Math.max(th, ...pts.map((d) => d.max));
    lo = Math.floor((lo - 1) / 5) * 5;
    hi = Math.ceil((hi + 1) / 5) * 5;
    const y = (v) => T + ((hi - v) / (hi - lo)) * (Hh - T - B);
    const n = st.history.length;
    const bw = (W - L - R) / n;
    const x = (i) => L + i * bw + bw / 2;
    for (let v = lo; v <= hi; v += 5) {
      add('line', {
        x1: L, x2: W - R, y1: y(v), y2: y(v), stroke: 'currentColor', 'stroke-opacity': 0.12,
      });
      add('text', {
        x: L - 4, y: y(v) + 4, 'text-anchor': 'end', 'font-size': 10, fill: 'currentColor', opacity: 0.6,
      }, String(v));
    }
    st.history.forEach((d, i) => {
      if (d.mean === null) return;
      add('rect', {
        x: x(i) - bw * 0.3, width: bw * 0.6, y: y(d.max), height: Math.max(1, y(d.min) - y(d.max)), rx: 2, fill: '#A5D8FF', opacity: d.complete ? 1 : 0.5,
      });
      add('circle', {
        cx: x(i), cy: y(d.mean), r: 2.6, fill: '#1971C2',
      });
    });
    add('line', {
      x1: L, x2: W - R, y1: y(th), y2: y(th), stroke: '#2F9E44', 'stroke-width': 1.5, 'stroke-dasharray': '5 4',
    });
    [0, Math.floor(n / 2), n - 1].forEach((i) => add('text', {
      x: x(i), y: Hh - 6, 'text-anchor': 'middle', 'font-size': 10, fill: 'currentColor', opacity: 0.6,
    }, fmtDate(st.history[i].date, false, true)));
  }

  async function setSeason(season) {
    try {
      state.status = await api('POST', '/season', { season });
      renderSeason();
    } catch (e) { toast(errorMessage(e), true); }
  }

  async function setHeatwave(value) {
    try {
      state.status = await api('POST', '/heatwave', { value });
      renderSeason();
    } catch (e) { toast(errorMessage(e), true); }
  }

  // ------------------------------------------------------------------ onglet Météo

  function fmtTime(ms) {
    if (!ms) return '';
    const tz = state.status ? state.status.timezone : undefined;
    try {
      return new Date(ms).toLocaleTimeString(__('settings.locale'), { timeZone: tz, hour: '2-digit', minute: '2-digit' });
    } catch (e) { return ''; }
  }

  function dayOf(ms) {
    const tz = state.status ? state.status.timezone : undefined;
    try { return new Date(ms).toLocaleDateString('sv-SE', { timeZone: tz }); } catch (e) { return ''; }
  }

  const unit = (v, u, dec = 1) => (typeof v === 'number' ? `${v.toFixed(dec).replace('.', __('settings.decimal'))} ${u}` : '—');

  function renderWeather() {
    const ws = state.weather;
    if (!ws) return;
    const w = ws.data;
    const err = $('w-error');
    if (ws.error) {
      err.textContent = __(ws.error === 'no_location' ? 'settings.w_no_location' : 'settings.w_error', { error: ws.error });
      err.classList.remove('hidden');
    } else err.classList.add('hidden');
    if (w) {
      $('w-emoji').textContent = COND_EMOJI[w.condition] || '🌡️';
      $('w-temp').textContent = deg(w.temperature);
      $('w-cond').textContent = [__(`condition.${w.condition}`), w.apparent != null ? __('settings.w_feels', { t: deg(w.apparent) }) : null].filter(Boolean).join(' · ');
      $('w-rain-now').textContent = w.raining ? unit(w.rainRate, 'mm/h') : __('settings.w_dry');
      let next;
      if (w.raining) next = __('settings.w_now');
      else if (w.nextRain) next = (dayOf(w.nextRain) === state.status.today ? '' : `${__('settings.w_tomorrow')} `) + fmtTime(w.nextRain);
      else next = __('settings.w_none_24h');
      $('w-next-rain').textContent = next;
      $('w-rain-2h').textContent = unit(w.rainNext2h, 'mm');
      $('w-rain-today').textContent = unit(w.rainToday, 'mm');
      const dir = typeof w.windAngle === 'number' ? ` ${__('settings.w_dirs').split(',')[Math.round(w.windAngle / 45) % 8]}` : '';
      $('w-wind').textContent = `${unit(w.wind, 'km/h', 0)}${dir}`;
      $('w-gusts').textContent = `${unit(w.gusts, 'km/h', 0)} (${unit(w.gustsMaxToday, 'km/h', 0)})`;
      $('w-hum').textContent = unit(w.humidity, '%', 0);
      $('w-minmax').textContent = `${deg(w.tmin)} / ${deg(w.tmax)}`;
      renderWeatherChart(w);
    }
    const loc = ws.location;
    const manual = loc && loc.source === 'manual';
    $('w-lat').value = manual ? loc.lat : '';
    $('w-lon').value = manual ? loc.lon : '';
    $('w-lat').placeholder = loc && !manual ? loc.lat.toFixed(4) : '';
    $('w-lon').placeholder = loc && !manual ? loc.lon.toFixed(4) : '';
    $('w-loc-info').textContent = loc ? __(manual ? 'settings.w_loc_manual' : 'settings.w_loc_homey') : __('settings.w_no_location');
    $('w-credit').textContent = __('settings.w_credit', { time: ws.fetchedAt ? fmtTime(ws.fetchedAt) : '—' });
  }

  function renderWeatherChart(w) {
    const svg = $('w-chart');
    const NS = 'http://www.w3.org/2000/svg';
    svg.innerHTML = '';
    const add = (tag, attrs, text) => {
      const n = document.createElementNS(NS, tag);
      Object.entries(attrs).forEach(([k, v]) => n.setAttribute(k, v));
      if (text != null) n.textContent = text;
      svg.append(n);
      return n;
    };
    const hs = w.hourly || [];
    if (!hs.length) return;
    const W2 = 360; const Hh = 160; const L = 30; const R = 30; const T = 8; const B = 22;
    const maxRain = Math.max(2, ...hs.map((h) => h.rain || 0));
    const rainTop = Math.ceil(maxRain);
    const maxG = Math.max(40, ...hs.map((h) => h.gusts || 0));
    const gTop = Math.ceil(maxG / 20) * 20;
    const bw = (W2 - L - R) / hs.length;
    const yR = (v) => T + (1 - v / rainTop) * (Hh - T - B);
    const yG = (v) => T + (1 - v / gTop) * (Hh - T - B);
    [0, 0.5, 1].forEach((f) => {
      const y = T + (1 - f) * (Hh - T - B);
      add('line', {
        x1: L, x2: W2 - R, y1: y, y2: y, stroke: 'currentColor', 'stroke-opacity': 0.12,
      });
      add('text', {
        x: L - 4, y: y + 4, 'text-anchor': 'end', 'font-size': 10, fill: '#339AF0',
      }, String(Math.round(rainTop * f * 10) / 10));
      add('text', {
        x: W2 - R + 4, y: y + 4, 'font-size': 10, fill: '#F76707',
      }, String(Math.round(gTop * f)));
    });
    hs.forEach((h, i) => {
      if (h.rain > 0) {
        add('rect', {
          x: L + i * bw + bw * 0.15, width: bw * 0.7, y: yR(h.rain), height: Math.max(1, yR(0) - yR(h.rain)), rx: 1.5, fill: '#339AF0',
        });
      }
    });
    const pts = hs.map((h, i) => (typeof h.gusts === 'number' ? `${L + i * bw + bw / 2},${yG(h.gusts)}` : null)).filter(Boolean);
    if (pts.length > 1) {
      add('polyline', {
        points: pts.join(' '), fill: 'none', stroke: '#F76707', 'stroke-width': 1.8,
      });
    }
    [0, 6, 12, 18].forEach((i) => {
      if (!hs[i]) return;
      add('text', {
        x: L + i * bw + bw / 2, y: Hh - 6, 'text-anchor': 'middle', 'font-size': 10, fill: 'currentColor', opacity: 0.6,
      }, fmtTime(hs[i].t));
    });
  }

  // ------------------------------------------------------------------ alertes

  const PH_EMOJI = {
    wind: '💨', rain: '🌧️', storm: '⛈️', flood: '🌊', snow: '❄️', heat: '🔥', cold: '🥶', avalanche: '🏔️', waves: '🌊', frost: '🧊',
  };
  const DEPTS = [];
  for (let i = 1; i <= 95; i += 1) { if (i !== 20) DEPTS.push(String(i).padStart(2, '0')); }
  DEPTS.splice(19, 0, '2A', '2B');

  function renderAlerts() {
    const al = state.alerts;
    if (!al) return;
    const list = $('al-list');
    list.innerHTML = '';
    if (!al.alerts.length) list.append(el('p', { class: 'muted', text: __('settings.al_none') }));
    al.alerts.forEach((a) => {
      const title = el('div', { class: 't' }, [
        `${__(`phenomenon.${a.phenomenon}`)}`,
        el('span', { class: `lvl ${a.level}`, text: __(`level.${a.level}`) }),
        a.active ? el('span', { class: 'lvl now', text: __('settings.al_now') }) : null,
      ]);
      const peakKey = { wind: 'al_peak_wind', rain: 'al_peak_rain', frost: 'al_peak_frost' }[a.phenomenon];
      const details = [
        __(`settings.al_source_${a.source}`),
        a.coastal ? __('settings.al_coastal') : null,
        peakKey && typeof a.peak === 'number' ? __(`settings.${peakKey}`, { v: String(a.peak).replace('.', __('settings.decimal')) }) : null,
      ].filter(Boolean).join(' · ');
      list.append(el('div', { class: 'alert' }, [
        el('div', { class: 'ico', text: PH_EMOJI[a.phenomenon] || '⚠️' }),
        el('div', {}, [title, el('div', { text: `${a.beginText} → ${a.endText}` }), el('div', { class: 'muted', text: details })]),
      ]));
    });

    const v = al.vigilance;
    let st;
    if (!v.hasKey) st = __('settings.vig_no_key');
    else if (v.error) st = __('settings.vig_error', { error: v.error === 'bad_key' ? __('settings.vig_bad_key') : (v.error === 'no_department' ? __('errors.no_department') : v.error) });
    else if (v.department) {
      st = __('settings.vig_ok', {
        dep: v.department.name ? `${v.department.code} (${v.department.name})` : v.department.code,
        level: __(`level.${v.level}`),
        time: v.updatedAt ? fmtTime(v.updatedAt) : '—',
      });
    } else st = '';
    $('vig-status').textContent = st;
    $('vig-key').value = '';
    $('vig-key').placeholder = v.hasKey ? '••••••••' : '';
    $('vig-key').title = v.hasKey ? __('settings.vig_key_set') : '';
    const dep = $('vig-dep');
    if (!dep.options.length) {
      dep.append(el('option', { value: '', text: __('settings.vig_department_auto') }));
      DEPTS.forEach((d) => dep.append(el('option', { value: d, text: d })));
    }
    dep.value = al.config.department || '';

    const c = al.config;
    $('fc-wind-on').checked = c.wind.enabled; $('fc-wind').value = c.wind.threshold;
    $('fc-rain-on').checked = c.rain.enabled; $('fc-rain').value = c.rain.threshold;
    $('fc-storm-on').checked = c.storm.enabled;
    $('fc-snow-on').checked = c.snow.enabled;
    $('fc-frost-on').checked = c.frost.enabled; $('fc-frost').value = c.frost.threshold;
  }

  function readAlertConfig() {
    return {
      wind: { enabled: $('fc-wind-on').checked, threshold: Number($('fc-wind').value) },
      rain: { enabled: $('fc-rain-on').checked, threshold: Number($('fc-rain').value) },
      storm: { enabled: $('fc-storm-on').checked },
      snow: { enabled: $('fc-snow-on').checked },
      frost: { enabled: $('fc-frost-on').checked, threshold: Number($('fc-frost').value) },
      department: $('vig-dep').value || null,
    };
  }

  async function loadAlerts(refresh) {
    try {
      state.alerts = await api('GET', `/alerts${refresh ? '?refresh=1' : ''}`);
      renderAlerts();
    } catch (e) { toast(errorMessage(e), true); }
  }

  async function saveAlertConfig() {
    try {
      state.alerts = await api('PUT', '/alerts/config', readAlertConfig());
      renderAlerts();
      toast(__('settings.saved'));
    } catch (e) { toast(errorMessage(e), true); }
  }

  async function saveVigilance() {
    try {
      const key = $('vig-key').value.trim();
      if (key) state.alerts = await api('PUT', '/alerts/key', { key });
      state.alerts = await api('PUT', '/alerts/config', readAlertConfig());
      renderAlerts();
      toast(__('settings.saved'));
    } catch (e) { toast(errorMessage(e), true); }
  }

  async function loadWeather(refresh) {
    try {
      state.weather = await api('GET', `/weather${refresh ? '?refresh=1' : ''}`);
      renderWeather();
    } catch (e) { toast(errorMessage(e), true); }
  }

  async function saveLocation() {
    try {
      state.weather = await api('PUT', '/weather/location', { lat: $('w-lat').value, lon: $('w-lon').value });
      renderWeather();
      toast(__('settings.saved'));
    } catch (e) { toast(errorMessage(e), true); }
  }

  // ------------------------------------------------------------------ onglet Réglages

  const toUiDate = (md) => `${md.slice(3, 5)}/${md.slice(0, 2)}`;
  function fromUiDate(v) {
    const m = /^\s*(\d{1,2})\s*[/.-]\s*(\d{1,2})\s*$/.exec(v || '');
    if (!m) return null;
    return `${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }

  function fillOptions(cfg) {
    const sel = $('o-sensor');
    sel.innerHTML = '';
    sel.append(el('option', { value: '', text: __('settings.sensor_none') }));
    const cur = cfg.sensor ? `${cfg.sensor.device}|${cfg.sensor.capability}` : '';
    let found = !cur;
    state.sensors.forEach((s) => {
      const id = `${s.device}|${s.capability}`;
      if (id === cur) found = true;
      const parts = [s.name];
      if (s.detail) parts[0] += ` · ${s.detail}`;
      if (s.zone) parts.push(`(${s.zone})`);
      if (s.value !== null) parts.push(`— ${deg(s.value)}`);
      sel.append(el('option', { value: id, text: parts.join(' ') }));
    });
    if (!found) sel.append(el('option', { value: cur, text: __('settings.sensor_missing') }));
    sel.value = cur;

    const dates = $('o-dates');
    dates.innerHTML = '';
    SEASONS.forEach((s) => {
      dates.append(el('label', { for: `o-date-${s}`, text: `${EMOJI[s]} ${seasonName(s)}` }));
      dates.append(el('input', {
        id: `o-date-${s}`, class: 'md', type: 'text', inputmode: 'numeric', placeholder: 'JJ/MM', value: toUiDate(cfg.dates[s]),
      }));
    });
    const ths = $('o-thresholds');
    ths.innerHTML = '';
    SEASONS.forEach((s) => {
      const key = s === 'spring' || s === 'summer' ? 'above' : 'below';
      ths.append(el('label', { for: `o-th-${s}`, text: __(`settings.th_${key}`, { season: seasonName(s) }) }));
      ths.append(el('input', {
        id: `o-th-${s}`, class: 'num', type: 'number', step: '0.5', min: '-20', max: '40', value: cfg.thresholds[s],
      }));
    });
    $('o-window').value = cfg.window;
    $('o-meandays').value = cfg.meanDays;
    $('o-hw-auto').checked = cfg.heatwave.auto;
    $('o-hw-days').value = cfg.heatwave.days;
    $('o-hw-max').value = cfg.heatwave.max;
    $('o-hw-min').value = cfg.heatwave.min;
    $('o-hw-hyst').value = cfg.heatwave.hysteresis;
  }

  function readOptions() {
    const sv = $('o-sensor').value;
    const [device, capability] = sv ? sv.split('|') : [];
    const dates = {};
    for (const s of SEASONS) {
      const md = fromUiDate($(`o-date-${s}`).value);
      if (!md) throw new Error(__('settings.bad_date', { season: seasonName(s) }));
      dates[s] = md;
    }
    const thresholds = {};
    SEASONS.forEach((s) => { thresholds[s] = Number($(`o-th-${s}`).value); });
    return {
      sensor: sv ? { device, capability } : null,
      dates,
      window: Number($('o-window').value),
      meanDays: Number($('o-meandays').value),
      thresholds,
      heatwave: {
        auto: $('o-hw-auto').checked,
        days: Number($('o-hw-days').value),
        max: Number($('o-hw-max').value),
        min: Number($('o-hw-min').value),
        hysteresis: Number($('o-hw-hyst').value),
      },
    };
  }

  async function saveOptions() {
    try {
      const cfg = await api('PUT', '/config', readOptions());
      fillOptions(cfg);
      await refresh();
      toast(__('settings.saved'));
    } catch (e) { toast(errorMessage(e), true); }
  }

  async function loadBackup() {
    try {
      $('o-backup').value = JSON.stringify(await api('GET', '/backup'), null, 1);
    } catch (e) { /* ignoré */ }
  }

  async function restore() {
    let body;
    try { body = JSON.parse($('o-backup').value); } catch (e) { toast(__('errors.bad_backup'), true); return; }
    try {
      const cfg = await api('PUT', '/backup', body);
      fillOptions(cfg);
      await refresh();
      toast(__('settings.restored'));
    } catch (e) { toast(errorMessage(e), true); }
  }

  // ------------------------------------------------------------------ chargement

  async function refresh() {
    state.status = await api('GET', '/status');
    renderSeason();
    $('o-version').textContent = `SeasonPlan ${state.status.version}`;
  }

  function showTab(tab) {
    document.querySelectorAll('#sp .tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    document.querySelectorAll('#sp .panel').forEach((p) => p.classList.toggle('hidden', p.id !== `tab-${tab}`));
    if (tab === 'options') loadBackup();
    if (tab === 'weather') { loadWeather(false); loadAlerts(false); }
  }

  window.onHomeyReady = async function onHomeyReady(Homey) {
    H = Homey;
    translatePage();
    document.querySelectorAll('#sp .tab').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
    $('o-save').addEventListener('click', saveOptions);
    $('o-defaults').addEventListener('click', () => {
      const v = $('o-sensor').value;
      fillOptions({ ...DEFAULTS, sensor: v ? { device: v.split('|')[0], capability: v.split('|')[1] } : null });
    });
    $('o-restore').addEventListener('click', restore);
    $('w-save').addEventListener('click', saveLocation);
    $('w-refresh').addEventListener('click', () => { loadWeather(true); loadAlerts(true); });
    $('vig-save').addEventListener('click', saveVigilance);
    $('fc-save').addEventListener('click', saveAlertConfig);
    try {
      await refresh();
      state.sensors = await api('GET', '/sensors').catch(() => []);
      fillOptions(state.status.config);
    } catch (e) {
      toast(errorMessage(e), true);
    }
    Homey.ready();
    setInterval(() => refresh().catch(() => {}), 60000);
  };
}());
