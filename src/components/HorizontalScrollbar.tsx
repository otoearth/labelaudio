"use client";

import { useRef } from "react";
import { formatTimecode } from "@/lib/time";
import { MIN_VISIBLE_MS, useAnnotationStore } from "@/store/annotation-store";

type ResizeSide = "start" | "end";

export function HorizontalScrollbar() {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const metadata = useAnnotationStore((state) => state.metadata);
  const visibleStartMs = useAnnotationStore((state) => state.visibleStartMs);
  const visibleEndMs = useAnnotationStore((state) => state.visibleEndMs);
  const setVisibleRange = useAnnotationStore((state) => state.setVisibleRange);

  const durationMs = metadata?.durationMs ?? 0;
  const visibleLengthMs = Math.max(1, visibleEndMs - visibleStartMs);
  const maxScrollMs = Math.max(0, durationMs - visibleLengthMs);
  const disabled = !metadata || durationMs <= 0;
  const canScroll = !disabled && maxScrollMs > 0;
  const thumbWidthPct =
    durationMs > 0 ? Math.min(100, (visibleLengthMs / durationMs) * 100) : 100;
  const thumbLeftPct =
    durationMs > 0 ? Math.min(100 - thumbWidthPct, (visibleStartMs / durationMs) * 100) : 0;

  function clampStart(startMs: number) {
    return Math.max(0, Math.min(maxScrollMs, Math.round(startMs)));
  }

  function moveToStart(startMs: number) {
    const start = clampStart(startMs);
    setVisibleRange(start, start + visibleLengthMs);
  }

  function onTrackPointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (!canScroll) {
      return;
    }

    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect) {
      return;
    }

    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    moveToStart(ratio * durationMs - visibleLengthMs / 2);
  }

  function onThumbPointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (!canScroll) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect) {
      return;
    }

    const startX = event.clientX;
    const initialStart = visibleStartMs;
    const msPerPx = durationMs / rect.width;

    function onMove(moveEvent: PointerEvent) {
      moveToStart(initialStart + (moveEvent.clientX - startX) * msPerPx);
    }

    function onUp() {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    }

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function onResizePointerDown(
    event: React.PointerEvent<HTMLSpanElement>,
    side: ResizeSide
  ) {
    if (disabled) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect) {
      return;
    }

    const startX = event.clientX;
    const initialStart = visibleStartMs;
    const initialEnd = visibleEndMs;
    const msPerPx = durationMs / rect.width;

    function onMove(moveEvent: PointerEvent) {
      const deltaMs = (moveEvent.clientX - startX) * msPerPx;

      if (side === "start") {
        const nextStart = Math.max(
          0,
          Math.min(initialStart + deltaMs, initialEnd - MIN_VISIBLE_MS)
        );
        setVisibleRange(nextStart, initialEnd);
        return;
      }

      const nextEnd = Math.min(
        durationMs,
        Math.max(initialEnd + deltaMs, initialStart + MIN_VISIBLE_MS)
      );
      setVisibleRange(initialStart, nextEnd);
    }

    function onUp() {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    }

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (!canScroll) {
      return;
    }

    const smallStep = Math.max(1, visibleLengthMs * 0.08);
    const pageStep = Math.max(1, visibleLengthMs * 0.85);

    if (event.key === "ArrowLeft") {
      event.preventDefault();
      moveToStart(visibleStartMs - smallStep);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      moveToStart(visibleStartMs + smallStep);
    } else if (event.key === "PageUp") {
      event.preventDefault();
      moveToStart(visibleStartMs - pageStep);
    } else if (event.key === "PageDown") {
      event.preventDefault();
      moveToStart(visibleStartMs + pageStep);
    } else if (event.key === "Home") {
      event.preventDefault();
      moveToStart(0);
    } else if (event.key === "End") {
      event.preventDefault();
      moveToStart(maxScrollMs);
    }
  }

  return (
    <div className={disabled ? "timeline-scroll disabled" : "timeline-scroll"}>
      <div
        className="scrollbar-track"
        ref={trackRef}
        role="scrollbar"
        aria-controls="main-track-view"
        aria-label="Horizontal scroll"
        aria-orientation="horizontal"
        aria-valuemin={0}
        aria-valuemax={maxScrollMs}
        aria-valuenow={Math.round(disabled ? 0 : Math.min(visibleStartMs, maxScrollMs))}
        aria-valuetext={`${formatTimecode(visibleStartMs)} - ${formatTimecode(visibleEndMs)}`}
        tabIndex={disabled ? -1 : 0}
        onPointerDown={onTrackPointerDown}
        onKeyDown={onKeyDown}
      >
        <div className="scrollbar-groove" aria-hidden />
        <div
          className="scrollbar-thumb"
          style={{
            left: `${thumbLeftPct}%`,
            width: `${thumbWidthPct}%`
          }}
          onPointerDown={onThumbPointerDown}
        >
          <span
            className="scrollbar-resize-handle left"
            onPointerDown={(event) => onResizePointerDown(event, "start")}
            title="Resize visible range start"
          />
          <span className="scrollbar-thumb-grip" aria-hidden />
          <span
            className="scrollbar-resize-handle right"
            onPointerDown={(event) => onResizePointerDown(event, "end")}
            title="Resize visible range end"
          />
        </div>
      </div>
    </div>
  );
}
