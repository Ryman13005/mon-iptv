import {
    app,
    BrowserWindow,
    ipcMain,
    Menu,
    type MenuItemConstructorOptions,
} from 'electron';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    APP_MENU_ACTION,
    APP_MENU_OPEN,
    Language,
    normalizeAppLanguage,
    type ElectronBridgeAppMenuAction,
} from '@iptvnator/shared/interfaces';

type MenuRole = NonNullable<MenuItemConstructorOptions['role']>;

interface MenuLabels {
    settings: string;
    /** Electron only translates its role labels on macOS. */
    roles?: Partial<Record<MenuRole, string>>;
}

const FRENCH_ROLE_LABELS: Partial<Record<MenuRole, string>> = {
    fileMenu: 'Fichier',
    editMenu: 'Édition',
    undo: 'Annuler',
    redo: 'Rétablir',
    cut: 'Couper',
    copy: 'Copier',
    paste: 'Coller',
    selectAll: 'Tout sélectionner',
    viewMenu: 'Affichage',
    toggleDevTools: 'Outils de développement',
    resetZoom: 'Taille normale',
    zoomIn: 'Agrandir',
    zoomOut: 'Réduire',
    togglefullscreen: 'Plein écran',
    windowMenu: 'Fenêtre',
};

export function readMenuLabels(directory: string, locale: string): MenuLabels {
    try {
        const code = locale.toLowerCase().replace('_', '-');
        const language = normalizeAppLanguage(
            code === 'zh-tw' || code === 'zh-hk'
                ? 'zhtw'
                : code.startsWith('pt')
                  ? code
                  : code.split('-')[0] === 'be'
                    ? 'by'
                    : code.split('-')[0]
        );
        const strings = JSON.parse(
            readFileSync(join(directory, `${language}.json`), 'utf8')
        );
        if (typeof strings.SETTINGS?.TITLE === 'string') {
            return {
                settings: `${strings.SETTINGS.TITLE}…`,
                ...(language === Language.FRENCH
                    ? { roles: FRENCH_ROLE_LABELS }
                    : {}),
            };
        }
    } catch {
        /* The native menu must remain usable if language assets are missing. */
    }
    return { settings: 'Settings…' };
}

export function applicationMenuTemplate(
    platform: NodeJS.Platform,
    dispatch: (action: ElectronBridgeAppMenuAction) => void,
    labels: MenuLabels
): MenuItemConstructorOptions[] {
    const settings: MenuItemConstructorOptions = {
        id: 'app-settings',
        label: labels.settings,
        accelerator: 'CommandOrControl+,',
        click: () => dispatch('settings'),
    };
    // This build has no update feed, so no update entry is offered.
    const role = (
        name: MenuRole,
        options: MenuItemConstructorOptions = {}
    ): MenuItemConstructorOptions => ({
        role: name,
        ...(labels.roles?.[name] ? { label: labels.roles[name] } : {}),
        ...options,
    });
    const mac = platform === 'darwin';
    return [
        ...(mac
            ? [
                  {
                      label: 'Mon IPTV',
                      submenu: [
                          { role: 'about' },
                          { type: 'separator' },
                          settings,
                          { type: 'separator' },
                          { role: 'services' },
                          { type: 'separator' },
                          { role: 'hide' },
                          { role: 'hideOthers' },
                          { role: 'unhide' },
                          { type: 'separator' },
                          { role: 'quit' },
                      ],
                  } as MenuItemConstructorOptions,
              ]
            : []),
        role('fileMenu'),
        role('editMenu', {
            submenu: [
                role('undo'),
                role('redo'),
                { type: 'separator' },
                role('cut'),
                role('copy'),
                role('paste'),
                role('selectAll'),
                ...(!mac
                    ? ([
                          { type: 'separator' },
                          settings,
                      ] as MenuItemConstructorOptions[])
                    : []),
            ],
        }),
        role('viewMenu', {
            // Reload roles install native Cmd/Ctrl+R accelerators, which
            // conflict with the workspace's Recent shortcut on Windows/Linux.
            submenu: [
                role('toggleDevTools'),
                { type: 'separator' },
                role('resetZoom'),
                role('zoomIn'),
                role('zoomOut'),
                { type: 'separator' },
                role('togglefullscreen', { registerAccelerator: mac }),
            ],
        }),
        role('windowMenu'),
    ];
}

let pendingWindowAction: ElectronBridgeAppMenuAction | null = null;

export function installApplicationMenu(window: BrowserWindow): void {
    const directory = app.isPackaged
        ? join(app.getAppPath(), 'web/assets/i18n')
        : join(process.cwd(), 'apps/web/src/assets/i18n');
    let pending = pendingWindowAction;
    pendingWindowAction = null;
    const send = (action: ElectronBridgeAppMenuAction) => {
        if (window.isDestroyed()) return;
        window.show();
        window.focus();
        window.webContents.send(APP_MENU_ACTION, action);
    };
    window.webContents.on('did-finish-load', () => {
        if (pending) {
            const action = pending;
            pending = null;
            send(action);
        }
    });
    const template = applicationMenuTemplate(
        process.platform,
        (action) => {
            if (window.isDestroyed()) {
                pendingWindowAction = action;
                app.emit('activate');
                return;
            }
            if (
                !window.webContents.getURL() ||
                window.webContents.isLoadingMainFrame()
            )
                pending = action;
            else send(action);
        },
        readMenuLabels(directory, app.getLocale())
    );
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// Frameless Windows/Linux windows do not display a native menu bar. Their
// caption menu button opens this same native menu without renderer payloads.
ipcMain.handle(APP_MENU_OPEN, (event) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (window && !window.isDestroyed()) {
        Menu.getApplicationMenu()?.popup({ window });
    }
});
