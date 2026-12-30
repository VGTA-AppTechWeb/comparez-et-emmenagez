# Comparez & Emménagez

**Où habiter autour de son travail ?** Indiquez l'adresse de votre travail : chaque commune à moins de 45 km se colore
en vert, orange ou rouge selon le temps de trajet en voiture et en transports en commun, les loyers, le prix immobilier
et les commerces. Logiciel libre, sans compte ni base de données, pour toute la France.

### 📖 [Documentation complète : https://apptech.fr/outils/comparez-et-emmenagez/documentation](https://apptech.fr/outils/comparez-et-emmenagez/documentation)

![Vue Tout croisé avec le classement des communes](docs/captures/tout-croise.webp)

![Vue Transports avec les arrêts colorés](docs/captures/transports.webp)

![Fiche d'une commune](docs/captures/fiche-commune.webp)

## Essayer sans rien installer

Démo avec trois villes calculées à l'avance (Clermont-Ferrand, Périgueux, Amiens) :
**https://app.apptech.fr/comparez-et-emmenagez/**

## Installation rapide

Il faut PHP 8.1 ou plus (extensions `curl` et `mbstring`) et un accès à Internet depuis le serveur. Avec Docker :

```sh
cp config.exemple.php config.php   # indiquez votre site ou votre e-mail dans « contact » (exigé par Transitous)
mkdir -p data
docker compose up -d                # → http://localhost:8080
```

Sans Docker : faites pointer le site sur `public/`, avec `config.php` et `data/` en dehors.
L'outil n'a pas de mot de passe : protégez-le si vous le mettez sur Internet.
Détails, réglages et dépannage : [Installation](https://apptech.fr/outils/comparez-et-emmenagez/documentation/installation).

## Sources des données

- Horaires : [Transitous](https://transitous.org) (service bénévole : contact obligatoire, moins de 720 appels par jour, respectés par l'outil)
- Commerces et fond de carte : © les contributeurs d'[OpenStreetMap](https://www.openstreetmap.org/copyright) (ODbL), via Overpass et OpenFreeMap
- Adresses et trajets en voiture : [IGN Géoplateforme](https://geoservices.ign.fr) ; communes : [geo.api.gouv.fr](https://geo.api.gouv.fr)
- Prix d'achat : [statistiques DVF](https://www.data.gouv.fr/datasets/statistiques-dvf) (Etalab) ; loyers : [carte des loyers](https://www.data.gouv.fr/datasets/carte-des-loyers-indicateurs-de-loyers-dannonce-par-commune-en-2025) (ministère du Logement, ANIL)
- Relief : Terrain Tiles (AWS Open Data) ; trafic, facultatif : TomTom ; carte : [MapLibre GL JS](https://maplibre.org)

Ces mentions sont affichées dans l'outil : gardez-les si vous le modifiez.

## Licence

AGPL-3.0 (voir `LICENSE` et `NOTICE`). Si vous proposez une version modifiée en ligne, publiez-en le code.

## Soutenir le projet

L'outil est gratuit et le restera. S'il vous aide, vous pouvez soutenir son développement sur
**[Ko-fi](https://ko-fi.com/vgta1)** ☕
