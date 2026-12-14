# Roadmap

Rushes avance par petits pas. Chaque ligne est un objectif utilisable en soi, pas
une case à cocher décorative.

## v0.2 — le montage devient confortable

- [ ] Réordonner visuellement les plans sur une vraie timeline horizontale
- [ ] Lecture continue de toute la séquence (pas seulement du plan sélectionné)
- [ ] Zoom du cadre : `cover` (remplir) ou `contain` (bandes noires), décalage vertical
- [ ] Raccourcis clavier : `J/K/L`, couper au playhead (`C`), annuler (`Ctrl+Z`)
- [ ] Import par lot avec barre de progression (les gros fichiers bloquent l'UI)

## v0.3 — sous-titres

- [ ] Transcription locale avec Whisper (ONNX, sans cloud, modèle téléchargé au premier usage)
- [ ] Édition des sous-titres ligne par ligne sur la timeline
- [ ] Styles : gras avec contour, boîte, position haute/basse
- [ ] Burn-in au rendu, ou fichier `.srt` exporté à part

## v0.4 — son et rythme

- [ ] Piste musicale séparée, calage automatique des coupes sur le tempo
- [ ] Normalisation du volume (bruit, `loudnorm`)
- [ ] Fondu audio en entrée/sortie par plan

## v0.5 — diffusion

- [ ] Export direct vers Instagram / TikTok si leurs API le permettent
- [ ] Modèles d'export : 1080x1920, 2160x3840, et vignette de couverture
- [ ] File d'attente d'exports, sans bloquer l'interface

## Plus tard

- [ ] Effets et transitions (dissolve, zoom punch, glitch)
- [ ] Texte incrusté et animations de titre
- [ ] Projets multiples avec pellicule de médias partagée
- [ ] Installeur signé, mise à jour automatique
- [ ] Thème clair

## Hors périmètre

- Compte en ligne, synchronisation cloud, télémétrie
- Montage multi-piste façon Premiere ou DaVinci : Rushes reste un outil de coupe
- Formats propriétaires exotiques au-delà de ce que FFmpeg gère nativement
