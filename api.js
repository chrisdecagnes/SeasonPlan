'use strict';

/** API de l'application : page de réglages et autres applications (ThermoPlan, GlobalScheduler). */
module.exports = {

  async getStatus({ homey }) {
    return homey.app.apiStatus();
  },

  async getSensors({ homey }) {
    return homey.app.apiSensors();
  },

  async putConfig({ homey, body }) {
    return homey.app.apiPutConfig(body);
  },

  async setSeason({ homey, body }) {
    return homey.app.apiSetSeason(body);
  },

  async setHeatwave({ homey, body }) {
    return homey.app.apiSetHeatwave(body);
  },

  async getWeather({ homey, query }) {
    return homey.app.apiWeather({ refresh: query && query.refresh === '1' });
  },

  async putLocation({ homey, body }) {
    return homey.app.apiSetLocation(body);
  },

  async getAlerts({ homey, query }) {
    return homey.app.apiAlerts({ refresh: query && query.refresh === '1' });
  },

  async putAlertsConfig({ homey, body }) {
    return homey.app.apiPutAlertsConfig(body);
  },

  async putKey({ homey, body }) {
    return homey.app.apiPutKey(body);
  },

  async getBackup({ homey }) {
    return homey.app.apiBackup();
  },

  async putBackup({ homey, body }) {
    return homey.app.apiRestore(body);
  },

};
