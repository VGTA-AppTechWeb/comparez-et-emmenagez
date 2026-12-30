<?php
// Réglages de « Comparez & Emménagez ». Copiez ce fichier en config.php (à côté du dossier public/) et adaptez-le.
// config.php n'est jamais publié : gardez-y votre clé TomTom.
return [
    // Dossier des données (réglages, favoris, annonces, caches). Hors du dossier public/, accessible en écriture par PHP.
    'donnees' => __DIR__ . '/data',

    // OBLIGATOIRE : votre site ou votre adresse e-mail, envoyés à Transitous avec chaque demande d'horaires.
    // Transitous est un service bénévole : il demande de quoi vous contacter. Sans contact, pas de transports en commun.
    'contact' => 'https://exemple.fr; vous@exemple.fr',

    // Facultatif : clé TomTom (gratuite sur https://developer.tomtom.com/) pour le vrai trafic en voiture.
    // Sans clé : trajets IGN sans bouchons, et « heure de pointe » = estimation + 30 %.
    'tomtom' => '',

    // Rayon autour du lieu de travail, en km. Plus grand = plus de communes, calculs plus longs.
    'rayon' => 45,

    // Appels par jour, au plus, aux services bénévoles (au-delà, l'outil attend le lendemain ; les résultats en cache restent).
    // Transitous : usage léger, moins de 720 par jour (un lieu = 28 appels). Overpass : environ 100 par jour (un lieu = 1 appel).
    'limites' => ['transitous' => 700, 'overpass' => 90],
];
