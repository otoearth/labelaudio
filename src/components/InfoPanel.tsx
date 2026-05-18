"use client";

import { useState } from "react";
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Clock3,
  FileAudio,
  Info,
  Layers,
  ListChecks,
  RadioTower
} from "lucide-react";
import { getSegmentStyle, getValidationErrors, isSegmentComplete } from "@/lib/taxonomy";
import { formatTimecode } from "@/lib/time";
import { useAnnotationStore } from "@/store/annotation-store";

export function InfoPanel(props: { seek: (ms: number) => void }) {
  const [activeTab, setActiveTab] = useState<"details" | "segments">("details");
  const metadata = useAnnotationStore((state) => state.metadata);
  const channels = useAnnotationStore((state) => state.channels);
  const segments = useAnnotationStore((state) => state.segments);
  const selectedSegmentId = useAnnotationStore((state) => state.selectedSegmentId);
  const visibleStartMs = useAnnotationStore((state) => state.visibleStartMs);
  const visibleEndMs = useAnnotationStore((state) => state.visibleEndMs);
  const decodeStatus = useAnnotationStore((state) => state.decodeStatus);
  const decodeError = useAnnotationStore((state) => state.decodeError);
  const setSelectedSegment = useAnnotationStore((state) => state.setSelectedSegment);
  const setVisibleRange = useAnnotationStore((state) => state.setVisibleRange);

  const labeled = segments.filter(isSegmentComplete).length;
  const remaining = segments.length - labeled;
  const progress = segments.length > 0 ? (labeled / segments.length) * 100 : 0;
  const channelNames = new Map(channels.map((channel) => [channel.id, channel.name]));
  const sortedSegments = [...segments].sort((a, b) => {
    if (a.startMs !== b.startMs) {
      return a.startMs - b.startMs;
    }

    if (a.endMs !== b.endMs) {
      return a.endMs - b.endMs;
    }

    return a.id.localeCompare(b.id);
  });
  const unfinishedSegments = segments
    .filter((segment) => !isSegmentComplete(segment))
    .sort((a, b) => {
      if (a.startMs !== b.startMs) {
        return a.startMs - b.startMs;
      }

      if (a.endMs !== b.endMs) {
        return a.endMs - b.endMs;
      }

      return a.id.localeCompare(b.id);
    });

  function focusSegment(segmentId: string) {
    const segment = segments.find((item) => item.id === segmentId);
    if (!segment) {
      return;
    }

    const duration = metadata?.durationMs ?? Math.max(visibleEndMs, segment.endMs);
    const visibleLength = Math.min(duration, visibleEndMs - visibleStartMs);
    const centerMs = (segment.startMs + segment.endMs) / 2;
    const nextStart = Math.max(
      0,
      Math.min(duration - visibleLength, centerMs - visibleLength / 2)
    );

    setVisibleRange(nextStart, nextStart + visibleLength);
    setSelectedSegment(segment.id);
    props.seek(segment.startMs);
  }

  return (
    <aside className="side-panels" aria-label="Annotation side panels">
      <section className="info-panel" aria-label="Info panel">
        <div className="side-tabs" role="tablist" aria-label="Side panel views">
          <button
            className={activeTab === "details" ? "side-tab active" : "side-tab"}
            type="button"
            onClick={() => setActiveTab("details")}
          >
            Details
          </button>
          <button
            className={activeTab === "segments" ? "side-tab active" : "side-tab"}
            type="button"
            onClick={() => setActiveTab("segments")}
          >
            Segments <span>{segments.length}</span>
          </button>
        </div>

        {activeTab === "details" ? (
          <div className="info-panel-content">
            <div className="info-card accent">
              <FileAudio size={15} aria-hidden />
              <div>
                <span className="info-label">File</span>
                <strong
                  className="info-file-name"
                  title={metadata?.filename ?? "No audio loaded"}
                >
                  {metadata?.filename ?? "No audio loaded"}
                </strong>
              </div>
            </div>
            <div className="info-card">
              <Clock3 size={15} aria-hidden />
              <div>
                <span className="info-label">Duration</span>
                <strong>
                  {metadata ? formatTimecode(metadata.durationMs) : "--:--:--.---"}
                </strong>
              </div>
            </div>
            <div className="info-card">
              <RadioTower size={15} aria-hidden />
              <div>
                <span className="info-label">Sample rate</span>
                <strong>
                  {metadata ? `${metadata.sampleRate.toLocaleString()} Hz` : "Unknown"}
                </strong>
              </div>
            </div>
            <div className="info-card progress-card">
              <CheckCircle2 size={15} aria-hidden />
              <div>
                <span className="info-label">Progress</span>
                <strong>
                  {labeled} labeled / {remaining} remaining
                </strong>
                <div className="progress-track" aria-hidden>
                  <span style={{ width: `${progress}%` }} />
                </div>
              </div>
            </div>
            <div className={`info-card status-card status-${decodeStatus}`}>
              <Activity size={15} aria-hidden />
              <div>
                <span className="info-label">Status</span>
                <strong>
                  {decodeStatus === "error"
                    ? decodeError ?? "Audio error"
                    : decodeStatus === "loading"
                      ? "Decoding audio"
                      : decodeStatus === "ready"
                        ? `${segments.length} segments`
                        : "Ready to load"}
                </strong>
              </div>
            </div>

            <div className="side-section-title">
              <Info size={14} aria-hidden />
              Speakers
            </div>
            <div className="speaker-list">
              {channels.map((channel) => (
                <div key={channel.id} className="speaker-item">
                  <span className={`speaker-dot speaker-${channel.index + 1}`} />
                  <span>
                    <strong>{channel.name}</strong>
                    <em>Ch {channel.index + 1}</em>
                  </span>
                  <b>
                    {segments.filter((segment) => segment.channelId === channel.id).length}
                  </b>
                </div>
              ))}
            </div>

            <div className="side-section-title">
              <ListChecks size={14} aria-hidden />
              Unfinished Segments
              <span>{unfinishedSegments.length}</span>
            </div>
            <UnfinishedSegmentList
              unfinishedSegments={unfinishedSegments}
              selectedSegmentId={selectedSegmentId}
              channelNames={channelNames}
              focusSegment={focusSegment}
            />
          </div>
        ) : segments.length > 0 ? (
          <div className="segment-list-panel">
            <SegmentList
              segments={sortedSegments}
              selectedSegmentId={selectedSegmentId}
              channelNames={channelNames}
              focusSegment={focusSegment}
            />
          </div>
        ) : (
          <div className="side-empty-state">
            <span>
              <Layers size={24} aria-hidden />
            </span>
            <strong>No segments yet</strong>
            <p>Select a section of audio to create your first annotation segment.</p>
          </div>
        )}
      </section>
    </aside>
  );
}

function SegmentList(props: {
  segments: ReturnType<typeof useAnnotationStore.getState>["segments"];
  selectedSegmentId?: string;
  channelNames: Map<string, string>;
  focusSegment: (segmentId: string) => void;
}) {
  return (
    <div className="unfinished-list">
      {props.segments.map((segment) => {
        const style = getSegmentStyle(segment);
        const errors = getValidationErrors(segment);
        const selected = props.selectedSegmentId === segment.id;

        return (
          <button
            key={segment.id}
            className={selected ? "unfinished-segment-item selected" : "unfinished-segment-item"}
            style={{ ["--segment-color" as string]: style.color }}
            onClick={() => props.focusSegment(segment.id)}
          >
            <span className="unfinished-segment-badge">{style.prefix}</span>
            <span className="unfinished-segment-main">
              <strong>{style.label}</strong>
              <span>
                {props.channelNames.get(segment.channelId) ?? segment.channelId} ·{" "}
                {formatTimecode(segment.startMs)} - {formatTimecode(segment.endMs)}
              </span>
            </span>
            <span className="unfinished-segment-count">
              {errors.length ? errors.length : "OK"}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function UnfinishedSegmentList(props: {
  unfinishedSegments: ReturnType<typeof useAnnotationStore.getState>["segments"];
  selectedSegmentId?: string;
  channelNames: Map<string, string>;
  focusSegment: (segmentId: string) => void;
}) {
  if (props.unfinishedSegments.length === 0) {
    return (
      <div className="unfinished-empty">
        <span>
          <AlertCircle size={16} aria-hidden />
        </span>
        No unfinished segments
      </div>
    );
  }

  return (
    <div className="unfinished-list">
      {props.unfinishedSegments.map((segment) => {
        const style = getSegmentStyle(segment);
        const errors = getValidationErrors(segment);
        const selected = props.selectedSegmentId === segment.id;

        return (
          <button
            key={segment.id}
            className={selected ? "unfinished-segment-item selected" : "unfinished-segment-item"}
            style={{ ["--segment-color" as string]: style.color }}
            onClick={() => props.focusSegment(segment.id)}
          >
            <span className="unfinished-segment-badge">{style.prefix}</span>
            <span className="unfinished-segment-main">
              <strong>{style.label}</strong>
              <span>
                {props.channelNames.get(segment.channelId) ?? segment.channelId} ·{" "}
                {formatTimecode(segment.startMs)} - {formatTimecode(segment.endMs)}
              </span>
            </span>
            <span className="unfinished-segment-count">{errors.length}</span>
          </button>
        );
      })}
    </div>
  );
}
