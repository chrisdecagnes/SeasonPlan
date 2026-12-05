'use strict';

const Homey = require('homey');

const CAPS = ['seasonplan_season', 'seasonplan_heatwave', 'seasonplan_auto', 'seasonplan_mean'];

/**
 * Appareil « Saison » : affiche la saison et la canicule en vigueur.
 * Choisir une saison = saison imposée ; activer « automatique » = retour au calcul ;
 * toucher « canicule » = canicule forcée (refusée hors été).
 */
class SeasonDevice extends Homey.Device {

  async onInit() {
    for (const cap of CAPS) {
      if (!this.hasCapability(cap)) await this.addCapability(cap).catch(this.error);
    }
    const { app } = this.homey;
    const err = (e) => new Error(this.homey.__(`errors.${e.message}`));
    this.registerCapabilityListener('seasonplan_season', async (value) => {
      app.manager.setSeason(value);
    });
    this.registerCapabilityListener('seasonplan_auto', async (value) => {
      // désactiver l'automatique fige la saison actuelle
      app.manager.setSeason(value ? null : app.current().season);
    });
    this.registerCapabilityListener('seasonplan_heatwave', async (value) => {
      try {
        app.manager.setHeatwave(!!value);
      } catch (e) {
        throw err(e);
      }
    });
    await this.applyState(app.current(), app.manager.lastMean);
  }

  /** Met à jour les capacités qui changent. */
  async applyState(eff, mean) {
    const values = {
      seasonplan_season: eff.season,
      seasonplan_heatwave: eff.heatwave,
      seasonplan_auto: eff.seasonSource === 'auto',
    };
    if (typeof mean === 'number') values.seasonplan_mean = mean;
    for (const [cap, v] of Object.entries(values)) {
      if (this.getCapabilityValue(cap) !== v) await this.setCapabilityValue(cap, v);
    }
  }

}

module.exports = SeasonDevice;
