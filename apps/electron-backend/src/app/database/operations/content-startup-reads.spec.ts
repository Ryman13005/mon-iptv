import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

it('answers the startup reads without going through the whole catalog', () => {
    const url = (name: string) => pathToFileURL(resolve(__dirname, name)).href;
    const connection = pathToFileURL(
        resolve(process.cwd(), 'libs/shared/database/src/lib/connection.ts')
    ).href;
    const script = `
        const { default: Database } = await import('better-sqlite3');
        const { drizzle } = await import('drizzle-orm/better-sqlite3');
        const schema = await import('@iptvnator/shared/database/schema');
        const { __databaseConnectionTestHooks: hooks } = await import(${JSON.stringify(connection)});
        const { upsertAppPlaylist } = await import(${JSON.stringify(url('playlist.operations.ts'))});
        const { getGlobalRecentlyAdded, hasContent } = await import(${JSON.stringify(url('content.operations.ts'))});
        const sqlite = new Database(':memory:');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements, ...hooks.indexMigrationStatements]) {
            try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        let queries = [];
        const db = drizzle(sqlite, { schema, logger: { logQuery: (text, values) => queries.push([text, values]) } });
        for (const _id of ['p', 'q', 'empty']) await upsertAppPlaylist(db, { _id, title: _id, serverUrl: 'https://example.invalid', username: 'synthetic', password: 'synthetic' });
        sqlite.prepare("update playlists set type = 'stalker' where id = 'q'").run();
        db.insert(schema.categories).values([
            { id: 1, playlistId: 'p', xtreamId: 1, name: 'A', type: 'movies' },
            { id: 2, playlistId: 'q', xtreamId: 1, name: 'Other kind of source', type: 'movies' },
        ]).run();
        db.insert(schema.content).values(Array.from({ length: 400 }, (_, i) => ({
            id: i + 1, categoryId: (i % 2) + 1, xtreamId: i + 1, title: 'Movie ' + i, type: 'movie', added: String(1700000000 + i),
        }))).run();
        sqlite.exec('analyze');
        queries = [];
        const recent = await getGlobalRecentlyAdded(db, 'vod', 3, 'xtream');
        const plans = queries.map(([text, values]) => sqlite.prepare('explain query plan ' + text).all(...values).map((row) => row.detail).join('; '));
        console.log(JSON.stringify({
            recent: recent.map((row) => row.id),
            sorts: plans.some((plan) => plan.includes('USE TEMP B-TREE FOR ORDER BY')),
            has: [await hasContent(db, 'p', 'movie'), await hasContent(db, 'p', 'series'), await hasContent(db, 'empty', 'movie')],
        }));
        sqlite.close();
    `;
    const output = execFileSync(
        createRequire(__filename)('electron'),
        ['--import', 'tsx', '--eval', script],
        {
            cwd: process.cwd(),
            encoding: 'utf8',
            env: {
                ...process.env,
                ELECTRON_RUN_AS_NODE: '1',
                TSX_TSCONFIG_PATH: resolve(process.cwd(), 'tsconfig.base.json'),
            },
        }
    );
    expect(JSON.parse(output)).toEqual({
        recent: [399, 397, 395],
        sorts: false,
        has: [true, false, false],
    });
}, 30_000);
