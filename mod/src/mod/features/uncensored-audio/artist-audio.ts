import verified from "./verified-tracks.json";

export const ARTIST_AUDIO_SCHEME = "ymsync-archive";
export const ARTIST_AUDIO_ORIGIN = `${ARTIST_AUDIO_SCHEME}://artist`;
export const artistAudio = new Map(verified.flatMap(({ id, ...row }): [string, string][] => {
  const url = "archiveUrl" in row ? row.archiveUrl : undefined;
  return typeof url === "string" && /^https:\/\/drive\.usercontent\.google\.com\/download\?id=[A-Za-z0-9_-]+&export=download$/.test(url)
    ? [[id, url]] : [];
}));
