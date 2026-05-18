"use client";

import { useEffect, useRef } from "react";
import { drawMiniWaveform } from "@/lib/audio-rendering";
import { isSegmentComplete } from "@/lib/taxonomy";
import { useAnnotationStore } from "@/store/annotation-store";

type DragMode = "move" | "left" | "right";

export function MiniMap(props: {
  audioBuffer: AudioBuffer | null;
  seek: (ms: number) => void;
  showVisibleRange?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const miniWrapRef = useRef<HTMLDivElement | null>(null);
  const metadata = useAnnotationStore((state) => state.metadata);
  const currentMs = useAnnotationStore((state) => state.currentMs);
  const visibleStartMs = useAnnotationStore((state) => state.visibleStartMs);
  const visibleEndMs = useAnnotationStore((state) => state.visibleEndMs);
  const segments = useAnnotationStore((state) => state.segments);
  const channels = useAnnotationStore((state) => state.channels);
  const theme = useAnnotationStore((state) => state.theme);
  const setVisibleRange = useAnnotationStore((state) => state.setVisibleRange);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }

    drawMiniWaveform(canvas, props.audioBuffer, theme);
  }, [props.audioBuffer, theme]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }

    const resizeObserver = new ResizeObserver(() => {
      drawMiniWaveform(canvas, props.audioBuffer, theme);
    });
    resizeObserver.observe(canvas);
    return () => resizeObserver.disconnect();
  }, [props.audioBuffer, theme]);

  const duration = metadata?.durationMs ?? 1;
  const leftPct = (visibleStartMs / duration) * 100;
  const widthPct = ((visibleEndMs - visibleStartMs) / duration) * 100;
  const cursorPct = (currentMs / duration) * 100;
  const sourceChannelCount =
    props.audioBuffer?.numberOfChannels ?? metadata?.channelCount ?? channels.length;
  const overviewChannelCount = Math.min(4, Math.max(1, sourceChannelCount));
  const miniLanePct = 100 / overviewChannelCount;
  const miniSegmentInsetPx =
    overviewChannelCount === 1 ? 40 : overviewChannelCount > 2 ? 6 : 12;
  const showVisibleRange = props.showVisibleRange ?? true;

  function getSegmentChannelIndex(channelId: string) {
    return channels.find((channel) => channel.id === channelId)?.index ?? 0;
  }

  function onViewportPointerDown(
    event: React.PointerEvent<HTMLElement>,
    mode: DragMode
  ) {
    event.preventDefault();
    event.stopPropagation();

    const container = miniWrapRef.current?.getBoundingClientRect();
    if (!container) {
      return;
    }

    const initialX = event.clientX;
    const initialStart = visibleStartMs;
    const initialEnd = visibleEndMs;
    const msPerPx = duration / container.width;
    let moved = false;

    function onMove(moveEvent: PointerEvent) {
      moved = moved || Math.abs(moveEvent.clientX - initialX) > 3;
      const deltaMs = (moveEvent.clientX - initialX) * msPerPx;

      if (mode === "move") {
        const length = initialEnd - initialStart;
        const nextStart = Math.min(
          Math.max(0, initialStart + deltaMs),
          Math.max(0, duration - length)
        );
        setVisibleRange(nextStart, nextStart + length);
        return;
      }

      if (mode === "left") {
        setVisibleRange(initialStart + deltaMs, initialEnd);
        return;
      }

      setVisibleRange(initialStart, initialEnd + deltaMs);
    }

    function onUp(upEvent: PointerEvent) {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);

      if (!moved && mode === "move") {
        props.seek(clientXToDurationMs(upEvent.clientX));
      }
    }

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function onMiniClick(event: React.PointerEvent<HTMLDivElement>) {
    if (!metadata) {
      return;
    }

    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = (event.clientX - rect.left) / rect.width;
    props.seek(ratio * metadata.durationMs);
  }

  function clientXToDurationMs(clientX: number) {
    const rect = miniWrapRef.current?.getBoundingClientRect();
    if (!rect || !metadata) {
      return currentMs;
    }

    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return ratio * metadata.durationMs;
  }

  function onPlayheadPointerDown(event: React.PointerEvent<HTMLSpanElement>) {
    if (!metadata) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    function onMove(moveEvent: PointerEvent) {
      props.seek(clientXToDurationMs(moveEvent.clientX));
    }

    function onUp() {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    }

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  return (
    <section className="mini-view" aria-label="Whole audio overview">
      <div className="mini-header">
        <span className="view-title">Overview</span>
      </div>
      <div
        className="mini-canvas-wrap"
        ref={miniWrapRef}
        onPointerDown={onMiniClick}
      >
        <canvas ref={canvasRef} className="mini-canvas" />
        {segments.map((segment) => {
          const channelIndex = getSegmentChannelIndex(segment.channelId);

          if (channelIndex < 0 || channelIndex >= overviewChannelCount) {
            return null;
          }

          return (
            <span
              key={segment.id}
              className={`mini-segment mini-segment-${isSegmentComplete(segment) ? "typed" : "raw"}`}
              style={{
                ["--mini-segment-color" as string]: `var(--speaker-${channelIndex + 1}, var(--speaker-1))`,
                left: `${(segment.startMs / duration) * 100}%`,
                width: `${Math.max(0.2, ((segment.endMs - segment.startMs) / duration) * 100)}%`,
                top: `calc(${channelIndex * miniLanePct}% + ${miniSegmentInsetPx}px)`,
                height: `calc(${miniLanePct}% - ${miniSegmentInsetPx * 2}px)`
              }}
            />
          );
        })}
        <span
          className="mini-playhead"
          style={{ left: `${cursorPct}%` }}
          onPointerDown={onPlayheadPointerDown}
          title="Drag playback cursor"
        />
        {showVisibleRange ? (
          <div
            className="mini-viewport"
            style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
            onPointerDown={(event) => onViewportPointerDown(event, "move")}
            role="slider"
            aria-label="Visible timeline range"
            aria-valuemin={0}
            aria-valuemax={duration}
            aria-valuenow={visibleStartMs}
          >
            <span
              className="viewport-handle left"
              onPointerDown={(event) => onViewportPointerDown(event, "left")}
            />
            <span
              className="viewport-handle right"
              onPointerDown={(event) => onViewportPointerDown(event, "right")}
            />
          </div>
        ) : null}
      </div>
    </section>
  );
}
