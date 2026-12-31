# SeasonPlan pour Homey

[![Tests](https://github.com/chrisdecagnes/SeasonPlan/actions/workflows/ci.yml/badge.svg)](https://github.com/chrisdecagnes/SeasonPlan/actions/workflows/ci.yml)
![Homey SDK 3](https://img.shields.io/badge/Homey-SDK%203-2F9E44)
![Homey Pro 2023](https://img.shields.io/badge/Homey%20Pro-2023-2F9E44)
[![Licence GPL-3.0](https://img.shields.io/badge/licence-GPL--3.0-blue.svg)](LICENSE)

> **English** — The real season at home and heatwaves, for ThermoPlan, Global Scheduler and your Flows. Weather and warnings are read from the Météo France app by Henri Dominique Rapin. Languages: French, English, Dutch, German.

<p align="center">
  <img src="docs/screenshots/saison.png" width="220" alt="Saison">
  <img src="docs/screenshots/meteo.png" width="220" alt="Météo et vigilance lues dans l’app Météo France">
  <img src="docs/screenshots/widget.png" width="300" alt="Widget Saison et météo">
</p>

La vraie saison à la maison — hiver, printemps, été, automne —, et la canicule, pour ThermoPlan, GlobalScheduler et vos Flows.

- **Un appareil « Saison »** : la saison en vigueur, la canicule, le mode automatique et la température extérieure moyenne des derniers jours.
- **Automatique** : dates de référence (1er décembre, 1er mars, 1er juin, 1er septembre) avancées ou retardées de 3 semaines au plus selon la température extérieure moyenne.
- **Ou imposée** : choisissez la saison sur la tuile, dans les réglages ou par Flow.
- **Canicule** en été : détectée sur la sonde extérieure (3 jours chauds, nuits chaudes) ou forcée.
- **Météo et vigilance** : lues dans l’app [Météo France](https://homey.app/a/com.rapinology.hmeteo) de Henri Dominique Rapin, si elle est installée, et affichées dans le widget et les réglages. Sa commune peut servir de sonde extérieure. Pour les Flows pluie, vent et alertes, utilisez les cartes de cette app.

## Installation depuis un ordinateur

```
npm install
homey app install
```

Puis : Appareils → + → SeasonPlan → Saison, et dans les réglages de l’app, choisissez la sonde extérieure (une sonde de la maison ou la commune de l’app Météo France).

## Développement

```
npm test            # tests (node --test)
npm run compose     # régénère app.json depuis .homeycompose et drivers/*/driver*.compose.json
npm run bench       # page de réglages sur une Homey simulée : http://localhost:8125/settings/
npm run check-ui    # contrôle de la page de réglages dans les 4 langues (Playwright)
```

```
app.js / api.js      application et API
lib/season.js        moteur : saison automatique, relevés, canicule
lib/manager.js       état, forçages, événements
lib/meteofrance.js   lien avec l’app Météo France : lecture de ses appareils
drivers/season/      appareil « Saison »
settings/            page de réglages
docs/CAHIER-DES-CHARGES.md
```

## Pour les autres applications

Appareils du pilote `homey:app:fr.cpistre.seasonplan:season` : `seasonplan_season` (`winter` | `spring` | `summer` | `autumn`), `seasonplan_heatwave`, `seasonplan_auto`, `seasonplan_mean`. L’API `GET /api/app/fr.cpistre.seasonplan/status` donne aussi la source, la date de début et le prochain passage.

## Langues

Français, anglais, néerlandais et allemand : page de réglages, appareils, cartes Flow, widget, notifications et description du store (`README.txt`, `README.fr.txt`, `README.nl.txt`, `README.de.txt`).

## Publication

Homey App Store : https://homey.app/a/seasonplan — procédure : [docs/PUBLICATION.md](docs/PUBLICATION.md).

## Licence

GPL-3.0.
