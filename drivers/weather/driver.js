'use strict';

const Homey = require('homey');

/** Pilote « Météo » : un seul appareil par Homey. */
class WeatherDriver extends Homey.Driver {

  async onPairListDevices() {
    if (this.getDevices().length) return [];
    return [{ name: this.homey.__('weather.device'), data: { id: 'weather' } }];
  }

}

module.exports = WeatherDriver;
