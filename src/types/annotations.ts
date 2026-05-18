export type SegmentSource = "manual" | "vad" | "external";
export type LabelValue = string | number | boolean;
export type SegmentLabels = Record<string, LabelValue | undefined>;

export type LabelFieldKind = "choice" | "textarea" | "checkbox";
export type LabelFieldLayout = "primary" | "row" | "notes";

export interface LabelVisibilityCondition {
  field: string;
  equals?: LabelValue;
  oneOf?: LabelValue[];
  truthy?: boolean;
}

export interface LabelOptionConfig {
  value: string;
  label?: string;
  prefix?: string;
  color?: string;
}

export interface LabelOptionsByConfig {
  field: string;
  values: Record<string, LabelOptionConfig[]>;
}

export interface LabelFieldConfig {
  id: string;
  label: string;
  kind: LabelFieldKind;
  aliases?: string[];
  layout?: LabelFieldLayout;
  required?: boolean;
  rows?: number;
  placeholder?: string;
  visibleWhen?: LabelVisibilityCondition;
  options?: LabelOptionConfig[];
  optionsBy?: LabelOptionsByConfig;
}

export interface LabelStyleConfig {
  color: string;
  prefix: string;
  label: string;
}

export interface LabelNotesToggleConfig {
  title: string;
  activeWhenAny: string[];
}

export interface LabelConfig {
  id: string;
  displayName: string;
  primaryField: string;
  unlabeledStyle: LabelStyleConfig;
  notesToggle?: LabelNotesToggleConfig;
  fields: LabelFieldConfig[];
}

export type LabelConfigSource = "builtin" | "project" | "file";

export interface AudioMetadata {
  filename: string;
  durationMs: number;
  sampleRate: number;
  channelCount: number;
}

export interface ChannelMetadata {
  id: string;
  index: number;
  name: string;
}

export interface SegmentAnnotation {
  id: string;
  channelId: string;
  startMs: number;
  endMs: number;
  transcript?: string;
  labels: SegmentLabels;
  source: SegmentSource;
  createdAt?: string;
  updatedAt?: string;
}

export interface AnnotationSegment extends SegmentAnnotation {
  saved?: boolean;
  editing?: boolean;
}

export interface AnnotationExport {
  audio: AudioMetadata;
  channels: ChannelMetadata[];
  segments: SegmentAnnotation[];
}

export type ThemeMode = "light" | "dark";

export interface TrackUiState {
  muted: boolean;
  solo: boolean;
  collapsed: boolean;
  fullHeight: boolean;
  transcriptVisible: boolean;
  spectrogramVisible: boolean;
  volume: number;
}
