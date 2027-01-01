import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

/** Every scenario shares one Electron process: starting it is the slow part. */
describe('syncXtreamCatalog', () => {
    let results: Record<string, unknown>;

    beforeAll(async () => {
        const url = (path: string) => pathToFileURL(resolve(path)).href;
        const operation = (name: string) =>
            JSON.stringify(
                url(resolve(__dirname, '../database/operations', name))
            );
        const script = `
            const { createServer } = await import('node:http');
            const { default: Database } = await import('better-sqlite3');
            const { drizzle } = await import('drizzle-orm/better-sqlite3');
            const schema = await import('@iptvnator/shared/database/schema');
            const { __databaseConnectionTestHooks: hooks } = await import(${JSON.stringify(url('libs/shared/database/src/lib/connection.ts'))});
            const { upsertAppPlaylist, setAppState, getAppState } = await import(${operation('playlist.operations.ts')});
            const { saveCategories, updateCategoryVisibility } = await import(${operation('category.operations.ts')});
            const { saveContent } = await import(${operation('content.operations.ts')});
            const { syncXtreamCatalog } = await import(${JSON.stringify(url(resolve(__dirname, 'xtream-catalog-sync.ts')))});

            const categories = [
                { category_id: '1', category_name: 'Action' },
                { category_id: '2', category_name: 'Drama' },
                { category_id: '3', category_name: 'Closing' },
            ];
            const film = (stream_id, category_id, more = {}) => ({
                stream_id, category_id: String(category_id), name: 'Film ' + stream_id,
                rating: '7', added: String(1700000000 + stream_id), stream_icon: 'https://example.invalid/' + stream_id + '.jpg', ...more,
            });
            const films = [film(1, 1), film(2, 1), film(3, 2), film(4, 2), film(5, 3), film(6, 1)];

            let reply;
            const server = createServer((request, response) => {
                const action = new URL(request.url, 'http://x').searchParams.get('action');
                reply.asked.push(action);
                const body = action.endsWith('categories') ? reply.categories : reply.films;
                if (reply.status) response.statusCode = reply.status;
                response.end(typeof body === 'string' ? body : JSON.stringify(body));
            });
            await new Promise((done) => server.listen(0, '127.0.0.1', done));

            const open = async () => {
                const sqlite = new Database(':memory:');
                sqlite.pragma('foreign_keys = ON');
                for (const statement of [...hooks.createTableStatements, ...hooks.columnMigrationStatements, ...hooks.indexMigrationStatements]) {
                    try { sqlite.exec(statement); } catch (error) { if (!String(error).includes('duplicate column name')) throw error; }
                }
                const db = drizzle(sqlite, { schema });
                await upsertAppPlaylist(db, { _id: 'p', title: 'p', serverUrl: 'http://127.0.0.1:' + server.address().port, username: 'synthetic', password: 'synthetic' });
                await saveCategories(db, 'p', categories, 'movies');
                await saveContent(db, 'p', films, 'movie');
                await setAppState(db, 'xtream-import-status:p:movie', 'completed');
                return { db, sqlite };
            };
            const rows = (sqlite) => sqlite.prepare('SELECT c.id, k.xtream_id AS category, c.xtream_id AS film, c.title, c.rating, c.tmdb_id AS tmdb FROM content c JOIN categories k ON k.id = c.category_id ORDER BY c.xtream_id, c.id').all();
            const idOf = (sqlite, xtreamId) => sqlite.prepare('SELECT id FROM content WHERE xtream_id = ?').pluck().get(xtreamId);
            const sync = async ({ db, sqlite }, next, more = {}) => {
                reply = { categories, films, asked: [], ...next };
                const request = { playlistId: 'p', type: 'movie', operationId: 'o', lockedCategoryXtreamIds: [], ...more };
                try { return await syncXtreamCatalog(db, sqlite, request, more.control); }
                catch (error) { return String(error.message); }
            };
            const results = {};

            {
                const base = await open();
                const before = rows(base.sqlite);
                const result = await sync(base, {});
                results.same = { result, untouched: JSON.stringify(before) === JSON.stringify(rows(base.sqlite)), asked: reply.asked, dated: !!(await getAppState(base.db, 'xtream-catalog-sync:p:movie')) };
            }
            {
                const base = await open();
                const { sqlite, db } = base;
                sqlite.prepare('UPDATE content SET tmdb_id = xtream_id * 100').run();
                for (const id of [2, 3, 5]) {
                    db.insert(schema.recentlyViewed).values({ contentId: idOf(sqlite, id), playlistId: 'p' }).run();
                    db.insert(schema.favorites).values({ contentId: idOf(sqlite, id), playlistId: 'p', xtreamId: id, type: 'movie', title: 'Film ' + id }).run();
                }
                const before = Object.fromEntries(rows(sqlite).map((row) => [row.film, row.id]));
                const result = await sync(base, {
                    categories: [{ category_id: 9, category_name: 'New' }, { category_id: '2', category_name: 'Dramas' }, categories[0]],
                    films: [film(1, 1, { rating: '8' }), film(3, 9), film(4, 2, { name: 'Another work' }), film(5, 9), film(7, 9), film(8, 404), film(0, 1), film(6, 1)],
                });
                const after = rows(sqlite);
                results.changes = {
                    result,
                    films: after.map(({ id, category, film, title, rating, tmdb }) => [film, category, title, rating, tmdb, before[film] === id]),
                    categories: sqlite.prepare('SELECT xtream_id, name, provider_order FROM categories ORDER BY coalesce(provider_order, id)').raw().all(),
                    history: sqlite.prepare('SELECT c.xtream_id FROM recently_viewed r JOIN content c ON c.id = r.content_id ORDER BY 1').pluck().all(),
                    favorites: sqlite.prepare('SELECT f.xtream_id, c.xtream_id FROM favorites f LEFT JOIN content c ON c.id = f.content_id ORDER BY 1').raw().all(),
                    staging: sqlite.prepare("SELECT count(*) FROM sqlite_temp_master WHERE type = 'table'").pluck().get(),
                };
                results.again = await sync(base, { categories: reply.categories, films: reply.films });
            }
            {
                // The same film under two categories, watched from the one that goes.
                const base = await open();
                const { sqlite, db } = base;
                await sync(base, { films: [...films, film(1, 2)] });
                const first = sqlite.prepare('SELECT min(id) FROM content WHERE xtream_id = 1').pluck().get();
                db.insert(schema.recentlyViewed).values({ contentId: first, playlistId: 'p' }).run();
                const result = await sync(base, { films: [film(1, 2), ...films.slice(1)] });
                results.twin = { removed: result.removed, rows: rows(sqlite).filter((row) => row.film === 1).map((row) => row.category), history: sqlite.prepare('SELECT count(*) FROM recently_viewed').pluck().get() };
            }
            {
                const base = await open();
                await updateCategoryVisibility(base.db, [base.sqlite.prepare('SELECT id FROM categories WHERE xtream_id = 3').pluck().get()], true, true);
                await sync(base, { categories: categories.slice(0, 2) , films: films.filter((row) => row.category_id !== '3') });
                const gone = base.sqlite.prepare('SELECT count(*) FROM categories WHERE xtream_id = 3').pluck().get();
                await sync(base, { categories: [...categories, { category_id: '4', category_name: 'Adults' }] }, { lockedCategoryXtreamIds: [4] });
                results.visibility = { gone, back: base.sqlite.prepare('SELECT xtream_id, hidden, locked FROM categories ORDER BY xtream_id').raw().all() };
            }
            results.refused = {};
            for (const [name, next] of Object.entries({
                empty: { films: [] },
                noCategories: { categories: [] },
                tooShort: { films: films.slice(0, 2) },
                cut: { films: JSON.stringify(films).slice(0, -20) },
                loggedOut: { films: '{"user_info":{"auth":0}}' },
                failing: { status: 503 },
            })) {
                const base = await open();
                const before = JSON.stringify(rows(base.sqlite));
                const result = await sync(base, next);
                results.refused[name] = [result.status ?? 'error', before === JSON.stringify(rows(base.sqlite)), await getAppState(base.db, 'xtream-catalog-sync:p:movie'), JSON.stringify(result).includes('synthetic')];
            }
            {
                const base = await open();
                await setAppState(base.db, 'xtream-import-status:p:movie', 'importing');
                results.unfinished = [(await sync(base, {})).status, reply.asked.length];
            }
            {
                const base = await open();
                const wanted = [...films, ...Array.from({ length: 2000 }, (_, index) => film(100 + index, 1))];
                let calls = 0;
                const stopped = await sync(base, { films: wanted }, { control: { checkpoint: () => { if (base.sqlite.prepare('SELECT count(*) FROM content').pluck().get() > 500 && ++calls > 1) throw new Error('stopped'); } } });
                const partial = rows(base.sqlite).length;
                await sync(base, { films: wanted });
                results.stopped = [stopped, partial > 6 && partial < wanted.length, rows(base.sqlite).length];

                let replaced = false;
                const superseded = await sync(base, { films: [...wanted, film(9000, 1)] }, { control: { checkpoint: async () => {
                    if (replaced || !base.sqlite.prepare("SELECT 1 FROM sqlite_temp_master WHERE name = 'sync_added_xtream'").get()) return;
                    replaced = true;
                    await setAppState(base.db, 'xtream-import-status:p:movie', 'importing');
                } } });
                results.superseded = [superseded, rows(base.sqlite).length];
            }
            {
                const base = await open();
                const episodes = [{ category_id: '1', category_name: 'Shows' }];
                await saveCategories(base.db, 'p', episodes, 'series');
                await saveContent(base.db, 'p', [{ series_id: 1, category_id: '1', name: 'Show 1', last_modified: '1700000000' }], 'series');
                await setAppState(base.db, 'xtream-import-status:p:series', 'completed');
                const result = await sync(base, { categories: episodes, films: [{ series_id: 1, category_id: '1', name: 'Show 1', last_modified: '1700000500' }, { series_id: 2, category_id: '1', name: 'Show 2' }] }, { type: 'series' });
                results.series = [reply.asked, result.added, result.updated, base.sqlite.prepare("SELECT count(*) FROM content WHERE type = 'movie'").pluck().get()];
            }
            {
                const base = await open();
                const groups = [{ category_id: '1', category_name: 'Channels' }];
                const channel = (stream_id, more = {}) => ({ stream_id, category_id: '1', name: 'Channel ' + stream_id, epg_channel_id: 'guide.' + stream_id, tv_archive: 0, tv_archive_duration: 0, ...more });
                await saveCategories(base.db, 'p', groups, 'live');
                await saveContent(base.db, 'p', [1, 2, 3, 4].map((id) => channel(id)), 'live');
                await setAppState(base.db, 'xtream-import-status:p:live', 'completed');
                const channels = () => base.sqlite.prepare("SELECT id, xtream_id, epg_channel_id, tv_archive, tv_archive_duration FROM content WHERE type = 'live' ORDER BY xtream_id").raw().all();
                const [[firstId]] = channels();
                const run = async (films) => { const { status, added, updated, removed } = await sync(base, { categories: groups, films }, { type: 'live' }); return [status, added, updated, removed]; };
                results.live = {
                    same: await run([1, 2, 3, 4].map((id) => channel(id))),
                    short: await run([channel(1)]),
                    news: await run([channel(1, { tv_archive: 1, tv_archive_duration: 7 }), channel(2, { epg_channel_id: null }), channel(3), channel(5), channel(6, { category_id: '77' }), channel(7, { category_id: null })]),
                    asked: reply.asked,
                    channels: channels().map(([id, ...row]) => [id - firstId, ...row]),
                    films: base.sqlite.prepare("SELECT count(*) FROM content WHERE type = 'movie'").pluck().get(),
                };
            }
            server.close();
            console.log('RESULT' + JSON.stringify(results));
        `;
        const { stdout } = await promisify(execFile)(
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
        );
        results = JSON.parse(stdout.slice(stdout.indexOf('RESULT') + 6));
    }, 60_000);

    it('writes nothing but the date when nothing is new', () => {
        expect(results['same']).toEqual({
            result: {
                status: 'synced',
                added: 0,
                updated: 0,
                removed: 0,
                changed: false,
            },
            untouched: true,
            asked: ['get_vod_categories', 'get_vod_streams'],
            dated: true,
        });
    });

    it('adds, updates, moves and removes, and keeps the rest as it was', () => {
        expect(results['changes']).toEqual({
            result: {
                status: 'synced',
                added: 1,
                updated: 4,
                removed: 0,
                changed: true,
            },
            films: [
                [1, 1, 'Film 1', '8', 100, true],
                // Gone from the source, but the user has watched it.
                [2, 1, 'Film 2', '7', 200, true],
                [3, 9, 'Film 3', '7', 300, true],
                [4, 2, 'Another work', '7', null, true],
                [5, 9, 'Film 5', '7', 500, true],
                [6, 1, 'Film 6', '7', 600, true],
                [7, 9, 'Film 7', '7', null, false],
            ],
            categories: [
                [9, 'New', 1],
                [2, 'Dramas', 2],
                [1, 'Action', 3],
            ],
            history: [2, 3, 5],
            favorites: [
                [2, 2],
                [3, 3],
                [5, 5],
            ],
            staging: 0,
        });
        expect(results['again']).toMatchObject({ changed: false });
    });

    it('hands the history over to the row that remains', () => {
        expect(results['twin']).toEqual({ removed: 1, rows: [2], history: 1 });
    });

    it('brings a hidden or locked category back hidden or locked', () => {
        expect(results['visibility']).toEqual({
            gone: 0,
            back: [
                [1, 0, 0],
                [2, 0, 0],
                [3, 1, 0],
                [4, 0, 1],
            ],
        });
    });

    it('keeps the saved list when the reply cannot be trusted', () => {
        expect(results['refused']).toEqual({
            empty: ['kept', true, null, false],
            noCategories: ['kept', true, null, false],
            tooShort: ['kept', true, null, false],
            cut: ['error', true, null, false],
            loggedOut: ['error', true, null, false],
            failing: ['error', true, null, false],
        });
    });

    it('leaves a catalog that never finished importing to the import', () => {
        expect(results['unfinished']).toEqual(['skipped', 0]);
    });

    it('picks up after being stopped, and gives way to a replacement', () => {
        expect(results['stopped']).toEqual(['stopped', true, 2006]);
        expect(results['superseded']).toEqual([
            'The saved catalog changed during its sync.',
            2006,
        ]);
    });

    it('updates channels in place, without the ones it cannot file', () => {
        expect(results['live']).toEqual({
            same: ['synced', 0, 0, 0],
            short: ['kept', 0, 0, 0],
            news: ['synced', 1, 2, 1],
            asked: ['get_live_categories', 'get_live_streams'],
            channels: [
                [0, 1, 'guide.1', 1, 7],
                [1, 2, null, 0, 0],
                [2, 3, 'guide.3', 0, 0],
                [expect.any(Number), 5, 'guide.5', 0, 0],
            ],
            films: 6,
        });
    });

    it('updates series without touching the films', () => {
        expect(results['series']).toEqual([
            ['get_series_categories', 'get_series'],
            1,
            1,
            6,
        ]);
    });
});
