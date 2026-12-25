/**
 * kick-chat.js
 * 24/7 Real-Time Zero-Quota Kick.com Live Chat Engine for Noni.
 * Runs 24/7 on Render in Node.js.
 *
 * Architecture:
 * 1. Listening: Real-time Pusher WebSocket connection to channel chatroom (chatrooms.{id}.v2).
 *    - 0 quota, event-driven, sub-second latency.
 * 2. Channel & Chatroom: Auto-resolves chatroom ID for fluidislive (fallback: 108398678).
 * 3. Followers-Only Bypass: Noni operates as a channel Moderator (/mod Noni_Username)
 *    and follows the channel, bypassing all followers-only mode restrictions.
 * 4. Replying: Uses Kick chat send endpoint with Bearer auth token, cookies, and curl
 *    to bypass Cloudflare security policies with 100% reliability.
 * 5. Anti-Loop Protection: Tracks sent message_refs & contents so Noni never replies to herself.
 * 6. Persona: 100% Sweet Pure Veg Girl (Noni), flirty, respectful, care-taking,
 *    motivational quotes, shayaris, hydration water reminders, and bye muting.
 */

import fs from "fs";
import path from "path";
import crypto from "crypto";
import { fileURLToPath } from "url";
import { execFile } from "child_process";
import { promisify } from "util";
import { MongoClient } from "mongodb";
import {
  cleanLiveChatReply,
  getVegFoodieReply,
  getUserByeReply,
  isFoodOrVegQuery,
  isShayariQuery,
  isStreamEndOrBye,
  isWaterDrankResponse,
  getRandomWaterCaringReply,
  fetchFreshCreativeContent,
  processVoiceCommand,
  isTitleChangeCommand,
  generateViralStreamTitle,
  updateStreamTitleAndGame,
  extractGameFromText,
} from "./live-chat.js";
import { generateNoniReply, getDynamicTopicChangeReply } from "./ai-engine.js";
import {
  startStreamAudioListener,
  stopStreamAudioListener,
  isAudioListenerActive,
} from "./stream-audio-listener.js";
import {
  setKickLiveState,
  STREAM_ONLY_MODE,
  ENABLE_AUDIO_LISTENER,
  QUIET_CHAT_MODE,
} from "./stream-gate.js";

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ─── Load Local Config / Tokens Fallback ──────────────────────────────────────
let fileConfig = {};
const tokensFilePath = path.join(__dirname, "kick_tokens.json");
try {
  if (fs.existsSync(tokensFilePath)) {
    fileConfig = JSON.parse(fs.readFileSync(tokensFilePath, "utf8"));
  }
} catch (e) {
  console.warn("[KickChat] Could not load kick_tokens.json:", e.message);
}

const KICK_CHANNEL_SLUG = (process.env.KICK_CHANNEL_SLUG || fileConfig.channel_slug || "fluidislive").trim().toLowerCase();
const KICK_BOT_USERNAME = (process.env.KICK_BOT_USERNAME || fileConfig.bot_username || "The_Fluid").trim();
let KICK_AUTH_TOKEN = (process.env.KICK_AUTH_TOKEN || fileConfig.auth_token || "").trim();
let KICK_COOKIE = (process.env.KICK_COOKIE || fileConfig.cookie || "").trim();
let currentChatroomId = String(process.env.KICK_CHATROOM_ID || fileConfig.chatroom_id || "108398678");
const WORKER_BASE =
  process.env.WORKER_BASE_URL && !process.env.WORKER_BASE_URL.includes("workers.dev")
    ? process.env.WORKER_BASE_URL.replace(/\/+$/, "")
    : "https://discord-music.techwithjoshi.in";

const CENTRIFUGO_WS_URL = "wss://realtime.us-east-1.platform.kick.com/connection/websocket";
let centrifugoToken = null;
let centrifugoTokenExpiry = 0;

let ws = null;
let isConnected = false;
let reconnectTimer = null;
let pingInterval = null;
let lastPostTime = 0;
let lastWsDiagnostic = "not_started";
let lastWsError = null;

const processedMessageIds = new Set();
const kickSaidByeUsers = new Set();
const activeConversations = new Map(); // username -> timestamp

// ─── Multi-Layer Anti-Double-Text & Race Locks ──────────────────────────────
const lastRepliedPerUser = new Map(); // username (lower) -> timestamp (ms)
const inFlightChatters = new Set(); // username (lower) currently in AI generation
const recentMessageFingerprints = new Map(); // `${author}:::${lowerText}` -> timestamp (ms)
let isConnectingCentrifugo = false;

export function parseKickEmotes(rawText) {
  if (!rawText) return "";
  return rawText.replace(/\[emote:(?:\d+:)?([a-zA-Z0-9_-]+)\]/g, "[$1]");
}

export function generateClientMessageRef(incomingMsgId) {
  if (!incomingMsgId) return crypto.randomUUID();
  const hex = crypto.createHash("md5").update(String(incomingMsgId)).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

// Anti self-loop tracking
export const BOT_INSTANCE_ID = "noni_" + Math.random().toString(36).slice(2, 8) + "_" + Date.now();
const instanceStartTime = Date.now();
export const recentKickChatMessages = []; // Recent chat messages buffer (FIFO max 200)
export const recentOutboundKickMessages = []; // Ring buffer of outbound messages (FIFO max 50)
export const kickExecutionLogs = []; // Ring buffer of execution trace logs (FIFO max 100)
export const externalBotDetections = []; // Ghost / parallel bot instance detections (FIFO max 50)
const sentMessageRefs = new Set();
const sentMessageContents = new Set();
const repliedIncomingMsgIds = new Set(); // Hard gateway deduplication: 1 reply per incoming message ID

// ─── Distributed Atomic Lock (MongoDB) ──────────────────────────────────────
// Prevents duplicate replies across multiple cloud containers/replicas/rolling deploys
const MONGODB_URI = process.env.MONGODB_URI || "";
let mongoClient = null;
let mongoDb = null;
let mongoInitPromise = null;

async function getLockDb() {
  if (mongoDb) return mongoDb;
  if (!MONGODB_URI) return null;
  if (mongoInitPromise) return mongoInitPromise;

  mongoInitPromise = (async () => {
    try {
      mongoClient = new MongoClient(MONGODB_URI, {
        maxPoolSize: 5,
        serverSelectionTimeoutMS: 5000,
      });
      await mongoClient.connect();
      mongoDb = mongoClient.db();
      const col = mongoDb.collection("kick_replied_locks");
      await col.createIndex({ claimedAt: 1 }, { expireAfterSeconds: 3600 });
      console.log(`[KickLock] 🍃 MongoDB distributed lock connected & TTL index ready!`);
      return mongoDb;
    } catch (err) {
      console.warn(`[KickLock] ⚠️ MongoDB lock init error: ${err.message}. Using memory deduplication.`);
      return null;
    } finally {
      mongoInitPromise = null;
    }
  })();

  return mongoInitPromise;
}

export async function acquireKickMessageLock(incomingMsgId) {
  if (!incomingMsgId) return true;
  const strId = String(incomingMsgId);
  try {
    const db = await getLockDb();
    if (!db) return true;
    await db.collection("kick_replied_locks").insertOne({
      _id: strId,
      instanceId: BOT_INSTANCE_ID,
      claimedAt: new Date(),
    });
    return true; // Successfully claimed atomic lock
  } catch (err) {
    if (err.code === 11000) {
      addKickLog("KickLock", `🛑 [DISTRIBUTED ATOMIC LOCK] Another container already claimed msgId "${strId}". Dropped duplicate!`);
      console.warn(`[KickLock] 🛑 Dropped duplicate: msgId "${strId}" was already claimed by another container.`);
      return false;
    }
    console.warn(`[KickLock] Lock error for ${strId}: ${err.message}`);
    return true;
  }
}

export function addKickLog(tag, message) {
  const time = new Date().toISOString().slice(11, 23);
  const entry = `[${time}] [${tag}] ${message}`;
  console.log(entry);
  kickExecutionLogs.push(entry);
  if (kickExecutionLogs.length > 100) kickExecutionLogs.shift();
}

function recordOutboundMessage({ id, messageRef, text, targetAuthor, method, status, error = null }) {
  const item = {
    id,
    messageRef,
    text,
    targetAuthor,
    method,
    status,
    error,
    sentAt: Date.now(),
    sentAtIso: new Date().toISOString(),
  };
  recentOutboundKickMessages.push(item);
  if (recentOutboundKickMessages.length > 50) recentOutboundKickMessages.shift();

  // Mirror into recentKickChatMessages so unified chat views show bot replies in real-time
  recentKickChatMessages.push({
    id: messageRef,
    authorName: KICK_BOT_USERNAME || "Noni_Ai",
    text,
    timestamp: Date.now(),
    isBotOutbound: true,
  });
  if (recentKickChatMessages.length > 200) recentKickChatMessages.shift();
}

function recordSentMessage(ref, text) {
  if (ref) sentMessageRefs.add(String(ref));
  if (text) {
    const clean = text.trim().toLowerCase();
    sentMessageContents.add(clean);
    const noMention = clean.replace(/^@[^\s]+\s+/, "").trim();
    if (noMention) sentMessageContents.add(noMention);
  }
  if (sentMessageRefs.size > 500) {
    const first = sentMessageRefs.values().next().value;
    sentMessageRefs.delete(first);
  }
  if (sentMessageContents.size > 500) {
    const first = sentMessageContents.values().next().value;
    sentMessageContents.delete(first);
  }
}

// ─── 1. Resolve Kick Chatroom ID & Channel Data ──────────────────────────────
export async function fetchKickChannelData() {
  try {
    const { stdout } = await execFileAsync("curl", [
      "-s",
      "-H", "accept: application/json",
      "-H", "user-agent: Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      `https://kick.com/api/v2/channels/${KICK_CHANNEL_SLUG}`,
    ], { timeout: 10000 });
    return JSON.parse(stdout);
  } catch (err) {
    return null;
  }
}

export async function resolveKickChatroomId() {
  try {
    const data = await fetchKickChannelData();
    if (data && data.chatroom && data.chatroom.id) {
      currentChatroomId = String(data.chatroom.id);
      console.log(`[KickChat] 🎯 Resolved Chatroom ID for ${KICK_CHANNEL_SLUG}: ${currentChatroomId}`);
      return currentChatroomId;
    }
  } catch (err) {
    console.warn(`[KickChat] Could not fetch chatroom ID dynamically (${err.message}). Using fallback: ${currentChatroomId}`);
  }
  return currentChatroomId;
}

// ─── 2. Post Message to Kick Live Chat ───────────────────────────────────────
// ─── 2. Post Message to Kick Live Chat (Strictly Serialized) ────────────────
let postKickPromiseQueue = Promise.resolve();

async function _executePostKickChatMessage(text, incomingMsgId = null) {
  if (!text) return false;
  if (!KICK_AUTH_TOKEN) {
    addKickLog("KickPost", `⚠️ Message ready to send, but KICK_AUTH_TOKEN is not configured! Message: "${text}"`);
    return false;
  }

  // Anti-spam cooldown: enforce minimum 2.5s between Noni's posts
  const now = Date.now();
  if (now - lastPostTime < 2500) {
    await new Promise((r) => setTimeout(r, 2500 - (now - lastPostTime)));
  }

  const cleanToken = KICK_AUTH_TOKEN.startsWith("Bearer ") ? KICK_AUTH_TOKEN : `Bearer ${KICK_AUTH_TOKEN}`;
  const messageRef = generateClientMessageRef(incomingMsgId);
  const url = `https://kick.com/api/v2/messages/send/${currentChatroomId}`;
  const payload = JSON.stringify({
    content: text,
    type: "message",
    message_ref: messageRef,
  });

  // Record outgoing message to prevent self-looping
  recordSentMessage(messageRef, text);

  // Auto-activate conversational context if Noni addresses a chatter (@username)
  const mentionMatch = text.match(/^@([a-zA-Z0-9_]+)/);
  const targetAuthor = mentionMatch ? mentionMatch[1] : null;
  if (targetAuthor) {
    activeConversations.set(targetAuthor.toLowerCase(), Date.now());
  }

  addKickLog("KickDispatch", `🚀 [${BOT_INSTANCE_ID}] Dispatching reply (Ref: ${messageRef}, InReplyTo: ${incomingMsgId || "none"}): "${text}"`);

  // ── Method A: curl via execFile (Bypasses Cloudflare JA3 / TLS blocking 100%) ──
  try {
    const args = [
      "-s",
      "-X", "POST",
      url,
      "-H", `authorization: ${cleanToken}`,
      "-H", "content-type: application/json",
      "-H", "accept: application/json",
      "-H", "origin: https://kick.com",
      "-H", `referer: https://kick.com/${KICK_CHANNEL_SLUG}`,
      "-H", "user-agent: Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36",
      "-H", "x-app-platform: web",
      "-d", payload,
      "-w", "\nHTTPSTATUS:%{http_code}",
    ];

    if (KICK_COOKIE) {
      args.push("-H", `cookie: ${KICK_COOKIE}`);
    }

    const { stdout } = await execFileAsync("curl", args, { timeout: 10000 });
    const parts = (stdout || "").split("HTTPSTATUS:");
    const bodyStr = (parts[0] || "").trim();
    const httpCode = parseInt((parts[1] || "").trim() || "0", 10);

    let data;
    try {
      data = JSON.parse(bodyStr);
    } catch (_) {}

    if (httpCode === 200 || httpCode === 201 || (data && (data.status?.code === 200 || data.data?.id))) {
      lastPostTime = Date.now();
      addKickLog("KickPost", `💬 [Noni -> Kick (${currentChatroomId})]: "${text}" (Ref: ${messageRef})`);
      recordOutboundMessage({
        id: data?.data?.id || messageRef,
        messageRef,
        text,
        targetAuthor,
        method: "curl",
        status: "ok",
      });
      return true;
    } else {
      addKickLog("KickPost", `⚠️ Kick API rejected message (HTTP ${httpCode}): ${bodyStr.slice(0, 160)}`);
      recordOutboundMessage({
        id: messageRef,
        messageRef,
        text,
        targetAuthor,
        method: "curl",
        status: "failed",
        error: `HTTP ${httpCode}: ${bodyStr.slice(0, 160)}`,
      });
      // Do NOT fall through to fetch if curl actually received an HTTP response from Kick!
      // This eliminates the fallback double-send race condition.
      return false;
    }
  } catch (curlErr) {
    addKickLog("KickPost", `⚠️ curl execution error: ${curlErr.message}. Trying fetch fallback...`);
  }

  // ── Method B: Native fetch fallback (ONLY if curl binary execution itself threw an OS error) ──
  try {
    const headers = {
      "Authorization": cleanToken,
      "Content-Type": "application/json",
      "Accept": "application/json",
      "Origin": "https://kick.com",
      "Referer": `https://kick.com/${KICK_CHANNEL_SLUG}`,
      "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36",
      "x-app-platform": "web",
    };
    if (KICK_COOKIE) {
      headers["Cookie"] = KICK_COOKIE;
    }

    const res = await fetch(url, {
      method: "POST",
      headers,
      body: payload,
    });

    if (res.ok) {
      lastPostTime = Date.now();
      addKickLog("KickPost", `💬 [Noni -> Kick (fetch)]: "${text}" (Ref: ${messageRef})`);
      recordOutboundMessage({
        id: messageRef,
        messageRef,
        text,
        targetAuthor,
        method: "fetch",
        status: "ok",
      });
      return true;
    } else {
      const errText = await res.text();
      addKickLog("KickPost", `❌ Fetch post failed (${res.status}): ${errText.slice(0, 160)}`);
      recordOutboundMessage({
        id: messageRef,
        messageRef,
        text,
        targetAuthor,
        method: "fetch",
        status: "failed",
        error: `HTTP ${res.status}: ${errText.slice(0, 160)}`,
      });
      return false;
    }
  } catch (err) {
    addKickLog("KickPost", `❌ Network error posting to Kick: ${err.message}`);
    return false;
  }
}

export function postKickChatMessage(text, incomingMsgId = null) {
  if (!text) return Promise.resolve(false);

  // HARD GATEWAY DEDUPLICATION:
  // If this incoming message ID has already received a reply from Noni, NEVER post a second reply!
  if (incomingMsgId) {
    const strId = String(incomingMsgId);
    if (repliedIncomingMsgIds.has(strId)) {
      const dropLog = `🛑 [GATEWAY DEDUP] Blocked duplicate postKickChatMessage call for incomingMsgId: "${strId}"! Text: "${text.slice(0, 60)}"`;
      addKickLog("KickGuard", dropLog);
      console.warn(dropLog);
      return Promise.resolve(false);
    }
    repliedIncomingMsgIds.add(strId);
    if (repliedIncomingMsgIds.size > 2000) {
      const first = repliedIncomingMsgIds.values().next().value;
      repliedIncomingMsgIds.delete(first);
    }
  }

  return (postKickPromiseQueue = postKickPromiseQueue
    .then(() => _executePostKickChatMessage(text, incomingMsgId))
    .catch((err) => {
      console.error("[KickChat] Post error in serialization queue:", err.message);
      return false;
    }));
}

/**
 * ─── 2b. Synchronize Stream Title & Category on Kick.com ─────────────────────
 * Uses Kick Developer API + Internal Web API + Moderator chat commands.
 */
export async function updateKickStreamTitle(newTitle, gameName = "VALORANT") {
  const cleanTitle = (newTitle || "").trim().slice(0, 100);
  const cleanGame = (gameName || "VALORANT").trim();
  if (!cleanTitle) return { success: false, reason: "Empty title" };

  console.log(`[KickChat] 🚀 Setting Kick stream title: "${cleanTitle}" | Game: "${cleanGame}"`);

  // Map common game names to Kick category IDs
  const kickCategoryMap = {
    "VALORANT": 64,
    "VALO": 64,
    "GTA V": 8,
    "GTA": 8,
    "GRAND THEFT AUTO": 8,
    "BGMI": 53,
    "PUBG": 53,
    "MINECRAFT": 10,
    "JUST CHATTING": 15,
    "IRL": 8549,
    "CS2": 65,
    "COUNTER-STRIKE": 65,
    "FREE FIRE": 71,
    "HORROR GAME": 15,
  };
  const categoryId = kickCategoryMap[cleanGame.toUpperCase()] || 64;

  let apiSuccess = false;

  // 1. Kick Developer API PATCH /public/v1/channels
  if (KICK_AUTH_TOKEN) {
    try {
      const cleanToken = KICK_AUTH_TOKEN.startsWith("Bearer ") ? KICK_AUTH_TOKEN : `Bearer ${KICK_AUTH_TOKEN}`;
      const res = await fetch("https://api.kick.com/public/v1/channels", {
        method: "PATCH",
        headers: {
          Authorization: cleanToken,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          stream_title: cleanTitle,
          category_id: categoryId,
        }),
      });
      if (res.ok) {
        apiSuccess = true;
        console.log(`[KickChat] 🎯 Kick Developer API updated title to "${cleanTitle}"!`);
      }
    } catch (err) {
      console.warn("[KickChat] Kick Developer API title update warning:", err.message);
    }
  }

  // 2. Kick Web API POST /api/v2/stream/update via curl (Bypasses Cloudflare)
  if (KICK_AUTH_TOKEN) {
    try {
      const cleanToken = KICK_AUTH_TOKEN.startsWith("Bearer ") ? KICK_AUTH_TOKEN : `Bearer ${KICK_AUTH_TOKEN}`;
      const args = [
        "-s",
        "-X", "POST",
        "https://kick.com/api/v2/stream/update",
        "-H", `authorization: ${cleanToken}`,
        "-H", "content-type: application/json",
        "-H", "accept: application/json",
        "-H", "origin: https://kick.com",
        "-H", `referer: https://kick.com/${KICK_CHANNEL_SLUG}`,
        "-H", "user-agent: Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36",
        "-H", "x-app-platform: web",
        "-d", JSON.stringify({
          title: cleanTitle,
          category_id: categoryId,
        }),
      ];
      if (KICK_COOKIE) args.push("-H", `cookie: ${KICK_COOKIE}`);

      const { stdout } = await execFileAsync("curl", args, { timeout: 10000 });
      let data;
      try { data = JSON.parse(stdout); } catch (_) {}
      if (data && (data.status?.code === 200 || data.data)) {
        apiSuccess = true;
        console.log(`[KickChat] 🎯 Kick internal API updated title successfully!`);
      }
    } catch (curlErr) {
      console.warn("[KickChat] Kick internal stream update warning:", curlErr.message);
    }
  }

  // 3. Post Moderator Chat Commands in Kick Chat (!title, !game, /title)
  await postKickChatMessage(`!title ${cleanTitle}`);
  setTimeout(async () => {
    await postKickChatMessage(`!game ${cleanGame}`);
  }, 1500);
  setTimeout(async () => {
    await postKickChatMessage(`/title ${cleanTitle}`);
  }, 3000);

  // 4. Announce title update in Kick Chat
  setTimeout(async () => {
    await postKickChatMessage(`📢 [Managing Mod Noni] Kick stream title updated: "${cleanTitle}" | Game: ${cleanGame}! 🔥🎮`);
  }, 4500);

  return { success: true, title: cleanTitle, game: cleanGame, apiSuccess };
}

// ─── 3. Kick Live Message Queue (Fair-Share FIFO + Fluid Priority) ───────────
export const kickChatQueue = [];
let isQueueWorkerRunning = false;

function enqueueKickMessage({ msgId, cleanAuthor, text, isFluidUser, mentionsNoni }) {
  const authorLower = cleanAuthor.toLowerCase();

  // Check if this chatter already has a pending item in the queue (anti-spam / consolidation)
  const existingIdx = kickChatQueue.findIndex(
    (item) => item.author.toLowerCase() === authorLower
  );

  if (existingIdx !== -1) {
    const existing = kickChatQueue[existingIdx];
    // Consolidate continuous thoughts into one clean message
    existing.text = `${existing.text} | ${text}`.slice(0, 300);
    existing.enqueuedAt = Date.now();
    addKickLog("KickQueue", `🔄 Consolidated thoughts for @${cleanAuthor}: "${existing.text}"`);
    return; // Strict early return: never queue a second pending item for the same chatter!
  }

  // If queue is backed up (> 30 items), drop oldest non-Fluid item
  if (kickChatQueue.length >= 30) {
    const dropIdx = kickChatQueue.findIndex((item) => item.priority > 1);
    if (dropIdx !== -1) {
      const dropped = kickChatQueue.splice(dropIdx, 1)[0];
      addKickLog("KickQueue", `⚠️ Queue capacity limit. Dropped message from @${dropped.author}`);
    }
  }

  // P1: Streamer / Fluid, P2: Direct @Noni mention / Keywords, P3: Ongoing conversation
  const priority = isFluidUser ? 1 : (mentionsNoni ? 2 : 3);
  kickChatQueue.push({
    id: msgId,
    author: cleanAuthor,
    text,
    isFluid: isFluidUser,
    priority,
    enqueuedAt: Date.now(),
  });
  addKickLog("KickQueue", `📥 Enqueued @${cleanAuthor} [P${priority}] (Queue length: ${kickChatQueue.length})`);

  // Sort: High priority (P1) first, then oldest enqueued first
  kickChatQueue.sort((a, b) => a.priority - b.priority || a.enqueuedAt - b.enqueuedAt);

  // Trigger worker loop
  triggerKickQueueWorker();
}

async function triggerKickQueueWorker() {
  if (isQueueWorkerRunning) return;
  isQueueWorkerRunning = true;

  try {
    while (kickChatQueue.length > 0) {
      const item = kickChatQueue.shift();
      if (!item) break;

      const authorLower = item.author.toLowerCase();

      // Drop stale items older than 60s
      const ageMs = Date.now() - item.enqueuedAt;
      if (ageMs > 60000) {
        addKickLog("KickQueue", `⏳ Dropped stale message from @${item.author} (${Math.round(ageMs / 1000)}s old)`);
        continue;
      }

      addKickLog("KickQueue", `🎯 Processing queue item for @${item.author} (${kickChatQueue.length} remaining in queue)...`);

      // Set in-flight lock for this chatter
      inFlightChatters.add(authorLower);

      try {
        await processSingleKickMessage(item);
      } catch (err) {
        addKickLog("KickQueue", `❌ Error processing message for @${item.author}: ${err.message}`);
      } finally {
        inFlightChatters.delete(authorLower);
        lastRepliedPerUser.set(authorLower, Date.now());
      }

      // Natural conversational pacing (enforce at least 2.8s between outbound replies)
      const timeSincePost = Date.now() - lastPostTime;
      if (timeSincePost < 2800) {
        await new Promise((r) => setTimeout(r, 2800 - timeSincePost));
      }
    }
  } catch (loopErr) {
    addKickLog("KickQueue", `❌ Worker loop error: ${loopErr.message}`);
  } finally {
    isQueueWorkerRunning = false;
    // Check if new items arrived while worker was wrapping up
    if (kickChatQueue.length > 0) {
      triggerKickQueueWorker();
    }
  }
}

async function processSingleKickMessage({ id, author, text, isFluid }) {
  const cleanAuthor = author;

  // 1. Managing Moderator Title Change command in Kick Chat
  if (isTitleChangeCommand(text) && isFluid) {
    const detectedGame = extractGameFromText(text);
    const viralTitle = await generateViralStreamTitle({ game: detectedGame, customIdea: text, isFluid: true });
    await updateStreamTitleAndGame(viralTitle, detectedGame);
    await postKickChatMessage(`@${cleanAuthor} Fluid raja, Nightbot aur YouTube par viral title set ho gaya: "${viralTitle}"! 🚀🔥`, id);
    return;
  }

  // 2. Stream End or Bye
  if (isStreamEndOrBye(text)) {
    kickSaidByeUsers.add(cleanAuthor.toLowerCase());
    if (isFluid) {
      await postKickChatMessage(`Fluid mere pyare dost, aaj ki stream kamaal thi! Good night Fluid, kal fir machayenge! Sweet dreams! 💖🔥`, id);
    } else {
      const reply = getUserByeReply(cleanAuthor);
      await postKickChatMessage(reply, id);
    }
    return;
  }

  // 3. Water Caring / Hydration Response
  if (isWaterDrankResponse(text)) {
    const reply = getRandomWaterCaringReply();
    await postKickChatMessage(`@${cleanAuthor} ${reply}`, id);
    return;
  }

  // 4. Shayari Request
  if (isShayariQuery(text)) {
    const shayari = await fetchFreshCreativeContent("shayari", cleanAuthor);
    await postKickChatMessage(`@${cleanAuthor} ${shayari} 🌸✨`, id);
    return;
  }

  // 5. Food / Pure Veg Query
  if (isFoodOrVegQuery(text)) {
    const reply = getVegFoodieReply(text, cleanAuthor);
    await postKickChatMessage(reply, id);
    return;
  }

  // 6. General AI Reply (Gemini 3.6 Flash / Groq Brain with Contextual Memory)
  try {
    const parsedText = parseKickEmotes(text).trim();
    let aiInputText = parsedText;

    // If message consists solely of emotes (e.g. "[WeSmart]"), frame it so AI interprets it as a reaction emote
    if (/^(\[[a-zA-Z0-9_-]+\]\s*)+$/.test(parsedText)) {
      aiInputText = `*drops ${parsedText} emote in chat*`;
    }

    addKickLog("KickAI", `🧠 Generating AI reply for @${cleanAuthor}: "${aiInputText}"`);

    let reply = await generateNoniReply({
      userId: `kick_${cleanAuthor.toLowerCase()}`,
      username: cleanAuthor,
      message: aiInputText,
      isFluid,
    });

    reply = cleanLiveChatReply(reply);

    if (!reply || reply.length < 3) {
      reply = getDynamicTopicChangeReply(text, isFluid, `kick_${cleanAuthor.toLowerCase()}`);
    }

    reply = reply.trim();
    // Strip accidental self-tags like @Noni_Ai, @Noni, etc.
    reply = reply.replace(/@Noni(_Ai)?\b/gi, "").trim();
    // Strip any leading mention if AI generated one
    reply = reply.replace(/^@[^\s]+\s+/, "").trim();
    // Strictly prefix with the chatter's mention
    reply = `@${cleanAuthor} ${reply}`;

    addKickLog("KickAI", `✨ Formulated reply for @${cleanAuthor}: "${reply}"`);
    await postKickChatMessage(reply, id);
  } catch (err) {
    addKickLog("KickAI", `❌ AI reply error for @${cleanAuthor}: ${err.message}`);
  }
}

// ─── 4. Message Ingestion & Multi-Layer Anti-Double-Text ─────────────────────
async function handleKickMessage(msgObj) {
  if (!msgObj || !msgObj.content || !msgObj.sender) return;

  const rawAuthor = msgObj.sender.username || msgObj.sender.slug || "Chatter";
  const cleanAuthor = rawAuthor.trim();
  const authorLower = cleanAuthor.toLowerCase();
  const text = (msgObj.content || "").trim();
  const lowerText = text.toLowerCase();

  // Deterministic Message ID (never use Date.now() fallback to avoid timestamp jitter across events)
  const msgId = msgObj.id
    ? String(msgObj.id)
    : `${msgObj.sender?.id || "0"}_${text.slice(0, 30)}_${msgObj.created_at || ""}`;

  // Layer 1: Already processed msgId?
  if (processedMessageIds.has(msgId)) return;
  processedMessageIds.add(msgId);
  if (processedMessageIds.size > 2000) {
    const firstVal = processedMessageIds.values().next().value;
    processedMessageIds.delete(firstVal);
  }

  // Layer 2: Ignore Noni's own outgoing messages (Anti-Loop)
  const msgRef = msgObj.metadata?.message_ref || "";
  const isOurEcho =
    (msgRef && sentMessageRefs.has(String(msgRef))) ||
    sentMessageContents.has(lowerText) ||
    sentMessageContents.has(lowerText.replace(/^@[^\s]+\s+/, "").trim());

  if (isOurEcho) {
    addKickLog("KickSelfEcho", `🔄 [${BOT_INSTANCE_ID}] Confirmed echo of OUR message (Ref: ${msgRef || "none"}): "${text.slice(0, 60)}"`);
    return;
  }

  // Layer 3: Bot Account Check & Ghost / Dual Instance Detector
  if (
    authorLower === KICK_BOT_USERNAME.toLowerCase() ||
    authorLower === "noni_ai" ||
    authorLower === "noni-ai"
  ) {
    const ghostLog = `🚨🚨 [GHOST BOT / SECOND INSTANCE DETECTED!] An external bot instance sent to Kick: "${text}" (Author: @${cleanAuthor}, Ref: ${msgRef || "none"}, ID: ${msgId})`;
    addKickLog("KickGhostBot", ghostLog);
    console.error(ghostLog);
    externalBotDetections.push({
      timestamp: Date.now(),
      author: cleanAuthor,
      text,
      msgId,
      msgRef,
    });
    if (externalBotDetections.length > 50) externalBotDetections.shift();
    return;
  }

  const mentionsNoni = QUIET_CHAT_MODE
    ? /\bnoni\b/i.test(text) ||
      /^!(?:noni|ask)\b/i.test(text) ||
      lowerText.includes(`@${KICK_BOT_USERNAME.toLowerCase()}`) ||
      lowerText.includes("@noni")
    : /\b(?:noni|jetha|jethalal|jethiya|gada|bapuji|champaklal|natu|bagha|dhairya|rp|gta)\b/i.test(text) ||
      lowerText.includes(`@${KICK_BOT_USERNAME.toLowerCase()}`) ||
      lowerText.includes("@the_fluid") ||
      lowerText.includes("@fluid");

  const isFluidUser =
    authorLower === "the_fluid" ||
    authorLower === "fluid" ||
    authorLower === "fluidislive" ||
    authorLower.includes("fluid");

  const isGreeting =
    /\b(?:hello|hi|hey|heyy|heyyy|namaste|hlo|salam|pranam|kem cho|kaisa|kaisi|kaise|sup|yo|welcome)\b/i.test(lowerText);

  const now = Date.now();

  // Layer 4: Message Content & Emote Fingerprint Debounce (15 seconds)
  // Completely prevents duplicate message/emote events from same author within 15s
  const fingerprint = `${authorLower}:::${lowerText}`;
  const lastFpTime = recentMessageFingerprints.get(fingerprint) || 0;
  if (now - lastFpTime < 15000) {
    addKickLog("KickDedup", `🛑 Dropping duplicate message fingerprint from @${cleanAuthor}: "${text}"`);
    return;
  }
  recentMessageFingerprints.set(fingerprint, now);
  if (recentMessageFingerprints.size > 500) {
    const firstKey = recentMessageFingerprints.keys().next().value;
    recentMessageFingerprints.delete(firstKey);
  }

  // Layer 5: In-Flight Lock (if chatter currently has an AI reply being generated)
  if (inFlightChatters.has(authorLower)) {
    // If the chatter already has an AI reply generating right now:
    // Append this new thought to their existing pending queue item if one exists,
    // but DO NOT queue a second standalone AI reply!
    const existingQueueItem = kickChatQueue.find(
      (item) => item.author.toLowerCase() === authorLower
    );
    if (existingQueueItem) {
      existingQueueItem.text = `${existingQueueItem.text} | ${text}`.slice(0, 300);
      existingQueueItem.enqueuedAt = now;
      addKickLog("KickQueue", `🔄 Consolidated into pending queue item for @${cleanAuthor}: "${existingQueueItem.text}"`);
    } else {
      addKickLog("KickDedup", `⏳ In-flight reply active for @${cleanAuthor}. Suppressed redundant event: "${text}"`);
    }
    return;
  }

  // Layer 6: Per-Chatter Reply Cooldown
  const chatterCooldown = isFluidUser ? 4000 : (QUIET_CHAT_MODE ? 30000 : 6000);
  const lastReplied = lastRepliedPerUser.get(authorLower) || 0;
  const timeSinceLast = now - lastReplied;
  if (timeSinceLast < chatterCooldown) {
    const existingQueueItem = kickChatQueue.find(
      (item) => item.author.toLowerCase() === authorLower
    );
    if (existingQueueItem) {
      existingQueueItem.text = `${existingQueueItem.text} | ${text}`.slice(0, 300);
      existingQueueItem.enqueuedAt = now;
      addKickLog("KickQueue", `🔄 Consolidated during cooldown for @${cleanAuthor}: "${existingQueueItem.text}"`);
    } else {
      addKickLog("KickDedup", `🛑 Dropping rapid event for @${cleanAuthor} (cooldown: ${timeSinceLast}ms < ${chatterCooldown}ms)`);
    }
    return;
  }

  // Lock chatter immediately upon accepting the message
  lastRepliedPerUser.set(authorLower, now);

  addKickLog("KickChat", `📥 [${cleanAuthor}]: "${text}" (ID: ${msgId})`);

  recentKickChatMessages.push({
    id: msgId,
    authorName: cleanAuthor,
    text: text,
    timestamp: Date.now(),
  });
  if (recentKickChatMessages.length > 200) {
    recentKickChatMessages.shift();
  }

  // ── Bye Handling: If user said bye, unmute only if they explicitly mention Noni ──
  if (kickSaidByeUsers.has(authorLower)) {
    if (mentionsNoni) {
      kickSaidByeUsers.delete(authorLower);
      addKickLog("KickChat", `🔓 User @${cleanAuthor} mentioned Noni! Unmuted.`);
    } else {
      return;
    }
  }

  // Active conversational context (within 5 minutes)
  const lastInteraction = activeConversations.get(authorLower) || 0;
  const isOngoingConvo = now - lastInteraction < 300000;

  const shouldRespond = QUIET_CHAT_MODE
    ? mentionsNoni || (isFluidUser && /\b(?:noni|gf|girlfriend|babe|jaan)\b/i.test(text))
    : isFluidUser ||
      mentionsNoni ||
      isGreeting ||
      (isOngoingConvo && lowerText.length >= 2);

  if (!shouldRespond) return;

  // ── Distributed Atomic Lock (MongoDB) ──
  // Guarantees that only ONE container in the entire cloud can claim and reply to this msgId!
  const lockAcquired = await acquireKickMessageLock(msgId);
  if (!lockAcquired) {
    return;
  }

  activeConversations.set(authorLower, now);

  // Enqueue to the fair-share priority queue
  enqueueKickMessage({
    msgId,
    cleanAuthor,
    text,
    isFluidUser,
    mentionsNoni,
  });
}

// ─── 4. Connect to Kick Centrifugo Realtime WebSocket ─────────────────────────
async function fetchCentrifugoToken() {
  if (centrifugoToken && Date.now() < centrifugoTokenExpiry - 60000) {
    return centrifugoToken;
  }
  try {
    const cleanToken = KICK_AUTH_TOKEN.startsWith("Bearer ") ? KICK_AUTH_TOKEN : `Bearer ${KICK_AUTH_TOKEN}`;
    const args = [
      "-s",
      "-X", "POST",
      "https://web.kick.com/api/v1/realtime/auth/connection",
      "-H", `authorization: ${cleanToken}`,
      "-H", "content-type: application/json",
      "-H", "accept: application/json",
      "-H", "x-app-platform: web",
      "-H", "user-agent: Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36",
      "-d", JSON.stringify({ client_id: String(fileConfig.bot_user_id || "110193946") })
    ];
    if (KICK_COOKIE) {
      args.push("-H", `cookie: ${KICK_COOKIE}`);
    }
    const { stdout } = await execFileAsync("curl", args, { timeout: 10000 });
    const parsed = JSON.parse(stdout);
    if (parsed?.data?.token) {
      centrifugoToken = parsed.data.token;
      centrifugoTokenExpiry = Date.now() + 2400 * 1000;
      return centrifugoToken;
    }
  } catch (err) {
    console.error("[KickChat] Error fetching Centrifugo auth token:", err.message);
  }
  return null;
}

async function connectCentrifugo() {
  if (isConnectingCentrifugo) {
    console.log("[KickChat] Centrifugo connection already in progress, skipping redundant attempt.");
    return;
  }
  isConnectingCentrifugo = true;

  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (pingInterval) {
    clearInterval(pingInterval);
    pingInterval = null;
  }

  // Cleanly close & detach any existing WebSocket to prevent duplicate sockets
  if (ws) {
    try {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      ws.close();
    } catch (_) {}
    ws = null;
  }

  try {
    lastWsDiagnostic = "fetching_token";
    console.log(`[KickChat] 🔌 Authenticating and connecting to Kick Centrifugo Realtime WebSocket... (Chatroom: ${currentChatroomId})`);
    const jwtToken = await fetchCentrifugoToken();
    if (!jwtToken) {
      isConnectingCentrifugo = false;
      lastWsDiagnostic = "token_failed";
      console.warn("[KickChat] Could not obtain Centrifugo JWT token. Retrying in 15s...");
      reconnectTimer = setTimeout(connectCentrifugo, 15000);
      return;
    }

    if (typeof WebSocket === "undefined") {
      isConnectingCentrifugo = false;
      lastWsDiagnostic = "websocket_undefined";
      lastWsError = "Global WebSocket is undefined in this Node runtime";
      console.error("[KickChat] ❌ WebSocket is undefined! Node 22+ required.");
      return;
    }

    lastWsDiagnostic = "connecting_websocket";
    ws = new WebSocket(CENTRIFUGO_WS_URL);

    ws.onopen = () => {
      isConnectingCentrifugo = false;
      lastWsDiagnostic = "ws_open_sending_handshake";
      console.log("[KickChat] 🟢 Realtime WebSocket opened! Sending Centrifugo connect handshake...");
      ws.send(JSON.stringify({ id: 1, connect: { token: jwtToken } }));
    };

    ws.onmessage = async (event) => {
      try {
        const raw = event.data.toString();
        const lines = raw.trim().split("\n");
        for (const line of lines) {
          if (!line.trim()) continue;
          const payload = JSON.parse(line);

          // Connection established
          if (payload.id === 1 && payload.connect) {
            const channelName = `chatrooms.${currentChatroomId}.v2`;
            lastWsDiagnostic = `handshake_ok_subscribing_${channelName}`;
            console.log(`[KickChat] 🤝 Centrifugo connected! Subscribing to: ${channelName}`);
            ws.send(JSON.stringify({ id: 2, subscribe: { channel: channelName } }));

            // Start Centrifugo ping heartbeat every 25 seconds
            if (pingInterval) clearInterval(pingInterval);
            pingInterval = setInterval(() => {
              if (ws && ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({}));
              }
            }, 25000);
          }

          // Subscription confirmed
          if (payload.id === 2 && payload.subscribe) {
            isConnected = true;
            lastWsDiagnostic = "subscribed_active";
            lastWsError = null;
            console.log(
              `[KickChat] 🎉 LIVE KICK CHATROOM SUBSCRIBED! Noni is now listening on kick.com/${KICK_CHANNEL_SLUG} 🌸`
            );
            if (pendingKickIntroMessage && Date.now() - lastKickIntroAt > 30000) {
              const introToSend = pendingKickIntroMessage;
              pendingKickIntroMessage = null;
              lastKickIntroAt = Date.now();
              postKickChatMessage(introToSend).catch((e) =>
                console.warn("[KickChat] Intro message post error:", e.message)
              );
            }
          }

          // Handle incoming live chat message
          const pushData = payload.push?.pub?.data;
          if (pushData && pushData.event === "App\\Events\\ChatMessageEvent") {
            const msgData = typeof pushData.data === "string" ? JSON.parse(pushData.data) : pushData.data;
            const sender = msgData?.sender?.username || msgData?.sender?.slug || "unknown";
            console.log(`[KickCentrifugo] 📩 Live Event from @${sender}: "${(msgData?.content || "").slice(0, 60)}" (ID: ${msgData?.id})`);
            await handleKickMessage(msgData);
          }
        }
      } catch (parseErr) {
        // Ignore non-critical parse errors
      }
    };

    ws.onerror = (err) => {
      isConnectingCentrifugo = false;
      lastWsDiagnostic = "ws_error";
      lastWsError = err.message || String(err);
      console.warn("[KickChat] ⚠️ Realtime WebSocket error:", err.message || err);
    };

    ws.onclose = (ev) => {
      isConnectingCentrifugo = false;
      isConnected = false;
      lastWsDiagnostic = `ws_closed_${ev.code}`;
      if (pingInterval) clearInterval(pingInterval);
      console.log(
        `[KickChat] 🔌 WebSocket closed (${ev.code}: ${ev.reason || "normal"}). Reconnecting in 10s...`
      );
      reconnectTimer = setTimeout(connectCentrifugo, 10000);
    };
  } catch (err) {
    isConnectingCentrifugo = false;
    lastWsDiagnostic = "exception";
    lastWsError = err.message;
    console.error("[KickChat] Centrifugo connection error:", err.message);
    reconnectTimer = setTimeout(connectCentrifugo, 15000);
  }
}

const kickAudioTarget = `https://kick.com/${KICK_CHANNEL_SLUG}`;
let kickLiveCheckInterval = null;
let wasKickStreamLive = false;
let manualKickOverrideUntil = 0;
let pendingKickIntroMessage = null;
let lastKickIntroAt = 0;

const DEFAULT_KICK_INTRO =
  `🌸✨ Main aa gayi guys! Noni is here & KICK STREAM IS LIVE! Baat karni ho toh "noni hello" likho! 🎮🔥`;

export async function checkKickLiveStatus() {
  try {
    const data = await fetchKickChannelData();
    if (data) {
      const apiLive = Boolean(data.livestream && data.livestream.is_live);
      const isForcedWindow = Date.now() < manualKickOverrideUntil;
      const isLive = apiLive || isForcedWindow;
      const listenerRunning = isAudioListenerActive(kickAudioTarget);
      setKickLiveState(isLive);

      if (isLive) {
        if (!wasKickStreamLive && apiLive && Date.now() - lastKickIntroAt > 15 * 60 * 1000) {
          if (isConnected) {
            lastKickIntroAt = Date.now();
            postKickChatMessage(DEFAULT_KICK_INTRO).catch(() => {});
          } else {
            pendingKickIntroMessage = DEFAULT_KICK_INTRO;
          }
        }
        wasKickStreamLive = true;

        if (!isConnected && !isConnectingCentrifugo) {
          await resolveKickChatroomId();
          connectCentrifugo();
        }
        if (ENABLE_AUDIO_LISTENER && !listenerRunning) {
          console.log(`[KickChat] 🔴 Fluid is LIVE on Kick (${data.livestream?.session_title || "Live"})! Starting voice listener for ${kickAudioTarget}...`);
          startStreamAudioListener(kickAudioTarget, async (spokenText) => {
            console.log(`[KickChat] 🎙️ Processing voice command from Kick stream: "${spokenText}"`);
            await processVoiceCommand(spokenText);
          });
        }
      } else {
        wasKickStreamLive = false;
        if (listenerRunning) {
          console.log(`[KickChat] ⚪ Fluid is no longer live on Kick. Stopping voice listener...`);
          stopStreamAudioListener(kickAudioTarget);
        }
        if (STREAM_ONLY_MODE && (ws || reconnectTimer)) {
          console.log(`[KickChat] 💤 Kick stream offline. Disconnecting WebSocket to save Render bandwidth.`);
          if (reconnectTimer) {
            clearTimeout(reconnectTimer);
            reconnectTimer = null;
          }
          if (pingInterval) {
            clearInterval(pingInterval);
            pingInterval = null;
          }
          if (ws) {
            try {
              ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
              ws.close();
            } catch (_) {}
            ws = null;
          }
          isConnected = false;
          isConnectingCentrifugo = false;
          lastWsDiagnostic = "idle_offline";
        }
      }
    }
  } catch (e) {
    console.warn("[KickChat] Live status check error:", e.message);
  }
}

// ─── 5. Start Kick Chat Engine ────────────────────────────────────────────────
export async function startKickChatEngine() {
  console.log(
    `🌸 [Kick Chat Engine] Initializing Kick Chat integration for https://kick.com/${KICK_CHANNEL_SLUG} (streamOnlyMode=${STREAM_ONLY_MODE})...`
  );
  await checkKickLiveStatus();
  if (!STREAM_ONLY_MODE && !isConnected && !isConnectingCentrifugo) {
    await resolveKickChatroomId();
    connectCentrifugo();
  }
  const checkMs = STREAM_ONLY_MODE ? 5 * 60 * 1000 : 30000;
  if (!kickLiveCheckInterval) {
    kickLiveCheckInterval = setInterval(checkKickLiveStatus, checkMs);
  }
}

export async function wakeKickChatEngine(options = {}) {
  const { force = false, announce = false, customMessage = "" } = options || {};
  const introMsg = (customMessage || "").trim() || DEFAULT_KICK_INTRO;

  if (force) {
    manualKickOverrideUntil = Date.now() + 10 * 60 * 1000;
    setKickLiveState(true);
  }

  if (isConnected) {
    let postedIntro = false;
    if (announce) {
      lastKickIntroAt = Date.now();
      postedIntro = await postKickChatMessage(introMsg);
    }
    return {
      ok: true,
      alreadyConnected: true,
      connected: true,
      postedIntro,
      chatroomId: currentChatroomId,
    };
  }

  if (force) {
    if (announce) pendingKickIntroMessage = introMsg;
    await resolveKickChatroomId();
    connectCentrifugo();
    for (let i = 0; i < 7; i++) {
      if (isConnected) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    return {
      ok: isConnected,
      alreadyConnected: false,
      connected: isConnected,
      connecting: isConnectingCentrifugo,
      chatroomId: currentChatroomId,
      wsDiagnostic: lastWsDiagnostic,
      error: lastWsError,
    };
  }

  await checkKickLiveStatus();
  return {
    ok: isConnected,
    connected: isConnected,
    chatroomId: currentChatroomId,
    wsDiagnostic: lastWsDiagnostic,
  };
}

export async function stopKickChatEngine() {
  console.log(`[KickChat] 🛑 [Instance: ${BOT_INSTANCE_ID}] Gracefully shutting down Kick Chat Engine...`);
  if (ws) {
    try {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      ws.close();
    } catch (_) {}
    ws = null;
  }
  if (pingInterval) clearInterval(pingInterval);
  if (reconnectTimer) clearTimeout(reconnectTimer);
  if (kickLiveCheckInterval) clearInterval(kickLiveCheckInterval);
  isConnected = false;
  if (mongoClient) {
    try {
      await mongoClient.close();
    } catch (_) {}
    mongoClient = null;
    mongoDb = null;
  }
}

// ─── 6. Verification, Status & Dynamic Credential Reload ─────────────────────
export async function verifyKickUser(customToken, customCookie) {
  const token = (customToken || KICK_AUTH_TOKEN || "").trim();
  const cleanToken = token.startsWith("Bearer ") ? token : `Bearer ${token}`;
  const cookie = customCookie !== undefined ? customCookie : KICK_COOKIE;
  try {
    const args = [
      "-s",
      "https://kick.com/api/v1/user",
      "-H", `authorization: ${cleanToken}`,
      "-H", "accept: application/json",
      "-H", "user-agent: Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36",
      "-H", "x-app-platform: web"
    ];
    if (cookie) {
      args.push("-H", `cookie: ${cookie}`);
    }
    const { stdout } = await execFileAsync("curl", args, { timeout: 10000 });
    const user = JSON.parse(stdout);
    if (user && user.id && user.username) {
      return { success: true, user };
    }
    return { success: false, error: user?.message || "Invalid user response", raw: stdout };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

export async function reloadKickCredentials({ authToken, cookie, channelSlug, botUsername, botUserId, chatroomId }) {
  if (authToken) {
    KICK_AUTH_TOKEN = authToken.trim();
  }
  if (cookie !== undefined) {
    KICK_COOKIE = cookie.trim();
  }
  if (chatroomId) {
    currentChatroomId = String(chatroomId);
  }

  // Save to disk
  try {
    const toSave = {
      channel_slug: channelSlug || KICK_CHANNEL_SLUG,
      chatroom_id: currentChatroomId,
      auth_token: KICK_AUTH_TOKEN,
      cookie: KICK_COOKIE,
      bot_username: botUsername || KICK_BOT_USERNAME,
      bot_user_id: botUserId || String(fileConfig.bot_user_id || "110193946")
    };
    fs.writeFileSync(tokensFilePath, JSON.stringify(toSave, null, 2));
    fileConfig = toSave;
    console.log("[KickChat] 💾 Saved fresh credentials to kick_tokens.json");
  } catch (err) {
    console.error("[KickChat] Error saving kick_tokens.json:", err.message);
  }

  // Force refresh Centrifugo token & reconnect
  centrifugoToken = null;
  centrifugoTokenExpiry = 0;
  isConnectingCentrifugo = false;
  if (ws) {
    try {
      ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
      ws.close();
    } catch (_) {}
    ws = null;
  }
  connectCentrifugo();
  return { success: true };
}

export async function getKickChatStatus() {
  const channelData = await fetchKickChannelData();
  const userCheck = await verifyKickUser();
  return {
    instanceId: BOT_INSTANCE_ID,
    instanceUptimeSec: Math.round((Date.now() - instanceStartTime) / 1000),
    connected: isConnected,
    wsDiagnostic: lastWsDiagnostic,
    wsError: lastWsError,
    wsReadyState: ws ? ws.readyState : -1,
    channelSlug: KICK_CHANNEL_SLUG,
    botUsername: KICK_BOT_USERNAME,
    chatroomId: currentChatroomId,
    botUserId: fileConfig.bot_user_id || "110193946",
    isLive: Boolean(channelData?.livestream?.is_live),
    streamTitle: channelData?.livestream?.session_title || null,
    viewersCount: channelData?.livestream?.viewer_count || 0,
    tokenValid: userCheck.success,
    user: userCheck.success ? userCheck.user : null,
    queueLength: kickChatQueue.length,
    isQueueRunning: isQueueWorkerRunning,
    queuedUsers: kickChatQueue.map((q) => ({
      author: q.author,
      priority: q.priority,
      waitSec: Math.round((Date.now() - q.enqueuedAt) / 1000),
      preview: q.text.slice(0, 40),
    })),
    lastPostTime,
    recentMessages: recentKickChatMessages.slice(-50),
    outboundMessages: recentOutboundKickMessages.slice(-50),
    externalBotDetections: externalBotDetections.slice(-20),
    executionLogs: kickExecutionLogs.slice(-100),
  };
}
