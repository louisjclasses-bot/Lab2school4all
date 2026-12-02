# Recette de construction du bundle Excalidraw

Le bundle de `vendor/excalidraw/` se reconstruit **hors du depot de l'outil** (ici dans un dossier voisin `../spike-build/`). Aucun outil de build n'est requis pour lancer SD : seul le resultat est versionne.

## Prerequis
- Node.js 24.23.0 (archive officielle `node-v24.23.0-darwin-arm64.tar.gz`, SHA-256 `fceeebf57c1f4f18aa6aa92114e60e3a55fa8a31210fffac52a2886b24a957c6`), npm 11.21.3.
- Acces au registre npm pour `npm ci` (les paquets sont verifies par les empreintes d'integrite du `package-lock.json`).

## Etapes
```bash
mkdir ../spike-build/build && cp -R vendor/excalidraw/recette/. ../spike-build/build/ && cd ../spike-build/build
npm ci                                  # installe les versions exactes du package-lock.json
sh build.sh out                         # esbuild (CLI, sans plugin) : out/excalidraw.js, excalidraw.css, chunks/, assets/, meta.json
node assemble.mjs out ../vendor-check   # copie, retire langues et polices inutiles, remplace Liberation Sans, ecrit NOTICES_TIERS.txt et SHA256SUMS.txt
```
Variante avec Mermaid et KaTeX (pour comparer les poids) : `sh build.sh out-full avec-mermaid`.

## Fichiers
| Fichier | Role |
| :--- | :--- |
| `package.json`, `package-lock.json` | versions epinglees : excalidraw 0.18.1, react et react-dom 19.3.1, esbuild 0.28.2 |
| `src/entry.js` | fichier d'entree : expose `window.SDExcalidraw` (React, createRoot et l'API d'Excalidraw) et charge le CSS |
| `src/mermaid-stub.js` | remplace `@excalidraw/mermaid-to-excalidraw` (option `--alias` d'esbuild) |
| `build.sh` | commande esbuild exacte (modules ES, decoupage en chunks, minification, cible es2022) |
| `assemble.mjs` | assemblage et ecriture des notices et des empreintes |
| `AUDIT_NPM.txt` | resultat de `npm audit` et analyse des appels a `nanoid` |
| `polices/` | Arimo 1.341 (OFL, sans nom reserve) qui remplace le Liberation Sans 1.05 livre par Excalidraw, avec sa provenance et la commande de transformation |
| `licences/` | textes de licence copies dans `vendor/excalidraw/licences/` par `assemble.mjs` (dont `tiers/` : textes amont des 41 paquets qui ne livrent pas le leur) |

## Verification faite le 1er decembre 2026
Reconstruction depuis zero dans un dossier vierge (`npm ci`, `build.sh`, `assemble.mjs`), refaite apres le remplacement de la police et l'ajout des textes de licence : les **44 empreintes SHA-256** produites par `assemble.mjs` sont **identiques** a celles du dossier versionne. Non verifie : une reconstruction sous Windows ou Linux (binaire esbuild different).
