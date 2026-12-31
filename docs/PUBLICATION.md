# Publier SeasonPlan 1.1.0

Dossiers du projet (`C:\Users\chris\OneDrive\Documents\projet SeasonPlan`) :

- `develop_season-plan` : version en cours de développement et de test (et les zips livrés) ;
- `install_season-plan` : dernière version installée sur la Homey ;
- `github_season-plan` : clone du dépôt GitHub (dernière version poussée) ;
- `publication_season-plan` : dernière version publiée (GitHub et Homey).

Deux paquets sont livrés pour chaque version :

- `seasonplan-<version>-github.zip` : le dépôt complet (sources, tests, banc d'essai, docs), sans `node_modules` ;
- `seasonplan-<version>-homey-store.zip` : uniquement ce que Homey installe (fichiers de `.homeyignore` exclus), sans `node_modules`.

## 1. Créer le dépôt GitHub (première fois seulement)

1. Sur github.com : **New repository**, nom **`SeasonPlan`**, propriétaire `chrisdecagnes`, **Public** (licence GPL-3.0, et `app.json` pointe vers https://github.com/chrisdecagnes/SeasonPlan), sans README ni licence (ils sont dans le zip).
2. Dans GitHub Desktop : **File → Clone repository** → `chrisdecagnes/SeasonPlan`, chemin local : le dossier `github_season-plan` du projet.

## 2. Pousser la version sur GitHub

1. Décompressez `seasonplan-1.1.0-github.zip`, ouvrez le dossier `SeasonPlan` qu'il contient, sélectionnez **tout son contenu** (Ctrl+A) et copiez-le dans `github_season-plan`, en remplaçant les fichiers. Pour voir `.github`, `.gitignore` et `.homeyignore` : **Affichage → Afficher → Éléments masqués**. Ne copiez pas de `node_modules`.
2. GitHub Desktop, onglet **Changes** : tout cocher, **Summary** : `SeasonPlan v1.1.0`, **Commit to main** puis **Publish branch** (ou **Push origin**).
3. Onglet **Actions** sur github.com : les tests se lancent (Node 18, 20, 22).
4. **Releases → Draft a new release** : tag `v1.1.0`, titre `SeasonPlan 1.1.0`, texte = `docs/RELEASE-1.1.0.md`. Joignez `seasonplan-1.1.0-homey-store.zip`.

## 3. Publier sur le Homey App Store

Décompressez `seasonplan-1.1.0-homey-store.zip` dans `publication_season-plan`, puis, **depuis le dossier `SeasonPlan` obtenu**, dans PowerShell :

```powershell
npm install
homey login
homey app validate --level publish
homey app publish
```

- `npm install` est indispensable (dépendance `homey-api`).
- Quand `homey app publish` propose d'augmenter la version, répondez **Non** : elle est déjà à 1.1.0.
- Sur [tools.developer.homey.app](https://tools.developer.homey.app) : la version arrive en **Test**. Vérifiez la fiche (description en 4 langues, images, captures), installez-la depuis le lien de test, puis **Submit for certification**.

### Texte pour la certification (anglais)

> SeasonPlan gives the home its real season: winter, spring, summer and autumn start on reference dates that are moved by up to three weeks depending on the average outdoor temperature of the last days. It also detects heatwaves. The season and the heatwave are used in Flows and by my apps ThermoPlan and Global Scheduler to choose heating or cooling programmes.
>
> About the overlap with the app Météo France: as you suggested, Henri Dominique Rapin and I have been in contact and agreed that I would remove the weather features that duplicated his app. Version 1.1.0 no longer has a weather device, weather Flow cards, forecast alerts or official warnings of its own, and it no longer calls any weather service. If his app is installed, the SeasonPlan widget and settings show a short summary read from his devices and name his app as the source; for weather Flows, users are directed to his app.
>
> About the heatwave: it is not a weather warning but a state of the home. It only exists in summer, it is calculated from the user's own outdoor sensor or set by hand, and it serves to switch heating and cooling programmes.
>
> About `homey:manager:api`: SeasonPlan only reads devices, it never controls them. It lists the devices that have a `measure_temperature` capability, so that the user can pick the outdoor sensor, and reads that sensor every 10 minutes. It also finds the town and department devices of the Météo France app and reads them every 5 minutes. It does not change any device, Flow, setting or other data. The SDK offers no narrower permission to read the value of a device that belongs to another app.

## 4. Après la publication

- Publiez **SeasonPlan avant** les versions de ThermoPlan (3.1.1) et de Global Scheduler (2.0.1) qui proposent de l'installer : leur bouton « Installer » ouvre https://homey.app/a/seasonplan.
- Versions suivantes : travaillez dans `develop_season-plan`, changez la version dans `.homeycompose/app.json` et `package.json`, ajoutez l'entrée dans `.homeychangelog.json` (fr, en, nl, de) et `CHANGELOG.md`, puis `npm run compose` et `npm test`.
