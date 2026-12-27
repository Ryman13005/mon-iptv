// Copies the packaged Windows app to its final folder.
// electron-builder writes resources into the executable, which gives it an
// unknown hash that Smart App Control refuses. The untouched Electron binary is
// used instead: same program, known hash, only the file name differs.
// Usage: node tools/packaging/assemble-windows-app.mjs <folder>
import { copyFileSync, cpSync, existsSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

const source = resolve('dist/packages/win-unpacked');
const target = resolve(process.argv[2] ?? '../Mon IPTV');
const executable = join(target, 'Mon IPTV.exe');
const skipped = ['default_app.asar', 'electron.exe', 'Mon IPTV.exe'];

if (!existsSync(join(source, 'resources', 'app.asar'))) {
    throw new Error(`No packaged app in ${source}. Run the package target.`);
}
cpSync(source, target, {
    recursive: true,
    filter: (file) => !skipped.includes(basename(file)),
});
copyFileSync(resolve('node_modules/electron/dist/electron.exe'), executable);
// Used by the desktop shortcut, since the executable has no custom icon.
copyFileSync(
    resolve('apps/web/src/assets/icons/favicon.ico'),
    join(target, 'mon-iptv.ico')
);
cpSync(resolve('licences'), join(target, 'resources', 'licences'), {
    recursive: true,
});
console.log(`Ready: ${executable}`);
