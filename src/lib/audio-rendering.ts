"use client";

import FFT from "fft.js";

const fftCache = new Map<number, FFT>();
const hannWindowCache = new Map<number, { values: Float32Array; sum: number }>();
const SPECTROGRAM_BACKGROUND = "#030712";
const SPECTROGRAM_OVERLAY = "rgba(3, 7, 18, 0.12)";
const SPECTROGRAM_FFT_SIZE = 256;
const SPECTROGRAM_MIN_FREQUENCY_HZ = 1;
const SPECTROGRAM_MAX_FREQUENCY_HZ = 20_000;
const SPECTROGRAM_GAIN_DB = 20;
const SPECTROGRAM_RANGE_DB = 80;

function getFft(size: number): FFT {
  const cached = fftCache.get(size);
  if (cached) {
    return cached;
  }

  const created = new FFT(size);
  fftCache.set(size, created);
  return created;
}

function getHannWindow(size: number) {
  const cached = hannWindowCache.get(size);
  if (cached) {
    return cached;
  }

  const values = new Float32Array(size);
  let sum = 0;
  for (let i = 0; i < size; i += 1) {
    const value = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1));
    values[i] = value;
    sum += value;
  }

  const created = { values, sum };
  hannWindowCache.set(size, created);
  return created;
}

function hzToMel(hz: number) {
  return 2595 * Math.log10(1 + hz / 700);
}

function melToHz(mel: number) {
  return 700 * (10 ** (mel / 2595) - 1);
}

function setCanvasSize(canvas: HTMLCanvasElement) {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.max(1, window.devicePixelRatio || 1);
  const width = Math.max(1, Math.floor(rect.width));
  const height = Math.max(1, Math.floor(rect.height));

  if (canvas.width !== Math.floor(width * dpr)) {
    canvas.width = Math.floor(width * dpr);
  }

  if (canvas.height !== Math.floor(height * dpr)) {
    canvas.height = Math.floor(height * dpr);
  }

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return null;
  }

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, width, height };
}

function getThemeColors(theme: "light" | "dark") {
  if (theme === "dark") {
    return {
      background: "oklch(0.13 0.008 270)",
      grid: "oklch(0.22 0.012 270)",
      waveform: "oklch(0.72 0.17 170)",
      waveformFill: "oklch(0.72 0.17 170 / 0.14)",
      zero: "oklch(0.28 0.01 270)",
      spectrogramBase: SPECTROGRAM_BACKGROUND
    };
  }

  return {
    background: "oklch(0.98 0.005 270)",
    grid: "oklch(0.88 0.01 270)",
    waveform: "oklch(0.55 0.18 170)",
    waveformFill: "oklch(0.55 0.18 170 / 0.1)",
    zero: "oklch(0.78 0.01 270)",
    spectrogramBase: SPECTROGRAM_BACKGROUND
  };
}

function colorRamp(intensity: number) {
  const t = Math.min(1, Math.max(0, intensity));
  const stops = [
    [0, 3, 7, 18],
    [0.25, 12, 33, 126],
    [0.5, 190, 24, 140],
    [0.75, 245, 126, 32],
    [1, 255, 255, 255]
  ] as const;

  for (let i = 1; i < stops.length; i += 1) {
    const previous = stops[i - 1];
    const next = stops[i];
    if (t <= next[0]) {
      const localT = (t - previous[0]) / (next[0] - previous[0]);
      return [
        Math.round(previous[1] + (next[1] - previous[1]) * localT),
        Math.round(previous[2] + (next[2] - previous[2]) * localT),
        Math.round(previous[3] + (next[3] - previous[3]) * localT),
        255
      ];
    }
  }

  return [255, 255, 255, 255];
}

function drawWaveform(
  ctx: CanvasRenderingContext2D,
  data: Float32Array,
  sampleRate: number,
  startMs: number,
  endMs: number,
  top: number,
  height: number,
  width: number,
  theme: "light" | "dark"
) {
  const colors = getThemeColors(theme);
  const startSample = Math.max(0, Math.floor((startMs / 1000) * sampleRate));
  const endSample = Math.min(
    data.length - 1,
    Math.ceil((endMs / 1000) * sampleRate)
  );
  const samplesPerPixel = Math.max(1, (endSample - startSample) / width);
  const mid = top + height / 2;

  ctx.fillStyle = colors.background;
  ctx.fillRect(0, top, width, height);

  ctx.strokeStyle = colors.grid;
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i += 1) {
    const y = top + (height / 4) * i;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }

  ctx.strokeStyle = colors.zero;
  ctx.beginPath();
  ctx.moveTo(0, mid);
  ctx.lineTo(width, mid);
  ctx.stroke();

  ctx.fillStyle = colors.waveformFill;
  ctx.strokeStyle = colors.waveform;
  ctx.lineWidth = 1;
  ctx.beginPath();

  for (let x = 0; x < width; x += 1) {
    const sampleStart = Math.floor(startSample + x * samplesPerPixel);
    const sampleEnd = Math.min(
      endSample,
      Math.floor(startSample + (x + 1) * samplesPerPixel)
    );
    let min = 1;
    let max = -1;

    for (let sample = sampleStart; sample <= sampleEnd; sample += 1) {
      const value = data[sample] ?? 0;
      if (value < min) min = value;
      if (value > max) max = value;
    }

    const y1 = mid - max * (height * 0.43);
    const y2 = mid - min * (height * 0.43);
    ctx.moveTo(x + 0.5, y1);
    ctx.lineTo(x + 0.5, y2);
  }

  ctx.stroke();
}

function drawSpectrogram(
  ctx: CanvasRenderingContext2D,
  data: Float32Array,
  sampleRate: number,
  startMs: number,
  endMs: number,
  top: number,
  height: number,
  width: number
) {
  ctx.fillStyle = SPECTROGRAM_BACKGROUND;
  ctx.fillRect(0, top, width, height);

  const fftSize = SPECTROGRAM_FFT_SIZE;
  const columns = Math.max(80, Math.min(420, Math.floor(width / 2)));
  const fft = getFft(fftSize);
  const hannWindow = getHannWindow(fftSize);
  const output = fft.createComplexArray();
  const input = new Float32Array(fftSize);
  const imageData = new ImageData(columns, height);
  const rangeMs = Math.max(1, endMs - startMs);
  const halfWindow = Math.floor(fftSize / 2);
  const maxBin = fftSize / 2 - 1;
  const binHz = sampleRate / fftSize;
  const maxFrequency = Math.min(SPECTROGRAM_MAX_FREQUENCY_HZ, sampleRate / 2);
  const minFrequency = Math.min(SPECTROGRAM_MIN_FREQUENCY_HZ, maxFrequency);
  const minMel = hzToMel(minFrequency);
  const maxMel = hzToMel(maxFrequency);
  const rowBins = new Float32Array(height);

  for (let y = 0; y < height; y += 1) {
    const normalizedY = 1 - y / Math.max(1, height - 1);
    const frequency = melToHz(minMel + normalizedY * (maxMel - minMel));
    rowBins[y] = Math.max(1, Math.min(maxBin, frequency / binHz));
  }

  for (let column = 0; column < columns; column += 1) {
    const timeMs = startMs + (column / Math.max(1, columns - 1)) * rangeMs;
    const centerSample = Math.floor((timeMs / 1000) * sampleRate);

    for (let i = 0; i < fftSize; i += 1) {
      const sample = centerSample - halfWindow + i;
      const value = sample >= 0 && sample < data.length ? data[sample] : 0;
      input[i] = value * hannWindow.values[i];
    }

    fft.realTransform(output, input);
    fft.completeSpectrum(output);

    for (let y = 0; y < height; y += 1) {
      const bin = rowBins[y];
      const lowerBin = Math.floor(bin);
      const upperBin = Math.min(maxBin, lowerBin + 1);
      const mix = bin - lowerBin;
      const lowerReal = output[lowerBin * 2] ?? 0;
      const lowerImaginary = output[lowerBin * 2 + 1] ?? 0;
      const upperReal = output[upperBin * 2] ?? 0;
      const upperImaginary = output[upperBin * 2 + 1] ?? 0;
      const lowerMagnitude = Math.sqrt(
        lowerReal * lowerReal + lowerImaginary * lowerImaginary
      );
      const upperMagnitude = Math.sqrt(
        upperReal * upperReal + upperImaginary * upperImaginary
      );
      const magnitude =
        ((lowerMagnitude + (upperMagnitude - lowerMagnitude) * mix) * 2) /
        hannWindow.sum;
      const db = 20 * Math.log10(magnitude + 1e-6);
      const intensity = Math.max(
        0,
        Math.min(
          1,
          (db + SPECTROGRAM_GAIN_DB + SPECTROGRAM_RANGE_DB) / SPECTROGRAM_RANGE_DB
        )
      );
      const [r, g, b, a] = colorRamp(intensity);
      const offset = (y * columns + column) * 4;
      imageData.data[offset] = r;
      imageData.data[offset + 1] = g;
      imageData.data[offset + 2] = b;
      imageData.data[offset + 3] = a;
    }
  }

  const offscreen = document.createElement("canvas");
  offscreen.width = columns;
  offscreen.height = height;
  const offscreenCtx = offscreen.getContext("2d");
  if (offscreenCtx) {
    offscreenCtx.putImageData(imageData, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(offscreen, 0, top, width, height);
  }

  ctx.fillStyle = SPECTROGRAM_OVERLAY;
  ctx.fillRect(0, top, width, height);
}

export function drawTrackCanvas(
  canvas: HTMLCanvasElement,
  data: Float32Array | null,
  sampleRate: number,
  startMs: number,
  endMs: number,
  theme: "light" | "dark",
  showSpectrogram = true,
  showTranscript = true
) {
  const prepared = setCanvasSize(canvas);
  if (!prepared) {
    return;
  }

  const { ctx, width, height } = prepared;
  const colors = getThemeColors(theme);

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = colors.background;
  ctx.fillRect(0, 0, width, height);

  if (!data) {
    ctx.fillStyle = theme === "dark" ? "#94a3b8" : "#64748b";
    ctx.font = "13px ui-sans-serif, system-ui, sans-serif";
    ctx.fillText("Load a multi-channel audio file to render waveform.", 18, 42);
    return;
  }

  const transcriptHeight = showTranscript ? 29 : 0;
  const separatorHeight = showSpectrogram ? 1 : 0;
  const contentHeight = Math.max(80, height - transcriptHeight - separatorHeight);
  const waveformHeight = showSpectrogram
    ? Math.max(40, Math.floor(contentHeight / 2))
    : Math.max(40, height - transcriptHeight);
  const spectrogramTop = waveformHeight + transcriptHeight + 1;
  const spectrogramHeight = Math.max(40, height - spectrogramTop);

  drawWaveform(
    ctx,
    data,
    sampleRate,
    startMs,
    endMs,
    0,
    waveformHeight,
    width,
    theme
  );
  if (!showSpectrogram) {
    return;
  }

  drawSpectrogram(
    ctx,
    data,
    sampleRate,
    startMs,
    endMs,
    spectrogramTop,
    spectrogramHeight,
    width
  );
}

export function drawMiniWaveform(
  canvas: HTMLCanvasElement,
  buffer: AudioBuffer | null,
  theme: "light" | "dark"
) {
  const prepared = setCanvasSize(canvas);
  if (!prepared) {
    return;
  }

  const { ctx, width, height } = prepared;
  const colors = getThemeColors(theme);
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = theme === "dark" ? "oklch(0.125 0.008 270)" : "oklch(0.95 0.008 270)";
  ctx.fillRect(0, 0, width, height);

  if (!buffer) {
    ctx.fillStyle = theme === "dark" ? "oklch(0.52 0.012 270)" : "oklch(0.5 0.015 270)";
    ctx.font = "12px ui-sans-serif, system-ui, sans-serif";
    ctx.fillText("Whole-clip overview appears here.", 14, height / 2);
    return;
  }

  const channels = Math.min(buffer.numberOfChannels, 4);
  const laneHeight = height / channels;
  for (let channel = 0; channel < channels; channel += 1) {
    const data = buffer.getChannelData(channel);
    const top = channel * laneHeight;
    drawWaveform(
      ctx,
      data,
      buffer.sampleRate,
      0,
      Math.round(buffer.duration * 1000),
      top,
      laneHeight,
      width,
      theme
    );
  }

  ctx.strokeStyle = colors.grid;
  ctx.strokeRect(0.5, 0.5, width - 1, height - 1);
}
