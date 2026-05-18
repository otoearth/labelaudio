"use client";

import { create } from "zustand";
import { createDefaultChannels, createDefaultTrackStates } from "@/lib/channels";
import {
  defaultLabelConfig,
  getBuiltinLabelConfig,
  normalizeSegmentLabels,
  pruneSegmentLabels,
  setActiveLabelConfig
} from "@/lib/taxonomy";
import { clampMs } from "@/lib/time";
import type {
  AnnotationSegment,
  AudioMetadata,
  ChannelMetadata,
  LabelConfig,
  LabelConfigSource,
  ThemeMode,
  TrackUiState
} from "@/types/annotations";

export type PlaybackMode = "once" | "loop";
type DecodeStatus = "empty" | "loading" | "ready" | "error";
export type HistorySnapshot = {
  segments: AnnotationSegment[];
  selectedSegmentId?: string;
  selectedSegmentIds: string[];
  segmentDetailsOpen: boolean;
};

export interface RestorableAnnotationState {
  metadata: AudioMetadata | null;
  channels: ChannelMetadata[];
  currentMs: number;
  speed: number;
  playbackMode: PlaybackMode;
  muteNonSegment: boolean;
  loopRangeStartMs: number;
  loopRangeEndMs: number;
  visibleStartMs: number;
  visibleEndMs: number;
  trackStates: Record<string, TrackUiState>;
  segments: AnnotationSegment[];
  selectedSegmentId?: string;
  selectedSegmentIds: string[];
  segmentDetailsOpen: boolean;
  theme: ThemeMode;
  labelConfig?: LabelConfig;
  labelConfigId?: string;
  labelConfigSource?: LabelConfigSource;
  history?: HistorySnapshot[];
  future?: HistorySnapshot[];
}

interface AnnotationStore {
  metadata: AudioMetadata | null;
  channels: ChannelMetadata[];
  decodeStatus: DecodeStatus;
  decodeError?: string;
  decodeProgress: number | null;
  decodeMessage: string;
  currentMs: number;
  isPlaying: boolean;
  speed: number;
  playbackMode: PlaybackMode;
  muteNonSegment: boolean;
  loopRangeStartMs: number;
  loopRangeEndMs: number;
  visibleStartMs: number;
  visibleEndMs: number;
  trackStates: Record<string, TrackUiState>;
  segments: AnnotationSegment[];
  selectedSegmentId?: string;
  selectedSegmentIds: string[];
  segmentDetailsOpen: boolean;
  theme: ThemeMode;
  labelConfig: LabelConfig;
  labelConfigSource: LabelConfigSource;
  labelConfigVersion: number;
  history: HistorySnapshot[];
  future: HistorySnapshot[];
  segmentBatchOpen: boolean;
  setAudioProject: (
    metadata: AudioMetadata,
    channels: ChannelMetadata[],
    options?: { keepSegments?: boolean }
  ) => void;
  resetProject: () => void;
  setDecodeStatus: (
    status: DecodeStatus,
    error?: string,
    progress?: number | null,
    message?: string
  ) => void;
  setCurrentMs: (ms: number) => void;
  setPlaying: (playing: boolean) => void;
  setSpeed: (speed: number) => void;
  setPlaybackMode: (mode: PlaybackMode) => void;
  setMuteNonSegment: (enabled: boolean) => void;
  toggleMuteNonSegment: () => void;
  setLoopRange: (startMs: number, endMs: number) => void;
  setVisibleRange: (startMs: number, endMs: number) => void;
  zoomVisibleRange: (factor: number, anchorMs?: number) => void;
  toggleTheme: () => void;
  setLabelConfig: (config: LabelConfig, source: LabelConfigSource) => void;
  toggleTrackMute: (channelId: string) => void;
  toggleTrackSolo: (channelId: string) => void;
  toggleExclusiveTrackSolo: (channelId: string) => void;
  toggleTrackCollapse: (channelId: string) => void;
  toggleTrackFullHeight: (channelId: string) => void;
  toggleTrackTranscript: (channelId: string) => void;
  toggleTrackSpectrogram: (channelId: string) => void;
  setTrackVolume: (channelId: string, volume: number) => void;
  setSelectedSegment: (segmentId?: string) => void;
  setSegmentDetailsOpen: (open: boolean) => void;
  toggleSelectedSegment: (segmentId: string) => void;
  createSegment: (segment: AnnotationSegment) => void;
  importSegments: (segments: AnnotationSegment[], channels?: ChannelMetadata[]) => void;
  beginSegmentBatch: () => void;
  updateSegmentLive: (segmentId: string, patch: Partial<AnnotationSegment>) => void;
  updateSegmentDraft: (segmentId: string, patch: Partial<AnnotationSegment>) => void;
  saveSegment: (segmentId: string) => void;
  editSegment: (segmentId: string) => void;
  deleteSegment: (segmentId: string) => void;
  deleteSelectedSegments: () => void;
  duplicateSelectedSegments: () => void;
  splitSegmentAt: (segmentId: string, splitMs: number) => void;
  splitSelectedSegment: () => void;
  mergeSegmentPair: (firstSegmentId: string, secondSegmentId: string) => void;
  mergeSelectedSegmentWithNext: () => void;
  mergeSelectedSegments: () => void;
  endSegmentBatch: () => void;
  undo: () => void;
  redo: () => void;
  restoreSavedState: (savedState: RestorableAnnotationState) => void;
}

const MAX_HISTORY = 30;
const DEFAULT_VISIBLE_MS = 60_000;
export const MIN_VISIBLE_MS = 250;
const MIN_LOOP_RANGE_MS = 20;
const DEFAULT_TRACK_UI_STATE: TrackUiState = {
  muted: false,
  solo: false,
  collapsed: false,
  fullHeight: false,
  transcriptVisible: true,
  spectrogramVisible: false,
  volume: 1
};

function clampTrackVolume(volume: number) {
  if (!Number.isFinite(volume)) {
    return 1;
  }

  return Math.min(1.5, Math.max(0, volume));
}

function cloneSegments(segments: AnnotationSegment[]): AnnotationSegment[] {
  return segments.map((segment) => ({
    ...segment,
    labels: normalizeSegmentLabels(segment.labels, segment as AnnotationSegment)
  }));
}

function createHistorySnapshot(
  state: Pick<
    AnnotationStore,
    "segments" | "selectedSegmentId" | "selectedSegmentIds" | "segmentDetailsOpen"
  >
): HistorySnapshot {
  return {
    segments: cloneSegments(state.segments),
    selectedSegmentId: state.selectedSegmentId,
    selectedSegmentIds: [...state.selectedSegmentIds],
    segmentDetailsOpen: state.segmentDetailsOpen
  };
}

function cloneHistorySnapshots(snapshots: HistorySnapshot[] | undefined) {
  return (snapshots ?? []).map((snapshot) => ({
    segments: cloneSegments(snapshot.segments),
    selectedSegmentId: snapshot.selectedSegmentId,
    selectedSegmentIds: [...snapshot.selectedSegmentIds],
    segmentDetailsOpen: snapshot.segmentDetailsOpen
  }));
}

function reconcileSelection(
  segments: AnnotationSegment[],
  selectedSegmentId: string | undefined,
  selectedSegmentIds: string[]
): Pick<AnnotationStore, "selectedSegmentId" | "selectedSegmentIds"> {
  const validSegmentIds = new Set(segments.map((segment) => segment.id));
  const nextSelectedSegmentIds = selectedSegmentIds.filter((id) =>
    validSegmentIds.has(id)
  );
  const nextSelectedSegmentId =
    selectedSegmentId && validSegmentIds.has(selectedSegmentId)
      ? selectedSegmentId
      : nextSelectedSegmentIds[nextSelectedSegmentIds.length - 1];

  return {
    selectedSegmentId: nextSelectedSegmentId,
    selectedSegmentIds: nextSelectedSegmentId
      ? nextSelectedSegmentIds.includes(nextSelectedSegmentId)
        ? nextSelectedSegmentIds
        : [nextSelectedSegmentId]
      : []
  };
}

function createSegmentId() {
  return `segment_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

function withHistory(
  state: AnnotationStore
): Pick<AnnotationStore, "history" | "future"> {
  return {
    history: [...state.history, createHistorySnapshot(state)].slice(-MAX_HISTORY),
    future: []
  };
}

function mergeTranscriptText(segments: AnnotationSegment[]) {
  const transcripts = [...segments]
    .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs)
    .map((segment) => segment.transcript?.trim())
    .filter((transcript): transcript is string => Boolean(transcript));

  return transcripts.length > 0 ? transcripts.join(" ") : undefined;
}

function splitSegmentAtMs(
  state: AnnotationStore,
  segmentId: string,
  rawSplitMs: number,
  options?: { preserveSelection?: boolean }
): Partial<AnnotationStore> {
  const selectedSegment = state.segments.find((segment) => segment.id === segmentId);
  if (!selectedSegment) {
    return {};
  }

  const duration = state.metadata?.durationMs ?? DEFAULT_VISIBLE_MS;
  const splitMs = clampMs(Math.round(rawSplitMs), duration);
  if (splitMs <= selectedSegment.startMs || splitMs >= selectedSegment.endMs) {
    return {};
  }

  const now = new Date().toISOString();
  const nextSegmentId = createSegmentId();
  const nextSegment: AnnotationSegment = {
    ...selectedSegment,
    id: nextSegmentId,
    startMs: splitMs,
    endMs: selectedSegment.endMs,
    createdAt: now,
    updatedAt: now
  };

  const selectionPatch = options?.preserveSelection
    ? {}
    : {
        selectedSegmentId: selectedSegment.id,
        selectedSegmentIds: [selectedSegment.id],
        segmentDetailsOpen: true
      };

  return {
    ...withHistory(state),
    segments: state.segments.flatMap((segment) =>
      segment.id === selectedSegment.id
        ? [
            {
              ...segment,
              endMs: splitMs,
              updatedAt: now
            },
            nextSegment
          ]
        : [segment]
    ),
    ...selectionPatch,
    segmentBatchOpen: false
  };
}

function clampVisibleRange(
  startMs: number,
  endMs: number,
  durationMs: number
): { visibleStartMs: number; visibleEndMs: number } {
  const duration = Math.max(MIN_VISIBLE_MS, durationMs || DEFAULT_VISIBLE_MS);
  const rawLength = Math.max(MIN_VISIBLE_MS, endMs - startMs);
  const length = Math.min(rawLength, duration);
  const start = clampMs(Math.min(startMs, duration - length), duration);
  const end = clampMs(start + length, duration);

  return {
    visibleStartMs: start,
    visibleEndMs: Math.max(start + MIN_VISIBLE_MS, end)
  };
}

function clampLoopRange(
  startMs: number,
  endMs: number,
  durationMs: number
): { loopRangeStartMs: number; loopRangeEndMs: number } {
  const duration = Math.max(MIN_LOOP_RANGE_MS, durationMs || DEFAULT_VISIBLE_MS);
  const rawStart = clampMs(Math.min(startMs, endMs), duration);
  const rawEnd = clampMs(Math.max(startMs, endMs), duration);

  if (rawEnd - rawStart >= MIN_LOOP_RANGE_MS) {
    return {
      loopRangeStartMs: rawStart,
      loopRangeEndMs: rawEnd
    };
  }

  if (rawStart <= 0) {
    return {
      loopRangeStartMs: 0,
      loopRangeEndMs: Math.min(duration, MIN_LOOP_RANGE_MS)
    };
  }

  if (rawEnd >= duration) {
    return {
      loopRangeStartMs: Math.max(0, duration - MIN_LOOP_RANGE_MS),
      loopRangeEndMs: duration
    };
  }

  return {
    loopRangeStartMs: rawStart,
    loopRangeEndMs: Math.min(duration, rawStart + MIN_LOOP_RANGE_MS)
  };
}

function normalizePatch(
  segment: AnnotationSegment,
  patch: Partial<AnnotationSegment>
): AnnotationSegment {
  const next = {
    ...segment,
    ...patch,
    labels: pruneSegmentLabels({
      ...normalizeSegmentLabels(segment.labels, segment as AnnotationSegment),
      ...(patch.labels ?? {})
    }),
    startMs: Math.round(patch.startMs ?? segment.startMs),
    endMs: Math.round(patch.endMs ?? segment.endMs),
    updatedAt: new Date().toISOString()
  };

  return next;
}

export const useAnnotationStore = create<AnnotationStore>((set, get) => ({
  metadata: null,
  channels: [],
  decodeStatus: "empty",
  decodeProgress: null,
  decodeMessage: "",
  currentMs: 0,
  isPlaying: false,
  speed: 1,
  playbackMode: "once",
  muteNonSegment: false,
  loopRangeStartMs: 0,
  loopRangeEndMs: DEFAULT_VISIBLE_MS,
  visibleStartMs: 0,
  visibleEndMs: DEFAULT_VISIBLE_MS,
  trackStates: {},
  segments: [],
  selectedSegmentIds: [],
  segmentDetailsOpen: false,
  theme: "light",
  labelConfig: defaultLabelConfig,
  labelConfigSource: "builtin",
  labelConfigVersion: 0,
  history: [],
  future: [],
  segmentBatchOpen: false,
  setAudioProject: (metadata, channels, options) =>
    set((state) => {
      const visible = clampVisibleRange(
        0,
        Math.min(DEFAULT_VISIBLE_MS, metadata.durationMs),
        metadata.durationMs
      );

      return {
        metadata,
        channels,
        trackStates: createDefaultTrackStates(channels),
        currentMs: 0,
        isPlaying: false,
        muteNonSegment: false,
        decodeStatus: "ready",
        decodeError: undefined,
        decodeProgress: 1,
        decodeMessage: "Audio ready",
        loopRangeStartMs: 0,
        loopRangeEndMs: metadata.durationMs,
        visibleStartMs: visible.visibleStartMs,
        visibleEndMs: visible.visibleEndMs,
        segments: options?.keepSegments ? state.segments : [],
        selectedSegmentId: undefined,
        selectedSegmentIds: [],
        segmentDetailsOpen: false,
        history: [],
        future: [],
        segmentBatchOpen: false
      };
    }),
  resetProject: () =>
    set((state) => ({
      metadata: null,
      channels: [],
      decodeStatus: "empty",
      decodeError: undefined,
      decodeProgress: null,
      decodeMessage: "",
      currentMs: 0,
      isPlaying: false,
      speed: 1,
      playbackMode: "once",
      muteNonSegment: false,
      loopRangeStartMs: 0,
      loopRangeEndMs: DEFAULT_VISIBLE_MS,
      visibleStartMs: 0,
      visibleEndMs: DEFAULT_VISIBLE_MS,
      trackStates: {},
      segments: [],
      selectedSegmentId: undefined,
      selectedSegmentIds: [],
      segmentDetailsOpen: false,
      theme: state.theme,
      labelConfig: state.labelConfig,
      labelConfigSource: state.labelConfigSource,
      labelConfigVersion: state.labelConfigVersion,
      history: [],
      future: [],
      segmentBatchOpen: false
    })),
  setDecodeStatus: (status, error, progress, message) =>
    set({
      decodeStatus: status,
      decodeError: error,
      decodeProgress:
        progress === undefined ? (status === "loading" ? null : null) : progress,
      decodeMessage:
        message ??
        (status === "loading"
          ? "Loading audio"
          : status === "error"
            ? "Audio load failed"
            : status === "ready"
              ? "Audio ready"
              : ""),
      isPlaying: status === "ready" ? get().isPlaying : false
    }),
  setCurrentMs: (ms) =>
    set((state) => {
      const duration = state.metadata?.durationMs ?? DEFAULT_VISIBLE_MS;
      const currentMs = clampMs(ms, duration);
      const loopStart = Math.min(state.loopRangeStartMs, state.loopRangeEndMs);
      const loopEnd = Math.max(state.loopRangeStartMs, state.loopRangeEndMs);
      const isOutsideLoopRange = currentMs < loopStart || currentMs > loopEnd;

      if (isOutsideLoopRange) {
        return {
          currentMs,
          loopRangeStartMs: 0,
          loopRangeEndMs: duration
        };
      }

      return { currentMs };
    }),
  setPlaying: (playing) => set({ isPlaying: playing }),
  setSpeed: (speed) => set({ speed }),
  setPlaybackMode: (mode) => set({ playbackMode: mode }),
  setMuteNonSegment: (enabled) => set({ muteNonSegment: enabled }),
  toggleMuteNonSegment: () =>
    set((state) => ({ muteNonSegment: !state.muteNonSegment })),
  setLoopRange: (startMs, endMs) =>
    set((state) =>
      clampLoopRange(startMs, endMs, state.metadata?.durationMs ?? DEFAULT_VISIBLE_MS)
    ),
  setVisibleRange: (startMs, endMs) =>
    set((state) =>
      clampVisibleRange(startMs, endMs, state.metadata?.durationMs ?? DEFAULT_VISIBLE_MS)
    ),
  zoomVisibleRange: (factor, anchorMs) =>
    set((state) => {
      const duration = state.metadata?.durationMs ?? DEFAULT_VISIBLE_MS;
      const currentLength = state.visibleEndMs - state.visibleStartMs;
      const nextLength = Math.min(
        duration,
        Math.max(MIN_VISIBLE_MS, currentLength * factor)
      );
      const anchor = clampMs(
        anchorMs ?? (state.visibleStartMs + state.visibleEndMs) / 2,
        duration
      );
      const anchorRatio =
        currentLength > 0
          ? (anchor - state.visibleStartMs) / currentLength
          : 0.5;
      const nextStart = anchor - nextLength * anchorRatio;

      return clampVisibleRange(nextStart, nextStart + nextLength, duration);
    }),
  toggleTheme: () =>
    set((state) => ({ theme: state.theme === "light" ? "dark" : "light" })),
  setLabelConfig: (config, source) =>
    set((state) => {
      const nextConfig = setActiveLabelConfig(config);

      return {
        labelConfig: nextConfig,
        labelConfigSource: source,
        labelConfigVersion: state.labelConfigVersion + 1
      };
    }),
  toggleTrackMute: (channelId) =>
    set((state) => ({
      trackStates: {
        ...state.trackStates,
        [channelId]: {
          ...DEFAULT_TRACK_UI_STATE,
          ...state.trackStates[channelId],
          muted: !(state.trackStates[channelId]?.muted ?? false)
        }
      }
    })),
  toggleTrackSolo: (channelId) =>
    set((state) => ({
      trackStates: {
        ...state.trackStates,
        [channelId]: {
          ...DEFAULT_TRACK_UI_STATE,
          ...state.trackStates[channelId],
          solo: !(state.trackStates[channelId]?.solo ?? false)
        }
      }
    })),
  toggleExclusiveTrackSolo: (channelId) =>
    set((state) => {
      const currentlySolo = state.trackStates[channelId]?.solo ?? false;
      const channelIds = new Set([
        ...Object.keys(state.trackStates),
        ...state.channels.map((channel) => channel.id),
        channelId
      ]);
      const trackStates = { ...state.trackStates };

      for (const id of channelIds) {
        trackStates[id] = {
          ...DEFAULT_TRACK_UI_STATE,
          ...trackStates[id],
          solo: false
        };
      }

      trackStates[channelId] = {
        ...DEFAULT_TRACK_UI_STATE,
        ...trackStates[channelId],
        solo: !currentlySolo
      };

      return { trackStates };
    }),
  toggleTrackCollapse: (channelId) =>
    set((state) => ({
      trackStates: {
        ...state.trackStates,
        [channelId]: {
          ...DEFAULT_TRACK_UI_STATE,
          ...state.trackStates[channelId],
          collapsed: !(state.trackStates[channelId]?.collapsed ?? false)
        }
      }
    })),
  toggleTrackFullHeight: (channelId) =>
    set((state) => {
      const currentlyFullHeight =
        state.trackStates[channelId]?.fullHeight ?? false;
      const channelIds = new Set([
        ...Object.keys(state.trackStates),
        ...state.channels.map((channel) => channel.id),
        channelId
      ]);
      const trackStates = { ...state.trackStates };

      for (const id of channelIds) {
        trackStates[id] = {
          ...DEFAULT_TRACK_UI_STATE,
          ...trackStates[id],
          fullHeight: false
        };
      }

      trackStates[channelId] = {
        ...DEFAULT_TRACK_UI_STATE,
        ...trackStates[channelId],
        fullHeight: !currentlyFullHeight
      };

      return { trackStates };
    }),
  toggleTrackTranscript: (channelId) =>
    set((state) => ({
      trackStates: {
        ...state.trackStates,
        [channelId]: {
          ...DEFAULT_TRACK_UI_STATE,
          ...state.trackStates[channelId],
          transcriptVisible: !(state.trackStates[channelId]?.transcriptVisible ?? true)
        }
      }
    })),
  toggleTrackSpectrogram: (channelId) =>
    set((state) => ({
      trackStates: {
        ...state.trackStates,
        [channelId]: {
          ...DEFAULT_TRACK_UI_STATE,
          ...state.trackStates[channelId],
          spectrogramVisible: !(state.trackStates[channelId]?.spectrogramVisible ?? false)
        }
      }
    })),
  setTrackVolume: (channelId, volume) =>
    set((state) => ({
      trackStates: {
        ...state.trackStates,
        [channelId]: {
          ...DEFAULT_TRACK_UI_STATE,
          ...state.trackStates[channelId],
          volume: clampTrackVolume(volume)
        }
      }
    })),
  setSelectedSegment: (segmentId) =>
    set({
      selectedSegmentId: segmentId,
      selectedSegmentIds: segmentId ? [segmentId] : [],
      segmentDetailsOpen: Boolean(segmentId)
    }),
  setSegmentDetailsOpen: (open) =>
    set((state) => ({
      segmentDetailsOpen: open && Boolean(state.selectedSegmentId)
    })),
  toggleSelectedSegment: (segmentId) =>
    set((state) => {
      const segment = state.segments.find((item) => item.id === segmentId);
      if (!segment) {
        return {};
      }

      const currentIds = state.selectedSegmentIds.length
        ? state.selectedSegmentIds
        : state.selectedSegmentId
          ? [state.selectedSegmentId]
          : [];
      const currentSegments = currentIds
        .map((id) => state.segments.find((item) => item.id === id))
        .filter((item): item is AnnotationSegment => Boolean(item));
      const sameChannel = currentSegments.every(
        (item) => item.channelId === segment.channelId
      );

      if (!sameChannel) {
        return {
          selectedSegmentId: segmentId,
          selectedSegmentIds: [segmentId],
          segmentDetailsOpen: true
        };
      }

      const nextIds = currentIds.includes(segmentId)
        ? currentIds.filter((id) => id !== segmentId)
        : [...currentIds, segmentId];

      return {
        selectedSegmentId: nextIds[nextIds.length - 1],
        selectedSegmentIds: nextIds,
        segmentDetailsOpen: nextIds.length === 1
      };
    }),
  createSegment: (segment) =>
    set((state) => ({
      ...withHistory(state),
      segments: [...state.segments, segment],
      selectedSegmentId: segment.id,
      selectedSegmentIds: [segment.id],
      segmentDetailsOpen: true,
      segmentBatchOpen: false
    })),
  importSegments: (segments, channels) =>
    set((state) => ({
      ...withHistory(state),
      channels: channels?.length ? channels : state.channels,
      trackStates: channels?.length
        ? {
            ...createDefaultTrackStates(channels),
            ...state.trackStates
          }
        : state.trackStates,
      segments: [...state.segments, ...segments],
      segmentBatchOpen: false
    })),
  beginSegmentBatch: () =>
    set((state) =>
      state.segmentBatchOpen
        ? {}
        : {
            ...withHistory(state),
            segmentBatchOpen: true
          }
    ),
  updateSegmentLive: (segmentId, patch) =>
    set((state) => ({
      segments: state.segments.map((segment) =>
        segment.id === segmentId ? normalizePatch(segment, patch) : segment
      )
    })),
  updateSegmentDraft: (segmentId, patch) =>
    set((state) => ({
      ...(state.segmentBatchOpen ? {} : withHistory(state)),
      segmentBatchOpen: true,
      segments: state.segments.map((segment) =>
        segment.id === segmentId ? normalizePatch(segment, patch) : segment
      )
    })),
  saveSegment: (segmentId) =>
    set((state) => ({
      ...(state.segmentBatchOpen ? {} : withHistory(state)),
      segments: state.segments.map((segment) =>
        segment.id === segmentId
          ? {
              ...segment,
              saved: true,
              editing: false,
              updatedAt: new Date().toISOString()
            }
          : segment
      ),
      segmentBatchOpen: false
    })),
  editSegment: (segmentId) =>
    set((state) => ({
      segments: state.segments.map((segment) =>
        segment.id === segmentId ? { ...segment, editing: true } : segment
      )
    })),
  deleteSegment: (segmentId) =>
    set((state) => {
      const selectedSegmentId =
        state.selectedSegmentId === segmentId ? undefined : state.selectedSegmentId;
      const selectedSegmentIds = state.selectedSegmentIds.filter((id) => id !== segmentId);

      return {
        ...withHistory(state),
        segments: state.segments.filter((segment) => segment.id !== segmentId),
        selectedSegmentId,
        selectedSegmentIds,
        segmentDetailsOpen:
          state.segmentDetailsOpen && Boolean(selectedSegmentId) && selectedSegmentIds.length <= 1,
        segmentBatchOpen: false
      };
    }),
  deleteSelectedSegments: () =>
    set((state) => {
      const selectedIds = state.selectedSegmentIds.length
        ? state.selectedSegmentIds
        : state.selectedSegmentId
          ? [state.selectedSegmentId]
          : [];
      const deletedIds = new Set(
        selectedIds.filter((id) => state.segments.some((segment) => segment.id === id))
      );

      if (deletedIds.size === 0) {
        return {};
      }

      return {
        ...withHistory(state),
        segments: state.segments.filter((segment) => !deletedIds.has(segment.id)),
        selectedSegmentId: undefined,
        selectedSegmentIds: [],
        segmentDetailsOpen: false,
        segmentBatchOpen: false
      };
    }),
  duplicateSelectedSegments: () =>
    set((state) => {
      const selectedIds = state.selectedSegmentIds.length
        ? state.selectedSegmentIds
        : state.selectedSegmentId
          ? [state.selectedSegmentId]
          : [];
      const selectedSegments = selectedIds
        .map((id) => state.segments.find((segment) => segment.id === id))
        .filter((segment): segment is AnnotationSegment => Boolean(segment));

      if (selectedSegments.length === 0) {
        return {};
      }

      const duration = state.metadata?.durationMs ?? DEFAULT_VISIBLE_MS;
      const now = new Date().toISOString();
      const duplicates: AnnotationSegment[] = [];
      selectedSegments.forEach((segment) => {
        const segmentLength = segment.endMs - segment.startMs;
        const startMs = segment.endMs;
        const endMs = startMs + segmentLength;

        if (segmentLength <= 0 || endMs > duration) {
          return;
        }

        duplicates.push({
          ...segment,
          id: createSegmentId(),
          startMs,
          endMs,
          createdAt: now,
          updatedAt: now
        });
      });

      if (duplicates.length === 0) {
        return {};
      }

      return {
        ...withHistory(state),
        segments: [...state.segments, ...duplicates],
        selectedSegmentId: duplicates[duplicates.length - 1].id,
        selectedSegmentIds: duplicates.map((segment) => segment.id),
        segmentDetailsOpen: duplicates.length === 1,
        segmentBatchOpen: false
      };
    }),
  splitSegmentAt: (segmentId, splitMs) =>
    set((state) =>
      splitSegmentAtMs(state, segmentId, splitMs, { preserveSelection: true })
    ),
  splitSelectedSegment: () =>
    set((state) => {
      const selectedIds = state.selectedSegmentIds.length
        ? state.selectedSegmentIds
        : state.selectedSegmentId
          ? [state.selectedSegmentId]
          : [];

      if (selectedIds.length !== 1) {
        return {};
      }

      return splitSegmentAtMs(state, selectedIds[0], state.currentMs);
    }),
  mergeSegmentPair: (firstSegmentId, secondSegmentId) =>
    set((state) => {
      if (firstSegmentId === secondSegmentId) {
        return {};
      }

      const firstSegment = state.segments.find(
        (segment) => segment.id === firstSegmentId
      );
      const secondSegment = state.segments.find(
        (segment) => segment.id === secondSegmentId
      );
      if (!firstSegment || !secondSegment) {
        return {};
      }

      if (firstSegment.channelId !== secondSegment.channelId) {
        return {};
      }

      const duration = state.metadata?.durationMs ?? DEFAULT_VISIBLE_MS;
      const startMs = Math.min(firstSegment.startMs, secondSegment.startMs);
      const endMs = Math.max(firstSegment.endMs, secondSegment.endMs);
      const nextEndMs = Math.max(startMs + 1, clampMs(endMs, duration));
      const now = new Date().toISOString();
      const transcript = mergeTranscriptText([firstSegment, secondSegment]);
      const nextSelectedSegmentId =
        state.selectedSegmentId === secondSegment.id
          ? firstSegment.id
          : state.selectedSegmentId;
      const nextSelectedSegmentIds = Array.from(
        new Set(
          state.selectedSegmentIds.map((segmentId) =>
            segmentId === secondSegment.id ? firstSegment.id : segmentId
          )
        )
      );

      return {
        ...withHistory(state),
        segments: state.segments
          .filter((segment) => segment.id !== secondSegment.id)
          .map((segment) =>
            segment.id === firstSegment.id
              ? {
                  ...segment,
                  startMs,
                  endMs: nextEndMs,
                  transcript,
                  updatedAt: now
                }
              : segment
          ),
        selectedSegmentId: nextSelectedSegmentId,
        selectedSegmentIds: nextSelectedSegmentIds,
        segmentDetailsOpen:
          state.segmentDetailsOpen &&
          Boolean(nextSelectedSegmentId) &&
          nextSelectedSegmentIds.length <= 1,
        segmentBatchOpen: false
      };
    }),
  mergeSelectedSegmentWithNext: () =>
    set((state) => {
      const selectedIds = state.selectedSegmentIds.length
        ? state.selectedSegmentIds
        : state.selectedSegmentId
          ? [state.selectedSegmentId]
          : [];

      if (selectedIds.length !== 1) {
        return {};
      }

      const selectedSegment = state.segments.find(
        (segment) => segment.id === selectedIds[0]
      );
      if (!selectedSegment) {
        return {};
      }

      const nextSegment = state.segments
        .filter(
          (segment) =>
            segment.channelId === selectedSegment.channelId &&
            segment.id !== selectedSegment.id &&
            (segment.startMs > selectedSegment.startMs ||
              (segment.startMs === selectedSegment.startMs &&
                segment.endMs > selectedSegment.endMs))
        )
        .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs)[0];

      if (!nextSegment) {
        return {};
      }

      const duration = state.metadata?.durationMs ?? DEFAULT_VISIBLE_MS;
      const nextEndMs = Math.max(
        selectedSegment.startMs + 1,
        clampMs(Math.max(selectedSegment.endMs, nextSegment.endMs), duration)
      );
      const now = new Date().toISOString();
      const transcript = mergeTranscriptText([selectedSegment, nextSegment]);

      return {
        ...withHistory(state),
        segments: state.segments
          .filter((segment) => segment.id !== nextSegment.id)
          .map((segment) =>
            segment.id === selectedSegment.id
              ? {
                  ...segment,
                  endMs: nextEndMs,
                  transcript,
                  updatedAt: now
                }
              : segment
          ),
        selectedSegmentId: selectedSegment.id,
        selectedSegmentIds: [selectedSegment.id],
        segmentDetailsOpen: true,
        segmentBatchOpen: false
      };
    }),
  mergeSelectedSegments: () =>
    set((state) => {
      const selectedIds = state.selectedSegmentIds.length
        ? state.selectedSegmentIds
        : state.selectedSegmentId
          ? [state.selectedSegmentId]
          : [];
      const selectedSegments = selectedIds
        .map((id) => state.segments.find((segment) => segment.id === id))
        .filter((segment): segment is AnnotationSegment => Boolean(segment));

      if (selectedSegments.length < 2) {
        return {};
      }

      const channelId = selectedSegments[0].channelId;
      if (selectedSegments.some((segment) => segment.channelId !== channelId)) {
        return {};
      }

      const first = [...selectedSegments].sort(
        (a, b) => a.startMs - b.startMs || a.endMs - b.endMs
      )[0];
      const duration = state.metadata?.durationMs ?? DEFAULT_VISIBLE_MS;
      const mergedEndMs = clampMs(
        Math.max(...selectedSegments.map((segment) => segment.endMs)),
        duration
      );
      const removedIds = new Set(
        selectedSegments
          .map((segment) => segment.id)
          .filter((segmentId) => segmentId !== first.id)
      );
      const nextEndMs = Math.max(first.startMs + 1, mergedEndMs);
      const now = new Date().toISOString();
      const transcript = mergeTranscriptText(selectedSegments);

      return {
        ...withHistory(state),
        segments: state.segments
          .filter((segment) => !removedIds.has(segment.id))
          .map((segment) =>
            segment.id === first.id
              ? {
                  ...segment,
                  endMs: nextEndMs,
                  transcript,
                  updatedAt: now
                }
              : segment
          ),
        selectedSegmentId: first.id,
        selectedSegmentIds: [first.id],
        segmentDetailsOpen: true,
        segmentBatchOpen: false
      };
    }),
  endSegmentBatch: () => set({ segmentBatchOpen: false }),
  undo: () =>
    set((state) => {
      const previous = state.history[state.history.length - 1];
      if (!previous) {
        return {};
      }

      const previousSegments = cloneSegments(previous.segments);

      const selection = reconcileSelection(
        previousSegments,
        previous.selectedSegmentId,
        previous.selectedSegmentIds
      );

      return {
        segments: previousSegments,
        history: state.history.slice(0, -1),
        future: [createHistorySnapshot(state), ...state.future].slice(0, MAX_HISTORY),
        ...selection,
        segmentDetailsOpen: previous.segmentDetailsOpen && Boolean(selection.selectedSegmentId),
        segmentBatchOpen: false
      };
    }),
  redo: () =>
    set((state) => {
      const next = state.future[0];
      if (!next) {
        return {};
      }

      const nextSegments = cloneSegments(next.segments);

      const selection = reconcileSelection(
        nextSegments,
        next.selectedSegmentId,
        next.selectedSegmentIds
      );

      return {
        segments: nextSegments,
        history: [...state.history, createHistorySnapshot(state)].slice(-MAX_HISTORY),
        future: state.future.slice(1),
        ...selection,
        segmentDetailsOpen: next.segmentDetailsOpen && Boolean(selection.selectedSegmentId),
        segmentBatchOpen: false
      };
    }),
  restoreSavedState: (savedState) =>
    set((state) => {
      const metadata = savedState.metadata;
      const duration = metadata?.durationMs ?? DEFAULT_VISIBLE_MS;
      const channels = savedState.channels.length
        ? savedState.channels
        : metadata
          ? createDefaultChannels(metadata.channelCount)
          : [];
      const selection = reconcileSelection(
        savedState.segments,
        savedState.selectedSegmentId,
        savedState.selectedSegmentIds
      );
      const visible = clampVisibleRange(
        savedState.visibleStartMs,
        savedState.visibleEndMs,
        duration
      );
      const loopRange = clampLoopRange(
        savedState.loopRangeStartMs,
        savedState.loopRangeEndMs,
        duration
      );
      const restoredLabelConfig =
        savedState.labelConfig ??
        (savedState.labelConfigId
          ? getBuiltinLabelConfig(savedState.labelConfigId)
          : undefined);
      const nextLabelConfig = restoredLabelConfig
        ? setActiveLabelConfig(restoredLabelConfig)
        : state.labelConfig;

      return {
        metadata,
        channels,
        currentMs: clampMs(savedState.currentMs, duration),
        isPlaying: false,
        speed: Number.isFinite(savedState.speed) ? savedState.speed : 1,
        playbackMode: savedState.playbackMode === "loop" ? "loop" : "once",
        muteNonSegment: Boolean(savedState.muteNonSegment),
        ...loopRange,
        ...visible,
        trackStates: {
          ...createDefaultTrackStates(channels),
          ...savedState.trackStates
        },
        segments: cloneSegments(savedState.segments),
        selectedSegmentId: selection.selectedSegmentId,
        selectedSegmentIds: selection.selectedSegmentIds,
        segmentDetailsOpen:
          savedState.segmentDetailsOpen && Boolean(selection.selectedSegmentId),
        theme: savedState.theme ?? state.theme,
        labelConfig: nextLabelConfig,
        labelConfigSource: restoredLabelConfig
          ? savedState.labelConfigSource ?? "project"
          : state.labelConfigSource,
        labelConfigVersion: restoredLabelConfig
          ? state.labelConfigVersion + 1
          : state.labelConfigVersion,
        history: cloneHistorySnapshots(savedState.history).slice(-MAX_HISTORY),
        future: cloneHistorySnapshots(savedState.future).slice(0, MAX_HISTORY),
        segmentBatchOpen: false,
        decodeStatus: metadata ? "ready" : "empty",
        decodeError: undefined,
        decodeProgress: metadata ? 1 : null,
        decodeMessage: metadata ? "Audio ready" : ""
      };
    })
}));
