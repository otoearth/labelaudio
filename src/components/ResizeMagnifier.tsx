"use client";

import { useEffect, useRef } from "react";
import { drawTrackCanvas } from "@/lib/audio-rendering";
import { formatTimecode } from "@/lib/time";

const RESIZE_MAGNIFIER_HALF_RANGE_MS = 50;

export function ResizeMagnifier(props: {
  audioBuffer: AudioBuffer | null;
  centerMs: number;
  channelIndex: number;
  durationMs: number;
  sampleRate: number;
  showSlowHint?: boolean;
  theme: "light" | "dark";
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const data =
    props.audioBuffer && props.channelIndex < props.audioBuffer.numberOfChannels
      ? props.audioBuffer.getChannelData(props.channelIndex)
      : null;
  const startMs = Math.max(0, props.centerMs - RESIZE_MAGNIFIER_HALF_RANGE_MS);
  const endMs = Math.min(
    props.durationMs || props.centerMs + RESIZE_MAGNIFIER_HALF_RANGE_MS,
    props.centerMs + RESIZE_MAGNIFIER_HALF_RANGE_MS
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }

    drawTrackCanvas(
      canvas,
      data,
      props.sampleRate,
      startMs,
      Math.max(startMs + 1, endMs),
      props.theme,
      true
    );
  }, [data, endMs, props.sampleRate, props.theme, startMs]);

  return (
    <div className="resize-magnifier" aria-hidden>
      <canvas ref={canvasRef} />
      <span className="resize-magnifier-line" />
      {props.showSlowHint ? (
        <span className="resize-magnifier-hint">
          <kbd>Cmd/Ctrl</kbd>
          slow
        </span>
      ) : null}
      <strong>{formatTimecode(props.centerMs)}</strong>
    </div>
  );
}
