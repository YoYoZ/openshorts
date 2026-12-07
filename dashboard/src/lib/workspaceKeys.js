export const WORKSPACE_KEYS = [
    { key: '1–7', action: 'switch tabs', detail: 'trim, framing, subtitles, hook, audio, check, clip', keys: { '1': 'trim', '2': 'frame', '3': 'subs', '4': 'hook', '5': 'audio', '6': 'check', '7': 'clip' } },
    { key: 'space / j / k / l', action: 'transport', detail: 'play/pause / back / play/pause / forward', keys: { ' ': 'play', j: 'back', k: 'play', l: 'fwd' } },
    { key: 'alt + ← / →', action: 'previous / next clip', keys: { ArrowLeft: -1, ArrowRight: 1 } },
    { key: '← / →', action: 'previous / next clip', detail: 'clip and check tabs', keys: { ArrowLeft: -1, ArrowRight: 1 } },
    { key: 'z', action: 'toggle safe zones', keys: { z: 'safe' } },
    { key: 'o', action: 'mark clip done', keys: { o: 'ok' } },
    { key: 'h', action: 'toggle before / after', keys: { h: 'before' } },
    { key: '[ / ]', action: 'nudge selected segment', keys: { '[': -1, ']': 1, '{': -1, '}': 1 } },
    { key: 's', action: 'split at selection / playhead', keys: { s: 'split' } },
    { key: 'delete / backspace', action: 'delete segment / merge cut', keys: { Delete: 'delete', Backspace: 'delete' } },
    { key: 'ctrl / ⌘ + z', action: 'undo / redo', keys: { z: 'history' } },
    { key: 'i / o / , / .', action: 'mark in / out · insert / replace source range', keys: { i: 'in', o: 'out', ',': 'insert', '.': 'replace' } },
    { key: '↑ / ↓', action: 'previous / next cut', keys: { ArrowUp: 'previous', ArrowDown: 'next' } },
    { key: '← / → (framing)', action: 'step frames; shift steps one second', keys: { ArrowLeft: 'left', ArrowRight: 'right' } },
    { key: '?', action: 'show shortcuts', keys: { '?': 'help' } },
    { key: 'esc', action: 'close editor / return to clip', keys: { Escape: 'close' } },
];

const keysFor = (label) => WORKSPACE_KEYS.find((row) => row.key === label).keys;
export const WORKSPACE_TAB_KEYS = keysFor('1–7');
export const WORKSPACE_TRANSPORT_KEYS = keysFor('space / j / k / l');
export const WORKSPACE_CLIP_KEYS = keysFor('← / →');
export const WORKSPACE_SAFE_ZONE_KEYS = keysFor('z');
export const WORKSPACE_OTHER_KEYS = { ...keysFor('o'), ...keysFor('h') };
export const WORKSPACE_HELP_KEY = keysFor('?');
export const WORKSPACE_ESCAPE_KEY = keysFor('esc');
export const EDITOR_NUDGE_KEYS = keysFor('[ / ]');
export const EDITOR_SPLIT_KEY = Object.keys(keysFor('s'))[0];
export const EDITOR_DELETE_KEYS = keysFor('delete / backspace');
export const EDITOR_HISTORY_KEY = Object.keys(keysFor('ctrl / ⌘ + z'))[0];
export const EDITOR_SOURCE_KEYS = keysFor('i / o / , / .');
export const EDITOR_CUT_KEYS = keysFor('↑ / ↓');
export const EDITOR_FRAME_KEYS = keysFor('← / → (framing)');
