import { randomUUID } from 'crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'fs';
import path from 'path';
import { removeSessionOptionsFile } from './embedded-mpv-session-options-file';

export interface EmbeddedMpvVideoInfo {
    width: number;
    height: number;
    /** The rate the stream declares; null when it declares none. */
    fps: number | null;
}

/** The mpv script of one session and the file it reports the picture size in. */
export interface EmbeddedMpvVideoInfoProbe {
    script: string;
    output: string;
}

/**
 * The Windows native-view addon does not report the picture size. This mpv
 * script writes it to a file the service reads with each snapshot, and empties
 * the file while no video is decoded. It never sees the stream URL.
 */
function videoInfoScript(output: string): string {
    return `local size, fps
local function write()
  local file = io.open([==[${output}]==], 'w')
  if not file then return end
  if size then file:write(size, ' ', fps or 0) end
  file:close()
end
mp.observe_property('video-params', 'native', function(_, video)
  size = video and video.w and video.h and (video.w .. 'x' .. video.h) or nil
  write()
end)
mp.observe_property('container-fps', 'number', function(_, value)
  fps = value
  write()
end)
`;
}

/** Null when the files cannot be written: playback goes on without the size. */
export function createVideoInfoProbe(
    directory: string
): EmbeddedMpvVideoInfoProbe | null {
    // mpv's Lua takes forward slashes on Windows too.
    const base = path
        .join(directory, `video-info-${randomUUID()}`)
        .replace(/\\/g, '/');
    const probe = { script: `${base}.lua`, output: `${base}.txt` };
    try {
        mkdirSync(directory, { recursive: true, mode: 0o700 });
        writeFileSync(probe.script, videoInfoScript(probe.output), {
            mode: 0o600,
        });
        return probe;
    } catch {
        return null;
    }
}

export function readVideoInfo(
    probe: EmbeddedMpvVideoInfoProbe | null
): EmbeddedMpvVideoInfo | null {
    if (!probe) {
        return null;
    }
    let text: string;
    try {
        text = readFileSync(probe.output, 'utf8');
    } catch {
        // Not written yet: no video has been decoded.
        return null;
    }
    const match = /^(\d+)x(\d+) (\d+(?:\.\d+)?)$/.exec(text);
    if (!match || Number(match[1]) <= 0 || Number(match[2]) <= 0) {
        return null;
    }
    return {
        width: Number(match[1]),
        height: Number(match[2]),
        fps: Number(match[3]) || null,
    };
}

export function removeVideoInfoProbe(
    probe: EmbeddedMpvVideoInfoProbe | null
): void {
    removeSessionOptionsFile(probe?.script ?? null);
    removeSessionOptionsFile(probe?.output ?? null);
}
