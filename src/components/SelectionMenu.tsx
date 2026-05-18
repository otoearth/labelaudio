"use client";

import { GitMerge, Scissors, X } from "lucide-react";
import { useAnnotationStore } from "@/store/annotation-store";
import type { AnnotationSegment } from "@/types/annotations";

function isSegment(segment: AnnotationSegment | undefined): segment is AnnotationSegment {
  return Boolean(segment);
}

export function SelectionMenu() {
  const segments = useAnnotationStore((state) => state.segments);
  const channels = useAnnotationStore((state) => state.channels);
  const currentMs = useAnnotationStore((state) => state.currentMs);
  const selectedSegmentIds = useAnnotationStore((state) => state.selectedSegmentIds);
  const mergeSelectedSegmentWithNext = useAnnotationStore(
    (state) => state.mergeSelectedSegmentWithNext
  );
  const mergeSelectedSegments = useAnnotationStore((state) => state.mergeSelectedSegments);
  const splitSelectedSegment = useAnnotationStore((state) => state.splitSelectedSegment);
  const setSelectedSegment = useAnnotationStore((state) => state.setSelectedSegment);

  const selectedSegments = selectedSegmentIds
    .map((id) => segments.find((segment) => segment.id === id))
    .filter(isSegment);

  if (selectedSegments.length === 0) {
    return null;
  }

  const channelId = selectedSegments[0].channelId;
  const sameChannel = selectedSegments.every((segment) => segment.channelId === channelId);
  if (selectedSegments.length > 1 && !sameChannel) {
    return null;
  }

  const channelName =
    channels.find((channel) => channel.id === channelId)?.name ?? "Selected channel";
  const selectedSegment = selectedSegments[0];
  const canSplit =
    selectedSegments.length === 1 &&
    currentMs > selectedSegment.startMs &&
    currentMs < selectedSegment.endMs;
  const nextSegment =
    selectedSegments.length === 1
      ? segments
          .filter(
            (segment) =>
              segment.channelId === selectedSegment.channelId &&
              segment.id !== selectedSegment.id &&
              (segment.startMs > selectedSegment.startMs ||
                (segment.startMs === selectedSegment.startMs &&
                  segment.endMs > selectedSegment.endMs))
          )
          .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs)[0]
      : undefined;

  return (
    <div className="selection-menu" role="menu" aria-label="Selected segment actions">
      <span>
        {selectedSegments.length} selected · {channelName}
      </span>
      {selectedSegments.length === 1 ? (
        <>
          <button
            className="selection-menu-button"
            onClick={splitSelectedSegment}
            disabled={!canSplit}
            title={canSplit ? "Split at cursor" : "Move cursor inside the selected segment"}
          >
            <Scissors size={14} />
            SPLIT
          </button>
          <button
            className="selection-menu-button"
            onClick={mergeSelectedSegmentWithNext}
            disabled={!nextSegment}
            title={
              nextSegment
                ? "Merge with the next segment on this channel"
                : "No next segment on this channel"
            }
          >
            <GitMerge size={14} />
            MERGE NEXT
          </button>
        </>
      ) : (
        <button className="selection-menu-button" onClick={mergeSelectedSegments}>
          <GitMerge size={14} />
          MERGE
        </button>
      )}
      <button
        className="selection-menu-icon"
        onClick={() => setSelectedSegment(undefined)}
        title="Clear selection"
      >
        <X size={14} />
      </button>
    </div>
  );
}
