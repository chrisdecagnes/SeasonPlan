# Originaux des images Homey

Déposez ici les trois originaux, puis lancez `npm run images` (ou `python3 scripts/images.py`) : le script produit les PNG aux tailles exactes et les range au bon endroit.

| Fichier | Sujet (règles Athom 1.4) | Sorties |
|---|---|---|
| `app.jpg` | Photo vivante d'une maison ou d'un jardin au fil des saisons, sans texte ni logo, pas d'illustration plate ni d'icône | `assets/images/` small 250×175, large 500×350, xlarge 1000×700 (recadrage centré 10:7) |
| `season.jpg` | Thermomètre réaliste sur fond blanc, différent de l'image de l'app | `drivers/season/assets/images/` small 75×75, large 500×500, xlarge 1000×1000 |
| `weather.jpg` | Nuage de pluie réaliste sur fond blanc | `drivers/weather/assets/images/` small 75×75, large 500×500, xlarge 1000×1000 |

Originaux de 1000 px de côté au moins (2048 px conseillés). Les trois images proposées pour la 1.0.1 ont été générées dans Canva (2048 px) ; sources libres de droits possibles sinon : Unsplash, Pexels, Pixabay (licences qui autorisent l'usage commercial sans attribution).
