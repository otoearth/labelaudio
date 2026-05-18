"use client";

import { useState } from "react";
import {
  Pause,
  Play,
  Repeat,
  Repeat1,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward,
  VolumeX,
  ZoomIn,
  ZoomOut
} from "lucide-react";
import { formatTimecode, parseTimecode } from "@/lib/time";
import { useAnnotationStore } from "@/store/annotation-store";

const MIN_SPEED = 0.1;
const MAX_SPEED = 16;

function formatSpeedValue(value: number) {
  const rounded = Math.round(value * 100) / 100;
  if (Number.isInteger(rounded)) {
    return rounded.toFixed(1);
  }

  return rounded.toFixed(2).replace(/0$/, "");
}

function formatSpeedLabel(value: number) {
  return `${formatSpeedValue(value)}x`;
}

function parseSpeedText(value: string) {
  const normalized = value.trim().replace(/x$/i, "");
  return Number(normalized);
}

export function Transport(props: {
  togglePlayback: () => void;
  toStart: () => void;
  toEnd: () => void;
  seek: (ms: number) => void;
}) {
  const metadata = useAnnotationStore((state) => state.metadata);
  const currentMs = useAnnotationStore((state) => state.currentMs);
  const isPlaying = useAnnotationStore((state) => state.isPlaying);
  const speed = useAnnotationStore((state) => state.speed);
  const playbackMode = useAnnotationStore((state) => state.playbackMode);
  const muteNonSegment = useAnnotationStore((state) => state.muteNonSegment);
  const setSpeed = useAnnotationStore((state) => state.setSpeed);
  const setPlaybackMode = useAnnotationStore((state) => state.setPlaybackMode);
  const toggleMuteNonSegment = useAnnotationStore(
    (state) => state.toggleMuteNonSegment
  );
  const zoomVisibleRange = useAnnotationStore((state) => state.zoomVisibleRange);
  const undo = useAnnotationStore((state) => state.undo);
  const redo = useAnnotationStore((state) => state.redo);
  const historyCount = useAnnotationStore((state) => state.history.length);
  const redoCount = useAnnotationStore((state) => state.future.length);

  const [timeText, setTimeText] = useState(formatTimecode(0));
  const [editingTime, setEditingTime] = useState(false);
  const [timeError, setTimeError] = useState("");
  const [speedText, setSpeedText] = useState(formatSpeedLabel(speed));
  const [editingSpeed, setEditingSpeed] = useState(false);
  const currentTimecode = formatTimecode(currentMs);
  const [currentTimeWhole, currentTimeMs = "000"] = currentTimecode.split(".");
  const currentTimePrefix = currentTimeWhole.slice(0, -2);
  const currentTimeSeconds = currentTimeWhole.slice(-2);
  const durationTimecode = metadata ? formatTimecode(metadata.durationMs) : "--:--:--.---";
  const progress =
    metadata && metadata.durationMs > 0
      ? Math.min(100, Math.max(0, (currentMs / metadata.durationMs) * 100))
      : 0;

  function commitTimecode() {
    const parsed = parseTimecode(timeText);
    if (parsed === null) {
      setTimeError("Use hh:mm:ss.SSS");
      return false;
    }

    const duration = metadata?.durationMs ?? 0;
    const nextMs = Math.min(Math.max(0, parsed), duration);
    props.seek(nextMs);
    setTimeText(formatTimecode(nextMs));
    setTimeError("");
    setEditingTime(false);
    return true;
  }

  function commitSpeed() {
    const parsed = parseSpeedText(speedText);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setSpeedText(formatSpeedLabel(speed));
      setEditingSpeed(false);
      return false;
    }

    const nextSpeed = Math.min(MAX_SPEED, Math.max(MIN_SPEED, parsed));
    setSpeed(nextSpeed);
    setSpeedText(formatSpeedLabel(nextSpeed));
    setEditingSpeed(false);
    return true;
  }

  return (
    <div className="transport" aria-label="Audio controls">
      <div className="transport-group primary">
        <button className="icon-button" onClick={props.toStart} title="Back to beginning">
          <SkipBack size={18} />
        </button>
        <button
          className="play-button"
          onClick={props.togglePlayback}
          title={isPlaying ? "Pause" : "Play"}
          disabled={!metadata}
        >
          {isPlaying ? <Pause size={20} /> : <Play size={20} />}
          <span>{isPlaying ? "Pause" : "Play"}</span>
        </button>
        <button className="icon-button" onClick={props.toEnd} title="Jump to end">
          <SkipForward size={18} />
        </button>
      </div>

      <div className="timecode-field">
        {editingTime ? (
          <input
            aria-label="Current time"
            autoFocus
            value={timeText}
            onChange={(event) => {
              setTimeText(event.target.value);
              setTimeError("");
            }}
            onBlur={commitTimecode}
            onKeyDown={(event) => {
              if (event.key === "Enter" && commitTimecode()) {
                event.currentTarget.blur();
              }
            }}
            aria-invalid={Boolean(timeError)}
          />
        ) : (
          <button
            className="timecode-display"
            type="button"
            onClick={() => {
              setTimeText(formatTimecode(currentMs));
              setTimeError("");
              setEditingTime(true);
            }}
            disabled={!metadata}
            aria-label="Edit current time"
          >
            <span className="timecode-main">{currentTimePrefix}</span>
            <span className="timecode-seconds">{currentTimeSeconds}</span>
            <span className="timecode-ms">.{currentTimeMs}</span>
            <span className="timecode-meta">
              <span>{durationTimecode}</span>
              <span className="timecode-progress" aria-hidden>
                <span style={{ width: `${progress}%` }} />
              </span>
            </span>
          </button>
        )}
        {timeError ? <em>{timeError}</em> : null}
      </div>

      <div className="transport-tools">
        <div className="speed-field">
          {editingSpeed ? (
            <input
              aria-label="Speed"
              autoFocus
              className="speed-input"
              inputMode="decimal"
              value={speedText}
              onChange={(event) => {
                setSpeedText(event.target.value);
              }}
              onBlur={() => {
                commitSpeed();
              }}
              onClick={(event) => event.currentTarget.select()}
              onFocus={(event) => event.currentTarget.select()}
              onKeyDown={(event) => {
                if (event.key === "Enter" && commitSpeed()) {
                  event.currentTarget.blur();
                } else if (event.key === "Escape") {
                  setSpeedText(formatSpeedLabel(speed));
                  setEditingSpeed(false);
                  event.currentTarget.blur();
                }
              }}
            />
          ) : (
            <button
              aria-label="Edit speed"
              className="speed-display"
              type="button"
              onClick={() => {
                setSpeedText(formatSpeedLabel(speed));
                setEditingSpeed(true);
              }}
            >
              {formatSpeedLabel(speed)}
            </button>
          )}
        </div>

        <div className="transport-group transport-audit-group">
          <button
            className={
              muteNonSegment
                ? "transport-action-button active"
                : "transport-action-button"
            }
            type="button"
            onClick={toggleMuteNonSegment}
            disabled={!metadata}
            aria-pressed={muteNonSegment}
            title="Mute audio outside segments"
          >
            <VolumeX size={14} />
            Mute Non-Segment
          </button>
        </div>

        <span className="transport-separator" aria-hidden />

        <div className="segmented-control" aria-label="Playback mode">
          <button
            className={playbackMode === "once" ? "active" : ""}
            onClick={() => setPlaybackMode("once")}
          >
            <Repeat1 size={14} />
            Once
          </button>
          <button
            className={playbackMode === "loop" ? "active" : ""}
            onClick={() => setPlaybackMode("loop")}
          >
            <Repeat size={14} />
            Loop
          </button>
        </div>

        <span className="transport-separator" aria-hidden />

        <div className="transport-group">
          <button
            className="icon-button"
            onClick={() => zoomVisibleRange(0.72, currentMs)}
            title="Zoom in"
          >
            <ZoomIn size={18} />
          </button>
          <button
            className="icon-button"
            onClick={() => zoomVisibleRange(1.38, currentMs)}
            title="Zoom out"
          >
            <ZoomOut size={18} />
          </button>
        </div>

        <span className="transport-separator" aria-hidden />

        <div className="transport-group">
          <button
            className="icon-button"
            onClick={undo}
            title="Undo"
            disabled={historyCount === 0}
          >
            <RotateCcw size={18} />
          </button>
          <button
            className="icon-button"
            onClick={redo}
            title="Redo"
            disabled={redoCount === 0}
          >
            <RotateCw size={18} />
          </button>
        </div>
      </div>
    </div>
  );
}
