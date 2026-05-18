# labelaudio

labelaudio is a browser-based multi-channel audio labeling tool. It provides a precise timeline UI for inspecting waveforms, spectrograms, and conversation segments while creating, editing, labeling, and exporting audio segments.

<img src="docs/assets/labelaudio_sc.jpg" alt="labelaudio screenshot" width="960">

## Features

- Load and inspect multi-channel audio
- Navigate with waveform tracks, spectrograms, a timeline, and a full-audio minimap
- Create, move, resize, split, duplicate, merge, and delete segments
- View and edit transcripts per segment
- Switch between Tracks and Conversation views
- Configure label taxonomies with JSON
- Import and export annotation JSON
- Save complete `.labelaudio` projects with embedded audio, label config, and editing state
- Restore browser checkpoints from IndexedDB with localStorage fallback

## Requirements

- Node.js 20.9.0 or newer
- npm

## Setup

```bash
npm ci
cp .env.template .env.local
npm run dev
```

After the development server starts, open `http://localhost:3000`.

Use `NEXT_PUBLIC_LABEL_CONFIG_ID` in `.env.local` to choose the default label config:

```env
NEXT_PUBLIC_LABEL_CONFIG_ID=general-audio-tagging
```

Built-in label configs:

- `general-audio-tagging`
- `emotion-labeling`

Private label configs can be added without committing them to the repository:

- Put local-only JSON files in `.config/label-configs/*.json`.
- Or set `LABELAUDIO_PRIVATE_LABEL_CONFIG_B64` to a base64-encoded label config JSON value.
- Set `NEXT_PUBLIC_LABEL_CONFIG_ID` to the private config id when you want it to be the default.

## Commands

```bash
npm run dev      # Start the development server
npm run build    # Build for production
npm run start    # Start the production server
npm run lint     # Run ESLint
```

## Basic Usage

1. Click `Demo` to load the sample audio, or click `Audio` to load your own audio file.
2. In Tracks view, drag across a waveform to create a segment. A single click moves the playhead.
3. Select a segment and fill in labels or notes in the segment panel.
4. Edit transcripts from the track transcript lane or from Conversation view.
5. Click `Export` to download annotation JSON.
6. Use the filename menu and click `Save Project` to save a `.labelaudio` project with embedded audio.

Common controls:

- `Space`: Play / pause
- `Esc`: Close panel or clear selection
- `Tab` / `Shift+Tab`: Select next / previous segment
- `Cmd+D` / `Ctrl+D`: Duplicate selected segments
- `M`: Merge selected segments
- `Delete` / `Backspace`: Delete selected segments
- `Cmd+Z` / `Ctrl+Z`: Undo
- `Shift+Cmd+Z` / `Shift+Ctrl+Z`: Redo
- `Cmd+S` / `Ctrl+S`: Save project
- `Shift + Click`: Multi-select segments in the same channel
- `Alt + Click`: Split a segment
- `Z`: Toggle full-height display for the hovered track
- `Cmd/Ctrl + Drag`: Fine-adjust segment boundaries
- `Cmd/Ctrl + Wheel`: Zoom the timeline

## Import and Export Format

Exported annotation JSON uses this structure:

```json
{
  "audio": {
    "filename": "example.wav",
    "durationMs": 120000,
    "sampleRate": 48000,
    "channelCount": 2
  },
  "channels": [
    { "id": "ch_1", "index": 0, "name": "Speaker 1" },
    { "id": "ch_2", "index": 1, "name": "Speaker 2" }
  ],
  "segments": [
    {
      "id": "segment_001",
      "channelId": "ch_1",
      "startMs": 1200,
      "endMs": 2300,
      "transcript": "optional transcript",
      "labels": {},
      "source": "manual",
      "createdAt": "2026-01-01T00:00:00.000Z",
      "updatedAt": "2026-01-01T00:00:00.000Z"
    }
  ]
}
```

Imports accept `segments` or a top-level array. Time fields can be named `startMs`, `start_ms`, `start`, or `begin`, and `endMs`, `end_ms`, `end`, or `stop`. Decimal values that look like seconds are converted to milliseconds.

## Label Configs

The label UI and completion logic are generated from JSON config. Domain-specific label values should live in config files, not in TypeScript code.

Built-in config files live in `src/config/*.json`. Local private configs can live in `.config/label-configs/*.json`, and deployment-only configs can be provided through `LABELAUDIO_PRIVATE_LABEL_CONFIG_B64`. You can also load an external JSON file from `Label Config > Load From File`.

Minimal example:

```json
{
  "id": "custom-labels",
  "displayName": "Custom labels",
  "primaryField": "type",
  "unlabeledStyle": {
    "color": "oklch(0.76 0.14 80)",
    "prefix": "?",
    "label": "Unlabeled"
  },
  "fields": [
    {
      "id": "type",
      "label": "Type",
      "kind": "choice",
      "layout": "primary",
      "required": true,
      "options": [
        { "value": "Speech", "label": "Speech", "prefix": "S" },
        { "value": "Noise", "label": "Noise", "prefix": "N" }
      ]
    }
  ]
}
```

Supported field kinds:

- `choice`
- `textarea`
- `checkbox`

Supported layouts:

- `primary`
- `row`
- `notes`

Use `visibleWhen` and `optionsBy` to show fields or option lists conditionally based on another field value.

## Project Files

`.labelaudio` files are zip-based project archives. A saved project includes:

- `project.json`: Restorable project state
- `annotations.json`: Exportable annotations
- `label-config.json`: Label config used when the project was saved
- `audio/*`: Embedded audio file

Browser checkpoints are temporary recovery data. Use `Save Project` when you want a durable project file.

## Directory Layout

```text
app/                    Next.js App Router page and global CSS
src/components/          Annotation UI components
src/hooks/               Audio engine and keyboard shortcuts
src/lib/                 Import/export, labels, persistence, and rendering helpers
src/store/               Zustand store
src/config/              Built-in label config JSON files
src/types/               TypeScript type definitions
public/assets/           Demo audio and demo annotations
```

## Development Notes

- Segment boundaries are stored in milliseconds.
- Exported labels are normalized into the `labels` object.
- Segment completion is derived from the active label config's `required` and `visibleWhen` rules.
- Audio decoding and playback use the browser Web Audio API.

## Demo Assets

The demo audio files bundled in `public/assets` are sampled from otoSpeech. Their licensing follows the otoSpeech dataset terms: <https://huggingface.co/datasets/otoearth/otoSpeech-full-duplex-280h>.