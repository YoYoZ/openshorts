# AutoShortsCut: UX consistency review of the clip workspace and surrounding screens

> Status: steps 1-16 implemented; step 17 deferred (legacy overlays and modal mounts are still reachable from the grid, and the panels differ too much for a shared heading).

Scope: `openshorts/dashboard/src`. Read-only review. Browser used only to look (tabs 1-6 and Clip opened, nothing saved or applied).
Browser caveat: the pane rendered ~800x500, so some layouts (Audio tab) looked squeezed. Treat pixel-level remarks as approximate; code line refs are authoritative.
All paths below are relative to `dashboard/src/` unless stated. Line numbers are from the current files.

---------------------------------------------------------------------------

## 1. Per-screen inventory

Legend: P = primary, S = secondary, "cls" = CSS class actually used. "Vp" = video viewport.

### 1a. Workspace shell (App.jsx:2679-2846, EditorShell.jsx)

| Item | What is there |
|---|---|
| Layout | Full-screen overlay (`fixed inset-0 z-40`). Top bar (glass-bar) then `EditorShell`: content `w-2/3` on the LEFT, DraftPlayer viewport `w-1/3` on the RIGHT (EditorShell.jsx:7-8). |
| Top bar, left | `close` (X icon + lowercase text, `btn-ghost`, Esc hint in title) App.jsx:2698. Status readout `clip #8 · 1 of 10 · done` (2701). |
| Top bar, centre | Tab strip, Title Case: Trim 1, Framing 2, Subtitles 3, Hook 4, Audio 5, Check 6, Clip (no key). Numbered chips turn into check/! (2707-2721). RenderProgressBar is a 2px line under the strip (2705, RenderOverlay.jsx:78). |
| Top bar, right | P: next-step button, label is the NEXT TAB NAME ("Framing ›"), `btn-primary` (2733); on last step becomes `done · next clip →` `btn-primary` (2729). S: `Mark done`/`Done` toggle, ad hoc border style (2740). S: `prev`, `next` = clips, `btn-ghost` (2746, 2749). |
| Keys | 1-6 switch tabs; Esc = back to Clip tab, or close workspace if already on Clip (App.jsx:592-605). |

### 1b. Per-tab inventory

| Tab (key) | Component / mode | Vp | Timeline | Panel position | Primary action | Secondary / close | Save behaviour | Text edit | Progress / loading |
|---|---|---|---|---|---|---|---|---|---|
| Trim (1) | ClipEditor `inline shell` (App.jsx:2756) | RIGHT DraftPlayer AND a second LEFT "source monitor" `<video controls>` (ClipEditor.jsx:1320) = two viewports | Source track under the source monitor (1332). The clip track and program video are removed in shell (`!shell &&` at 1452), so no clip timeline | Cards inside the left 2/3: source+transcript column, then 21rem controls column (1544) | `re-render clip` / `re-render from source`, `btn-primary flex-1`, footer, disabled unless dirty (1735-1738). Also `replace #n` (btn-primary, 1371) inside the source marking row | `cancel`/`close` (`btn-ghost`, 1729), header X icon-only (1296), in-header `hide source`, `save as a new clip` (ghost, 1742). Own header: eyebrow "EDITOR · CLIP 8" + h2 "edit clip" + readouts | Explicit render. Unsaved edits: Esc and own X ask "discard changes?" (1291-1293); workspace `close` and tab switch do not | Segment start/end number inputs, committed on edit | Spinner in button + `re-rendering… 12s`, note "you can close this editor" (1737, 1750), RenderProgressBar, RenderOverlay |
| Framing (2) | ReframeEditor `inline shell` (App.jsx:2792) | RIGHT DraftPlayer AND own LEFT video with zone-window overlay (the actual editing surface) = two viewports | Zone timeline under own video (ReframeEditor.jsx Timeline ~line 560) | `card` filling left 2/3, header, body, footer | `apply framing`, `btn-primary py-2 px-4 text-sm` (541) | `cancel` is `btn-quiet` (539), header X icon-only, no aria-label, no title (410). Header: Crosshair icon + `framing` + clip title, no eyebrow | Explicit apply | none | Centered spinner `cutting the clip from source (only the first time per clip)…` replaces the whole panel (429); spinner in button + "rendering in background" |
| Subtitles (3) | ResultCard `panel='subs'` → SubtitleModal `inline shell` (ResultCard.jsx:1476) | RIGHT DraftPlayer only | none (Remotion player bar) | Inline Modal: 24rem control column LEFT + caption-text column to its right (SubtitleModal.jsx:463, 733) | `apply to this clip`, `btn-primary flex-1` (693) | `cancel` `btn-ghost` (686); `apply this style to all N clips` `btn-ghost w-full` (704); text link `remove captions from this clip`. No X (Modal.jsx inline branch has none). Header eyebrow "EDITOR · SUBTITLES" + h2 "subtitles" | Explicit apply | Caption textarea; edits only take effect via Apply | Button label `generating...` (696); `preparing exact captions… n/m`; bulk shows text only |
| Hook (4) | HookModal `inline shell` | RIGHT DraftPlayer (+ `hookOverlay` drag guide, App.jsx:2755) | none | Inline Modal; text+style+font left, position/size/duration right (HookModal.jsx:193, 263) | `add hook` / `update hook`, `btn-primary flex-1` (382) | `cancel` `btn-ghost` (364); `apply this style to all N clips` `btn-ghost w-full` (404); text link `remove hook from clip`. Eyebrow "EDITOR · HOOK" + h2 "edit hook" | Explicit apply; also writes localStorage prefs as a side effect (368) | Hook textarea (197) | Button label `saving...` (385) (really a render); bulk has text AND a progress bar (HookModal.jsx ~410) |
| Audio (5) | AudioEditor `shell` (App.jsx:2777) | RIGHT DraftPlayer; left slot is an `invisible` 9:16 placeholder + hidden `<video>` (AudioEditor.jsx:273), i.e. a blank hole | `ClipStrip` clipping marks inside the control column | Left blank placeholder, then stats + effect chain column | `apply to clip` (`btn-primary flex-1 py-2 text-sm`, 372). Label flips to `applied` or to `remove audio fix` (374) | `preview` `btn-ghost`; inside the warning box `suggested fix` is `btn-primary` (298). No header, no title, no cancel, no close | Explicit apply | none | `measuring the audio…`, spinner in buttons, "rendering in background" |
| Check (6) | ChecklistModal `inline` via ResultCard `panel='check'` | RIGHT DraftPlayer | none | Inline Modal, single column list | none (read-only). Footer `re-check` `btn-ghost` (ChecklistModal.jsx ~) | Per-row text link `fix it in the X tab →` (`text-brass`). `close` button hidden when inline. Eyebrow "BEFORE YOU POST", h2 `checklist · clip #8` | none | none | `measuring the clip…` |
| Clip (no key) | ResultCard `focus shell` (App.jsx:2808) | RIGHT DraftPlayer. (Grid-card variant has its own left 9:16 `<video>`, ResultCard.jsx:954) | none | Title chip, YouTube title field, description field, "view descriptions", then 9-button rail | `schedule`/`on YouTube`, `btn-primary` icon-over-label tile (1277). Also `done` button (1079) while editing meta | Rail (QUIET_BTN tiles): `edit clip`, `reframing`, `subtitles`, `edit hook`, `check`, `auto edit`, `dub voice`, `download`, `ok`/`done`. In workspace `hideSteps` hides the first 5 but `auto edit`, `dub voice`, `download`, `ok` remain | AUTOSAVE on blur ("click to edit · saves automatically", 1181). Title click-to-edit mode shows a `done` button AND "saved automatically" (1079-1082) | Title input + description textarea, bare transparent fields with copy icon buttons (1138-1172) | `saving…` text |

### 1c. Other screens

| Screen | Primary | Secondary / destructive | Notes |
|---|---|---|---|
| Results list header (App.jsx:2357-2373) | `Schedule week` `btn-primary px-4 py-1.5 text-xs` | `logs`, `copy all`, `Download all` (`btn-ghost px-3 py-1.5 text-xs`) | Mixed casing in one row (2359 vs 2367 vs 2371) |
| Bulk bar (2498-2522) | `schedule selected` `btn-primary px-2.5 py-1 text-xs` | `mark done`, `reject`/`restore` (`btn-ghost px-2.5 py-1`), icon-only X "clear selection" | Third padding size for the same ghost-pill |
| Selected clip detail in the list (2589) | `Open in workspace · keyboard shortcuts` `btn-ghost` | | Title Case, a label that is two things |
| RecentProjects sidebar (RecentProjects.jsx:119-160) | click row = open | trash icon, folder icon (hover-only `opacity-0 group-hover:opacity-100`, 144), stop square icon (154) | Delete uses `window.confirm` (RecentProjects.jsx:61, 70) |
| Settings (SettingsPage.jsx:59-65) | per-section `save` `btn-primary px-5 py-2 text-sm` in SaveBar, plus `save`/`save URL` inline on key rows (335-348) | `export all keys`, `import keys`, `remove key` with `window.confirm` (352) | Third save model (per-section draft) |
| Missing-AI-key modal (App.jsx:2628-2643) | `Go to Settings` `btn-primary px-4 py-2 text-sm` | `Cancel` `btn-ghost` | Title Case |
| Source-quality modal (App.jsx:2858-2872) | `process anyway` `btn-primary` | `cancel` `btn-ghost` | lowercase, no size classes; sits 200 lines from the dialog above with different casing |
| Legacy overlays | ClipEditor/ReframeEditor still mounted as full overlays when opened from a grid card (App.jsx:2878-2897); Subtitle/Hook/Check still popups from the grid card (ResultCard.jsx:1476-1511) | | Every editor therefore has two layouts (overlay with Program column vs tab with `shell`) |

---------------------------------------------------------------------------

## 2. Top 15 inconsistencies, ranked by how confusing they are

1. **Viewport: on the right, doubled in two tabs, blank in a third.**
   EditorShell.jsx:7-8 puts the panel left (`w-2/3`) and DraftPlayer right (`w-1/3`). Trim shows a second `<video controls>` source monitor (ClipEditor.jsx:1320). Framing shows its own video + overlay (ReframeEditor.jsx ~431-470, `!shell` only hides the small canvas at 530). Audio leaves an `invisible` placeholder plus a hidden `<video>` (AudioEditor.jsx:273), which is the empty left strip seen in the screenshot. In 3 of 6 tabs the user has to decide which video is "the" video. The 4 tabs without a second video look completely different from Trim/Framing.

2. **Three or four different "save" models, and unsaved work is lost silently.**
   Explicit apply per tab (Trim ClipEditor.jsx:1735, Framing ReframeEditor.jsx:541, Subs SubtitleModal.jsx:693, Hook HookModal.jsx:382, Audio AudioEditor.jsx:372); autosave on blur in the Clip tab (ResultCard.jsx:1138-1181, "saves automatically") next to a `done` button in the click-to-edit variant (1079); per-section save bar in Settings (SettingsPage.jsx:59). Only Trim warns about unsaved changes (ClipEditor.jsx:1291). Workspace `close` (App.jsx:2698), tab switch (2709, editors unmount; Trim's reducer state is local, ClipEditor.jsx:143) and Esc (App.jsx:604) drop Framing/Trim edits with no prompt. ClipDraft keeps a preview copy (lib/clipDraft.jsx setPart) but each editor reloads server state on mount, so the preview and the editor can disagree after a tab round-trip (not verified in the running app).

3. **Two or three competing primary buttons on one screen.**
   Always visible: the gold next-step pill in the top bar (App.jsx:2733), plus the tab's own `btn-primary` Apply (e.g. 693, 382, 541), plus on the Clip tab `schedule` as a primary tile (ResultCard.jsx:1277) and `Schedule week` in the list header. In Trim there are three `btn-primary` in one view: `replace #n` (ClipEditor.jsx:1371), `re-render` (1735) and the top-bar next-step. Which one finishes the job is a guess; the top-bar one is the most eye-catching yet does the least (it saves nothing).

4. **Four different ways to leave an editor tab.**
   (a) workspace `close` top-left (App.jsx:2698); (b) icon-only X in the Trim header (ClipEditor.jsx:1296) and in the Framing header (ReframeEditor.jsx:410, no label, no title); (c) `cancel`/`close` footer button (ClipEditor.jsx:1729, ReframeEditor.jsx:539, SubtitleModal.jsx:686, HookModal.jsx:364) styled `btn-ghost` in three tabs but `btn-quiet` in Framing; (d) Esc. In shell mode `onClose` is `backToClip` (App.jsx:2764, 2801, ResultCard.jsx:1479), so (b) and (c) do NOT close the workspace, but (a) does. Subtitles/Hook/Check/Audio have no X at all (Modal.jsx:29-44 inline branch). The word "cancel" sometimes means "discard my edits", sometimes just "go to the Clip tab" with nothing discarded.

5. **Esc does different things per tab.**
   Clip tab: closes the workspace (App.jsx:606). Trim: confirm-discard dialog, or clears a word selection first (ClipEditor.jsx:903-919). Framing: no Esc handler in the editor (ReframeEditor.jsx:299-304); the workspace sends it to the Clip tab with no confirm (App.jsx:604). Subs/Hook/Audio/Check: Esc goes to Clip tab, but inside a text field Esc does nothing (App.jsx:597 returns for INPUT/TEXTAREA). Legacy grid popups use a backdrop click (Modal.jsx:51) and no Esc.

6. **"Done" exists as three controls with four labels.**
   Top bar `Mark done`/`Done` (App.jsx:2744), last-tab `done · next clip →` (2729), Clip-tab tile `ok`/`done` (ResultCard.jsx:1313), bulk `mark done` (App.jsx:2501), key O labelled `ok` internally (App.jsx:590). Casing differs (`Mark done` vs `mark done`). `ok` as a label is not a verb and clashes with Trim's O = "mark out" (ClipEditor.jsx:945).

7. **"next" means two different things side by side.**
   `Framing ›` (next TAB, primary, App.jsx:2733-2735) sits next to `prev` / `next` (clips, ghost, 2746-2749). The primary does not say "next" and the ghost pair does. Arrow keys also mean prev/next clip on Clip/Check (App.jsx:607-608) but frame-step in Framing (ReframeEditor.jsx:301-302).

8. **The primary action has a different label in every tab.**
   `re-render clip` / `re-render from source` (ClipEditor.jsx:1738), `apply framing` (ReframeEditor.jsx:542), `apply to this clip` (SubtitleModal.jsx:696), `add hook` / `update hook` (HookModal.jsx:385), `apply to clip` / `applied` / `remove audio fix` (AudioEditor.jsx:374), none in Clip/Check. The same verb "apply" has two object phrases ("to this clip", "to clip"). In Audio, a `btn-primary` button turns into a destructive "remove audio fix" when the chain is empty.

9. **Names and numbers disagree between the tab strip, the panel heading, and the grid buttons.**
   Tab "Trim" → panel "edit clip" → grid button `edit clip`; "Framing" → `framing` → `reframing`; "Hook" → `edit hook` → `edit hook`; "Check" → `checklist · clip #8` → `check`. Grid step numbers: edit clip 1, reframing 2, subtitles 3, hook 4, check 5 (ResultCard.jsx:1211-1251) but the workspace tabs are Audio = 5, Check = 6 (App.jsx:2682-2691), so the same step gets two numbers. Clip tab has no number key while all others do (App.jsx:592). Panel eyebrows: "EDITOR · CLIP 8", none (Framing), "EDITOR · SUBTITLES", "EDITOR · HOOK", none (Audio), "BEFORE YOU POST".

10. **Timeline is somewhere different in every tab, and missing in Trim's shell.**
    Trim: source track only, under the left source monitor (ClipEditor.jsx:1332); the clip track with the red "not rendered yet" coverage strip disappears in the workspace because the whole Program column is `!shell` (1452). Framing: own timeline under own video. Audio: ClipStrip inside the control column. Subs/Hook/Check: only the Remotion player's bar. The one global time source (DraftPlayer controls) is not tied to any of them visually.

11. **Keyboard shortcuts collide across tabs and are documented in four places.**
    S = safe zones (Clip tab, App.jsx:590) vs S = split (Trim ClipEditor.jsx:939, Framing ReframeEditor.jsx:299). O = ok/done vs mark out. I/O/,/. only in Trim. Space: plays the source monitor in Trim, Framing's own video in Framing, nothing in Subs/Hook/Audio/Check (DraftPlayer has no key hook), clip video on Clip tab (ResultCard.jsx:928). J/L ±2 s only on Clip tab. Legends live in Trim's "Shortcuts" block (ClipEditor.jsx:1706), Framing's footer line (ReframeEditor.jsx:~528), the button title tooltips, and the sentence "Open in workspace · keyboard shortcuts" (App.jsx:2590) which opens nothing special.

12. **Progress and busy states use five styles.**
    Spinner + elapsed seconds in the button (ClipEditor.jsx:1737); button label swap to `generating...` (SubtitleModal.jsx:696) or `saving...` (HookModal.jsx:385) with ASCII dots, vs `adding…`/`saving…`/`editing…` with a unicode ellipsis on the grid tiles (ResultCard.jsx:1232, 1241, 1263); whole-panel centered spinner (ReframeEditor.jsx:429); text-only "rendering in background" (ReframeEditor.jsx:538, AudioEditor.jsx:377); 2px top-bar line (RenderOverlay.jsx:78). Bulk-apply: Hook shows count and a bar, Subtitles only count. "saving" is used for what is a render in Hook.

13. **Casing and punctuation are mixed even inside one view.**
    Title Case: tabs, `Mark done`, `Download all`, `Schedule week`, `Open in workspace · keyboard shortcuts`, `Go to Settings`, `Cancel` (App.jsx:2634-2644), banners "Clip the whole video →". Lowercase: `close`, `prev`, `next`, `logs`, `copy all`, `cancel`, `process anyway`, all tile labels, `save` in Settings. Panel headings are lowercase (`font-display lowercase`, Modal.jsx:80) except the inline-modal heading, which is not lowercased (`text-lg font-semibold`, Modal.jsx:34) and Trim's (`lowercase`, ClipEditor.jsx:1259), so "subtitles" is lowercase only because the source string is. Mono eyebrows are UPPERCASE by CSS; some are Title Case in source ("Source", "Transcript · full source", "Shortcuts") and some already uppercase. `...` vs `…`.

14. **Button component usage: four classes, ~75% ad hoc overrides, and no size scale.**
    Counts in `*.jsx`: `btn-primary` 72, `btn-ghost` 72, `btn-quiet` 35, `btn-danger` 4 (index.css:188-231). Of 337 `<button>`, about 249 have no `btn-*` class on the same line (rough count). Size is injected per call site: the same ghost pill appears as `px-3 py-1.5 text-xs` (9x), `px-2.5 py-1 text-xs` (3x), `px-2.5 py-1.5 text-xs`, `px-2.5 py-1.5`, `px-4 py-2 text-sm` (5x), `px-4 py-2 text-xs`, `px-3 text-xs`... The base `.btn-*` is `px-6 py-3` so every compact button must override it. Ad hoc families: ResultCard `QUIET_BTN` const (ResultCard.jsx:18), the done tile (ResultCard.jsx:1306), the Mark-done pill (App.jsx:2740), the tab pills (2709), filter chips (2471-2478), `select all` (2489), icon buttons `p-1.5 rounded-input text-muted hover:text-ink hover:bg-paper3` (ClipEditor.jsx:1296, 1563, 1616-1621; AudioEditor.jsx:343-345; ReframeEditor.jsx:410), text links (`text-xs text-muted underline`, SubtitleModal.jsx ~716). `btn-danger` is used 4x while destructive actions elsewhere use `text-danger` ad hoc (ClipEditor.jsx:1621, RecentProjects.jsx:144, AudioEditor.jsx:345).

15. **Icon-only and hover-only buttons with no visible label, and recycled icons.**
    Undo/redo, move up/down, split, delete segment, show in source, header X (ClipEditor.jsx:1563-1564, 1616-1621, 1296), audio chain row buttons (AudioEditor.jsx:343-345), copy buttons (ResultCard.jsx:1147, 1172) have `aria-label` only, no `title`, so mouse users get no tooltip. Framing X has neither (ReframeEditor.jsx:410). Grid video icons (open in workspace, safe zones, before/after) are `opacity-0` until hover (ResultCard.jsx:1012). RecentProjects delete/folder are hover-only (RecentProjects.jsx:144). `Wand2` is used for `edit hook`, `auto edit`, `suggested fix`, `camera cuts`, `rewrite with AI` (ResultCard.jsx:1237, 1260, 1083; AudioEditor.jsx:298; ReframeEditor.jsx:513). `X` means close, reject, clear selection and dismiss (App.jsx:2698, 2510, 2520, 2431).

### Also worth noting (below the cut)
- Destructive-confirm styles differ: native `window.confirm` for delete/stop project and remove key (RecentProjects.jsx:61, 70; SettingsPage.jsx:352), inline discard banner in Trim (ClipEditor.jsx:1291), nothing for `delete segment`, `remove hook`, `remove captions`.
- Trim exposes the render path as jargon (`PATH · FAST RECUT` / `FULL RE-FRAME`, ClipEditor.jsx:1265-1272) while no other tab says how heavy its apply is.
- Grid-card video autoloops after the end (`onEnded` → `play()`, ResultCard.jsx:994-996) and DraftPlayer has `loop` (DraftPlayer.jsx last line); ProcessingAnimation autoplays by design (ProcessingAnimation.jsx:133).
- Two layouts per editor (overlay vs tab) mean every fix has to be made twice until the legacy overlays go (App.jsx:2878-2897, ResultCard.jsx:1476-1511).

---------------------------------------------------------------------------

## 3. Proposed single layout convention for all editor tabs

```
+--------------------------------------------------------------------------------+
| [<- clips]  clip #8 · 1/10 · [< prev clip] [next clip >]   tabs...   [Next: X ->]|   header
+----------------+---------------------------------------------------------------+
|                |  <Tab name>   (one h2, = tab label, + 1-line hint)  [revert]   |   panel header
|   VIEWPORT     |---------------------------------------------------------------|
|   9:16 draft   |  panel body (scrolls)                                          |
|   player       |                                                               |
|   (LEFT, 1/3)  |---------------------------------------------------------------|
|                |  TIMELINE DOCK (Trim, Framing, Audio only)                     |
|                |---------------------------------------------------------------|
|                |  status (left)                         [Apply <noun>] primary  |   panel footer
+----------------+---------------------------------------------------------------+
```

Rules:
- **Viewport**: always the left column, same size, same component (DraftPlayer). No second 9:16 video in any tab. Trim's source monitor becomes a panel inside the body (it is an input, not the output), Framing's zone overlay is drawn over DraftPlayer or lives in the panel, labelled "source".
- **Timeline**: one dock slot at the bottom of the right column, below the panel body, above the footer. Trim = clip track + source track, Framing = zones, Audio = clipping strip. Tabs without time-based editing leave the slot empty (no placeholder).
- **Panel**: right column, scrolls; heading is exactly the tab label, no eyebrow, no duplicate X.
- **Primary action**: exactly one per tab, bottom-right of the panel footer, `btn-primary`, label `apply <tab noun>` (apply trim / apply framing / apply subtitles / apply hook / apply audio). Disabled when clean. Busy state = spinner + `applying…` (unicode ellipsis) + elapsed seconds. Clip tab has no primary in the panel (autosave, show a `saved` readout).
- **Save**: always stays on the current tab. Never navigates away.
- **Next step**: header right, `Next: Framing →`. Style rule: `btn-ghost` while the current tab is dirty; `btn-primary` when it is clean. So only one gold button is ever on screen. Last tab: `Mark done & next clip`.
- **Close**: one control, header left, `← clips` (btn-ghost), same as Esc. If any tab is dirty: inline confirm bar `Discard unsaved changes? [Discard] [Keep editing]` (reuse the pattern at ClipEditor.jsx:1291). Switching tabs with a dirty tab uses the same rule (or keeps the draft; pick one). No per-tab `cancel`; replace it with `revert` (btn-quiet, panel header right, only when dirty).
- **Clip stepping**: label `prev clip` / `next clip`, grouped with the status readout (left/centre), never next to the next-step button. Keys: Alt+←/→ (or PageUp/PageDown); plain ←/→ = frame step wherever there is a timeline.
- **Done**: one toggle, `Mark done` / `Done ✓`, top bar only. Grid tile uses the same words.
- **Text fields**: two kinds only. Metadata (title, description) autosaves on blur and shows `saved`. Everything that changes the render (hook text, caption text) is applied by the tab's primary, and the tab is marked dirty.
- **Progress**: one `BusyButton` pattern for every apply, one thin top-bar bar (make it 3-4px), one wording: `applying…`.
- **Casing**: lowercase for buttons, headings and labels (matches design.md and the majority of the code); tab labels follow (`trim`, `framing`, …) or all stay Title Case, but pick one and apply it to tabs, grid tiles, and headings.

### Button hierarchy (keep existing classnames)
| Role | Class | Where |
|---|---|---|
| Primary | `btn-primary` (index.css:188) | one per screen: panel Apply, or Next when clean, or modal confirm |
| Secondary | `btn-ghost` (201) | Next while dirty, prev/next clip, close, copy all, download all, apply-to-all |
| Tertiary / toolbar | `btn-quiet` (214) | in-panel tools: mark in/out, split, snap, revert, hide source |
| Danger | `btn-danger` (223) | delete project, remove captions/hook/audio fix, delete segment (text-only usages become this) |
| New: size | `btn-sm` = `px-3 py-1.5 text-xs` (replaces ~15 ad hoc paddings) | any dense bar |
| New: icon | `btn-icon` = `p-1.5 rounded-input text-muted hover:text-ink hover:bg-paper3` plus a required `title` | undo/redo, row actions, X |
| Keep as-is | `.badge-*`, `.eyebrow`, `.readout`, tab pill (2709) | not buttons |
| Retire | `QUIET_BTN` const (ResultCard.jsx:18) → `btn-quiet` tile variant; done tile (1306), Mark-done pill (App.jsx:2740) → `btn-ghost` with `aria-pressed` and an ok tint |

---------------------------------------------------------------------------

## 4. Ordered change list (each is one sitting)

Overlaps with your existing plan are marked [PLAN].

1. **Add `.btn-sm` and `.btn-icon` to `index.css`**, keep all four existing classes. No behaviour change; unblocks everything below. (index.css)
2. **Replace ad hoc paddings with `btn-sm`** in the workspace bar and editor files: App.jsx (2698-2749, 2359-2370, 2500-2517), ClipEditor.jsx, ReframeEditor.jsx, SubtitleModal.jsx, HookModal.jsx, AudioEditor.jsx, ChecklistModal.jsx. Mechanical; screenshot diff only.
3. **Strings pass**: one casing rule, `…` not `...`, drop `ok` (use `done`), `generating...`→`applying…`, `saving...`→`applying…`. Files: App.jsx (2631-2644, 2367, 2371, 2590, 2740), SubtitleModal.jsx:696, HookModal.jsx:385, ResultCard.jsx:1232-1263, ReframeEditor.jsx. Also rename grid tiles to the tab names and fix numbering (Audio=5, Check=6, add Audio tile) at ResultCard.jsx:1211-1251; give the Clip tab key 7 (App.jsx:592).
4. **Primary labels** `apply trim|framing|subtitles|hook|audio`: ClipEditor.jsx:1738 (keep the fast/full distinction as a hint line), ReframeEditor.jsx:542, SubtitleModal.jsx:696, HookModal.jsx:385, AudioEditor.jsx:374. For Audio, move the empty-chain case to a separate `btn-danger btn-sm` "remove audio fix" instead of mutating the primary.
5. **Panel headings = tab label, drop the headers' duplicates in shell mode**: hide the Trim header block and its X (ClipEditor.jsx:1257-1303) when `shell`, hide the Framing header X (ReframeEditor.jsx:410) when `shell`, make Modal inline title `lowercase` and add an inline title to AudioEditor. Move Trim's duration/PATH readouts into the status area.
6. **One close path** [PLAN-adjacent]: add `dirty` registration to `WorkspaceProvider` (lib/workspace.jsx) via `useWorkspaceDirty(isDirty)`; each editor calls it; App.jsx header `close` (2698), Esc (604-606) and tab switch (2709) consult it and show the shared discard bar. Remove per-tab `cancel` buttons (ClipEditor.jsx:1729, ReframeEditor.jsx:539, SubtitleModal.jsx:686, HookModal.jsx:364) in shell mode, add `revert` (btn-quiet) when dirty.
7. **One primary at a time** [PLAN: next step]: in App.jsx:2723-2737 make the next-step button `btn-ghost` while `dirty`, `btn-primary` otherwise, label `Next: <tab> →`; move prev/next clip next to the status readout (2700-2703) with labels `prev clip` / `next clip`. Make Apply stay on the current tab (already the case for 4 of 5; verify Trim `onCreated` jumps to the new clip, ClipEditor/App.jsx:2767-2772, which should be confirmed or stay explicit).
8. **Viewport left** [PLAN]: swap the two columns in EditorShell.jsx (aside first, `order-first`, widths 1/3 | 2/3). One-line change plus checking Hook overlay positioning (App.jsx:2755).
9. **Kill the second video in shell**: remove the invisible placeholder and hidden video in AudioEditor.jsx:273 (drive the analysis from DraftPlayer/workspace time instead), render Trim's source monitor as a labelled panel ("source"), and in Framing label its canvas "source · drag the window". (3 files, do as 3 tiny commits.)
10. **Timeline dock slot** [PLAN: toward EditorShell]: add a `timeline` prop to `EditorShell` rendered under the panel; move ClipEditor's clip track (re-enable it in shell instead of `!shell &&`, ClipEditor.jsx:1452/1483), ReframeEditor's Timeline, AudioEditor's ClipStrip into it, wired to `useWorkspace().time`.
11. **No autoplay** [PLAN]: remove the grid loop restart (ResultCard.jsx:994-996, `onEnded` → no `play()`), set `loop={false}` on DraftPlayer (DraftPlayer.jsx last line) and make sure workspace `onLoadedMetadata` keeps pausing (ResultCard.jsx:963-968 already does for focus). Leave ProcessingAnimation alone.
12. **Single key map**: new `lib/workspaceKeys.js` with the table (tabs 1-7, Space/J/K/L transport on every tab, Alt+←/→ clips, `z` for safe zones instead of `s`, `[ ]` nudge), consumed by App.jsx:592-612, ClipEditor.jsx:903-957, ReframeEditor.jsx:299-304. Add a `?` overlay that replaces the three inline legends (ClipEditor.jsx:1706, ReframeEditor.jsx footer, App.jsx:2590 label).
13. **BusyButton + bulk progress**: small component (spinner, `applying…`, elapsed, optional progress bar) used by the five apply buttons and both apply-to-all buttons (SubtitleModal.jsx:704, HookModal.jsx:404). Thicken RenderProgressBar (RenderOverlay.jsx:78-90). Replace the Framing whole-panel spinner (ReframeEditor.jsx:429) with a skeleton plus the same message.
14. **IconButton**: component enforcing `title` + `aria-label`; apply to ClipEditor.jsx:1296, 1563-1564, 1616-1621, AudioEditor.jsx:343-345, ResultCard.jsx:1147, 1172, ReframeEditor.jsx:410. Stop hover-only reveal for the three grid-video icons and the project delete/folder icons (or at least show them on keyboard focus and in a context menu). Replace `Wand2` on `edit hook` with a text icon, keep it for AI actions only.
15. **Destructive pattern**: replace `window.confirm` (RecentProjects.jsx:61, 70; SettingsPage.jsx:352) with the shared inline/modal confirm, restyle `remove captions`/`remove hook`/`delete segment` as `btn-danger btn-sm` or `btn-icon` with a danger tint.
16. **Meta editing**: in ResultCard.jsx:1079 remove the `done` button from the click-to-edit variant (autosave already covers it) or use it only to blur the field; keep `saved` readout.
17. **Later: EditorShell** [PLAN]: once 5-10 land, fold header, panel header, footer slots and dirty registration into `EditorShell` props (`title`, `dirty`, `onApply`, `applyLabel`, `timeline`, `children`), then delete the `shell`/`inline` branches and the legacy overlay mounts (App.jsx:2878-2897, ResultCard.jsx:1476-1511).

Suggested order of value per effort: 1-3 (cosmetic consistency, a day), 6-7 (removes the real confusion about saving/leaving), 8-10 (layout), 11-12 (behaviour), 13-17 (polish and cleanup).
