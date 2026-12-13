---
name: stepmania-stepper
description: Créer, améliorer, comparer ou installer des charts musicales StepMania, StepMania99 et OutFox à partir d’un morceau. Pour les demandes de « faire les pas », « générer les steps », mapper un MP3 en 4K ou retravailler les patterns d’un simfile .sm ou .ssc.
---

# StepMania Stepper

Fais d’abord ressentir le rythme et les changements d’intensité. Le joueur doit pouvoir reconnaître le morceau au seul rythme des frappes, puis anticiper le geste d’une phrase qui revient.

Dans la bibliothèque Astra de cet utilisateur, le point de départ est **dance-single, clavier S D / K L, Hard 11**, dans l’esprit de Final Boss V2. Adapte le niveau, le support, les versions et la destination à la demande. Pour un tapis, revois les appuis, les croisements, les changements de pied et les sauts avec un modèle à deux pieds.

Pour les compositions originales de StepMania99, commence par `music/WORKSHOP.md` dans le dépôt. Il conserve les intentions musicales, les passages à rejouer et la procédure de publication. Les partitions instrumentales et de jeu sont dans `music/`. Le générateur permet de vérifier les frappes sur les événements instrumentaux avant de les confronter au mix.

## Entendre la structure

- Cherche dans la musique locale ou les packs si la demande le permet. Vérifie les tags et la durée. Si un pack contient déjà le morceau, utilise son enregistrement et écris tes propres pas. Garde la source, la chart existante et les records intacts.
- Mesure le tempo et la phase sur le son décodé. Confronte le grave, les transitoires brillantes et les premières attaques franches. Distingue le premier temps de la première note, des levées et des contretemps. Contrôle la grille au début, au milieu et à la fin. Un décalage constant appelle une correction de phase, une dérive demande de revoir le tempo. Pour les changements réels, utilise plusieurs segments de timing. Vérifie le délai de décodage si le MP3 diffère en Web Audio. Le réglage global du joueur lui appartient.
- Dresse une carte par mesures avec le minutage, les instruments, le rythme distinctif, les respirations, les retours et les différences. Par exemple, un refrain peut revenir sur les mêmes accords avec une nouvelle ligne de basse. Une reprise peut être transposée, amputée, filtrée ou superposée à une autre voix. Vérifie-la dans le signal. Pour un lead, examine les harmoniques, le mouvement des hauteurs et, si utile, la différence stéréo. Un maximum spectral isolé peut être une harmonique.
- Cherche la période des accents dans le son avant de découper le morceau. Un arpège peut se grouper par trois noires et traverser plusieurs barres de mesure du fichier. Écris alors des cellules de douze doubles croches, assemble-les puis découpe la suite en mesures SM de seize cases. Garde la levée.
- Avant de remplir les mesures, choisis l’instrument que les mains jouent dans chaque section. Prévois le geste qui introduit le thème, ce qui revient, la transition qui libère les doigts et le point culminant.

## Transcrire le rythme avant les touches

- Pour chaque phrase, relève séparément le kick, le clap, les charlestons, les réattaques de basse et la voix ou le synthé. Sépare les pistes quand elles se masquent. Repère la hauteur, la durée et les silences du premier plan. Distingue le renforcement d’un son tenu d’une nouvelle attaque. Confirme les hypothèses dans le mix.
- Compare les temps pairs et impairs puis les deux moitiés de la mesure. Vérifie les levées, les accents qui basculent d’une double croche et la toute dernière relance avant un break. Un filtre qui se ferme peut masquer l’accélération de la batterie. Recherche les sons caractéristiques ailleurs dans le morceau, y compris quand l’accompagnement change.
- Écris une première ligne de frappes sans directions. Distingue pulsation, contrechant, accent et respiration. Choisis ce qui reste audible si tu supprimes les notes de remplissage. Réserve les accords aux superpositions importantes. Une montée peut se jouer en frappes simples rapides, puis le drop en appuis plus espacés et plus lourds.
- Pour l’analyse instrumentale, une révision ou un diagnostic, suis [la méthode de transcription et de contrôle](references/transcription.md). Elle explique comment utiliser les pistes séparées, les empreintes de batterie, les flux spectraux, les hauteurs et les frappes exportées. Elle comprend une voie légère sur le mix seul.

## Composer et relire

- Crée quelques cellules identifiables et nomme-les dans le script de travail. Pose d’abord les accents qui les définissent. Laisse le joueur apprendre une cellule avant d’en proposer une réponse. Répète exactement ce qui reste identique à l’oreille. Si la réponse mélodique remonte au lieu de redescendre, fais-le sentir dès la bifurcation. Un miroir doit avoir une raison musicale, par exemple un échange entre deux voix.
- Même son récurrent, même rôle physique. Par exemple, garde la caisse claire sur D+K, confie une pédale à la gauche et le motif aigu à la droite. Si le charleston disparaît au retour, retire sa petite note en conservant la main, le temps et la forme du saut principal. Varie une dimension à la fois quand c’est possible.
- Fais descendre ou monter les doigts avec le lead. Réserve les trilles aux oscillations, les répétitions d’un doigt aux réattaques audibles, les freezes aux sons qui durent. Sur quatre touches, réinitialise une gamme à une frontière de phrase. Respecte les anticipations et les silences. Évite de remplir toutes les doubles croches d’une nappe tenue.
- Dans les passages calmes, essaie d’abord la phrase en laissant les doigts au repos après chaque son qui s’éteint. Un écho, une queue de réverbération ou une modulation du fond peut produire un pic mesurable. Ne rajoute un pas que si une nouvelle attaque mérite vraiment d’être jouée. Préserve la levée audible qui ramène le motif.
- Ici « double long » signifie deux touches tenues et relâchées ensemble. Essaie-le sur une frappe large dont le corps reste audible jusqu’à une coupure nette. Un impact sec se prête au saut simple. Mesure la durée du son et garde du temps pour relâcher les doigts. À 138 BPM, trois doubles croches font 326 ms et laissent 109 ms avant le temps suivant. Avec `score.py`, `s.bar('A - B - - - - -', (0,1,3), (0,4,3))` donne ce geste sur S+L puis une réponse D+K. Vérifie les deux fins de maintien et l’absence de troisième appui sur le fichier exporté.
- Éprouve la durée avec le juge du jeu. À 162 BPM, les mêmes trois cases font 278 ms. La tolérance de relâchement de 250 ms dans StepMania99 permet de les valider en tapant 40 ms à 1×. Si le son dure, donne-lui l’espace de durer et libère la frappe suivante. Si le son coupe, préfère un accord sec. Ne rallonge pas tout pour franchir un seuil.
- Joue mentalement les liaisons entre cellules, y compris après le miroir. Vérifie qui est déjà enfoncé, la sortie d’un maintien, les jacks accidentels, les séries à une main et les triples involontaires. Dans K–L–(D+K)–L, la droite joue les quatre frappes. Si K ne porte qu’un renfort, essaie K–L–D–L. Examine les passages les plus denses sur plusieurs secondes et la fatigue sur la durée entière.
- Calibre sur des charts locales comparables. Les niveaux 11 clavier de cette bibliothèque tournent souvent autour de 7 à 8 flèches/s avec des pointes vers 10 à 11,5/s sur 10 s. Ce sont des repères. Conserve les respirations, même si la moyenne baisse. Pour alléger, enlève d’abord un accompagnement secondaire.
- Relis les reprises côte à côte sur les notes exportées. Vérifie séparément les accents principaux, les touches, les directions mélodiques, les durées et les réponses. Un même nombre de notes ne suffit pas. Si une variation ne s’explique ni par la musique ni par la jouabilité, simplifie-la.

## Outils locaux facultatifs

Depuis le projet StepMania99, donne à `S` le chemin du répertoire de ce skill. Les index de mesures commencent à zéro. Les outils utilisent par défaut une grille 4/4 à tempo fixe. Avec `groove.py --beats-per-bar 3`, les numéros des groupes et des exemples de batterie suivent les phrases de trois temps. Le fichier SM conserve sa propre numérotation. Pour du swing, des triolets ou un tempo variable, écris les subdivisions et le timing appropriés directement.

```bash
S="${CODEX_HOME:-$HOME/.codex}/skills/stepmania-stepper"
python3 "$S/scripts/phrases.py" "$audio"
python3 "$S/scripts/phrases.py" "$audio" --bpm 138 --zero 0.079 --start 8 --stop 24
```

`phrases.py` utilise NumPy et FFmpeg. Sans BPM, il propose des pulsations à affiner. Avec BPM, il estime l’écart des attaques franches voisines des croches sur trois parties du morceau et montre 16 positions par mesure, les énergies, les attaques, les hauteurs indicatives (minuscules pour les dièses) et une mesure antérieure ressemblante. `--side` aide à isoler certaines voix. `--zero` est l’instant du temps zéro en secondes, de signe opposé à `#OFFSET`.

Pour une partition écrite à la main, lance ton script de travail avec `PYTHONPATH="$S/scripts" python3 mon_morceau.py`. Dans `score.py`, chaque groupe représente une croche et accepte une deuxième double croche. `1 2 3 4` correspondent à S D K L, `A B C D E F` à 14 23 13 24 12 34 et `-` au silence. Les tuples de maintien indiquent la position de départ depuis 0, la touche depuis 1 et la durée en doubles croches.

```python
from score import Score
s = Score()
for miroir in (False, True):
    s.bar('A 2 3 12 F 2 4 1', (0,4,4), flip=miroir)
    s.bar('D 3 1 4 B 1 3 2', (8,2,4), flip=miroir)
s.write('essai.sm', title='Essai', artist='Exemple', music='audio.mp3',
        bpm=160, zero=0.075, level=11, preview=(0,6))
```

`write` crée un fichier neuf. `render` renvoie le texte pour itérer en dossier temporaire. Garde les paramètres propres au morceau.

## Vérifier le rapport au son

Sur le simfile exporté, compare les frappes et les attaques instrumentales aux transitions, au point le plus dense et aux reprises. Contrôle séparément la longueur des séries ininterrompues, le rythme répété malgré les changements de touches, le nombre d’appuis, le nombre de touches et les maintiens. Chaque accélération, saut ou rupture importante doit avoir une raison musicale ou de jouabilité. Réexamine aussi les événements saillants ignorés. Un taux de couverture élevé peut simplement traduire une chart surchargée.

Teste le rythme seul puis avec le morceau via les extraits de `claps.py` décrits dans la référence. Si l’écoute directe est indisponible, contrôle les attaques et les silences dans le signal et indique cette limite. L’autoplay établit la faisabilité mécanique. Le ressenti se vérifie en jouant.

## Faire une seconde lecture

- Sur une série de morceaux, sépare la création de la critique dans des contextes indépendants. Donne au critique le simfile exporté, le son, les pistes et la cible de jeu. Garde les intentions et les pas du pack hors de sa vue. Demande une correction située dans le temps, une preuve dans le mix et un point à préserver. Sauvegarde le brouillon. Rejoue les liaisons avant et après chaque modification.
- Cherche la section où les mains n’ont plus de pause. Une boucle rapide peut continuer en arrière-plan pendant que la musique s’ouvre. Essaie d’abord les changements d’accords seuls, puis une tenue avec la réponse de l’autre main, et ne rétablis les deux mains qu’au moment où la batterie revient. En fin de morceau, situe la dernière réponse de la mélodie avant de suivre les coups résiduels du fondu.
- Après cette révision, si une autre chart existe sur le même enregistrement, [compare les choix de phrasé](references/transcription.md#comparer-avec-une-chart-de-pack). Cherche un passage où l’auteur joue nettement moins, même à un niveau supérieur, et un autre où les frappes coïncident mais les accents diffèrent. Vérifie chaque hypothèse au son. Conserve les gestes voulus par le joueur. Ne copie pas les directions ni les successions de pas de la référence.

## Vérifier et livrer

Dans StepMania99, lis les consignes du projet et les décisions sur le timing. Place le simfile, une copie locale de l’audio et les éventuels visuels originaux dans un nouveau dossier de morceau. Ici, `public/songs/Astra` pointe vers le pack OutFox lu aussi par l’app de bureau. Vérifie le lien avant d’écrire. Pour deux versions comparables, différencie les titres et les dossiers, garde la même piste et le même niveau si approprié. L’identifiant du morceau et la difficulté déterminent le record. Deux fichiers dans un seul dossier peuvent se masquer.

```bash
node --import tsx "$S/scripts/check-chart.mjs" "$simfile" --compare 24,56,16
```

Le contrôle en lecture seule utilise FFprobe, le parseur, le juge et l’autoplay du dépôt. `--compare` est facultatif et indique deux mesures de départ puis une longueur. Les départs communs sont dans `shared`, les mêmes touches dans `same` et les mêmes touches, types et durées en temps dans `sameGesture`. Les fins seules ne comptent pas comme attaques. Vérifie les reprises de touche, les sorties de tenue et les séries d’au moins quatre frappes rapprochées sur une main (`handRuns`, intervalle réglable par `--close-ms`). Relis les paires synchrones (`pairedHolds`) et les tenues validables par un tap centré (`holdsPassWith40msTapAt1x`).

Pour une installation, lance `npm run scan-songs` depuis le dépôt. Cette commande réécrit l’index local, inutile pour un simple essai en dossier temporaire. Vérifie l’entrée du manifeste, les ressources, la préécoute et le lien local si le jeu tourne. Garde les enregistrements externes en local. Pour publier une composition originale à la demande du joueur, suis les contrôles du guide du dépôt. Les banques, prises et pistes séparées restent en local. Donne le moyen de jouer, quelques repères d’écoute précis et les limites réelles des vérifications. Si le joueur demande seulement un diagnostic, laisse les fichiers intacts.

Pour demander un retour sur le geste, utilise le mode review de StepMania99. Propose quelques extraits courts avec une intention par extrait. Exemple de lien relatif avec les identifiants encodés du manifeste `?song=Pack%2FNew&diff=Hard&review=2.5-14,29-39&compare=Pack%2FOld`. Les bornes sont en secondes audio, jusqu’à neuf extraits. Vérifie sur les deux charts que chaque extrait contient des pas, que les bornes laissent finir les tenues et que les respirations utiles restent audibles. Ajoute `&compareDiff=Challenge` si la seconde chart a une autre difficulté. Précise son niveau au joueur. Pour comparer deux arrangements du même morceau, vérifie que leurs événements se placent aux mêmes instants. Omets `compare` si le minutage diffère. Le jeu ajoute deux secondes de préparation et boucle sans record. Les chiffres choisissent l’extrait, B compare, R rejoue, Entrée avance et Échap quitte. Demande le numéro et le ressenti. Le joueur n’a pas besoin de chronométrer la chanson.
