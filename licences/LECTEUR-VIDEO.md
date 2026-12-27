# Lecteur vidéo inclus dans l'app Windows

`libmpv-2.dll` est la bibliothèque du lecteur mpv, fournie sans modification.
Elle contient FFmpeg. Elle est chargée comme un fichier séparé : vous pouvez la
remplacer par votre propre version compatible dans
`resources/app.asar.unpacked/electron-backend/native/`, où elle est présente
deux fois (à la racine et dans `lib`).

| Composant | Licence annoncée par le fournisseur | Code source |
| --- | --- | --- |
| mpv | LGPL 2.1 ou ultérieure | https://github.com/mpv-player/mpv/tree/afd386480c27e8556e9fdef503a9ca82ab754d4f |
| FFmpeg | LGPL 3 | https://github.com/FFmpeg/FFmpeg/tree/840e827cc |

- Fichier d'origine : https://github.com/zhongfly/mpv-winbuild/releases/tag/2026-12-09-afd386480c
  (`mpv-dev-lgpl-x86_64-20261209-git-afd386480c.7z`)
- Scripts de fabrication : https://github.com/zhongfly/mpv-winbuild
- Journal de fabrication : https://github.com/zhongfly/mpv-winbuild/actions/runs/48297290311

Le fournisseur ne garantit pas la licence de chacune des bibliothèques
intégrées, et ce projet ne l'a pas vérifiée séparément.

Textes complets : `lgpl-2.1.txt`, `lgpl-3.0.txt`, `gpl-3.0.txt` (la LGPL 3
s'appuie sur la GPL 3).
