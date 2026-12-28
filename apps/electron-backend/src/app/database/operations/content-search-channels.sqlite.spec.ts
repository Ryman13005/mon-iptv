import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * Runs the in-source search against real SQLite with far more films than
 * channels, the way large providers ship their catalogs.
 */
it.each([
    ['title index', '0'],
    ['content scan', '1'],
])(
    'lists every matching channel ahead of films (%s)',
    (_name, disableFts) => {
        const url = (path: string) =>
            JSON.stringify(pathToFileURL(resolve(process.cwd(), path)).href);
        const script = `
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import('@iptvnator/shared/database/schema');
        const { __databaseConnectionTestHooks: hooks } = await import(${url('libs/shared/database/src/lib/connection.ts')});
        const fts = await import(${url('libs/shared/database/src/lib/content-title-fts.ts')});
        const { setAppState } = await import(${url('apps/electron-backend/src/app/database/operations/playlist.operations.ts')});
        const { searchContent } = await import(${url('apps/electron-backend/src/app/database/operations/content.operations.ts')});
        const sqlite = new Database(':memory:');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements]) {
            try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        sqlite.exec(fts.contentTitleFtsStatement(true));
        for (const statement of fts.CONTENT_TITLE_FTS_TRIGGER_STATEMENTS) sqlite.exec(statement);
        const db = drizzle(sqlite, { schema });
        await setAppState(db, fts.CONTENT_TITLE_FTS_MIGRATION_KEY, 'done');
        db.insert(schema.playlists).values({ id: 'p', name: 'P', type: 'xtream' }).run();
        db.insert(schema.categories).values([
            { id: 1, playlistId: 'p', xtreamId: 1, name: 'Live', type: 'live' },
            { id: 2, playlistId: 'p', xtreamId: 2, name: 'Films', type: 'movies' },
        ]).run();
        let id = 0;
        const add = (type, titles) => {
            for (const title of titles) {
                id += 1;
                db.insert(schema.content).values({ id, categoryId: type === 'live' ? 1 : 2, xtreamId: id, title, type }).run();
            }
        };
        add('movie', Array.from({ length: 400 }, (_, i) => 'Canal ' + i));
        add('live', Array.from({ length: 300 }, (_, i) => '|FR| CANAL+ EVENT ' + i));
        add('live', ['|FR| CANAL+FOOT', '|FR| CANAL+ FOOT \\u1d41\\u1d34\\u1d30', '|FR| CANAL FOOT \\u1d34\\u1d30', '|FR| CANAL+FOOT \\u029c\\u1d05']);
        const types = ['live', 'movie', 'series'];
        const search = (term) => searchContent(db, 'p', term, types);
        const canal = await search('canal');
        console.log(JSON.stringify({
            channels: canal.filter((row) => row.type === 'live').length,
            films: canal.filter((row) => row.type === 'movie').length,
            foot: (await search('Canal + foot')).length,
            uhd: (await search('canal foot uhd')).length,
            hd: (await search('canal foot hd')).length,
        }));
    `;
        const result = JSON.parse(
            execFileSync(
                createRequire(__filename)('electron'),
                ['--import', 'tsx', '--eval', script],
                {
                    cwd: process.cwd(),
                    encoding: 'utf8',
                    env: {
                        ...process.env,
                        ELECTRON_RUN_AS_NODE: '1',
                        IPTVNATOR_DISABLE_PLAYLIST_FTS_SEARCH: disableFts,
                        TSX_TSCONFIG_PATH: resolve(
                            process.cwd(),
                            'tsconfig.base.json'
                        ),
                    },
                }
            )
        );

        expect(result).toEqual({
            channels: 304,
            films: 400,
            foot: 4,
            uhd: 1,
            hd: 3,
        });
    },
    60_000
);
