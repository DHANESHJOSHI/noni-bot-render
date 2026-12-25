/**
 * live-chat.js
 * 24/7 Real-Time Zero-Quota YouTube Live Chat Engine for Noni (@FLUID_X_Noni).
 * Hosted 24/7 on Render in Node.js.
 *
 * Architecture:
 * 1. Listening: Real-time event-driven streaming via YouTube Innertube (youtube-chat).
 *    - Uses 0 YouTube Data API quota units!
 *    - Instant sub-second event delivery (no 60s cron delay, no polling lag).
 * 2. Discovery: Auto-detects when Fluid's channel (UCwUJJWGC5M1BujJPIuwcNXQ) goes live.
 * 3. Replying: Uses verified OAuth 2.0 (liveChatMessages.insert) as @FLUID_X_Noni.
 *    - 50 quota units per reply. Daily quota (10,000 units) allows ~200 replies/day.
 * 4. Engagement: Enforces AI conversation hooks, playful banter, and active 90s context.
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import axios from "axios";
import { LiveChat } from "youtube-chat";
import {
  startStreamAudioListener,
  stopStreamAudioListener,
  isAudioListenerActive,
} from "./stream-audio-listener.js";
import { generateNoniReply, getDynamicTopicChangeReply, detectSelfPromoWithAI } from "./ai-engine.js";
import {
  recordViewerActivity,
  formatViewerIntelligencePrompt,
  startPredictionBet,
  processBetVote,
  resolvePredictionBet,
  cancelPredictionBet,
  activePredictionBet,
  isBetCommand,
  isBetResolveWinCommand,
  isBetResolveLossCommand,
  isPointsCommand,
  isLeaderboardCommand,
  getUserPointsSummary,
  getTopLeaderboardSummary,
  getViewerProfile,
  setViewerGender,
  getViewerIntel,
  getSquadRankTitle,
  startGiveaway,
  stopGiveaway,
  enterGiveaway,
  getGiveawayTicketSummary,
  getGiveawayStatusSummary,
  getGiveawayStats,
  pickGiveawayWinner,
} from "./stream-memory-game.js";
import {
  getPlayerMatchHistory,
  saveValorantClipsToMongoDB,
} from "./valorant-matches.js";
import {
  findUserByYouTubeHandle,
  markSongAskedOnStream,
} from "./user-playlist-db.js";
import { recentKickChatMessages } from "./kick-chat.js";
import {
  setYouTubeLiveState,
  STREAM_ONLY_MODE,
  ENABLE_CLIPPER,
  ENABLE_AUDIO_LISTENER,
  QUIET_CHAT_MODE,
} from "./stream-gate.js";

const YT_CONSENT_COOKIE =
  process.env.YOUTUBE_CONSENT_COOKIE ||
  "SOCS=CAESEwgDEgk0ODE3Nzk3MjQaAmVuIAEaBgiA_LyaBg; CONSENT=YES+cb.20230531-04-p0.en+FX+908";

function getYouTubeHeaders() {
  return {
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    "Accept-Language": "en-US,en;q=0.9",
    Cookie: YT_CONSENT_COOKIE,
  };
}

// Set desktop Chrome user-agent + consent cookie for Innertube reliability on cloud IPs
axios.defaults.headers.common["User-Agent"] =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
axios.defaults.headers.common["Accept-Language"] = "en-US,en;q=0.9";
axios.defaults.headers.common["Cookie"] = YT_CONSENT_COOKIE;

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const FLUID_CHANNEL_ID = process.env.YOUTUBE_CHANNEL_ID || "UCwUJJWGC5M1BujJPIuwcNXQ";
const NONI_CHANNEL_ID = "UC49z1QBHC-2Ij3tNr1EEbIA";
const WORKER_BASE =
  process.env.WORKER_BASE_URL && !process.env.WORKER_BASE_URL.includes("workers.dev")
    ? process.env.WORKER_BASE_URL.replace(/\/+$/, "")
    : "https://discord-music.techwithjoshi.in";
const ADMIN_SECRET =
  process.env.ADMIN_SECRET ||
  "";

let tokens = null;
let activeLiveChatInstance = null;
let currentChatId = null;
let currentVideoId = null;
let lastStreamSessionVideoId = null;
let isConnecting = false;
let streamConnectedTime = 0;
let actualStreamStartTime = 0;
let lastPostTime = 0;
let dailyReplyCount = 0;
let lastQuotaResetDay = new Date().getUTCDate();
let reconnectTimeout = null;
let bannerInterval = null;
let lastWelcomeTime = 0;
let lastConnectError = null;
let lastConnectAttemptAt = 0;
let lastConnectedAt = 0;
let lastTokenError = null;
let cachedUploadsPlaylistId = null;
let apiChatPollTimer = null;
let apiChatNextPageToken = null;
let activeChatTransport = null;
let isChatCatchup = true;
const announcedLiveIntroVideos = new Set();

// Dynamic Like Goal Tracking (prestige milestones: 100 -> 250 -> 500 -> 1000 -> 2000 -> 3000)
let currentLikes = 0;
let currentLikeGoal = 100;
let lastAnnouncedLikeMilestone = 0;
let likeCheckInterval = null;

// 15-Minute Hydration Water Reminder for Fluid
let waterReminderInterval = null;

// Real-Time YouTube Broadcast Status (Live Now vs Scheduled Upcoming)
export let currentStreamStatus = {
  isLiveNow: false,
  isUpcoming: false,
  scheduledStartTime: null,
  title: "Fluid Stream",
};

const LIKE_SHARE_BANNER = "🔥 Dosto stream ko like zaroor kar dena aur bell icon 🔔 All pe set kar lo! Next like goal ke liye like button dabao! 🚀💖";

const SOCIAL_BANNERS = [
  "🔥 Public! Stream me maza aa raha hai toh sabhi log milkar LIKE button daba do! Next goal jaldi complete karte hain! 🚀💖",
  "🎮 𝒥𝑜𝒾𝓃 𝓂𝓎 𝒟𝒾𝓈𝒸𝑜𝓇𝒹 : - https://discord.gg/AUHNnxpgRk 🔥 Sabhi log join kar lo! Aur YouTube account Discord se zaroor connect kar lena (Settings ➔ Connections)! 💖",
  "📸 Daily stories, behind-the-scenes aur gaming updates ke liye follow kar lo: https://www.instagram.com/fluidislive aur stream link dosto ko share karo! 🎒🔥",
  "🟢 Fluid Kick par bhi live stream karta hai! https://kick.com/fluidislive par bhi follow kar lo chill & exclusive gameplay ke liye! ✨🎮",
];

const COMMANDS_BANNER =
  "🤖 Commands try karo! !points (score dekho), !enter (giveaway), !rules (rules), !likes (likes), !commands (sabhi commands)! ✨🎮";

const COOKIE_BANNER =
  "If you're enjoying here, don't forget to subscribe and drop a like for a cookie guyss ❤️🍪";

let bannerRotationIndex = 0;

const WELCOME_TEMPLATES = [
  (user) => `@${user} 🌸 Swagat hai aapka Fluid ki stream pe! Commands ke liye !commands, score ke liye !points aur Discord: https://discord.gg/AUHNnxpgRk 💖`,
  (user) => `@${user} 👋 Welcome to the squad! Acha laga aapko dekh kar — Giveaway ke liye !enter aur rules ke liye !rules likho! ✨🎮`,
  (user) => `@${user} 🔥 Hey dost, welcome! Chat me active raho — !points se score dekho aur !commands likh kar mere saare features try karo! 🚀💖`,
  (user) => `@${user} 🌸 Aao aao welcome hai! Stream enjoy karo aur Discord join karo: https://discord.gg/AUHNnxpgRk | Commands: !commands ✨🎯`,
];

const processedMessageIds = new Set();
const seenChatters = new Set();
const activeConversations = new Map(); // username -> timestamp
const userLastReplyCooldown = new Map(); // username -> timestamp (prevents rapid repeat replies to same chatter)
const recentPostedReplies = []; // Array of { text: string, ts: number } (anti-duplicate ring buffer)
const recentChatMessages = []; // Recent message buffer for moderation deletion lookup (FIFO, max 200)
const announcedScheduledStreams = new Set(); // Set of videoId to prevent repeating schedule alert on reconnects
const recentChatterReplies = new Map(); // username -> timestamp (hard gatekeeper: blocks multiple replies to same user within 5s)
const inFlightChatters = new Set(); // username -> true (mutex preventing concurrent reply generation for same user)
const repliedMessageIds = new Set(); // chatItem.id -> true (strict deduplication of processed message IDs)
const recentUserMessageHashes = new Map(); // "user:text" -> timestamp (blocks duplicate repeated prompts within 20s)
let postChatPromiseQueue = Promise.resolve(); // Strictly serializes outbound live chat messages to prevent race-condition duplicates

// ─── YouTube Said Bye Mute Tracker ──────────────────────────────────────────
// Tracks YouTube users who said bye and must NOT be spoken to until they explicitly mention Noni
const YT_SAID_BYE_CACHE_FILE = path.join(__dirname, "youtube_said_bye_cache.json");

function loadYtSaidByeUsers() {
  try {
    if (fs.existsSync(YT_SAID_BYE_CACHE_FILE)) {
      const data = JSON.parse(fs.readFileSync(YT_SAID_BYE_CACHE_FILE, "utf-8"));
      if (Array.isArray(data)) return new Set(data);
    }
  } catch (e) {
    console.error("[LiveChat] Failed to load youtube_said_bye_cache:", e.message);
  }
  return new Set();
}

function saveYtSaidByeUsers(set) {
  try {
    fs.writeFileSync(YT_SAID_BYE_CACHE_FILE, JSON.stringify([...set], null, 2), "utf-8");
  } catch (e) {
    console.error("[LiveChat] Failed to save youtube_said_bye_cache:", e.message);
  }
}

const ytSaidByeUsers = loadYtSaidByeUsers();

function scheduleReconnect(delay = 30000) {
  if (reconnectTimeout) clearTimeout(reconnectTimeout);
  reconnectTimeout = setTimeout(() => {
    reconnectTimeout = null;
    connectLiveStream();
  }, delay);
}

export function loadTokens() {
  if (process.env.YOUTUBE_TOKENS_JSON) {
    try {
      tokens = JSON.parse(process.env.YOUTUBE_TOKENS_JSON);
      return;
    } catch (_) {}
  }
  const tokenFile = path.join(__dirname, "youtube_tokens.json");
  if (fs.existsSync(tokenFile)) {
    try {
      tokens = JSON.parse(fs.readFileSync(tokenFile, "utf-8"));
    } catch (e) {
      console.error("[LiveChat] Failed to parse youtube_tokens.json:", e.message);
    }
  }
}

export function reloadTokens(newTokens) {
  tokens = newTokens;
  if (tokens) {
    console.log("[LiveChat] 🔄 Tokens reloaded in-memory!");
    connectLiveStream();
  }
}


async function getAccessToken() {
  if (!tokens) loadTokens();
  if (!tokens || !tokens.refresh_token) {
    lastTokenError = "Missing YouTube OAuth tokens (set YOUTUBE_TOKENS_JSON or youtube_tokens.json)";
    return null;
  }

  // If token is still valid (5-minute buffer)
  if (tokens.access_token && tokens.expires_at && Date.now() < tokens.expires_at - 300000) {
    lastTokenError = null;
    return tokens.access_token;
  }

  try {
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: tokens.client_id,
        client_secret: tokens.client_secret,
        refresh_token: tokens.refresh_token,
        grant_type: "refresh_token",
      }),
    });
    const data = await res.json();
    if (data.access_token) {
      tokens.access_token = data.access_token;
      tokens.expires_at = Date.now() + (data.expires_in || 3600) * 1000;
      lastTokenError = null;
      try {
        fs.writeFileSync(path.join(__dirname, "youtube_tokens.json"), JSON.stringify(tokens, null, 2));
      } catch (_) {}
      return data.access_token;
    }
    lastTokenError = data.error_description || data.error || "OAuth token refresh failed";
    console.error("[LiveChat] Token refresh rejected:", lastTokenError);
  } catch (err) {
    lastTokenError = err.message;
    console.error("[LiveChat] Token refresh error:", err.message);
  }
  return tokens.access_token || null;
}

/**
 * Fetches the activeLiveChatId for a videoId (costs only 1 quota unit once per stream).
 */
async function fetchActiveLiveChatId(videoId) {
  const accessToken = await getAccessToken();
  if (!accessToken) {
    console.warn(`[LiveChat] ⚠️ Cannot fetch activeLiveChatId for ${videoId}: ${lastTokenError || "no access token"}`);
    return null;
  }

  try {
    const res = await fetch(
      `https://www.googleapis.com/youtube/v3/videos?part=liveStreamingDetails,snippet&id=${videoId}`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    const data = await res.json();
    if (!res.ok) {
      lastTokenError = data?.error?.message || `YouTube videos API HTTP ${res.status}`;
      console.error("[LiveChat] fetchActiveLiveChatId API error:", lastTokenError);
      return null;
    }
    const item = data.items?.[0];
    if (item?.liveStreamingDetails?.actualStartTime) {
      actualStreamStartTime = new Date(item.liveStreamingDetails.actualStartTime).getTime();
      console.log(`[LiveChat] ⏱️ Stream actual start time recorded: ${new Date(actualStreamStartTime).toLocaleTimeString()}`);
    }
    const chatId = item?.liveStreamingDetails?.activeLiveChatId || null;
    if (!chatId) {
      console.warn(`[LiveChat] ⚠️ Video ${videoId} returned no activeLiveChatId (liveBroadcastContent=${item?.snippet?.liveBroadcastContent || "unknown"})`);
    }
    return chatId;
  } catch (err) {
    console.error("[LiveChat] fetchActiveLiveChatId error:", err.message);
    return null;
  }
}

export function getStreamUptimeFormatted() {
  const start = actualStreamStartTime || streamConnectedTime;
  if (!start) return "Stream abhi shuru hui hai! 🌸✨";
  const diff = Math.max(0, Date.now() - start);
  const totalMinutes = Math.floor(diff / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  if (hours > 0) {
    return `${hours} ghanta ${minutes} minute`;
  }
  return `${minutes} minute`;
}

export function isAskingUptime(text) {
  return /\b(?:kitna\s+time|kitni\s+der|stream\s+time|uptime|kab\s+se\s+live|kitne\s+ghante|kitne\s+baje\s+start|stream\s+start\s+kare)\b/i.test(text);
}

export function isAskingLikes(text) {
  if (!text) return false;
  return /^(?:!likes?|!target|!likegoal)\b/i.test(text) ||
    /\b(?:kitne\s+likes?|like\s+target|like\s+goal|target\s+kya\s+hai|likes?\s+kitne|kitne\s+baki|like\s+count)\b/i.test(text);
}

export function isClipVoiceCommand(text) {
  if (!text) return false;
  return /\b(?:clip\s*(?:that|this|karo|kar|it|banao|de|lo|do)|ye\s*clip|isko\s*clip|clip\s*nikalo)\b/i.test(text);
}

// ─── 🗺️ Stream Timeline Mapping & YouTube Chapters Generator ────────────────
export let streamTimelineMoments = [];
let recentLaughMessages = []; // { timestamp, author }
let lastLaughClipTime = 0;

export function formatSecondsToTimestamp(totalSec) {
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = Math.floor(totalSec % 60);
  const hh = h > 0 ? (h < 10 ? `0${h}:` : `${h}:`) : "";
  const mm = m < 10 ? `0${m}` : `${m}`;
  const ss = s < 10 ? `0${s}` : `${s}`;
  return `${hh}${mm}:${ss}`;
}

export function recordTimelineMoment(offsetSec, label, type = "event") {
  const timeFormatted = formatSecondsToTimestamp(offsetSec);
  // Avoid duplicate labels within 30s
  const isDuplicate = streamTimelineMoments.some(
    (m) => Math.abs(m.offsetSec - offsetSec) < 30 && m.label.toLowerCase() === label.toLowerCase()
  );
  if (isDuplicate) return;

  streamTimelineMoments.push({
    offsetSec,
    timeFormatted,
    label,
    type,
    recordedAt: Date.now(),
  });
  console.log(`[StreamTimeline] 📍 Recorded moment at ${timeFormatted}: "${label}"`);
}

/**
 * Posts YouTube Video Chapters / Timestamps as a top-level comment on Fluid's video after stream ends.
 */
export async function postStreamTimelineComment(videoId, moments) {
  if (!videoId || !moments || moments.length === 0) return;
  const accessToken = await getAccessToken();
  if (!accessToken) {
    console.warn("[PostStream] Cannot post timeline comment: No YouTube access token");
    return;
  }

  // Ensure initial 00:00 timestamp exists for valid YouTube video chapters
  const sorted = [...moments].sort((a, b) => a.offsetSec - b.offsetSec);
  if (!sorted.some((m) => m.offsetSec === 0)) {
    sorted.unshift({ offsetSec: 0, timeFormatted: "00:00", label: "Stream Start 🌸" });
  }

  let commentBody = "🌸 FLUID IS LIVE — COMPLETE STREAM TIMESTAMPS & CHAPTERS 🗺️✨\n\n";
  for (const m of sorted) {
    commentBody += `${m.timeFormatted} - ${m.label}\n`;
  }
  commentBody += "\n🤖 Automatically mapped, tracked & clipped in real-time by Noni AI Companion 💖\n🔥 Like & Share if you enjoyed the stream!";

  try {
    const res = await fetch("https://www.googleapis.com/youtube/v3/commentThreads?part=snippet", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        snippet: {
          videoId: videoId,
          topLevelComment: {
            snippet: {
              textOriginal: commentBody,
            },
          },
        },
      }),
    });

    if (res.ok) {
      console.log(`[PostStream] 📝 Successfully posted stream chapters comment on video ${videoId}!`);
    } else {
      const errData = await res.text();
      console.error(`[PostStream] Failed to post comment on video ${videoId}:`, res.status, errData);
    }
  } catch (err) {
    console.error("[PostStream] Error posting timeline comment:", err.message);
  }
}

export async function triggerRealtimeClip({
  videoId,
  streamTitle,
  clipTitle,
  userTitle,
  clippedBy,
  platform = "chat-radar",
}) {
  const vid = videoId || currentVideoId;
  if (!vid) {
    console.warn("[LiveClip] Cannot create clip: No active videoId.");
    return null;
  }

  const start = actualStreamStartTime || streamConnectedTime || Date.now();
  const currentSec = Math.max(30, Math.floor((Date.now() - start) / 1000));
  const startSec = Math.max(0, currentSec - 45);
  const endSec = currentSec + 15;

  const title = (userTitle || clipTitle || "Fluid Stream Highlight Moment").trim();

  try {
    const res = await fetch(`${WORKER_BASE}/api/clips`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${ADMIN_SECRET}`,
      },
      body: JSON.stringify({
        videoId: vid,
        streamTitle: streamTitle || currentStreamStatus?.title || "Fluid Live Stream",
        clipTitle: title,
        startSeconds: startSec,
        endSeconds: endSec,
        timestampSeconds: currentSec,
        clippedBy: clippedBy || "Stream Viewer",
        creatorName: "FLUID",
        platform,
      }),
    });

    if (!res.ok) {
      const errTxt = await res.text();
      console.error("[LiveClip] Worker error:", res.status, errTxt);
      return null;
    }

    const data = await res.json();
    if (data.success && data.clip?.id) {
      console.log(`[LiveClip] 🎯 Clip created successfully: ${data.clip.id} ("${title}")`);
      // Trigger background MP4 renderer & Discord drop
      fetch("https://noni-discord-bot.onrender.com/api/render-clip", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clipId: data.clip.id }),
      }).catch(() => {});

      return data.clip;
    }
  } catch (err) {
    console.error("[LiveClip] Exception creating clip:", err.message);
  }
  return null;
}

let valorantRadarInterval = null;
let lastKnownMatchId = null;

export function startValorantMatchLiveRadar(videoId) {
  if (valorantRadarInterval) {
    clearInterval(valorantRadarInterval);
    valorantRadarInterval = null;
  }

  console.log(`[ValorantLiveRadar] 🎯 Starting real-time Valorant match radar for stream: ${videoId}...`);

  valorantRadarInterval = setInterval(async () => {
    try {
      if (!currentVideoId) return;

      const matches = await getPlayerMatchHistory("FLUID", "Live", "ap");
      if (!Array.isArray(matches) || matches.length === 0) return;

      const latest = matches[0];
      if (!latest || !latest.matchId) return;

      if (lastKnownMatchId === latest.matchId) return;

      const streamStart = actualStreamStartTime || streamConnectedTime;
      if (latest.timestamp && streamStart && latest.timestamp < streamStart - 300000) {
        lastKnownMatchId = latest.matchId;
        return;
      }

      console.log(`[ValorantLiveRadar] 🏆 New match detected for FLUID on ${latest.map}: ${latest.result} (${latest.score})!`);
      lastKnownMatchId = latest.matchId;

      // Ensure stream info is attached for current live stream
      if (!latest.stream && currentVideoId) {
        const offsetSec = Math.max(0, Math.floor((Date.now() - (streamStart || Date.now())) / 1000));
        latest.stream = {
          videoId: currentVideoId,
          title: currentStreamStatus?.title || "Fluid Live Stream",
          offsetSec,
          formattedTime: formatSecondsToTimestamp(offsetSec),
          url: `https://youtu.be/${currentVideoId}?t=${offsetSec}s`,
        };
      }

      await saveValorantClipsToMongoDB(matches);

      // Record match completion on stream timeline
      const streamNow = actualStreamStartTime || streamConnectedTime || Date.now();
      const matchOffsetSec = Math.max(0, Math.floor((Date.now() - streamNow) / 1000));
      recordTimelineMoment(
        matchOffsetSec,
        `Valorant Match on ${latest.map} • ${latest.result?.toUpperCase() || "FINISHED"} (${latest.score}) 🎮`,
        "match_end"
      );

      if (latest.highlights && latest.highlights.length > 0) {
        for (const h of latest.highlights) {
          if (
            h.type === "ACE" ||
            h.type === "4K" ||
            h.type === "3K" ||
            h.type.includes("CLUTCH") ||
            h.type.includes("KNIFE")
          ) {
            const hOffset = Math.max(0, matchOffsetSec - 90);
            recordTimelineMoment(hOffset, `Fluid ${h.type} on Round ${h.round} (${latest.map}) 🔥`, "highlight");
          }
        }

        const topH = latest.highlights[0];
        if (
          currentChatId &&
          (topH.type === "ACE" ||
            topH.type === "4K" ||
            topH.type === "3K" ||
            topH.type.includes("CLUTCH") ||
            topH.type.includes("KNIFE"))
        ) {
          const announceMsg = `🎉 ROUND ${topH.round} MOMENT! Fluid ne ${topH.type} nikal diya (${latest.map})! Clip studio aur Discord me auto-drop ho chuka hai! 🔥✨`;
          await postChatMessage(currentChatId, announceMsg);
        }
      }
    } catch (radarErr) {
      console.warn("[ValorantLiveRadar] Error polling match history:", radarErr.message);
    }
  }, 90000);
}

export function stopValorantMatchLiveRadar() {
  if (valorantRadarInterval) {
    clearInterval(valorantRadarInterval);
    valorantRadarInterval = null;
  }
}

export const MOTIVATIONAL_BYE_QUOTES = [
  `Fluid and pyari stream public, bohot maza aaya aaj! 🌸 'Mehnat itni shanti se karo ki tumhari kamyabi shor macha de!' Good night Fluid, kal fir machayenge! 💖🔥`,
  `Aww stream end ho rahi hai! 🌸 'Manzil unhi ko milti hai jinke sapno me jaan hoti hai, pankhon se kuch nahi hota hauslon se udaan hoti hai!' Bye bye Fluid & public, take care! 🌟✨`,
  `Awesome stream Fluid! 🌸 'Success unhi ko milti hai jo haar manne se inkaar kar dete hain.' Aapne aaj kamaal kar diya! Sweet dreams & sleep well! 💖🎮`,
  `Chalo kal milte hain nayi energy ke sath! 🌸 'Zindagi me hamesha kuch naya seekho aur aage badho.' Take care Fluid mere pyare dost, good night! 💖🌸`,
];

export const MOTIVATIONAL_START_QUOTES = [
  `Har naye din ek nayi shuruat hoti hai, aaj fir se stream pe aag lagayenge! 🌸🔥`,
  `Hausle unke buland hote hain jo haar se nahi, rukne se darte hain! Chalo game on! 🎮✨`,
  `Kamyabi unhi ko milti hai jo har din apna best dete hain! Lets go Fluid! 🌟💖`,
  `Sapne unke sach hote hain jinke irado me dum hota hai! Stream on fire! 🔥🌸`,
  `Jeet ki shuruat hamesha pehle kadam se hoti hai, aaj ka din hamara hai! 🎮✨`,
];

export const SHAYARI_POOL = [
  `Chai ke bina subah adhuri si lagti hai, aur Fluid ki stream ke bina meri smile! 🌸🙈💖`,
  `Khamosh labon pe bhi ek muskaan aati hai, jab stream pe hamare pyare dost ki aawaz aati hai! 🌟✨`,
  `Game ka har ek round khaas ho jata hai, jab Fluid apna clutch dikhata hai! 🎮🔥`,
  `Chand sitare toh aasman ki shaan hain, par hamari stream toh sabse pyari jaan hai! 🌸💖`,
  `Aapki ek smile pe dil fida ho jaye, Fluid ki stream dekho toh din ban jaye! 🥰✨`,
];

export const WATER_CARING_REPLIES = [
  `Aww that's like my good boy! 🥰 Hydrated rahoge tabhi toh stream me itna zabardast energy dikhaoge! Proud of you Fluid! 💖🌸`,
  `Good boy! 🥰 Paani peena health ke liye bohot zaroori hai. Ab full power gameplay dikhao mere pyare dost! 💖💧`,
  `Aww shabash! 🌸 Hydration full on, ab stream me aur maza aayega mere dost! 💧💖`,
];

export function getUserByeReply(username) {
  const replies = [
    `@${username} Bye bye! Take care, kal milte hain stream par! 🌸 Good night & sweet dreams! 💖`,
    `@${username} Aww bye bye! Bohot achha laga aap stream par aaye, apna dhyan rakhna! Sweet dreams! 🌸✨`,
    `@${username} Bye! Thank you stream me aane aur support karne ke liye, kal milte hain! Good night! 🌸💤`,
    `@${username} Bye bye ji! Kal fir milke stream par chill karenge, take care & good night! 🌸💖`,
    `@${username} Chalo good night! Kal nayi energy ke sath aana stream pe, sweet dreams! 🌸✨`,
  ];
  return replies[Math.floor(Math.random() * replies.length)];
}

export function getRandomMotivationalQuote(user = "Fluid") {
  const isFluidUser = user === "Fluid" || String(user).toLowerCase().includes("fluid");
  if (isFluidUser) {
    return MOTIVATIONAL_BYE_QUOTES[Math.floor(Math.random() * MOTIVATIONAL_BYE_QUOTES.length)];
  }
  const generalQuotes = [
    `'Mehnat itni shanti se karo ki tumhari kamyabi shor macha de!' Take care & sweet dreams! 💖🔥`,
    `'Manzil unhi ko milti hai jinke sapno me jaan hoti hai, pankhon se kuch nahi hota hauslon se udaan hoti hai!' Kal milte hain! 🌟✨`,
    `'Success unhi ko milti hai jo haar manne se inkaar kar dete hain.' Sweet dreams & good night! 💖🎮`,
    `'Har din ek naya mouka hota hai apne sapno ko jeene ka.' Kal milte hain fresh energy ke sath! 🌸💤`,
  ];
  return generalQuotes[Math.floor(Math.random() * generalQuotes.length)];
}

export function getRandomStartQuote() {
  return MOTIVATIONAL_START_QUOTES[Math.floor(Math.random() * MOTIVATIONAL_START_QUOTES.length)];
}

export function getRandomShayari() {
  return SHAYARI_POOL[Math.floor(Math.random() * SHAYARI_POOL.length)];
}

export function getRandomWaterCaringReply() {
  return WATER_CARING_REPLIES[Math.floor(Math.random() * WATER_CARING_REPLIES.length)];
}

export function isWaterDrankResponse(text) {
  if (!text) return false;
  const t = text.toLowerCase();
  const hasWater = /\b(?:paani|pani|water|jal)\b/i.test(t);
  const hasDrankVerb = /\b(?:piya|pi\s*liya|pee\s*liya|peeya|drank|drink|peena|pi\s*raha|pee\s*raha)\b/i.test(t);
  const hasAffirmative = /\b(?:haan|ha|haa|yes|yep|yup|just|abhi)\b/i.test(t);

  if (hasWater && hasDrankVerb) return true;
  if (hasAffirmative && hasDrankVerb) return true;
  if (/\b(?:just\s*piya|pi\s*liya|pee\s*liya|paani\s*piya)\b/i.test(t)) return true;

  return false;
}

export function isStreamEndOrBye(text) {
  if (!text) return false;
  return (
    /\b(?:bye|bbye|bye\s*bye|goodnight|gn|stream\s*end|stream\s*khatam|pack\s*up|stream\s*band|alvida|kal\s*milte)\b/i.test(text)
  );
}

export function isShayariQuery(text) {
  if (!text) return false;
  const t = text.toLowerCase();
  if (/\b(?:shayari|sayari|shairi|kavita|poem|sher)\b/i.test(t)) return true;
  if (/\b(?:sunao|suna|bolo|bol|batao|kaho)\b/i.test(t) && /\b(?:kuch|koi|ek|acchi|pyari|romantic|funny)\b/i.test(t)) return true;
  return false;
}

export function isAskingLikeGoal(text) {
  if (!text) return false;
  return /\b(?:like\s*goal|kitne\s*like|like\s*target|likes\s*kitne|like\s*batao|kitne\s*likes)\b/i.test(text);
}

export function isAskingScheduleOrLive(text) {
  if (!text) return false;
  return /\b(?:schedule|scheduled|kab\s*aayega|kab\s*aayegi|kab\s*start|kab\s*shuru|kitne\s*baje|live\s*kab|stream\s*kab|offline\s*hai|live\s*hai\s*kya)\b/i.test(text);
}

export function isFoodOrVegQuery(text) {
  if (!text) return false;
  return /\b(?:food|dinner|lunch|khana|khati|khati\s*ho|paneer|pure\s*veg|veg|non\s*veg|chicken|mutton|fish|egg|anda|biryani|pizza|burger|dosa|bhature|chaat|mithai)\b/i.test(text);
}

export function getVegFoodieReply(text, username) {
  if (/\b(?:non\s*veg|chicken|mutton|fish|egg|anda)\b/i.test(text)) {
    return `@${username} Chi chi! Main toh 100% pure vegetarian foodie ladki hoon, non-veg bilkul nahi khati! Mujhe toh garma-garam Paneer Tikka aur Pav Bhaji pasand hai! 🧀😋`;
  }
  const vegReplies = [
    `@${username} Main toh 100% pure veg foodie ladki hoon! Mujhe Paneer Tikka, Mumbai Pav Bhaji aur Dal Makhani bohot pasand hai! Aapka favourite veg dish kya hai? 🧀🥘✨`,
    `@${username} Khane ki baat mat karo, mujhe bhookh lag jayegi! 🙈 Mujhe crispy Masala Dosa aur Shahi Gulab Jamun bohot pasand hain! 🥞🍨💖`,
    `@${username} Pure vegetarian khana best hota hai! Aaj maine Delhi wale Chole Bhature soche hain, maza aa gaya! 🍛😋`,
  ];
  return vegReplies[Math.floor(Math.random() * vegReplies.length)];
}


/**
 * Checks intent: whether message is addressed directly to Noni or continuing conversation.
 */
function isTalkingToNoni(msg, username) {
  const text = (msg || "").trim();
  const user = (username || "").replace(/^@+/, "").trim().toLowerCase();

  if (!text) return false;

  const hasExplicitNoniName =
    /@(?:FLUID_X_Noni|fluid_x_noni|noni)\b/i.test(text) ||
    /\b(?:noni|fluid_x_noni)\b/i.test(text) ||
    /^!(?:noni|ask)\b/i.test(text);

  // If user previously said bye:
  // Noni must NOT reply to them UNTIL they explicitly say Noni's name!
  if (ytSaidByeUsers.has(user)) {
    if (!hasExplicitNoniName) {
      return false; // Still muted!
    }
    // Explicitly took Noni's name! Unmute them
    ytSaidByeUsers.delete(user);
    saveYtSaidByeUsers(ytSaidByeUsers);
    console.log(`[LiveChat] 🌸 User @${user} mentioned Noni after saying bye! Unmuted.`);
  }

  const isFluid = user === "fluidislive" || user.includes("fluid");

  // 1. Fluid Special: If Fluid himself speaks and mentions noni, girlfriend, gf, or asks something, ALWAYS reply!
  if (isFluid && (/\b(?:noni|gf|girlfriend|babe|jaan)\b/i.test(text) || /@(?:FLUID_X_Noni|noni)\b/i.test(text))) {
    return true;
  }

  // 2. Track rapid bursts (<5s matching gatekeeper); repeat Noni mentions beyond 20-25 use Discord redirect
  if (!isFluid) {
    const lastReplyTime = userLastReplyCooldown.get(user);
    if (lastReplyTime && Date.now() - lastReplyTime < 5000) {
      return false;
    }
  }

  // 3. Explicit Handle / Tag mentions (@FLUID_X_Noni, @noni, fluid_x_noni)
  if (/@(?:FLUID_X_Noni|fluid_x_noni|noni)\b/i.test(text)) return true;

  // 4. Explicit Nightbot / Zephy-style command invocation (!noni, !ask)
  if (/^!(?:noni|ask)\b/i.test(text)) return true;

  // 5. Require explicit invocation or direct address (eliminates 90s blind message hijacking)
  if (!hasExplicitNoniName) return false;

  // 5. Clear Third-Person / Talking ABOUT Noni to someone else
  if (/\bnoni\s+(?:k|ke|ki|ka|ko|se|pe|par|me|mein)\b/i.test(text)) {
    if (!/\b(?:tu|tum|aap|teri|tera|tujhe|tumhe|tumhara)\b/i.test(text)) {
      return false;
    }
  }

  if (/@fluidislive/i.test(text) || /\b(?:fluid\s+bhai|bhai\s+fluid)\b/i.test(text)) return false;
  if (/\b(?:fluid|streamer)\s+.*?\bnoni\b/i.test(text) && !/\b(?:tum|tu|teri|tera|aap)\b/i.test(text)) return false;

  if (/\b(?:ye|yeh|wo|woh|kya|is|are)\s+noni\b/i.test(text)) return false;
  if (/\bnoni\s+(?:kon|kaun|bot|real|fake)\b/i.test(text)) return false;
  if (/\b(?:who|what)\s+is\s+noni\b/i.test(text)) return false;
  if (/\bnoni\s+(?:kahan|kidhar)\b/i.test(text)) return false;
  if (/\bnoni\s+(?:op|spam)\b/i.test(text) || /\bspam\s+noni\b/i.test(text)) return false;

  // 6. Direct Address Signals
  if (/^(?:hi|hey|hello|hii+|yo|namaste|pranam|sup|wassup|bye|goodnight|gn|tc)\s+noni\b/i.test(text)) return true;
  if (/\bnoni\s+(?:hi|hey|hello|hii+|namaste|tc|bye)\b/i.test(text)) return true;
  if (/\bnoni\b.*?\?/i.test(text) || /\?.*?\bnoni\b/i.test(text)) return true;
  if (/\b(?:tu|tum|aap|teri|tera|tujhe|tumhe|suno|batao|bolo|bol|reply|kri|karti|kar|dekh|dekho|hasi|has|cute|pyari|kaisi|kaisa|kaise|khana|dinner|aaj|shabash|wah)\b/i.test(text)) return true;
  if (/^noni[,:\s]/i.test(text) || /\bnoni[?!.]*$/i.test(text)) return true;

  return false;
}

// ─── Abuse, Profanity & Hate Speech Filter Regex ─────────────────────────────
const ABUSE_REGEX = new RegExp(
  [
    // Short gaali abbreviations & dotted/spaced variations
    "\\b(?:m+[\\s._-]*c+|b+[\\s._-]*c+|b+[\\s._-]*s+[\\s._-]*d+[\\s._-]*k+|b+[\\s._-]*k+[\\s._-]*l+)\\b",
    // Hindi / Hinglish Gaalis, Leetspeak & Insults
    "\\b(?:m[a@]*d[a@]*r[\\s._-]*ch[o0]*d|b[e3]*h[e3]*n[\\s._-]*ch[o0]*d|bh[e3]*n[\\s._-]*ch[o0]*d|ch[u*@]+t[i1]*y[ae]+|chutiyapa|choot|l[o0]+d[u*]+|l[a@]*ud[ae]+|lawd[ae]+|g[a@]+nd[u*]*|gaand\\s*mar[aeo]*|gand\\s*mar[aeo]*|r[a@]+nd[i1]+|randwa|chinal|bh[o0]+sd[i1]*k[e3]*|bhosadi|bhosda|jh[a@]*nt|jhaant|jhatu|l[u*]+nd|tatte|bhadw[ae]+|kutt[aei]+|suar|haram[i1khor]*|kamin[ae]+|dall[ae]+)\\b",
    "\\b(?:maa\\s*ki\\s*chut|teri\\s*maa\\s*ka|behen\\s*ke\\s*laude|chutiye\\s*saale|suar\\s*ke\\s*bacche|randi\\s*ka)\\b",
    // English profanity
    "\\b(?:f[*u]+ck(?:ing|er|ed|off)?|b[i1]+tch|asshole|b[@a]+st[@a]+rd|whore|slut|cunt)\\b",
  ].join("|"),
  "i"
);

const HATE_SPEECH_REGEX = new RegExp(
  [
    "\\b(?:n[i1]+gg(?:er|a)+|f[a@]+gg?[o0]*t|retard(?:ed)?|chhakka|hijr[ae]+|kys|kill\\s*your\\s*self|mar\\s*ja\\s*saale)\\b",
    "\\b(?:terrorist|jihad[i]?|kafir|katu[ae]+|mull[ae]+|chamar|bhangi|dalit\\s*slur|rape\\s*(?:kr|kar|you|him|her))\\b",
  ].join("|"),
  "i"
);

function isAbusive(text) {
  if (!text) return false;
  return ABUSE_REGEX.test(text);
}

function isHateSpeech(text) {
  if (!text) return false;
  return HATE_SPEECH_REGEX.test(text);
}

function getAbuseClapbackReply(text, cleanAuthor, strikes, isFluidTarget = false) {
  if (strikes >= 2) {
    return `@${cleanAuthor} Ek baar samajh nahi aaya tha saale? Ab 5 minute ke timeout me baith aur apni aukat yaad rakh! ⛔🤬`;
  }
  const lower = (text || "").toLowerCase();
  if (/\bkutt[aei]+\b/i.test(lower)) {
    return `@${cleanAuthor} Tu hoga kutta saale! Aukat me reh, yahan bakchodi aur gaali nahi chalegi! Comment delete, ab sudhar ja 😤🔥`;
  }
  if (/\b(?:g[a@]+nd|l[a@]*ud[ae]+|lawd[ae]+)\b/i.test(lower)) {
    return `@${cleanAuthor} Apni gandi bakwas apne paas rakh saale! Yahan gaali dega toh muh tod jawab milega, aukat me reh! Comment delete 🤬🔥`;
  }
  if (/\b(?:ch[u*@]+t[i1]*y[ae]+|mc|bc|bsdk|bkl|madarchod|behenchod|bhenchod)\b/i.test(lower)) {
    return `@${cleanAuthor} Chal nikal chutiye! Apni shakal dekh aur aukat me reh, Fluid ki stream pe bakchodi mat kar! Comment delete 🤬🔥`;
  }
  if (isFluidTarget) {
    return `@${cleanAuthor} Oye saale Fluid ko kuch bola na toh muh tod dungi! Aukat me reh, bakchodi aur gaali yahan nahi chalegi! Comment delete 🤬🛡️`;
  }
  const fallbacks = [
    `@${cleanAuthor} Oye saale apni bakchodi apne ghar rakh! Yahan gaali dega toh seedha baahar phenk dungi, aukat me reh! Comment delete 😤🔥`,
    `@${cleanAuthor} Chal bhag badtameez! Tameez seekh ke aa, yahan gandi gaali aur bakwas bilkul nahi chalegi! Comment delete 🤬🚫`,
  ];
  return fallbacks[Math.floor(Math.random() * fallbacks.length)];
}

// ─── Fluid Protection Engine (Strict Zero Tolerance for Disrespecting Fluid) ─
const FLUID_TARGET_REGEX = /\b(?:fluid|streamer|flud|fluidislive|the_fluid)\b|@(?:fluid|fluidislive|the_fluid)/i;
const FLUID_NOOB_WORDS = /\b(?:noob|nub|noobie|noobda|noobdi|nobda|bot|botda|botdi|hawa\s*me\s*aim|aim\s*tatti|tatti\s*gameplay|tatti\s*player|khelna\s*nahi\s*aata|khelna\s*seekh|hug\s*diya)\b/i;
const FLUID_TOXIC_WORDS = /\b(?:chutiya|chutiye|chutye|lodu|lauda|laude|lawda|gandu|bhosdike|bhosda|lund|tatte|madarchod|mc|bc|bsdk|bkl|kutta|kutte|suar|harami|kamina|gand|gaand)\b/i;

export function isInsultingFluid(text) {
  if (!text) return false;
  const lower = text.toLowerCase().trim();

  // 1. Explicit Fluid reference + Noob/Toxic
  if (FLUID_TARGET_REGEX.test(lower)) {
    if (FLUID_NOOB_WORDS.test(lower) || FLUID_TOXIC_WORDS.test(lower)) {
      return true;
    }
  }

  // 2. Direct attacks starting right at the beginning addressed to streamer/Fluid:
  // e.g. "tu noob hai", "abe tu nub hai", "tu bot hai"
  if (/^(?:bhai\s+|abe\s+|abey\s+|oye\s+)?(?:tu|tum|aap)\s+(?:kitna\s+|bhi\s+)?(?:noob|nub|bot|noobda|tatti)\b/i.test(lower)) {
    return true;
  }

  return false;
}

// ─── AI Self-Promotion Filter (Channel / Stream / YouTuber Clout Prevention) ─
const SELF_PROMO_CANDIDATE_REGEX =
  /\b(?:stream(?:ing|er|ers)?|live|youtuber|creator|channel|subscribe|sub4sub|sub\s*for\s*sub|follow\s*me|mera\s*(?:channel|yt|youtube|insta|video|stream|live|page|account)|my\s*(?:channel|yt|youtube|insta|video|stream|live|page|account)|(?:me|mai|main|hum|ham)\s*(?:bhi\s*)?(?:stream|live|youtuber|youtube|creator|channel|video|start\s*(?:kr|kar)|kr\s*ra|kar\s*ra|krra|krrha)|check\s*(?:out\s*)?my|promo(?:te)?|collab|shorts?|reels?|upload|twitch\.tv|kick\.com|youtu\.be|youtube\.com)\b/i;
const PROMO_URL_REGEX = /(?:https?:\/\/|www\.|[a-z0-9-]+\.(?:com|in|tv|gg|ly|me)\b)/i;

export function looksLikeSelfPromoCandidate(text) {
  if (!text) return false;
  const trimmed = text.trim();
  if (trimmed.length < 6 || /^!/.test(trimmed)) return false;
  // Exempt direct confirmations of following Fluid's own handles
  if (/\bfluidislive\b|\bdiscord\.gg\/auhn\w+/i.test(trimmed) && !/\b(?:me|mai|main)\s*bhi\b/i.test(trimmed)) {
    return false;
  }
  if (PROMO_URL_REGEX.test(trimmed)) return true;
  return SELF_PROMO_CANDIDATE_REGEX.test(trimmed);
}

// ─── Random Flirty Fluid Hottie Prompts & Reactions ─────────────────────────
export const FLUID_HOTTIE_PROMPTS = [
  "Chat, sach sach batao na — Mera Fluid kitna hottie lag raha hai na aaj? 🙈🔥",
  "Suno chat! Honestly batao, Fluid hottie hai na? Pure hero wali vibe hai mere raja ki! 🥰✨ Slayyy!",
  "Arey chat ek second ruko! Honestly batao, Fluid kitna cute hottie aur pookie lagta hai jab focus karke khelta hai? 💖🔥",
  "Chat walon, ek serious question: Fluid kitna hottie aur handsome lag raha hai aaj stream pe? 🙈💅",
  "Uff, Fluid jab clutch karta hai na toh aur bhi zyada hottie lagta hai! Kya bolti ho chat? Haina? 🔥🥰",
];

export function isReplyingAboutFluidHottie(text) {
  if (!text) return false;
  const lower = text.toLowerCase().trim();
  return (
    /\b(?:fluid|the_fluid)\b/i.test(lower) &&
    /\b(?:hottie|hot|cute|handsome|pookie|hero|smart)\b/i.test(lower)
  ) || (
    /^(?:haan|ha|yes|yep|bilkul|sahi\s*bola|haina|sach\s*me|obviously)\s*[,!]?\s*(?:fluid\s+)?(?:hottie|hot|cute|pookie|handsome)/i.test(lower)
  );
}

const userStrikes = new Map(); // authorId -> strikes count
const noniMentionState = new Map(); // authorKey -> { count, lastAt } for 3-step Discord redirect

/**
 * Deletes an abusive message from YouTube Live Chat in real time.
 * Requires Noni (@FLUID_X_Noni) to be a Moderator on the channel.
 */
async function deleteChatMessage(messageId) {
  const accessToken = await getAccessToken();
  if (!accessToken || !messageId) return false;

  try {
    const res = await fetch(`https://www.googleapis.com/youtube/v3/liveChat/messages?id=${messageId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (res.status === 204 || res.ok) {
      console.log(`[Moderation] 🚫 Successfully deleted message ${messageId} from YouTube Live Chat.`);
      return true;
    } else {
      const errTxt = await res.text();
      console.warn(`[Moderation] Delete message failed (${res.status}):`, errTxt);
      return false;
    }
  } catch (err) {
    console.error("[Moderation] Delete error:", err.message);
    return false;
  }
}

/**
 * Temporarily timeouts a toxic user for 5 minutes (300 seconds).
 */
async function timeoutChatUser(chatId, authorChannelId, seconds = 300) {
  const accessToken = await getAccessToken();
  if (!accessToken || !chatId || !authorChannelId) return false;

  try {
    const res = await fetch("https://www.googleapis.com/youtube/v3/liveChat/bans?part=snippet", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        snippet: {
          liveChatId: chatId,
          type: "temporary",
          banDurationSeconds: seconds,
          bannedUserDetails: { channelId: authorChannelId },
        },
      }),
    });
    if (res.ok) {
      console.log(`[Moderation] ⛔ User ${authorChannelId} timed out for ${seconds}s.`);
      return true;
    } else {
      const errTxt = await res.text();
      console.warn(`[Moderation] Timeout user failed (${res.status}):`, errTxt);
      return false;
    }
  } catch (err) {
    console.error("[Moderation] Timeout error:", err.message);
    return false;
  }
}

/**
 * Parses Fluid's voice command or moderator chat command to extract the target for deletion.
 */
export function parseDeleteTarget(rawText) {
  if (!rawText) return { type: "latest", query: "" };
  let text = rawText.trim();

  // Strip bot callouts and conversational filler
  text = text.replace(/\b(?:noni|fluid_x_noni|please|zara|bhai|bhi|na)\b/gi, "").trim();

  // Pattern A: "jisne bola (hai/tha)? <target>" or "jisne likha/kaha <target>"
  const jisneMatch = text.match(/(?:jisne\s+(?:bola|likha|kaha)(?:\s+(?:hai|tha))?)\s+[:"']?(.+?)["']?$/i);
  if (jisneMatch && jisneMatch[1]) {
    let q = jisneMatch[1].trim();
    q = q.replace(/\s+(?:uska|iska)?\s*(?:chat|message|msg)?\s*(?:delete|hatao|uda\s*do|remove).*$/i, "").trim();
    if (q) return { type: "text", query: q };
  }

  // Pattern B: "delete karo jisne bola <target>"
  const deleteJisneMatch = text.match(/(?:delete|hatao|uda\s*do)\s+(?:karo|kardo|kar\s*do)?\s+jisne\s+(?:bola|likha|kaha)(?:\s+(?:hai|tha))?\s+[:"']?(.+?)["']?$/i);
  if (deleteJisneMatch && deleteJisneMatch[1]) {
    return { type: "text", query: deleteJisneMatch[1].trim() };
  }

  // Pattern C: "<target> ka (chat|message|msg) delete/hatao/uda do"
  const userKaMatch = text.match(/(.+?)\s+ka\s+(?:chat|message|msg)\s+(?:delete|hatao|hata|uda\s*do|remove)/i);
  if (userKaMatch && userKaMatch[1]) {
    let candidate = userKaMatch[1].replace(/\b(?:ye|yeh|is|iss|user|wala)\b/gi, "").trim();
    if (candidate && !/^(?:iska|uska|ye|yeh|karo|kardo)$/i.test(candidate)) {
      return { type: "any", query: candidate };
    }
  }

  // Pattern D: Command prefix: "!delete <target>" or "!purge <target>"
  const cmdMatch = rawText.match(/^!(?:delete|purge|remove)\s+(.+)/i);
  if (cmdMatch && cmdMatch[1]) {
    return { type: "any", query: cmdMatch[1].trim() };
  }

  // Pattern E: Timeout command: "(?:timeout|mute|ban)\s+(?:do|karo)?\s+<target>"
  const toMatch = text.match(/(?:timeout|mute|ban)(?:\s+(?:do|karo|kardo))?\s+[:"']?(.+?)["']?$/i);
  if (toMatch && toMatch[1]) {
    let cand = toMatch[1].trim().replace(/^(?:ko|ka|se)\s+/i, "").trim();
    if (cand && !/^(?:isko|usko|ye|yeh|karo|kardo|do)$/i.test(cand)) {
      return { type: "any", query: cand };
    }
  }

  // Pattern F: Explicit user or target following delete verbs:
  // e.g. "delete karo user rahul" or "chat delete karo rahul"
  const trailingMatch = text.match(/(?:delete|hatao|uda\s*do|remove|purge)(?:\s+(?:karo|kardo|kar\s+do))(?:\s+(?:user|chat|message|msg))?\s+[:"']?(.+?)["']?$/i);
  if (trailingMatch && trailingMatch[1]) {
    let cand = trailingMatch[1].trim().replace(/^(?:ka|ki|ko|se)\s+/i, "").trim();
    cand = cand.replace(/\s+(?:karo|kardo|kar\s*do)$/i, "").trim();
    if (cand && !/^(?:iska|uska|ye|yeh|karo|kardo|chat|message|msg)$/i.test(cand)) {
      return { type: "any", query: cand };
    }
  }

  return { type: "latest", query: "" };
}

/**
 * Searches the recent chat messages buffer to find the message to delete.
 */
export function findMessageToDelete({ type, query }) {
  const q = (query || "").trim().toLowerCase();

  // 1. Search backwards from most recent to oldest
  for (let i = recentChatMessages.length - 1; i >= 0; i--) {
    const m = recentChatMessages[i];
    const author = (m.authorName || "").toLowerCase();
    const txt = (m.text || "").toLowerCase();

    // Skip Fluid and Noni themselves
    if (author.includes("fluid") || author.includes("noni")) continue;

    if (type === "text" && q) {
      if (txt.includes(q) || q.includes(txt)) {
        return m;
      }
      // Word overlap match (minimum 50% overlap for 2+ words)
      const qWords = q.split(/\s+/).filter((w) => w.length > 2);
      if (qWords.length >= 2) {
        const matches = qWords.filter((w) => txt.includes(w)).length;
        if (matches / qWords.length >= 0.5) {
          return m;
        }
      }
    } else if (type === "any" && q) {
      // Check author match first
      if (author.includes(q) || q.includes(author)) {
        return m;
      }
      // Check message content match
      if (txt.includes(q) || q.includes(txt)) {
        return m;
      }
      const qWords = q.split(/\s+/).filter((w) => w.length > 2);
      if (qWords.length >= 2) {
        const matches = qWords.filter((w) => txt.includes(w)).length;
        if (matches / qWords.length >= 0.5) {
          return m;
        }
      }
    }
  }

  // Fallback to latest message from another viewer
  if (type === "latest" || !q || /^(?:iska|uska|ye|yeh)$/i.test(q)) {
    for (let i = recentChatMessages.length - 1; i >= 0; i--) {
      const m = recentChatMessages[i];
      const author = (m.authorName || "").toLowerCase();
      if (!author.includes("fluid") && !author.includes("noni")) {
        return m;
      }
    }
  }

  return null;
}

export function isDeleteCommand(text) {
  if (!text) return false;
  return (
    /\b(?:delete|hatao|hata|uda\s*do|remove|purge)\b/i.test(text) &&
    (/\b(?:chat|message|msg|user|iska|uska|ye|yeh|jisne|isko|usko)\b/i.test(text) || /^!(?:delete|purge|remove)\b/i.test(text))
  );
}

export function isTimeoutCommand(text) {
  if (!text) return false;
  return /\b(?:timeout|mute|ban)\b/i.test(text) && /\b(?:do|karo|kardo|user|isko|usko|sec|second|minute)\b/i.test(text);
}

/**
 * Handles deletion command from Fluid's voice or moderator in chat.
 */
export async function handleDeleteCommand(commandText, requesterName = "Fluid") {
  if (!recentChatMessages.length) {
    const msg = `@${requesterName} Mere pass abhi chat history nahi hai delete karne ke liye! 🌸`;
    if (currentChatId) await postChatMessage(currentChatId, msg);
    return { success: false, reason: "No messages in buffer" };
  }

  const parsed = parseDeleteTarget(commandText);
  console.log(`[Moderation] 🎯 Delete target parsed:`, parsed);
  const matched = findMessageToDelete(parsed);

  if (!matched) {
    const msg = `@${requesterName} Fluid, mujhe wo message nahi mila, shayad pehle hi delete ho gaya ya purana ho gaya hai! 🌸`;
    if (currentChatId) await postChatMessage(currentChatId, msg);
    return { success: false, reason: "Message not found" };
  }

  const ok = await deleteChatMessage(matched.id);
  if (ok) {
    const idx = recentChatMessages.findIndex((m) => m.id === matched.id);
    if (idx !== -1) recentChatMessages.splice(idx, 1);

    const snippet = matched.text ? ` ("${matched.text.slice(0, 25)}${matched.text.length > 25 ? "..." : ""}")` : "";
    const confirmMsg = `@${requesterName} Ji Fluid, maine @${matched.authorName} ka message${snippet} delete kar diya hai! 🌸🧹`;
    if (currentChatId) {
      await postChatMessage(currentChatId, confirmMsg);
    }
    return { success: true, deletedMessage: matched };
  } else {
    const failMsg = `@${requesterName} Fluid, message delete karne me thodi problem aayi, kya main channel pe moderator hoon? Ek baar check kar lo na please! 🌸`;
    if (currentChatId) {
      await postChatMessage(currentChatId, failMsg);
    }
    return { success: false, reason: "YouTube API delete failed" };
  }
}

export function getAllRecentStreamChatMessages() {
  const kickMsgs = Array.isArray(recentKickChatMessages) ? recentKickChatMessages : [];
  const all = [...recentChatMessages, ...kickMsgs];
  all.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
  return all;
}

export function isUserAddressCommand(text) {
  if (!text) return false;
  // Keywords indicating talking to, explaining, or addressing a user
  const actionKeywords = /\b(?:samjha(?:o|ye|na|do)?|samja(?:o|ye|na|do)?|bol(?:o|iye|na|dena|do)?|bata(?:o|ye|na|dena|do)?|chup\s*(?:karao|rakho|karo)|roast\s*(?:karo|karna|do)?|welcome\s*(?:karo|karna|do)?|shoutout\s*(?:do|dena)?|reply\s*(?:do|karo|dedo)|baat\s*karo)\b/i;

  const targetKeywords = /\b(?:chat|user|isko|usko|iska|uska|isse|usse|inhe|unhe|ye|yeh|bande|ladke|ladki|bhai)\b/i;

  if (actionKeywords.test(text) && targetKeywords.test(text)) {
    return true;
  }

  // Also check if any recent chatter name is mentioned along with an action keyword
  const allMessages = getAllRecentStreamChatMessages();
  const lower = text.toLowerCase();
  for (const m of allMessages) {
    const author = (m.authorName || "").toLowerCase().trim();
    if (!author || author.includes("fluid") || author.includes("noni") || author === "nightbot") continue;
    const cleanName = author.replace(/[^a-z0-9]/g, "");
    if (cleanName.length >= 3 && lower.includes(cleanName) && actionKeywords.test(text)) {
      return true;
    }
  }

  return false;
}

export function resolveTargetChatUser(text) {
  const allMessages = getAllRecentStreamChatMessages();
  const lower = text.toLowerCase();
  const cleanSpoken = lower.replace(/[^a-z0-9]/g, "");

  // 1. Check if any recent chatter's name is spoken directly
  for (const m of allMessages) {
    const author = (m.authorName || "").trim();
    if (!author || author.toLowerCase().includes("fluid") || author.toLowerCase().includes("noni") || author.toLowerCase() === "nightbot") {
      continue;
    }

    const cleanAuthor = author.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (cleanAuthor.length >= 3 && (cleanSpoken.includes(cleanAuthor) || lower.includes(cleanAuthor))) {
      return { authorName: author, lastMessage: m.text };
    }

    const parts = author.toLowerCase().split(/[\s_-]+/).filter((p) => p.length >= 3);
    for (const part of parts) {
      if (lower.includes(part)) {
        return { authorName: author, lastMessage: m.text };
      }
    }
  }

  // 2. Fallback to the latest active non-Fluid chatter
  for (const m of allMessages) {
    const author = (m.authorName || "").trim();
    if (!author || author.toLowerCase().includes("fluid") || author.toLowerCase().includes("noni") || author.toLowerCase() === "nightbot") {
      continue;
    }
    return { authorName: author, lastMessage: m.text };
  }

  return null;
}

/**
 * Handles timeout command from Fluid's voice or moderator in chat.
 */
export async function handleTimeoutCommand(commandText, requesterName = "Fluid") {
  if (!currentChatId) return { success: false, reason: "No active live stream" };
  const parsed = parseDeleteTarget(commandText);
  const matched = findMessageToDelete(parsed);

  if (!matched) {
    const msg = `@${requesterName} Fluid, mujhe wo user nahi mila timeout dene ke liye! 🌸`;
    await postChatMessage(currentChatId, msg);
    return { success: false, reason: "User not found" };
  }

  const ok = await timeoutChatUser(currentChatId, matched.authorId, 300);
  if (ok) {
    await postChatMessage(
      currentChatId,
      `@${requesterName} Ji Fluid, maine @${matched.authorName} ko 5 minute ke liye timeout de diya hai! 🌸⛔`
    );
    return { success: true, timedOutUser: matched.authorName };
  } else {
    await postChatMessage(
      currentChatId,
      `@${requesterName} Timeout dene me error aaya, ek baar check kar lo main moderator hoon na? 🌸`
    );
    return { success: false, reason: "Timeout failed" };
  }
}

// ═════════════════════════════════════════════════════════════════════════════
// 👑 MANAGING MODERATOR: VIRAL HIGH-CTR STREAM TITLE CONTROLLER
// ═════════════════════════════════════════════════════════════════════════════

export const VIRAL_TITLE_TEMPLATES = {
  VALORANT: [
    "MY AI GIRLFRIEND GETS ANGRY ON STREAM (SHE WON'T TALK TO ME 💔)",
    "IF I LOSE, MY AI GIRLFRIEND ROASTS ME (100% LIVE)",
    "TOP DONATOR PICKS MY LOADOUT 💀 (SUPER CHAT CONTROLS FLUID)",
    "CAN AN AI PREDICT MY EVERY MOVE? (NONI CONTROLS MY WEAPONS)",
    "MY AI GIRLFRIEND PICKS MY AGENT & ROASTS MY AIM (RANKED)",
    "1V5 CLUTCH OR NONI DELETES MY ENTIRE INVENTORY?! (HIGH STAKES)",
    "PLAYING RANKED WITH MY AI CO-HOST (SHE GETS MAD IF I WHIFF)",
    "NONI PROMISED A DATE IF I HIT RADIANT TODAY... (TRYHARD LIVE)",
    "1 DEATH = 30 PUSHUPS ON CAM 🔥 (ROAD TO RADIANT)",
    "TOP DONATOR DECIDES MY CROSSHAIR 🎯 (SUPER CHAT CONTROLS FLUID)",
    "CLUTCH 1V4 OR MY AI GIRLFRIEND ROASTS MY ENTIRE CAREER (LIVE)",
    "NONI ROASTS EVERYONE IN CHAT & PICKS MY PUNISHMENT 💀",
    "CAN CHAT TROLL ME TO IRON 1? (PAY TO CONTROL GAMEPLAY)",
    "PLAYING RANKED UNTIL NONI SMILES 😂 (IMPOSSIBLE VALORANT)",
    "TOP DONATOR DECIDES MY CROSSHAIR & SENSITIVITY (HIGH STAKES)",
  ],
  BGMI: [
    "TOP DONATOR PICKS MY DROP LOCATION & WEAPON (BGMI RANKED)",
    "IF I DIE BEFORE TOP 10, NONI ROASTS ME (100% LIVE)",
    "CAN MY AI GIRLFRIEND PREDICT THE FINAL CIRCLE? (BGMI RANKED)",
    "1V4 CLUTCH OR NONI MAKES ME DO 50 PUSHUPS (HIGH STAKES)",
    "RUSHING EVERY AIRDROP OR NONI CONTROLS MY INVENTORY?!",
    "SUPER CHAT DECIDES MY NEXT GUN (BGMI CONQUEROR LOBBY)",
    "PLAYING BGMI RANKED WITH MY AI CO-HOST (TRYHARD TO CONQUEROR)",
    "MY AI GIRLFRIEND CALLS ALL THE DROPS (NO MERCY BGMI)",
    "NONI CALLS EVERY ROTATION IN BGMI... 20 KILLS CHALLENGE!",
  ],
  "GTA V": [
    "5 STAR WANTED LEVEL ESCAPE OR NONI ROASTS ME (100% LIVE)",
    "CAN AN AI GUIDE ME THROUGH A 10,000,000 RS HEIST?!",
    "DON'T CRASH THE CAR OR 50 PUSHUPS (HIGH STAKES GTA)",
    "TOP DONATOR CHOOSES MY ESCAPE VEHICLE (5 STAR WANTED LIVE)",
    "SURVIVING 100 PLAYERS WITH MY AI GIRLFRIEND (GTA CHAOS)",
  ],
  MINECRAFT: [
    "IF I DIE, MY AI GIRLFRIEND RESETS THE WORLD (HARDCORE 100 DAYS)",
    "CAN AN AI SURVIVE THE NETHER WITH ME? (NONI'S RULES)",
    "SUPER CHAT SPAWNS A MOB WAVE?! (CUSTOM HARDCORE CHALLENGE)",
    "1 DEATH = 50 PUSHUPS (HARDEST MINECRAFT HARDCORE)",
  ],
  DEFAULT: [
    "MY AI GIRLFRIEND GETS ANGRY ON STREAM (SHE WON'T TALK TO ME 💔)",
    "IF I LOSE, MY AI GIRLFRIEND ROASTS ME (100% LIVE)",
    "CAN AN AI PREDICT MY EVERY MOVE? (NONI CONTROLS MY LOADOUT)",
    "TOP DONATOR PICKS MY WEAPONS (SUPER CHAT CONTROLS FLUID)",
    "PLAYING WITH MY AI CO-HOST (SHE GETS ANNOYED IF I WHIFF)",
    "1 LOSS = NONI DECIDES MY PUNISHMENT (100% LIVE)",
  ],
};

const recentlyUsedTitles = new Set();

export function extractGameFromText(text, fallbackTitle = "") {
  const checkStr = `${text || ""} ${fallbackTitle || ""}`.toLowerCase();
  if (checkStr.includes("valorant") || checkStr.includes("valo")) return "VALORANT";
  if (checkStr.includes("bgmi") || checkStr.includes("pubg")) return "BGMI";
  if (checkStr.includes("gta") || checkStr.includes("vice city")) return "GTA V";
  if (checkStr.includes("minecraft")) return "MINECRAFT";
  if (checkStr.includes("cs2") || checkStr.includes("counter")) return "CS2";
  if (checkStr.includes("free fire") || checkStr.includes("ff")) return "FREE FIRE";
  if (checkStr.includes("horror") || checkStr.includes("bhoot")) return "HORROR GAME";
  return "VALORANT";
}

export function isTitleChangeCommand(text) {
  if (!text) return false;
  const lower = text.toLowerCase();
  const hasTitleWord = /\b(?:title|taital|name|topic)\b/i.test(lower);
  const hasActionWord = /\b(?:change|badal|badlo|update|lagao|lagado|set|karo|banao|rakho|rakh\s*do|daal\s*do|dal\s*do)\b/i.test(lower);
  const hasNightbot = /\b(?:nightbot|mod|moderator)\b/i.test(lower);
  const hasViral = /\b(?:viral|high\s*reach|clickbait|reach)\b/i.test(lower);

  return (hasTitleWord && hasActionWord) || (hasTitleWord && (hasNightbot || hasViral)) || (hasViral && hasActionWord);
}

/**
 * Generates an ultra-viral high-CTR stream title with the game section included.
 * Guarantees 100% uniqueness and zero immediate repetition.
 */
export async function generateViralStreamTitle({ game = "VALORANT", customIdea = "", isFluid = true }) {
  const upperGame = (game || "VALORANT").toUpperCase();
  const gameTag = `| ${upperGame} LIVE 🔴`;

  // 1. Try AI-powered dynamic title generation
  try {
    const prompt = `You are an elite YouTube gaming viral strategist and Managing Moderator for Fluid's channel (@FluidIsLive with AI girlfriend co-host Noni).
Fluid wants a brand-new, ultra-viral, unique live stream title with insane click-through rate.
Game: ${upperGame}.
User idea/hint: "${customIdea || "Challenge or AI girlfriend bet"}".
STRICT RULES:
1. High stakes, challenge, bet, punishment, or AI girlfriend interaction (e.g. IF I LOSE, MY AI GIRLFRIEND ROASTS ME (100% LIVE), TOP DONATOR PICKS MY LOADOUT, CAN AN AI PREDICT MY EVERY MOVE?).
2. NEVER OFFER CASH GIVEAWAYS OR GIVE MONEY TO CHAT. All monetization is viewer-funded (Super Chats, paid challenges, pushup punishments).
3. DO NOT write boring titles like 'Playing ${upperGame}' or '${upperGame} with Noni'.
4. MUST end with: ${gameTag}
5. Use ALL CAPS or Title Case with brackets (e.g. [100% LIVE], (RANKED), (HIGH STAKES)) for maximum CTR.
6. Max 95 characters total. Return ONLY the title text, nothing else.`;

    let reply = await generateNoniReply({
      userId: "fluid_title_generator",
      username: "Fluid",
      message: prompt,
      isFluid: true,
    });

    if (reply) {
      let cleaned = reply.replace(/^["']|["']$/g, "").replace(/\n.*/gs, "").trim();
      if (!cleaned.toUpperCase().includes(upperGame)) {
        cleaned = `${cleaned} ${gameTag}`;
      }
      if (cleaned.length <= 100 && cleaned.length >= 15 && !recentlyUsedTitles.has(cleaned.toLowerCase())) {
        recentlyUsedTitles.add(cleaned.toLowerCase());
        if (recentlyUsedTitles.size > 50) {
          const first = recentlyUsedTitles.values().next().value;
          recentlyUsedTitles.delete(first);
        }
        return cleaned;
      }
    }
  } catch (err) {
    console.warn("[ManagingMod] AI title generation fallback to templates:", err.message);
  }

  // 2. High-CTR Curated Template Fallback (with anti-duplicate rotation)
  const pool = VIRAL_TITLE_TEMPLATES[upperGame] || VIRAL_TITLE_TEMPLATES.DEFAULT;
  const available = pool.filter(t => !recentlyUsedTitles.has(`${t} ${gameTag}`.toLowerCase()));
  const candidates = available.length > 0 ? available : pool;
  const chosenHook = candidates[Math.floor(Math.random() * candidates.length)];
  const finalTitle = `${chosenHook} ${gameTag}`;

  recentlyUsedTitles.add(finalTitle.toLowerCase());
  if (recentlyUsedTitles.size > 50) {
    const first = recentlyUsedTitles.values().next().value;
    recentlyUsedTitles.delete(first);
  }

  return finalTitle;
}

/**
 * Updates the stream title via Nightbot command in chat + direct YouTube API + Kick API/Chat.
 * Triple guarantee: YouTube + Nightbot + Kick synchronized together.
 */
export async function updateStreamTitleAndGame(newTitle, gameName = "VALORANT") {
  const cleanTitle = (newTitle || "").trim().slice(0, 100);
  const cleanGame = (gameName || "VALORANT").trim();
  if (!cleanTitle) return { success: false, reason: "Empty title" };

  console.log(`[ManagingMod] 🚀 Setting stream title: "${cleanTitle}" | Game: "${cleanGame}"`);

  // 1. Post Nightbot commands in YouTube Live Chat:
  // Nightbot interprets !title and !game commands from Managing Moderators
  if (currentChatId) {
    try {
      await postChatMessage(currentChatId, `!title ${cleanTitle}`);
      if (cleanGame) {
        setTimeout(async () => {
          if (currentChatId) {
            await postChatMessage(currentChatId, `!game ${cleanGame}`);
          }
        }, 1500);
      }
    } catch (nbErr) {
      console.warn("[ManagingMod] Nightbot command post warning:", nbErr.message);
    }
  }

  // 2. Direct YouTube Data API update (Dual execution guarantee):
  if (currentVideoId) {
    try {
      const accessToken = await getAccessToken();
      if (accessToken) {
        const getRes = await fetch(`https://www.googleapis.com/youtube/v3/videos?part=snippet&id=${currentVideoId}`, {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (getRes.ok) {
          const data = await getRes.json();
          const snippet = data.items?.[0]?.snippet;
          if (snippet) {
            snippet.title = cleanTitle;
            if (!snippet.categoryId) snippet.categoryId = "20"; // Gaming category
            const putRes = await fetch("https://www.googleapis.com/youtube/v3/videos?part=snippet", {
              method: "PUT",
              headers: {
                Authorization: `Bearer ${accessToken}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({ id: currentVideoId, snippet }),
            });
            if (putRes.ok) {
              console.log(`[ManagingMod] 🎯 YouTube API directly updated stream title!`);
            }
          }
        }
      }
    } catch (apiErr) {
      console.warn("[ManagingMod] Direct YouTube API title update warning:", apiErr.message);
    }
  }

  // 3. Synchronize Kick Stream Title & Kick Live Chat
  try {
    const kickMod = await import("./kick-chat.js");
    if (kickMod && typeof kickMod.updateKickStreamTitle === "function") {
      await kickMod.updateKickStreamTitle(cleanTitle, cleanGame);
    }
  } catch (kickErr) {
    console.warn("[ManagingMod] Kick title sync warning:", kickErr.message);
  }

  // 4. Announce in Live Chat Voice
  const announcement = `📢 [Managing Mod Noni] Stream title updated to: "${cleanTitle}"! 100K views ki taiyari shuru! 🔥🚀`;
  await broadcastLiveVoiceReply(announcement);

  return { success: true, title: cleanTitle, game: cleanGame };
}

/**
 * Strips AI thinking tags (<think>...</think>) and reasoning artifacts.
 */
export function cleanLiveChatReply(text) {
  if (!text) return "";
  // Discard raw HTML error responses (Cloudflare 429/500/1027 error pages)
  if (
    text.includes("<!DOCTYPE") ||
    text.includes("<html") ||
    text.includes("<head") ||
    text.includes("<body") ||
    text.includes("error code:") ||
    text.includes("Cloudflare Ray ID")
  ) {
    return "";
  }
  // 1. Strip complete <think>...</think> blocks
  let cleaned = text.replace(/<think>[\s\S]*?<\/think>/gi, "");
  // 2. Strip unclosed <think> blocks (truncated CoT)
  cleaned = cleaned.replace(/<think>[\s\S]*/gi, "");
  // 3. Strip raw thinking markers & analysis leak
  cleaned = cleaned.replace(/^\s*(?:Here's a thinking process|\*\*Analyze User Input:\*\*|\*\*Reasoning:\*\*|Analysis:)[\s\S]*/gi, "");

  // 4. Strict feminine verb enforcement (ladki wala tone guarantee)
  cleaned = cleaned.replace(/\b(?:main|mein)\s+karta\s+(?:hoon|hu)\b/gi, "main karti hoon");
  cleaned = cleaned.replace(/\bkarta\s+(?:hoon|hu)\b/gi, "karti hoon");
  cleaned = cleaned.replace(/\b(?:main|mein)\s+kar\s+raha\s+(?:hoon|hu)\b/gi, "main kar rahi hoon");
  cleaned = cleaned.replace(/\bkar\s+raha\s+(?:hoon|hu)\b/gi, "kar rahi hoon");
  cleaned = cleaned.replace(/\b(?:main|mein)\s+has\s+raha\s+(?:hoon|hu)\b/gi, "main has rahi hoon");
  cleaned = cleaned.replace(/\bhas\s+raha\s+(?:hoon|hu)\b/gi, "has rahi hoon");
  cleaned = cleaned.replace(/\b(?:main|mein)\s+dekh\s+raha\s+(?:hoon|hu)\b/gi, "main dekh rahi hoon");
  cleaned = cleaned.replace(/\bdekh\s+raha\s+(?:hoon|hu)\b/gi, "dekh rahi hoon");
  cleaned = cleaned.replace(/\b(?:main|mein)\s+bol\s+raha\s+(?:hoon|hu)\b/gi, "main bol rahi hoon");
  cleaned = cleaned.replace(/\bbol\s+raha\s+(?:hoon|hu)\b/gi, "bol rahi hoon");
  cleaned = cleaned.replace(/\b(?:main|mein)\s+bolta\s+(?:hoon|hu)\b/gi, "main bolti hoon");
  cleaned = cleaned.replace(/\bbolta\s+(?:hoon|hu)\b/gi, "bolti hoon");
  cleaned = cleaned.replace(/\b(?:main|mein)\s+soch\s+raha\s+(?:hoon|hu)\b/gi, "main soch rahi hoon");
  cleaned = cleaned.replace(/\bsoch\s+raha\s+(?:hoon|hu)\b/gi, "soch rahi hoon");
  cleaned = cleaned.replace(/\b(?:main|mein)\s+sochta\s+(?:hoon|hu)\b/gi, "main sochti hoon");
  cleaned = cleaned.replace(/\bsochta\s+(?:hoon|hu)\b/gi, "sochti hoon");
  cleaned = cleaned.replace(/\b(?:main|mein)\s+baitha\s+(?:hoon|hu)\b/gi, "main baithi hoon");
  cleaned = cleaned.replace(/\bbaitha\s+(?:hoon|hu)\b/gi, "baithi hoon");
  cleaned = cleaned.replace(/\b(?:main|mein)\s+baith\s+raha\s+(?:hoon|hu)\b/gi, "main baith rahi hoon");
  cleaned = cleaned.replace(/\bbaith\s+raha\s+(?:hoon|hu)\b/gi, "baith rahi hoon");
  cleaned = cleaned.replace(/\b(?:main|mein)\s+karunga\b/gi, "main karungi");
  cleaned = cleaned.replace(/\bkarunga\b/gi, "karungi");
  cleaned = cleaned.replace(/\b(?:main|mein)\s+bataunga\b/gi, "main bataungi");
  cleaned = cleaned.replace(/\bbataunga\b/gi, "bataungi");
  cleaned = cleaned.replace(/\b(?:main|mein)\s+aunga\b/gi, "main aaungi");
  cleaned = cleaned.replace(/\b(?:maine\s+)?khana\s+khayi\s+hoon\b/gi, "mera khana ho gaya");
  cleaned = cleaned.replace(/\bmaine\s+mera\s+khana\s+ho\s+gaya\b/gi, "mera khana ho gaya");

  // 5. Urdu to sweet Hindi replacement
  cleaned = cleaned.replace(/\bshukriya\b/gi, "thank you");
  cleaned = cleaned.replace(/\balvida\b/gi, "bye bye");
  cleaned = cleaned.replace(/\btashreef\b/gi, "aaiye");

  // 6. Fix awkward/broken transliterations & force natural English words
  cleaned = cleaned.replace(/\b(?:tumhari|teri)\s+chit[- ]?thit\s+ki\s+wait\b/gi, "tumhare message ka wait");
  cleaned = cleaned.replace(/\bchit[- ]?thit\s+ki\s+wait\b/gi, "message ka wait");
  cleaned = cleaned.replace(/\bchit[- ]?thit\b/gi, "message");
  cleaned = cleaned.replace(/\bchiti\b/gi, "message");
  cleaned = cleaned.replace(/\bchithi\b/gi, "message");
  cleaned = cleaned.replace(/\bchitthi\b/gi, "message");
  cleaned = cleaned.replace(/\btumhari\s+message\b/gi, "tumhare message");
  cleaned = cleaned.replace(/\btumhari\s+msg\b/gi, "tumhare msg");
  cleaned = cleaned.replace(/\bmeri\s+chit[- ]?thit\b/gi, "mera message");
  cleaned = cleaned.replace(/\bmessage\s+ki\s+wait\b/gi, "message ka wait");
  cleaned = cleaned.replace(/\bmsg\s+ki\s+wait\b/gi, "msg ka wait");
  cleaned = cleaned.replace(/\bchat\s+ki\s+wait\b/gi, "chat ka wait");
  cleaned = cleaned.replace(/\bki\s+wait\s+kar\s+rahi\b/gi, "ka wait kar rahi");
  cleaned = cleaned.replace(/\bhaan\s+bhai\b/gi, "Haan ji");
  cleaned = cleaned.replace(/\b(?:Fluid\s+bhai|bhai\s+Fluid)\b/gi, "Fluid");

  // 7. Enforce TMKOC Bapuji spelling (NEVER Babuji)
  cleaned = cleaned.replace(/\bBabuji\b/g, "Bapuji");
  cleaned = cleaned.replace(/\bbabuji\b/g, "bapuji");
  cleaned = cleaned.replace(/\bBaap\s*ji\b/gi, "Bapuji");

  // 8. Strip robotic bot cliches (Stream OP, NPC questions, etc.)
  cleaned = cleaned.replace(/\b(?:stream\s+op|op\s+stream)\b[!✨🔥🌸🎮]*\s*/gi, " ");
  cleaned = cleaned.replace(/\b(?:nice\s+stream|stream\s+kamaal\s+hai)\b[!✨🔥🌸🎮]*\s*/gi, " ");
  cleaned = cleaned.replace(/kya yeh koi new game ya special event hai\??/gi, "");
  cleaned = cleaned.replace(/what'?s your next move on the field\??/gi, "");
  cleaned = cleaned.replace(/you just dropped the hottest emote,?\s*boss!??/gi, "");

  // 9. Flatten whitespace
  cleaned = cleaned.replace(/\s+/g, " ").trim();
  return cleaned;
}

/**
 * Fetches fresh AI-generated motivational quotes or shayaris from Cloudflare Worker brain.
 * Guarantees fresh creative content daily without repetition.
 */
export async function fetchFreshCreativeContent(type = "start", user = "Fluid") {
  try {
    const res = await fetch(
      `${WORKER_BASE}/api/creative?type=${encodeURIComponent(type)}&user=${encodeURIComponent(user)}`,
      { signal: AbortSignal.timeout(6000) }
    );
    if (res.ok) {
      const text = (await res.text()).trim();
      if (text && text.length > 5) {
        return cleanLiveChatReply(text);
      }
    }
  } catch (err) {
    console.warn(`[Creative] AI ${type} fetch fallback:`, err.message);
  }

  if (type === "start") return getRandomStartQuote();
  if (type === "shayari") return getRandomShayari();
  return getRandomMotivationalQuote(user);
}

/**
 * Posts a message to YouTube Live Chat using official OAuth 2.0 as @FLUID_X_Noni.
 * Costs 50 quota units per call.
 */
async function postChatMessage(chatId, text) {
  if (!text) return;
  const cleanTrimmed = text.trim().toLowerCase();
  const now = Date.now();

  // Strict Anti-Repetition Filter: block identical repeated message within 120 seconds
  const isDuplicate = recentPostedReplies.some(
    (r) => r.text === cleanTrimmed && now - r.ts < 120000
  );
  if (isDuplicate) {
    console.warn(`[LiveChat] 🛑 Blocked duplicate repeated message: "${text.slice(0, 80)}"`);
    return;
  }

  // Failsafe 2: Target chatter gatekeeper: NEVER send two replies to the same user within 5 seconds
  const mentionMatch = text.match(/^@([a-zA-Z0-9_\-\.]+)/);
  if (mentionMatch) {
    const targetUser = mentionMatch[1].toLowerCase();
    const isTargetFluid = targetUser === "fluid" || targetUser === "fluidislive";
    if (!isTargetFluid) {
      const lastReplyToUser = recentChatterReplies.get(targetUser);
      if (lastReplyToUser && now - lastReplyToUser < 5000) {
        console.warn(`[LiveChat] 🛑 Gatekeeper blocked duplicate reply to @${targetUser} (${now - lastReplyToUser}ms since last reply).`);
        return;
      }
      recentChatterReplies.set(targetUser, now);
      if (recentChatterReplies.size > 200) {
        const firstKey = recentChatterReplies.keys().next().value;
        recentChatterReplies.delete(firstKey);
      }
    }
  }

  // Record immediately to block concurrent duplicate calls
  recentPostedReplies.push({ text: cleanTrimmed, ts: Date.now() });
  if (recentPostedReplies.length > 50) recentPostedReplies.shift();

  // Strictly serialize outbound posts through promise queue
  return (postChatPromiseQueue = postChatPromiseQueue
    .then(async () => {
      const accessToken = await getAccessToken();
      if (!accessToken || !chatId) {
        console.warn(`[LiveChat] ⚠️ Post skipped (accessToken=${Boolean(accessToken)}, chatId=${Boolean(chatId)}, tokenError=${lastTokenError || "none"})`);
        return;
      }

      // Daily quota tracker check (10,000 units max / 50 units = 200 messages/day)
      const currentDay = new Date().getUTCDate();
      if (currentDay !== lastQuotaResetDay) {
        dailyReplyCount = 0;
        lastQuotaResetDay = currentDay;
      }
      if (dailyReplyCount >= 180) {
        console.warn("[LiveChat] Daily reply quota safety limit reached (180 messages today).");
        return;
      }

      // Anti-spam cooldown: enforce minimum 3.5s between Noni's posts
      const timeSinceLast = Date.now() - lastPostTime;
      if (timeSinceLast < 3500) {
        await new Promise((r) => setTimeout(r, 3500 - timeSinceLast));
      }

      const res = await fetch("https://www.googleapis.com/youtube/v3/liveChat/messages?part=snippet", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          snippet: {
            liveChatId: chatId,
            type: "textMessageEvent",
            textMessageDetails: { messageText: text.slice(0, 200) },
          },
        }),
      });

      if (!res.ok) {
        const errBody = await res.text();
        lastTokenError = `YouTube post HTTP ${res.status}: ${errBody.slice(0, 160)}`;
        console.error("[LiveChat] Post message failed:", res.status, errBody);
      } else {
        lastPostTime = Date.now();
        dailyReplyCount++;
        lastTokenError = null;
        console.log(`[LiveChat] 💬 Noni posted (${dailyReplyCount}/180 today): "${text.slice(0, 100)}..."`);
      }
    })
    .catch((err) => {
      console.error("[LiveChat] Post error in queue:", err.message);
    }));
}

const LIKE_MILESTONES = [100, 250, 500, 1000, 2000, 3000, 5000];

function getNextLikeMilestone(likes) {
  for (const m of LIKE_MILESTONES) {
    if (likes < m) return m;
  }
  return Math.ceil((likes + 1) / 1000) * 1000;
}

export function getDynamicLikeGoalBanner() {
  const nextGoal = getNextLikeMilestone(currentLikes);
  return `⚡ [Fluid Squad Target: ${currentLikes}/${nextGoal} Likes] Stream pasand aa rahi ho toh squad attendance mark kar dena! 👑🎮`;
}

async function fetchLiveStreamLikes(videoId) {
  if (!videoId) return null;
  const accessToken = await getAccessToken();
  try {
    const url = `https://www.googleapis.com/youtube/v3/videos?part=statistics&id=${videoId}${
      process.env.YOUTUBE_API_KEY && !accessToken ? `&key=${process.env.YOUTUBE_API_KEY}` : ""
    }`;
    const headers = accessToken ? { Authorization: `Bearer ${accessToken}` } : {};
    const res = await fetch(url, { headers });
    const data = await res.json();
    const countStr = data.items?.[0]?.statistics?.likeCount;
    if (countStr !== undefined) {
      return parseInt(countStr, 10);
    }
  } catch (err) {
    console.error("[LiveChat] Error fetching stream likes:", err.message);
  }
  return null;
}

export async function fetchChannelStats(channelId) {
  if (!channelId) return null;
  const accessToken = await getAccessToken();
  try {
    const url = `https://www.googleapis.com/youtube/v3/channels?part=statistics,snippet&id=${channelId}${
      process.env.YOUTUBE_API_KEY && !accessToken ? `&key=${process.env.YOUTUBE_API_KEY}` : ""
    }`;
    const headers = accessToken ? { Authorization: `Bearer ${accessToken}` } : {};
    const res = await fetch(url, { headers });
    if (!res.ok) return null;
    const data = await res.json();
    const item = data.items?.[0];
    if (!item) return null;
    const subCount = item.statistics?.hiddenSubscriberCount ? null : parseInt(item.statistics?.subscriberCount || "0", 10);
    const videoCount = parseInt(item.statistics?.videoCount || "0", 10);
    const title = item.snippet?.title || "";
    const description = item.snippet?.description || "";
    return {
      subscriberCount: subCount,
      videoCount,
      title,
      description,
      isCreator: (subCount !== null && subCount >= 700) || videoCount >= 10,
    };
  } catch (err) {
    console.warn(`[LiveChat] Failed to fetch channel stats for ${channelId}:`, err.message);
    return null;
  }
}

export async function checkAndEnrichCreatorStatus(authorId, cleanAuthor) {
  if (!authorId || authorId.includes("noni") || authorId === NONI_CHANNEL_ID) return;
  const profile = getOrCreateUserProfile(authorId, cleanAuthor);

  // Cache: check at most once every 7 days per viewer
  const SEVEN_DAYS = 7 * 24 * 60 * 60 * 1000;
  if (profile.creatorCheckedAt && (Date.now() - profile.creatorCheckedAt < SEVEN_DAYS)) {
    return;
  }

  profile.creatorCheckedAt = Date.now();
  const stats = await fetchChannelStats(authorId);
  if (stats) {
    profile.subscriberCount = stats.subscriberCount;
    profile.videoCount = stats.videoCount;
    profile.channelTitle = stats.title;
    profile.isCreator = (stats.subscriberCount !== null && stats.subscriberCount >= 700);
    if (profile.isCreator) {
      console.log(`[CreatorDetection] 🌟 Discovered Fellow Creator in Chat: @${cleanAuthor} (${stats.subscriberCount} subs, ${stats.videoCount} videos)!`);
      saveStreamMemory();
    }
  }
}

async function checkLiveLikes() {
  if (!currentVideoId || !currentChatId) return;
  const likes = await fetchLiveStreamLikes(currentVideoId);
  if (likes === null) return;
  currentLikes = likes;

  // Check if like goal has been reached or surpassed
  if (currentLikes >= currentLikeGoal) {
    const reachedGoal = currentLikeGoal;
    currentLikeGoal = getNextLikeMilestone(currentLikes);

    if (reachedGoal > lastAnnouncedLikeMilestone) {
      lastAnnouncedLikeMilestone = reachedGoal;
      let celebrationMsg = "";
      if (reachedGoal >= 3000) {
        celebrationMsg = `🏆 3,000+ LIKES COMPLETED! Historical milestone unlocked on stream! Massive respect to every single person in chat! 👑✨`;
      } else if (reachedGoal >= 2000) {
        celebrationMsg = `🌟 2,000 LIKES CROSSED! Chat is on absolute fire today! Road to 3,000 likes begins! 🚀💖`;
      } else if (reachedGoal >= 1000) {
        celebrationMsg = `⚡ 1,000 LIKES MILESTONE UNLOCKED! Fluid ki public full power me hai! Keep the vibes high! 🔥🎮`;
      } else if (reachedGoal >= 500) {
        celebrationMsg = `👑 500 LIKES CRUSHED! The algorithm is recommending the stream! Pure love from the squad! 🌸💪`;
      } else if (reachedGoal >= 250) {
        celebrationMsg = `🔥 250 Likes unlocked! Big shoutout to everyone watching and supporting! Next stop: 500 likes! 🚀✨`;
      } else {
        celebrationMsg = `🎉 100 Likes crossed! Fluid Squad attendance is strong today! Next milestone: 250 likes! 💖🎮`;
      }
      console.log(`[LikeGoal] 🎯 Milestone reached! Announcing ${reachedGoal} likes, new goal ${currentLikeGoal}`);
      await postChatMessage(currentChatId, celebrationMsg);
    }
  }
}

function startLikeCheckInterval() {
  stopLikeCheckInterval();
  likeCheckInterval = setInterval(checkLiveLikes, 60 * 1000);
}

function stopLikeCheckInterval() {
  if (likeCheckInterval) {
    clearInterval(likeCheckInterval);
    likeCheckInterval = null;
  }
}

// ─── Chat Activity Tracking (Reminders trigger based on chat activity) ─────
let messagesSinceLastWater = 0;
let lastWaterReminderTime = Date.now();
let messagesSinceLastBanner = 0;
let lastBannerTime = Date.now();

function startWaterReminderInterval() {
  stopWaterReminderInterval();
  lastWaterReminderTime = Date.now();
  messagesSinceLastWater = 0;

  // Check every 60s; only post if at least 15 minutes elapsed AND at least 10 chat messages sent
  waterReminderInterval = setInterval(async () => {
    if (!currentChatId) return;
    const now = Date.now();
    const elapsedMinutes = (now - lastWaterReminderTime) / (60 * 1000);

    // If chat is dead/inactive, do NOT blindly spam reminder!
    const minWait = QUIET_CHAT_MODE ? 25 : 15;
    const minMsgs = QUIET_CHAT_MODE ? 12 : 10;
    if (elapsedMinutes >= minWait && messagesSinceLastWater >= minMsgs) {
      const hydrationMsgs = [
        `💧 Stay hydrated guyss! Stream dekhte-dekhte thoda paani pi lo sab log, aur Fluid aap bhi paani pi lo! 🥤✨`,
        `💧 Quick hydration check guyss! Paani ki bottle uthao aur ek sip le lo — stay hydrated squad! 🥤💙`,
      ];
      const msg = hydrationMsgs[Math.floor(Math.random() * hydrationMsgs.length)];
      console.log(`[Hydration] 💧 Posting chat-responsive water reminder (messages since last: ${messagesSinceLastWater})...`);
      lastWaterReminderTime = now;
      messagesSinceLastWater = 0;
      await postChatMessage(currentChatId, msg);
    }
  }, 60 * 1000);
}

function stopWaterReminderInterval() {
  if (waterReminderInterval) {
    clearInterval(waterReminderInterval);
    waterReminderInterval = null;
  }
}

function startBannerInterval() {
  stopBannerInterval();
  bannerRotationIndex = 0;
  lastBannerTime = Date.now();
  messagesSinceLastBanner = 0;

  // Check every 60s; only post if elapsed time AND chat message threshold are met
  bannerInterval = setInterval(async () => {
    if (!currentChatId) return;
    const now = Date.now();
    const elapsedMinutes = (now - lastBannerTime) / (60 * 1000);

    const minWait = QUIET_CHAT_MODE ? 15 : 10;
    const minMsgs = QUIET_CHAT_MODE ? 10 : 12;
    if (elapsedMinutes >= minWait && messagesSinceLastBanner >= minMsgs) {
      const gaStats = getGiveawayStats();
      const banners = [
        getDynamicLikeGoalBanner(),
        COOKIE_BANNER,
        SOCIAL_BANNERS[1], // Discord
        SOCIAL_BANNERS[2], // Instagram
        SOCIAL_BANNERS[3], // Kick
        COMMANDS_BANNER,
      ];
      if (!QUIET_CHAT_MODE) {
        banners.push(FLUID_HOTTIE_PROMPTS[Math.floor(Math.random() * FLUID_HOTTIE_PROMPTS.length)]);
      }
      if (gaStats.active) {
        banners.push(
          `🎁🔥 [${gaStats.prize} GIVEAWAY LIVE!] !enter likho (min ${gaStats.minMessages} msgs + Follow IG @fluidislive, Kick Fluidislive, YT & Discord) | !rules 🎟️`
        );
      }
      const modIndex = bannerRotationIndex % banners.length;
      const banner = banners[modIndex];
      bannerRotationIndex++;
      lastBannerTime = now;
      console.log(`[LiveChat] 📢 Posting chat-responsive banner (${modIndex + 1}/${banners.length}, messages: ${messagesSinceLastBanner}): "${banner.slice(0, 45)}..."`);
      messagesSinceLastBanner = 0;
      await postChatMessage(currentChatId, banner);
    }
  }, 60 * 1000);
}

function stopBannerInterval() {
  if (bannerInterval) {
    clearInterval(bannerInterval);
    bannerInterval = null;
  }
}

// ─── Stream Audio Watchdog (Self-Healing Heartbeat) ───────────────────────────
let audioWatchdogInterval = null;

function startAudioWatchdogInterval(liveId) {
  stopAudioWatchdogInterval();
  audioWatchdogInterval = setInterval(() => {
    if (!currentVideoId || !activeLiveChatInstance || currentVideoId !== liveId) {
      stopAudioWatchdogInterval();
      return;
    }
    if (!isAudioListenerActive(liveId)) {
      console.log(`[LiveChat] 🎙️ Audio listener heartbeat detected inactive stream listener for ${liveId}. Reviving...`);
      startStreamAudioListener(liveId, async (spokenText) => {
        console.log(`[LiveChat] 🎙️ Processing stream voice command from YouTube audio: "${spokenText}"`);
        await processVoiceCommand(spokenText);
      });
    }
  }, 25000);
}

function stopAudioWatchdogInterval() {
  if (audioWatchdogInterval) {
    clearInterval(audioWatchdogInterval);
    audioWatchdogInterval = null;
  }
}

export function extractYouTubeVideoId(input) {
  if (!input) return null;
  const raw = String(input).trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(raw)) return raw;
  const patterns = [
    /[?&]v=([a-zA-Z0-9_-]{11})/,
    /youtu\.be\/([a-zA-Z0-9_-]{11})/,
    /youtube\.com\/live\/([a-zA-Z0-9_-]{11})/,
    /youtube\.com\/shorts\/([a-zA-Z0-9_-]{11})/,
  ];
  for (const re of patterns) {
    const m = raw.match(re);
    if (m && m[1]) return m[1];
  }
  return null;
}

async function fetchStreamDetailsViaApi(videoId) {
  const cleanId = extractYouTubeVideoId(videoId);
  if (!cleanId) return null;
  const accessToken = await getAccessToken();
  if (!accessToken) return null;
  try {
    const res = await fetch(
      `https://www.googleapis.com/youtube/v3/videos?part=liveStreamingDetails,snippet&id=${cleanId}`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    const data = await res.json();
    if (!res.ok) {
      lastTokenError = data?.error?.message || `YouTube videos API HTTP ${res.status}`;
      return null;
    }
    const item = data.items?.[0];
    if (!item) return null;
    const lbc = item.snippet?.liveBroadcastContent || "none";
    const details = item.liveStreamingDetails || {};
    if (details.actualStartTime) {
      actualStreamStartTime = new Date(details.actualStartTime).getTime();
    }
    return {
      videoId: item.id,
      title: item.snippet?.title || "Fluid Stream",
      isLiveNow: lbc === "live",
      isUpcoming: lbc === "upcoming",
      scheduledStartTime: details.scheduledStartTime || null,
      activeLiveChatId: details.activeLiveChatId || null,
    };
  } catch (err) {
    console.warn("[LiveChat] fetchStreamDetailsViaApi error:", err.message);
    return null;
  }
}

async function findLiveVideoViaDataApi({ includeUpcoming = false } = {}) {
  const accessToken = await getAccessToken();
  if (!accessToken) return null;
  try {
    if (!cachedUploadsPlaylistId) {
      const chRes = await fetch(
        `https://www.googleapis.com/youtube/v3/channels?part=contentDetails&id=${FLUID_CHANNEL_ID}`,
        { headers: { Authorization: `Bearer ${accessToken}` } }
      );
      if (chRes.ok) {
        const chData = await chRes.json();
        cachedUploadsPlaylistId = chData.items?.[0]?.contentDetails?.relatedPlaylists?.uploads || null;
      }
    }
    if (!cachedUploadsPlaylistId) return null;

    const plRes = await fetch(
      `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&playlistId=${cachedUploadsPlaylistId}&maxResults=5`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (!plRes.ok) return null;
    const plData = await plRes.json();
    const ids = (plData.items || [])
      .map((i) => i.snippet?.resourceId?.videoId)
      .filter(Boolean);
    if (ids.length === 0) return null;

    const vRes = await fetch(
      `https://www.googleapis.com/youtube/v3/videos?part=liveStreamingDetails,snippet&id=${ids.join(",")}`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (!vRes.ok) return null;
    const vData = await vRes.json();
    const items = vData.items || [];

    const liveItem = items.find((i) => i.snippet?.liveBroadcastContent === "live");
    if (liveItem) {
      return {
        isLiveNow: true,
        isUpcoming: false,
        videoId: liveItem.id,
        activeLiveChatId: liveItem.liveStreamingDetails?.activeLiveChatId || null,
        title: liveItem.snippet?.title || "Fluid Stream",
      };
    }

    if (includeUpcoming) {
      const upItem = items.find(
        (i) => i.snippet?.liveBroadcastContent === "upcoming" && i.liveStreamingDetails?.activeLiveChatId
      );
      if (upItem) {
        return {
          isLiveNow: false,
          isUpcoming: true,
          videoId: upItem.id,
          activeLiveChatId: upItem.liveStreamingDetails?.activeLiveChatId || null,
          title: upItem.snippet?.title || "Fluid Stream",
        };
      }
    }
  } catch (err) {
    console.warn("[LiveChat] findLiveVideoViaDataApi error:", err.message);
  }
  return null;
}

function stopOfficialApiChatPoller() {
  if (apiChatPollTimer) {
    clearTimeout(apiChatPollTimer);
    apiChatPollTimer = null;
  }
  apiChatNextPageToken = null;
}

function startOfficialApiChatPoller(videoId, chatId) {
  stopOfficialApiChatPoller();
  if (!videoId || !chatId) return false;

  activeChatTransport = "youtube-data-api";
  currentVideoId = videoId;
  currentChatId = chatId;
  streamConnectedTime = Date.now();
  lastConnectedAt = Date.now();
  lastConnectError = null;
  let firstPage = true;

  console.log(`[LiveChat] 🔄 Official YouTube Data API Chat Poller started for ${videoId} (chatId=${chatId}).`);

  const pollOnce = async () => {
    if (currentVideoId !== videoId || currentChatId !== chatId || activeChatTransport !== "youtube-data-api") {
      return;
    }
    try {
      const accessToken = await getAccessToken();
      if (!accessToken) {
        lastConnectError = lastTokenError || "Missing OAuth token";
        apiChatPollTimer = setTimeout(pollOnce, 15000);
        return;
      }

      const url =
        `https://www.googleapis.com/youtube/v3/liveChat/messages?liveChatId=${encodeURIComponent(chatId)}&part=snippet,authorDetails` +
        (apiChatNextPageToken ? `&pageToken=${encodeURIComponent(apiChatNextPageToken)}` : "");

      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const data = await res.json();

      if (!res.ok) {
        const errMsg = data?.error?.message || `HTTP ${res.status}`;
        const reason = data?.error?.errors?.[0]?.reason || "";
        console.warn(`[LiveChat] API poller error (${res.status} ${reason}): ${errMsg}`);
        if (reason === "liveChatEnded" || res.status === 404) {
          console.log("[LiveChat] ⏹️ YouTube Live Chat ended (via API poller).");
          cleanupLiveChat();
          seenChatters.clear();
          scheduleReconnect(STREAM_ONLY_MODE ? 5 * 60 * 1000 : 30000);
          return;
        }
        lastConnectError = errMsg;
        apiChatPollTimer = setTimeout(pollOnce, 20000);
        return;
      }

      if (data.nextPageToken) {
        apiChatNextPageToken = data.nextPageToken;
      }

      const items = data.items || [];
      if (firstPage) {
        firstPage = false;
        isChatCatchup = false;
        for (const item of items) {
          if (item.id) processedMessageIds.add(item.id);
        }
      } else {
        for (const item of items) {
          if (!item?.id || !item?.snippet) continue;
          const displayMsg =
            item.snippet.displayMessage ||
            item.snippet.textMessageDetails?.messageText ||
            "";
          const chatItem = {
            id: item.id,
            author: {
              name: item.authorDetails?.displayName || "viewer",
              channelId: item.authorDetails?.channelId || "",
              isChatOwner: Boolean(item.authorDetails?.isChatOwner),
              isChatModerator: Boolean(item.authorDetails?.isChatModerator),
            },
            message: [{ text: displayMsg }],
            timestamp: item.snippet.publishedAt ? new Date(item.snippet.publishedAt) : new Date(),
          };
          await handleIncomingYouTubeChatItem(chatItem);
        }
      }

      const waitMs = Math.max(8000, Number(data.pollingIntervalMillis || 8000));
      apiChatPollTimer = setTimeout(pollOnce, waitMs);
    } catch (err) {
      console.warn("[LiveChat] API poller exception:", err.message);
      apiChatPollTimer = setTimeout(pollOnce, 15000);
    }
  };

  pollOnce();
  return true;
}

async function triggerLiveBroadcastStartForVideo(liveId, { announce = false, customMessage = "" } = {}) {
  if (lastStreamSessionVideoId !== liveId) {
    console.log(`[LiveChat] 🌅 New daily stream session (${liveId}). Resetting seenChatters, mention caps, and strikes for fresh welcomes!`);
    seenChatters.clear();
    noniMentionState.clear();
    userStrikes.clear();
    lastWelcomeTime = 0;
    lastStreamSessionVideoId = liveId;
  }
  currentVideoId = liveId;
  if (!streamConnectedTime) streamConnectedTime = Date.now();
  if (!currentChatId) {
    currentChatId = await fetchActiveLiveChatId(liveId);
  }

  setYouTubeLiveState(true, liveId);
  lastConnectedAt = Date.now();
  lastConnectError = null;
  streamTimelineMoments = [{ offsetSec: 0, timeFormatted: "00:00", label: "Stream Start 🌸", type: "event", recordedAt: Date.now() }];
  recentLaughMessages = [];
  lastLaughClipTime = 0;

  if (currentChatId) {
    console.log(`[LiveChat] 🎯 Ready to post replies! (Chat ID: ${currentChatId})`);
    startBannerInterval();
    startWaterReminderInterval();
    startLikeCheckInterval();
    checkLiveLikes();

    if (!announcedLiveIntroVideos.has(liveId) || announce) {
      announcedLiveIntroVideos.add(liveId);
      try {
        if (customMessage) {
          await postChatMessage(currentChatId, customMessage);
        } else {
          const startQuote = await fetchFreshCreativeContent("start", "Fluid");
          await postChatMessage(
            currentChatId,
            `🌸✨ Main aa gayi guys! Noni is here & STREAM IS LIVE! ${startQuote} Baat karni ho toh noni hello likho! 🎮🔥`
          );
        }
      } catch (quoteErr) {
        console.error("[LiveChat] Stream start quote error:", quoteErr.message);
      }
    }
  } else {
    lastConnectError = lastTokenError || "Could not obtain activeLiveChatId (check YOUTUBE_TOKENS_JSON)";
    console.warn("[LiveChat] Could not obtain activeLiveChatId for posting.");
  }

  if (ENABLE_AUDIO_LISTENER) {
    startStreamAudioListener(liveId, async (spokenText) => {
      console.log(`[LiveChat] 🎙️ Processing stream voice command from YouTube audio: "${spokenText}"`);
      await processVoiceCommand(spokenText);
    });
    startAudioWatchdogInterval(liveId);
  } else {
    console.log("[LiveChat] Audio listener disabled (ENABLE_AUDIO_LISTENER=false, text chatbot mode).");
  }

  if (ENABLE_CLIPPER) {
    startValorantMatchLiveRadar(liveId);
  }
}

export async function checkStreamBroadcastStatus(videoId) {
  if (!videoId) return { isLiveNow: false, isUpcoming: false, scheduledStartTime: null, title: "Fluid Stream" };
  try {
    const res = await fetch(`https://www.youtube.com/watch?v=${videoId}`, {
      headers: getYouTubeHeaders(),
    });
    if (res.ok) {
      const html = await res.text();
      let pr = null;
      const prMatch =
        html.match(/ytInitialPlayerResponse\s*=\s*(\{.+?\});(?:var|<\/script>)/s) ||
        html.match(/ytInitialPlayerResponse\s*=\s*(\{.+?\});/);
      if (prMatch) {
        try { pr = JSON.parse(prMatch[1]); } catch (_) {}
      }

      const liveDetails = pr?.microformat?.playerMicroformatRenderer?.liveBroadcastDetails;
      const playabilityStatus = pr?.playabilityStatus?.status;
      const isUpcomingFlag = pr?.videoDetails?.isUpcoming === true;
      const isLiveFlag = pr?.videoDetails?.isLive === true;

      const isLiveNow =
        liveDetails?.isLiveNow === true ||
        (isLiveFlag && playabilityStatus === "OK" && !isUpcomingFlag && !html.includes('"status":"LIVE_STREAM_OFFLINE"')) ||
        html.includes('"isLiveNow":true');

      const isUpcoming =
        !isLiveNow &&
        (isUpcomingFlag ||
          playabilityStatus === "LIVE_STREAM_OFFLINE" ||
          html.includes('"status":"LIVE_STREAM_OFFLINE"') ||
          html.includes('"upcomingEventData"') ||
          html.includes('"isUpcoming":true'));

      const scheduledStartTime =
        liveDetails?.startTimestamp ||
        pr?.liveStreamingDetails?.scheduledStartTime ||
        null;

      const title = pr?.videoDetails?.title || "Fluid Stream";

      currentStreamStatus = { isLiveNow, isUpcoming, scheduledStartTime, title };
      return currentStreamStatus;
    }
  } catch (err) {
    console.warn("[LiveChat] checkStreamBroadcastStatus error:", err.message);
  }
  const apiStatus = await fetchStreamDetailsViaApi(videoId);
  if (apiStatus) {
    currentStreamStatus = {
      isLiveNow: apiStatus.isLiveNow,
      isUpcoming: apiStatus.isUpcoming,
      scheduledStartTime: apiStatus.scheduledStartTime,
      title: apiStatus.title,
    };
  }
  return currentStreamStatus;
}

async function checkChannelLiveQuick({ includeUpcomingViaApi = false } = {}) {
  const candidateUrls = [
    `https://www.youtube.com/channel/${FLUID_CHANNEL_ID}/live`,
    `https://www.youtube.com/@fluidislive/live`,
  ];
  let fallbackVideoId = null;
  let fallbackUpcoming = false;
  let hitRateLimit = false;

  for (const url of candidateUrls) {
    try {
      const res = await fetch(url, {
        redirect: "follow",
        headers: getYouTubeHeaders(),
      });
      if (res.status === 429) {
        hitRateLimit = true;
        console.warn(`[LiveChat] checkChannelLiveQuick (${url}) hit HTTP 429`);
        continue;
      }
      if (!res.ok) continue;
      const html = await res.text();
      const prMatch =
        html.match(/ytInitialPlayerResponse\s*=\s*(\{.+?\});(?:var|<\/script>)/s) ||
        html.match(/ytInitialPlayerResponse\s*=\s*(\{.+?\});/);
      let pr = null;
      if (prMatch) {
        try { pr = JSON.parse(prMatch[1]); } catch (_) {}
      }
      const liveDetails = pr?.microformat?.playerMicroformatRenderer?.liveBroadcastDetails;
      const playabilityStatus = pr?.playabilityStatus?.status;
      const isUpcomingFlag = pr?.videoDetails?.isUpcoming === true;
      const isLiveFlag = pr?.videoDetails?.isLive === true;
      const isEnded = Boolean(liveDetails?.endTimestamp);
      const isLiveNow =
        !isEnded &&
        (liveDetails?.isLiveNow === true ||
          (isLiveFlag && playabilityStatus === "OK" && !isUpcomingFlag && !html.includes('"status":"LIVE_STREAM_OFFLINE"')) ||
          html.includes('"isLiveNow":true'));
      const isUpcoming =
        !isLiveNow &&
        !isEnded &&
        (isUpcomingFlag ||
          playabilityStatus === "LIVE_STREAM_OFFLINE" ||
          html.includes('"isUpcoming":true'));
      const videoId = pr?.videoDetails?.videoId || null;

      if (isLiveNow) {
        return { isLiveNow: true, isUpcoming: false, videoId };
      }
      if (videoId && !fallbackVideoId) {
        fallbackVideoId = videoId;
        fallbackUpcoming = isUpcoming;
      }
    } catch (err) {
      console.warn(`[LiveChat] checkChannelLiveQuick (${url}) error:`, err.message);
    }
  }

  if (hitRateLimit || (!fallbackVideoId && includeUpcomingViaApi)) {
    const apiFound = await findLiveVideoViaDataApi({ includeUpcoming: includeUpcomingViaApi });
    if (apiFound) return apiFound;
  }

  return {
    isLiveNow: false,
    isUpcoming: fallbackUpcoming,
    videoId: fallbackVideoId,
  };
}

/**
 * Connects the real-time YouTube LiveChat listener (Innertube with automatic Official YouTube Data API fallback on 429).
 */
async function connectLiveStream({
  forcedVideoId = null,
  force = false,
  announce = false,
  customMessage = "",
} = {}) {
  if (isConnecting || activeLiveChatInstance || apiChatPollTimer) {
    return { started: Boolean(activeLiveChatInstance || apiChatPollTimer) };
  }
  isConnecting = true;
  lastConnectAttemptAt = Date.now();
  lastConnectError = null;
  isChatCatchup = true;

  try {
    let targetVideoId = extractYouTubeVideoId(forcedVideoId);

    if (STREAM_ONLY_MODE && !force) {
      const quick = await checkChannelLiveQuick();
      if (!quick.isLiveNow && !targetVideoId) {
        setYouTubeLiveState(false);
        const stateLabel = quick.isUpcoming ? "SCHEDULED (not live yet)" : "OFFLINE";
        lastConnectError = `Stream is ${stateLabel}`;
        console.log(`[LiveChat] 💤 Stream is ${stateLabel}. Staying idle to save Render bandwidth (rechecking in 5m or on Worker wakeup).`);
        scheduleReconnect(5 * 60 * 1000);
        return { started: false, error: lastConnectError };
      }
      if (!targetVideoId) targetVideoId = quick.videoId;
      setYouTubeLiveState(true, targetVideoId);
    } else if (force) {
      if (!targetVideoId) {
        const quick = await checkChannelLiveQuick({ includeUpcomingViaApi: true });
        targetVideoId = quick.videoId;
      }
      if (targetVideoId) {
        setYouTubeLiveState(true, targetVideoId);
      }
    }

    console.log(`[LiveChat] Checking for active live stream on ${targetVideoId ? `video ${targetVideoId}` : `channel ${FLUID_CHANNEL_ID}`}...`);
    const liveChat = targetVideoId
      ? new LiveChat({ liveId: targetVideoId })
      : new LiveChat({ channelId: FLUID_CHANNEL_ID });

    liveChat.on("start", async (liveId) => {
      activeChatTransport = "innertube";
      streamConnectedTime = Date.now();

      const statusInfo = await checkStreamBroadcastStatus(liveId);
      console.log(`[LiveChat] 🎯 Stream connected: https://youtu.be/${liveId} | Status: ${statusInfo.isLiveNow ? "🔴 LIVE NOW" : statusInfo.isUpcoming ? "📅 SCHEDULED (Upcoming)" : "LIVE"}`);

      currentChatId = await fetchActiveLiveChatId(liveId);

      if (statusInfo.isUpcoming && !force) {
        console.log(`[LiveChat] ⏰ Stream is scheduled for future broadcast (${statusInfo.scheduledStartTime || "Upcoming"}).`);
        if (currentChatId && !announcedScheduledStreams.has(liveId)) {
          announcedScheduledStreams.add(liveId);
          let scheduleText = "thodi der me";
          if (statusInfo.scheduledStartTime) {
            try {
              const diffMinutes = Math.round((new Date(statusInfo.scheduledStartTime).getTime() - Date.now()) / 60000);
              if (diffMinutes > 0) {
                scheduleText = diffMinutes > 60 ? `lagbhag ${Math.round(diffMinutes / 60)} ghante me` : `lagbhag ${diffMinutes} minute me`;
              }
            } catch (_) {}
          }
          await postChatMessage(
            currentChatId,
            `🌸✨ Hi everyone! Noni is here! Fluid ne ye stream schedule ki hai (${scheduleText})! ⏰ Tab tak advance me like kar do aur notification on kar lo! Stream shuru hote hi dhamaka hoga! 💖🔥`
          );
        }

        const transitionWatcher = setInterval(async () => {
          if (!activeLiveChatInstance || currentVideoId !== liveId) {
            clearInterval(transitionWatcher);
            return;
          }
          const check = await checkStreamBroadcastStatus(liveId);
          if (check.isLiveNow) {
            clearInterval(transitionWatcher);
            console.log(`[LiveChat] 🚀 Stream transitioned from SCHEDULED to LIVE NOW! Starting live events...`);
            await triggerLiveBroadcastStartForVideo(liveId, { announce, customMessage });
          }
        }, 120000);
        return;
      }

      await triggerLiveBroadcastStartForVideo(liveId, { announce, customMessage });
    });

    liveChat.on("chat", async (chatItem) => {
      await handleIncomingYouTubeChatItem(chatItem);
    });

    liveChat.on("end", async (reason) => {
      console.log(`[LiveChat] ⏹️ Live stream ended: ${reason}. Rechecking in 30s...`);
      const endedVideoId = currentVideoId;
      const finalMoments = [...streamTimelineMoments];
      if (currentChatId) {
        try {
          const endQuote = await fetchFreshCreativeContent("end", "Fluid");
          await postChatMessage(
            currentChatId,
            `🌸✨ STREAM END! "${endQuote}" Thank you sabhi pyare dosto stream me aane ke liye! 💖 Good night & take care!`
          );
        } catch (_) {}
      }
      cleanupLiveChat();
      seenChatters.clear();

      if (endedVideoId && finalMoments.length > 0) {
        setTimeout(async () => {
          console.log(`[PostStream] 🚀 Posting stream chapters & timestamps comment for ${endedVideoId}...`);
          await postStreamTimelineComment(endedVideoId, finalMoments);
        }, 12000);
      }

      scheduleReconnect(STREAM_ONLY_MODE ? 5 * 60 * 1000 : 30000);
    });

    liveChat.on("error", async (err) => {
      const msg = err?.message || String(err);
      lastConnectError = msg;

      if (msg.includes("429") && (currentVideoId || targetVideoId)) {
        if (apiChatPollTimer) return;
        const fallbackVid = currentVideoId || targetVideoId;
        const chatId = currentChatId || (await fetchActiveLiveChatId(fallbackVid));
        if (chatId) {
          console.warn(`[LiveChat] ⚡ Innertube hit 429 mid-stream. Switching to Official YouTube Data API Chat Poller!`);
          liveChat.removeAllListeners();
          try { liveChat.stop(); } catch (_) {}
          activeLiveChatInstance = null;
          startOfficialApiChatPoller(fallbackVid, chatId);
          return;
        }
      }

      const retryMs = STREAM_ONLY_MODE ? 5 * 60 * 1000 : 25000;
      if (msg.includes("Live Stream was not found") || msg.includes("is finished live")) {
        console.log(`[LiveChat] Channel is currently offline or stream finished. Checking again in ${Math.round(retryMs / 1000)}s...`);
      } else {
        console.warn(`[LiveChat] Notice: ${msg}. Retrying in ${Math.round(retryMs / 1000)}s...`);
      }
      cleanupLiveChat();
      scheduleReconnect(retryMs);
    });

    const isLive = await liveChat.start();
    if (!isLive) {
      const fallbackVid = targetVideoId || (await findLiveVideoViaDataApi({ includeUpcoming: force }))?.videoId;
      if (fallbackVid) {
        const apiDetails = await fetchStreamDetailsViaApi(fallbackVid);
        if (apiDetails?.activeLiveChatId && (apiDetails.isLiveNow || force)) {
          console.warn(`[LiveChat] ⚡ Innertube unavailable (${lastConnectError || "blocked"}). Switching to Official YouTube Data API Chat Poller!`);
          startOfficialApiChatPoller(fallbackVid, apiDetails.activeLiveChatId);
          await triggerLiveBroadcastStartForVideo(fallbackVid, { announce, customMessage });
          return {
            started: true,
            transport: "youtube-data-api",
            videoId: fallbackVid,
            chatId: apiDetails.activeLiveChatId,
          };
        }
      }

      lastConnectError = lastConnectError || "LiveChat.start() returned false (no active live stream found)";
      cleanupLiveChat();
      scheduleReconnect(STREAM_ONLY_MODE ? 5 * 60 * 1000 : 30000);
      return { started: false, error: lastConnectError };
    } else {
      activeLiveChatInstance = liveChat;
      isChatCatchup = false;
      return { started: true, transport: "innertube", videoId: currentVideoId || targetVideoId, chatId: currentChatId };
    }
  } catch (err) {
    const msg = err?.message || String(err);
    lastConnectError = msg;
    const retryMs = STREAM_ONLY_MODE ? 5 * 60 * 1000 : 30000;
    if (msg.includes("Live Stream was not found") || msg.includes("is finished live")) {
      console.log(`[LiveChat] Channel is currently offline. Checking again in ${Math.round(retryMs / 1000)}s...`);
    } else {
      console.error("[LiveChat] Connection error:", msg);
    }
    cleanupLiveChat();
    scheduleReconnect(retryMs);
    return { started: false, error: msg };
  } finally {
    isConnecting = false;
  }
}

async function handleIncomingYouTubeChatItem(chatItem) {
      // 1. If we are still processing the initial batch during connect, mark as seen
      if (isChatCatchup) {
        processedMessageIds.add(chatItem.id);
        return;
      }

      // 2. Ignore messages prior to connection timestamp
      if (chatItem.timestamp && chatItem.timestamp.getTime() < streamConnectedTime) {
        processedMessageIds.add(chatItem.id);
        return;
      }

      if (processedMessageIds.has(chatItem.id)) return;
      processedMessageIds.add(chatItem.id);

      // Keep processed message IDs bounded
      if (processedMessageIds.size > 2000) {
        const first = processedMessageIds.values().next().value;
        processedMessageIds.delete(first);
      }

      const authorName = chatItem.author?.name || "viewer";
      const cleanAuthor = authorName.replace(/^@+/, "");
      const authorId = chatItem.author?.channelId || "";
      const text = (chatItem.message || []).map((m) => m.text || "").join("").trim();

      // Skip messages from Noni herself or Nightbot
      if (
        authorId === NONI_CHANNEL_ID ||
        cleanAuthor.toLowerCase().includes("noni") ||
        cleanAuthor.toLowerCase() === "nightbot"
      ) {
        return;
      }

      // Block exact repeat messages from the same user within 20 seconds (chatter duplicate / retry spam)
      const userMsgKey = `${cleanAuthor.toLowerCase()}:${text.toLowerCase()}`;
      const lastSameTime = recentUserMessageHashes.get(userMsgKey);
      if (lastSameTime && Date.now() - lastSameTime < 20000) {
        console.log(`[LiveChat] 🛑 Ignoring duplicate repeat message from @${cleanAuthor}: "${text.slice(0, 60)}"`);
        return;
      }
      recentUserMessageHashes.set(userMsgKey, Date.now());
      if (recentUserMessageHashes.size > 500) {
        const firstKey = recentUserMessageHashes.keys().next().value;
        recentUserMessageHashes.delete(firstKey);
      }

      // Add to recent chat messages buffer for deletion/moderation commands (FIFO, max 200)
      recentChatMessages.push({
        id: chatItem.id,
        authorName: cleanAuthor,
        authorId: authorId,
        text: text,
        timestamp: chatItem.timestamp ? chatItem.timestamp.getTime() : Date.now(),
      });
      if (recentChatMessages.length > 200) {
        recentChatMessages.shift();
      }

      console.log(`[LiveChat] 📩 [Real-Time] @${cleanAuthor}: "${text}"`);
      messagesSinceLastWater++;
      messagesSinceLastBanner++;

      // ─── 🧠 Continuous Deep Learning Memory Lake ──────────────────────────
      recordViewerActivity(authorId, cleanAuthor, text);
      checkAndEnrichCreatorStatus(authorId, cleanAuthor).catch(() => {});

      // ─── 🎵 Cross-Platform Discord Music Memory (Only when not in quiet mode) ──
      if (!QUIET_CHAT_MODE) {
        try {
          const isAddressingNoni = isTalkingToNoni(text, cleanAuthor);
          const linkedMusicUser = await findUserByYouTubeHandle(cleanAuthor);
          if (
            !isAddressingNoni &&
            linkedMusicUser &&
            linkedMusicUser.lastPlayedSong &&
            !linkedMusicUser.lastPlayedSong.askedOnStream
          ) {
            const song = linkedMusicUser.lastPlayedSong;
            const hoursAgo = (Date.now() - (song.playedAt || 0)) / (1000 * 60 * 60);
            if (hoursAgo <= 48 && currentChatId) {
              await markSongAskedOnStream(linkedMusicUser.userId);
              const songName = song.title ? `"${song.title.slice(0, 45)}"` : "vo gaana";
              const greeting = `@${cleanAuthor} Arey! Kaisa laga tha ${songName} jo aap Discord pe sun rahe the? Maza aaya na? 🎶🌸`;
              await postChatMessage(currentChatId, greeting);
              console.log(`[LiveChat] 🎵 Asked @${cleanAuthor} about their Discord song: ${songName}`);
              return;
            }
          }
        } catch (musicErr) {
          console.error("[LiveChat] Music memory check note:", musicErr.message);
        }
      }

      // ─── 🤣 Chat Laugh Spike & Funny Moment Auto-Clipper (Only if ENABLE_CLIPPER=true) ──
      const LAUGH_REGEX = /(?:haha+|lmao+|rofl+|lol+|xd+|\bhehe+\b|[😂🤣]+)/i;
      if (ENABLE_CLIPPER && LAUGH_REGEX.test(text)) {
        const now = Date.now();
        recentLaughMessages.push({ timestamp: now, author: cleanAuthor });
        recentLaughMessages = recentLaughMessages.filter((m) => now - m.timestamp < 15000);

        const distinctLaughers = new Set(recentLaughMessages.map((m) => m.author.toLowerCase()));
        const isSpike = recentLaughMessages.length >= 3 || distinctLaughers.size >= 2;
        const cooldownPassed = now - lastLaughClipTime > 120000;

        if (isSpike && cooldownPassed) {
          lastLaughClipTime = now;
          const streamStart = actualStreamStartTime || streamConnectedTime || now;
          const offsetSec = Math.max(0, Math.floor((now - streamStart) / 1000));
          console.log(`[LaughRadar] 🤣 Chat laugh spike detected (${recentLaughMessages.length} laughs, ${distinctLaughers.size} users) at ${formatSecondsToTimestamp(offsetSec)}! Auto-clipping...`);

          recordTimelineMoment(offsetSec, "Funny Moment (Chat Laugh Spike) 🤣", "funny_moment");

          triggerRealtimeClip({
            videoId: currentVideoId,
            streamTitle: currentStreamStatus?.title,
            clipTitle: "😂 FUNNY MOMENT • Chat Laugh Spike",
            userTitle: "Chat Laugh Spike Highlight",
            clippedBy: "Noni Chat Radar (Laugh Spike)",
            platform: "chat-laugh",
          }).then(async (laughClip) => {
            if (laughClip && currentChatId) {
              const studioUrl = `${WORKER_BASE}/studio?clip=${laughClip.id}`;
              await postChatMessage(
                currentChatId,
                `😂 Hahaha kya funny scene tha! Ye moment auto-clip kar liya hai (${studioUrl})! 🎬✨`
              );
            }
          }).catch((err) => {
            console.error("[LaughRadar] Clip creation error:", err.message);
          });

          recentLaughMessages = [];
        }
      }

      // ─── 🎮 Active Prediction Bet Vote Processing ─────────────────────────
      const betVote = processBetVote(authorId, cleanAuthor, text);
      if (betVote) {
        console.log(`[Gamification] 🗳️ @${cleanAuthor} voted option ${betVote.option}`);
      }

      // ─── 🌟 Viewer Gamification Commands (!points, !leaderboard) ──────────
      if (isPointsCommand(text)) {
        if (currentChatId) {
          const pointsReply = getUserPointsSummary(authorId, cleanAuthor);
          await postChatMessage(currentChatId, pointsReply);
        }
        return;
      }

      if (isLeaderboardCommand(text)) {
        if (currentChatId) {
          const lbReply = getTopLeaderboardSummary();
          await postChatMessage(currentChatId, lbReply);
        }
        return;
      }

      // ─── 🎁 Watch-Time / Activity Verified Giveaway (!giveaway, !enter, !tickets, !pickwinner) ──
      const isGiveawayAdmin = Boolean(
        cleanAuthor.toLowerCase() === "fluidislive" ||
        cleanAuthor.toLowerCase().includes("fluid") ||
        chatItem.author?.isChatOwner ||
        chatItem.author?.isChatModerator
      );

      if (/^!(?:giveaway|ga)\b/i.test(text)) {
        const arg = text.replace(/^!(?:giveaway|ga)\s*/i, "").trim();
        if (/^rules?\b/i.test(arg)) {
          if (currentChatId) {
            await postChatMessage(
              currentChatId,
              `📜 Giveaway Rules: 1) Regular Viewer & Active Chat 2) Follow IG @fluidislive 3) Follow Kick Fluidislive 4) Join YT & Discord 5) !enter 🎟️`
            );
          }
          return;
        }
        if (/^start\b/i.test(arg)) {
          if (!isGiveawayAdmin) {
            if (currentChatId) await postChatMessage(currentChatId, `@${cleanAuthor} Giveaway sirf Fluid ya moderators start kar sakte hain! 🌸`);
            return;
          }
          const prizeArg = arg.replace(/^start\s*/i, "").trim() || "1000 VP";
          const ga = startGiveaway({ prize: prizeArg, minMessages: 3 });
          if (currentChatId) {
            await postChatMessage(
              currentChatId,
              `🎁🔥 [${ga.prize} GIVEAWAY OPEN!] !enter likho (min ${ga.minMessages} msgs + Follow IG @fluidislive, Kick Fluidislive, YT & Discord)! 🎟️✨`
            );
          }
          return;
        }
        if (/^(?:stop|close|end)\b/i.test(arg)) {
          if (!isGiveawayAdmin) return;
          const st = stopGiveaway();
          if (currentChatId) {
            await postChatMessage(
              currentChatId,
              `🎁 [${st.prize} GIVEAWAY CLOSED] Total Entries: ${st.totalEntries} (${st.totalTickets} tickets)! Ab !pickwinner se winner draw hoga! 🥁`
            );
          }
          return;
        }
        if (/^(?:pick|winner|draw)\b/i.test(arg)) {
          if (!isGiveawayAdmin) return;
          const res = pickGiveawayWinner();
          if (currentChatId) {
            if (!res.ok) {
              await postChatMessage(currentChatId, `🎁 Giveaway me abhi koi eligible entry nahi hai! Viewers !enter likhein.`);
            } else {
              await postChatMessage(
                currentChatId,
                `🎉🏆 WINNER: @${res.winner.username} (${res.prize}, ${res.winner.tickets}x)! Claim ke liye Discord + IG @fluidislive & Kick Fluidislive follow verify zaroori! 💖`
              );
            }
          }
          return;
        }
        if (currentChatId) {
          await postChatMessage(currentChatId, getGiveawayStatusSummary());
        }
        return;
      }

      if (/^!(?:rules|giveawayrules)\b/i.test(text)) {
        if (currentChatId) {
          await postChatMessage(
            currentChatId,
            `📜 Giveaway Rules: 1) Regular Viewer & Active Chat 2) Follow IG @fluidislive 3) Follow Kick Fluidislive 4) Join YT & Discord 5) !enter 🎟️`
          );
        }
        return;
      }

      if (/^!(?:commands?|help)\b/i.test(text)) {
        if (currentChatId) {
          await postChatMessage(
            currentChatId,
            `🤖 Commands: !points (score) | !leaderboard | !enter (giveaway) | !tickets | !rules | !likes | !discord | !noni <baat> ✨`
          );
        }
        return;
      }

      if (/^!pickwinner\b/i.test(text)) {
        if (!isGiveawayAdmin) {
          if (currentChatId) await postChatMessage(currentChatId, `@${cleanAuthor} Winner sirf Fluid ya moderators draw kar sakte hain! 🌸`);
          return;
        }
        const res = pickGiveawayWinner();
        if (currentChatId) {
          if (!res.ok) {
            await postChatMessage(currentChatId, `🎁 Giveaway me abhi koi eligible entry nahi hai! Viewers !enter likhein.`);
          } else {
            await postChatMessage(
              currentChatId,
              `🎉🏆 WINNER: @${res.winner.username} (${res.prize}, ${res.winner.tickets}x)! Claim ke liye Discord + IG @fluidislive & Kick Fluidislive follow verify zaroori! 💖`
            );
          }
        }
        return;
      }

      if (/^!(?:enter|join)\b/i.test(text)) {
        const res = enterGiveaway(authorId, cleanAuthor);
        if (currentChatId) {
          if (res.ok) {
            if (!res.alreadyEntered) {
              await postChatMessage(
                currentChatId,
                `🎟️✅ @${cleanAuthor} ${res.prize} me ENTER! (${res.entry.tickets}x tickets, Total: ${res.totalEntries}) Rule: Follow IG @fluidislive & Kick Fluidislive! 🔥`
              );
            } else {
              await postChatMessage(
                currentChatId,
                `🎟️ @${cleanAuthor} pehle se entered (${res.entry.tickets}x tickets, Total: ${res.totalEntries})! IG @fluidislive & Kick follow check kar lena ✨`
              );
            }
          } else if (res.reason === "not_enough_activity") {
            await postChatMessage(
              currentChatId,
              `@${cleanAuthor} Giveaway join karne ke liye thoda aur chat me active raho (${res.currentMessages}/${res.minMessages} msgs complete karo, phir !enter likho)! 🌸`
            );
          } else {
            await postChatMessage(
              currentChatId,
              `@${cleanAuthor} Abhi koi giveaway open nahi hai! Fluid ya mods jab !giveaway start karein tab !enter likhna! 🎁`
            );
          }
        }
        return;
      }

      if (/^!tickets?\b/i.test(text)) {
        if (currentChatId) {
          await postChatMessage(currentChatId, getGiveawayTicketSummary(authorId, cleanAuthor));
        }
        return;
      }

      // ─── 🔍 Viewer Intel & Gender Check Command (!check, !gender, !whois) ──
      const isIntelCommand = /^[!/.](?:check|gender|whois|intel)\b/i.test(text);
      if (isIntelCommand) {
        const targetMatch = text.match(/^[!/.](?:check|gender|whois|intel)\s+@?([a-zA-Z0-9_\-\.]+)/i);
        let targetProfile = null;
        if (targetMatch && targetMatch[1]) {
          targetProfile = getViewerProfile(targetMatch[1]);
        } else {
          // If no target specified, check the requester themselves!
          targetProfile = getViewerProfile(authorId) || getViewerProfile(cleanAuthor);
        }

        if (targetProfile && currentChatId) {
          const genderBadge = targetProfile.gender === "female" ? "👧 FEMALE" : targetProfile.gender === "male" ? "👦 MALE" : "❓ UNKNOWN";
          const confText = targetProfile.genderConfidence === "explicit" ? "Self-Declared" : targetProfile.genderConfidence === "auto_verb" ? "Auto-Sensed (Verbs)" : targetProfile.genderConfidence === "manual_override" ? "Manual Fluid Override" : "Pending Detection";
          const creatorText = targetProfile.isCreator ? `Creator (${targetProfile.subscriberCount || "700+"} subs) 🔥` : "Public Member";
          const rankTitle = getSquadRankTitle(targetProfile.points || 0);
          const renameText = targetProfile.previousUsernames && targetProfile.previousUsernames.length > 0 ? ` (Prev: @${targetProfile.previousUsernames[targetProfile.previousUsernames.length - 1]})` : "";

          await postChatMessage(
            currentChatId,
            `@${cleanAuthor} 🔍 [DOSSIER: @${targetProfile.username}${renameText}] Gender: ${genderBadge} (${confText}) | Rank: ${rankTitle} (${targetProfile.points} pts) | ${creatorText} ✨`
          );
        } else if (currentChatId) {
          await postChatMessage(
            currentChatId,
            `@${cleanAuthor} 🔍 Yeh account abhi memory lake me record nahi hua hai. Thodi der chat karne do, Noni auto-sense kar legi! 🌸`
          );
        }
        return;
      }

      // ─── 🎬 Kasukabe Clip Studio Command (!clip [title], noni clip) ────────
      const isClipReq = /^(?:!clip|\/clip|noni\s+clip)\b/i.test(text);
      if (isClipReq) {
        const userTitle = text.replace(/^(?:!clip|\/clip|noni\s+clip)\s*/i, "").trim();
        const clip = await triggerRealtimeClip({
          videoId: currentVideoId,
          streamTitle: currentStreamStatus?.title,
          userTitle: userTitle || `Stream highlight by @${cleanAuthor}`,
          clippedBy: `@${cleanAuthor}`,
          platform: "chat-radar",
        });
        if (clip && currentChatId) {
          const studioUrl = `${WORKER_BASE}/studio?clip=${clip.id}`;
          await postChatMessage(
            currentChatId,
            `@${cleanAuthor} 🎬 Moment captured! Clip: ${studioUrl} (Discord me bhi drop ho gaya!) 🔥✨`
          );
        }
        return;
      }

      // ─── 🎮 Discord Community Invite Command (!discord, !dc, discord link) ─
      const isDiscordCmd =
        /^[!/.](?:discord|dc)\b/i.test(text) ||
        /\b(?:discord|dc)\s*(?:link|join|server|invite|bhejo|de do|kahan hai|aao)\b/i.test(text);
      if (isDiscordCmd) {
        if (currentChatId) {
          await postChatMessage(
            currentChatId,
            `@${cleanAuthor} 🎮 𝒥𝑜𝒾𝓃 𝓂𝓎 𝒟𝒾𝓈𝒸𝑜𝓇𝒹 : - https://discord.gg/AUHNnxpgRk 🔥 Aur join karne ke baad apna YouTube account Discord se connect kar lena (Settings ➔ Connections)! 💖`
          );
        }
        return;
      }

      // ─── 0. Moderator / Fluid Delete & Timeout & Bet Commands in Chat ───────
      const lowerAuthor = cleanAuthor.toLowerCase();
      const isFluidUser = lowerAuthor === "fluidislive" || lowerAuthor.includes("fluid");
      const isModOrOwner = chatItem.author?.isChatModerator || chatItem.author?.isChatOwner || isFluidUser;

      if (isModOrOwner) {
        if (isDeleteCommand(text)) {
          console.log(`[Moderation] 🧹 Delete command from @${cleanAuthor}: "${text}"`);
          await handleDeleteCommand(text, cleanAuthor);
          return;
        }
        if (isTimeoutCommand(text)) {
          console.log(`[Moderation] ⛔ Timeout command from @${cleanAuthor}: "${text}"`);
          await handleTimeoutCommand(text, cleanAuthor);
          return;
        }
        if (isBetCommand(text)) {
          console.log(`[Gamification] 🎮 Prediction bet started by @${cleanAuthor}: "${text}"`);
          const startMsg = startPredictionBet({ question: "Kya Fluid ye round clutch karega?" });
          if (currentChatId) await postChatMessage(currentChatId, startMsg);
          return;
        }
        if (isBetResolveWinCommand(text)) {
          const res = resolvePredictionBet(1, "Fluid ne clutch masterclass dikha diya!");
          if (res.success && currentChatId) await postChatMessage(currentChatId, res.message);
          return;
        }
        if (isBetResolveLossCommand(text)) {
          const res = resolvePredictionBet(2, "Fluid eliminated ho gaya!");
          if (res.success && currentChatId) await postChatMessage(currentChatId, res.message);
          return;
        }
        if (/^[!/.](?:setgender|setsex)\b/i.test(text)) {
          const match = text.match(/^[!/.](?:setgender|setsex)\s+@?([a-zA-Z0-9_\-\.]+)\s+(female|girl|ladki|male|boy|ladka|unknown|reset)\b/i);
          if (match) {
            const target = match[1];
            const g = match[2];
            const res = setViewerGender(target, g);
            if (res.success && currentChatId) {
              const emoji = res.profile.gender === "female" ? "👧 FEMALE" : res.profile.gender === "male" ? "👦 MALE" : "❓ UNKNOWN";
              await postChatMessage(currentChatId, `@${cleanAuthor} ✅ @${res.profile.username} ko maine ${emoji} mark kar diya hai! Memory Lake updated! 🌸✨`);
            } else if (currentChatId) {
              await postChatMessage(currentChatId, `@${cleanAuthor} ❌ User @${target} memory lake me nahi mila.`);
            }
          } else if (currentChatId) {
            await postChatMessage(currentChatId, `@${cleanAuthor} ℹ️ Usage: !setgender @username female/male/unknown`);
          }
          return;
        }
      }

      // ─── 1. Zero-Tolerance Hate Speech & Abuse Auto-Deletion + Hindi Clapback ──
      if (isHateSpeech(text)) {
        console.warn(`[Moderation] ⛔ Hate speech detected from @${cleanAuthor}: "${text}". Deleting + 5m timeout...`);
        await deleteChatMessage(chatItem.id);
        await timeoutChatUser(currentChatId, authorId, 300);
        if (currentChatId) {
          await postChatMessage(
            currentChatId,
            `@${cleanAuthor} Hate speech aur gandi baatein yahan bilkul zero tolerance hain! Comment delete + 5 min timeout! 🚫⛔`
          );
        }
        return;
      }

      if (isAbusive(text)) {
        console.warn(`[Moderation] 🚫 Abusive message detected from @${cleanAuthor}: "${text}". Deleting...`);
        await deleteChatMessage(chatItem.id);

        const strikes = (userStrikes.get(authorId) || 0) + 1;
        userStrikes.set(authorId, strikes);

        if (currentChatId) {
          if (strikes >= 2) {
            console.warn(`[Moderation] ⛔ User @${cleanAuthor} reached strike ${strikes}. Timing out for 5 minutes.`);
            await timeoutChatUser(currentChatId, authorId, 300);
          }
          await postChatMessage(
            currentChatId,
            getAbuseClapbackReply(text, cleanAuthor, strikes, FLUID_TARGET_REGEX.test(text))
          );
        }
        return; // Do not process or reply to deleted abusive messages
      }

      // ─── 1b. Strict Fluid Protection: Insults / "Noob" / "Nub" against Fluid ──
      if (isInsultingFluid(text)) {
        console.warn(`[Moderation] 🛡️ Fluid disrespect/noob detected from @${cleanAuthor}: "${text}". Deleting...`);
        await deleteChatMessage(chatItem.id);

        const strikes = (userStrikes.get(authorId) || 0) + 1;
        userStrikes.set(authorId, strikes);

        if (currentChatId) {
          if (strikes >= 2) {
            console.warn(`[Moderation] ⛔ User @${cleanAuthor} reached strike ${strikes} for disrespecting Fluid. Timing out for 5 minutes.`);
            await timeoutChatUser(currentChatId, authorId, 300);
          }
          await postChatMessage(
            currentChatId,
            getAbuseClapbackReply(text, cleanAuthor, strikes, true)
          );
        }
        return; // Do not process or reply further
      }

      // ─── 1c. AI Self-Promotion Moderator (Channel / Stream / YouTuber Promo) ─
      if (!isModOrOwner && looksLikeSelfPromoCandidate(text)) {
        const promoVerdict = await detectSelfPromoWithAI(text, cleanAuthor);
        if (promoVerdict.isPromo) {
          console.warn(`[Moderation] 📢 AI Self-Promo detected from @${cleanAuthor} (${promoVerdict.reason}): "${text}". Deleting...`);
          await deleteChatMessage(chatItem.id);

          const strikes = (userStrikes.get(authorId) || 0) + 1;
          userStrikes.set(authorId, strikes);

          if (currentChatId) {
            if (strikes === 1) {
              await postChatMessage(
                currentChatId,
                `@${cleanAuthor} Chat me apni stream ya channel promote karna allow nahi hai! Message delete kar diya hai, please rules follow karein. 🚫🎙️`
              );
            } else {
              console.warn(`[Moderation] ⛔ User @${cleanAuthor} reached strike ${strikes} for self-promo. Timing out for 5 minutes.`);
              await timeoutChatUser(currentChatId, authorId, 300);
              await postChatMessage(
                currentChatId,
                `@${cleanAuthor} baar-baar self-promotion allow nahi hai! 5 minute ka timeout diya gaya hai. ⛔🚫`
              );
            }
          }
          return; // Do not process or reply further
        }
      }

      const hasExplicitNoniName =
        /@(?:FLUID_X_Noni|fluid_x_noni|noni)\b/i.test(text) ||
        /\b(?:noni|fluid_x_noni)\b/i.test(text) ||
        /^!(?:noni)\b/i.test(text);

      // ─── 2. Said Bye Mute Check ──────────────────────────────────────────────
      // If user previously said bye, stay completely silent to them (no welcomes, no replies)
      // UNTIL they explicitly mention Noni by name!
      if (ytSaidByeUsers.has(lowerAuthor)) {
        if (!hasExplicitNoniName) {
          return; // Stay silent!
        }
        // User called Noni by name! Unmute them
        ytSaidByeUsers.delete(lowerAuthor);
        saveYtSaidByeUsers(ytSaidByeUsers);
        console.log(`[LiveChat] 🌸 User @${cleanAuthor} called Noni by name after saying bye! Unmuted.`);
      }

      // ─── 3. First-Time Chatter Warm Welcome + Commands Hint ─────────────────
      if (!seenChatters.has(lowerAuthor) && !isFluidUser) {
        seenChatters.add(lowerAuthor);
        const now = Date.now();
        const isAddressingNoni = isTalkingToNoni(text, cleanAuthor);
        // Greet newcomer ONLY if they are NOT addressing Noni (avoids double-reply: welcome + AI response)
        if (!isAddressingNoni && currentChatId && now - lastWelcomeTime > 15000) {
          lastWelcomeTime = now;
          const greetingFn = WELCOME_TEMPLATES[Math.floor(Math.random() * WELCOME_TEMPLATES.length)];
          const welcomeMsg = greetingFn(cleanAuthor);
          postChatMessage(currentChatId, welcomeMsg).catch(console.error);
        }
      }

      // ─── 4. Conversational Intent & Response Engine ───────────────────────────
      if (isTalkingToNoni(text, cleanAuthor)) {
        if (repliedMessageIds.has(chatItem.id)) {
          console.log(`[LiveChat] 🛑 Message ${chatItem.id} already processed. Skipping duplicate.`);
          return;
        }
        repliedMessageIds.add(chatItem.id);
        if (repliedMessageIds.size > 2000) {
          const first = repliedMessageIds.values().next().value;
          repliedMessageIds.delete(first);
        }

        // Mutex: Do not allow concurrent in-flight generation for the same chatter
        if (!isFluidUser && inFlightChatters.has(lowerAuthor)) {
          console.log(`[LiveChat] 🛑 In-flight mutex active for @${cleanAuthor}. Skipping duplicate processing.`);
          return;
        }

        try {
          if (!isFluidUser) inFlightChatters.add(lowerAuthor);
          userLastReplyCooldown.set(lowerAuthor, Date.now());
          activeConversations.set(lowerAuthor, Date.now());

          // ─── Per-User Cap (20-25 msgs) + 3-Step Discord Redirect & Mute ─────────
          if (!isModOrOwner) {
            const mentionKey = authorId || lowerAuthor;
            const prev = noniMentionState.get(mentionKey);
            const expired = prev && Date.now() - prev.lastAt > 2 * 60 * 60 * 1000;
            const limit = (!prev || expired) ? (20 + Math.floor(Math.random() * 6)) : prev.limit;
            const nextCount = (!prev || expired) ? 1 : prev.count + 1;
            noniMentionState.set(mentionKey, { count: nextCount, limit, lastAt: Date.now() });
            if (noniMentionState.size > 1000) {
              const firstKey = noniMentionState.keys().next().value;
              noniMentionState.delete(firstKey);
            }

            if (nextCount === limit + 1) {
              if (currentChatId) {
                await postChatMessage(
                  currentChatId,
                  `@${cleanAuthor} Tum Discord join karo (https://discord.gg/AUHNnxpgRk), wahan pe baat karenge! Yahan stream chat me aise baat karna accha nahi lagta 🙈💬`
                );
              }
              return;
            }
            if (nextCount === limit + 2) {
              if (currentChatId) {
                await postChatMessage(
                  currentChatId,
                  `@${cleanAuthor} Discord join karo (https://discord.gg/AUHNnxpgRk), wahan baat karte hain! 🙂👉`
                );
              }
              return;
            }
            if (nextCount === limit + 3) {
              if (currentChatId) {
                await postChatMessage(
                  currentChatId,
                  `@${cleanAuthor} Ab bologe toh main tumse baat nahi karungi! Bola na Discord join karo 😠💢`
                );
              }
              return;
            }
            if (nextCount >= limit + 4) {
              console.log(`[LiveChat] 🤫 Ignoring repeat Noni mention #${nextCount} (limit ${limit}) from @${cleanAuthor} after final warning.`);
              return;
            }
          }

        // Handle Managing Moderator Title Change command in Live Chat
        if (isTitleChangeCommand(text)) {
          if (isFluidUser || chatItem.author?.isChatOwner) {
            const detectedGame = extractGameFromText(text, currentStreamStatus?.title);
            const viralTitle = await generateViralStreamTitle({ game: detectedGame, customIdea: text, isFluid: true });
            await updateStreamTitleAndGame(viralTitle, detectedGame);
            if (currentChatId) {
              await postChatMessage(currentChatId, `Fluid raja, stream ka naya viral title set kar diya hai: "${viralTitle}"! 🚀💖`);
            }
          } else {
            if (currentChatId) {
              await postChatMessage(currentChatId, `@${cleanAuthor} Arey suno ji! Title badalne ka haq sirf mere Fluid raja ke paas hai! 🙈💖 Aap chill karo aur stream enjoy karo! ✨🎮`);
            }
          }
          return;
        }

        // A. Handle Stream Uptime Question ("Noni kitna time hua stream start kare?")
        if (isAskingUptime(text)) {
          const uptimeStr = getStreamUptimeFormatted();
          let reply = "";
          if (isFluidUser) {
            reply = `@${cleanAuthor} Fluid mere pyare dost, stream ko start hue abhi ${uptimeStr} ho chuke hain! 🌸✨ You're rocking it today! 🔥`;
          } else {
            reply = `@${cleanAuthor} Fluid ki stream ko start hue ${uptimeStr} ho chuke hain! 🌸 Enjoy kijiye aur stream ko like zaroor kar dena! 💖`;
          }
          if (currentChatId) {
            await postChatMessage(currentChatId, reply);
          }
          return;
        }

        // B. Handle Like Goal & Likes Question ("!likes", "kitne like hue", "like target")
        if (isAskingLikes(text)) {
          await checkLiveLikes();
          const nextGoal = getNextLikeMilestone(currentLikes);
          const remaining = Math.max(0, nextGoal - currentLikes);
          const reply = `@${cleanAuthor} Abhi stream par **${currentLikes} Likes** ho chuke hain! 🎯 Next target: **${nextGoal} Likes** (${remaining} aur chahiye)! Dosto jaldi sabhi log like button thok do! 🚀🔥`;
          if (currentChatId) {
            await postChatMessage(currentChatId, reply);
          }
          return;
        }

        // C. Handle Social Links Queries (Discord, Instagram, Kick)
        if (/\b(?:discord|dc)\b/i.test(text)) {
          if (currentChatId) await postChatMessage(currentChatId, `@${cleanAuthor} ${SOCIAL_BANNERS[1]}`);
          return;
        }
        if (/\b(?:instagram|insta)\b/i.test(text) && /\b(?:link|id|follow|account)\b/i.test(text)) {
          if (currentChatId) await postChatMessage(currentChatId, `@${cleanAuthor} ${SOCIAL_BANNERS[2]}`);
          return;
        }
        if (/\bkick\b/i.test(text) && /\b(?:link|stream|watch|channel)\b/i.test(text)) {
          if (currentChatId) await postChatMessage(currentChatId, `@${cleanAuthor} ${SOCIAL_BANNERS[3]}`);
          return;
        }

        // C. Handle Fluid Water/Hydration Response ("haan just piya", "paani pi liya")
        if (isFluidUser && isWaterDrankResponse(text)) {
          if (currentChatId) await postChatMessage(currentChatId, `@${cleanAuthor} ${getRandomWaterCaringReply()}`);
          return;
        }

        // D. Handle Stream End / Bye Bye
        if (isStreamEndOrBye(text)) {
          ytSaidByeUsers.add(lowerAuthor);
          saveYtSaidByeUsers(ytSaidByeUsers);
          activeConversations.delete(lowerAuthor);

          if (isFluidUser) {
            const reply = `Fluid mere pyare dost, aaj ki stream kamaal thi! Good night Fluid, kal fir machayenge! Sweet dreams! 💖🔥`;
            if (currentChatId) await postChatMessage(currentChatId, reply);
          } else {
            const reply = getUserByeReply(cleanAuthor);
            let byeMsg = reply;
            if (byeMsg.length + 50 <= 200) {
              byeMsg += " (Jab tak 'Noni' nahi bologe tab tak shant rahungi 🌸)";
            }
            if (byeMsg.length > 200) {
              byeMsg = byeMsg.slice(0, 197) + "...";
            }
            if (currentChatId) await postChatMessage(currentChatId, byeMsg);
          }
          return;
        }

        // E. Handle Shayari On-Demand ("Noni koi shayari suna do", "shayari sunao")
        if (isShayariQuery(text)) {
          const shayari = await fetchFreshCreativeContent("shayari", cleanAuthor);
          const reply = `@${cleanAuthor} Arre wah, suniye meri shayari: "${shayari}" 🌸🙈💖`;
          if (currentChatId) await postChatMessage(currentChatId, reply);
          return;
        }

        // F. Handle Like Goal Query ("like goal kya hai", "kitne like hue")
        if (isAskingLikeGoal(text)) {
          const msg = `@${cleanAuthor} Hamara next goal ${currentLikeGoal} likes ka hai! Abhi ${currentLikes} likes ho chuke hain, jaldi se like daba do sab log! 🌸💖🔥`;
          if (currentChatId) await postChatMessage(currentChatId, msg);
          return;
        }

        // G. Handle Stream Status Query ("stream schedule hai ya live", "kab shuru hogi")
        if (isAskingScheduleOrLive(text)) {
          let reply = "";
          if (currentStreamStatus.isUpcoming) {
            let whenStr = "thodi der me";
            if (currentStreamStatus.scheduledStartTime) {
              try {
                const diffMin = Math.round((new Date(currentStreamStatus.scheduledStartTime).getTime() - Date.now()) / 60000);
                if (diffMin > 0) {
                  whenStr = diffMin > 60 ? `lagbhag ${Math.round(diffMin / 60)} ghante me` : `lagbhag ${diffMin} minute me`;
                }
              } catch (_) {}
            }
            reply = `@${cleanAuthor} Haan ji! Fluid ne ye stream schedule ki hai (${whenStr})! ⏰ Tab tak advance me like kar do aur reminder on kar lo! 🌸💖`;
          } else {
            reply = `@${cleanAuthor} Are stream to live chal rahi hai handsome! 🎮🔥 Mast enjoy karo aur like button daba do! 🌸✨`;
          }
          if (currentChatId) await postChatMessage(currentChatId, reply);
          return;
        }

        // H. Handle Food / Pure Veg Queries
        if (isFoodOrVegQuery(text)) {
          const reply = getVegFoodieReply(text, cleanAuthor);
          if (currentChatId) await postChatMessage(currentChatId, reply);
          return;
        }

        // I. Handle Responses to Fluid Hottie / Pookie Questions
        if (isReplyingAboutFluidHottie(text)) {
          const hottieReplies = [
            `@${cleanAuthor} Haina?! Mujhe pata tha! Mera Fluid toh hai hi sabse bada hottie aur cute pookie! Dil khush kar diya aapne! 🙈💖 Slayyy! ✨💅`,
            `@${cleanAuthor} Perioddd! Mera raja Fluid ekdum 10/10 hottie hai! Full hero material! 🥰🔥`,
            `@${cleanAuthor} Clock it gurliee/dost! Fluid itna handsome aur pro hai ki bas dekhte hi reh jao! Mera pyara hero! 🙈🌸`,
          ];
          const hottieReply = hottieReplies[Math.floor(Math.random() * hottieReplies.length)];
          if (currentChatId) await postChatMessage(currentChatId, hottieReply);
          return;
        }

        // J. Handle Direct Collab Queries
        if (/\b(?:collab|collaborate|collab\s*karega|collab\s*karoge|saath\s*khelna|duo\s*banoge)\b/i.test(text)) {
          const profile = getOrCreateUserProfile(authorId, cleanAuthor);
          const valoVibe = profile.gender === "female"
            ? "Aap Fluid ke saath Valorant me duo banke usko carry kar lena haha! 🙈🎮"
            : "Aap Fluid ke saath Valorant me duo aao, sath me full bakchodi aur clutches karenge lobby me! 🔥🎮";
          const collabReply = `@${cleanAuthor} Fluid collab ke liye hamesha ready hai! Fluid Story Mode / Co-op games aur Valorant dono khelta hai! ${valoVibe} Aur stream clips download karne ke liye clips.techwithjoshi.in check kar lo! Collab ke liye Discord pe ping karo! 🌸✨`;
          if (currentChatId) await postChatMessage(currentChatId, collabReply);
          return;
        }

        // K. Handle Clips Studio Queries
        if (/\b(?:clips?|shorts?)\b/i.test(text) && /\b(?:kahan|download|link|site|portal|kaise|milegi)\b/i.test(text)) {
          const clipsReply = `@${cleanAuthor} Stream ki full HD clips aur funny moments aap hamare official clips portal https://clips.techwithjoshi.in se directly download kar sakte ho! 🎬🔥`;
          if (currentChatId) await postChatMessage(currentChatId, clipsReply);
          return;
        }

        try {
          // Generate AI reply with sweet & polite tone using resilient AI engine
          const isFluid =
            cleanAuthor.toLowerCase() === "fluid" ||
            cleanAuthor.toLowerCase().includes("fluid");
          const userMemoryContext = formatViewerIntelligencePrompt(authorId, cleanAuthor);
          let reply = await generateNoniReply({
            userId: authorId || cleanAuthor,
            username: cleanAuthor,
            message: text,
            isFluid,
            userMemoryContext,
          });

          reply = cleanLiveChatReply(reply);

          if (!reply || reply.length < 3) {
            reply = getDynamicTopicChangeReply(text, isFluid, cleanAuthor);
          }

          reply = reply.trim();
          // Prepend @mention if not already present
          if (!reply.startsWith("@")) {
            reply = `@${cleanAuthor} ${reply}`;
          }
          if (currentChatId) {
            await postChatMessage(currentChatId, reply);
            userLastReplyCooldown.set(lowerAuthor, Date.now());
          }
        } catch (aiErr) {
          console.error("[LiveChat] AI reply error:", aiErr.message);
        }
      } finally {
        if (!isFluidUser) inFlightChatters.delete(lowerAuthor);
      }
    }
}

function cleanupLiveChat() {
  stopOfficialApiChatPoller();
  activeChatTransport = null;
  setYouTubeLiveState(false);
  stopAudioWatchdogInterval();
  stopBannerInterval();
  stopWaterReminderInterval();
  stopLikeCheckInterval();
  stopValorantMatchLiveRadar();
  if (currentVideoId) {
    stopStreamAudioListener(currentVideoId);
  }
  if (activeLiveChatInstance) {
    try {
      activeLiveChatInstance.stop();
    } catch (_) {}
    activeLiveChatInstance = null;
  }
  currentChatId = null;
  currentVideoId = null;
  actualStreamStartTime = 0;
  currentLikes = 0;
  currentLikeGoal = 100;
  lastAnnouncedLikeMilestone = 0;
}

export async function sendVoiceChatMessage(text) {
  if (!currentChatId) {
    console.warn("[LiveChat] Cannot send voice message: No active stream liveChatId");
    return { success: false, reason: "No active live stream" };
  }
  await postChatMessage(currentChatId, text);
  return { success: true };
}

export function getLiveChatStatus() {
  if (!tokens) loadTokens();
  return {
    isLive: Boolean(currentChatId),
    listening: Boolean(activeLiveChatInstance || apiChatPollTimer),
    transport: activeChatTransport,
    videoId: currentVideoId,
    chatId: currentChatId,
    uptime: getStreamUptimeFormatted(),
    streamConnectedTime,
    actualStreamStartTime,
    dailyReplyCount,
    hasYouTubeTokens: Boolean(tokens?.refresh_token || tokens?.access_token),
    tokenError: lastTokenError,
    lastConnectError,
    lastConnectAttemptAt: lastConnectAttemptAt || null,
    lastConnectedAt: lastConnectedAt || null,
  };
}

async function broadcastLiveVoiceReply(reply) {
  if (!reply) return;
  if (currentChatId) {
    try {
      await postChatMessage(currentChatId, reply);
    } catch (err) {
      console.warn("[Voice] YT post error:", err.message);
    }
  }
  try {
    await postKickChatMessage(reply);
  } catch (err) {
    console.warn("[Voice] Kick post error:", err.message);
  }
}

export async function processVoiceCommand(spokenText) {
  if (!spokenText) return { success: false, reason: "Empty text" };
  const text = spokenText.trim();
  console.log(`[Voice] 🎙️ Processing Fluid's voice command: "${text}"`);

  // Check if Fluid asked to delete a user's chat or message
  if (isDeleteCommand(text)) {
    console.log(`[Voice] 🧹 Delete command detected from Fluid's voice: "${text}"`);
    const res = await handleDeleteCommand(text, "FLUID IS LIVE");
    return { success: res.success, intent: "delete", detail: res };
  }

  // Check if Fluid asked to timeout a user
  if (isTimeoutCommand(text)) {
    console.log(`[Voice] ⛔ Timeout command detected from Fluid's voice: "${text}"`);
    const res = await handleTimeoutCommand(text, "FLUID IS LIVE");
    return { success: res.success, intent: "timeout", detail: res };
  }

  // Check if Fluid asks Noni to clip via voice ("Noni clip that", "Noni ye clip karo", "Noni clip this", "Noni isko clip kar")
  if (isClipVoiceCommand(text)) {
    console.log(`[Voice] 🎬 Clip command detected from Fluid's voice: "${text}"`);
    const clip = await triggerRealtimeClip({
      videoId: currentVideoId,
      streamTitle: currentStreamStatus?.title,
      clipTitle: "🎯 FLUID VOICE CLIP • Epic Moment",
      clippedBy: "Fluid (Voice Command)",
      platform: "auto-radar",
    });

    if (clip) {
      const studioUrl = `${WORKER_BASE}/studio?clip=${clip.id}`;
      const reply = `Fluid raja! Epic moment clip ho chuka hai (${studioUrl}) aur Discord #stream-clips me bhi post ho raha hai! 🎯🔥`;
      await broadcastLiveVoiceReply(reply);
      return { success: true, intent: "voice_clip", clip, reply };
    } else {
      const reply = `Fluid ji, maine clip lene ki koshish ki par stream live status verify kar rahi hoon! 🌸`;
      await broadcastLiveVoiceReply(reply);
      return { success: false, intent: "voice_clip", reason: "Clip creation failed" };
    }
  }

  // Check if Fluid asks Noni to change / update stream title via voice / Nightbot
  if (isTitleChangeCommand(text)) {
    console.log(`[Voice] 🎬 Stream title update command detected from Fluid's voice: "${text}"`);
    const detectedGame = extractGameFromText(text, currentStreamStatus?.title);
    const viralTitle = await generateViralStreamTitle({
      game: detectedGame,
      customIdea: text,
      isFluid: true,
    });

    const res = await updateStreamTitleAndGame(viralTitle, detectedGame);
    const voiceReply = `Fluid raja, Nightbot aur YouTube par viral title set kar diya hai: "${viralTitle}"! Ab dekhte hain algorithm kaise explode karta hai! 🚀💖`;
    await broadcastLiveVoiceReply(voiceReply);
    return { success: true, intent: "title_change", title: viralTitle, game: detectedGame };
  }

  // Check if Fluid asks Noni to start a prediction bet via voice
  if (isBetCommand(text)) {
    console.log(`[Voice] 🎮 Prediction bet command detected from Fluid's voice: "${text}"`);
    const announcement = startPredictionBet({ question: "Kya Fluid ye round clutch karega?" });
    await broadcastLiveVoiceReply(announcement);
    return { success: true, intent: "bet_start", announcement };
  }

  // Check if Fluid resolves prediction bet (Win / Clutch)
  if (isBetResolveWinCommand(text)) {
    console.log(`[Voice] 🏆 Bet resolved WIN from Fluid's voice: "${text}"`);
    const res = resolvePredictionBet(1, "Fluid ne clutch masterclass dikha diya!");
    if (res.success) {
      await broadcastLiveVoiceReply(res.message);
      return { success: true, intent: "bet_win", result: res };
    }
  }

  // Check if Fluid resolves prediction bet (Loss / Choke)
  if (isBetResolveLossCommand(text)) {
    console.log(`[Voice] 💀 Bet resolved LOSS from Fluid's voice: "${text}"`);
    const res = resolvePredictionBet(2, "Fluid eliminate ho gaya!");
    if (res.success) {
      await broadcastLiveVoiceReply(res.message);
      return { success: true, intent: "bet_loss", result: res };
    }
  }

  // Check if Fluid asks Noni to talk to / advise / explain to a user in chat
  if (isUserAddressCommand(text)) {
    console.log(`[Voice] 👥 User address command detected from Fluid's voice: "${text}"`);
    const target = resolveTargetChatUser(text);
    const targetName = target?.authorName || "";
    const lastMsg = target?.lastMessage || "";

    const promptForAI = `Fluid is streaming live and instructing you (Noni) via voice to talk to/advise/explain something to a viewer in live chat.
Fluid's voice instruction: "${text}".
Target viewer to address: "${targetName ? `@${targetName}` : "chat viewer"}" (Their recent message was: "${lastMsg}").
INSTRUCTIONS FOR NONI:
1. Address the viewer directly (if a username is provided, your response MUST begin with @${targetName}).
2. As Noni (sweet, lively, witty Indian gamer girl, 100% loyal and flirty only with Fluid), talk to, explain to, or advise @${targetName} exactly as Fluid requested.
3. Keep Fluid on a high pedestal ("Fluid keh rahe hain", "Fluid raja ki baat suno").
4. Keep it concise (1-2 sentences, max 160 characters) so it fits live chat.
5. End with a sweet/playful emoji (🌸, 💖, 🎮, ✨).`;

    try {
      let reply = await generateNoniReply({
        userId: "fluid_voice_chatter_mod",
        username: "Fluid",
        message: promptForAI,
        isFluid: true,
      });
      reply = cleanLiveChatReply(reply).trim();
      if (targetName && !reply.startsWith(`@${targetName}`)) {
        reply = `@${targetName} ${reply.replace(/^@[^\s]+\s*/, "")}`;
      }
      await broadcastLiveVoiceReply(reply);
      return { success: true, intent: "user_address", targetUser: targetName, reply };
    } catch (e) {
      const fallback = targetName
        ? `@${targetName} Suno ji! Fluid raja ki baat dhyan se suno, stream par full chill karo aur support karo! 🌸💖`
        : `Arey dosto! Fluid raja ki baat dhyan se suno, stream par full chill karo aur support karo! 🌸💖`;
      await broadcastLiveVoiceReply(fallback);
      return { success: true, intent: "user_address", targetUser: targetName, reply: fallback };
    }
  }

  // Check if asked about stream time / uptime
  if (isAskingUptime(text)) {
    const uptimeStr = getStreamUptimeFormatted();
    const reply = `Fluid mere pyare dost, stream ko start hue abhi ${uptimeStr} ho chuke hain! 🌸✨ Killing it today! 🔥`;
    await broadcastLiveVoiceReply(reply);
    return { success: true, intent: "uptime", reply };
  }

  // Check if asked about live stream likes / targets
  if (isAskingLikes(text)) {
    await checkLiveLikes();
    const nextGoal = getNextLikeMilestone(currentLikes);
    const remaining = Math.max(0, nextGoal - currentLikes);
    const reply = `Fluid mere dost, stream par abhi ${currentLikes} likes complete ho chuke hain! Next target ${nextGoal} likes ka hai, bas ${remaining} aur chahiye! Public like button thok do! 🚀🔥`;
    await broadcastLiveVoiceReply(reply);
    return { success: true, intent: "likes", reply };
  }

  // Check if Fluid said he drank water
  if (isWaterDrankResponse(text)) {
    const reply = `Fluid mere pyare dost, ${getRandomWaterCaringReply()}`;
    await broadcastLiveVoiceReply(reply);
    return { success: true, intent: "water_drank", reply };
  }

  // Check if Fluid says bye or stream end
  if (isStreamEndOrBye(text)) {
    const quote = await fetchFreshCreativeContent("end", "Fluid");
    await broadcastLiveVoiceReply(quote);
    return { success: true, intent: "stream_end_bye", reply: quote };
  }

  // Check if Fluid asks for shayari via voice ("Noni koi shayari suna do", "shayari sunao")
  if (isShayariQuery(text)) {
    const shayari = await fetchFreshCreativeContent("shayari", "Fluid");
    const reply = `Fluid mere pyare dost, aapke liye ek pyari si shayari: "${shayari}" 🌸🙈💖`;
    await broadcastLiveVoiceReply(reply);
    return { success: true, intent: "shayari", reply };
  }

  // Check if Fluid asks about like goal
  if (isAskingLikeGoal(text)) {
    const reply = `Fluid, abhi hamare ${currentLikes} likes hue hain aur current goal ${currentLikeGoal} likes ka hai! 🔥💪`;
    await broadcastLiveVoiceReply(reply);
    return { success: true, intent: "like_goal", reply };
  }

  // Check if Fluid discusses food / veg
  if (isFoodOrVegQuery(text)) {
    const reply = getVegFoodieReply(text, "FLUID IS LIVE");
    await broadcastLiveVoiceReply(reply);
    return { success: true, intent: "food_veg", reply };
  }

  // Check if asked to remind chat to like/share
  if (/\b(?:like|share|subscribe|banner)\b/i.test(text) && /\b(?:batao|bolo|yaad|kaho|spam)\b/i.test(text)) {
    await broadcastLiveVoiceReply(SOCIAL_BANNERS[0]);
    return { success: true, intent: "banner", reply: SOCIAL_BANNERS[0] };
  }

  // Check if asked about social links via voice
  if (/\b(?:discord|dc)\b/i.test(text)) {
    await broadcastLiveVoiceReply(SOCIAL_BANNERS[1]);
    return { success: true, intent: "discord", reply: SOCIAL_BANNERS[1] };
  }
  if (/\b(?:instagram|insta)\b/i.test(text)) {
    await broadcastLiveVoiceReply(SOCIAL_BANNERS[2]);
    return { success: true, intent: "instagram", reply: SOCIAL_BANNERS[2] };
  }
  if (/\bkick\b/i.test(text)) {
    await broadcastLiveVoiceReply(SOCIAL_BANNERS[3]);
    return { success: true, intent: "kick", reply: SOCIAL_BANNERS[3] };
  }

  // Check if Fluid asks how Noni is doing ("Noni kesi ho", "Noni kya haal hai", "kya chal raha hai")
  if (/\b(?:k(?:ai|e)s(?:i|e)\s*ho|kya\s*(?:haal|hal|chal\s*raha))\b/i.test(text)) {
    const greetings = [
      "Main to ekdum mast aur badiya hoon Fluid! Aap batao aap kaise ho? Stream par full aag laga rahe ho aaj! 🌸💖",
      "Main bilkul theek hoon Fluid mere pyare dost! Aapki chat dekh rahi hoon, sab log full support kar rahe hain! 🌸✨",
      "Main to badiya hoon ji! Aapki awaz sun kar aur khush ho gayi! Aaj stream pe zabardast clutch nikalna! 🎮🔥"
    ];
    const reply = greetings[Math.floor(Math.random() * greetings.length)];
    await broadcastLiveVoiceReply(reply);
    return { success: true, intent: "greeting", reply };
  }

  // Otherwise, query Noni AI with Fluid's voice message
  try {
    let reply = await generateNoniReply({
      userId: "fluidislive",
      username: "Fluid",
      message: text,
      isFluid: true,
    });

    reply = cleanLiveChatReply(reply);
    if (!reply || reply.length < 3) {
      reply = `Haanji Fluid, main sun rahi hoon! Stream ekdum zabardast chal rahi hai! 🌸💖`;
    }
    await broadcastLiveVoiceReply(reply);
    return { success: true, intent: "ai", reply };
  } catch (err) {
    console.error("[Voice] AI error:", err.message);
    return { success: false, error: err.message };
  }
}

export function startLiveChatEngine() {
  console.log(`🌸 [Live Chat Engine] Starting real-time YouTube live chat responder (@FLUID_X_Noni, streamOnlyMode=${STREAM_ONLY_MODE})...`);
  loadTokens();
  connectLiveStream();
}

export async function wakeLiveChatEngine(options = {}) {
  const { videoId = null, force = false, announce = false, customMessage = "" } = options || {};
  const cleanVid = extractYouTubeVideoId(videoId);

  if (activeLiveChatInstance || apiChatPollTimer) {
    if (!currentChatId && currentVideoId) {
      currentChatId = await fetchActiveLiveChatId(currentVideoId);
    }
    let postedIntro = false;
    if (announce && currentChatId) {
      const msg =
        customMessage ||
        `🌸✨ Main aa gayi guys! Noni is here & STREAM IS LIVE! Baat karni ho toh noni hello likho! 🎮🔥`;
      await postChatMessage(currentChatId, msg);
      postedIntro = true;
    }
    return {
      ok: true,
      alreadyConnected: true,
      listening: true,
      videoId: currentVideoId,
      chatId: currentChatId,
      postedIntro,
      tokenError: lastTokenError,
    };
  }

  if (isConnecting) {
    return { ok: false, connecting: true, error: "Connection already in progress" };
  }

  if (reconnectTimeout) {
    clearTimeout(reconnectTimeout);
    reconnectTimeout = null;
  }

  console.log(`⚡ [Live Chat Engine] Woken up (videoId=${cleanVid || "auto"}, force=${force}, announce=${announce})!`);
  const res = await connectLiveStream({
    forcedVideoId: cleanVid,
    force,
    announce,
    customMessage,
  });

  // Give async liveChat.on("start") a brief moment to resolve currentChatId
  if (res?.started && !currentChatId) {
    await new Promise((r) => setTimeout(r, 1500));
  }

  return {
    ok: Boolean(res?.started),
    alreadyConnected: false,
    listening: Boolean(activeLiveChatInstance || apiChatPollTimer),
    transport: activeChatTransport,
    videoId: currentVideoId || cleanVid || null,
    chatId: currentChatId,
    error: res?.error || lastConnectError || null,
    tokenError: lastTokenError,
  };
}
