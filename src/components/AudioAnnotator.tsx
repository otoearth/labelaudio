"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AudioWaveform,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  FileJson,
  Keyboard,
  Moon,
  Settings2,
  Sparkles,
  Sun,
  Upload
} from "lucide-react";
import { HorizontalScrollbar } from "@/components/HorizontalScrollbar";
import { InfoPanel } from "@/components/InfoPanel";
import { MiniMap } from "@/components/MiniMap";
import { ConversationView } from "@/components/ConversationView";
import { SelectionMenu } from "@/components/SelectionMenu";
import { Timeline } from "@/components/Timeline";
import { TrackView } from "@/components/TrackView";
import { Transport } from "@/components/Transport";
import { useAudioEngine } from "@/hooks/useAudioEngine";
import { useKeyboardShortcuts } from "@/hooks/useKeyboardShortcuts";
import {
  createAudioAutosaveKey,
  createRestorableAnnotationState,
  deleteAnnotationAutosave,
  hasAnnotationWork,
  readAnnotationAutosave,
  saveAnnotationAutosave,
  type AnnotationAutosaveRecord
} from "@/lib/autosave";
import { createDefaultChannels } from "@/lib/channels";
import {
  createAnnotationExport,
  normalizeImportedAnnotations
} from "@/lib/import-export";
import {
  createProjectArchive,
  readProjectArchive
} from "@/lib/project-archive";
import {
  builtinLabelConfigs,
  isSegmentComplete,
  validateLabelConfig
} from "@/lib/taxonomy";
import { useAnnotationStore } from "@/store/annotation-store";

const WHEEL_LINE_HEIGHT_PX = 16;
const SHORTCUT_HINTS = [
  { keys: "Space", action: "play/pause" },
  { keys: "Esc", action: "close panel / clear" },
  { keys: "⌘D", action: "duplicate" },
  { keys: "M", action: "merge" },
  { keys: "⌫", action: "remove" },
  { keys: "⌘↕", action: "zoom" },
  { keys: "⌥ Click", action: "scissors" },
  { keys: "Z", action: "full track" },
  { keys: "⌘ Drag", action: "fine resize" },
  { keys: "⌘S", action: "save project" },
  { keys: "⌘Z", action: "undo" },
  { keys: "⇧⌘Z", action: "redo" }
];

type WheelLikeEvent = Pick<
  WheelEvent,
  "deltaMode" | "deltaX" | "deltaY" | "shiftKey"
>;

type ProjectFileWritable = {
  write: (data: Blob) => Promise<void>;
  close: () => Promise<void>;
};

type ProjectFileHandle = {
  name?: string;
  createWritable: () => Promise<ProjectFileWritable>;
};

type ProjectSavePicker = (options: {
  suggestedName: string;
  types: Array<{
    description: string;
    accept: Record<string, string[]>;
  }>;
}) => Promise<ProjectFileHandle>;

type ProjectSaveWindow = Window & {
  showSaveFilePicker?: ProjectSavePicker;
};

type MainViewMode = "tracks" | "conversation";

function normalizeWheelPanPixels(event: WheelLikeEvent, pageWidthPx: number) {
  const horizontal = event.deltaX;
  const vertical = event.deltaY;
  const rawDelta = event.shiftKey
    ? Math.abs(horizontal) > Math.abs(vertical)
      ? horizontal
      : vertical
    : horizontal;

  if (
    !event.shiftKey &&
    Math.abs(horizontal) < Math.max(1, Math.abs(vertical) * 0.35)
  ) {
    return 0;
  }

  if (event.deltaMode === 1) {
    return rawDelta * WHEEL_LINE_HEIGHT_PX;
  }

  if (event.deltaMode === 2) {
    return rawDelta * pageWidthPx;
  }

  return rawDelta;
}

function getMainViewTimeRect(
  editor: HTMLDivElement | null,
  target: EventTarget | null
) {
  if (!editor) {
    return null;
  }

  const targetElement = target instanceof Element ? target : null;
  const directTimeElement = targetElement?.closest(
    ".timeline-ruler, .track-canvas-wrap"
  );
  const timeElement =
    directTimeElement && editor.contains(directTimeElement)
      ? directTimeElement
      : editor.querySelector(".timeline-ruler, .track-canvas-wrap");

  return timeElement?.getBoundingClientRect() ?? null;
}

function getFileBaseName(filename: string) {
  const leafName = filename.split(/[\\/]/).pop() ?? filename;
  const withoutExtension = leafName.replace(/\.[^/.]+$/, "");
  return sanitizeDownloadName(withoutExtension || "labelaudio-project");
}

function sanitizeDownloadName(filename: string) {
  return filename.replace(/[\\/:*?"<>|]+/g, "_").trim() || "labelaudio-project";
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function isAbortError(error: unknown) {
  return error instanceof DOMException && error.name === "AbortError";
}

function waitForPaint() {
  return new Promise<void>((resolve) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => resolve());
    });
  });
}

function formatCheckpointTime(savedAt: string | null) {
  if (!savedAt) {
    return "";
  }

  const date = new Date(savedAt);
  if (Number.isNaN(date.getTime())) {
    return "";
  }

  return date.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  });
}

function isNewerThanProject(
  record: AnnotationAutosaveRecord | null,
  projectSavedAt: string
): record is AnnotationAutosaveRecord {
  if (!hasAnnotationWork(record)) {
    return false;
  }

  const checkpointTime = Date.parse(record.savedAt);
  const projectTime = Date.parse(projectSavedAt);
  return (
    Number.isFinite(checkpointTime) &&
    (!Number.isFinite(projectTime) || checkpointTime > projectTime)
  );
}

async function requestProjectSaveHandle(filename: string) {
  const picker = (window as ProjectSaveWindow).showSaveFilePicker;
  if (!picker) {
    return null;
  }

  return picker.call(window, {
    suggestedName: filename,
    types: [
      {
        description: "labelaudio Project",
        accept: {
          "application/octet-stream": [".labelaudio"],
          "application/zip": [".zip"]
        }
      }
    ]
  });
}

function encodeAudioBufferToWav(buffer: AudioBuffer) {
  const bytesPerSample = 2;
  const blockAlign = buffer.numberOfChannels * bytesPerSample;
  const dataByteLength = buffer.length * blockAlign;
  const output = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(output);
  let offset = 0;

  function writeText(value: string) {
    for (let index = 0; index < value.length; index += 1) {
      view.setUint8(offset, value.charCodeAt(index));
      offset += 1;
    }
  }

  writeText("RIFF");
  view.setUint32(offset, 36 + dataByteLength, true);
  offset += 4;
  writeText("WAVE");
  writeText("fmt ");
  view.setUint32(offset, 16, true);
  offset += 4;
  view.setUint16(offset, 1, true);
  offset += 2;
  view.setUint16(offset, buffer.numberOfChannels, true);
  offset += 2;
  view.setUint32(offset, buffer.sampleRate, true);
  offset += 4;
  view.setUint32(offset, buffer.sampleRate * blockAlign, true);
  offset += 4;
  view.setUint16(offset, blockAlign, true);
  offset += 2;
  view.setUint16(offset, bytesPerSample * 8, true);
  offset += 2;
  writeText("data");
  view.setUint32(offset, dataByteLength, true);
  offset += 4;

  const channels = Array.from({ length: buffer.numberOfChannels }, (_, index) =>
    buffer.getChannelData(index)
  );
  for (let sample = 0; sample < buffer.length; sample += 1) {
    for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
      const value = Math.max(-1, Math.min(1, channels[channel][sample]));
      view.setInt16(offset, value < 0 ? value * 0x8000 : value * 0x7fff, true);
      offset += bytesPerSample;
    }
  }

  return new Blob([output], { type: "audio/wav" });
}

export function AudioAnnotator() {
  const [audioBuffer, setAudioBuffer] = useState<AudioBuffer | null>(null);
  const [exportMessage, setExportMessage] = useState("");
  const [projectSaveStatus, setProjectSaveStatus] = useState<{
    progress: number | null;
    message: string;
  } | null>(null);
  const [wheelPanning, setWheelPanning] = useState(false);
  const [scissorToolActive, setScissorToolActive] = useState(false);
  const [activeAutosaveKey, setActiveAutosaveKey] = useState<string | null>(null);
  const [lastCheckpointAt, setLastCheckpointAt] = useState<string | null>(null);
  const [brandMenuOpen, setBrandMenuOpen] = useState(false);
  const [sidePanelCollapsed, setSidePanelCollapsed] = useState(false);
  const [mainViewMode, setMainViewMode] = useState<MainViewMode>("tracks");
  const [restoreCandidate, setRestoreCandidate] = useState<{
    audioKey: string;
    record: AnnotationAutosaveRecord;
  } | null>(null);
  const [confirmAutosaveDelete, setConfirmAutosaveDelete] = useState(false);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const jsonInputRef = useRef<HTMLInputElement | null>(null);
  const projectInputRef = useRef<HTMLInputElement | null>(null);
  const labelConfigInputRef = useRef<HTMLInputElement | null>(null);
  const brandMenuRef = useRef<HTMLDivElement | null>(null);
  const brandFileButtonRef = useRef<HTMLButtonElement | null>(null);
  const mainEditorRef = useRef<HTMLDivElement | null>(null);
  const activeAutosaveKeyRef = useRef<string | null>(null);
  const currentAudioFileRef = useRef<File | null>(null);
  const projectSaveHandleRef = useRef<ProjectFileHandle | null>(null);
  const saveProjectRef = useRef<() => void>(() => undefined);

  const engine = useAudioEngine(audioBuffer, setAudioBuffer);
  const metadata = useAnnotationStore((state) => state.metadata);
  const channels = useAnnotationStore((state) => state.channels);
  const segments = useAnnotationStore((state) => state.segments);
  const selectedSegmentId = useAnnotationStore((state) => state.selectedSegmentId);
  const selectedSegmentIds = useAnnotationStore((state) => state.selectedSegmentIds);
  const currentMs = useAnnotationStore((state) => state.currentMs);
  const isPlaying = useAnnotationStore((state) => state.isPlaying);
  const visibleStartMs = useAnnotationStore((state) => state.visibleStartMs);
  const visibleEndMs = useAnnotationStore((state) => state.visibleEndMs);
  const decodeStatus = useAnnotationStore((state) => state.decodeStatus);
  const decodeProgress = useAnnotationStore((state) => state.decodeProgress);
  const decodeMessage = useAnnotationStore((state) => state.decodeMessage);
  const theme = useAnnotationStore((state) => state.theme);
  const labelConfig = useAnnotationStore((state) => state.labelConfig);
  const labelConfigSource = useAnnotationStore((state) => state.labelConfigSource);
  const segmentDetailsOpen = useAnnotationStore((state) => state.segmentDetailsOpen);
  const toggleTheme = useAnnotationStore((state) => state.toggleTheme);
  const setLabelConfig = useAnnotationStore((state) => state.setLabelConfig);
  const setSegmentDetailsOpen = useAnnotationStore(
    (state) => state.setSegmentDetailsOpen
  );
  const setSelectedSegment = useAnnotationStore((state) => state.setSelectedSegment);
  const setVisibleRange = useAnnotationStore((state) => state.setVisibleRange);
  const setAudioProject = useAnnotationStore((state) => state.setAudioProject);
  const resetProject = useAnnotationStore((state) => state.resetProject);
  const restoreSavedState = useAnnotationStore((state) => state.restoreSavedState);
  const importSegments = useAnnotationStore((state) => state.importSegments);
  const deleteSelectedSegments = useAnnotationStore(
    (state) => state.deleteSelectedSegments
  );
  const duplicateSelectedSegments = useAnnotationStore(
    (state) => state.duplicateSelectedSegments
  );
  const mergeSelectedSegmentWithNext = useAnnotationStore(
    (state) => state.mergeSelectedSegmentWithNext
  );
  const mergeSelectedSegments = useAnnotationStore((state) => state.mergeSelectedSegments);
  const undo = useAnnotationStore((state) => state.undo);
  const redo = useAnnotationStore((state) => state.redo);

  function setAutosaveKey(audioKey: string | null) {
    activeAutosaveKeyRef.current = audioKey;
    setActiveAutosaveKey(audioKey);
    if (!audioKey) {
      setLastCheckpointAt(null);
    }
  }

  const shortcutOptions = useMemo(() => {
    const selectSegmentByOffset = (offset: number) => {
      const activeSegmentId =
        selectedSegmentId ?? selectedSegmentIds[selectedSegmentIds.length - 1];
      const orderedSegments = [...segments].sort(
        (a, b) =>
          a.startMs - b.startMs ||
          a.endMs - b.endMs ||
          a.channelId.localeCompare(b.channelId) ||
          a.id.localeCompare(b.id)
      );
      const activeIndex = orderedSegments.findIndex(
        (segment) => segment.id === activeSegmentId
      );
      const targetSegment =
        activeIndex >= 0 ? orderedSegments[activeIndex + offset] : undefined;

      if (!targetSegment) {
        return;
      }

      setSelectedSegment(targetSegment.id);
      const visibleLength = Math.max(1, visibleEndMs - visibleStartMs);
      const segmentLength = targetSegment.endMs - targetSegment.startMs;
      const isFullyVisible =
        targetSegment.startMs >= visibleStartMs &&
        targetSegment.endMs <= visibleEndMs;

      if (!isFullyVisible) {
        const edgePadding = visibleLength * 0.12;
        const nextStart =
          targetSegment.startMs < visibleStartMs || segmentLength > visibleLength * 0.9
            ? targetSegment.startMs - edgePadding
            : targetSegment.endMs - visibleLength + edgePadding;

        setVisibleRange(nextStart, nextStart + visibleLength);
      }

      if (!segmentDetailsOpen) {
        setSegmentDetailsOpen(false);
      }
    };

    return {
      togglePlayback: engine.togglePlayback,
      deleteSelectedSegments,
      duplicateSelectedSegments,
      mergeSelection: () => {
        const selectedIds = selectedSegmentIds.length
          ? selectedSegmentIds
          : selectedSegmentId
            ? [selectedSegmentId]
            : [];

        if (selectedIds.length > 1) {
          mergeSelectedSegments();
        } else {
          mergeSelectedSegmentWithNext();
        }
      },
      closeSegmentDetails: () => setSegmentDetailsOpen(false),
      segmentDetailsOpen,
      clearSegmentSelection: () => setSelectedSegment(undefined),
      selectNextSegment: () => selectSegmentByOffset(1),
      selectPreviousSegment: () => selectSegmentByOffset(-1),
      segmentSelectionActive: Boolean(selectedSegmentId || selectedSegmentIds.length),
      undo,
      redo
    };
  }, [
    deleteSelectedSegments,
    duplicateSelectedSegments,
    engine.togglePlayback,
    mergeSelectedSegmentWithNext,
    mergeSelectedSegments,
    redo,
    segments,
    segmentDetailsOpen,
    selectedSegmentId,
    selectedSegmentIds,
    setSegmentDetailsOpen,
    setSelectedSegment,
    setVisibleRange,
    undo,
    visibleEndMs,
    visibleStartMs
  ]);
  useKeyboardShortcuts(shortcutOptions);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    if (!brandMenuOpen) {
      return;
    }

    function onPointerDown(event: PointerEvent) {
      if (!brandMenuRef.current?.contains(event.target as Node)) {
        setBrandMenuOpen(false);
      }
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        setBrandMenuOpen(false);
        const activeElement = document.activeElement;
        if (
          activeElement instanceof HTMLElement &&
          (brandMenuRef.current?.contains(activeElement) ||
            activeElement === brandFileButtonRef.current)
        ) {
          activeElement.blur();
        }
      }
    }

    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [brandMenuOpen]);

  useEffect(() => {
    if (!activeAutosaveKey) {
      return;
    }

    const audioKey = activeAutosaveKey;
    let timeoutId: number | undefined;

    async function writeAutosave() {
      if (activeAutosaveKeyRef.current !== audioKey) {
        return;
      }

      const state = useAnnotationStore.getState();
      if (!state.metadata) {
        return;
      }

      try {
        const record = await saveAnnotationAutosave(
          audioKey,
          createRestorableAnnotationState(state, { includeHistory: true })
        );
        if (activeAutosaveKeyRef.current === audioKey) {
          setLastCheckpointAt(record.savedAt);
        }
      } catch (error) {
        setExportMessage(
          error instanceof Error ? `Checkpoint failed: ${error.message}` : "Checkpoint failed."
        );
      }
    }

    void writeAutosave();
    const unsubscribe = useAnnotationStore.subscribe(() => {
      window.clearTimeout(timeoutId);
      timeoutId = window.setTimeout(() => {
        void writeAutosave();
      }, 350);
    });

    return () => {
      window.clearTimeout(timeoutId);
      unsubscribe();
    };
  }, [activeAutosaveKey]);

  useEffect(() => {
    function onKeyChange(event: KeyboardEvent) {
      setScissorToolActive(event.altKey);
    }

    function onBlur() {
      setScissorToolActive(false);
    }

    window.addEventListener("keydown", onKeyChange);
    window.addEventListener("keyup", onKeyChange);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyChange);
      window.removeEventListener("keyup", onKeyChange);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  useEffect(() => {
    if (!metadata || !isPlaying) {
      return;
    }

    if (currentMs >= visibleStartMs && currentMs <= visibleEndMs) {
      return;
    }

    const length = visibleEndMs - visibleStartMs;
    const nextStart = Math.max(0, currentMs - length * 0.22);
    setVisibleRange(nextStart, nextStart + length);
  }, [
    currentMs,
    isPlaying,
    metadata,
    setVisibleRange,
    visibleEndMs,
    visibleStartMs
  ]);

  const labeled = segments.filter(isSegmentComplete).length;
  const checkpointTimeLabel = formatCheckpointTime(lastCheckpointAt);
  const audioStatusLabel = metadata
    ? `${Math.round(metadata.sampleRate / 1000)}kHz / ${metadata.channelCount === 1 ? "mono" : `${metadata.channelCount}ch`}`
    : "No audio loaded";

  const onMainEditorWheel = useCallback(
    (event: WheelEvent) => {
      const state = useAnnotationStore.getState();
      if (!state.metadata) {
        return;
      }

      const rect = getMainViewTimeRect(mainEditorRef.current, event.target);
      if (!rect) {
        return;
      }

      if (rect.width <= 0) {
        return;
      }

      if (!event.ctrlKey && !event.metaKey) {
        const visibleLengthMs = state.visibleEndMs - state.visibleStartMs;
        const deltaPx = normalizeWheelPanPixels(event, rect.width);
        if (deltaPx === 0) {
          return;
        }

        event.preventDefault();
        const deltaMs = (deltaPx / rect.width) * visibleLengthMs;
        state.setVisibleRange(
          state.visibleStartMs + deltaMs,
          state.visibleEndMs + deltaMs
        );
        return;
      }

      event.preventDefault();
      const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
      const anchorMs =
        state.visibleStartMs + ratio * (state.visibleEndMs - state.visibleStartMs);
      state.zoomVisibleRange(event.deltaY < 0 ? 0.78 : 1.28, anchorMs);
    },
    []
  );

  useEffect(() => {
    const element = mainEditorRef.current;
    if (!element) {
      return;
    }

    element.addEventListener("wheel", onMainEditorWheel, { passive: false });
    return () => element.removeEventListener("wheel", onMainEditorWheel);
  }, [onMainEditorWheel]);

  const onMainEditorPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 1 || !metadata) {
        return;
      }

      const rect = event.currentTarget.getBoundingClientRect();
      if (rect.width <= 0) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      setWheelPanning(true);

      const startX = event.clientX;
      const initialStart = visibleStartMs;
      const initialEnd = visibleEndMs;
      const visibleLengthMs = initialEnd - initialStart;
      const msPerPx = visibleLengthMs / rect.width;

      function onMove(moveEvent: PointerEvent) {
        moveEvent.preventDefault();
        const deltaMs = (moveEvent.clientX - startX) * msPerPx;
        setVisibleRange(initialStart - deltaMs, initialEnd - deltaMs);
      }

      function onEnd() {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onEnd);
        window.removeEventListener("pointercancel", onEnd);
        setWheelPanning(false);
      }

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onEnd);
      window.addEventListener("pointercancel", onEnd);
    },
    [metadata, setVisibleRange, visibleEndMs, visibleStartMs]
  );

  async function onAudioFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    setExportMessage("");
    setAutosaveKey(null);
    setRestoreCandidate(null);
    setConfirmAutosaveDelete(false);
    projectSaveHandleRef.current = null;
    currentAudioFileRef.current = null;

    const loadedMetadata = await engine.loadAudioFile(file);
    if (loadedMetadata) {
      currentAudioFileRef.current = file;
      const audioKey = createAudioAutosaveKey(file, loadedMetadata);
      const savedRecord = await readAnnotationAutosave(audioKey);

      if (hasAnnotationWork(savedRecord)) {
        setRestoreCandidate({
          audioKey,
          record: savedRecord
        });
      } else {
        setAutosaveKey(audioKey);
      }
    }

    event.target.value = "";
  }

  async function loadDemoAudio() {
    setExportMessage("");
    setAutosaveKey(null);
    setRestoreCandidate(null);
    setConfirmAutosaveDelete(false);
    projectSaveHandleRef.current = null;
    currentAudioFileRef.current = null;
    const demo = await engine.loadDemoAudio();
    currentAudioFileRef.current = demo?.file ?? null;
  }

  function restorePreviousWork() {
    if (!restoreCandidate) {
      return;
    }

    restoreSavedState(restoreCandidate.record.state);
    setAutosaveKey(restoreCandidate.audioKey);
    setRestoreCandidate(null);
    setConfirmAutosaveDelete(false);
  }

  async function deletePreviousWork() {
    if (!restoreCandidate) {
      return;
    }

    await deleteAnnotationAutosave(restoreCandidate.audioKey);
    setAutosaveKey(restoreCandidate.audioKey);
    setRestoreCandidate(null);
    setConfirmAutosaveDelete(false);
  }

  function newProject() {
    engine.pause();
    setAudioBuffer(null);
    projectSaveHandleRef.current = null;
    currentAudioFileRef.current = null;
    resetProject();
    setAutosaveKey(null);
    setRestoreCandidate(null);
    setConfirmAutosaveDelete(false);
    setExportMessage("");
    setBrandMenuOpen(false);
  }

  function openProjectLoad() {
    setBrandMenuOpen(false);
    projectInputRef.current?.click();
  }

  async function saveProject() {
    setBrandMenuOpen(false);

    const state = useAnnotationStore.getState();
    if (!state.metadata) {
      setExportMessage("Load audio or import annotation metadata before saving a project.");
      return;
    }

    const baseName = getFileBaseName(state.metadata.filename);
    const projectFilename = `${baseName}.labelaudio`;
    let saveHandle = projectSaveHandleRef.current;

    try {
      if (!saveHandle) {
        try {
          saveHandle = await requestProjectSaveHandle(projectFilename);
        } catch (error) {
          if (isAbortError(error)) {
            return;
          }

          throw error;
        }

        projectSaveHandleRef.current = saveHandle;
      }

      setProjectSaveStatus({
        progress: 0.04,
        message: "Preparing project save"
      });
      await waitForPaint();

      const fallbackAudioBlob =
        currentAudioFileRef.current ?? (audioBuffer ? encodeAudioBufferToWav(audioBuffer) : null);

      if (!fallbackAudioBlob) {
        throw new Error("Project save requires loaded audio.");
      }

      const audioFilename =
        currentAudioFileRef.current?.name ??
        (baseName.toLowerCase().endsWith(".wav") ? baseName : `${baseName}.wav`);

      const archive = await createProjectArchive({
        state: createRestorableAnnotationState(state, { includeHistory: true }),
        annotationExport: createAnnotationExport(
          state.metadata,
          state.channels,
          state.segments
        ),
        labelConfig: state.labelConfig,
        audioBlob: fallbackAudioBlob,
        audioFilename,
        onProgress: (progress, message) => {
          setProjectSaveStatus({ progress, message });
        }
      });

      setProjectSaveStatus({
        progress: 0.88,
        message: saveHandle ? "Writing project file" : "Preparing project download"
      });

      if (saveHandle) {
        const writable = await saveHandle.createWritable();
        await writable.write(archive);
        await writable.close();
      } else {
        downloadBlob(archive, projectFilename);
      }

      setProjectSaveStatus({
        progress: 1,
        message: "Project saved"
      });
      setExportMessage(`Saved project ${saveHandle?.name ?? projectFilename}.`);
      window.setTimeout(() => {
        setProjectSaveStatus(null);
      }, 250);
    } catch (error) {
      setProjectSaveStatus(null);
      setExportMessage(
        error instanceof Error ? `Project save failed: ${error.message}` : "Project save failed."
      );
    }
  }

  saveProjectRef.current = saveProject;

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const command = event.metaKey || event.ctrlKey;
      if (!command || event.key.toLowerCase() !== "s") {
        return;
      }

      event.preventDefault();
      void saveProjectRef.current();
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  function openJsonImport() {
    setBrandMenuOpen(false);
    jsonInputRef.current?.click();
  }

  function exportJsonFromMenu() {
    setBrandMenuOpen(false);
    exportJson();
  }

  function selectBuiltinLabelConfig(configId: string) {
    const config = builtinLabelConfigs.find((item) => item.id === configId);
    if (!config) {
      return;
    }

    setLabelConfig(config, "builtin");
    setBrandMenuOpen(false);
    setExportMessage(`Label config set to ${config.displayName}.`);
  }

  function openLabelConfigLoad() {
    setBrandMenuOpen(false);
    labelConfigInputRef.current?.click();
  }

  async function onLabelConfigFileChange(
    event: React.ChangeEvent<HTMLInputElement>
  ) {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    try {
      const config = validateLabelConfig(JSON.parse(await file.text()));
      setLabelConfig(config, "file");
      setExportMessage(`Loaded label config ${config.displayName}.`);
    } catch (error) {
      setExportMessage(
        error instanceof Error
          ? `Label config load failed: ${error.message}`
          : "Label config load failed."
      );
    } finally {
      event.target.value = "";
    }
  }

  async function onProjectFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    setExportMessage("");
    setBrandMenuOpen(false);
    setAutosaveKey(null);
    setRestoreCandidate(null);
    setConfirmAutosaveDelete(false);
    projectSaveHandleRef.current = null;
    currentAudioFileRef.current = null;

    try {
      const project = await readProjectArchive(file);
      if (!project.audioFile) {
        throw new Error("Project file does not contain embedded audio.");
      }

      const loadedMetadata = await engine.loadAudioFile(project.audioFile);

      if (!loadedMetadata) {
        throw new Error("Project audio could not be decoded.");
      }

      restoreSavedState({
        ...project.manifest.state,
        metadata: loadedMetadata,
        labelConfig: project.labelConfig ?? project.manifest.state.labelConfig,
        labelConfigId:
          project.labelConfig?.id ??
          project.manifest.labelConfigId ??
          project.manifest.state.labelConfigId,
        labelConfigSource:
          project.labelConfig || project.manifest.state.labelConfig
            ? "project"
            : "builtin"
      });
      currentAudioFileRef.current = project.audioFile;
      const audioKey = createAudioAutosaveKey(project.audioFile, loadedMetadata);
      const savedRecord = await readAnnotationAutosave(audioKey);

      if (isNewerThanProject(savedRecord, project.manifest.savedAt)) {
        setRestoreCandidate({
          audioKey,
          record: savedRecord
        });
        setExportMessage(`Loaded project ${file.name}. Newer checkpoint available.`);
      } else {
        setAutosaveKey(audioKey);
        setExportMessage(`Loaded project ${file.name}.`);
      }
    } catch (error) {
      setExportMessage(
        error instanceof Error ? `Project load failed: ${error.message}` : "Project load failed."
      );
    } finally {
      event.target.value = "";
    }
  }

  async function onJsonFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    try {
      const payload = JSON.parse(await file.text());
      const normalized = normalizeImportedAnnotations(payload, channels);

      if (!metadata) {
        const inferredDuration =
          normalized.audio?.durationMs ??
          Math.max(60_000, ...normalized.segments.map((segment) => segment.endMs + 10_000));
        setAudioProject(
          {
            filename: normalized.audio?.filename ?? "imported-annotation-source",
            durationMs: inferredDuration,
            sampleRate: normalized.audio?.sampleRate ?? 48_000,
            channelCount:
              normalized.audio?.channelCount ??
              Math.max(1, normalized.channels.length || 2)
          },
          normalized.channels.length
            ? normalized.channels
            : createDefaultChannels(normalized.audio?.channelCount ?? 2),
          { keepSegments: false }
        );
      }

      importSegments(normalized.segments, normalized.channels);
      setExportMessage(`Imported ${normalized.segments.length} editable segments.`);
    } catch (error) {
      setExportMessage(
        error instanceof Error ? `Import failed: ${error.message}` : "Import failed."
      );
    } finally {
      event.target.value = "";
    }
  }

  function exportJson() {
    if (!metadata) {
      setExportMessage("Load audio or import annotation metadata before exporting.");
      return;
    }

    const payload = createAnnotationExport(metadata, channels, segments);
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json"
    });
    downloadBlob(
      blob,
      `${getFileBaseName(metadata.filename) || "annotations"}.annotations.json`
    );

    const remaining = segments.length - labeled;
    setExportMessage(
      `Exported ${segments.length} segments. ${labeled} labeled, ${remaining} remaining.`
    );
  }

  function jumpToStart() {
    if (!metadata) {
      return;
    }

    const visibleLength = visibleEndMs - visibleStartMs;
    engine.seek(0);
    setVisibleRange(0, visibleLength);
  }

  function jumpToEnd() {
    if (!metadata) {
      return;
    }

    const visibleLength = visibleEndMs - visibleStartMs;
    const duration = metadata.durationMs;
    engine.seek(duration);
    setVisibleRange(duration - visibleLength, duration);
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">
            <AudioWaveform size={17} aria-hidden />
          </span>
          <div className="brand-copy" ref={brandMenuRef}>
            <h1>labelaudio</h1>
            <button
              ref={brandFileButtonRef}
              className="brand-file"
              type="button"
              title={metadata?.filename ?? "No audio loaded"}
              aria-expanded={brandMenuOpen}
              aria-haspopup="menu"
              onClick={() => setBrandMenuOpen((open) => !open)}
            >
              <span>{metadata?.filename ?? "No audio loaded"}</span>
              <ChevronDown size={13} aria-hidden />
            </button>
            {checkpointTimeLabel ? (
              <span
                className="checkpoint-status"
                data-tooltip="You can restore this checkpoint the next time you load the same audio file or project. Checkpoints are not saved into the project file. Use Save Project to make it permanent."
              >
                <span>Checkpoint created {checkpointTimeLabel}</span>
              </span>
            ) : null}
            {brandMenuOpen ? (
              <div className="brand-menu" role="menu">
                <button type="button" role="menuitem" onClick={newProject}>
                  New
                </button>
                <button type="button" role="menuitem" onClick={openProjectLoad}>
                  Load Project
                </button>
                <button
                  className="brand-menu-shortcut"
                  type="button"
                  role="menuitem"
                  onClick={saveProject}
                >
                  <span>Save Project</span>
                  <kbd>⌘S</kbd>
                </button>
                <button type="button" role="menuitem" onClick={openJsonImport}>
                  Import JSON
                </button>
                <button type="button" role="menuitem" onClick={exportJsonFromMenu}>
                  Export JSON
                </button>
                <div className="brand-menu-divider" role="separator" />
                <div className="brand-menu-submenu">
                  <button
                    className="brand-menu-submenu-trigger"
                    type="button"
                    role="menuitem"
                    aria-haspopup="menu"
                  >
                    <span>
                      <Settings2 size={12} aria-hidden />
                      Label Config
                    </span>
                    <ChevronRight size={13} aria-hidden />
                  </button>
                  <div className="brand-submenu" role="menu" aria-label="Label Config">
                    {builtinLabelConfigs.map((config) => {
                      const active =
                        labelConfigSource === "builtin" && labelConfig.id === config.id;

                      return (
                        <button
                          className={
                            active
                              ? "label-config-menu-item active"
                              : "label-config-menu-item"
                          }
                          key={config.id}
                          type="button"
                          role="menuitemradio"
                          aria-checked={active}
                          onClick={() => selectBuiltinLabelConfig(config.id)}
                        >
                          <Check size={13} aria-hidden />
                          <span>{config.displayName}</span>
                        </button>
                      );
                    })}
                    {labelConfigSource !== "builtin" ? (
                      <button
                        className="label-config-menu-item active"
                        type="button"
                        role="menuitemradio"
                        aria-checked="true"
                      >
                        <Check size={13} aria-hidden />
                        <span>(Loaded {labelConfig.displayName})</span>
                      </button>
                    ) : null}
                    <div className="brand-menu-divider compact" role="separator" />
                    <button type="button" role="menuitem" onClick={openLabelConfigLoad}>
                      Load From File
                    </button>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        </div>

        <div className="topbar-actions">
          <input
            ref={audioInputRef}
            className="hidden-input"
            type="file"
            accept="audio/*"
            onChange={onAudioFileChange}
          />
          <input
            ref={jsonInputRef}
            className="hidden-input"
            type="file"
            accept="application/json,.json"
            onChange={onJsonFileChange}
          />
          <input
            ref={projectInputRef}
            className="hidden-input"
            type="file"
            accept=".labelaudio,.zip,application/zip,application/x-zip-compressed,application/octet-stream"
            onChange={onProjectFileChange}
          />
          <input
            ref={labelConfigInputRef}
            className="hidden-input"
            type="file"
            accept="application/json,.json"
            onChange={onLabelConfigFileChange}
          />
          <button className="command-button" onClick={loadDemoAudio}>
            <Sparkles size={15} />
            Demo
          </button>
          <button
            className="command-button"
            onClick={() => audioInputRef.current?.click()}
          >
            <Upload size={16} />
            Audio
          </button>
          <button
            className="command-button"
            onClick={() => jsonInputRef.current?.click()}
          >
            <FileJson size={16} />
            Import
          </button>
          <button className="command-button export-button" onClick={exportJson}>
            <Download size={16} />
            Export
          </button>
          <button className="icon-button" onClick={toggleTheme} title="Toggle theme">
            {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
          </button>
        </div>
      </header>

      <div
        className={
          sidePanelCollapsed ? "workspace side-panel-collapsed" : "workspace"
        }
      >
        <section
          className={metadata ? "editor-pane" : "editor-pane audio-empty"}
        >
          <MiniMap
            audioBuffer={audioBuffer}
            seek={engine.seek}
            showVisibleRange={mainViewMode === "tracks"}
          />
          <Transport
            togglePlayback={engine.togglePlayback}
            toStart={jumpToStart}
            toEnd={jumpToEnd}
            seek={engine.seek}
          />

          <div
            ref={mainEditorRef}
            className={[
              "main-editor",
              wheelPanning ? "wheel-panning" : "",
              scissorToolActive ? "scissor-tool" : ""
            ]
              .filter(Boolean)
              .join(" ")}
            onPointerDown={onMainEditorPointerDown}
            onAuxClick={(event) => {
              if (event.button === 1) {
                event.preventDefault();
              }
            }}
          >
            <div className="editor-summary">
              <div
                className="view-tabs"
                role="tablist"
                aria-label="Main view mode"
              >
                <button
                  className={
                    mainViewMode === "tracks" ? "view-tab active" : "view-tab"
                  }
                  type="button"
                  role="tab"
                  aria-selected={mainViewMode === "tracks"}
                  onClick={() => setMainViewMode("tracks")}
                >
                  Tracks
                </button>
                <button
                  className={
                    mainViewMode === "conversation"
                      ? "view-tab active"
                      : "view-tab"
                  }
                  type="button"
                  role="tab"
                  aria-selected={mainViewMode === "conversation"}
                  onClick={() => setMainViewMode("conversation")}
                >
                  Conversation
                </button>
              </div>
              <span className="track-count">
                <i aria-hidden />
                {channels.length ? channels.length : 2} tracks
              </span>
            </div>
            {mainViewMode === "tracks" ? (
              <>
                <SelectionMenu />
                <Timeline seek={engine.seek} />
                <div className="tracks" id="main-track-view">
                  {(channels.length ? channels : createDefaultChannels(2)).map(
                    (channel) => (
                      <TrackView
                        key={channel.id}
                        channel={channel}
                        audioBuffer={audioBuffer}
                        seek={engine.seek}
                      />
                    )
                  )}
                </div>
                <HorizontalScrollbar />
              </>
            ) : (
              <ConversationView
                audioBuffer={audioBuffer}
                pause={engine.pause}
                playFrom={engine.playFrom}
              />
            )}
          </div>
          {!metadata ? (
            <div className="empty-audio-overlay">
              <section className="empty-audio-card" aria-label="Load audio">
                <span>Ready to annotate?</span>
                <div className="empty-audio-actions">
                  <button type="button" onClick={loadDemoAudio}>
                    <Sparkles size={15} />
                    Demo Audio
                  </button>
                  <button
                    className="primary"
                    type="button"
                    onClick={() => audioInputRef.current?.click()}
                  >
                    <Upload size={15} />
                    Upload Audio
                  </button>
                </div>
                <button
                  className="empty-audio-project-link"
                  type="button"
                  onClick={openProjectLoad}
                >
                  Load Project
                </button>
              </section>
            </div>
          ) : null}
        </section>

        {sidePanelCollapsed ? (
          <button
            className="side-panel-reveal"
            type="button"
            title="Show right panel"
            aria-label="Show right panel"
            onClick={() => setSidePanelCollapsed(false)}
          >
            <ChevronLeft size={16} aria-hidden />
          </button>
        ) : (
          <div className="side-panel-shell">
            <InfoPanel seek={engine.seek} />
            <button
              className="side-panel-toggle"
              type="button"
              title="Hide right panel"
              aria-label="Hide right panel"
              onClick={() => setSidePanelCollapsed(true)}
            >
              <ChevronRight size={14} aria-hidden />
            </button>
          </div>
        )}
      </div>

      <div className="footer-spacer" aria-hidden />

      <footer className="statusbar" aria-live="polite">
        <div className="shortcut-strip" aria-label="Keyboard shortcuts">
          <Keyboard className="shortcut-icon" size={14} aria-hidden />
          <div className="shortcut-list">
            {SHORTCUT_HINTS.map((shortcut) => (
              <span className="shortcut-hint" key={`${shortcut.keys}-${shortcut.action}`}>
                <kbd>{shortcut.keys}</kbd>
                {shortcut.action}
              </span>
            ))}
          </div>
        </div>
        <strong className="status-message">{exportMessage || audioStatusLabel}</strong>
      </footer>
      {restoreCandidate ? (
        <AutosaveRestoreDialog
          confirmDelete={confirmAutosaveDelete}
          filename={
            restoreCandidate.record.state.metadata?.filename ?? "this audio file"
          }
          segmentCount={restoreCandidate.record.state.segments.length}
          savedAt={restoreCandidate.record.savedAt}
          onCancelDelete={() => setConfirmAutosaveDelete(false)}
          onDelete={deletePreviousWork}
          onRequestDelete={() => setConfirmAutosaveDelete(true)}
          onRestore={restorePreviousWork}
        />
      ) : null}
      {decodeStatus === "loading" ? (
        <AudioLoadingOverlay progress={decodeProgress} message={decodeMessage} />
      ) : null}
      {projectSaveStatus ? (
        <AudioLoadingOverlay
          title="Project Saving"
          progress={projectSaveStatus.progress}
          message={projectSaveStatus.message}
        />
      ) : null}
    </main>
  );
}

function AutosaveRestoreDialog(props: {
  confirmDelete: boolean;
  filename: string;
  segmentCount: number;
  savedAt: string;
  onCancelDelete: () => void;
  onDelete: () => void;
  onRequestDelete: () => void;
  onRestore: () => void;
}) {
  const savedAt = new Date(props.savedAt);
  const savedAtLabel = Number.isNaN(savedAt.getTime())
    ? "recently"
    : savedAt.toLocaleString();

  return (
    <div className="autosave-dialog-backdrop" role="presentation">
      <section
        className="autosave-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="autosave-dialog-title"
      >
        {!props.confirmDelete ? (
          <>
            <div className="autosave-dialog-copy">
              <span>Checkpoint Found</span>
              <strong id="autosave-dialog-title">
                A browser checkpoint was found. Restore it?
              </strong>
              <p>
                {props.filename} · {props.segmentCount} segments · saved {savedAtLabel}
              </p>
            </div>
            <div className="autosave-dialog-actions">
              <button type="button" onClick={props.onRequestDelete}>
                No
              </button>
              <button className="primary" type="button" onClick={props.onRestore}>
                Restore
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="autosave-dialog-copy">
              <span>Confirm Delete</span>
              <strong id="autosave-dialog-title">
                Delete this checkpoint permanently?
              </strong>
              <p>This removes the browser checkpoint for this audio file.</p>
            </div>
            <div className="autosave-dialog-actions">
              <button type="button" onClick={props.onCancelDelete}>
                Cancel
              </button>
              <button className="danger" type="button" onClick={props.onDelete}>
                Delete
              </button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

function AudioLoadingOverlay(props: {
  title?: string;
  progress: number | null;
  message: string;
}) {
  const progress =
    props.progress === null
      ? null
      : Math.min(1, Math.max(0, props.progress));
  const progressLabel =
    progress === null ? "Loading" : `${Math.round(progress * 100)}%`;

  return (
    <div className="audio-loading-backdrop" role="status" aria-live="polite">
      <div className="audio-loading-card">
        <div className="audio-loading-copy">
          <span>{props.title ?? "Audio Loading"}</span>
          <strong>{props.message || "Loading audio"}</strong>
        </div>
        <div
          className={
            progress === null
              ? "audio-loading-progress indeterminate"
              : "audio-loading-progress"
          }
          aria-label="Audio loading progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress === null ? undefined : Math.round(progress * 100)}
          role="progressbar"
        >
          <span style={progress === null ? undefined : { width: `${progress * 100}%` }} />
        </div>
        <em>{progressLabel}</em>
      </div>
    </div>
  );
}
