# Rushes

Montage vidéo vertical pour Windows. Libre, local, sans compte.

**Rushes** est un éditeur de bureau open source pour les vidéos courtes destinées à
Instagram, TikTok, YouTube Shorts ou Reels. Il fait volontairement peu de choses,
mais il les fait bien : **découper**, **ordonner**, **cadrer** et **exporter** en
vertical jusqu'en 4K.

![Interface de Rushes](docs/screenshot.png)

## Pourquoi

Edits, l'application de montage d'Instagram, existe sur iOS, Android et macOS —
mais pas sur Windows, et Instagram a confirmé qu'il n'y a pas de version PC.
Rushes comble ce trou avec les moyens du bord : Electron pour la fenêtre, FFmpeg
pour l'encodage, et rien d'autre.

## Ce que fait la v0.1

- Import par boîte de dialogue ou glisser-déposer (mp4, mov, mkv, webm, avi, mts…)
- Sonde chaque fichier avec `ffprobe` (durée, définition, images/s, piste audio)
- Coupe début / fin par plan, avec aperçu qui boucle sur le fragment retenu
- Réordonnancement des plans par glisser-déposer ou flèches, duplication, suppression
- Formats d'export 9:16, 4:5, 1:1 et 16:9, en 1080p ou 4K
- Cadrage automatique « cover » : chaque source est mise à l'échelle puis recadrée
  au centre pour remplir le cadre, sans bandes noires
- Normalisation du débit, du format audio (48 kHz stéréo) et de la cadence, donc
  des sources hétérogènes se collent proprement
- Si un plan est muet, une piste silencieuse est générée pour que la concaténation tienne
- Export H.264 + AAC, `+faststart`, progression en temps réel, MP4 sans filigrane
- Projet sauvegardé automatiquement : on retrouve ses plans au redémarrage

## Ce qu'elle ne fait pas (encore)

Pas de sous-titres automatiques, pas de musique, pas de transitions ni d'effets,
pas de retouche colorimétrique, pas de texte incrusté. Voir [ROADMAP.md](ROADMAP.md).

## Installer

Pas envie de compiler ? Un installeur Windows est publié dans
[Releases](https://github.com/chicotomerveille-bot/rushes/releases). Il s'installe
pour l'utilisateur courant, sans droits administrateur, et se désinstalle depuis
« Applications et fonctionnalités ».

## Prérequis

- Windows 10/11
- [Node.js](https://nodejs.org/) 20 ou plus récent
- **FFmpeg** accessible dans le `PATH` (`ffmpeg -version` doit répondre).
  Sous Windows : `winget install Gyan.FFmpeg`, ou télécharger un build sur
  [gyan.dev](https://www.gyan.dev/ffmpeg/builds/) et ajouter le dossier `bin` au `PATH`.
  Si `ffprobe` n'est pas à côté de `ffmpeg`, certaines métadonnées seront manquantes.

Rushes ne touche pas à votre installation système : en mode développement, tout
reste dans le dossier du projet, et les préférences dans `%APPDATA%\rushes`.
FFmpeg est le seul outil externe, et il est simplement détecté, jamais installé.

## Lancer

```powershell
npm install
npm start
```

## Tests

```powershell
npm test          # tests du moteur d'export (génère de vraies vidéos avec ffmpeg)
npm run smoke     # lance la vraie fenêtre Electron, la pilote, capture des écrans
```

Le smoke test écrit ses captures dans `test/tmp/`. Il nécessite Playwright, déjà
présent en dépendance de développement.

## Architecture

```
electron/
  main.js       fenêtre, IPC, boîtes de dialogue, gestion des miniatures
  preload.js    pont contextIsolation : window.api
  ffmpeg.js     détection de ffmpeg / ffprobe (PATH, dossier vendor, RUSHES_FFMPEG_DIR)
  media.js      sonde ffprobe + extraction d'une vignette
  exporter.js   construction du graphe de filtres et lancement de l'encodage
src/
  index.html    structure de l'interface
  styles.css    thème sombre
  store.js      état du projet, persistance localStorage, invariants de découpe
  ui.js         rendu DOM et câblage des contrôles
  app.js        démarrage, aperçu <video>, import, export
test/
  exporter.test.js  tests du moteur, sur des médias générés à la volée
scripts/
  smoke.mjs         test d'interface réel via Playwright
```

Choix assumés : pas de bundler, pas de framework, pas de TypeScript. Trois fichiers
de script classiques dans le rendu, un processus principal en CommonJS. Le build ne
peut pas casser.

## Contribuer

Les idées et les rapports de bug sont bienvenus. Avant une grosse contribution,
ouvrez une issue pour qu'on cadre le besoin. `npm test` et `npm run smoke` doivent
passer.

L'intégration continue Windows + FFmpeg est prête dans [`docs/ci.yml`](docs/ci.yml) :
il suffit de la déplacer dans `.github/workflows/` une fois le scope `workflow`
accordé au token GitHub (`gh auth refresh -h github.com -s workflow`).

## Licence

MIT — voir [LICENSE](LICENSE).
