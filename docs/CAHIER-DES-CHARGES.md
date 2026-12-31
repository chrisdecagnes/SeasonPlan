# SeasonPlan — cahier des charges

Version visée : 1.1.0 · Application Homey Pro (SDK 3) · identifiant `fr.cpistre.seasonplan` · licence GPL-3.0

## 1. Objet

Donner à Homey **une saison unique et fiable** (hiver, printemps, été, automne), plus un état **canicule** pendant l’été, exposés sous forme d’un **appareil « Saison »**. Les autres applications (ThermoPlan, GlobalScheduler) et les Flows s’appuient sur cet appareil au lieu de recalculer chacune leur propre notion de saison avec des dates figées.

## 2. Principes retenus

| Sujet | Choix |
|---|---|
| Application | séparée, utilisable par ThermoPlan, GlobalScheduler et les Flows |
| Saison automatique | dates météorologiques, avancées ou retardées selon la température extérieure moyenne des derniers jours |
| Saison manuelle | l’utilisateur peut imposer une saison ; elle reste imposée jusqu’au retour en automatique |
| Canicule | uniquement en été ; manuelle (case à cocher) **et** automatique (seuils sur la sonde extérieure) |

## 3. L’appareil « Saison »

Un seul appareil (pilote `season`, classe `sensor`). L’appairage ne propose rien s’il existe déjà.

| Capacité | Type | Rôle |
|---|---|---|
| `seasonplan_season` | énumération `winter` / `spring` / `summer` / `autumn`, modifiable (sélecteur) | saison en vigueur. Choisir une valeur sur la tuile = **saison manuelle** |
| `seasonplan_heatwave` | booléen, modifiable | canicule en vigueur. Toucher = **canicule forcée** (marche ou arrêt) |
| `seasonplan_auto` | booléen, modifiable | mode automatique. Activer = revenir à la saison calculée |
| `seasonplan_mean` | nombre (°C), lecture | moyenne des températures extérieures journalières utilisée pour la saison |

Pas de `measure_temperature` : Homey l’utiliserait comme température de la pièce où se trouve l’appareil.

## 4. Saison automatique

### 4.1 Dates de référence

Dates météorologiques par défaut, modifiables : hiver 1er décembre, printemps 1er mars, été 1er juin, automne 1er septembre.

### 4.2 Ajustement par la température

- **Mesure** : la sonde extérieure choisie (n’importe quel appareil Homey ayant une capacité `measure_temperature…`, par exemple la sonde extérieure d’une clim) est lue toutes les 10 minutes. Pour chaque jour, on garde la moyenne, le minimum et le maximum (30 jours conservés).
- **Moyenne glissante** : moyenne des moyennes journalières des **N derniers jours complets** (N = 5 par défaut). Sans assez de jours mesurés, pas de moyenne.
- **Fenêtre** : le passage à la saison suivante peut se faire **au plus tôt** `F` jours avant sa date de référence et **au plus tard** `F` jours après (F = 21 par défaut ; F = 0 ⇒ dates fixes).
- **Condition** de passage dans la fenêtre :

| Passage | Condition (défaut) |
|---|---|
| hiver → printemps | moyenne ≥ 10 °C |
| printemps → été | moyenne ≥ 18 °C |
| été → automne | moyenne < 15 °C |
| automne → hiver | moyenne < 7 °C |

- Les saisons ne font que **avancer** dans l’ordre (pas de retour en arrière pendant un redoux) ; au bout de la fenêtre, le passage est forcé ; après un long arrêt de Homey, plusieurs passages s’enchaînent pour rattraper la date.
- Sans sonde ou sans mesures : dates de référence exactes.

### 4.3 Saison manuelle

Depuis la tuile, la page de réglages ou un Flow, l’utilisateur impose une saison. La saison automatique continue d’être calculée en arrière-plan ; le retour en automatique (tuile, réglages, Flow) reprend immédiatement la saison calculée.

## 5. Canicule

- N’existe **qu’en été** (saison en vigueur, automatique ou manuelle). En quittant l’été, la canicule s’arrête et le forçage manuel est effacé.
- **Automatique** (indicateur inspiré de Météo-France) : sur les 3 derniers jours (aujourd’hui compris), moyenne des maxima ≥ 33 °C **et** moyenne des minima ≥ 20 °C. Fin quand l’une des deux moyennes repasse sous son seuil moins 1 °C (hystérésis). Seuils, durée et hystérésis réglables ; l’automatique peut être désactivé.
- **Manuelle** : forcée en marche ou à l’arrêt depuis la tuile, les réglages ou un Flow, jusqu’au retour en automatique ou jusqu’à la fin de l’été. Forcer la canicule hors été est refusé.

## 6. Flows

| Type | Carte |
|---|---|
| Déclencheurs | La saison a changé (jetons : saison, libellé) · La saison devient… (choix) · La canicule commence · La canicule se termine |
| Conditions | La saison est… · Une canicule est en cours · La saison est en mode automatique |
| Actions | Imposer la saison… · Revenir à la saison automatique · Canicule : forcer en marche / forcer à l’arrêt / automatique |
| Jetons globaux | Saison (libellé), Température moyenne des derniers jours |

## 7. API (pour la page de réglages et les autres applications)

| Route | Rôle |
|---|---|
| `GET /status` | saison en vigueur, mode, saison automatique et depuis quand, canicule (source), moyenne, indicateur canicule, prochaine date de référence, jours mesurés |
| `GET /sensors` | sondes de température disponibles |
| `PUT /config` | réglages |
| `POST /season` | `{ season }` impose une saison ; `{ season: null }` revient en automatique |
| `POST /heatwave` | `{ value: true | false | null }` |
| `GET /backup`, `PUT /backup` | sauvegarde / restauration des réglages |

Les autres applications lisent plutôt l’appareil (`homey:app:fr.cpistre.seasonplan:season`, capacités ci-dessus), ce qui ne demande aucune autorisation particulière.

## 8. Page de réglages

- **Saison** : saison en vigueur et sa source, boutons Auto / Hiver / Printemps / Été / Automne, canicule (Auto / Marche / Arrêt), moyenne et indicateur canicule, prochaine date de référence, graphique des 30 derniers jours (moyenne, min, max).
- **Réglages** : sonde extérieure, dates de référence, fenêtre, nombre de jours de la moyenne, seuils de passage, seuils canicule, sauvegarde.
- Langues : français, anglais, néerlandais, allemand.

## 9. Intégration prévue

- **ThermoPlan 3.1** : option de programme « Saison : selon SeasonPlan » (le programme ne s’applique que pendant les saisons cochées, et éventuellement seulement en canicule), à la place des dates de saison propres à chaque programme ; un programme « Été canicule » remplace alors le Flow `ete-chaud` envisagé.
- **GlobalScheduler** : condition « saison » et « canicule » lues sur l’appareil.

## 10. Météo et vigilance : lien avec l'app Météo France (1.1.0)

SeasonPlan n'a plus de météo propre (retrait décidé avec Henri Dominique Rapin, auteur de l'app « Météo France », `com.rapinology.hmeteo`).

- **Lecture seule** des appareils de cette app, toutes les 5 minutes : pilote `commune` (température, ressenti, humidité, conditions, pluie dans l'heure, probabilité et cumul de pluie, vent, rafales, min / max) et pilote `departement` (niveau vert, jaune, orange, rouge des 9 phénomènes). Une valeur absente s'affiche « — » ; un phénomène non suivi est ignoré.
- **Choix** : première commune et premier département par ordre alphabétique, modifiables dans l'onglet Météo s'il y en a plusieurs (réglage `meteo_france`).
- **Affichage** : onglet Météo et widget. Sans l'app Météo France, l'onglet propose de l'installer ; la saison et la canicule fonctionnent sans elle.
- **Sonde extérieure** : la commune (`measure_temperature`) est proposée en tête de liste ; l'ancien choix « Service météo » est converti vers elle.
- **Flows** pluie, vent et alertes : ceux de l'app Météo France.
- **API** : `GET /weather` (`?refresh=1`), `PUT /weather/source` `{ commune, department }`.

## 11. Alertes météo

Section retirée en 1.1.0 (voir § 10).

## 12. Hors périmètre

Prévisions et alertes météo propres à SeasonPlan, vigilance outre-mer, saisons de l’hémisphère sud (les dates de référence modifiables le permettent déjà en partie).

## 13. Tests

Tests automatiques (`node --test`) du moteur (dates, fenêtre, conditions, rattrapage, canicule et hystérésis) et de l’application sur un Homey simulé ; banc d’essai Playwright de la page de réglages dans les 4 langues.

## 14. Widget « Saison et météo » (0.4.0)

Widget de tableau de bord : saison (automatique ou imposée, prochain passage), badge canicule ou vigilance, météo du moment et vigilances en cours lues dans l’app Météo France. Réglages : météo, vigilances. API du widget : `GET /state` ; mise à jour en direct par `homey.api.realtime('stateChanged')`.
