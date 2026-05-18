import type {
  AnnotationExport,
  AnnotationSegment,
  AudioMetadata,
  ChannelMetadata,
  SegmentAnnotation
} from "@/types/annotations";
import { createDefaultChannels } from "@/lib/channels";
import { isSegmentComplete, normalizeSegmentLabels } from "@/lib/taxonomy";

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function asNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }

  return undefined;
}

function coerceMs(value: unknown): number | undefined {
  const numeric = asNumber(value);
  if (numeric === undefined) {
    return undefined;
  }

  return Math.round(numeric < 10_000 && !Number.isInteger(numeric) ? numeric * 1000 : numeric);
}

function coerceChannelId(
  value: unknown,
  channels: ChannelMetadata[]
): string | undefined {
  if (typeof value === "string") {
    const byId = channels.find((channel) => channel.id === value);
    if (byId) {
      return byId.id;
    }

    const byName = channels.find((channel) => channel.name === value);
    if (byName) {
      return byName.id;
    }
  }

  const index = asNumber(value);
  if (index !== undefined) {
    const zeroBased = channels.find((channel) => channel.index === index);
    if (zeroBased) {
      return zeroBased.id;
    }

    const oneBased = channels.find((channel) => channel.index === index - 1);
    if (oneBased) {
      return oneBased.id;
    }
  }

  return channels[0]?.id;
}

function normalizeSegment(
  segment: UnknownRecord,
  channels: ChannelMetadata[],
  index: number
): AnnotationSegment | null {
  const startMs =
    coerceMs(segment.startMs) ??
    coerceMs(segment.start_ms) ??
    coerceMs(segment.start) ??
    coerceMs(segment.begin);
  const endMs =
    coerceMs(segment.endMs) ??
    coerceMs(segment.end_ms) ??
    coerceMs(segment.end) ??
    coerceMs(segment.stop);

  if (startMs === undefined || endMs === undefined || endMs <= startMs) {
    return null;
  }

  const channelId = coerceChannelId(
    segment.channelId ?? segment.channel_id ?? segment.channel ?? segment.channelIndex,
    channels
  );

  if (!channelId) {
    return null;
  }

  const now = new Date().toISOString();

  const normalized: AnnotationSegment = {
    id:
      typeof segment.id === "string" && segment.id
        ? segment.id
        : `imported_${Date.now()}_${index}`,
    channelId,
    startMs,
    endMs,
    transcript:
      typeof segment.transcript === "string"
        ? segment.transcript
        : typeof segment.text === "string"
          ? segment.text
          : undefined,
    labels: normalizeSegmentLabels(segment.labels, segment),
    source:
      segment.source === "manual" ||
      segment.source === "vad" ||
      segment.source === "external"
        ? segment.source
        : "vad",
    createdAt: typeof segment.createdAt === "string" ? segment.createdAt : now,
    updatedAt: now,
    saved: false,
    editing: false
  };

  return {
    ...normalized,
    saved: isSegmentComplete(normalized)
  };
}

export function normalizeImportedAnnotations(
  payload: unknown,
  existingChannels: ChannelMetadata[]
): {
  audio?: Partial<AudioMetadata>;
  channels: ChannelMetadata[];
  segments: AnnotationSegment[];
} {
  const root = isRecord(payload) ? payload : {};
  const payloadChannels = Array.isArray(root.channels) ? root.channels : [];
  const channels =
    payloadChannels.length > 0
      ? payloadChannels
          .filter(isRecord)
          .map((channel, index) => ({
            id:
              typeof channel.id === "string" && channel.id
                ? channel.id
                : `ch_${index + 1}`,
            index:
              typeof channel.index === "number" && Number.isFinite(channel.index)
                ? channel.index
                : index,
            name:
              typeof channel.name === "string" && channel.name
                ? channel.name
                : `Speaker ${index + 1}`
          }))
      : existingChannels.length > 0
        ? existingChannels
        : createDefaultChannels(2);

  const sourceSegments = Array.isArray(root.segments)
    ? root.segments
    : Array.isArray(payload)
      ? payload
      : [];

  const segments = sourceSegments
    .filter(isRecord)
    .map((segment, index) => normalizeSegment(segment, channels, index))
    .filter((segment): segment is AnnotationSegment => Boolean(segment));

  const audio = isRecord(root.audio)
    ? {
        filename:
          typeof root.audio.filename === "string" ? root.audio.filename : undefined,
        durationMs: coerceMs(root.audio.durationMs ?? root.audio.duration_ms),
        sampleRate: asNumber(root.audio.sampleRate ?? root.audio.sample_rate),
        channelCount: asNumber(root.audio.channelCount ?? root.audio.channel_count)
      }
    : undefined;

  return { audio, channels, segments };
}

export function createAnnotationExport(
  audio: AudioMetadata,
  channels: ChannelMetadata[],
  segments: AnnotationSegment[]
): AnnotationExport {
  const cleanSegments: SegmentAnnotation[] = segments.map((segment) => ({
    id: segment.id,
    channelId: segment.channelId,
    startMs: segment.startMs,
    endMs: segment.endMs,
    transcript: segment.transcript,
    labels: normalizeSegmentLabels(segment.labels, segment),
    source: segment.source,
    createdAt: segment.createdAt,
    updatedAt: segment.updatedAt ?? new Date().toISOString()
  }));

  return {
    audio,
    channels,
    segments: cleanSegments
  };
}
