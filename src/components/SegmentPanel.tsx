"use client";

import { useEffect, useRef, useState } from "react";
import { FileText, Siren } from "lucide-react";
import {
  getLabelFieldOptions,
  getLabelFieldsByLayout,
  getSegmentStyle,
  hasActiveNoteLabels,
  isLabelFieldVisible
} from "@/lib/taxonomy";
import { useAnnotationStore } from "@/store/annotation-store";
import type { AnnotationSegment, LabelFieldConfig, LabelValue } from "@/types/annotations";

export function SegmentPanel(props: {
  segment: AnnotationSegment;
  arrowLeftPx: number;
  leftPx: number;
  topPx: number;
  widthPx: number;
}) {
  const { segment } = props;
  const labelConfig = useAnnotationStore((state) => state.labelConfig);
  const updateSegmentDraft = useAnnotationStore((state) => state.updateSegmentDraft);
  const saveSegment = useAnnotationStore((state) => state.saveSegment);
  const [notesState, setNotesState] = useState({
    segmentId: segment.id,
    open: false
  });
  const [transcriptState, setTranscriptState] = useState({
    segmentId: segment.id,
    editing: false
  });
  const transcriptInputRef = useRef<HTMLInputElement | null>(null);

  const style = getSegmentStyle(segment);
  const labels = segment.labels ?? {};
  const primaryFields = getLabelFieldsByLayout("primary").filter(
    (field) => field.kind === "choice"
  );
  const rowFields = getLabelFieldsByLayout("row").filter(
    (field) =>
      field.kind === "choice" &&
      isLabelFieldVisible(field, labels) &&
      getLabelFieldOptions(field, labels).length > 0
  );
  const noteFields = getLabelFieldsByLayout("notes").filter((field) =>
    isLabelFieldVisible(field, labels)
  );
  const notesActive = hasActiveNoteLabels(segment);
  const notesOpen = notesState.segmentId === segment.id ? notesState.open : notesActive;
  const transcriptText = segment.transcript?.trim() || "No transcript";
  const transcriptEditing =
    transcriptState.segmentId === segment.id && transcriptState.editing;

  useEffect(() => {
    if (transcriptEditing) {
      transcriptInputRef.current?.focus();
      transcriptInputRef.current?.select();
    }
  }, [transcriptEditing]);

  function commit(patch: Partial<AnnotationSegment>) {
    updateSegmentDraft(segment.id, patch);
    saveSegment(segment.id);
  }

  function commitLabel(fieldId: string, value: LabelValue | undefined) {
    commit({
      labels: {
        ...labels,
        [fieldId]: value
      }
    });
  }

  function updateLabelDraft(fieldId: string, value: LabelValue | undefined) {
    updateDraft({
      labels: {
        ...labels,
        [fieldId]: value
      }
    });
  }

  function updateDraft(patch: Partial<AnnotationSegment>) {
    updateSegmentDraft(segment.id, patch);
  }

  function finishDraft() {
    saveSegment(segment.id);
  }

  function finishTranscriptEdit() {
    finishDraft();
    setTranscriptState({
      segmentId: segment.id,
      editing: false
    });
  }

  return (
    <div
      className="segment-panel"
      style={{
        left: `${props.leftPx}px`,
        top: `${props.topPx}px`,
        width: `${props.widthPx}px`,
        ["--panel-arrow-left" as string]: `${props.arrowLeftPx}px`,
        ["--segment-color" as string]: style.color
      }}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      <div className="segment-transcript">
        <FileText size={14} aria-hidden />
        {transcriptEditing ? (
          <input
            ref={transcriptInputRef}
            aria-label="Transcript"
            value={segment.transcript ?? ""}
            onChange={(event) =>
              updateDraft({ transcript: event.target.value || undefined })
            }
            onBlur={finishTranscriptEdit}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                event.stopPropagation();
                finishTranscriptEdit();
              }

              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                finishTranscriptEdit();
              }
            }}
          />
        ) : (
          <button
            className="segment-transcript-display"
            type="button"
            onClick={() =>
              setTranscriptState({
                segmentId: segment.id,
                editing: true
              })
            }
          >
            {transcriptText}
          </button>
        )}
      </div>

      {primaryFields.map((field) => (
        <div className="label-option-row label-option-row-primary" key={field.id}>
          {getLabelFieldOptions(field, labels).map((option) => (
            <button
              key={option.value}
              className={
                labels[field.id] === option.value ? "label-option selected" : "label-option"
              }
              onClick={() => commitLabel(field.id, option.value)}
              type="button"
            >
              {option.label ?? option.value}
            </button>
          ))}
          {noteFields.length > 0 ? (
            <button
              className={notesActive || notesOpen ? "note-option selected" : "note-option"}
              onClick={() =>
                setNotesState({
                  segmentId: segment.id,
                  open: !notesOpen
                })
              }
              title={labelConfig.notesToggle?.title ?? "Notes"}
              aria-label={labelConfig.notesToggle?.title ?? "Notes"}
              type="button"
            >
              <Siren size={13} aria-hidden />
            </button>
          ) : null}
        </div>
      ))}

      {rowFields.map((field) => (
        <div className="label-option-row" key={field.id}>
          {getLabelFieldOptions(field, labels).map((option) => (
            <button
              key={option.value}
              className={
                labels[field.id] === option.value ? "label-option selected" : "label-option"
              }
              onClick={() => commitLabel(field.id, option.value)}
              type="button"
            >
              {option.label ?? option.value}
            </button>
          ))}
        </div>
      ))}

      {notesOpen ? (
        <div className="label-note-popover">
          {noteFields.map((field) => (
            <LabelNoteField
              key={field.id}
              field={field}
              value={labels[field.id]}
              commitLabel={commitLabel}
              finishDraft={finishDraft}
              updateLabelDraft={updateLabelDraft}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function LabelNoteField(props: {
  field: LabelFieldConfig;
  value: LabelValue | undefined;
  commitLabel: (fieldId: string, value: LabelValue | undefined) => void;
  finishDraft: () => void;
  updateLabelDraft: (fieldId: string, value: LabelValue | undefined) => void;
}) {
  if (props.field.kind === "checkbox") {
    return (
      <label className="label-checkbox-toggle">
        <input
          type="checkbox"
          checked={props.value === true}
          onChange={(event) =>
            props.commitLabel(props.field.id, event.target.checked || undefined)
          }
        />
        <span>{props.field.label}</span>
      </label>
    );
  }

  if (props.field.kind === "textarea") {
    return (
      <label>
        <span>{props.field.label}</span>
        <textarea
          value={typeof props.value === "string" ? props.value : ""}
          rows={props.field.rows ?? 2}
          onChange={(event) =>
            props.updateLabelDraft(
              props.field.id,
              event.target.value || undefined
            )
          }
          onBlur={props.finishDraft}
          placeholder={props.field.placeholder}
        />
      </label>
    );
  }

  return null;
}
