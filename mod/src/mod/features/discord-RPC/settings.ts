import type { LocalMusicObservation } from "../yandex-sync/sonata";

export const DISCORD_SETTINGS = {
  enabled: "discordRPC/enabled",
  showTrackButton: "discordRPC/showTrackButton",
  showModButton: "discordRPC/showModButton",
  statusDisplay: "discordRPC/statusDisplay",
};

export type StatusDisplay = "app" | "track" | "artist";

export function statusDisplay(value: unknown): StatusDisplay {
  return value === "track" || value === "artist" ? value : "app";
}

export type DiscordPlayerState = {
  enabled: boolean;
  showTrackButton: boolean;
  showModButton: boolean;
  statusDisplay: StatusDisplay;
  data: LocalMusicObservation | null;
};
