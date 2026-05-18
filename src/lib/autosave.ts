"use client";

import type { AudioMetadata } from "@/types/annotations";
import type {
  HistorySnapshot,
  RestorableAnnotationState
} from "@/store/annotation-store";
import { normalizeSegmentLabels } from "@/lib/taxonomy";

const AUTOSAVE_VERSION = 2;
const AUTOSAVE_STORAGE_PREFIX = "labelaudio.autosave.";
const AUTOSAVE_DB_NAME = "labelaudio";
const AUTOSAVE_DB_VERSION = 1;
const AUTOSAVE_STORE_NAME = "checkpoints";

export interface AnnotationAutosaveRecord {
  version: typeof AUTOSAVE_VERSION;
  audioKey: string;
  savedAt: string;
  state: RestorableAnnotationState;
}

export function createAudioAutosaveKey(file: File, metadata: AudioMetadata) {
  return ["audio", file.name, metadata.durationMs].join(":");
}

function storageKey(audioKey: string) {
  return `${AUTOSAVE_STORAGE_PREFIX}${encodeURIComponent(audioKey)}`;
}

function isValidAutosaveRecord(
  value: unknown,
  audioKey: string
): value is AnnotationAutosaveRecord {
  const parsed = value as Partial<AnnotationAutosaveRecord>;
  return Boolean(
    parsed &&
      parsed.version === AUTOSAVE_VERSION &&
      parsed.audioKey === audioKey &&
      parsed.state?.metadata &&
      Array.isArray(parsed.state.segments)
  );
}

function openAutosaveDb() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    if (!("indexedDB" in window)) {
      reject(new Error("IndexedDB is not available."));
      return;
    }

    const request = window.indexedDB.open(AUTOSAVE_DB_NAME, AUTOSAVE_DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(AUTOSAVE_STORE_NAME)) {
        db.createObjectStore(AUTOSAVE_STORE_NAME, { keyPath: "audioKey" });
      }
    };

    request.onerror = () => {
      reject(request.error ?? new Error("IndexedDB open failed."));
    };

    request.onsuccess = () => {
      resolve(request.result);
    };
  });
}

async function withAutosaveStore<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>
) {
  const db = await openAutosaveDb();

  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction(AUTOSAVE_STORE_NAME, mode);
    const store = transaction.objectStore(AUTOSAVE_STORE_NAME);
    const request = run(store);
    let requestResult: T | undefined;

    request.onerror = () => {
      reject(request.error ?? new Error("IndexedDB request failed."));
    };

    request.onsuccess = () => {
      requestResult = request.result;
    };

    transaction.oncomplete = () => {
      resolve(requestResult as T);
      db.close();
    };

    transaction.onerror = () => {
      reject(transaction.error ?? new Error("IndexedDB transaction failed."));
      db.close();
    };

    transaction.onabort = () => {
      reject(transaction.error ?? new Error("IndexedDB transaction aborted."));
      db.close();
    };
  });
}

async function readIndexedAutosave(audioKey: string) {
  try {
    const record = await withAutosaveStore<AnnotationAutosaveRecord | undefined>(
      "readonly",
      (store) => store.get(audioKey) as IDBRequest<AnnotationAutosaveRecord | undefined>
    );

    return isValidAutosaveRecord(record, audioKey) ? record : null;
  } catch {
    return null;
  }
}

function readLocalAutosave(audioKey: string) {
  try {
    const raw = window.localStorage.getItem(storageKey(audioKey));
    if (!raw) {
      return null;
    }

    const parsed = JSON.parse(raw);
    return isValidAutosaveRecord(parsed, audioKey) ? parsed : null;
  } catch {
    return null;
  }
}

export async function readAnnotationAutosave(audioKey: string) {
  return (await readIndexedAutosave(audioKey)) ?? readLocalAutosave(audioKey);
}

export function hasAnnotationWork(
  record: AnnotationAutosaveRecord | null
): record is AnnotationAutosaveRecord {
  return Boolean(record && record.state.segments.length > 0);
}

export async function saveAnnotationAutosave(
  audioKey: string,
  state: RestorableAnnotationState
) {
  const savedAt = new Date().toISOString();
  const record: AnnotationAutosaveRecord = {
    version: AUTOSAVE_VERSION,
    audioKey,
    savedAt,
    state
  };
  const localRecord: AnnotationAutosaveRecord = {
    version: AUTOSAVE_VERSION,
    audioKey,
    savedAt,
    state: createRestorableAnnotationState(state, { includeHistory: false })
  };
  let indexedSaved = false;
  let localSaved = false;

  try {
    await withAutosaveStore<IDBValidKey>("readwrite", (store) => store.put(record));
    indexedSaved = true;
  } catch (error) {
    console.warn("IndexedDB checkpoint save failed.", error);
  }

  try {
    window.localStorage.removeItem(storageKey(audioKey));
    window.localStorage.setItem(storageKey(audioKey), JSON.stringify(localRecord));
    localSaved = true;
  } catch (error) {
    console.warn("localStorage checkpoint backup failed.", error);
  }

  if (!indexedSaved && !localSaved) {
    throw new Error("Checkpoint save failed.");
  }

  return record;
}

export async function deleteAnnotationAutosave(audioKey: string) {
  try {
    await withAutosaveStore<undefined>("readwrite", (store) => store.delete(audioKey));
  } catch {
    // localStorage below is still useful when IndexedDB is unavailable.
  }

  window.localStorage.removeItem(storageKey(audioKey));
}

function cloneHistorySnapshots(snapshots: HistorySnapshot[] | undefined) {
  return (snapshots ?? []).map((snapshot) => ({
    segments: snapshot.segments.map((segment) => ({
      ...segment,
      labels: normalizeSegmentLabels(segment.labels, segment)
    })),
    selectedSegmentId: snapshot.selectedSegmentId,
    selectedSegmentIds: [...snapshot.selectedSegmentIds],
    segmentDetailsOpen: snapshot.segmentDetailsOpen
  }));
}

export function createRestorableAnnotationState(
  state: RestorableAnnotationState,
  options?: { includeHistory?: boolean }
): RestorableAnnotationState {
  const restorable: RestorableAnnotationState = {
    metadata: state.metadata ? { ...state.metadata } : null,
    channels: state.channels.map((channel) => ({ ...channel })),
    currentMs: state.currentMs,
    speed: state.speed,
    playbackMode: state.playbackMode,
    muteNonSegment: state.muteNonSegment,
    loopRangeStartMs: state.loopRangeStartMs,
    loopRangeEndMs: state.loopRangeEndMs,
    visibleStartMs: state.visibleStartMs,
    visibleEndMs: state.visibleEndMs,
    trackStates: Object.fromEntries(
      Object.entries(state.trackStates).map(([channelId, trackState]) => [
        channelId,
        { ...trackState }
      ])
    ),
    segments: state.segments.map((segment) => ({
      ...segment,
      labels: normalizeSegmentLabels(segment.labels, segment)
    })),
    selectedSegmentId: state.selectedSegmentId,
    selectedSegmentIds: [...state.selectedSegmentIds],
    segmentDetailsOpen: state.segmentDetailsOpen,
    theme: state.theme
  };

  if (state.labelConfig) {
    restorable.labelConfig = state.labelConfig;
    restorable.labelConfigId = state.labelConfig.id;
    restorable.labelConfigSource = state.labelConfigSource;
  }

  if (options?.includeHistory) {
    restorable.history = cloneHistorySnapshots(state.history);
    restorable.future = cloneHistorySnapshots(state.future);
  }

  return restorable;
}
