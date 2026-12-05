# SeasonPlan pour Homey

[![Tests](https://github.com/chrisdecagnes/SeasonPlan/actions/workflows/ci.yml/badge.svg)](https://github.com/chrisdecagnes/SeasonPlan/actions/workflows/ci.yml)
![Homey SDK 3](https://img.shields.io/badge/Homey-SDK%203-2F9E44)
![Homey Pro 2023](https://img.shields.io/badge/Homey%20Pro-2023-2F9E44)
[![Licence GPL-3.0](https://img.shields.io/badge/licence-GPL--3.0-blue.svg)](LICENSE)

> **English** — The real season at home, heatwaves, local weather (Météo-France) and dated weather alerts — for ThermoPlan, Global Scheduler and your Flows. Languages: French, English, Dutch, German.

<p align="center">
  <img src="docs/screenshots/saison.png" width="220" alt="Saison">
  <img src="docs/screenshots/meteo.png" width="220" alt="Météo et alertes">
  <img src="docs/screenshots/widget.png" width="300" alt="Widget Saison et météo">
</p>

La vraie saison à la maison — hiver, printemps, été, automne —, la canicule, la pluie et le vent, pour ThermoPlan, GlobalScheduler et vos Flows.

- **Un appareil « Saison »** : la saison en vigueur, la canicule, le mode automatique et la température extérieure moyenne des derniers jours.
- **Automatique** : dates de référence (1er décembre, 1er mars, 1er juin, 1er septembre) avancées ou retardées de 3 semaines au plus selon la température extérieure moyenne.
- **Ou imposée** : choisissez la saison sur la tuile, dans les réglages ou par Flow.
- **Canicule** en été : détectée sur la sonde extérieure (3 jours chauds, nuits chaudes) ou forcée.
- **Alertes météo datées** : vigilance officielle Météo-France du département (clé API gratuite) et alertes calculées sur les prévisions à vos seuils (rafales, forte pluie, orages, neige, gel) ; carte Flow « une alerte commence dans moins de N h » pour relever les stores à temps.
- **Météo** (modèles Météo-France AROME / ARPEGE via Open-Meteo, sans compte) : un appareil « Météo » avec pluie (maintenant, dans les 2 h, du jour), vent, rafales, et des cartes Flow « il commence à pleuvoir », « rafales au-dessus de… », « pluie prévue dans les N heures ».

## Installation depuis un ordinateur

```
npm install
homey app install
```

Puis : Appareils → + → SeasonPlan → Saison (et Météo), et dans les réglages de l’app, choisissez la sonde extérieure (une sonde de la maison ou le service météo).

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
lib/weather.js       météo Open-Meteo (Météo-France) : URL, lecture, rafraîchissement
lib/alerts.js        alertes : vigilance Météo-France, alertes sur prévisions
drivers/weather/     appareil « Météo »
drivers/season/      appareil « Saison »
settings/            page de réglages
docs/CAHIER-DES-CHARGES.md
```

## Pour les autres applications

Appareils du pilote `homey:app:fr.cpistre.seasonplan:season` : `seasonplan_season` (`winter` | `spring` | `summer` | `autumn`), `seasonplan_heatwave`, `seasonplan_auto`, `seasonplan_mean`. L’API `GET /api/app/fr.cpistre.seasonplan/status` donne aussi la source, la date de début et le prochain passage.

## Données météo

Prévisions Météo-France (AROME, ARPEGE) via [Open-Meteo.com](https://open-meteo.com) — licence CC BY 4.0, gratuite pour un usage non commercial.

## Clé API vigilance Météo-France (facultative)

1. Créez un compte sur portail-api.meteofrance.fr.
2. Abonnez-vous à l’API « Bulletin Vigilance ».
3. Générez une clé API (durée de validité : illimitée) et collez-la dans l’onglet Météo de SeasonPlan.

Sans clé, seules les alertes calculées sur les prévisions sont disponibles.

## Langues

Français, anglais, néerlandais et allemand : page de réglages, appareils, cartes Flow, widget, notifications et description du store (`README.txt`, `README.fr.txt`, `README.nl.txt`, `README.de.txt`).

## Publication

Homey App Store : https://homey.app/a/seasonplan — procédure : [docs/PUBLICATION.md](docs/PUBLICATION.md).

## Licence

GPL-3.0.
