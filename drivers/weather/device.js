'use strict';

const Homey = require('homey');

/** Correspondance données météo → capacités de l'appareil « Météo ». */
const MAP = {
  seasonplan_weather_temp: 'temperature',
  seasonplan_humidity: 'humidity',
  seasonplan_condition: 'condition',
  seasonplan_raining: 'raining',
  seasonplan_rain_rate: 'rainRate',
  seasonplan_rain_next: 'rainNext2h',
  seasonplan_rain_today: 'rainToday',
  measure_wind_strength: 'wind',
  measure_gust_strength: 'gusts',
  measure_wind_angle: 'windAngle',
};

const ALERT_CAPS = ['seasonplan_vigilance', 'seasonplan_alert', 'seasonplan_next_alert'];

/** Appareil « Météo » (Météo-France via Open-Meteo), en lecture seule. */
class WeatherDevice extends Homey.Device {

  async onInit() {
    for (const cap of [...Object.keys(MAP), ...ALERT_CAPS]) {
      if (!this.hasCapability(cap)) await this.addCapability(cap).catch(this.error);
    }
    const w = this.homey.app.lastWeather;
    if (w) await this.applyWeather(w);
    this.homey.app.applyAlertDevices(Date.now());
  }

  async applyAlerts(state) {
    for (const cap of ALERT_CAPS) {
      if (state[cap] !== undefined && this.getCapabilityValue(cap) !== state[cap]) await this.setCapabilityValue(cap, state[cap]);
    }
  }

  async applyWeather(w) {
    for (const [cap, key] of Object.entries(MAP)) {
      const v = w[key];
      if (v === null || v === undefined) continue;
      if (this.getCapabilityValue(cap) !== v) await this.setCapabilityValue(cap, v);
    }
  }

}

module.exports = WeatherDevice;
