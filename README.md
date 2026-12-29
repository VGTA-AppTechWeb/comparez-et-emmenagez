# 🏔️ Où habiter

Une carte pour choisir où s'installer autour de son lieu de travail, partout en France.
Vous indiquez l'adresse du travail : chaque commune à moins de 45 km se colore en **vert**, **orange** ou **rouge**
selon vos critères.

- **Transports en commun** : temps de porte à porte (marche, bus, car, train), estimé sur la journée de 8 h à 20 h.
  Un arrêt rarement desservi n'est jamais vert.
- **Voiture** : zone atteinte en 20 min (réglable, avec une marge), avec ou sans heure de pointe.
- **Prix** : loyer ou achat selon votre surface et votre budget, avec une marge de tolérance.
- **Commerces et services** : courses, boulangerie, pharmacie, médecin, école, poste, banque, café.
- **Tout croisé** : les critères combinés, chacun « ignoré », « compte » ou « indispensable ».
- Fiche de chaque commune, favoris avec notes, recherche d'une commune, relief en 3D.
- **Annonces** : collez le lien d'une annonce (Leboncoin, SeLoger, Bien'ici…), son prix et sa commune : elle apparaît
  sur la carte, avec l'écart par rapport au prix moyen de la commune.
- PHP seul : pas de base de données, pas de compte. Licence libre AGPL-3.0.

**Essayer sans rien installer** : une démo avec trois villes calculées à l'avance est en ligne sur
https://app.apptech.fr/ou-habiter/ (sans saisie de lieu ni annonces).

## Prérequis

- PHP 8.1 ou plus récent, avec les extensions `curl` et `mbstring` (présentes sur la plupart des hébergements).
- Un accès sortant à Internet depuis le serveur (les données sont demandées aux services publics, puis gardées en cache).
- Aucune clé n'est obligatoire. Une clé TomTom gratuite est facultative, pour le vrai trafic.

## Installation

### Avec Docker (le plus simple)

```sh
cp config.exemple.php config.php    # puis indiquez votre site ou e-mail dans « contact »
mkdir -p data
docker compose up -d
```

L'outil est sur http://localhost:8080.

### Sur un hébergement PHP classique

1. Envoyez tout le dossier sur l'hébergement.
2. Faites pointer le site (la racine web) sur le dossier `public/` : `config.php` et `data/` doivent rester **en dehors**.
3. Copiez `config.exemple.php` en `config.php` et indiquez votre contact.
4. Créez le dossier `data/` à côté de `public/`, accessible en écriture par PHP.

### Pour essayer sur votre ordinateur

```sh
cp config.exemple.php config.php
mkdir -p data
php -S localhost:8080 -t public
```

## Protéger l'accès

L'outil n'a **pas de mot de passe** : il est fait pour une seule personne (ou un foyer). Toute personne qui ouvre
l'adresse voit et modifie les réglages, les favoris et les annonces. Si vous le mettez sur Internet, protégez-le
(mot de passe du serveur web, réseau privé, VPN…).

## Réglages (`config.php`)

| Réglage | Rôle |
| --- | --- |
| `donnees` | Dossier des données, hors de `public/`. |
| `contact` | **Obligatoire** pour les transports : site ou e-mail transmis à Transitous. |
| `tomtom` | Facultatif : clé TomTom pour le trafic habituel aux heures de pointe. |
| `rayon` | Rayon autour du lieu de travail, en km (45 par défaut). |
| `limites` | Appels par jour au plus : Transitous 700, Overpass 90. |

## Ce que l'outil demande aux services, et combien

Un nouveau lieu de travail coûte environ 28 demandes d'horaires à Transitous, 12 calculs de trajets à l'IGN,
1 demande à Overpass et une trentaine à geo.api.gouv.fr. Tout est gardé en cache (horaires 14 jours, le reste
60 jours, les prix 90 jours) : changer un critère ou une couleur ne refait aucune demande.

Transitous et Overpass sont des services **bénévoles** : l'outil compte ses appels du jour et s'arrête avant leurs
limites (Transitous : usage léger, moins de 720 par jour ; Overpass : environ 100 par jour). Si vous adaptez le code,
gardez ces limites et le contact.

## Sources et mentions obligatoires

L'outil affiche ces mentions dans son panneau (« Sources et état des données ») : gardez-les si vous le modifiez.

| Donnée | Source | Conditions |
| --- | --- | --- |
| Horaires des transports | [Transitous](https://transitous.org), à partir des données des réseaux ([liste des sources](https://transitous.org/sources/)) | Service bénévole, pour les projets libres et non commerciaux, usage léger, contact obligatoire. |
| Commerces et services | © les contributeurs d'[OpenStreetMap](https://www.openstreetmap.org/copyright), via l'API Overpass | Licence ODbL : mention « © OpenStreetMap » obligatoire. |
| Fond de carte | [OpenFreeMap](https://openfreemap.org), données © OpenStreetMap | ODbL, mention obligatoire. |
| Adresses, trajets en voiture | [IGN Géoplateforme](https://geoservices.ign.fr) (géocodage, isochrones) | Licence Ouverte Etalab 2.0. |
| Communes et contours | [geo.api.gouv.fr](https://geo.api.gouv.fr) | Licence Ouverte Etalab 2.0. |
| Prix d'achat | [Statistiques DVF](https://www.data.gouv.fr/datasets/statistiques-dvf), Etalab | Licence Ouverte. Absentes en Alsace-Moselle et à Mayotte. |
| Loyers | [Carte des loyers 2025](https://www.data.gouv.fr/datasets/carte-des-loyers-indicateurs-de-loyers-dannonce-par-commune-en-2025), ministère du Logement et ANIL | Licence Ouverte. Loyers d'annonce, charges comprises. |
| Relief | [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) (AWS Open Data) | Mentions des sources sur la page du jeu de données. |
| Trafic (facultatif) | [TomTom](https://developer.tomtom.com/) | Avec votre clé, selon les conditions de TomTom. |
| Carte | [MapLibre GL JS](https://maplibre.org) | BSD 3 clauses (voir NOTICE). |

## Limites à connaître

- Les temps partent de la **mairie** de chaque commune, et les prix sont des moyennes communales : pas de détail par quartier.
- Sans clé TomTom, l'heure de pointe est une **hypothèse** (+ 30 % partout), signalée comme telle.
- Les commerces viennent d'OpenStreetMap : il peut en manquer, surtout dans les petits villages.
- Les annonces ne sont pas lues automatiquement (les sites l'interdisent) : prix, surface et commune sont saisis.

## Mise à jour

1. Sauvegardez `config.php` et le dossier `data/`.
2. Remplacez les autres fichiers par ceux de la nouvelle version. `config.php` et `data/` ne sont pas écrasés.

## Licence

AGPL-3.0 (voir `LICENSE` et `NOTICE`). Si vous proposez une version modifiée en ligne, vous devez en publier le code.
