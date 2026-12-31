# Historique des versions

## 1.1.0 — météo lue dans l'app Météo France

En accord avec Henri Dominique Rapin, SeasonPlan ne fait plus doublon avec son app [Météo France](https://homey.app/a/com.rapinology.hmeteo).

- **Retiré** : appareil « Météo » et ses 10 capacités, prévisions Open-Meteo, vigilance par clé API, alertes calculées sur les prévisions, 7 déclencheurs et 6 conditions Flow (pluie, vent, temps, alertes), 4 jetons, graphique du widget, permission `homey:manager:geolocation`. SeasonPlan ne fait plus aucun appel à un service météo.
- **Nouveau lien** (`lib/meteofrance.js`) : la météo et les vigilances du widget et de l'onglet Météo sont lues, toutes les 5 minutes et sans rien modifier, sur les appareils « Commune » et « Vigilance » de l'app Météo France. Sans cette app, l'onglet propose de l'installer et le reste de SeasonPlan fonctionne normalement.
- **Global Scheduler** : son option « Alertes météo (SeasonPlan) » continue de fonctionner (`GET /alerts`), avec les vigilances en cours de l'app Météo France. Plus de prévisions locales ni d'action avant le début : l'app Météo France ne donne pas les horaires à SeasonPlan.
- **Sonde extérieure** : la commune Météo France est proposée en tête de liste. L'ancien choix « Service météo » est remplacé par elle automatiquement.

**À faire après la mise à jour** : supprimer l'ancien appareil « Météo » de SeasonPlan et remplacer ses cartes dans les Flows par celles de Météo France :

| Carte SeasonPlan retirée | Carte de l'app Météo France |
|---|---|
| Une alerte commence dans moins de N h | Une vigilance commence bientôt |
| Une alerte est annoncée / commence / se termine | Le niveau de vigilance d'un phénomène change |
| Pluie, vent, rafales, temps | Cartes de l'appareil « Commune » |


## 1.0.0 — première publication

- Première version publiée sur GitHub et sur le Homey App Store.
- Correctif canicule : à partir de 18 h, la journée en cours n'entre dans le calcul que si elle a assez de relevés (sinon, après un redémarrage le soir, l'indicateur manquait et la canicule restait sur son état précédent).
- Descriptions du store en 4 langues (`README.txt`, `README.fr.txt`, `README.nl.txt`, `README.de.txt`), dossier `.github` (tests automatiques, modèles de tickets), `docs/PUBLICATION.md`, `docs/RELEASE-1.0.0.md`, captures d'écran (`docs/screenshots`).

## 0.4.0 — widget « Saison et météo »

- **Widget de tableau de bord** (`widgets/saison-meteo`) : saison en vigueur (automatique ou imposée) et fenêtre du prochain passage ; badge « Canicule » ou niveau de vigilance Météo-France ; météo du moment (temps, température, min / max, prochaine pluie, vent et rafales) ; graphique pluie et rafales des 24 h ; jusqu’à 3 prochaines alertes avec date et heure de début et de fin.
- Réglages : afficher la météo, le graphique, les alertes. Mise à jour en direct (événement `stateChanged`) et toutes les 5 minutes.

## 0.3.0

- **Alertes météo datées** (`lib/alerts.js`), chacune avec phénomène, niveau, date et heure de début et de fin :
  - **vigilance officielle Météo-France** (API « Bulletin Vigilance » `DPVigilance`, clé gratuite du portail portail-api.meteofrance.fr), relue toutes les 30 minutes : vent, pluie-inondation, orages, crues, neige-verglas, canicule, grand froid, avalanches, vagues-submersion ; département déduit de la position (geo.api.gouv.fr) ou choisi, littoral compris ; créneaux de J et J+1 fusionnés ;
  - **alertes calculées sur les prévisions** (48 h, AROME / ARPEGE) à vos seuils : rafales (50 km/h par défaut), forte pluie (4 mm/h), orages, neige, gel (désactivé par défaut) — utiles pour les stores bien avant une vigilance jaune.
- **Flows** : déclencheurs « une alerte est annoncée », « une alerte commence dans moins de N h » (une fois par alerte), « une alerte commence », « une alerte se termine », avec filtres phénomène et niveau minimum ; jetons phénomène, niveau, début, fin (date et heure), heures avant le début, pic. Conditions « une alerte est en cours », « une alerte est prévue dans les N h ». Jeton global « prochaine alerte ».
- **Appareil « Météo »** : vigilance en cours (verte à rouge), « alerte en cours », texte de la prochaine alerte.
- **Onglet Météo** : liste des alertes, clé API et département, seuils des alertes locales.

## 0.2.0

- **Météo** (`lib/weather.js`) : modèles de Météo-France — AROME France (1,5 à 2,5 km, pluie au quart d’heure) et ARPEGE Europe — servis par Open-Meteo (`models=meteofrance_seamless`), sans clé ni compte, rafraîchis toutes les 15 minutes ; position de Homey ou coordonnées saisies ; dernières données gardées en cas de coupure (2 h au plus).
- **Appareil « Météo »** (pilote `weather`) : température et humidité extérieures, temps (ensoleillé, éclaircies, couvert, brouillard, bruine, pluie, averses, neige, orage), « il pleut », pluie en ce moment (mm/h), dans les 2 h et du jour (mm), vent moyen, rafales et direction (`measure_wind_strength`, `measure_gust_strength`, `measure_wind_angle`). Pas de `measure_temperature` ni `measure_humidity` : Homey les compterait dans la pièce de l’appareil.
- **Flows** : « il commence / arrête de pleuvoir », « les rafales dépassent X km/h » ; conditions « il pleut », « de la pluie est prévue dans les N h », « le vent / les rafales dépassent X km/h », « le temps est… ». Jetons : température (météo), rafales, pluie du jour.
- **Saison** : la météo peut servir de sonde extérieure (choix « Service météo (Météo-France) » en tête de liste) — plus besoin d’une sonde pour la saison automatique et la canicule.
- **Page de réglages** : onglet Météo (conditions, prochaine pluie, graphique pluie et rafales des 24 h, position).

## 0.1.0

Première version (voir `docs/CAHIER-DES-CHARGES.md`).

- **Appareil « Saison »** (pilote `season`, un seul par Homey) : `seasonplan_season` (hiver, printemps, été, automne ; choisir une valeur impose la saison), `seasonplan_heatwave` (canicule), `seasonplan_auto` (mode automatique), `seasonplan_mean` (moyenne extérieure des derniers jours).
- **Saison automatique** (`lib/season.js`) : dates de référence météorologiques (1er déc., 1er mars, 1er juin, 1er sept., modifiables), passage avancé ou retardé de 21 jours au plus selon la moyenne des 5 derniers jours complets (seuils 10 / 18 / 15 / 7 °C) ; jamais de retour en arrière ; rattrapage après un arrêt ; sans sonde, dates exactes.
- **Saison imposée** depuis la tuile, la page de réglages ou un Flow, jusqu’au retour en automatique.
- **Canicule** (été seulement) : automatique sur 3 jours (moyenne des maxima ≥ 33 °C et des minima ≥ 20 °C, fin à −1 °C) et/ou forcée ; effacée à la fin de l’été.
- **Sonde extérieure** : toute capacité `measure_temperature…` d’un appareil Homey (par ex. la température extérieure d’une clim), lue toutes les 10 minutes ; 35 jours de relevés journaliers conservés.
- **Flows** : déclencheurs « la saison a changé », « la saison devient… », « une canicule commence / se termine » ; conditions « la saison est… », « une canicule est en cours », « la saison est automatique » ; actions « imposer la saison… », « revenir à la saison automatique », « canicule : marche / arrêt / automatique ». Jetons : saison, température moyenne.
- **API** : `GET /status`, `GET /sensors`, `PUT /config`, `POST /season`, `POST /heatwave`, sauvegarde.
- **Page de réglages** : onglet Saison (saison, canicule, mesures, graphique 30 jours) et Réglages. Français, anglais, néerlandais, allemand.
