import type { ChannelMetadata, TrackUiState } from "@/types/annotations";

export function createDefaultChannels(count: number): ChannelMetadata[] {
  return Array.from({ length: Math.max(1, count) }, (_, index) => ({
    id: `ch_${index + 1}`,
    index,
    name: `Speaker ${index + 1}`
  }));
}

export function createDefaultTrackStates(
  channels: ChannelMetadata[]
): Record<string, TrackUiState> {
  return Object.fromEntries(
    channels.map((channel) => [
      channel.id,
      {
        muted: false,
        solo: false,
        collapsed: false,
        fullHeight: false,
        transcriptVisible: true,
        spectrogramVisible: false,
        volume: 1
      }
    ])
  );
}
