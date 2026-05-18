"use client";

import { ChevronsDownUp, MessageSquareText, Tags } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent
} from "react";
import { SegmentPanel } from "@/components/SegmentPanel";
import { ResizeMagnifier } from "@/components/ResizeMagnifier";
import { formatTimecode } from "@/lib/time";
import {
  estimateSegmentPanelHeight,
  getSegmentLabelSummary,
  getSegmentStyle
} from "@/lib/taxonomy";
import { useAnnotationStore } from "@/store/annotation-store";
import type { AnnotationSegment, ChannelMetadata } from "@/types/annotations";

type ConversationViewProps = {
  audioBuffer: AudioBuffer | null;
  pause: () => void;
  playFrom: (ms: number) => void;
};

type ConversationPanelPosition = {
  segmentId: string;
  leftPx: number;
  topPx?: number;
  bottomPx?: number;
  widthPx: number;
  arrowLeftPx: number;
  placement: "above" | "below";
};

const PANEL_EDGE_GAP_PX = 12;
const PANEL_ANCHOR_GAP_PX = 8;
const PANEL_MAX_WIDTH_PX = 640;
const PANEL_BELOW_COMFORT_HEIGHT_PX = 248;
const TIMESTAMP_DRAG_MS_PER_PX = 8;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function estimatePanelHeight(segment: AnnotationSegment) {
  return estimateSegmentPanelHeight(segment);
}

function getConversationPanelPosition(
  segment: AnnotationSegment,
  anchorElement: HTMLElement
): ConversationPanelPosition {
  const rect = anchorElement.getBoundingClientRect();
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const usableWidth = Math.max(160, viewportWidth - PANEL_EDGE_GAP_PX * 2);
  const widthPx = Math.min(PANEL_MAX_WIDTH_PX, usableWidth);
  const leftPx = clamp(
    rect.left - 76,
    PANEL_EDGE_GAP_PX,
    Math.max(PANEL_EDGE_GAP_PX, viewportWidth - widthPx - PANEL_EDGE_GAP_PX)
  );
  const anchorCenterX = rect.left + rect.width / 2;
  const arrowLeftPx = clamp(anchorCenterX - leftPx, 16, widthPx - 16);
  const estimatedHeight = estimatePanelHeight(segment);
  const belowTop = rect.bottom + PANEL_ANCHOR_GAP_PX;
  const belowSpace = viewportHeight - belowTop - PANEL_EDGE_GAP_PX;
  const aboveSpace = rect.top - PANEL_ANCHOR_GAP_PX - PANEL_EDGE_GAP_PX;
  const requiredBelowSpace = Math.max(
    estimatedHeight,
    PANEL_BELOW_COMFORT_HEIGHT_PX
  );
  const placement =
    belowSpace < requiredBelowSpace && aboveSpace > belowSpace
      ? "above"
      : "below";
  const topPx = placement === "below" ? belowTop : undefined;
  const bottomPx =
    placement === "above"
      ? Math.max(PANEL_EDGE_GAP_PX, viewportHeight - rect.top + PANEL_ANCHOR_GAP_PX)
      : undefined;

  return {
    segmentId: segment.id,
    leftPx,
    topPx,
    bottomPx,
    widthPx,
    arrowLeftPx,
    placement
  };
}

function samePanelPosition(
  current: ConversationPanelPosition | null,
  next: ConversationPanelPosition
) {
  return (
    current?.segmentId === next.segmentId &&
    current.leftPx === next.leftPx &&
    (current.topPx ?? null) === (next.topPx ?? null) &&
    (current.bottomPx ?? null) === (next.bottomPx ?? null) &&
    current.widthPx === next.widthPx &&
    current.arrowLeftPx === next.arrowLeftPx &&
    current.placement === next.placement
  );
}

function formatConversationTime(ms: number) {
  const formatted = formatTimecode(ms);
  return formatted.startsWith("00:") ? formatted.slice(3) : formatted;
}

function getSpeakerName(channels: ChannelMetadata[], channelId: string) {
  return channels.find((channel) => channel.id === channelId)?.name ?? channelId;
}

function getSpeakerColor(channel?: ChannelMetadata) {
  if (!channel) {
    return "var(--speaker-1)";
  }

  return `var(--speaker-${channel.index + 1}, var(--speaker-1))`;
}

function normalizeTranscript(value: string) {
  const normalized = value.replace(/\s+/g, " ").trim();
  return normalized ? normalized : undefined;
}

function ConversationTranscript(props: {
  segment: AnnotationSegment;
  onCommit: (segmentId: string, transcript: string | undefined) => void;
  onFocusTranscript: () => void;
}) {
  const editorRef = useRef<HTMLDivElement | null>(null);
  const editingRef = useRef(false);
  const transcript = props.segment.transcript ?? "";

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || editingRef.current) {
      return;
    }

    if (editor.textContent !== transcript) {
      editor.textContent = transcript;
    }
  }, [props.segment.id, transcript]);

  function commit() {
    const nextTranscript = normalizeTranscript(editorRef.current?.textContent ?? "");
    const currentTranscript = normalizeTranscript(transcript);
    editingRef.current = false;

    if (nextTranscript !== currentTranscript) {
      props.onCommit(props.segment.id, nextTranscript);
    }
  }

  function reset() {
    const editor = editorRef.current;
    if (editor) {
      editor.textContent = transcript;
      editor.blur();
    }
    editingRef.current = false;
  }

  return (
    <div
      ref={editorRef}
      className="conversation-transcript"
      contentEditable
      data-placeholder="No transcript"
      role="textbox"
      aria-label="Transcript"
      suppressContentEditableWarning
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onFocus={(event) => {
        event.stopPropagation();
        editingRef.current = true;
        props.onFocusTranscript();
      }}
      onBlur={commit}
      onKeyDown={(event) => {
        event.stopPropagation();

        if (event.key === "Enter") {
          event.preventDefault();
          editorRef.current?.blur();
        }

        if (event.key === "Escape") {
          event.preventDefault();
          reset();
        }
      }}
    />
  );
}

export function ConversationView(props: ConversationViewProps) {
  const rowRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const panelAnchorRef = useRef<HTMLElement | null>(null);
  const currentMsRef = useRef(0);
  const [conversationPanelPosition, setConversationPanelPosition] =
    useState<ConversationPanelPosition | null>(null);
  const [timeDragPreview, setTimeDragPreview] = useState<{
    segmentId: string;
    ms: number;
    channelIndex: number;
  } | null>(null);
  const channels = useAnnotationStore((state) => state.channels);
  const segments = useAnnotationStore((state) => state.segments);
  const metadata = useAnnotationStore((state) => state.metadata);
  const currentMs = useAnnotationStore((state) => state.currentMs);
  const isPlaying = useAnnotationStore((state) => state.isPlaying);
  const theme = useAnnotationStore((state) => state.theme);
  const selectedSegmentId = useAnnotationStore((state) => state.selectedSegmentId);
  const segmentDetailsOpen = useAnnotationStore((state) => state.segmentDetailsOpen);
  const setSelectedSegment = useAnnotationStore((state) => state.setSelectedSegment);
  const setSegmentDetailsOpen = useAnnotationStore(
    (state) => state.setSegmentDetailsOpen
  );
  const beginSegmentBatch = useAnnotationStore((state) => state.beginSegmentBatch);
  const updateSegmentLive = useAnnotationStore((state) => state.updateSegmentLive);
  const updateSegmentDraft = useAnnotationStore((state) => state.updateSegmentDraft);
  const endSegmentBatch = useAnnotationStore((state) => state.endSegmentBatch);
  const mergeSegmentPair = useAnnotationStore((state) => state.mergeSegmentPair);
  const durationMs = metadata?.durationMs ?? 0;

  useEffect(() => {
    currentMsRef.current = currentMs;
  }, [currentMs]);

  const conversationRows = useMemo(
    () =>
      [...segments].sort(
        (a, b) =>
          a.startMs - b.startMs ||
          a.endMs - b.endMs ||
          a.channelId.localeCompare(b.channelId) ||
          a.id.localeCompare(b.id)
      ),
    [segments]
  );

  const activeSegmentIds = useMemo(
    () =>
      conversationRows
        .filter(
          (segment) => currentMs >= segment.startMs && currentMs < segment.endMs
        )
        .map((segment) => segment.id),
    [conversationRows, currentMs]
  );
  const activeSegmentIdSet = useMemo(
    () => new Set(activeSegmentIds),
    [activeSegmentIds]
  );
  const firstActiveSegmentId = activeSegmentIds[0];

  useEffect(() => {
    if (!firstActiveSegmentId) {
      return;
    }

    rowRefs.current[firstActiveSegmentId]?.scrollIntoView({
      block: "nearest",
      behavior: isPlaying ? "smooth" : "auto"
    });
  }, [firstActiveSegmentId, isPlaying]);

  const activePanelSegmentId = conversationPanelPosition?.segmentId;
  const panelSegment = activePanelSegmentId
    ? segments.find((segment) => segment.id === activePanelSegmentId)
    : undefined;

  const repositionConversationPanel = useCallback(
    () => {
      const segment = panelSegment;
      const anchor = panelAnchorRef.current;
      if (!segment || !anchor) {
        return;
      }

      const nextPosition = getConversationPanelPosition(segment, anchor);
      setConversationPanelPosition((currentPosition) =>
        samePanelPosition(currentPosition, nextPosition)
          ? currentPosition
          : nextPosition
      );
    },
    [panelSegment]
  );

  useLayoutEffect(() => {
    if (!segmentDetailsOpen || !activePanelSegmentId || !panelSegment) {
      return;
    }

    let frame = 0;

    function queueReposition() {
      if (frame) {
        cancelAnimationFrame(frame);
      }

      frame = requestAnimationFrame(() => {
        frame = 0;
        repositionConversationPanel();
      });
    }

    window.addEventListener("resize", queueReposition);
    window.addEventListener("scroll", queueReposition, true);
    return () => {
      if (frame) {
        cancelAnimationFrame(frame);
      }
      panelAnchorRef.current = null;
      window.removeEventListener("resize", queueReposition);
      window.removeEventListener("scroll", queueReposition, true);
    };
  }, [
    activePanelSegmentId,
    panelSegment,
    segmentDetailsOpen,
    repositionConversationPanel
  ]);

  function commitTranscript(segmentId: string, transcript: string | undefined) {
    updateSegmentDraft(segmentId, { transcript });
  }

  function beginTimestampDrag(
    event: ReactPointerEvent<HTMLButtonElement>,
    segment: AnnotationSegment,
    side: "start" | "end"
  ) {
    if (!metadata) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    setSelectedSegment(segment.id);
    setSegmentDetailsOpen(false);
    setConversationPanelPosition(null);
    panelAnchorRef.current = null;
    const resumeAfterDrag = isPlaying;
    if (resumeAfterDrag) {
      props.pause();
    }

    const channel = channels.find((item) => item.id === segment.channelId);
    const minMs = side === "start" ? 0 : segment.startMs + 1;
    const maxMs = side === "start" ? segment.endMs - 1 : durationMs;
    let activeMs = side === "start" ? segment.startMs : segment.endMs;
    let lastClientX = event.clientX;
    beginSegmentBatch();
    setTimeDragPreview({
      segmentId: segment.id,
      ms: activeMs,
      channelIndex: channel?.index ?? 0
    });

    function onMove(moveEvent: PointerEvent) {
      const fineScale = moveEvent.metaKey || moveEvent.ctrlKey ? 1 / 5 : 1;
      const deltaMs =
        (moveEvent.clientX - lastClientX) *
        TIMESTAMP_DRAG_MS_PER_PX *
        fineScale;
      lastClientX = moveEvent.clientX;
      activeMs = Math.min(maxMs, Math.max(minMs, activeMs + deltaMs));
      const nextMs = Math.round(activeMs);
      setTimeDragPreview({
        segmentId: segment.id,
        ms: nextMs,
        channelIndex: channel?.index ?? 0
      });
      updateSegmentLive(
        segment.id,
        side === "start" ? { startMs: nextMs } : { endMs: nextMs }
      );
    }

    function finish() {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      endSegmentBatch();
      setTimeDragPreview(null);
      if (resumeAfterDrag) {
        props.playFrom(currentMsRef.current);
      }
    }

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  }

  if (conversationRows.length === 0) {
    return (
      <div className="conversation-view conversation-empty">
        <MessageSquareText size={20} aria-hidden />
        <span>No conversation segments</span>
      </div>
    );
  }

  return (
    <div className="conversation-view" aria-label="Conversation view">
      {conversationRows.map((segment, index) => {
        const nextSegment = conversationRows[index + 1];
        const canMergeNext = nextSegment?.channelId === segment.channelId;
        const label = getSegmentLabelSummary(segment);
        const style = getSegmentStyle(segment);
        const channel = channels.find((item) => item.id === segment.channelId);
        const isActive = activeSegmentIdSet.has(segment.id);
        const progress =
          isActive && segment.endMs > segment.startMs
            ? Math.min(
                100,
                Math.max(
                  0,
                  ((currentMs - segment.startMs) / (segment.endMs - segment.startMs)) *
                    100
                )
              )
            : 0;

        return (
          <div className="conversation-group" key={segment.id}>
            <div
              ref={(node) => {
                rowRefs.current[segment.id] = node;
              }}
              className={
                isActive
                  ? "conversation-row conversation-row-active"
                  : "conversation-row"
              }
              style={{
                ["--speaker-color" as string]: getSpeakerColor(channel),
                ["--conversation-label-color" as string]: style.color,
                ["--conversation-progress" as string]: `${progress}%`
              }}
              onClick={() => {
                if (conversationPanelPosition?.segmentId !== segment.id) {
                  setConversationPanelPosition(null);
                }
                props.playFrom(segment.startMs);
              }}
            >
              <div
                className="conversation-speaker"
                data-initial={`S${(channel?.index ?? 0) + 1}`}
              >
                <span>{getSpeakerName(channels, segment.channelId)}</span>
              </div>
              <div className="conversation-meta">
                <div className="conversation-time">
                  <button
                    className="conversation-time-value"
                    type="button"
                    onPointerDown={(event) =>
                      beginTimestampDrag(event, segment, "start")
                    }
                    title="Drag to adjust start time"
                  >
                    {formatConversationTime(segment.startMs)}
                  </button>
                  <span>-</span>
                  <button
                    className="conversation-time-value"
                    type="button"
                    onPointerDown={(event) =>
                      beginTimestampDrag(event, segment, "end")
                    }
                    title="Drag to adjust end time"
                  >
                    {formatConversationTime(segment.endMs)}
                  </button>
                </div>
                <button
                  className="conversation-label"
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    setSelectedSegment(segment.id);
                    panelAnchorRef.current = event.currentTarget;
                    setConversationPanelPosition(
                      getConversationPanelPosition(segment, event.currentTarget)
                    );
                  }}
                >
                  <Tags size={13} aria-hidden />
                  <span>{label}</span>
                </button>
              </div>
              <ConversationTranscript
                segment={segment}
                onCommit={commitTranscript}
                onFocusTranscript={() => {
                  if (conversationPanelPosition?.segmentId !== segment.id) {
                    setConversationPanelPosition(null);
                  }
                  props.playFrom(segment.startMs);
                }}
              />
            </div>

            {conversationPanelPosition?.segmentId === segment.id &&
            segmentDetailsOpen &&
            selectedSegmentId === segment.id ? (
              <div
                className={`conversation-panel-layer ${conversationPanelPosition.placement}`}
                style={{
                  left: `${conversationPanelPosition.leftPx}px`,
                  top:
                    conversationPanelPosition.topPx === undefined
                      ? undefined
                      : `${conversationPanelPosition.topPx}px`,
                  bottom:
                    conversationPanelPosition.bottomPx === undefined
                      ? undefined
                      : `${conversationPanelPosition.bottomPx}px`,
                  width: `${conversationPanelPosition.widthPx}px`
                }}
              >
                <SegmentPanel
                  segment={segment}
                  leftPx={0}
                  topPx={0}
                  widthPx={conversationPanelPosition.widthPx}
                  arrowLeftPx={conversationPanelPosition.arrowLeftPx}
                />
              </div>
            ) : null}

            {canMergeNext ? (
              <div className="conversation-merge-slot">
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    mergeSegmentPair(segment.id, nextSegment.id);
                  }}
                >
                  <ChevronsDownUp size={13} aria-hidden />
                  Merge
                </button>
              </div>
            ) : null}
          </div>
        );
      })}
      {timeDragPreview ? (
        <ResizeMagnifier
          audioBuffer={props.audioBuffer}
          centerMs={timeDragPreview.ms}
          channelIndex={timeDragPreview.channelIndex}
          durationMs={durationMs}
          sampleRate={props.audioBuffer?.sampleRate ?? metadata?.sampleRate ?? 48_000}
          showSlowHint={true}
          theme={theme}
        />
      ) : null}
    </div>
  );
}
