import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

it('pages through the movies in the order of the full read, undated rows included', () => {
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
        const { getContent } = await import(${JSON.stringify(url('content.operations.ts'))});
        const { getContentPage } = await import(${JSON.stringify(url('content-page.operations.ts'))});
        const { setParentalLockActive } = await import(${JSON.stringify(url('../parental-lock-state.ts'))});
        const sqlite = new Database(':memory:');
        sqlite.pragma('foreign_keys = ON');
        for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements]) {
            try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
        }
        const db = drizzle(sqlite, { schema });
        for (const _id of ['p', 'q']) await upsertAppPlaylist(db, { _id, title: _id, serverUrl: 'https://example.invalid', username: 'synthetic', password: 'synthetic' });
        db.insert(schema.categories).values([
            { id: 1, playlistId: 'p', xtreamId: 1, name: 'A', type: 'movies' },
            { id: 2, playlistId: 'p', xtreamId: 2, name: 'Hidden', type: 'movies', hidden: true },
            { id: 3, playlistId: 'p', xtreamId: 3, name: 'Locked', type: 'movies', locked: true },
            { id: 4, playlistId: 'q', xtreamId: 1, name: 'Other source', type: 'movies' },
        ]).run();
        db.insert(schema.content).values(Array.from({ length: 60 }, (_, i) => ({
            id: i + 1, categoryId: (i % 4) + 1, xtreamId: i + 1, title: 'Movie ' + i, type: 'movie',
            added: i % 5 === 0 ? null : String(1000 + (i * 7) % 9),
        }))).run();
        const ids = (rows) => rows.map((row) => row.id);
        const pages = async (limit, extra = {}) => {
            const found = []; let after;
            for (;;) {
                const page = await getContentPage(db, { playlistId: 'p', type: 'movie', limit, after, ...extra });
                found.push(...page);
                if (page.length < limit) return ids(found);
                after = { added: page.at(-1).added, id: page.at(-1).id };
            }
        };
        const full = await getContent(db, 'p', 'movie');
        const byAdded = (a, b) => (b.added ?? '').localeCompare(a.added ?? '') || b.id - a.id;
        const expected = ids([...full].sort(byAdded));
        const paged = []; for (const limit of [1, 7, 15, 45, 100]) paged.push(JSON.stringify(await pages(limit)) === JSON.stringify(expected));
        const visible = await pages(4, { visibleOnly: true });
        const category = await pages(4, { categoryId: 1 });
        const foreign = await pages(4, { categoryId: 4 });
        setParentalLockActive(true);
        const locked = await pages(4, { visibleOnly: true });
        console.log(JSON.stringify({ total: full.length, paged, cats: [visible, category, locked].map((list) => [list.length, [...new Set(list.map((id) => ((id - 1) % 4) + 1))].sort()]), foreign }));
        sqlite.close();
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
                    TSX_TSCONFIG_PATH: resolve(
                        process.cwd(),
                        'tsconfig.base.json'
                    ),
                },
            }
        )
    );
    expect(result).toEqual({
        total: 45,
        paged: [true, true, true, true, true],
        cats: [
            [30, [1, 3]],
            [15, [1]],
            [15, [1]],
        ],
        foreign: [],
    });
});
