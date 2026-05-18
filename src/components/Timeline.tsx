"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { chooseTickStep } from "@/lib/time";
import { useAnnotationStore } from "@/store/annotation-store";

function formatTimelineTimecode(ms: number) {
  const safeMs = Math.max(0, Math.round(ms));
  const minutes = Math.floor(safeMs / 60_000);
  const seconds = Math.floor((safeMs % 60_000) / 1000);
  const millis = safeMs % 1000;

  return `${minutes.toString().padStart(2, "0")}:${seconds
    .toString()
    .padStart(2, "0")}.${millis.toString().padStart(3, "0")}`;
}

export function Timeline(props: { seek: (ms: number) => void }) {
  const rulerRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(1);
  const visibleStartMs = useAnnotationStore((state) => state.visibleStartMs);
  const visibleEndMs = useAnnotationStore((state) => state.visibleEndMs);
  const currentMs = useAnnotationStore((state) => state.currentMs);
  const metadata = useAnnotationStore((state) => state.metadata);
  const loopRangeStartMs = useAnnotationStore((state) => state.loopRangeStartMs);
  const loopRangeEndMs = useAnnotationStore((state) => state.loopRangeEndMs);
  const setLoopRange = useAnnotationStore((state) => state.setLoopRange);

  useEffect(() => {
    const element = rulerRef.current;
    if (!element) {
      return;
    }

    const observer = new ResizeObserver(() => {
      setWidth(Math.max(1, element.clientWidth));
    });
    observer.observe(element);
    setWidth(Math.max(1, element.clientWidth));
    return () => observer.disconnect();
  }, []);

  const rangeMs = Math.max(1, visibleEndMs - visibleStartMs);
  const ticks = useMemo(() => {
    const step = chooseTickStep(rangeMs, width);
    const first = Math.ceil(visibleStartMs / step) * step;
    const values: number[] = [];

    for (let tick = first; tick <= visibleEndMs; tick += step) {
      values.push(tick);
    }

    return values;
  }, [rangeMs, visibleEndMs, visibleStartMs, width]);

  const cursorLeft = ((currentMs - visibleStartMs) / rangeMs) * 100;
  const loopStartLeft = ((loopRangeStartMs - visibleStartMs) / rangeMs) * 100;
  const loopEndLeft = ((loopRangeEndMs - visibleStartMs) / rangeMs) * 100;
  const loopVisibleLeft = Math.max(0, loopStartLeft);
  const loopVisibleRight = Math.min(100, loopEndLeft);
  const loopVisibleWidth = Math.max(0, loopVisibleRight - loopVisibleLeft);

  function clientXToMs(clientX: number) {
    const rect = rulerRef.current?.getBoundingClientRect();
    if (!rect) {
      return visibleStartMs;
    }

    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return Math.round(visibleStartMs + ratio * rangeMs);
  }

  function onPlayheadPointerDown(event: React.PointerEvent<HTMLSpanElement>) {
    if (event.button !== 0) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    props.seek(clientXToMs(event.clientX));

    function onMove(moveEvent: PointerEvent) {
      moveEvent.preventDefault();
      props.seek(clientXToMs(moveEvent.clientX));
    }

    function onUp() {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    }

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  function onRulerPointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !metadata) {
      return;
    }

    event.preventDefault();
    const startX = event.clientX;
    const startMs = clientXToMs(event.clientX);
    let moved = false;

    function onMove(moveEvent: PointerEvent) {
      const endMs = clientXToMs(moveEvent.clientX);
      if (!moved && Math.abs(moveEvent.clientX - startX) <= 3) {
        return;
      }

      moved = true;
      moveEvent.preventDefault();
      setLoopRange(startMs, endMs);
    }

    function onUp(upEvent: PointerEvent) {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);

      if (!moved) {
        props.seek(clientXToMs(upEvent.clientX));
        return;
      }

      const endMs = clientXToMs(upEvent.clientX);
      setLoopRange(startMs, endMs);
      props.seek(Math.min(startMs, endMs));
    }

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }

  function onRulerDoubleClick(event: React.MouseEvent<HTMLDivElement>) {
    if (!metadata) {
      return;
    }

    event.preventDefault();
    setLoopRange(0, metadata.durationMs);
  }

  function onLoopHandlePointerDown(
    event: React.PointerEvent<HTMLSpanElement>,
    side: "start" | "end"
  ) {
    if (event.button !== 0 || !metadata) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    function update(clientX: number) {
      const value = clientXToMs(clientX);
      if (side === "start") {
        setLoopRange(value, loopRangeEndMs);
      } else {
        setLoopRange(loopRangeStartMs, value);
      }
    }

    update(event.clientX);

    function onMove(moveEvent: PointerEvent) {
      moveEvent.preventDefault();
      update(moveEvent.clientX);
    }

    function onUp() {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    }

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  return (
    <div className="timeline" aria-label="Timeline">
      <div className="timeline-gutter">Tracks</div>
      <div
        className="timeline-ruler"
        ref={rulerRef}
        onPointerDown={onRulerPointerDown}
        onDoubleClick={onRulerDoubleClick}
      >
        {loopVisibleWidth > 0 ? (
          <span
            className="timeline-loop-range"
            style={{
              left: `${loopVisibleLeft}%`,
              width: `${loopVisibleWidth}%`
            }}
          />
        ) : null}
        {loopStartLeft >= 0 && loopStartLeft <= 100 ? (
          <span
            className="timeline-loop-handle start"
            style={{ left: `${loopStartLeft}%` }}
            onPointerDown={(event) => onLoopHandlePointerDown(event, "start")}
            title="Loop range start"
          />
        ) : null}
        {loopEndLeft >= 0 && loopEndLeft <= 100 ? (
          <span
            className="timeline-loop-handle end"
            style={{ left: `${loopEndLeft}%` }}
            onPointerDown={(event) => onLoopHandlePointerDown(event, "end")}
            title="Loop range end"
          />
        ) : null}
        {ticks.map((tick) => (
          <span
            key={tick}
            className="timeline-tick"
            style={{ left: `${((tick - visibleStartMs) / rangeMs) * 100}%` }}
          >
            <i />
            <b>{formatTimelineTimecode(tick)}</b>
          </span>
        ))}
        {cursorLeft >= 0 && cursorLeft <= 100 ? (
          <span
            className={
              cursorLeft > 82 ? "timeline-playhead align-left" : "timeline-playhead"
            }
            style={{ left: `${cursorLeft}%` }}
            onPointerDown={onPlayheadPointerDown}
            title="Drag playback cursor"
          >
            <i>{formatTimelineTimecode(currentMs)}</i>
          </span>
        ) : null}
      </div>
    </div>
  );
}
