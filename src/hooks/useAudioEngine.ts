"use client";

import { useCallback, useEffect, useRef } from "react";
import { createDefaultChannels } from "@/lib/channels";
import { normalizeImportedAnnotations } from "@/lib/import-export";
import { clampMs, secondsToMs } from "@/lib/time";
import { useAnnotationStore } from "@/store/annotation-store";
import type { AudioMetadata } from "@/types/annotations";

const DEMO_AUDIO_URL = "/assets/labelaudio-demo.mp3";
const DEMO_ANNOTATIONS_URL = "/assets/labelaudio-demo.annotations.json";
const DEMO_AUDIO_FILENAME = "labelaudio-demo.mp3";

type LoadedDemoAudio = {
  metadata: AudioMetadata;
  file: File;
};

function readAudioFile(
  file: File,
  onProgress: (progress: number) => void
): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        onProgress(event.loaded / event.total);
      }
    };
    reader.onerror = () => {
      reject(reader.error ?? new Error("Audio file read failed."));
    };
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(reader.result);
      } else {
        reject(new Error("Audio file read failed."));
      }
    };

    reader.readAsArrayBuffer(file);
  });
}

export function useAudioEngine(
  audioBuffer: AudioBuffer | null,
  setAudioBuffer: (buffer: AudioBuffer | null) => void
) {
  const contextRef = useRef<AudioContext | null>(null);
  const sourceRef = useRef<AudioBufferSourceNode | null>(null);
  const gainsRef = useRef<GainNode[]>([]);
  const rafRef = useRef<number | null>(null);
  const startedAtContextTimeRef = useRef(0);
  const startedAtMsRef = useRef(0);

  const metadata = useAnnotationStore((state) => state.metadata);
  const channels = useAnnotationStore((state) => state.channels);
  const trackStates = useAnnotationStore((state) => state.trackStates);
  const segments = useAnnotationStore((state) => state.segments);
  const speed = useAnnotationStore((state) => state.speed);
  const playbackMode = useAnnotationStore((state) => state.playbackMode);
  const muteNonSegment = useAnnotationStore((state) => state.muteNonSegment);
  const loopRangeStartMs = useAnnotationStore((state) => state.loopRangeStartMs);
  const loopRangeEndMs = useAnnotationStore((state) => state.loopRangeEndMs);
  const currentMs = useAnnotationStore((state) => state.currentMs);
  const isPlaying = useAnnotationStore((state) => state.isPlaying);
  const setAudioProject = useAnnotationStore((state) => state.setAudioProject);
  const setDecodeStatus = useAnnotationStore((state) => state.setDecodeStatus);
  const setCurrentMs = useAnnotationStore((state) => state.setCurrentMs);
  const setLoopRange = useAnnotationStore((state) => state.setLoopRange);
  const setPlaying = useAnnotationStore((state) => state.setPlaying);
  const restoreSavedState = useAnnotationStore((state) => state.restoreSavedState);

  const speedRef = useRef(speed);
  const playbackModeRef = useRef(playbackMode);
  const loopRangeStartMsRef = useRef(loopRangeStartMs);
  const loopRangeEndMsRef = useRef(loopRangeEndMs);
  const metadataRef = useRef(metadata);
  const trackStatesRef = useRef(trackStates);
  const segmentsRef = useRef(segments);
  const channelsRef = useRef(channels);
  const currentMsRef = useRef(currentMs);
  const muteNonSegmentRef = useRef(muteNonSegment);

  useEffect(() => {
    speedRef.current = speed;
  }, [speed]);

  useEffect(() => {
    playbackModeRef.current = playbackMode;
  }, [playbackMode]);

  useEffect(() => {
    loopRangeStartMsRef.current = loopRangeStartMs;
  }, [loopRangeStartMs]);

  useEffect(() => {
    loopRangeEndMsRef.current = loopRangeEndMs;
  }, [loopRangeEndMs]);

  useEffect(() => {
    metadataRef.current = metadata;
  }, [metadata]);

  useEffect(() => {
    trackStatesRef.current = trackStates;
  }, [trackStates]);

  useEffect(() => {
    segmentsRef.current = segments;
  }, [segments]);

  useEffect(() => {
    channelsRef.current = channels;
  }, [channels]);

  useEffect(() => {
    currentMsRef.current = currentMs;
  }, [currentMs]);

  useEffect(() => {
    muteNonSegmentRef.current = muteNonSegment;
  }, [muteNonSegment]);

  const ensureContext = useCallback(() => {
    if (!contextRef.current) {
      contextRef.current = new AudioContext();
    }

    return contextRef.current;
  }, []);

  const computeGain = useCallback((channelId: string, playbackMs: number) => {
    const states = trackStatesRef.current;
    const hasSolo = Object.values(states).some((state) => state.solo);
    const state = states[channelId];

    if (!state) {
      return 1;
    }

    if (state.muted) {
      return 0;
    }

    if (hasSolo && !state.solo) {
      return 0;
    }

    if (
      muteNonSegmentRef.current &&
      !segmentsRef.current.some(
        (segment) =>
          segment.channelId === channelId &&
          playbackMs >= segment.startMs &&
          playbackMs < segment.endMs
      )
    ) {
      return 0;
    }

    return Math.min(1.5, Math.max(0, state.volume ?? 1));
  }, []);

  const updateGains = useCallback((playbackMs = currentMsRef.current) => {
    gainsRef.current.forEach((gain, index) => {
      const channel = channelsRef.current[index];
      const value = channel ? computeGain(channel.id, playbackMs) : 1;
      gain.gain.setTargetAtTime(value, contextRef.current?.currentTime ?? 0, 0.01);
    });
  }, [computeGain]);

  useEffect(() => {
    updateGains();
  }, [trackStates, channels, segments, muteNonSegment, currentMs, updateGains]);

  const stopRaf = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const stopSource = useCallback(() => {
    const source = sourceRef.current;
    sourceRef.current = null;
    gainsRef.current = [];

    if (source) {
      source.onended = null;
      try {
        source.stop();
      } catch {
        // Source may already be stopped by the browser.
      }
      source.disconnect();
    }
  }, []);

  const getLoopRange = useCallback(() => {
    const duration = metadataRef.current?.durationMs ?? 0;
    if (duration <= 0) {
      return { startMs: 0, endMs: 0 };
    }

    const startMs = clampMs(
      Math.min(loopRangeStartMsRef.current, loopRangeEndMsRef.current),
      duration
    );
    const endMs = clampMs(
      Math.max(loopRangeStartMsRef.current, loopRangeEndMsRef.current),
      duration
    );

    if (endMs <= startMs) {
      return { startMs: 0, endMs: duration };
    }

    return { startMs, endMs };
  }, []);

  const getPlaybackMs = useCallback(() => {
    const context = contextRef.current;
    const duration = metadataRef.current?.durationMs ?? 0;
    if (!context || !sourceRef.current || duration <= 0) {
      return currentMsRef.current;
    }

    const elapsed =
      (context.currentTime - startedAtContextTimeRef.current) *
      1000 *
      speedRef.current;
    const raw = startedAtMsRef.current + elapsed;
    const loopRange = getLoopRange();

    if (playbackModeRef.current === "loop") {
      const loopLength = loopRange.endMs - loopRange.startMs;
      if (loopLength <= 0) {
        return clampMs(raw, duration);
      }

      const offset = ((raw - loopRange.startMs) % loopLength + loopLength) % loopLength;
      return Math.round(loopRange.startMs + offset);
    }

    return Math.min(clampMs(raw, duration), loopRange.endMs);
  }, [getLoopRange]);

  const startTicker = useCallback(() => {
    stopRaf();

    function tick() {
      const duration = metadataRef.current?.durationMs ?? 0;
      const nextMs = getPlaybackMs();
      const loopRange = getLoopRange();

      updateGains(nextMs);
      setCurrentMs(nextMs);
      currentMsRef.current = nextMs;

      if (
        playbackModeRef.current === "once" &&
        duration > 0 &&
        nextMs >= loopRange.endMs
      ) {
        setCurrentMs(loopRange.endMs);
        currentMsRef.current = loopRange.endMs;
        stopRaf();
        stopSource();
        setPlaying(false);
        return;
      }

      rafRef.current = requestAnimationFrame(tick);
    }

    rafRef.current = requestAnimationFrame(tick);
  }, [
    getLoopRange,
    getPlaybackMs,
    setCurrentMs,
    setPlaying,
    stopRaf,
    stopSource,
    updateGains
  ]);

  const startAt = useCallback(
    async (offsetMs: number) => {
      if (!audioBuffer) {
        return;
      }

      const context = ensureContext();
      if (context.state === "suspended") {
        await context.resume();
      }

      stopRaf();
      stopSource();

      const duration = metadataRef.current?.durationMs ?? 0;
      if (duration <= 0) {
        return;
      }

      let loopRange = getLoopRange();
      let requestedOffset = clampMs(offsetMs, duration);
      if (requestedOffset === loopRange.endMs && loopRange.endMs > loopRange.startMs) {
        requestedOffset = loopRange.startMs;
      } else if (
        requestedOffset < loopRange.startMs ||
        requestedOffset > loopRange.endMs
      ) {
        setLoopRange(0, duration);
        loopRangeStartMsRef.current = 0;
        loopRangeEndMsRef.current = duration;
        loopRange = { startMs: 0, endMs: duration };
      }
      const source = context.createBufferSource();
      source.buffer = audioBuffer;
      source.playbackRate.value = speedRef.current;
      source.loop = playbackModeRef.current === "loop";
      if (source.loop && loopRange.endMs > loopRange.startMs) {
        source.loopStart = loopRange.startMs / 1000;
        source.loopEnd = loopRange.endMs / 1000;
      }

      const splitter = context.createChannelSplitter(audioBuffer.numberOfChannels);
      const merger = context.createChannelMerger(audioBuffer.numberOfChannels);
      source.connect(splitter);

      gainsRef.current = [];
      for (let index = 0; index < audioBuffer.numberOfChannels; index += 1) {
        const gain = context.createGain();
        const channel = channelsRef.current[index];
        gain.gain.value = channel ? computeGain(channel.id, requestedOffset) : 1;
        splitter.connect(gain, index);
        gain.connect(merger, 0, index);
        gainsRef.current.push(gain);
      }

      merger.connect(context.destination);
      sourceRef.current = source;
      startedAtContextTimeRef.current = context.currentTime;

      startedAtMsRef.current = requestedOffset;
      setCurrentMs(requestedOffset);
      currentMsRef.current = requestedOffset;

      source.onended = () => {
        if (sourceRef.current !== source || playbackModeRef.current === "loop") {
          return;
        }

        stopRaf();
        sourceRef.current = null;
        gainsRef.current = [];
        setPlaying(false);
        const endMs = getLoopRange().endMs;
        setCurrentMs(endMs);
        currentMsRef.current = endMs;
      };

      source.start(0, startedAtMsRef.current / 1000);
      setPlaying(true);
      startTicker();
    },
    [
      audioBuffer,
      computeGain,
      ensureContext,
      getLoopRange,
      setCurrentMs,
      setLoopRange,
      setPlaying,
      startTicker,
      stopRaf,
      stopSource
    ]
  );

  const pause = useCallback(() => {
    const pausedAt = getPlaybackMs();
    stopRaf();
    stopSource();
    setCurrentMs(pausedAt);
    currentMsRef.current = pausedAt;
    setPlaying(false);
  }, [getPlaybackMs, setCurrentMs, setPlaying, stopRaf, stopSource]);

  const togglePlayback = useCallback(() => {
    if (!audioBuffer) {
      return;
    }

    if (sourceRef.current || isPlaying) {
      pause();
    } else {
      void startAt(currentMsRef.current);
    }
  }, [audioBuffer, isPlaying, pause, startAt]);

  const playFrom = useCallback(
    (ms: number) => {
      if (!audioBuffer) {
        return;
      }

      void startAt(ms);
    },
    [audioBuffer, startAt]
  );

  const seek = useCallback(
    (ms: number) => {
      const duration = metadataRef.current?.durationMs ?? 0;
      const nextMs = clampMs(ms, duration);
      const loopRange = getLoopRange();
      setCurrentMs(nextMs);
      currentMsRef.current = nextMs;

      if (sourceRef.current || isPlaying) {
        if (playbackModeRef.current === "once" && nextMs >= loopRange.endMs) {
          stopRaf();
          stopSource();
          setPlaying(false);
          return;
        }

        void startAt(nextMs);
      }
    },
    [getLoopRange, isPlaying, setCurrentMs, setPlaying, startAt, stopRaf, stopSource]
  );

  useEffect(() => {
    if (sourceRef.current) {
      const nextOffset = getPlaybackMs();
      void startAt(nextOffset);
    }
  }, [
    speed,
    playbackMode,
    loopRangeStartMs,
    loopRangeEndMs,
    getPlaybackMs,
    startAt
  ]);

  useEffect(
    () => () => {
      stopRaf();
      stopSource();
      void contextRef.current?.close();
      contextRef.current = null;
    },
    [stopRaf, stopSource]
  );

  const loadAudioFile = useCallback(
    async (file: File) => {
      setDecodeStatus("loading", undefined, 0, "Reading audio file");
      try {
        const context = ensureContext();
        const arrayBuffer = await readAudioFile(file, (progress) => {
          setDecodeStatus(
            "loading",
            undefined,
            Math.min(0.78, progress * 0.78),
            "Reading audio file"
          );
        });
        setDecodeStatus("loading", undefined, 0.84, "Decoding audio");
        const decoded = await context.decodeAudioData(arrayBuffer.slice(0));
        setDecodeStatus("loading", undefined, 0.96, "Preparing tracks");
        setAudioBuffer(decoded);

        const metadata = {
          filename: file.name,
          durationMs: secondsToMs(decoded.duration),
          sampleRate: decoded.sampleRate,
          channelCount: decoded.numberOfChannels
        };
        setAudioProject(metadata, createDefaultChannels(decoded.numberOfChannels));
        return metadata;
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Audio decoding failed.";
        setDecodeStatus("error", message, null, "Audio load failed");
        return null;
      }
    },
    [ensureContext, setAudioBuffer, setAudioProject, setDecodeStatus]
  );

  const loadDemoAudio = useCallback(async (): Promise<LoadedDemoAudio | null> => {
    setDecodeStatus("loading", undefined, 0, "Loading demo audio");
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => resolve());
      });
    });

    try {
      const context = ensureContext();

      const audioResponse = await fetch(DEMO_AUDIO_URL);
      if (!audioResponse.ok) {
        throw new Error(`Demo audio request failed (${audioResponse.status}).`);
      }

      setDecodeStatus("loading", undefined, 0.28, "Reading demo audio");
      const audioBlob = await audioResponse.blob();
      const audioFile = new File([audioBlob], DEMO_AUDIO_FILENAME, {
        type: audioBlob.type || "audio/mpeg"
      });

      setDecodeStatus("loading", undefined, 0.58, "Decoding demo audio");
      const decoded = await context.decodeAudioData(await audioBlob.arrayBuffer());
      setAudioBuffer(decoded);

      const metadata: AudioMetadata = {
        filename: DEMO_AUDIO_FILENAME,
        durationMs: secondsToMs(decoded.duration),
        sampleRate: decoded.sampleRate,
        channelCount: decoded.numberOfChannels
      };

      setDecodeStatus("loading", undefined, 0.82, "Loading demo annotations");
      const annotationResponse = await fetch(DEMO_ANNOTATIONS_URL);
      if (!annotationResponse.ok) {
        throw new Error(
          `Demo annotation request failed (${annotationResponse.status}).`
        );
      }

      const annotationPayload = await annotationResponse.json();
      const fallbackChannels = createDefaultChannels(decoded.numberOfChannels);
      const normalized = normalizeImportedAnnotations(
        annotationPayload,
        fallbackChannels
      );
      const channels = normalized.channels.length
        ? normalized.channels
        : fallbackChannels;

      setDecodeStatus("loading", undefined, 0.96, "Preparing demo project");
      restoreSavedState({
        metadata,
        channels,
        currentMs: 0,
        speed: 1,
        playbackMode: "once",
        muteNonSegment: false,
        loopRangeStartMs: 0,
        loopRangeEndMs: metadata.durationMs,
        visibleStartMs: 0,
        visibleEndMs: Math.min(60_000, metadata.durationMs),
        trackStates: {},
        segments: normalized.segments,
        selectedSegmentIds: [],
        segmentDetailsOpen: false,
        theme: useAnnotationStore.getState().theme,
        history: [],
        future: []
      });

      return { metadata, file: audioFile };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Demo audio loading failed.";
      setDecodeStatus("error", message, null, "Demo audio load failed");
      setAudioBuffer(null);
      return null;
    }
  }, [ensureContext, restoreSavedState, setAudioBuffer, setDecodeStatus]);

  return {
    loadAudioFile,
    loadDemoAudio,
    togglePlayback,
    playFrom,
    seek,
    pause,
    toStart: () => seek(0),
    toEnd: () => seek(metadataRef.current?.durationMs ?? 0)
  };
}
