import {
    existsSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import {
    createVideoInfoProbe,
    readVideoInfo,
    removeVideoInfoProbe,
} from './embedded-mpv-video-info';

describe('embedded MPV video info', () => {
    let directory: string;

    beforeEach(() => {
        directory = mkdtempSync(path.join(tmpdir(), 'video-info-'));
    });

    afterEach(() => rmSync(directory, { recursive: true, force: true }));

    function probe() {
        const created = createVideoInfoProbe(directory);
        if (!created) throw new Error('The probe was not written.');
        return created;
    }

    it('points the script at its own output file', () => {
        const first = probe();
        const second = probe();

        expect(readFileSync(first.script, 'utf8')).toContain(
            `[==[${first.output}]==]`
        );
        expect(first.output).not.toBe(second.output);
        expect(first.script).not.toContain('\\');
    });

    it.each([
        ['1280x720 50', { width: 1280, height: 720, fps: 50 }],
        ['1920x1080 23.976', { width: 1920, height: 1080, fps: 23.976 }],
        ['1920x1080 0', { width: 1920, height: 1080, fps: null }],
        ['', null],
        ['1920x', null],
        ['0x0 25', null],
    ])('reads %j', (text, expected) => {
        const created = probe();
        writeFileSync(created.output, text);

        expect(readVideoInfo(created)).toEqual(expected);
    });

    it('reports nothing before the first video', () => {
        expect(readVideoInfo(probe())).toBeNull();
        expect(readVideoInfo(null)).toBeNull();
    });

    it('goes on without the size when the directory cannot be written', () => {
        const file = path.join(directory, 'not-a-directory');
        writeFileSync(file, '');

        expect(createVideoInfoProbe(file)).toBeNull();
    });

    it('removes both files', () => {
        const created = probe();
        writeFileSync(created.output, '1280x720 50');

        removeVideoInfoProbe(created);
        removeVideoInfoProbe(null);

        expect(existsSync(created.script)).toBe(false);
        expect(existsSync(created.output)).toBe(false);
    });
});
