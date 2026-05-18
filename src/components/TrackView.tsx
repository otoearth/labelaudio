"use client";

import { Eye, EyeOff, FileText, Volume2, VolumeX } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { drawTrackCanvas } from "@/lib/audio-rendering";
import { formatTimecode } from "@/lib/time";
import { getSegmentLabelSummary, getSegmentStyle } from "@/lib/taxonomy";
import { useAnnotationStore } from "@/store/annotation-store";
import type { AnnotationSegment, ChannelMetadata } from "@/types/annotations";
import { SegmentPanel } from "@/components/SegmentPanel";
import { ResizeMagnifier } from "@/components/ResizeMagnifier";

type DragState = {
  startX: number;
  startMs: number;
  endMs: number;
  moved: boolean;
};

const FALLBACK_TRACK_STATE = {
  muted: false,
  solo: false,
  collapsed: false,
  fullHeight: false,
  transcriptVisible: true,
  spectrogramVisible: false,
  volume: 1
};
const MIN_TRACK_VOLUME = 0;
const MAX_TRACK_VOLUME = 1.5;
const SEGMENT_PANEL_MAX_WIDTH_PX = 680;
const SEGMENT_PANEL_MARGIN_PX = 8;
const SEGMENT_PANEL_ARROW_MIN_PX = 16;

function createSegmentId() {
  return `segment_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

function assignSegmentLanes(segments: AnnotationSegment[]) {
  const sorted = [...segments].sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  const laneEnds: number[] = [];
  const lanes = new Map<string, number>();

  for (const segment of sorted) {
    let lane = laneEnds.findIndex((endMs) => endMs <= segment.startMs);
    if (lane === -1) {
      lane = laneEnds.length;
    }

    laneEnds[lane] = segment.endMs;
    lanes.set(segment.id, lane);
  }

  return lanes;
}

function selectTranscriptSegmentIds(segments: AnnotationSegment[]) {
  const ordered = segments
    .map((segment, index) => ({ segment, index }))
    .sort(
      (a, b) =>
        a.segment.startMs - b.segment.startMs ||
        a.segment.endMs - b.segment.endMs ||
        a.index - b.index
    );
  const selected = new Set<string>();
  let cluster: typeof ordered = [];
  let clusterEndMs = -Infinity;

  function flushCluster() {
    const candidates = cluster
      .filter((item) => item.segment.transcript?.trim())
      .sort(
        (a, b) => a.segment.startMs - b.segment.startMs || a.index - b.index
      );

    if (candidates[0]) {
      selected.add(candidates[0].segment.id);
    }
  }

  for (const item of ordered) {
    if (cluster.length > 0 && item.segment.startMs >= clusterEndMs) {
      flushCluster();
      cluster = [];
      clusterEndMs = -Infinity;
    }

    cluster.push(item);
    clusterEndMs = Math.max(clusterEndMs, item.segment.endMs);
  }

  if (cluster.length > 0) {
    flushCluster();
  }

  return selected;
}

function isEditableKeyboardTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) {
    return false;
  }

  const tag = target.tagName.toLowerCase();
  return (
    tag === "input" ||
    tag === "textarea" ||
    tag === "select" ||
    target.isContentEditable
  );
}

export function TrackView(props: {
  channel: ChannelMetadata;
  audioBuffer: AudioBuffer | null;
  seek: (ms: number) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const volumePanelRef = useRef<HTMLDivElement | null>(null);
  const suppressSegmentClickRef = useRef(false);
  const transcriptInputRef = useRef<HTMLInputElement | null>(null);
  const transcriptEditorClosingRef = useRef(false);
  const [trackWidth, setTrackWidth] = useState(1);
  const [hoverMs, setHoverMs] = useState<number | null>(null);
  const [draft, setDraft] = useState<DragState | null>(null);
  const [volumePanelOpen, setVolumePanelOpen] = useState(false);
  const [segmentInteractionActive, setSegmentInteractionActive] = useState(false);
  const [resizePreviewMs, setResizePreviewMs] = useState<number | null>(null);
  const [transcriptEditor, setTranscriptEditor] = useState<{
    segmentId: string;
    value: string;
  } | null>(null);

  const metadata = useAnnotationStore((state) => state.metadata);
  const visibleStartMs = useAnnotationStore((state) => state.visibleStartMs);
  const visibleEndMs = useAnnotationStore((state) => state.visibleEndMs);
  const currentMs = useAnnotationStore((state) => state.currentMs);
  const segments = useAnnotationStore((state) => state.segments);
  const selectedSegmentId = useAnnotationStore((state) => state.selectedSegmentId);
  const selectedSegmentIds = useAnnotationStore((state) => state.selectedSegmentIds);
  const segmentDetailsOpen = useAnnotationStore((state) => state.segmentDetailsOpen);
  const trackState = useAnnotationStore(
    (state) => state.trackStates[props.channel.id] ?? FALLBACK_TRACK_STATE
  );
  const allTrackStates = useAnnotationStore((state) => state.trackStates);
  const theme = useAnnotationStore((state) => state.theme);
  const toggleTrackMute = useAnnotationStore((state) => state.toggleTrackMute);
  const toggleTrackSolo = useAnnotationStore((state) => state.toggleTrackSolo);
  const toggleExclusiveTrackSolo = useAnnotationStore(
    (state) => state.toggleExclusiveTrackSolo
  );
  const toggleTrackFullHeight = useAnnotationStore(
    (state) => state.toggleTrackFullHeight
  );
  const toggleTrackSpectrogram = useAnnotationStore(
    (state) => state.toggleTrackSpectrogram
  );
  const toggleTrackTranscript = useAnnotationStore(
    (state) => state.toggleTrackTranscript
  );
  const setTrackVolume = useAnnotationStore((state) => state.setTrackVolume);
  const setSelectedSegment = useAnnotationStore((state) => state.setSelectedSegment);
  const setSegmentDetailsOpen = useAnnotationStore(
    (state) => state.setSegmentDetailsOpen
  );
  const toggleSelectedSegment = useAnnotationStore((state) => state.toggleSelectedSegment);
  const createSegment = useAnnotationStore((state) => state.createSegment);
  const splitSegmentAt = useAnnotationStore((state) => state.splitSegmentAt);
  const setLoopRange = useAnnotationStore((state) => state.setLoopRange);
  const beginSegmentBatch = useAnnotationStore((state) => state.beginSegmentBatch);
  const updateSegmentLive = useAnnotationStore((state) => state.updateSegmentLive);
  const updateSegmentDraft = useAnnotationStore((state) => state.updateSegmentDraft);
  const endSegmentBatch = useAnnotationStore((state) => state.endSegmentBatch);
  const saveSegment = useAnnotationStore((state) => state.saveSegment);

  const durationMs = metadata?.durationMs ?? 0;
  const rangeMs = Math.max(1, visibleEndMs - visibleStartMs);
  const transcriptEditorSegmentId = transcriptEditor?.segmentId;
  const channelData =
    props.audioBuffer && props.channel.index < props.audioBuffer.numberOfChannels
      ? props.audioBuffer.getChannelData(props.channel.index)
      : null;

  const visibleSegments = useMemo(
    () =>
      segments.filter(
        (segment) =>
          segment.channelId === props.channel.id &&
          segment.endMs >= visibleStartMs &&
          segment.startMs <= visibleEndMs
      ),
    [props.channel.id, segments, visibleEndMs, visibleStartMs]
  );
  const lanes = useMemo(() => assignSegmentLanes(visibleSegments), [visibleSegments]);
  const selectedSegment = segments.find((segment) => segment.id === selectedSegmentId);
  const hasSolo = Object.values(allTrackStates).some((state) => state.solo);
  const hasFullHeight = Object.values(allTrackStates).some(
    (state) => state.fullHeight
  );
  const fullHeight = trackState.fullHeight ?? false;
  const volume = trackState.volume ?? 1;
  const audible = !trackState.muted && (!hasSolo || trackState.solo) && volume > 0;
  const showSpectrogram = trackState.spectrogramVisible ?? false;
  const showTranscript = trackState.transcriptVisible ?? true;
  const trackHoverActive = hoverMs !== null;
  const transcriptSegmentIds = useMemo(
    () => selectTranscriptSegmentIds(visibleSegments),
    [visibleSegments]
  );
  const transcriptDisplaySegments = useMemo(
    () =>
      visibleSegments
        .filter((segment) => transcriptSegmentIds.has(segment.id))
        .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs),
    [transcriptSegmentIds, visibleSegments]
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }

    drawTrackCanvas(
      canvas,
      channelData,
      props.audioBuffer?.sampleRate ?? metadata?.sampleRate ?? 48_000,
      visibleStartMs,
      visibleEndMs,
      theme,
      showSpectrogram,
      showTranscript
    );
  }, [
    channelData,
    metadata?.sampleRate,
    props.audioBuffer?.sampleRate,
    showSpectrogram,
    showTranscript,
    theme,
    visibleEndMs,
    visibleStartMs
  ]);

  useEffect(() => {
    const element = trackRef.current;
    if (!element) {
      return;
    }

    const observer = new ResizeObserver(() => {
      setTrackWidth(Math.max(1, element.clientWidth));
      const canvas = canvasRef.current;
      if (canvas) {
        drawTrackCanvas(
          canvas,
          channelData,
          props.audioBuffer?.sampleRate ?? metadata?.sampleRate ?? 48_000,
          visibleStartMs,
          visibleEndMs,
          theme,
          showSpectrogram,
          showTranscript
        );
      }
    });
    observer.observe(element);
    setTrackWidth(Math.max(1, element.clientWidth));
    return () => observer.disconnect();
  }, [
    channelData,
    metadata?.sampleRate,
    props.audioBuffer?.sampleRate,
    showSpectrogram,
    showTranscript,
    theme,
    visibleEndMs,
    visibleStartMs
  ]);

  useEffect(() => {
    if (!volumePanelOpen) {
      return;
    }

    function onPointerDown(event: PointerEvent) {
      if (!volumePanelRef.current?.contains(event.target as Node)) {
        setVolumePanelOpen(false);
      }
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      setVolumePanelOpen(false);
      const activeElement = document.activeElement;
      if (
        activeElement instanceof HTMLElement &&
        volumePanelRef.current?.contains(activeElement)
      ) {
        activeElement.blur();
      }
    }

    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [volumePanelOpen]);

  useEffect(() => {
    if (!transcriptEditorSegmentId) {
      return;
    }

    transcriptInputRef.current?.focus();
    transcriptInputRef.current?.select();
  }, [transcriptEditorSegmentId]);

  useEffect(() => {
    if (!trackHoverActive) {
      return;
    }

    function onKeyDown(event: KeyboardEvent) {
      if (
        event.repeat ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        isEditableKeyboardTarget(event.target)
      ) {
        return;
      }

      const key = event.key.toLowerCase();
      if (key === "s") {
        event.preventDefault();
        toggleExclusiveTrackSolo(props.channel.id);
        return;
      }

      if (key === "z") {
        event.preventDefault();
        toggleTrackFullHeight(props.channel.id);
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    props.channel.id,
    toggleExclusiveTrackSolo,
    toggleTrackFullHeight,
    trackHoverActive
  ]);

  function setVolume(value: number) {
    setTrackVolume(
      props.channel.id,
      Math.min(MAX_TRACK_VOLUME, Math.max(MIN_TRACK_VOLUME, value))
    );
  }

  function clientXToMs(clientX: number) {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect) {
      return visibleStartMs;
    }

    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return Math.round(visibleStartMs + ratio * rangeMs);
  }

  function msToPct(ms: number) {
    return ((ms - visibleStartMs) / rangeMs) * 100;
  }

  function splitSegmentWithTool(segment: AnnotationSegment, clientX: number) {
    const splitMs = clientXToMs(clientX);
    if (splitMs <= segment.startMs || splitMs >= segment.endMs) {
      return;
    }

    splitSegmentAt(segment.id, splitMs);
  }

  function openTranscriptEditor(segment: AnnotationSegment) {
    transcriptEditorClosingRef.current = false;
    setSegmentDetailsOpen(false);
    setTranscriptEditor({
      segmentId: segment.id,
      value: segment.transcript ?? ""
    });
  }

  function closeTranscriptEditor(save: boolean) {
    if (!transcriptEditor || transcriptEditorClosingRef.current) {
      return;
    }

    transcriptEditorClosingRef.current = true;
    if (save) {
      updateSegmentDraft(transcriptEditor.segmentId, {
        transcript: transcriptEditor.value.trim() ? transcriptEditor.value : undefined
      });
      saveSegment(transcriptEditor.segmentId);
    }

    setTranscriptEditor(null);
    window.setTimeout(() => {
      transcriptEditorClosingRef.current = false;
    }, 0);
  }

  function clampPx(value: number, min: number, max: number) {
    return Math.min(max, Math.max(min, value));
  }

  function onTrackPointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !metadata) {
      return;
    }

    const startMs = clientXToMs(event.clientX);
    const startX = event.clientX;
    const rect = trackRef.current?.getBoundingClientRect();
    const msPerPx = rect && rect.width > 0 ? rangeMs / rect.width : 0;
    let activeEndMs = startMs;
    let lastClientX = startX;
    let movedSinceDown = false;
    let canceled = false;
    setDraft({
      startX,
      startMs,
      endMs: startMs,
      moved: false
    });

    function cleanup() {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKeyDown, true);
    }

    function cancelDraft() {
      canceled = true;
      cleanup();
      setDraft(null);
    }

    function onKeyDown(keyEvent: KeyboardEvent) {
      if (keyEvent.key !== "Escape") {
        return;
      }

      keyEvent.preventDefault();
      keyEvent.stopImmediatePropagation();
      cancelDraft();
    }

    function onMove(moveEvent: PointerEvent) {
      if (canceled) {
        return;
      }

      const fineScale = moveEvent.metaKey || moveEvent.ctrlKey ? 1 / 5 : 1;
      const deltaX = moveEvent.clientX - lastClientX;
      lastClientX = moveEvent.clientX;
      activeEndMs =
        msPerPx > 0
          ? Math.min(
              durationMs,
              Math.max(0, activeEndMs + deltaX * msPerPx * fineScale)
            )
          : clientXToMs(moveEvent.clientX);
      const endMs = Math.round(activeEndMs);
      const moved = Math.abs(moveEvent.clientX - startX) > 3;
      movedSinceDown = moved;
      setDraft({
        startX,
        startMs,
        endMs,
        moved
      });
    }

    function onUp(upEvent: PointerEvent) {
      cleanup();
      setDraft(null);
      if (canceled) {
        return;
      }

      const endMs = movedSinceDown
        ? Math.round(activeEndMs)
        : clientXToMs(upEvent.clientX);
      const moved = movedSinceDown || Math.abs(upEvent.clientX - startX) > 3;
      const start = Math.max(0, Math.min(startMs, endMs));
      const end = Math.min(durationMs, Math.max(startMs, endMs));

      if (!moved || end - start < 20) {
        props.seek(endMs);
        setSelectedSegment(undefined);
        return;
      }

      const now = new Date().toISOString();
      createSegment({
        id: createSegmentId(),
        channelId: props.channel.id,
        startMs: start,
        endMs: end,
        labels: {},
        source: "manual",
        createdAt: now,
        updatedAt: now,
        saved: false,
        editing: true
      });
      setLoopRange(start, end);
      props.seek(start);
    }

    function onCancel() {
      cancelDraft();
    }

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKeyDown, true);
  }

  function onTrackDoubleClick(event: React.MouseEvent<HTMLDivElement>) {
    if (!metadata) {
      return;
    }

    event.preventDefault();
    setLoopRange(0, metadata.durationMs);
  }

  function beginSegmentResize(
    segment: AnnotationSegment,
    side: "start" | "end",
    startClientX: number
  ) {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect) {
      return;
    }

    beginSegmentBatch();
    setSegmentInteractionActive(true);
    const minMs = side === "start" ? 0 : segment.startMs + 1;
    const maxMs = side === "start" ? segment.endMs - 1 : durationMs;
    const msPerPx = rangeMs / rect.width;
    let lastClientX = startClientX;
    let activeBoundaryMs = side === "start" ? segment.startMs : segment.endMs;
    setResizePreviewMs(activeBoundaryMs);

    function onMove(moveEvent: PointerEvent) {
      const fineScale = moveEvent.metaKey || moveEvent.ctrlKey ? 1 / 5 : 1;
      const deltaMs = (moveEvent.clientX - lastClientX) * msPerPx * fineScale;
      lastClientX = moveEvent.clientX;
      activeBoundaryMs = Math.min(maxMs, Math.max(minMs, activeBoundaryMs + deltaMs));
      const nextBoundaryMs = Math.round(activeBoundaryMs);

      if (side === "start") {
        setResizePreviewMs(nextBoundaryMs);
        updateSegmentLive(segment.id, {
          startMs: nextBoundaryMs
        });
      } else {
        setResizePreviewMs(nextBoundaryMs);
        updateSegmentLive(segment.id, {
          endMs: nextBoundaryMs
        });
      }
    }

    function onUp() {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      endSegmentBatch();
      setSegmentInteractionActive(false);
      setResizePreviewMs(null);
    }

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }

  function onResizePointerDown(
    event: React.PointerEvent<HTMLButtonElement>,
    segment: AnnotationSegment,
    side: "start" | "end"
  ) {
    event.preventDefault();
    event.stopPropagation();
    if (event.altKey) {
      splitSegmentWithTool(segment, event.clientX);
      return;
    }

    beginSegmentResize(segment, side, event.clientX);
  }

  function onSegmentPointerDown(
    event: React.PointerEvent<HTMLButtonElement>,
    segment: AnnotationSegment,
    dragEnabled = true
  ) {
    if (event.button !== 0 || !metadata) {
      return;
    }

    event.stopPropagation();

    if (event.altKey) {
      event.preventDefault();
      suppressSegmentClickRef.current = true;
      splitSegmentWithTool(segment, event.clientX);
      return;
    }

    if (!event.shiftKey) {
      setSelectedSegment(segment.id);
    }

    if (!dragEnabled) {
      return;
    }

    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect) {
      return;
    }

    const startX = event.clientX;
    const initialStart = segment.startMs;
    const segmentLength = segment.endMs - segment.startMs;
    const maxStart = Math.max(0, durationMs - segmentLength);
    const msPerPx = rangeMs / rect.width;
    let batchStarted = false;

    function onMove(moveEvent: PointerEvent) {
      const deltaX = moveEvent.clientX - startX;
      if (!batchStarted && Math.abs(deltaX) <= 3) {
        return;
      }

      moveEvent.preventDefault();

      if (!batchStarted) {
        beginSegmentBatch();
        batchStarted = true;
        setSegmentInteractionActive(true);
      }

      const nextStart = Math.min(
        maxStart,
        Math.max(0, Math.round(initialStart + deltaX * msPerPx))
      );

      updateSegmentLive(segment.id, {
        startMs: nextStart,
        endMs: nextStart + segmentLength
      });
    }

    function onUp() {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);

      if (batchStarted) {
        endSegmentBatch();
        setSegmentInteractionActive(false);
      }
    }

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }

  const playbackLeft = msToPct(currentMs);
  const hoverLeft = hoverMs === null ? -1 : msToPct(hoverMs);
  const selectedVisibleSegment =
    selectedSegment && selectedSegment.channelId === props.channel.id
      ? visibleSegments.find((segment) => segment.id === selectedSegment.id)
      : undefined;
  const selectedPanelLane = selectedVisibleSegment
    ? lanes.get(selectedVisibleSegment.id) ?? 0
    : 0;
  const selectedAnchor = selectedVisibleSegment
    ? Math.max(
        0,
        Math.min(
          100,
          msToPct(Math.max(selectedVisibleSegment.startMs, visibleStartMs))
        )
      )
    : 0;
  const selectedPanelTop = 14 + (selectedPanelLane % 4) * 30 + 32;
  const selectedAnchorPx = (selectedAnchor / 100) * trackWidth;
  const selectedPanelWidth = Math.max(
    120,
    Math.min(SEGMENT_PANEL_MAX_WIDTH_PX, trackWidth - SEGMENT_PANEL_MARGIN_PX * 2)
  );
  const selectedPanelLeft = clampPx(
    selectedAnchorPx - 18,
    SEGMENT_PANEL_MARGIN_PX,
    Math.max(SEGMENT_PANEL_MARGIN_PX, trackWidth - selectedPanelWidth - SEGMENT_PANEL_MARGIN_PX)
  );
  const selectedPanelArrowLeft = clampPx(
    selectedAnchorPx - selectedPanelLeft,
    SEGMENT_PANEL_ARROW_MIN_PX,
    Math.max(SEGMENT_PANEL_ARROW_MIN_PX, selectedPanelWidth - SEGMENT_PANEL_ARROW_MIN_PX)
  );
  const draftPreviewMs =
    draft?.moved && durationMs > 0
      ? Math.min(durationMs, Math.max(0, draft.endMs))
      : null;
  const magnifierPreviewMs = resizePreviewMs ?? draftPreviewMs;

  return (
    <section
      className={[
        "track-row",
        fullHeight ? "full-height" : "",
        hasFullHeight && !fullHeight ? "full-height-hidden" : "",
        audible ? "" : "track-dimmed",
        showTranscript ? "" : "transcript-hidden",
        showSpectrogram ? "" : "spectrogram-hidden"
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="track-controls">
        <div className="track-identity">
          <span className={`track-avatar speaker-${props.channel.index + 1}`}>
            S{props.channel.index + 1}
          </span>
          <span className="track-meta">
            <strong>{props.channel.name}</strong>
            <span>Ch {props.channel.index + 1}</span>
          </span>
        </div>
        <div className="track-buttons">
          <button
            className={trackState.solo ? "track-toggle active" : "track-toggle"}
            onClick={() => toggleTrackSolo(props.channel.id)}
            title="Solo track"
          >
            S
          </button>
          <button
            className={trackState.muted ? "track-toggle active mute" : "track-toggle"}
            onClick={() => toggleTrackMute(props.channel.id)}
            title="Mute track"
          >
            M
          </button>
          <button
            className={
              showTranscript
                ? "track-toggle icon-only"
                : "track-toggle icon-only track-toggle-hidden transcript-toggle-off"
            }
            onClick={() => toggleTrackTranscript(props.channel.id)}
            title={showTranscript ? "Hide transcript" : "Show transcript"}
            aria-label={showTranscript ? "Hide transcript" : "Show transcript"}
            aria-pressed={showTranscript}
            type="button"
          >
            <FileText size={15} />
          </button>
          <button
            className={
              showSpectrogram
                ? "track-toggle icon-only"
                : "track-toggle icon-only track-toggle-hidden"
            }
            onClick={() => toggleTrackSpectrogram(props.channel.id)}
            title={showSpectrogram ? "Hide spectrogram" : "Show spectrogram"}
            aria-label={showSpectrogram ? "Hide spectrogram" : "Show spectrogram"}
            aria-pressed={showSpectrogram}
            type="button"
          >
            {showSpectrogram ? <Eye size={15} /> : <EyeOff size={15} />}
          </button>
          <div className="volume-control" ref={volumePanelRef}>
            <button
              className={volumePanelOpen ? "audible-icon active" : "audible-icon"}
              type="button"
              title="Track volume"
              aria-label={`${props.channel.name} volume`}
              aria-expanded={volumePanelOpen}
              onClick={() => setVolumePanelOpen((open) => !open)}
            >
              {audible ? <Volume2 size={15} /> : <VolumeX size={15} />}
            </button>
            {volumePanelOpen ? (
              <div className="volume-popover" role="dialog" aria-label="Track volume">
                <div className="volume-popover-header">
                  <span>Volume</span>
                  <strong>{volume.toFixed(2)}</strong>
                </div>
                <input
                  aria-label={`${props.channel.name} volume slider`}
                  type="range"
                  min={MIN_TRACK_VOLUME}
                  max={MAX_TRACK_VOLUME}
                  step={0.01}
                  value={volume}
                  onChange={(event) => setVolume(Number(event.target.value))}
                />
                <div className="volume-popover-footer">
                  <input
                    aria-label={`${props.channel.name} volume value`}
                    type="number"
                    min={MIN_TRACK_VOLUME}
                    max={MAX_TRACK_VOLUME}
                    step={0.01}
                    value={volume.toFixed(2)}
                    onChange={(event) => setVolume(Number(event.target.value))}
                  />
                  <button type="button" onClick={() => setVolume(1)}>
                    Reset
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>

      <div className="track-main">
        <div
          className={
            showSpectrogram
              ? "track-canvas-wrap"
              : "track-canvas-wrap spectrogram-hidden"
          }
          ref={trackRef}
          onPointerDown={onTrackPointerDown}
          onDoubleClick={onTrackDoubleClick}
          onPointerMove={(event) => setHoverMs(clientXToMs(event.clientX))}
          onPointerLeave={() => setHoverMs(null)}
        >
          <canvas ref={canvasRef} className="track-canvas" />

          {showTranscript ? (
            <div
              className="track-transcript-lane"
              onPointerDown={(event) => event.stopPropagation()}
              onPointerMove={(event) => event.stopPropagation()}
              onPointerEnter={() => setHoverMs(null)}
              onDoubleClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
              }}
            >
              {transcriptDisplaySegments
                .map((segment, index) => {
                  const left = msToPct(segment.startMs);
                  const nextSegment = transcriptDisplaySegments[index + 1];
                  const rightMs = nextSegment
                    ? nextSegment.startMs
                    : Math.max(segment.endMs, visibleEndMs);
                  const width = Math.max(
                    0.2,
                    ((rightMs - segment.startMs) / rangeMs) * 100
                  );
                  const editingTranscript = transcriptEditor?.segmentId === segment.id;
                  const transcriptValue = editingTranscript
                    ? (transcriptEditor?.value ?? "")
                    : "";
                  const transcript = segment.transcript?.trim();

                  if (!transcript && !editingTranscript) {
                    return null;
                  }

                  return (
                    <span
                      key={`transcript-${segment.id}`}
                      className={
                        editingTranscript
                          ? "track-transcript-item editing"
                          : "track-transcript-item"
                      }
                      style={{
                        left: `${left}%`,
                        width: `${width}%`
                      }}
                      title={transcript}
                      onDoubleClick={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        openTranscriptEditor(segment);
                      }}
                    >
                      {editingTranscript ? (
                        <input
                          ref={transcriptInputRef}
                          className="track-transcript-input"
                          aria-label="Transcript"
                          value={transcriptValue}
                          onChange={(event) =>
                            setTranscriptEditor({
                              segmentId: segment.id,
                              value: event.target.value
                            })
                          }
                          onBlur={() => closeTranscriptEditor(true)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") {
                              event.preventDefault();
                              event.stopPropagation();
                              closeTranscriptEditor(true);
                            }

                            if (event.key === "Escape") {
                              event.preventDefault();
                              event.stopPropagation();
                              closeTranscriptEditor(false);
                            }
                          }}
                          onDoubleClick={(event) => event.stopPropagation()}
                          onPointerDown={(event) => event.stopPropagation()}
                        />
                      ) : (
                        transcript
                      )}
                    </span>
                  );
                })}
            </div>
          ) : null}

          {visibleSegments.map((segment) => {
            const style = getSegmentStyle(segment);
            const left = msToPct(segment.startMs);
            const width = Math.max(
              0.2,
              ((segment.endMs - segment.startMs) / rangeMs) * 100
            );
            const lane = lanes.get(segment.id) ?? 0;
            const visibleLeft = Math.max(0, left);
            const visibleRight = Math.min(100, left + width);
            const visibleWidthPx =
              (trackWidth * Math.max(0, visibleRight - visibleLeft)) / 100;
            const compact = visibleWidthPx < 34;
            const showText = visibleWidthPx > 132;
            const selected =
              selectedSegmentId === segment.id || selectedSegmentIds.includes(segment.id);
            const chipClassName = [
              "segment-chip",
              selected ? "selected" : "",
              compact ? "compact" : ""
            ]
              .filter(Boolean)
              .join(" ");

            return (
              <div
                key={segment.id}
                className={chipClassName}
                style={{
                  left: `${left}%`,
                  width: `${width}%`,
                  top: `${14 + (lane % 4) * 30}px`,
                  ["--segment-color" as string]: style.color
                }}
                title={`${style.label} ${formatTimecode(segment.startMs)} - ${formatTimecode(segment.endMs)}`}
              >
                <button
                  className="segment-handle left"
                  type="button"
                  aria-label="Resize segment start"
                  onPointerDown={(event) => onResizePointerDown(event, segment, "start")}
                />
                <button
                  className="segment-chip-main"
                  type="button"
                  onPointerDown={(event) =>
                    onSegmentPointerDown(event, segment, !compact)
                  }
                  onClick={(event) => {
                    if (event.altKey || suppressSegmentClickRef.current) {
                      suppressSegmentClickRef.current = false;
                      event.preventDefault();
                      event.stopPropagation();
                      return;
                    }

                    if (event.shiftKey) {
                      toggleSelectedSegment(segment.id);
                      return;
                    }

                    setSelectedSegment(segment.id);
                  }}
                  onDoubleClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    setSelectedSegment(segment.id);
                    setLoopRange(segment.startMs, segment.endMs);
                    props.seek(segment.startMs);
                  }}
                  aria-pressed={selected}
                >
                  <b>{style.prefix}</b>
                  {showText ? (
                    <span className="segment-label">
                      {getSegmentLabelSummary(segment)}
                    </span>
                  ) : null}
                </button>
                <button
                  className="segment-handle right"
                  type="button"
                  aria-label="Resize segment end"
                  onPointerDown={(event) => onResizePointerDown(event, segment, "end")}
                />
              </div>
            );
          })}

          {draft && draft.moved ? (
            <span
              className="draft-segment"
              style={{
                left: `${msToPct(Math.min(draft.startMs, draft.endMs))}%`,
                width: `${Math.max(
                  0.2,
                  msToPct(Math.max(draft.startMs, draft.endMs)) -
                    msToPct(Math.min(draft.startMs, draft.endMs))
                )}%`
              }}
            />
          ) : null}

          {playbackLeft >= 0 && playbackLeft <= 100 ? (
            <span
              className="playback-cursor"
              style={{ left: `${playbackLeft}%` }}
            />
          ) : null}

          {hoverLeft >= 0 && hoverLeft <= 100 ? (
            <span className="hover-cursor" style={{ left: `${hoverLeft}%` }}>
              <i>{formatTimecode(hoverMs ?? 0)}</i>
            </span>
          ) : null}
        </div>

        {segmentDetailsOpen &&
        selectedVisibleSegment &&
        selectedSegmentIds.length <= 1 &&
        !segmentInteractionActive ? (
          <SegmentPanel
            segment={selectedVisibleSegment}
            arrowLeftPx={selectedPanelArrowLeft}
            leftPx={selectedPanelLeft}
            topPx={selectedPanelTop}
            widthPx={selectedPanelWidth}
          />
        ) : null}
        {magnifierPreviewMs !== null ? (
          <ResizeMagnifier
            audioBuffer={props.audioBuffer}
            centerMs={magnifierPreviewMs}
            channelIndex={props.channel.index}
            durationMs={durationMs}
            sampleRate={props.audioBuffer?.sampleRate ?? metadata?.sampleRate ?? 48_000}
            showSlowHint={true}
            theme={theme}
          />
        ) : null}
      </div>
    </section>
  );
}
