# Mon IPTV

<p align="center">
  <img src="./apps/web/src/assets/icons/favicon.256x256.png" width="96" height="96" alt="Icône Mon IPTV" />
</p>

Lecteur IPTV gratuit pour Windows, en français, sans publicité.

> [!IMPORTANT]
> Mon IPTV est un **lecteur** : il ne fournit ni chaînes, ni playlists, ni abonnement.
> Utilisez uniquement des sources auxquelles vous avez légalement accès.

## Fonctions

- Sources Xtream Codes, M3U (fichier ou adresse) et portails Stalker, plusieurs à la fois
- TV en direct, films, séries, guide des programmes et replay
- Reprise de lecture, épisode suivant automatique, bouton « Passer l'intro »
- Enregistrement du direct et téléchargement hors ligne
- Favoris, récents, recherche, code parental

## Télécharger

[Dernière version pour Windows 64 bits](https://github.com/Ryman13005/mon-iptv/releases/latest) :
téléchargez le zip, extrayez tout le dossier, puis ouvrez `Mon IPTV.exe`.

L'app n'est pas signée : Windows peut afficher un avertissement ou la bloquer.
Il n'y a pas de mise à jour automatique.

## Lancer le projet

Il faut Node.js 24 et pnpm 10.33.0 (fourni par Corepack).

```sh
corepack pnpm install
corepack pnpm run serve:backend
```

Le moteur vidéo mpv n'est pas inclus dans le code, seulement dans le zip.
Ses licences et ses sources : [licences](licences/LECTEUR-VIDEO.md).

## Crédits et licence

Mon IPTV est une version modifiée d'[IPTVnator](https://github.com/4gray/iptvnator)
0.26.0, créé par 4gray et ses contributeurs. Ce projet est indépendant : il
n'est ni affilié à IPTVnator, ni soutenu par ses auteurs. La documentation du
dossier `docs` vient du projet d'origine.

Licence [MIT](LICENSE.md), avec la mention de copyright d'origine conservée.
