export function msToSeconds(ms: number): number {
  return ms / 1000;
}

export function secondsToMs(seconds: number): number {
  return Math.round(seconds * 1000);
}

export function clampMs(ms: number, durationMs: number): number {
  return Math.min(Math.max(0, Math.round(ms)), Math.max(0, durationMs));
}

export function formatTimecode(ms: number): string {
  const safeMs = Math.max(0, Math.round(ms));
  const hours = Math.floor(safeMs / 3_600_000);
  const minutes = Math.floor((safeMs % 3_600_000) / 60_000);
  const seconds = Math.floor((safeMs % 60_000) / 1000);
  const millis = safeMs % 1000;

  return `${hours.toString().padStart(2, "0")}:${minutes
    .toString()
    .padStart(2, "0")}:${seconds.toString().padStart(2, "0")}.${millis
    .toString()
    .padStart(3, "0")}`;
}

export function parseTimecode(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }

  const strict = /^(\d{1,2}):([0-5]?\d):([0-5]?\d)(?:\.(\d{1,3}))?$/;
  const compact = /^([0-5]?\d):([0-5]?\d)(?:\.(\d{1,3}))?$/;
  const secondsOnly = /^(\d+)(?:\.(\d{1,3}))?$/;

  const strictMatch = trimmed.match(strict);
  if (strictMatch) {
    const [, h, m, s, ms = "0"] = strictMatch;
    return (
      Number(h) * 3_600_000 +
      Number(m) * 60_000 +
      Number(s) * 1000 +
      Number(ms.padEnd(3, "0"))
    );
  }

  const compactMatch = trimmed.match(compact);
  if (compactMatch) {
    const [, m, s, ms = "0"] = compactMatch;
    return (
      Number(m) * 60_000 + Number(s) * 1000 + Number(ms.padEnd(3, "0"))
    );
  }

  const secondsMatch = trimmed.match(secondsOnly);
  if (secondsMatch) {
    const [, s, ms = "0"] = secondsMatch;
    return Number(s) * 1000 + Number(ms.padEnd(3, "0"));
  }

  return null;
}

export function chooseTickStep(rangeMs: number, widthPx: number): number {
  const targetTicks = Math.max(4, Math.floor(widthPx / 130));
  const rawStep = rangeMs / targetTicks;
  const steps = [
    10, 25, 50, 100, 250, 500, 1000, 2000, 5000, 10_000, 15_000, 30_000,
    60_000, 120_000, 300_000, 600_000
  ];

  return steps.find((step) => step >= rawStep) ?? steps[steps.length - 1];
}
