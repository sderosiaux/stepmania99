# Du son aux frappes

## Matériel de travail

Travaille en local, dans un dossier temporaire. Garde dans le pack seulement le morceau, le simfile et ses visuels. Dans le dépôt StepMania99, indique les chemins absolus du MP3 dans `audio` et, pour la relecture, du simfile dans `simfile`. Les chiffres ci-dessous illustrent une piste à 138 BPM. Mesure le tempo et la phase propres au morceau avec `phrases.py`.

```bash
S="${CODEX_HOME:-$HOME/.codex}/skills/stepmania-stepper"
W=$(mktemp -d)
bpm=138
zero=.079
uv run "$S/scripts/groove.py" "$audio" --bpm "$bpm" --zero "$zero" --start 24 --stop 30
```

Le script utilise FFmpeg, NumPy et SciPy. La voie sur le mix seul fournit le renforcement du grave et le flux spectral. Suis une grille droite, à tempo fixe, 16 positions par mesure 4/4, indices depuis zéro, borne de fin exclue. Pour des triolets, du swing, des arrêts ou un tempo variable, pars des temps réels exportés pour les claps et refais l’analyse aux subdivisions pertinentes. Un calage des croches correct ne garantit rien sur le choix des frappes.

Pour vérifier un regroupement ternaire de noires à tempo fixe, essaie `--beats-per-bar 3`. Avec le premier accord de Retrospective Kyoto à 0,579401 s et 117 BPM, le groupe 74 commence à 114,426 s. `--zero` indique ici l’origine de la phrase, deux temps après le temps zéro du simfile. Les exemples `74:0` à `74:11` parcourent cette cellule de douze positions. Si des pas précèdent la première cellule, fais remonter l’origine d’un nombre entier de cellules pour les inclure. Le script refuse les rangées hors grille.

## Isoler les voix qui se masquent

Sur Mac Apple Silicon, [Demucs MLX](https://github.com/ssmall256/demucs-mlx) permet de séparer localement batterie, basse, voix et reste du mix. La première utilisation télécharge le modèle. Un WAV décodé depuis le début conserve la référence temporelle du MP3. Un autre séparateur compatible avec ces quatre WAV alignés convient également.

```bash
ffmpeg -v error -nostdin -n -i "$audio" -vn -ar 44100 -ac 2 -c:a pcm_f32le "$W/source.wav"
uv run --with demucs-mlx==1.6.1 demucs-mlx -n htdemucs --seed 42 --shifts 1 -o "$W/stems" "$W/source.wav"
stems="$W/stems/source"
uv run "$S/scripts/groove.py" "$audio" --bpm "$bpm" --zero "$zero" --stems "$stems" --start 20 --stop 32
```

- Le script vérifie la longueur et compare la somme des pistes au mix sur une demi-seconde forte de chaque tiers audible. Une amorce silencieuse ou un fondu très faible ne donne pas une phase fiable. Si un tiers est entièrement silencieux, contrôle séparément la reprise. Les pistes restent des estimations. Une voix faible peut contenir du synthé. Contrôle les passages douteux sur l’original et dans la différence stéréo.
- `low rise` compare l’énergie en 32–170 Hz de part et d’autre de chaque position. Sur la basse isolée, un niveau élevé pendant deux cases avec une seule montée suggère une note tenue. Dans le mix, le kick peut aussi provoquer cette montée.
- Les autres colonnes chiffrées mesurent la nouveauté spectrale, avec une comparaison au maximum local en fréquence du spectre précédent, inspirée de [SuperFlux](https://github.com/CPJKU/SuperFlux). Chaque colonne est normalisée séparément sur le morceau. Compare les positions et la dynamique au sein d’une colonne. Deux valeurs identiques entre instruments ne traduisent pas un poids égal.
- Pour la mélodie, compare les pics et les harmoniques de `other.wav` et `vocals.wav` sur les subdivisions qui portent la phrase. Teste des hauteurs candidates sur plusieurs répétitions. [Basic Pitch](https://github.com/spotify/basic-pitch) peut fournir un second avis sur une voix isolée. Dans un environnement où il est installé, `from basic_pitch.inference import predict` puis `_, _, events = predict(path, minimum_note_length=66)` donne début, fin, hauteur MIDI, amplitude et inflexions. Fusionne les fragments d’un son tenu. Vérifie les octaves, les groupes irréguliers et les bifurcations de la mélodie dans le spectre. Les accords denses peuvent générer beaucoup de fausses notes.

Pour reproduire l’essai Basic Pitch sur ce Mac avec Python 3.12 et le modèle ONNX fourni, tu peux garder les dépendances dans un environnement temporaire. Cette option évite d’installer les autres moteurs d’inférence sur la machine.

```bash
uv venv --python 3.12 "$W/pitch-env"
py="$W/pitch-env/bin/python"
uv pip install --python "$py" --no-deps basic-pitch==0.4.0
uv pip install --python "$py" librosa mir-eval pretty-midi 'resampy>=0.2.2,<0.4.3' scikit-learn typing-extensions onnxruntime 'setuptools<82'
"$py" - "$stems/vocals.wav" <<'PYTHON'
import sys
from basic_pitch.inference import predict
from pretty_midi import note_number_to_name
_, _, events = predict(sys.argv[1], minimum_note_length=66)
for start, end, pitch, strength, _ in sorted(events):
    print(round(start, 3), round(end, 3), note_number_to_name(pitch), round(strength, 2))
PYTHON
```

## Caler une phrase chantée et sa réponse

Sur la voix isolée, repère le départ de la syllabe, la voyelle et son extinction. Regroupe la consonne et la voyelle en un seul geste si elles forment une seule articulation. Une tenue peut passer la barre de mesure. Compare les canaux et cherche une copie retardée des mêmes harmoniques à un intervalle musical stable. Dans Next to You, le do aigu ressort à nouveau 652 ms plus tard et masque en partie le départ de la réponse grave. Laisse les doigts libres pour cette réponse. Vérifie ces choix dans le mix et sur la reprise. Si la voix anticipe ou retarde la grille de façon audible, utilise une subdivision plus fine dans les mesures concernées, sans déplacer le tempo global.

Quand une montée reste calme, essaie de jouer les changements d’accords en doubles tenues espacées et de laisser la voix passer entre eux. Repère le moment où le roulement de batterie devient réellement le premier plan avant de déclencher le stream. En review, compare les instants, les touches et les fins de maintien des passages déjà validés pour éviter de les modifier par inadvertance.

## Repérer les motifs de batterie

Choisis des exemples clairs dans le morceau. Pour un kit électronique qui répète les mêmes samples, cherche leur forme d’onde par corrélation normalisée, avec une petite tolérance temporelle. `--kick`, `--clap`, `--hat` indiquent les bandes de recherche. Chaque exemple est une paire `mesure:position`. Plusieurs exemples alignés séparent ce qu’ils ont en commun. Le seuil final après `@` est facultatif. Les valeurs de cet exemple sont calibrées sur le premier drop de Next to You.

```bash
uv run "$S/scripts/groove.py" "$audio" --bpm "$bpm" --zero "$zero" --stems "$stems" \
  --kick 28:0,28:4,28:8,28:12@.93 --clap 28:4,28:12@.69 --hat 28:2,28:6,28:10,28:14@.36
```

Contrôle les détections sur une reprise éloignée et une section où le son disparaît. Compare aussi au flux et aux niveaux. Un roulement plus faible peut partager le grave du kick. Les charlestons tolèrent moins bien un déphasage. Ajuste exemples et seuils ou écarte la détection si les témoins échouent. Pour une batterie acoustique changeante, privilégie les attaques sur la piste isolée. Les empreintes servent à poser des hypothèses, jamais à remplir automatiquement les cases.

## Relire la partition réellement jouée

Sépare le choix des instants de frappe de celui des touches, comme le font les deux étapes de [Dance Dance Convolution](https://arxiv.org/abs/1703.06891). Fais varier le poids par les accords, les tenues et l’espace autour d’un accent. Vérifie que les changements d’intensité restent perceptibles même sans regarder les colonnes. Les [ressources de l’International Timing Collective](https://itc.dance/simfile-creation-resources/) abordent le phrasé et la superposition des instruments.

```bash
node --import tsx "$S/scripts/check-chart.mjs" "$simfile" --rows --difficulty Hard > "$W/rows.json"
uv run "$S/scripts/groove.py" "$audio" --bpm "$bpm" --zero "$zero" --rows "$W/rows.json" \
  --stems "$stems" --kick 28:0,28:4,28:8,28:12@.93 --start 68 --stop 76
python3 "$S/scripts/claps.py" "$W/rows.json" "$W/solo.wav" --start 124 --duration 9 --solo
python3 "$S/scripts/claps.py" "$W/rows.json" "$W/mix.wav" --start 124 --duration 9
node --import tsx "$S/scripts/check-chart.mjs" "$simfile"
```

Sans pistes séparées, retire `--stems` et recale ou retire les exemples. Choisis la difficulté réelle. Le mode `--rows` exporte les instants du moteur en secondes, en regroupant les appuis simultanés et en ignorant les fins de maintien et les mines. Le mode normal effectue les tests du juge. Les claps font ressortir les accords. Compare une mesure avant et après chaque transition, en solo puis dans le mix. Les extraits WAV ne sont jamais écrasés.

Lis `x` comme frappe simple et `X` comme accord dans la colonne des pas. Le rapport indique les appuis puis les touches sur chaque demi-mesure. Le premier renseigne sur le rythme, le second sur la densité. Inspecte les longues séries et les motifs d’un temps répétés, puis vérifie les changements de main et les doigts immobilisés. Une note sautée peut être volontaire si une autre voix est au premier plan. Fais la différence entre une accentuation délibérée et un oubli. À la révision, valide chaque correction sur le passage signalé et ses reprises.

## Comparer avec une chart de pack

Pars de la révision terminée. Identifie le morceau et le crédit de la référence si le fichier l’indique. Une attribution par nom de dossier est incertaine. Choisis un niveau comparable ou le plus proche disponible et relève la différence de style, le support et les modificateurs éventuels. Sur le même enregistrement, les temps audio restent comparables même si les deux fichiers numérotent les mesures différemment.

```bash
node --import tsx "$S/scripts/compare-charts.mjs" "$simfile" "$reference" --reference Medium --window 8
node --import tsx "$S/scripts/compare-charts.mjs" "$simfile" "$reference" --reference Medium --from 119.05 --to 134.97
```

- Les deux chemins pointent vers des simfiles avec leur audio à côté. Les fichiers audio doivent avoir le même SHA-256. L’outil lit les notes écrites, avant les options de jeu. Indique `--candidate Hard` ou `--reference Challenge` pour les fichiers à plusieurs difficultés. Les intervalles de ce rapport sont en secondes, fin exclue.
- Contrôle la phase de chaque chart sur les transitoires à plusieurs endroits. Par défaut `shared` associe les frappes dans l’ordre une seule fois chacune à ±35 ms. Ajuste `--tolerance-ms` en fonction de la grille et des écarts mesurés. Reste si possible sous la moitié du plus petit intervalle joué. Un décalage de phase constant vérifié au son peut justifier `--shift-reference-ms -30` pour avancer une référence tardive de 30 ms dans le rapport. Déclare-le. Ne cherche pas à maximiser le recouvrement. Les liens de jeu conservent le timing de chaque fichier.
- Compare `attacks` (instants), `keys` (flèches), `chords` (au moins deux), `largeChords` (au moins trois) et `sharedChords` (accord des deux côtés au même instant). Les mines et les fins de tenue ne sont pas des frappes. `holds` compte les touches tenues, `pairs` les paires aux deux extrémités communes, `rolls` les notes à réactiver. `longestRun` mesure une suite dont les intervalles restent sous 150 ms. `longestGapMs` mesure le plus grand écart entre attaques, même si les mains tiennent des touches. Les fenêtres découpent les séries. Relis une phrase entière et les relâchements avant de conclure.
- Exemple de respiration dans Aci-L entre 23,7 et 35,5 s. La Hard 13 du pack espace les départs pendant que l’arpège continue. La soustraction de l’arpège de l’intro, après alignement et ajustement du gain, révèle une nappe stéréo qui change à la mesure. La révision joue deux appuis doubles puis rend le motif à la main libre. Cherche aussi l’inverse, un silence de la référence pendant une voix distincte que le joueur aimerait jouer.
- Exemple de poids dans My Console vers 18,5 s. Entendre la même succession d’attaques n’oblige pas à doubler chaque contretemps. Essaie de jouer le charleston seul pour faire ressortir la note anticipée du synthé. Vérifie le changement à chaque reprise. Pour une chart d’endurance telle que Don't Stop, les longues séries de pas simples répondent à un autre objectif physique. Un écart de style appelle une comparaison jouable, jamais un classement par pourcentage.

Si les notes vocales ont été décalées à la main sur une grille plus fine, `groove.py` peut légitimement refuser le fichier. Exporte les instants du moteur et vérifie la voix dans le signal à ces instants. Pour examiner uniquement les mesures régulières, filtre les rangées JSON à ces mesures en conservant les temps audio absolus et le chemin `audio`. Le script accepte une copie identique de la piste et rejette une autre version.

Pour tester les outils depuis StepMania99 après modification du skill, lance `node --test "$S/tests/compare.test.mjs"` et `uv run --no-project --with scipy python -m unittest discover -s "$S/tests"`.
