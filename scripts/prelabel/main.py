from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
import wave
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from mistralai.client import Mistral
from mutagen import File as MutagenFile


DEFAULT_MODEL = "voxtral-mini-latest"
DEFAULT_TIMEOUT_MS = 1_200_000
SUPPORTED_CHANNEL_COUNT = 2


@dataclass(frozen=True)
class AudioMetadata:
    filename: str
    duration_ms: int
    sample_rate: int
    channel_count: int


@dataclass(frozen=True)
class Segment:
    channel_index: int
    start_ms: int
    end_ms: int
    transcript: str


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description=(
            "Split a two-channel audio file by channel, transcribe each mono channel "
            "with Voxtral, and write labelaudio compatible JSON."
        )
    )
    parser.add_argument("audio_path", type=Path, help="Path to a two-channel audio file.")
    parser.add_argument(
        "-o",
        "--output",
        type=Path,
        help="Output JSON path. Defaults to <audio stem>.annotations.json next to the input.",
    )
    parser.add_argument(
        "--model",
        default=os.environ.get("VOXTRAL_MODEL", DEFAULT_MODEL),
        help=f"Mistral transcription model. Defaults to {DEFAULT_MODEL}.",
    )
    parser.add_argument(
        "--timeout-ms",
        type=int,
        default=int(os.environ.get("MISTRAL_TIMEOUT_MS", str(DEFAULT_TIMEOUT_MS))),
        help="Mistral client timeout in milliseconds.",
    )
    parser.add_argument(
        "--keep-temp",
        action="store_true",
        help="Keep split mono audio files beside the output for debugging.",
    )
    return parser.parse_args()


def load_environment() -> None:
    project_env = Path(__file__).resolve().parent / ".env"
    load_dotenv(project_env)
    load_dotenv()


def resolve_paths(audio_path: Path, output_path: Path | None) -> tuple[Path, Path]:
    audio = audio_path.expanduser().resolve()
    if not audio.exists():
        raise FileNotFoundError(f"Audio file not found: {audio}")

    output = (
        output_path.expanduser().resolve()
        if output_path
        else audio.with_name(f"{audio.stem}.annotations.json")
    )
    output.parent.mkdir(parents=True, exist_ok=True)
    return audio, output


def read_audio_metadata(audio_path: Path) -> AudioMetadata:
    audio = MutagenFile(audio_path)
    info = getattr(audio, "info", None)
    duration = getattr(info, "length", None)
    sample_rate = getattr(info, "sample_rate", None)
    channel_count = getattr(info, "channels", None)

    if duration is not None and sample_rate is not None and channel_count is not None:
        if channel_count != SUPPORTED_CHANNEL_COUNT:
            raise ValueError(
                f"Expected {SUPPORTED_CHANNEL_COUNT} channels, got {channel_count}: {audio_path}"
            )

        return AudioMetadata(
            filename=audio_path.name,
            duration_ms=round(float(duration) * 1000),
            sample_rate=int(sample_rate),
            channel_count=int(channel_count),
        )

    if audio_path.suffix.lower() == ".wav":
        return read_wav_metadata(audio_path)

    raise ValueError(f"Could not read audio metadata: {audio_path}")


def read_wav_metadata(audio_path: Path) -> AudioMetadata:
    with wave.open(str(audio_path), "rb") as source:
        channel_count = source.getnchannels()
        if channel_count != SUPPORTED_CHANNEL_COUNT:
            raise ValueError(
                f"Expected {SUPPORTED_CHANNEL_COUNT} channels, got {channel_count}: {audio_path}"
            )

        sample_rate = source.getframerate()
        frame_count = source.getnframes()
        duration_ms = round((frame_count / sample_rate) * 1000)

    return AudioMetadata(
        filename=audio_path.name,
        duration_ms=duration_ms,
        sample_rate=sample_rate,
        channel_count=channel_count,
    )


def split_audio_by_channel(audio_path: Path, output_dir: Path) -> list[Path]:
    ffmpeg_path = find_ffmpeg()
    if ffmpeg_path:
        return split_with_ffmpeg(ffmpeg_path, audio_path, output_dir)

    if audio_path.suffix.lower() == ".wav":
        return split_stereo_wav(audio_path, output_dir)

    raise RuntimeError(
        "ffmpeg is required to split non-WAV audio files. "
        "Install ffmpeg on PATH or set FFMPEG_BIN."
    )


def find_ffmpeg() -> str | None:
    candidates = [
        os.environ.get("FFMPEG_BIN"),
        shutil.which("ffmpeg"),
    ]
    seen: set[str] = set()
    for candidate in candidates:
        if not candidate or candidate in seen:
            continue
        seen.add(candidate)

        executable = resolve_executable(candidate)
        if not executable:
            continue

        try:
            result = subprocess.run(
                [executable, "-version"],
                check=False,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=15,
            )
        except (OSError, subprocess.TimeoutExpired):
            continue

        if result.returncode == 0:
            return executable

    return None


def resolve_executable(candidate: str) -> str | None:
    expanded = str(Path(candidate).expanduser())
    if "/" not in expanded:
        resolved = shutil.which(expanded)
        return resolved

    path = Path(expanded)
    if path.exists() and os.access(path, os.X_OK):
        return str(path)

    return None


def split_with_ffmpeg(ffmpeg_path: str, audio_path: Path, output_dir: Path) -> list[Path]:
    mono_paths = [output_dir / f"{audio_path.stem}.ch{index + 1}.flac" for index in range(2)]
    command = [
        ffmpeg_path,
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-i",
        str(audio_path),
        "-filter_complex",
        "[0:a]pan=mono|c0=c0[ch0];[0:a]pan=mono|c0=c1[ch1]",
        "-map",
        "[ch0]",
        "-c:a",
        "flac",
        str(mono_paths[0]),
        "-map",
        "[ch1]",
        "-c:a",
        "flac",
        str(mono_paths[1]),
    ]

    result = subprocess.run(
        command,
        check=False,
        capture_output=True,
        text=True,
    )
    if result.returncode != 0:
        message = result.stderr.strip() or result.stdout.strip() or "unknown ffmpeg error"
        raise RuntimeError(f"ffmpeg split failed: {message}")

    return mono_paths


def split_stereo_wav(audio_path: Path, output_dir: Path) -> list[Path]:
    mono_paths = [output_dir / f"{audio_path.stem}.ch{index + 1}.wav" for index in range(2)]

    with wave.open(str(audio_path), "rb") as source:
        channel_count = source.getnchannels()
        if channel_count != SUPPORTED_CHANNEL_COUNT:
            raise ValueError(
                f"Expected {SUPPORTED_CHANNEL_COUNT} channels, got {channel_count}: {audio_path}"
            )

        sample_width = source.getsampwidth()
        frame_rate = source.getframerate()
        compression_type = source.getcomptype()
        if compression_type != "NONE":
            raise ValueError(f"Only uncompressed PCM WAV is supported, got {compression_type}.")

        outputs = [wave.open(str(path), "wb") for path in mono_paths]
        try:
            for output in outputs:
                output.setnchannels(1)
                output.setsampwidth(sample_width)
                output.setframerate(frame_rate)

            frame_width = channel_count * sample_width
            while True:
                frames = source.readframes(16_384)
                if not frames:
                    break

                channel_bytes = [bytearray(), bytearray()]
                for offset in range(0, len(frames), frame_width):
                    frame = frames[offset : offset + frame_width]
                    if len(frame) < frame_width:
                        continue
                    channel_bytes[0].extend(frame[0:sample_width])
                    channel_bytes[1].extend(frame[sample_width : sample_width * 2])

                for index, output in enumerate(outputs):
                    output.writeframes(channel_bytes[index])
        finally:
            for output in outputs:
                output.close()

    return mono_paths


def transcribe_channel(
    client: Mistral,
    model: str,
    channel_path: Path,
    channel_index: int,
) -> list[Segment]:
    with channel_path.open("rb") as audio_file:
        response = client.audio.transcriptions.complete(
            model=model,
            file={
                "content": audio_file,
                "file_name": channel_path.name,
            },
            timestamp_granularities=["segment"],
        )

    segments = getattr(response, "segments", None) or []
    parsed_segments: list[Segment] = []
    for segment in segments:
        start = getattr(segment, "start", None)
        end = getattr(segment, "end", None)
        text = (getattr(segment, "text", "") or "").strip()
        if start is None or end is None:
            continue

        start_ms = max(0, round(float(start) * 1000))
        end_ms = max(start_ms, round(float(end) * 1000))
        if end_ms <= start_ms:
            continue

        parsed_segments.append(
            Segment(
                channel_index=channel_index,
                start_ms=start_ms,
                end_ms=end_ms,
                transcript=text,
            )
        )

    return parsed_segments


def build_annotation_export(metadata: AudioMetadata, segments: list[Segment]) -> dict[str, Any]:
    now = datetime.now(timezone.utc).isoformat()
    channels = [
        {"id": "ch_1", "index": 0, "name": "Speaker 1"},
        {"id": "ch_2", "index": 1, "name": "Speaker 2"},
    ]
    segment_items: list[dict[str, Any]] = []

    sorted_segments = sorted(
        segments,
        key=lambda item: (item.channel_index, item.start_ms, item.end_ms),
    )
    for index, segment in enumerate(sorted_segments, start=1):
        channel_id = f"ch_{segment.channel_index + 1}"
        start_ms = min(segment.start_ms, metadata.duration_ms)
        end_ms = min(segment.end_ms, metadata.duration_ms)
        if end_ms <= start_ms:
            continue

        segment_item: dict[str, Any] = {
            "id": f"voxtral_{channel_id}_{index:06d}",
            "channelId": channel_id,
            "startMs": start_ms,
            "endMs": end_ms,
            "labels": {},
            "source": "vad",
            "createdAt": now,
            "updatedAt": now,
        }
        if segment.transcript:
            segment_item["transcript"] = segment.transcript
        segment_items.append(segment_item)

    return {
        "audio": {
            "filename": metadata.filename,
            "durationMs": metadata.duration_ms,
            "sampleRate": metadata.sample_rate,
            "channelCount": metadata.channel_count,
        },
        "channels": channels,
        "segments": segment_items,
    }


def write_json(payload: dict[str, Any], output_path: Path) -> None:
    output_path.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )


def run() -> int:
    load_environment()
    args = parse_args()
    api_key = os.environ.get("MISTRAL_API_KEY")
    if not api_key:
        raise RuntimeError("MISTRAL_API_KEY is required. Add it to scripts/prelabel/.env.")

    audio_path, output_path = resolve_paths(args.audio_path, args.output)
    metadata = read_audio_metadata(audio_path)
    client = Mistral(api_key=api_key, timeout_ms=args.timeout_ms)

    if args.keep_temp:
        temp_dir_context = None
        temp_dir = output_path.with_suffix("")
        temp_dir.mkdir(parents=True, exist_ok=True)
    else:
        temp_dir_context = tempfile.TemporaryDirectory(prefix="labelaudio-prelabel-")
        temp_dir = Path(temp_dir_context.name)

    try:
        print(f"Splitting {audio_path} into mono channels...", file=sys.stderr)
        channel_paths = split_audio_by_channel(audio_path, temp_dir)

        all_segments: list[Segment] = []
        for channel_index, channel_path in enumerate(channel_paths):
            print(
                f"Transcribing channel {channel_index + 1} with {args.model}...",
                file=sys.stderr,
            )
            channel_segments = transcribe_channel(
                client=client,
                model=args.model,
                channel_path=channel_path,
                channel_index=channel_index,
            )
            print(
                f"Channel {channel_index + 1}: {len(channel_segments)} segments",
                file=sys.stderr,
            )
            all_segments.extend(channel_segments)

        payload = build_annotation_export(metadata, all_segments)
        write_json(payload, output_path)
        print(f"Wrote {len(payload['segments'])} segments to {output_path}", file=sys.stderr)
        return 0
    finally:
        if temp_dir_context is not None:
            temp_dir_context.cleanup()


def main() -> None:
    try:
        raise SystemExit(run())
    except Exception as error:
        print(f"error: {error}", file=sys.stderr)
        raise SystemExit(1) from error


if __name__ == "__main__":
    main()
