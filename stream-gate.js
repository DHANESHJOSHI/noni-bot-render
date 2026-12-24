/**
 * stream-gate.js
 * Central stream-aware activity gate to keep Render bandwidth well under 5 GB/month.
 * Heavy engines (keepalive, clipper polling, audio listener, Kick WS, YouTube scraping)
 * run ONLY while YouTube or Kick is actively LIVE (+ brief post-stream grace).
 */

export const STREAM_ONLY_MODE = process.env.STREAM_ONLY_MODE !== "false";
export const ENABLE_CLIPPER = process.env.ENABLE_CLIPPER === "true";
export const ENABLE_AUDIO_LISTENER = process.env.ENABLE_AUDIO_LISTENER === "true";
export const QUIET_CHAT_MODE = process.env.QUIET_CHAT_MODE !== "false";
const POST_STREAM_GRACE_MS = Number(process.env.POST_STREAM_GRACE_MS || 15 * 60 * 1000);

const state = {
  youtubeLive: false,
  youtubeVideoId: null,
  kickLive: false,
  lastLiveEndedAt: 0,
  lastWokenAt: 0,
};

export function setYouTubeLiveState(isLive, videoId = null) {
  const wasLive = state.youtubeLive;
  state.youtubeLive = Boolean(isLive);
  if (isLive) {
    state.youtubeVideoId = videoId || state.youtubeVideoId;
    state.lastWokenAt = Date.now();
  } else {
    state.youtubeVideoId = null;
    if (wasLive) {
      state.lastLiveEndedAt = Date.now();
    }
  }
}

export function setKickLiveState(isLive) {
  const wasLive = state.kickLive;
  state.kickLive = Boolean(isLive);
  if (isLive) {
    state.lastWokenAt = Date.now();
  } else if (wasLive) {
    state.lastLiveEndedAt = Date.now();
  }
}

export function markManualWakeup() {
  state.lastWokenAt = Date.now();
}

export function isAnyStreamLive() {
  return state.youtubeLive || state.kickLive;
}

export function isInPostStreamGrace(graceMs = POST_STREAM_GRACE_MS) {
  if (!state.lastLiveEndedAt) return false;
  return Date.now() - state.lastLiveEndedAt < graceMs;
}

export function shouldKeepRenderAwake() {
  if (!STREAM_ONLY_MODE) return true;
  return isAnyStreamLive() || isInPostStreamGrace();
}

export function getStreamGateState() {
  return {
    streamOnlyMode: STREAM_ONLY_MODE,
    youtubeLive: state.youtubeLive,
    youtubeVideoId: state.youtubeVideoId,
    kickLive: state.kickLive,
    anyLive: isAnyStreamLive(),
    inPostStreamGrace: isInPostStreamGrace(),
    keepAwake: shouldKeepRenderAwake(),
    lastLiveEndedAt: state.lastLiveEndedAt || null,
    lastWokenAt: state.lastWokenAt || null,
  };
}
