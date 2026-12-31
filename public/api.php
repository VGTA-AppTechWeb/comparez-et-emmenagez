<?php
/**
 * api.php — Données de l'outil « Comparez & Emménagez » (version perso : « Où habiter »).
 * Code commun aux versions perso, démo (calcul des exemples) et téléchargeable. Réglages : _config.php à côté
 * de ce fichier, ou config.php un dossier au-dessus (version téléchargeable), voir config.exemple.php.
 *
 *   GET  ?r=etat                                   → { etat, tomtom }
 *   GET  ?r=communes&lat&lon                       → { communes: [...] }  communes à moins de RAYON km
 *   GET  ?r=zone&lat&lon&min&pointe=0|1&date&heure → { zone: MultiPolygon, trafic }  zone à moins de « min » minutes en voiture
 *   GET  ?r=transports&lat&lon&date               → { arrets: [[nom, lat, lon, aller, retour, part de la journée desservie]] }
 *   GET  ?r=services&lat&lon                       → { services: [[type, lat, lon]] }  commerces et services (OpenStreetMap)
 *   GET  ?r=prix&deps=73,38                        → { loyers, ventes, erreurs }
 *   POST ?r=etat    { lieu, reglages, favoris }    → { ok }
 *   POST ?r=tomtom  { cle }                        → { tomtom }
 *   GET  ?r=annonces                               → { annonces: [...] }  annonces communes au propriétaire et au lien partagé
 *   POST ?r=annonce { url, bail, type, prix, surface, code, nom, lat, lon, note } ou { suppr: id } → { annonces }
 *   POST ?r=partage { supprimer }                  → { jeton }  lien de partage (créé, ou supprimé avec les réglages invités)
 *
 * Par le lien de partage (p/api.php) : réglages dans etat-invite.json, ni clé TomTom ni partage.
 * Inclus avec OUH_BIBLIO défini : fonctions seules, sans répondre à une requête (calcul des exemples de la démo).
 *
 * Données : dossier « donnees » des réglages (etat.json, tomtom.json, annonces.json, prix/, cache/, compteurs/).
 */

ini_set('display_errors', '0');
ini_set('memory_limit', '512M'); // contours de départements entiers (communes)
$CFG = (static function (): array {
    foreach ([__DIR__ . '/_config.php', __DIR__ . '/../config.php'] as $f) if (is_file($f)) return require $f;
    return [];
})() + ['donnees' => dirname(__DIR__) . '/data', 'contact' => '', 'tomtom' => '', 'reglage_tomtom' => false, 'partage' => false,
        'rayon' => 45, 'limites' => ['transitous' => 700, 'overpass' => 90]];
if (PHP_SAPI !== 'cli') {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    set_time_limit(280);
}

define('DOSSIER', rtrim((string)$CFG['donnees'], '/'));
define('INVITE', defined('OUH_INVITE'));
define('ETAT', INVITE ? 'etat-invite' : 'etat');
define('RAYON', (int)$CFG['rayon']); // km autour du lieu
define('CONTACT', trim((string)$CFG['contact']));
define('AGENT', 'ComparezEmmenagez/1.0 (+' . (CONTACT ?: 'contact non renseigné') . ')'); // contact exigé par Transitous
define('TOMTOM', trim((string)$CFG['tomtom']));
define('LIMITES', (array)$CFG['limites']); // appels par jour et par source, au plus
// Carte des loyers 2025 (ministère du Logement, ANIL) et statistiques DVF (Etalab) : identifiants de ressources data.gouv.fr
const LOYERS = ['petit' => '14a1fe11-b2d1-49b3-9f6b-83d12df9482c', 'grand' => '5e3b28a4-cf56-43a3-ae79-43cceeb27f8c', 'maison' => '129f764d-b613-44e4-952c-5ff50a8c9b73'];
const VENTES = '851d342f-9c96-41c1-924a-11a7a7aae8a6';

function fin(array $d, int $code = 200): never {
    http_response_code($code);
    echo json_encode($d, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
    exit;
}
function echec(string $msg, int $code = 400): never { fin(['erreur' => $msg], $code); }

function lire(string $nom): ?array {
    $f = DOSSIER . "/$nom.json";
    if (!is_file($f)) return null;
    $d = json_decode((string)file_get_contents($f), true);
    return is_array($d) ? $d : null;
}
function ecrire(string $nom, array $d): void {
    $f = DOSSIER . "/$nom.json";
    if (!is_dir(dirname($f)) && !@mkdir(dirname($f), 0750, true) && !is_dir(dirname($f))) throw new RuntimeException('Impossible de créer le dossier de données.');
    $tmp = $f . '.' . bin2hex(random_bytes(4));
    if (@file_put_contents($tmp, json_encode($d, JSON_UNESCAPED_UNICODE)) === false || !rename($tmp, $f)) {
        @unlink($tmp);
        throw new RuntimeException('Enregistrement impossible sur le serveur.');
    }
}
/** Résultat gardé $jours jours ; en cas de panne de la source, l'ancien résultat reste utilisé. */
function cache(string $cle, int $jours, callable $calcul): array {
    $nom = 'cache/' . sha1($cle);
    $f = DOSSIER . "/$nom.json";
    $vieux = lire($nom);
    if ($vieux !== null && filemtime($f) > time() - $jours * 86400) return $vieux;
    try {
        $d = $calcul();
    } catch (RuntimeException $e) {
        if ($vieux !== null) return $vieux;
        throw $e;
    }
    ecrire($nom, $d);
    if (random_int(1, 50) === 1) foreach (glob(DOSSIER . '/cache/*.json') ?: [] as $g) if (filemtime($g) < time() - 60 * 86400) @unlink($g);
    return $d;
}

/** Compte les appels du jour à un service bénévole et refuse au-delà de sa limite (LIMITES). */
function compter(string $cle, int $n): void {
    if (!isset(LIMITES[$cle])) return;
    if ($cle === 'transitous' && CONTACT === '') throw new RuntimeException('Indiquez votre adresse de contact (« contact ») dans la configuration : Transitous l\'exige.');
    if (!is_dir(DOSSIER . '/compteurs')) @mkdir(DOSSIER . '/compteurs', 0750, true);
    $h = fopen(DOSSIER . '/compteurs/' . date('Y-m-d') . '.json', 'c+');
    if (!$h) return;
    flock($h, LOCK_EX);
    $d = json_decode((string)stream_get_contents($h), true) ?: [];
    if (($d[$cle] ?? 0) + $n > LIMITES[$cle]) {
        fclose($h);
        throw new RuntimeException("Limite du jour atteinte pour $cle (" . LIMITES[$cle] . ' appels) : réessayez demain. Les résultats déjà calculés restent affichés.');
    }
    $d[$cle] = ($d[$cle] ?? 0) + $n;
    ftruncate($h, 0); rewind($h); fwrite($h, json_encode($d)); fclose($h);
    if (random_int(1, 30) === 1) foreach (glob(DOSSIER . '/compteurs/*.json') ?: [] as $g) if (filemtime($g) < time() - 7 * 86400) @unlink($g);
}

/** Plusieurs appels en parallèle. Renvoie les réponses JSON dans l'ordre, ou lève une erreur lisible. */
function appels(string $source, array $urls, int $delai = 60): array {
    foreach (['transitous' => 'transitous.org', 'overpass' => 'overpass-api.de'] as $cle => $hote)
        if ($n = count(array_filter($urls, fn($u) => str_contains($u, $hote)))) compter($cle, $n);
    $essai = getenv('OU_HABITER_ESSAI'); // essais locaux : serveur qui imite les sources
    $m = curl_multi_init();
    $ch = [];
    foreach ($urls as $i => $u) {
        $ch[$i] = curl_init($essai ? "$essai/?u=" . urlencode($u) : $u);
        curl_setopt_array($ch[$i], [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => $delai, CURLOPT_CONNECTTIMEOUT => 10,
            CURLOPT_FOLLOWLOCATION => true, CURLOPT_ENCODING => '', CURLOPT_USERAGENT => AGENT, CURLOPT_HTTPHEADER => ['Accept: application/json']]);
        curl_multi_add_handle($m, $ch[$i]);
    }
    do { $s = curl_multi_exec($m, $actifs); if ($actifs) curl_multi_select($m, 1); } while ($actifs && $s === CURLM_OK);
    $r = [];
    foreach ($ch as $i => $c) {
        $code = curl_getinfo($c, CURLINFO_HTTP_CODE);
        $corps = (string)curl_multi_getcontent($c);
        $d = json_decode($corps, true);
        if ($code !== 200 || !is_array($d)) {
            // Jamais l'adresse complète dans les logs : elle peut contenir la clé TomTom
            error_log("ou-habiter : $source, HTTP $code, " . substr(curl_error($c) ?: $corps, 0, 300));
            throw new RuntimeException("$source ne répond pas correctement" . ($code ? " (code $code)." : '.'));
        }
        $r[$i] = $d;
    }
    return $r;
}

function nombre(string $nom, float $min, float $max): float {
    $v = filter_var($_GET[$nom] ?? null, FILTER_VALIDATE_FLOAT);
    if ($v === false || $v < $min || $v > $max) echec("Valeur « $nom » invalide.");
    return $v;
}
/** Position arrondie à ~10 m : le cache sert même si l'adresse est ressaisie. */
function position(): array { return [round(nombre('lat', -90, 90), 4), round(nombre('lon', -180, 180), 4)]; }
function moment(string $heure): DateTimeImmutable {
    $date = (string)($_GET['date'] ?? '');
    if (!preg_match('/^\d{4}-\d\d-\d\d$/', $date) || !preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $heure)) echec('Date ou heure invalide.');
    $t = DateTimeImmutable::createFromFormat('!Y-m-d H:i', "$date $heure", new DateTimeZone('Europe/Paris'));
    if ($t->getTimestamp() < time()) echec('Choisissez une date à venir.');
    return $t;
}
function iso(DateTimeImmutable $t): string { return $t->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d\TH:i:s\Z'); }
function distance(float $a, float $b, float $c, float $d): float { // km, suffisant à cette échelle
    return 111.2 * hypot($a - $c, ($b - $d) * cos(deg2rad(($a + $c) / 2)));
}
function arrondi(array $c): array { return is_array($c[0] ?? null) ? array_map('arrondi', $c) : [round($c[0], 5), round($c[1], 5)]; }

function communes(float $lat, float $lon): array {
    // Départements touchés : on demande la commune située au centre et sur deux cercles autour
    $urls = [];
    foreach ([[0, 1], [RAYON / 2, 8], [RAYON, 12]] as [$r, $n]) for ($i = 0; $i < $n; $i++) {
        $a = 2 * M_PI * $i / $n;
        $urls[] = 'https://geo.api.gouv.fr/communes?' . http_build_query(['lat' => round($lat + $r * cos($a) / 111.2, 5),
            'lon' => round($lon + $r * sin($a) / (111.2 * cos(deg2rad($lat))), 5), 'fields' => 'codeDepartement']);
    }
    $deps = [];
    foreach (appels('Le découpage des communes', $urls) as $r) if (!empty($r[0]['codeDepartement'])) $deps[$r[0]['codeDepartement']] = 1;
    if (!$deps) throw new RuntimeException('Aucune commune française autour de ce lieu.');
    $urls = array_map(fn($d) => 'https://geo.api.gouv.fr/departements/' . $d . '/communes?fields=nom,code,codesPostaux,population,centre,mairie,contour', array_map('strval', array_keys($deps)));
    $l = [];
    foreach ($urls as $u) foreach (appels('Le découpage des communes', [$u], 120)[0] as $c) { // un département à la fois : moins de mémoire
        $p = $c['mairie']['coordinates'] ?? $c['centre']['coordinates'] ?? null;
        if (!$p || empty($c['contour']) || distance($lat, $lon, $p[1], $p[0]) > RAYON) continue;
        $l[] = ['code' => $c['code'], 'nom' => $c['nom'], 'cp' => $c['codesPostaux'][0] ?? '', 'pop' => $c['population'] ?? 0,
            'p' => [round($p[0], 5), round($p[1], 5)], 'g' => ['type' => $c['contour']['type'], 'coordinates' => arrondi($c['contour']['coordinates'])]];
    }
    return ['communes' => $l];
}

function zone(float $lat, float $lon, int $min, bool $pointe): array {
    $cle = TOMTOM ?: (lire('tomtom')['cle'] ?? '');
    if ($cle !== '') {
        // Départ du travail (le trajet du soir) ; hors pointe = 14 h le même jour
        $t = moment($pointe ? (string)($_GET['heure'] ?? '') : '14:00')->format('Y-m-d\TH:i:s');
        return cache("tt|$lat|$lon|$min|$t", 30, function () use ($lat, $lon, $min, $t, $cle) {
            [$r] = appels('TomTom', ["https://api.tomtom.com/routing/1/calculateReachableRange/$lat,$lon/json?" . http_build_query(
                ['key' => $cle, 'timeBudgetInSec' => $min * 60, 'departAt' => $t, 'traffic' => 'true', 'travelMode' => 'car', 'routeType' => 'fastest'])]);
            $b = array_map(fn($p) => [round($p['longitude'], 5), round($p['latitude'], 5)], $r['reachableRange']['boundary'] ?? []);
            if (count($b) < 3) throw new RuntimeException('TomTom ne trouve aucune route autour de ce lieu.');
            $b[] = $b[0];
            return ['zone' => [[$b]], 'trafic' => true];
        });
    }
    return cache("ign|$lat|$lon|$min", 60, function () use ($lat, $lon, $min) {
        [$r] = appels('Le calcul de trajets IGN', ['https://data.geopf.fr/navigation/isochrone?' . http_build_query(['resource' => 'bdtopo-valhalla', 'point' => "$lon,$lat",
            'profile' => 'car', 'direction' => 'arrival', 'costType' => 'time', 'costValue' => $min, 'timeUnit' => 'minute', 'geometryFormat' => 'geojson', 'crs' => 'EPSG:4326'])]);
        $g = $r['geometry'] ?? [];
        if (empty($g['coordinates'])) throw new RuntimeException('L\'IGN ne trouve aucune route autour de ce lieu.');
        $c = arrondi($g['coordinates']);
        return ['zone' => $g['type'] === 'Polygon' ? [$c] : $c, 'trafic' => false];
    });
}

function transports(float $lat, float $lon): array {
    $matin = moment('08:00');
    return cache("jour|$lat|$lon|" . iso($matin), 14, function () use ($lat, $lon, $matin) {
        // Toute la journée, de 8 h à 20 h : un essai toutes les 55 min, dans les deux sens. La durée donnée compte l'attente
        // jusqu'à l'heure demandée ; le pas de 55 min décale les essais dans l'heure, donc sur une ligne régulière il
        // en reste au plus 5 min dans le meilleur essai. La part d'essais réussis dit si l'arrêt est bien desservi.
        $urls = [];
        for ($m = 0; $m <= 720; $m += 55) foreach (['true', 'false'] as $sens) $urls[] = 'https://api.transitous.org/api/v6/one-to-all?' . http_build_query(
            ['one' => "$lat,$lon", 'time' => iso($matin->modify("+$m minutes")), 'arriveBy' => $sens, 'maxTravelTime' => 90]);
        $l = $vus = [];
        foreach (array_chunk($urls, 3, true) as $lot) foreach (appels('Le service d\'horaires Transitous', $lot, 60) as $i => $r) { // 3 à la fois : service bénévole, on le ménage
            foreach ($r['all'] ?? [] as $x) {
                $p = $x['place'] ?? [];
                if (!isset($p['lat'], $p['lon'], $x['duration']) || distance($lat, $lon, $p['lat'], $p['lon']) > RAYON + 3) continue;
                // Quais et sens opposés d'un même arrêt regroupés
                $k = mb_strtolower($p['name'] ?? '') . '|' . round($p['lat'], 2) . '|' . round($p['lon'], 2);
                $l[$k] ??= ['n' => $p['name'] ?? '', 'lat' => round($p['lat'], 5), 'lon' => round($p['lon'], 5), 'a' => null, 'r' => null];
                $q = $i % 2 ? 'r' : 'a';
                $l[$k][$q] = min($l[$k][$q] ?? 999, (int)$x['duration']);
                $vus[$k][$i] = 1;
            }
        }
        if (!$l) throw new RuntimeException('Aucun horaire trouvé autour de ce lieu à cette date.');
        $res = [];
        foreach ($l as $k => $a) $res[] = [...array_values($a), round(count($vus[$k]) / count($urls), 2)];
        return ['arrets' => $res];
    });
}

/** Commerces et services de base, d'après OpenStreetMap. Types : clés de SERVICES dans app.js. */
function services(float $lat, float $lon): array {
    $dy = (RAYON + 3) / 111.2; $dx = $dy / cos(deg2rad($lat));
    $zone = implode(',', array_map(fn($x) => round($x, 4), [$lat - $dy, $lon - $dx, $lat + $dy, $lon + $dx]));
    $q = "[out:json][timeout:90][bbox:$zone];(nwr[shop~\"^(supermarket|convenience|grocery|bakery)$\"];"
        . 'nwr[amenity~"^(pharmacy|doctors|clinic|school|kindergarten|post_office|bank|atm|cafe|restaurant|bar|pub|fast_food)$"];nwr[healthcare~"^(doctor|centre)$"];);out center tags qt;';
    [$r] = appels('OpenStreetMap (Overpass)', ['https://overpass-api.de/api/interpreter?' . http_build_query(['data' => $q])], 120);
    // Requête interrompue : réponse 200 mais incomplète, signalée par « remark »
    if (!empty($r['remark']) || empty($r['elements'])) throw new RuntimeException('OpenStreetMap (Overpass) est surchargé, réessayez plus tard.');
    $types = ['supermarket' => 'courses', 'convenience' => 'courses', 'grocery' => 'courses', 'bakery' => 'pain', 'pharmacy' => 'pharmacie', 'doctors' => 'medecin', 'clinic' => 'medecin',
        'school' => 'ecole', 'kindergarten' => 'ecole', 'post_office' => 'poste', 'bank' => 'banque', 'atm' => 'banque', 'cafe' => 'resto', 'restaurant' => 'resto', 'bar' => 'resto', 'pub' => 'resto', 'fast_food' => 'resto'];
    $l = [];
    foreach ($r['elements'] as $e) {
        $t = $e['tags'] ?? []; $p = $e['center'] ?? $e;
        $type = $types[$t['shop'] ?? ''] ?? $types[$t['amenity'] ?? ''] ?? (isset($t['healthcare']) ? 'medecin' : null);
        if ($type && isset($p['lat'], $p['lon'])) $l[] = [$type, round($p['lat'], 5), round($p['lon'], 5)];
    }
    return ['services' => $l];
}

/** Télécharge un CSV de data.gouv.fr et range les valeurs par département dans prix/<jeu>-<dep>.json. */
function charger_csv(string $jeu, string $id, callable $ligne): void {
    $tmp = tempnam(sys_get_temp_dir(), 'ouh');
    $h = fopen($tmp, 'w+');
    $u = "https://www.data.gouv.fr/api/1/datasets/r/$id";
    $essai = getenv('OU_HABITER_ESSAI');
    $c = curl_init($essai ? "$essai/?u=" . urlencode($u) : $u);
    curl_setopt_array($c, [CURLOPT_FILE => $h, CURLOPT_TIMEOUT => 120, CURLOPT_CONNECTTIMEOUT => 10, CURLOPT_FOLLOWLOCATION => true, CURLOPT_USERAGENT => AGENT, CURLOPT_FAILONERROR => true]);
    $ok = curl_exec($c);
    try {
        if (!$ok) { error_log("ou-habiter : $jeu, " . curl_error($c)); throw new RuntimeException("Le fichier des prix ($jeu) n'est pas téléchargeable sur data.gouv.fr."); }
        rewind($h);
        $tete = (string)fgets($h);
        $sep = substr_count($tete, ';') > substr_count($tete, ',') ? ';' : ',';
        $cols = array_map(fn($x) => strtolower(trim($x, " \"\r\n\t\u{FEFF}")), explode($sep, $tete));
        $par = [];
        while (($v = fgetcsv($h, null, $sep, '"', '')) !== false) {
            if (count($v) !== count($cols)) continue;
            $r = $ligne(array_combine($cols, $v));
            if ($r) $par[substr($r[0], 0, str_starts_with($r[0], '97') ? 3 : 2)][$r[0]] = $r[1];
        }
        if (count($par) < 1) throw new RuntimeException("Le fichier des prix ($jeu) a changé de format.");
        foreach ($par as $dep => $d) ecrire("prix/$jeu-$dep", $d);
        ecrire("prix/$jeu", ['le' => date('Y-m-d')]);
    } finally { fclose($h); @unlink($tmp); }
}
function prix(array $deps): array {
    $num = fn($x) => is_numeric($n = str_replace(',', '.', trim((string)$x))) && $n > 0 ? (float)$n : null;
    $jeux = ['ventes' => [VENTES, function ($l) use ($num) {
        if (($l['echelle_geo'] ?? '') !== 'commune') return null;
        $a = $num($l['med_prix_m2_whole_appartement'] ?? ''); $m = $num($l['med_prix_m2_whole_maison'] ?? '');
        return $a || $m ? [str_pad($l['code_geo'], 5, '0', STR_PAD_LEFT), ['a' => $a ? round($a) : null, 'na' => (int)$num($l['nb_ventes_whole_appartement'] ?? ''), 'm' => $m ? round($m) : null, 'nm' => (int)$num($l['nb_ventes_whole_maison'] ?? '')]] : null;
    }]];
    foreach (LOYERS as $t => $id) $jeux["loyers-$t"] = [$id, function ($l) use ($num) {
        $v = $num($l['loypredm2'] ?? '');
        return $v && !empty($l['insee_c']) ? [str_pad($l['insee_c'], 5, '0', STR_PAD_LEFT), round($v, 2)] : null;
    }];
    $res = ['loyers' => [], 'ventes' => [], 'erreurs' => []];
    if (!is_dir(DOSSIER)) @mkdir(DOSSIER, 0750, true);
    $verrou = fopen(DOSSIER . '/prix.lock', 'c');
    if ($verrou) flock($verrou, LOCK_EX); // un seul téléchargement à la fois
    foreach ($jeux as $jeu => [$id, $ligne]) {
        $f = DOSSIER . "/prix/$jeu.json";
        if (!is_file($f) || filemtime($f) < time() - 90 * 86400) {
            try { charger_csv($jeu, $id, $ligne); }
            catch (RuntimeException $e) { if (is_file($f)) touch($f, time() - 89 * 86400); else $res['erreurs'][] = $e->getMessage(); }
        }
        foreach ($deps as $d) foreach (lire("prix/$jeu-$d") ?? [] as $code => $v) {
            if ($jeu === 'ventes') $res['ventes'][$code] = $v; else $res['loyers'][$code][substr($jeu, 7)] = $v;
        }
    }
    if ($verrou) fclose($verrou);
    // Paris, Lyon, Marseille : données par arrondissement, moyenne simple pour la ville entière
    foreach (['75056' => '/^751\d\d$/', '69123' => '/^6938\d$/', '13055' => '/^132\d\d$/'] as $ville => $motif) foreach (['loyers', 'ventes'] as $q) {
        $arr = array_filter($res[$q], fn($k) => preg_match($motif, (string)$k), ARRAY_FILTER_USE_KEY);
        if (!$arr || isset($res[$q][$ville])) continue;
        foreach (array_keys(reset($arr)) as $k) if ($v = array_filter(array_column($arr, $k))) $res[$q][$ville][$k] = $k[0] === 'n' ? array_sum($v) : round(array_sum($v) / count($v), 2);
    }
    $res['loyers'] = (object)$res['loyers'];
    $res['ventes'] = (object)$res['ventes'];
    return $res;
}

if (defined('OUH_BIBLIO')) return; // fonctions seules

$r = $_GET['r'] ?? '';
try {
    if ($_SERVER['REQUEST_METHOD'] === 'GET') {
        if ($r === 'etat') fin(['etat' => lire(ETAT), 'tomtom' => TOMTOM !== '' || !empty(lire('tomtom')['cle']), 'partage' => !INVITE && $CFG['partage'] && !empty(lire('partage')['jeton'])]);
        if ($r === 'annonces') fin(['annonces' => lire('annonces') ?? []]);
        if ($r === 'communes') { [$lat, $lon] = position(); fin(cache("com|$lat|$lon", 60, fn() => communes($lat, $lon))); }
        if ($r === 'zone') { [$lat, $lon] = position(); fin(zone($lat, $lon, (int)nombre('min', 1, 90), ($_GET['pointe'] ?? '') === '1')); }
        if ($r === 'transports') { [$lat, $lon] = position(); fin(transports($lat, $lon)); }
        if ($r === 'services') { [$lat, $lon] = position(); fin(cache("osm|$lat|$lon", 60, fn() => services($lat, $lon))); }
        if ($r === 'prix') {
            $deps = array_slice(array_filter(explode(',', (string)($_GET['deps'] ?? '')), fn($d) => preg_match('/^(\d{2,3}|2[AB])$/', $d)), 0, 15);
            if (!$deps) echec('Département manquant.');
            fin(prix($deps));
        }
        echec('Action inconnue', 404);
    }
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') echec('Action inconnue', 404);
    // Anti-CSRF : seules les pages du même site peuvent écrire
    if (($_SERVER['HTTP_SEC_FETCH_SITE'] ?? '') !== 'same-origin') echec('Requête refusée', 403);
    $brut = (string)file_get_contents('php://input');
    $q = json_decode($brut, true);
    if (!is_array($q) || strlen($brut) > 200000) echec('Requête invalide');
    if ($r === 'etat') {
        ecrire(ETAT, ['lieu' => $q['lieu'] ?? null, 'reglages' => $q['reglages'] ?? null, 'favoris' => $q['favoris'] ?? null]);
        fin(['ok' => true]);
    }
    if (INVITE && in_array($r, ['tomtom', 'partage'], true)) echec('Action réservée au propriétaire.', 403);
    if (($r === 'partage' && !$CFG['partage']) || ($r === 'tomtom' && !$CFG['reglage_tomtom'])) echec('Action inconnue', 404);
    if ($r === 'annonce') {
        $verrou = fopen(DOSSIER . '/annonces.lock', 'c');
        if ($verrou) flock($verrou, LOCK_EX); // les deux personnes peuvent ajouter en même temps
        $l = lire('annonces') ?? [];
        if (isset($q['suppr'])) {
            $l = array_values(array_filter($l, fn($a) => $a['id'] !== $q['suppr']));
        } else {
            $url = trim((string)($q['url'] ?? ''));
            if (strlen($url) > 1000 || !preg_match('#^https?://[^\s/]+\.[^\s/]+#i', $url) || !filter_var($url, FILTER_VALIDATE_URL)) echec('Ce lien ne ressemble pas à une adresse d\'annonce.');
            $lat = filter_var($q['lat'] ?? null, FILTER_VALIDATE_FLOAT); $lon = filter_var($q['lon'] ?? null, FILTER_VALIDATE_FLOAT);
            if ($lat === false || $lon === false || abs($lat) > 90 || abs($lon) > 180) echec('Indiquez la commune de l\'annonce.');
            $n = fn($k) => ($v = filter_var($q[$k] ?? null, FILTER_VALIDATE_FLOAT)) !== false && $v > 0 && $v < 1e8 ? round($v) : null;
            $t = fn($k, $m) => mb_substr(trim((string)($q[$k] ?? '')), 0, $m);
            if (count($l) >= 300) echec('Trop d\'annonces : supprimez les anciennes.');
            $l[] = ['id' => bin2hex(random_bytes(6)), 'url' => $url, 'bail' => ($q['bail'] ?? '') === 'acheter' ? 'acheter' : 'louer', 'type' => ($q['type'] ?? '') === 'maison' ? 'maison' : 'appart',
                'prix' => $n('prix'), 'surface' => $n('surface'), 'code' => $t('code', 5), 'nom' => $t('nom', 80), 'lat' => round($lat, 5), 'lon' => round($lon, 5),
                'note' => $t('note', 300), 'par' => INVITE ? 'invite' : 'moi', 'le' => date('Y-m-d')];
        }
        ecrire('annonces', $l);
        if ($verrou) fclose($verrou);
        fin(['annonces' => $l]);
    }
    if ($r === 'partage') {
        if (!empty($q['supprimer'])) {
            foreach (['partage', 'etat-invite'] as $f) if (is_file(DOSSIER . "/$f.json") && !unlink(DOSSIER . "/$f.json")) echec('Suppression impossible sur le serveur.', 500);
            fin(['jeton' => '']);
        }
        $p = lire('partage');
        if (!$p) { $p = ['jeton' => bin2hex(random_bytes(16))]; ecrire('partage', $p); }
        fin(['jeton' => $p['jeton']]);
    }
    if ($r === 'tomtom') {
        $cle = trim((string)($q['cle'] ?? ''));
        if ($cle !== '' && !preg_match('/^[A-Za-z0-9_-]{16,100}$/', $cle)) echec('Cette clé ne ressemble pas à une clé TomTom.');
        ecrire('tomtom', ['cle' => $cle]);
        fin(['tomtom' => $cle !== '']);
    }
    echec('Action inconnue', 404);
} catch (RuntimeException $e) {
    echec($e->getMessage(), 502);
}
