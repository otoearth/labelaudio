"use client";

import { useEffect } from "react";

function isEditableTarget(target: EventTarget | null) {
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

export function useKeyboardShortcuts(options: {
  togglePlayback: () => void;
  deleteSelectedSegments: () => void;
  duplicateSelectedSegments: () => void;
  mergeSelection: () => void;
  closeSegmentDetails: () => void;
  segmentDetailsOpen: boolean;
  clearSegmentSelection: () => void;
  selectNextSegment: () => void;
  selectPreviousSegment: () => void;
  segmentSelectionActive: boolean;
  undo: () => void;
  redo: () => void;
}) {
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        if (options.segmentDetailsOpen) {
          event.preventDefault();
          options.closeSegmentDetails();
          return;
        }

        if (!isEditableTarget(event.target) && options.segmentSelectionActive) {
          event.preventDefault();
          options.clearSegmentSelection();
          return;
        }
      }

      if (
        event.key === "Tab" &&
        !event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !isEditableTarget(event.target) &&
        options.segmentSelectionActive
      ) {
        event.preventDefault();
        if (event.shiftKey) {
          options.selectPreviousSegment();
        } else {
          options.selectNextSegment();
        }
        return;
      }

      if (isEditableTarget(event.target)) {
        return;
      }

      if (event.code === "Space") {
        event.preventDefault();
        options.togglePlayback();
        return;
      }

      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        options.deleteSelectedSegments();
        return;
      }

      const command = event.metaKey || event.ctrlKey;
      if (command && event.key.toLowerCase() === "d") {
        event.preventDefault();
        options.duplicateSelectedSegments();
        return;
      }

      if (
        !event.repeat &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        event.key.toLowerCase() === "m"
      ) {
        if (options.segmentSelectionActive) {
          event.preventDefault();
          options.mergeSelection();
        }
        return;
      }

      if (command && event.key.toLowerCase() === "z" && event.shiftKey) {
        event.preventDefault();
        options.redo();
        return;
      }

      if (command && event.key.toLowerCase() === "z") {
        event.preventDefault();
        options.undo();
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [options]);
}
