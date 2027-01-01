import { JsonArrayObjects } from './json-array-objects';

function read(text: string, chunkSize: number): Record<string, unknown>[] {
    const bytes = Buffer.from(text, 'utf8');
    const reader = new JsonArrayObjects();
    const found: Record<string, unknown>[] = [];
    for (let at = 0; at < bytes.length; at += chunkSize) {
        // A copy each time: a network stream reuses its buffers.
        found.push(
            ...reader.push(Buffer.from(bytes.subarray(at, at + chunkSize)))
        );
    }
    reader.assertComplete();
    return found;
}

describe('JsonArrayObjects', () => {
    const rows = [
        {
            id: 1,
            name: 'Élise "la" \\ {fin}] 電影 🎬',
            tags: ['a', { b: [1] }],
        },
        { id: 2, name: '', nested: { deep: { deeper: [] } } },
        { id: 3, name: null },
    ];

    it.each([1, 2, 3, 7, 64, 10_000])(
        'finds every object whatever the size of the chunks (%s)',
        (size) => {
            expect(read(JSON.stringify(rows), size)).toEqual(rows);
            expect(
                read(`\uFEFF ${JSON.stringify(rows, null, 2)}\n`, size)
            ).toEqual(rows);
        }
    );

    it('reads an empty list', () => {
        expect(read('[]', 1)).toEqual([]);
    });

    it('leaves out what is not a readable object', () => {
        expect(
            read('[1, "x{", null, [{"a":1}], {"id":,}, {"id":4}]', 5)
        ).toEqual([{ id: 4 }]);
    });

    it.each(['{"user_info":{"auth":0}}', '<html></html>', '[][]'])(
        'refuses an answer that is not one list (%s)',
        (text) => {
            expect(() => read(text, 4)).toThrow('did not return a list');
        }
    );

    it.each(['', '[', '[{"id":1},{"id":2}', '[{"id":1},{"id'])(
        'refuses a list cut short (%s)',
        (text) => {
            expect(() => read(text, 4)).toThrow('unfinished list');
        }
    );
});
