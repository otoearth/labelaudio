import rawDefaultLabelConfig from "@/config/default-label-config.json";
import rawSampleEmotionLabelConfig from "@/config/sample-emotion-label-config.json";
import rawPrivateLabelConfigs from "@/config/private-label-configs.generated";
import type {
  AnnotationSegment,
  LabelConfig,
  LabelFieldConfig,
  LabelOptionConfig,
  LabelValue,
  SegmentLabels
} from "@/types/annotations";

const FALLBACK_DEFAULT_LABEL_CONFIG_ID = "general-audio-tagging";

function cloneLabelConfig(config: LabelConfig): LabelConfig {
  return JSON.parse(JSON.stringify(config)) as LabelConfig;
}

export const builtinLabelConfigs = [
  rawDefaultLabelConfig,
  rawSampleEmotionLabelConfig,
  ...rawPrivateLabelConfigs
].map((config) => validateLabelConfig(config));

function findBuiltinLabelConfig(id: string | undefined) {
  return id
    ? builtinLabelConfigs.find((config) => config.id === id)
    : undefined;
}

export function getBuiltinLabelConfig(id: string) {
  return findBuiltinLabelConfig(id);
}

const configuredDefaultLabelConfigId =
  process.env.NEXT_PUBLIC_LABEL_CONFIG_ID?.trim();

export const defaultLabelConfig = cloneLabelConfig(
  findBuiltinLabelConfig(configuredDefaultLabelConfigId) ??
    findBuiltinLabelConfig(FALLBACK_DEFAULT_LABEL_CONFIG_ID) ??
    builtinLabelConfigs[0]
);

let labelConfig = defaultLabelConfig;
let fieldById = new Map(labelConfig.fields.map((field) => [field.id, field]));

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function assertLabelOption(value: unknown, fieldId: string) {
  if (!isRecord(value) || !isString(value.value)) {
    throw new Error(`Invalid option in label field "${fieldId}".`);
  }
}

function assertVisibilityCondition(value: unknown, fieldId: string) {
  if (!isRecord(value) || !isString(value.field)) {
    throw new Error(`Invalid visibility condition in label field "${fieldId}".`);
  }
}

export function validateLabelConfig(value: unknown): LabelConfig {
  if (!isRecord(value)) {
    throw new Error("Label config must be a JSON object.");
  }

  if (
    !isString(value.id) ||
    !isString(value.displayName) ||
    !isString(value.primaryField) ||
    !isRecord(value.unlabeledStyle) ||
    !Array.isArray(value.fields)
  ) {
    throw new Error(
      "Label config is missing id, displayName, primaryField, unlabeledStyle, or fields."
    );
  }

  if (
    !isString(value.unlabeledStyle.color) ||
    !isString(value.unlabeledStyle.prefix) ||
    !isString(value.unlabeledStyle.label)
  ) {
    throw new Error("Label config unlabeledStyle must define color, prefix, and label.");
  }

  if (value.notesToggle !== undefined) {
    if (
      !isRecord(value.notesToggle) ||
      !isString(value.notesToggle.title) ||
      !Array.isArray(value.notesToggle.activeWhenAny) ||
      !value.notesToggle.activeWhenAny.every(isString)
    ) {
      throw new Error("Label config notesToggle is invalid.");
    }
  }

  const fields = value.fields;
  const fieldIds = new Set<string>();
  const referencedFieldIds = new Set<string>();

  for (const field of fields) {
    if (!isRecord(field) || !isString(field.id) || !isString(field.label)) {
      throw new Error("Every label field must define id and label.");
    }

    const fieldId = field.id;

    if (
      field.kind !== "choice" &&
      field.kind !== "textarea" &&
      field.kind !== "checkbox"
    ) {
      throw new Error(`Unsupported label field kind in "${fieldId}".`);
    }

    if (fieldIds.has(fieldId)) {
      throw new Error(`Duplicate label field id "${fieldId}".`);
    }
    fieldIds.add(fieldId);

    const visibleWhen = field.visibleWhen;
    if (visibleWhen !== undefined) {
      assertVisibilityCondition(visibleWhen, fieldId);
      if (isRecord(visibleWhen) && isString(visibleWhen.field)) {
        referencedFieldIds.add(visibleWhen.field);
      }
    }

    if (field.kind === "choice") {
      if (field.options !== undefined) {
        if (!Array.isArray(field.options)) {
          throw new Error(`Label field "${fieldId}" options must be an array.`);
        }
        field.options.forEach((option) => assertLabelOption(option, fieldId));
      }

      const optionsBy = field.optionsBy;
      if (optionsBy !== undefined) {
        if (!isRecord(optionsBy) || !isString(optionsBy.field)) {
          throw new Error(`Invalid optionsBy in label field "${fieldId}".`);
        }
        referencedFieldIds.add(optionsBy.field);

        if (!isRecord(optionsBy.values)) {
          throw new Error(`Invalid optionsBy values in label field "${fieldId}".`);
        }

        for (const optionList of Object.values(optionsBy.values)) {
          if (!Array.isArray(optionList)) {
            throw new Error(`Invalid optionsBy option list in label field "${fieldId}".`);
          }
          optionList.forEach((option) => assertLabelOption(option, fieldId));
        }
      }
    }
  }

  if (!fieldIds.has(value.primaryField)) {
    throw new Error(`Primary label field "${value.primaryField}" was not found.`);
  }

  for (const referencedFieldId of referencedFieldIds) {
    if (!fieldIds.has(referencedFieldId)) {
      throw new Error(`Referenced label field "${referencedFieldId}" was not found.`);
    }
  }

  return cloneLabelConfig(value as unknown as LabelConfig);
}

export function getActiveLabelConfig() {
  return labelConfig;
}

export function setActiveLabelConfig(config: LabelConfig) {
  labelConfig = validateLabelConfig(config);
  fieldById = new Map(labelConfig.fields.map((field) => [field.id, field]));
  return labelConfig;
}

function isLabelValue(value: unknown): value is LabelValue {
  return (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  );
}

function normalizeLabelValue(value: unknown): LabelValue | undefined {
  if (!isLabelValue(value)) {
    return undefined;
  }

  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed ? trimmed : undefined;
  }

  if (value === false) {
    return undefined;
  }

  return value;
}

function isVisibleWhenSatisfied(
  condition: LabelFieldConfig["visibleWhen"],
  labels: SegmentLabels
) {
  if (!condition) {
    return true;
  }

  const value = labels[condition.field];

  if ("equals" in condition) {
    return value === condition.equals;
  }

  if (condition.oneOf) {
    return condition.oneOf.includes(value as LabelValue);
  }

  if (typeof condition.truthy === "boolean") {
    return condition.truthy ? Boolean(value) : !value;
  }

  return true;
}

function getConfiguredFieldIds() {
  return new Set(labelConfig.fields.map((field) => field.id));
}

export function normalizeSegmentLabels(
  rawLabels?: unknown,
  legacyValue?: unknown
): SegmentLabels {
  const labels: SegmentLabels = {};
  const legacy =
    legacyValue && typeof legacyValue === "object"
      ? (legacyValue as Record<string, unknown>)
      : undefined;

  if (rawLabels && typeof rawLabels === "object" && !Array.isArray(rawLabels)) {
    for (const [key, value] of Object.entries(rawLabels)) {
      const normalized = normalizeLabelValue(value);
      if (normalized !== undefined) {
        labels[key] = normalized;
      }
    }
  }

  if (legacy) {
    for (const field of labelConfig.fields) {
      if (labels[field.id] !== undefined) {
        continue;
      }

      for (const alias of field.aliases ?? []) {
        const normalized = normalizeLabelValue(legacy[alias]);
        if (normalized !== undefined) {
          labels[field.id] = normalized;
          break;
        }
      }
    }
  }

  return pruneSegmentLabels(labels);
}

export function pruneSegmentLabels(rawLabels: SegmentLabels): SegmentLabels {
  const labels: SegmentLabels = {};

  for (const [key, value] of Object.entries(rawLabels)) {
    const normalized = normalizeLabelValue(value);
    if (normalized !== undefined) {
      labels[key] = normalized;
    }
  }

  const configuredFieldIds = getConfiguredFieldIds();
  for (const field of labelConfig.fields) {
    if (!isLabelFieldVisible(field, labels)) {
      delete labels[field.id];
      continue;
    }

    if (field.kind === "choice") {
      const value = labels[field.id];
      const options = getLabelFieldOptions(field, labels);
      if (
        value !== undefined &&
        !options.some((option) => option.value === String(value))
      ) {
        delete labels[field.id];
      }
    }
  }

  for (const key of Object.keys(labels)) {
    if (!configuredFieldIds.has(key)) {
      continue;
    }
  }

  return labels;
}

export function getLabelField(id: string) {
  return fieldById.get(id);
}

export function getPrimaryLabelField() {
  return getLabelField(labelConfig.primaryField);
}

export function getLabelFieldsByLayout(layout: LabelFieldConfig["layout"]) {
  return labelConfig.fields.filter((field) => (field.layout ?? "row") === layout);
}

export function isLabelFieldVisible(
  field: LabelFieldConfig,
  labels: SegmentLabels
) {
  return isVisibleWhenSatisfied(field.visibleWhen, labels);
}

export function getLabelFieldOptions(
  field: LabelFieldConfig,
  labels: SegmentLabels
): LabelOptionConfig[] {
  if (field.optionsBy) {
    const sourceValue = labels[field.optionsBy.field];
    if (sourceValue === undefined) {
      return [];
    }

    return field.optionsBy.values[String(sourceValue)] ?? [];
  }

  return field.options ?? [];
}

function getPrimaryOption(labels: SegmentLabels) {
  const primaryField = getPrimaryLabelField();
  if (!primaryField) {
    return undefined;
  }

  const value = labels[primaryField.id];
  if (value === undefined) {
    return undefined;
  }

  return getLabelFieldOptions(primaryField, labels).find(
    (option) => option.value === String(value)
  );
}

export function getSegmentStyle(segment: Pick<AnnotationSegment, "labels">) {
  const option = getPrimaryOption(segment.labels ?? {});

  return {
    color: option?.color ?? labelConfig.unlabeledStyle.color,
    prefix: option?.prefix ?? labelConfig.unlabeledStyle.prefix,
    label: option?.label ?? option?.value ?? labelConfig.unlabeledStyle.label
  };
}

export function getSegmentLabelSummary(segment: Pick<AnnotationSegment, "labels">) {
  const labels = segment.labels ?? {};
  const parts = labelConfig.fields
    .filter((field) => field.kind === "choice" && isLabelFieldVisible(field, labels))
    .map((field) => {
      const value = labels[field.id];
      if (value === undefined) {
        return undefined;
      }

      return (
        getLabelFieldOptions(field, labels).find(
          (option) => option.value === String(value)
        )?.label ?? String(value)
      );
    })
    .filter((value): value is string => Boolean(value));

  return parts.length ? parts.join(" / ") : labelConfig.unlabeledStyle.label;
}

function isLabelValuePresent(value: LabelValue | undefined) {
  if (value === undefined) {
    return false;
  }

  if (typeof value === "string") {
    return value.trim().length > 0;
  }

  return typeof value === "boolean" ? value : Number.isFinite(value);
}

export function getValidationErrors(segment: AnnotationSegment): string[] {
  const errors: string[] = [];
  const labels = segment.labels ?? {};

  if (!segment.channelId) {
    errors.push("Channel is required.");
  }

  if (segment.startMs < 0) {
    errors.push("Start time must be at or after 00:00:00.000.");
  }

  if (segment.endMs <= segment.startMs) {
    errors.push("End time must be after start time.");
  }

  for (const field of labelConfig.fields) {
    if (!field.required || !isLabelFieldVisible(field, labels)) {
      continue;
    }

    if (!isLabelValuePresent(labels[field.id])) {
      errors.push(`${field.label} is required.`);
    }
  }

  return errors;
}

export function isSegmentComplete(segment: AnnotationSegment): boolean {
  return getValidationErrors(segment).length === 0;
}

export function hasActiveNoteLabels(segment: Pick<AnnotationSegment, "labels">) {
  const activeFields = labelConfig.notesToggle?.activeWhenAny ?? [];
  const labels = segment.labels ?? {};

  return activeFields.some((fieldId) => isLabelValuePresent(labels[fieldId]));
}

export function estimateSegmentPanelHeight(segment: AnnotationSegment) {
  const labels = segment.labels ?? {};
  const visibleRowFields = getLabelFieldsByLayout("row").filter(
    (field) => isLabelFieldVisible(field, labels) && getLabelFieldOptions(field, labels).length
  );
  const notesOpen = hasActiveNoteLabels(segment);
  const visibleNoteFields = notesOpen
    ? getLabelFieldsByLayout("notes").filter((field) =>
        isLabelFieldVisible(field, labels)
      )
    : [];

  return 78 + visibleRowFields.length * 36 + visibleNoteFields.length * 54;
}
