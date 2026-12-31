'use strict';

const Homey = require('homey');

/** Pilote « Saison » : un seul appareil par Homey. */
class SeasonDriver extends Homey.Driver {

  async onPairListDevices() {
    if (this.getDevices().length) return [];
    return [{ name: this.homey.__('pair.name'), data: { id: 'season' } }];
  }

}

module.exports = SeasonDriver;
