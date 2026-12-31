'use strict';

/** API du widget « Saison et météo » (routes déclarées dans widget.compose.json). */
module.exports = {
  async getState({ homey }) {
    return homey.app.widgetState();
  },
};
