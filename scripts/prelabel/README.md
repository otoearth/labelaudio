# labelaudio prelabel

Generate labelaudio compatible prelabel JSON from a two-channel audio file.

The script splits stereo audio into one mono file per channel, calls Mistral Voxtral
transcription with `timestamp_granularities=["segment"]`, and converts each returned
segment into a `source: "vad"` annotation segment with optional transcript text.
Non-WAV inputs require `ffmpeg` on `PATH`.
If multiple ffmpeg installs exist, set `FFMPEG_BIN` in `.env`.

## Setup

```bash
cd scripts/prelabel
uv sync
cp .env.template .env
```

Set `MISTRAL_API_KEY` in `.env`.

## Usage

```bash
uv run python main.py audio.wav
```

The default output is `audio.annotations.json`. You can override it:

```bash
uv run python main.py audio.wav --output ./audio.annotations.json
```
