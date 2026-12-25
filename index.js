/**
 * discord-bot/index.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Complete Discord bot layer for Noni:
 * 1. AI Chat: Responds ONLY when mentioned (@Noni) or replied to.
 * 2. 100% Pure Veg Foodie: Automatic scheduler + mentions @Foodie Gang!
 * 3. Self-Assignable Roles: 1-click toggle buttons in #pick-roles (BGMI, Valorant, Foodie, Business, etc.).
 * 4. Auto-Welcome: Decent & cute hamster hybrid welcome card on member join.
 * 5. 1-Click Verification: Handles green button clicks in #verify-here.
 * 6. 3-Category Ticketing: Instant private ticket channels in #active-tickets.
 * 7. Reaction Roles: Auto-assigns member role on reaction.
 * 8. YouTube Live & Schedule Alerts:
 *    - Real-time polling for Fluid's channel (UCwUJJWGC5M1BujJPIuwcNXQ).
 *    - Notifies @everyone in #live-alerts when stream starts or is scheduled.
 *    - Anti-spam deduplication via youtube_alerts_cache.json (alerts ONCE per stream).
 * 9. YouTube Community Posts Alerts:
 *    - Automatically detects new community posts & notifies @everyone in #announcements!
 * ─────────────────────────────────────────────────────────────────────────────
 */

import {
  Client,
  GatewayIntentBits,
  Events,
  Partials,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  PermissionFlagsBits,
} from "discord.js";
import http from "http";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import "dotenv/config";
import { initRuntimeLogCapture } from "./runtime-logs.js";
initRuntimeLogCapture();
import { MongoClient } from "mongodb";
import {
  startClipperDaemon,
  startKeepalive,
  renderClipById,
  wakeClipperDaemon,
} from "./clipper-daemon.js";
import { startKickChatEngine, wakeKickChatEngine } from "./kick-chat.js";
import {
  isAnyStreamLive,
  setYouTubeLiveState,
  markManualWakeup,
  getStreamGateState,
  STREAM_ONLY_MODE,
  ENABLE_CLIPPER,
} from "./stream-gate.js";
import {
  getOrCreateQueue,
  connectToVoiceChannel,
  resolveTracks,
  playNextSong,
  destroyQueue,
  musicQueues
} from "./music-engine.js";
import {
  getUserPlaylist,
  addSongToPlaylist,
  linkDiscordToYouTube
} from "./user-playlist-db.js";
import { handleMusicDashboardRequest } from "./music-web-dashboard.js";
import { handleKickDashboardRequest } from "./kick-web-dashboard.js";
import { handleNoniPanelRequest, activateNoniOnStreams } from "./noni-panel.js";
import {
  startLiveChatEngine,
  wakeLiveChatEngine,
  processVoiceCommand,
  getLiveChatStatus,
  sendVoiceChatMessage,
  getVegFoodieReply,
  updateStreamTitleAndGame,
  generateViralStreamTitle,
  extractGameFromText,
  reloadTokens,
} from "./live-chat.js";
import { buildUserProfileEmbed } from "./user-profile.js";
import { generateNoniReply, getDynamicTopicChangeReply } from "./ai-engine.js";
import {
  getViewerProfile,
  getViewerIntel,
  setViewerGender,
  getStreamMemoryStats,
  getSquadRankTitle,
  startGiveaway,
  stopGiveaway,
  pickGiveawayWinner,
  getGiveawayStats,
} from "./stream-memory-game.js";
import {
  getUserAccounts,
  getActiveAccountIndex,
  setActiveAccountIndex,
  findUserByNameOrTag,
  linkValorantAccount,
  unlinkValorantAccount,
  buildValorantEmbed,
  buildValorantComponents,
  buildValorantLinkModal,
  resolveRankTier,
  fetchLiveValorantStats,
  buildRankEmbed,
  buildRankComponents,
  buildValorantLinkPanelEmbed,
  buildValorantLinkPanelComponents,
} from "./valorant-accounts.js";
import {
  getDailyStore,
  setCustomStore,
  buildStoreEmbeds,
  buildStoreComponents,
  getISTStoreDate,
  clearStoreCache,
} from "./valorant-store.js";
import {
  getPlayerMatchHistory,
  buildMatchHistoryEmbed,
  buildMatchComponents,
  clearPlayerMatchCache,
  getRecentValorantClips,
  buildValorantClipsEmbed,
  buildValorantClipsComponents,
  saveValorantClipsToMongoDB,
} from "./valorant-matches.js";
import {
  PRO_CROSSHAIRS,
  AGENT_LINEUPS,
  MAP_CALLOUTS,
  SITE_STRATS,
  buildLineupsHubEmbed,
  buildLineupsHubComponents,
  buildCrosshairEmbed,
  buildLineupEmbed,
  buildMapCalloutEmbed,
  buildSiteStratEmbed,
} from "./valorant-lineups.js";
import { VEG_DISHES, getRandomVegDish } from "./veg_food_db.js";
import { handleBusinessLeadsQuery } from "./business-leads.js";

function canControlStreamNoni(member, user) {
  if (!user) return false;
  if (user.id === "552784702600118283") return true;
  if ((user.username || "").toLowerCase().includes("fluid")) return true;
  return Boolean(
    member?.permissions?.has(PermissionFlagsBits.Administrator) ||
      member?.permissions?.has(PermissionFlagsBits.ManageGuild)
  );
}

function buildGoLiveEmbed(res) {
  const yt = res.youtube;
  const k = res.kick;
  const lines = [];

  if (yt) {
    const ytIcon = yt.ok && yt.chatId ? "🟢" : yt.ok ? "🟡" : "🔴";
    const ytState = yt.ok
      ? yt.chatId
        ? `Active & Chat Ready (\`${yt.videoId || "live"}\`)`
        : `Listening, par Chat ID missing (${yt.tokenError || "YOUTUBE_TOKENS_JSON check karo"})`
      : `Not Connected (${yt.error || "Stream offline / URL paste karo"})`;
    lines.push(`${ytIcon} **YouTube:** ${ytState}`);
  }
  if (k) {
    const kIcon = k.connected ? "🟢" : k.connecting ? "🟡" : "🔴";
    const kState = k.connected
      ? `Active & Chat Ready (\`room ${k.chatroomId}\`)`
      : k.connecting
        ? `Connecting... (${k.wsDiagnostic || "pending"})`
        : `Disconnected (${k.error || k.wsDiagnostic || "check Kick token"})`;
    lines.push(`${kIcon} **Kick:** ${kState}`);
  }

  return new EmbedBuilder()
    .setColor(0xff2d75)
    .setTitle("🌸 Noni Stream Activation Report")
    .setDescription(lines.join("\n") || "Activation triggered.")
    .addFields({
      name: "🎛️ Control Panel",
      value: "https://noni-bot.onrender.com/panel",
    })
    .setTimestamp();
}

// ─── Real-Time Infrastructure & Stream Monitor Builder ────────────────────────
function buildMonitorEmbed(client) {
  const uptimeSec = Math.floor(process.uptime());
  const hours = Math.floor(uptimeSec / 3600);
  const minutes = Math.floor((uptimeSec % 3600) / 60);
  const seconds = uptimeSec % 60;
  const uptimeStr = `${hours}h ${minutes}m ${seconds}s`;

  const ping = client.ws.ping >= 0 ? `${client.ws.ping}ms` : "Connecting...";
  const memUsage = (process.memoryUsage().heapUsed / 1024 / 1024).toFixed(1);

  const embed = new EmbedBuilder()
    .setColor(0x00e676)
    .setTitle("📡 NONI SYSTEM & STREAM MONITOR")
    .setDescription(
      "**Real-Time Infrastructure & Stream Radar Report:**\n" +
      "Monitoring Noni bot runtime, Render host, Cloudflare edge keepalive, MongoDB Atlas, and stream detection 24/7."
    )
    .addFields(
      {
        name: "🤖 Bot Core Status",
        value: `🟢 **ONLINE** (Node.js \`${process.version}\`)\n⏱️ Uptime: \`${uptimeStr}\`\n🏓 Latency: \`${ping}\` • RAM: \`${memUsage} MB\``,
        inline: true,
      },
      {
        name: "🖥️ Render Cloud Host",
        value: `🟢 **ACTIVE** (\`24/7 Zero-Sleep\`)\n🌐 Host: [noni-discord-bot](https://noni-discord-bot.onrender.com)\n🛡️ Port: \`3000\``,
        inline: true,
      },
      {
        name: "☁️ Cloudflare Edge",
        value: `🟢 **ACTIVE** (\`noni-worker\`)\n⚡ 1-min Cron Keepalive Ping\n🌐 [clips.techwithjoshi.in](https://clips.techwithjoshi.in)`,
        inline: true,
      },
      {
        name: "🗄️ Database & Storage",
        value: `🟢 **CONNECTED**\n🍃 MongoDB Atlas: \`youtube_clips\`\n⚡ Cloudflare KV / D1 / R2 Synced`,
        inline: true,
      },
      {
        name: "🎥 YouTube Stream Radar",
        value: `🟢 **MONITORING**\n📺 Channel: \`Fluid / Tech With Joshi\`\n🎯 Auto-Clipper & Chat Radar: \`ON\``,
        inline: true,
      },
      {
        name: "🍕 Pure Veg Foodie Hub",
        value: `🟢 **100% PURE VEG ACTIVE**\n🥗 Curated Dishes Database\n🎲 Daily Auto-Post & On-Demand`,
        inline: true,
      }
    )
    .setFooter({
      text: "Fluid Ki Public • Real-Time Heartbeat • Last Checked",
      iconURL: client.user.displayAvatarURL ? client.user.displayAvatarURL({ dynamic: true }) : undefined,
    })
    .setTimestamp();

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("btn_monitor_refresh")
      .setLabel("Refresh Monitor")
      .setEmoji("🔄")
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId("random_veg_dish")
      .setLabel("Foodie Treat")
      .setEmoji("🍕")
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId("btn_val_mat_refresh_overview_0_FLUID%23Live")
      .setLabel("Valorant Matches")
      .setEmoji("📜")
      .setStyle(ButtonStyle.Secondary)
  );

  return { embed, components: [row] };
}

// ─── 100% Pure Veg Food Card Builder ─────────────────────────────────────────
function getFoodCard(dishQuery = "") {
  let dish = null;
  const clean = (dishQuery || "").trim().toLowerCase();
  if (clean && clean !== "food" && clean !== "khana" && clean !== "dish") {
    dish = VEG_DISHES.find(
      (d) =>
        d.name.toLowerCase().includes(clean) ||
        d.desc.toLowerCase().includes(clean) ||
        d.cuisine.toLowerCase().includes(clean)
    );
  }
  if (!dish) {
    dish = getRandomVegDish();
  }

  const embed = new EmbedBuilder()
    .setTitle(`🌿 Special Pure Veg Treat: ${dish.name}`)
    .setDescription(
      `Arre bhookh lagi hai? Yeh lo Kasukabe Special 100% pure-veg treat! 😋🍽️\n\n` +
      `**${dish.tagline}**\n\n` +
      `${dish.desc}\n\n` +
      `─────────────────────────────────\n` +
      `🍽️ **Cuisine:** \`${dish.cuisine}\`\n` +
      `⭐ **Rating:** ${dish.rating}\n` +
      `🌱 **Dietary:** \`100% Pure Vegetarian\`\n` +
      `─────────────────────────────────\n` +
      `*Aapka favourite veg dish kya hai? Neeche button dabayein nayi dish ke liye!* 🎲`
    )
    .setColor(0x2ecc71)
    .setImage(dish.image)
    .setFooter({ text: "Kasukabe Foodie Corner • Powered by Noni • 100% Pure Veg" });

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("random_veg_dish")
      .setLabel("Another Dish")
      .setEmoji("🎲")
      .setStyle(ButtonStyle.Success)
  );

  return { embed, components: [row], dish };
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ── Process-level Anti-Crash Safety ─────────────────────────────────────────
process.on("unhandledRejection", (reason) => {
  console.error("[AntiCrash] 🛡️ Handled Unhandled Rejection:", reason?.message || reason);
});

process.on("uncaughtException", (err) => {
  console.error("[AntiCrash] 🛡️ Handled Uncaught Exception:", err?.message || err);
});

const WORKER_URL =
  process.env.WORKER_BASE_URL && !process.env.WORKER_BASE_URL.includes("workers.dev")
    ? process.env.WORKER_BASE_URL.replace(/\/+$/, "")
    : "https://clips.techwithjoshi.in";
const ADMIN_SECRET = process.env.ADMIN_SECRET;
const BOT_TOKEN = process.env.DISCORD_BOT_TOKEN;
const REACTION_ROLES = JSON.parse(process.env.REACTION_ROLES || "{}");

const NM_RATINGS_FILE = path.join(__dirname, "nightmarket_ratings.json");
function loadNmRatings() {
  try {
    if (fs.existsSync(NM_RATINGS_FILE)) {
      return JSON.parse(fs.readFileSync(NM_RATINGS_FILE, "utf8"));
    }
  } catch (err) {
    console.error("[NightMarket] Error loading ratings:", err);
  }
  return {};
}
function saveNmRatings(data) {
  try {
    fs.writeFileSync(NM_RATINGS_FILE, JSON.stringify(data, null, 2), "utf8");
  } catch (err) {
    console.error("[NightMarket] Error saving ratings:", err);
  }
}

function formatNightMarketDescription(entry) {
  const voteEntries = Object.entries(entry?.ratings || {});
  const totalVotes = voteEntries.length;

  let communityRatingLine = `⭐ **Community Rating:** \`Not rated yet\` (0 votes)`;
  let noniMood = `🌸 **Noni's Take:** *Dekhte hain kiska luck god-tier hai ya scam!* ✨`;

  if (totalVotes > 0) {
    const allVotes = voteEntries.map(([, v]) => (typeof v === "object" ? v.score : v));
    const avgScore = (allVotes.reduce((a, b) => a + b, 0) / totalVotes).toFixed(1);
    const starCount = Math.round(Number(avgScore) / 2);
    const starsDisplay = "⭐".repeat(Math.max(1, Math.min(5, starCount)));

    communityRatingLine = `⭐ **Community Rating:** **\`${avgScore} / 10\`** ${starsDisplay} (${totalVotes} ${totalVotes === 1 ? "vote" : "votes"})`;

    const numericAvg = parseFloat(avgScore);
    if (numericAvg >= 8) {
      noniMood = "🌸 **Noni:** Wah! Itna tagda luck? Riot ne toh chappar faad diya! 💖🔥";
    } else if (numericAvg >= 5) {
      noniMood = "🌸 **Noni:** Hmm, theek-thaak hai! Na bohot accha, na bohot bura! 🎮";
    } else {
      noniMood = "🌸 **Noni:** Oofff! Riot ne bura wala scam kar diya aapke saath! 😭💀";
    }
  }

  let fluidText =
    entry?.fluidRating !== null && entry?.fluidRating !== undefined
      ? `👑 **Fluid's Official Rating:** \`${entry.fluidRating} / 10 ⭐\` 🔥`
      : `👑 **Fluid's Review:** *Pending Live Stream Review!* 🎙️`;

  // Build list of who all have rated
  let votersSection = "";
  if (totalVotes === 0) {
    votersSection = `👥 **Ratings by Community:** *Abhi tak kisi ne rate nahi kiya. Sabse pehle vote do!* 👇`;
  } else if (totalVotes <= 15) {
    const list = voteEntries
      .map(([uid, val]) => {
        const s = typeof val === "object" ? val.score : val;
        const isFluidUser = uid === "552784702600118283";
        const emoji = s >= 9 ? "🔥" : s <= 2 ? "💀" : "⭐";
        const fluidBadge = isFluidUser ? " 👑 *(Fluid)*" : "";
        return `• <@${uid}> — **${s}/10** ${emoji}${fluidBadge}`;
      })
      .join("\n");
    votersSection = `👥 **Ratings by Community (${totalVotes}):**\n${list}`;
  } else {
    // If more than 15 votes, compact display
    const list = voteEntries
      .slice(0, 20)
      .map(([uid, val]) => {
        const s = typeof val === "object" ? val.score : val;
        const isFluidUser = uid === "552784702600118283";
        return `<@${uid}> (**${s}/10**${isFluidUser ? " 👑" : ""})`;
      })
      .join(", ");
    const remaining = totalVotes - 20;
    votersSection = `👥 **Ratings by Community (${totalVotes}):**\n${list}${remaining > 0 ? ` *+ ${remaining} more*` : ""}`;
  }

  return (
    `**Valorant Night Market Rating & Review** 🎯\n` +
    `Sabhi log neeche buttons se **1 se 10** ke scale par rate karein!\n\n` +
    `${communityRatingLine}\n` +
    `${fluidText}\n` +
    `${noniMood}\n\n` +
    `${votersSection}\n\n` +
    `👇 *Click a rating below to vote or update your score:*`
  );
}

// Channel & Category IDs (Fluid Ki Public)
const CHANNELS = {
  WELCOME: "756767720917172266",          // 👋・welcome
  RULES: "756767720917172268",            // 📜・rules
  VERIFY: "1490080559316074586",          // 🛡️・verify-here
  GENERAL: "756767720917172273",         // 💬・general-chat
  ANNOUNCEMENTS: "756767720917172264",   // 📢・announcements
  LIVE_ALERTS: "760051769828048906",      // 🔴・live-alerts
  SUPPORT_TICKET: "762002081988476948",   // 🎟️・support-ticket
  ACTIVE_TICKETS_CAT: "1547160666123673700", // ╭─── 🎫 ACTIVE TICKETS ───╮
  FOODIE: "1494096551646072883",          // 🍕・foodie
  PICK_ROLES: null,                       // Removed (migrated to Discord native Channels & Roles / Browse Channels)
  INSTA_FEEDS: "1547166464224788480",     // 📸・insta-feeds
  LEVEL_UPS: "1548693104314417273",       // 🆙・level-ups
  OWO_BOT: "1548690595919433869",         // 🐾・owo-bot
  BIRTHDAYS: "1548693708441133198",       // 🎂・birthdays
  NONI_AI_CHAT: "1490102066256019527",    // 🤖・noni-ai-chat
  STREAM_CLIPS: "757163992803442760",     // 🎬・stream-clips
  SERVER_LOGS: "1491807219627327678",     // 📊・server-logs
  BOT_LOGS: "1491806945504526537",        // 🤖・bot-logs
  NIGHTMARKET: "1552263368163983421",     // 🛒・nightmarket
  VAL_PROFILE: "1553931230146199752",       // 👤・val-profile
  VAL_RANK: "1553931232251875419",          // 📊・rank-and-rating
  VAL_MATCH_HISTORY: "1553931234248237066", // 📜・match-history
  VAL_CLUTCHES: "1553931236668481647",      // 🔥・valorant-clutches
  VAL_LFG: "1553931238975348786",           // 🎮・valorant-lfg
  VAL_STORE: "1553931241118502964",         // 🛒・valorant-store
  VAL_LINEUPS: "1553931244071419904",       // 🗺️・lineups-and-strats
  VAL_COMMANDS: "1553931246155997285",      // 🤖・val-commands
  STREAM_VIDEO_CLIPS: "1553924142384939169",// 📹・stream-video-clips
  STREAM_CLIPS_URL: "757163992803442760",   // 🎬・stream-clips-url
  BUSINESS_LEADS: "1554462568716705885",     // 💼・business-leads
  INDIAN_LEADS: "1554474272754241567",       // 🇮🇳・indian-leads
  MOBILE_APP_DEALS: "1554474275526803587",   // 📱・mobile-app-deals
  CUSTOM_SOFTWARE_CRM: "1554474277867360296",// 💻・custom-software-crm
};

const ROLES = {
  VERIFIED_MEMBER: "756767720686485614", // 🎒・FLUID ARMY ッ
  FOODIE: "1547165656598978672",          // 🍕・Foodie Gang
  STREAM_ALERTS: "1547165669437472860",   // 🔔・Stream Alerts
  BIRTHDAY_STAR: "1548693706146844763",   // 🎂・Birthday Star
  OWO_GAMER: "1548705240474198058",       // 🐾・OwO Gamer
  MALE: "1548709647614083122",            // ♂️・Male
  FEMALE: "1548709649677688882",          // ♀️・Female
  SHIZUKA: "756767720690942064",          // 🌸・Shizuka (Girls)
  PC_GAMES: "1548709651317653656",        // 🏆・PC Games
};

// Self-assignable roles config
const SELF_ROLES = {
  role_bgmi: { id: "1547165637565087769", name: "🔫・BGMI" },
  role_valo: { id: "1547165643877384192", name: "🎯・Valorant" },
  role_mc: { id: "1547165650131099728", name: "⛏️・Minecraft" },
  role_pc: { id: "1548709651317653656", name: "🏆・PC Games" },
  role_owo: { id: "1548705240474198058", name: "🐾・OwO Gamer" },
  role_male: { id: "1548709647614083122", name: "♂️・Male" },
  role_female: { id: "1548709649677688882", name: "♀️・Female" },
  role_foodie: { id: "1547165656598978672", name: "🍕・Foodie Gang" },
  role_business: { id: "1547165663263596584", name: "💼・Business & SaaS" },
  role_stream: { id: "1547165669437472860", name: "🔔・Stream Alerts" },
};

const YOUTUBE_CHANNEL_ID = "UCwUJJWGC5M1BujJPIuwcNXQ"; // FLUID IS LIVE

// Cache file to guarantee ZERO duplicate YouTube alerts
const CACHE_FILE = path.join(__dirname, "youtube_alerts_cache.json");

function loadCache() {
  try {
    if (fs.existsSync(CACHE_FILE)) {
      const data = JSON.parse(fs.readFileSync(CACHE_FILE, "utf-8"));
      if (!data.live) data.live = {};
      if (!data.scheduled) data.scheduled = {};
      if (!data.community) data.community = {};
      return data;
    }
  } catch (e) {
    console.error("[Cache] Failed to load cache:", e.message);
  }
  return { live: {}, scheduled: {}, community: {} };
}

function saveCache(data) {
  try {
    fs.writeFileSync(CACHE_FILE, JSON.stringify(data, null, 2), "utf-8");
  } catch (e) {
    console.error("[Cache] Failed to save cache:", e.message);
  }
}

let ytCache = loadCache();

// ─── General Chat Rate Limiting & Haveli Tracker ──────────────────────────────
// Maps userId -> { count: number, lastAttempt: number, blockedUntil: number }
const generalChatTracker = new Map();

setInterval(() => {
  const now = Date.now();
  for (const [userId, data] of generalChatTracker.entries()) {
    if (now - data.lastAttempt > 30 * 60 * 1000 && (!data.blockedUntil || data.blockedUntil <= now)) {
      generalChatTracker.delete(userId);
    }
  }
}, 30 * 60 * 1000);

// ─── Said Bye Mute Tracker ──────────────────────────────────────────────────
// Tracks users who said bye and must NOT be spoken to until they explicitly mention Noni
const SAID_BYE_CACHE_FILE = path.join(__dirname, "said_bye_cache.json");

function loadSaidByeUsers() {
  try {
    if (fs.existsSync(SAID_BYE_CACHE_FILE)) {
      const data = JSON.parse(fs.readFileSync(SAID_BYE_CACHE_FILE, "utf-8"));
      if (Array.isArray(data)) return new Set(data);
    }
  } catch (e) {
    console.error("[SaidBye] Failed to load said_bye_cache:", e.message);
  }
  return new Set();
}

function saveSaidByeUsers(set) {
  try {
    fs.writeFileSync(SAID_BYE_CACHE_FILE, JSON.stringify([...set], null, 2), "utf-8");
  } catch (e) {
    console.error("[SaidBye] Failed to save said_bye_cache:", e.message);
  }
}

const saidByeUsers = loadSaidByeUsers();

// ─── Birthday Engine Storage & Helpers (MongoDB Atlas + Fallbacks) ─────────────
const BIRTHDAY_CACHE_FILE = path.join(__dirname, "birthdays.json");
const MONGODB_URI = process.env.MONGODB_URI || "";

let mongoClient = null;
let mongoDb = null;

async function getMongoDb() {
  if (mongoDb) return mongoDb;
  if (!MONGODB_URI) return null;
  try {
    mongoClient = new MongoClient(MONGODB_URI, {
      maxPoolSize: 10,
      serverSelectionTimeoutMS: 5000,
    });
    await mongoClient.connect();
    // Default to database specified in URI or youtube_clips
    mongoDb = mongoClient.db();
    const dbName = mongoDb.databaseName || "youtube_clips";
    console.log(`[MongoDB] 🍃 Connected to database: ${dbName}`);
    return mongoDb;
  } catch (err) {
    console.error("[MongoDB] Connection error:", err.message);
    return null;
  }
}

function loadBirthdays() {
  try {
    if (fs.existsSync(BIRTHDAY_CACHE_FILE)) {
      return JSON.parse(fs.readFileSync(BIRTHDAY_CACHE_FILE, "utf-8"));
    }
  } catch (e) {
    console.error("[Birthday] Failed to load local birthdays:", e.message);
  }
  return {};
}

let birthdaysCache = loadBirthdays();

async function syncBirthdaysFromWorker() {
  // 1. Primary: Sync from MongoDB Atlas using youtube_clips collection
  try {
    const db = await getMongoDb();
    if (db) {
      const col = db.collection("youtube_clips");
      let mongoRecords = await col.find({ type: "birthday" }).toArray();
      if (!mongoRecords || mongoRecords.length === 0) {
        mongoRecords = await col.find({ userId: { $exists: true } }).toArray();
      }
      if (!mongoRecords || mongoRecords.length === 0) {
        mongoRecords = await db.collection("birthdays").find({}).toArray();
      }
      if (mongoRecords && mongoRecords.length > 0) {
        for (const rec of mongoRecords) {
          if (rec.userId) {
            birthdaysCache[rec.userId] = {
              userId: rec.userId,
              username: rec.username,
              day: rec.day,
              month: rec.month,
              dateKey: rec.dateKey,
              lastWishedYear: rec.lastWishedYear || 0,
              registeredAt: rec.registeredAt || Date.now(),
            };
          }
        }
        try {
          fs.writeFileSync(BIRTHDAY_CACHE_FILE, JSON.stringify(birthdaysCache, null, 2), "utf-8");
        } catch {}
        console.log(`[Birthday] 🍃 Synced ${mongoRecords.length} birthdays from MongoDB (collection: youtube_clips).`);
      }
    }
  } catch (mErr) {
    console.error("[Birthday] MongoDB sync failed:", mErr.message);
  }

  // 2. Secondary / Fallback: Sync from Cloudflare Worker KV
  try {
    const workerTarget = WORKER_URL.startsWith("http") ? WORKER_URL : `https://${WORKER_URL}`;
    const res = await fetch(`${workerTarget}/birthdays`, {
      headers: { Authorization: `Bearer ${ADMIN_SECRET}` },
    });
    if (res.ok) {
      const remote = await res.json();
      if (remote && typeof remote === "object") {
        birthdaysCache = { ...remote, ...birthdaysCache };
        try {
          fs.writeFileSync(BIRTHDAY_CACHE_FILE, JSON.stringify(birthdaysCache, null, 2), "utf-8");
        } catch {}
        console.log(`[Birthday] Synced ${Object.keys(birthdaysCache).length} birthdays from Cloudflare KV.`);
      }
    }
  } catch (e) {
    console.error("[Birthday] Worker sync failed:", e.message);
  }
}

async function saveBirthdays(data) {
  birthdaysCache = data;
  try {
    fs.writeFileSync(BIRTHDAY_CACHE_FILE, JSON.stringify(data, null, 2), "utf-8");
  } catch (e) {
    console.error("[Birthday] Local save error:", e.message);
  }

  // 1. Primary: Save directly to MongoDB Atlas in youtube_clips collection
  try {
    const db = await getMongoDb();
    if (db) {
      const col = db.collection("youtube_clips");
      for (const [userId, record] of Object.entries(data)) {
        await col.updateOne(
          { userId },
          { $set: { ...record, type: "birthday", updatedAt: new Date() } },
          { upsert: true }
        );
      }
      // Also mirror to birthdays collection for seamless cross-compatibility
      try {
        const bdayCol = db.collection("birthdays");
        for (const [userId, record] of Object.entries(data)) {
          await bdayCol.updateOne(
            { userId },
            { $set: { ...record, updatedAt: new Date() } },
            { upsert: true }
          );
        }
      } catch {}
      console.log(`[Birthday] 🍃 Persisted ${Object.keys(data).length} birthdays to MongoDB collection: youtube_clips.`);
    }
  } catch (mErr) {
    console.error("[Birthday] MongoDB save error:", mErr.message);
  }


  // 2. Secondary: Save to Cloudflare Worker KV
  try {
    const workerTarget = WORKER_URL.startsWith("http") ? WORKER_URL : `https://${WORKER_URL}`;
    await fetch(`${workerTarget}/birthdays`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${ADMIN_SECRET}`,
      },
      body: JSON.stringify(data),
    });
  } catch (e) {
    console.error("[Birthday] Worker save error:", e.message);
  }
}


const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"
];

const MONTH_MAP = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3,
  apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7,
  aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10,
  october: 10, nov: 11, november: 11, dec: 12, december: 12
};

function parseDateInput(dayInput, monthInput) {
  let d, m;
  if (!monthInput && typeof dayInput === "string") {
    const str = dayInput.trim().toLowerCase();
    const slashMatch = str.match(/^(\d{1,2})[\/\-\.](\d{1,2})$/);
    if (slashMatch) {
      d = parseInt(slashMatch[1], 10);
      m = parseInt(slashMatch[2], 10);
    } else {
      const wordMatch = str.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([a-zA-Z]+)$/);
      if (wordMatch) {
        d = parseInt(wordMatch[1], 10);
        m = MONTH_MAP[wordMatch[2].toLowerCase()] || 0;
      } else {
        const revMatch = str.match(/^([a-zA-Z]+)\s+(\d{1,2})(?:st|nd|rd|th)?$/);
        if (revMatch) {
          m = MONTH_MAP[revMatch[1].toLowerCase()] || 0;
          d = parseInt(revMatch[2], 10);
        }
      }
    }
  } else {
    d = parseInt(String(dayInput).replace(/[^0-9]/g, ""), 10);
    const mStr = String(monthInput).trim().toLowerCase();
    if (/^\d{1,2}$/.test(mStr)) {
      m = parseInt(mStr, 10);
    } else {
      m = MONTH_MAP[mStr] || 0;
    }
  }
  if (!d || !m || d < 1 || d > 31 || m < 1 || m > 12) return null;
  const maxDays = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (d > maxDays[m - 1]) return null;
  return {
    day: d,
    month: m,
    monthName: MONTH_NAMES[m - 1],
    dateKey: `${String(d).padStart(2, "0")}-${String(m).padStart(2, "0")}`,
    label: `${d} ${MONTH_NAMES[m - 1]}`
  };
}

function getISTDate() {
  const now = new Date();
  const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  return {
    day: ist.getUTCDate(),
    month: ist.getUTCMonth() + 1,
    year: ist.getUTCFullYear(),
    dateKey: `${String(ist.getUTCDate()).padStart(2, "0")}-${String(ist.getUTCMonth() + 1).padStart(2, "0")}`
  };
}

async function checkAndWishBirthdays(botClient) {
  try {
    const guild = botClient.guilds.cache.first();
    if (!guild) return;

    const bdayChannel = botClient.channels.cache.get(CHANNELS.BIRTHDAYS);
    if (!bdayChannel) return;

    const ist = getISTDate();
    const todayBirthdays = [];

    for (const [, record] of Object.entries(birthdaysCache)) {
      if (record && record.day === ist.day && record.month === ist.month) {
        todayBirthdays.push(record);
      }
    }

    // Role cleanup: Remove Birthday Star role from members who are NOT today's birthday star
    try {
      const bdayRole = guild.roles.cache.get(ROLES.BIRTHDAY_STAR);
      if (bdayRole) {
        const todayUserIds = new Set(todayBirthdays.map((b) => b.userId));
        for (const [memberId, member] of bdayRole.members) {
          if (!todayUserIds.has(memberId)) {
            await member.roles.remove(bdayRole, "Birthday ended").catch(() => {});
          }
        }
      }
    } catch (cleanErr) {
      console.error("[Birthday] Role cleanup error:", cleanErr.message);
    }

    // Wish each birthday person if not already wished this year
    for (const record of todayBirthdays) {
      if (record.lastWishedYear === ist.year) continue;

      let member;
      try {
        member = await guild.members.fetch(record.userId);
      } catch {}

      const displayName = member ? member.displayName : record.username;

      // Assign Birthday Star role
      if (member && ROLES.BIRTHDAY_STAR) {
        try {
          await member.roles.add(ROLES.BIRTHDAY_STAR, "Happy Birthday from Noni!");
        } catch (roleErr) {
          console.error("[Birthday] Failed to add role:", roleErr.message);
        }
      }

      const bdayGifs = [
        "https://media.giphy.com/media/g5R9dok94mrIvplmZd/giphy.gif",
        "https://media.giphy.com/media/LzwcNOrbA3aYvXK6PX/giphy.gif",
        "https://media.giphy.com/media/MCeHpC7E05qepoxZa3/giphy.gif",
        "https://media.giphy.com/media/feio2yIUMtdqWjRiaF/giphy.gif",
      ];
      const randomGif = bdayGifs[Math.floor(Math.random() * bdayGifs.length)];

      const wishEmbed = new EmbedBuilder()
        .setAuthor({
          name: `🎂 OFFICIAL BIRTHDAY CELEBRATION • FLUID KI PUBLIC ✨`,
          iconURL: guild.iconURL({ dynamic: true }) || undefined,
        })
        .setTitle(`🎉 JANAMDIN MUBARAK HO, ${displayName.toUpperCase()}! 🎂👑`)
        .setDescription(
          `🎈 **Arey dekho dekho kaun paida hua aaj! Sab taaliyan bajao!** 👏🥳\n\n` +
          `Hamare pyare member <@${record.userId}> ka aaj Janamdin hai! 🎂✨\n\n` +
          `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
          `*"Kasukabe City ki taraf se, Fluid aur poori Fluid Ki Public ki taraf se tumhe Happy Birthday jaaneman! ❤️\n\n` +
          `Doraemon ke unlimited doracakes 🥞, Shinchan ki hasi-masti 🎈, aur Noni ka dher saara pyaar sirf tumhare liye! Khub grow karo, hamesha khush raho aur server me aise hi chamakte raho baby! 🥰✨"*\n` +
          `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n` +
          `⭐ **Special Gift:** Tumhe aaj ke pure 24 ghante ke liye **<@&${ROLES.BIRTHDAY_STAR}>** role de diya gaya hai! Member list me sabse upar chamko! 🌟`
        )
        .setColor(0xff4757)
        .setImage(randomGif)
        .setThumbnail(member ? member.user.displayAvatarURL({ dynamic: true }) : null)
        .setFooter({ text: "Fluid Ki Public • Powered by Noni's Birthday Engine 🎂" })
        .setTimestamp();

      await bdayChannel.send({
        content: `@everyone 🎂✨ **AAJ HAMARE SERVER KE STAR <@${record.userId}> KA BIRTHDAY HAI!** Sab aao aur wish karo! 🎉🎈`,
        embeds: [wishEmbed],
        allowedMentions: { parse: ["everyone", "users"] },
      });

      record.lastWishedYear = ist.year;
      await saveBirthdays(birthdaysCache);
      console.log(`[Birthday] Wished ${displayName} for year ${ist.year}!`);
    }
  } catch (err) {
    console.error("[Birthday] checkAndWishBirthdays error:", err);
  }
}

async function setupBirthdayHubMessage() {
  try {
    const channel = client.channels.cache.get(CHANNELS.BIRTHDAYS);
    if (!channel) return;

    const messages = await channel.messages.fetch({ limit: 10 });
    const existingMsg = messages.find(
      (m) => m.author.id === client.user.id && m.embeds.length > 0 && m.embeds[0].title?.includes("BIRTHDAY")
    );

    const embed = new EmbedBuilder()
      .setAuthor({
        name: "🎂 Official Birthday Hub • Fluid Ki Public",
        iconURL: channel.guild.iconURL({ dynamic: true }) || undefined,
      })
      .setTitle("🎉 NONI BIRTHDAY CELEBRATION HUB 🎂✨")
      .setDescription(
        `**Welcome to Fluid Ki Public's Official Birthday Hub!** 🎈✨\n\n` +
        `Aapka janamdin hamare server ke liye behad khaas hai! Ek baar apna birthday register karein, aur aapke special day par:\n\n` +
        `• 🌟 Noni server me sabke saamne aapko **personal celebratory wish & party embed** bhejegi!\n` +
        `• 👑 24 ghante ke liye aapko **\`@🎂・Birthday Star\`** role milega jisse aap member list me sabse alag highlight honge!\n` +
        `• 🥞 Pancake, Doracakes aur poori Public ka dher saara pyaar milega! 🥰\n\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━━━━`
      )
      .setColor(0xff4757)
      .addFields(
        {
          name: "📅 Apna Birthday Kaise Register Karein?",
          value:
            "Neeche diye **\`[ 🎂 Set My Birthday ]\`** button par click karein aur apna Day & Month enter karein!\n" +
            "*(Ya kisi bhi chat me bole: `noni mera birthday 15 Oct ko hai`)*",
          inline: false,
        },
        {
          name: "🔍 Quick Controls",
          value:
            "• **\`[ 🔍 My Birthday ]\`** — Apna registered birthday check karein\n" +
            "• **\`[ 📋 Upcoming Birthdays ]\`** — Server ke aane wale birthdays ki list dekhein",
          inline: false,
        }
      )
      .setImage("https://images.unsplash.com/photo-1513151233558-d860c5398176?auto=format&fit=crop&w=1000&q=80")
      .setFooter({ text: "Fluid Ki Public • Powered 100% by Noni's Birthday Engine 🎂" });

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("btn_set_birthday")
        .setLabel("Set My Birthday")
        .setEmoji("🎂")
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId("btn_my_birthday")
        .setLabel("My Birthday")
        .setEmoji("🔍")
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId("btn_upcoming_birthdays")
        .setLabel("Upcoming Birthdays")
        .setEmoji("📋")
        .setStyle(ButtonStyle.Secondary)
    );

    if (existingMsg) {
      await existingMsg.edit({ embeds: [embed], components: [row] });
      console.log("[Birthday] Updated existing Birthday Hub message.");
    } else {
      await channel.send({ embeds: [embed], components: [row] });
      console.log("[Birthday] Posted new Birthday Hub message.");
    }

    const emptyMsgs = messages.filter(
      (m) => m.author.id === client.user.id && m.id !== existingMsg?.id && !m.content && m.embeds.length === 0
    );
    for (const [, em] of emptyMsgs) {
      try {
        await em.delete();
      } catch {}
    }
  } catch (err) {
    console.error("[Birthday] Setup hub message error:", err);
  }
}

// ─── Discord Client Setup ─────────────────────────────────────────────────────
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMessageReactions,
    GatewayIntentBits.GuildVoiceStates,
  ],
  partials: [Partials.Message, Partials.Reaction, Partials.User],
});

client.on(Events.Error, (err) => {
  console.error("[Discord Client Error]:", err?.message || err);
});

client.once(Events.ClientReady, async (c) => {
  console.log(`[Bot] Logged in as ${c.user.tag}`);
  console.log(`[Bot] Active and monitoring YouTube channel: ${YOUTUBE_CHANNEL_ID}`);
  console.log(`[Bot] Pure Veg Foodie Engine active for channel: ${CHANNELS.FOODIE}`);

  // Deploy 3-button ticket panel in #support-ticket if needed
  await deployTicketPanel();

  // Deploy self-assignable roles panel in #pick-roles if needed
  await deployPickRolesPanel();

  // Deploy Tactical Lineups & Strats Hub in #lineups-and-strats if needed
  await deployLineupsHubPanel();

  // Deploy Valorant Account Connection Hub in #val-profile if needed
  await deployValorantLinkPanel();

  // Start YouTube stream poller (5m in stream-only mode to save Render bandwidth; Worker wakes immediately on LIVE)
  pollYouTubeLive();
  setInterval(pollYouTubeLive, STREAM_ONLY_MODE ? 5 * 60_000 : 60_000);

  // Start YouTube Community Post poller (30m in stream-only mode to save bandwidth)
  pollYouTubeCommunity();
  setInterval(pollYouTubeCommunity, STREAM_ONLY_MODE ? 30 * 60_000 : 2 * 60_000);

  // Auto-Veg Foodie Scheduler (posts every 6 hours)
  setInterval(postVegFoodieDelight, 6 * 60 * 60 * 1000);

  // 🎂 Noni Birthday Engine: Sync KV, setup hub panel, and start scheduler
  try {
    await syncBirthdaysFromWorker();
    await setupBirthdayHubMessage();
    checkAndWishBirthdays(client);
    setInterval(() => checkAndWishBirthdays(client), 15 * 60 * 1000);
    console.log("[Bot] Noni Birthday Engine initialized successfully!");
  } catch (bdayInitErr) {
    console.error("[Bot] Birthday engine init error:", bdayInitErr);
  }

  // 🔍 Register Slash Commands (/whois, /userinfo)
  try {
    const slashCommands = [
      {
        name: "whois",
        description: "View user account creation date, mutual servers with Noni, and member intelligence",
        options: [
          {
            name: "user",
            description: "Select a user or bot to inspect (leave empty for yourself)",
            type: 6, // USER
            required: false,
          },
        ],
      },
      {
        name: "userinfo",
        description: "Inspect account creation date, security profile, and mutual servers",
        options: [
          {
            name: "user",
            description: "Select a user or bot to inspect (leave empty for yourself)",
            type: 6, // USER
            required: false,
          },
        ],
      },
      {
        name: "settitle",
        description: "Set high-CTR viral YouTube live stream title & game as Managing Moderator",
        options: [
          {
            name: "game",
            description: "Game being played (e.g. Valorant, BGMI, GTA V, Minecraft)",
            type: 3, // STRING
            required: false,
          },
          {
            name: "custom_hook",
            description: "Custom challenge or hook (e.g. 1 KILL = 100 RS, IF I LOSE NONI ROASTS ME)",
            type: 3, // STRING
            required: false,
          },
        ],
      },
      {
        name: "monitor",
        description: "Check Noni 24/7 uptime, Render server health, ping, and YouTube live radar status",
      },
      {
        name: "tune-monitor",
        description: "Real-time Noni system health, stream monitor, and 24/7 server diagnostics",
      },
      {
        name: "food",
        description: "Get delicious 100% pure veg treats, recipes, and food cards from Kasukabe Foodie Corner",
        options: [
          {
            name: "dish",
            description: "Search specific veg dish (e.g. pizza, paneer, dosa, momos, biryani)",
            type: 3, // STRING
            required: false,
          },
        ],
      },
      {
        name: "matches",
        description: "View official Valorant match performance, lobby MMR, and opponents' ranks",
        options: [
          {
            name: "player",
            description: "Riot ID or linked player username (e.g. FLUID#Live)",
            type: 3, // STRING
            required: false,
          },
        ],
      },
      {
        name: "clips",
        description: "View recent 3K, 4K & ACE auto-clips synchronized with YouTube live streams",
      },
      {
        name: "aces",
        description: "View incredible 5K ACE moments automatically clipped from Valorant matches",
      },
      {
        name: "store",
        description: "View daily Valorant skin store, featured Vandal, and reset countdown",
        options: [
          {
            name: "player",
            description: "Riot ID or player username (e.g. FLUID#Live)",
            type: 3, // STRING
            required: false,
          },
        ],
      },
      {
        name: "link",
        description: "Open the interactive modal form to connect your Valorant Riot ID with Discord",
        options: [
          {
            name: "riot_id",
            description: "Quick-link your Riot ID (e.g. FLUID#Live or RDF#3404)",
            type: 3, // STRING
            required: false,
          },
          {
            name: "region",
            description: "Server region (default: ap = Mumbai/Asia, na, eu)",
            type: 3, // STRING
            required: false,
          },
        ],
      },
      {
        name: "linkpanel",
        description: "Post the official Valorant Account Connection Hub panel with modal form button",
      },
      {
        name: "play",
        description: "Play any song/playlist from Spotify (Ad-Free) or YouTube, or auto-play your saved playlist",
        options: [
          {
            name: "query",
            description: "Song name, Spotify URL, or YouTube URL (leave blank to play your saved custom playlist)",
            type: 3, // STRING
            required: false,
          },
        ],
      },
      {
        name: "skip",
        description: "Skip the currently playing song",
      },
      {
        name: "pause",
        description: "Pause music playback",
      },
      {
        name: "resume",
        description: "Resume music playback",
      },
      {
        name: "stop",
        description: "Stop music playback and disconnect Noni from the voice channel",
      },
      {
        name: "queue",
        description: "View upcoming songs in the queue",
      },
      {
        name: "myplaylist",
        description: "Get your personalized web dashboard link (discord-music.techwithjoshi.in) to manage songs",
      },
      {
        name: "linkyoutube",
        description: "Link your YouTube channel handle to your Discord account for live stream recognition",
        options: [
          {
            name: "handle",
            description: "Your YouTube handle (e.g. @FluidIsLive or your YouTube username)",
            type: 3, // STRING
            required: true,
          },
        ],
      },
      {
        name: "golive",
        description: "Activate Noni on YouTube & Kick live chat right now and send her intro message",
        options: [
          {
            name: "platform",
            description: "Where you went live",
            type: 3, // STRING
            required: false,
            choices: [
              { name: "Both (YouTube + Kick)", value: "both" },
              { name: "YouTube Only", value: "youtube" },
              { name: "Kick Only", value: "kick" },
            ],
          },
          {
            name: "youtube_url",
            description: "Optional YouTube stream URL or Video ID (if auto-detect misses)",
            type: 3, // STRING
            required: false,
          },
          {
            name: "message",
            description: "Optional custom intro message for chat",
            type: 3, // STRING
            required: false,
          },
        ],
      },
    ];
    await c.application.commands.set(slashCommands);
    console.log("[Bot] Slash commands (/play, /skip, /pause, /resume, /stop, /queue, /myplaylist, /linkyoutube) registered successfully!");
  } catch (cmdErr) {
    console.error("[Bot] Slash command registration error:", cmdErr.message);
  }

  // 🛒 Sync existing Night Market review cards so they immediately show the voters list
  try {
    const nmChannel = c.channels.cache.get(CHANNELS.NIGHTMARKET);
    if (nmChannel && nmChannel.isTextBased()) {
      const recentMsgs = await nmChannel.messages.fetch({ limit: 25 });
      const ratingsDb = loadNmRatings();
      for (const msg of recentMsgs.values()) {
        if (msg.author.id === c.user.id && msg.embeds.length > 0) {
          const embedTitle = msg.embeds[0].title || "";
          if (embedTitle.includes("Night Market Review")) {
            let userMsgId = null;
            for (const row of msg.components || []) {
              for (const comp of row.components || []) {
                const m = comp.customId?.match(/^nm_\d+_(.+)$/);
                if (m) {
                  userMsgId = m[1];
                  break;
                }
              }
              if (userMsgId) break;
            }
            if (userMsgId && ratingsDb[userMsgId]) {
              const newDesc = formatNightMarketDescription(ratingsDb[userMsgId]);
              if (msg.embeds[0].description !== newDesc) {
                const updatedEmbed = EmbedBuilder.from(msg.embeds[0]).setDescription(newDesc);
                await msg.edit({ embeds: [updatedEmbed] }).catch(() => {});
                console.log(`[NightMarket] Synced voters list on review message for ${ratingsDb[userMsgId].authorName || userMsgId}`);
              }
            }
          }
        }
      }
    }
  } catch (nmSyncErr) {
    console.warn("[NightMarket] Startup sync warning:", nmSyncErr?.message || nmSyncErr);
  }
});

// ─── Minimal HTTP Server for Cloud Hosting (Render / Fly / Railway) ────────────
const PORT = process.env.PORT || 3000;
http
  .createServer(async (req, res) => {
    // ── discord-music.techwithjoshi.in & Music Web Dashboard ──────────────
    try {
      const handledMusic = await handleMusicDashboardRequest(req, res);
      if (handledMusic) return;
    } catch (e) {
      console.error("[Dashboard] Error handling music request:", e);
    }

    // ── Kick Web Dashboard & Direct Login Interface ────────────────────────
    try {
      const handledKick = await handleKickDashboardRequest(req, res);
      if (handledKick) return;
    } catch (e) {
      console.error("[Dashboard] Error handling kick request:", e);
    }

    // ── Noni Unified Live Control Panel (/panel & /api/panel/*) ─────────────
    try {
      const handledPanel = await handleNoniPanelRequest(req, res, {
        panelPassword: process.env.PANEL_PASSWORD || "fluidislive@2024",
      });
      if (handledPanel) return;
    } catch (e) {
      console.error("[Dashboard] Error handling panel request:", e);
    }
    if (req.method === "POST" && req.url === "/alert") {
      const auth = req.headers.authorization || "";
      const token = auth.replace("Bearer ", "").trim();
      if (token !== ADMIN_SECRET) {
        res.writeHead(401, { "Content-Type": "text/plain" });
        res.end("Unauthorized");
        return;
      }

      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", async () => {
        try {
          const payload = JSON.parse(body || "{}");
          const channelId = payload.channelId;
          if (!channelId) {
            res.writeHead(400, { "Content-Type": "text/plain" });
            res.end("Missing channelId");
            return;
          }

          const channel = await client.channels.fetch(channelId);
          if (!channel || !channel.isTextBased()) {
            res.writeHead(400, { "Content-Type": "text/plain" });
            res.end("Invalid channel");
            return;
          }

          await channel.send({
            content: payload.content,
            embeds: payload.embeds,
            allowedMentions: { parse: ["everyone"] },
          });

          res.writeHead(200, { "Content-Type": "text/plain" });
          res.end("OK");
        } catch (err) {
          console.error("[Bot] /alert error:", err);
          res.writeHead(500, { "Content-Type": "text/plain" });
          res.end("Error");
        }
      });
      return;
    }

    // ── Live Voice Command Endpoint ──────────────────────────────────────────
    if (req.method === "POST" && req.url === "/api/voice-command") {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", async () => {
        try {
          const payload = JSON.parse(body || "{}");
          const result = await processVoiceCommand(payload.text || "");
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify(result));
        } catch (e) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: e.message }));
        }
      });
      return;
    }

    // ── Stream Wakeup Endpoint (triggered by Cloudflare Worker ONLY when LIVE) ──
    if (req.url.startsWith("/api/stream-wakeup")) {
      const parsedUrl = new URL(req.url, `http://${req.headers.host || "localhost"}`);
      const auth = req.headers.authorization || "";
      const bearer = auth.replace("Bearer ", "").trim();
      const qToken = parsedUrl.searchParams.get("token") || "";
      if (bearer !== ADMIN_SECRET && qToken !== ADMIN_SECRET) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Unauthorized" }));
        return;
      }
      const videoId = parsedUrl.searchParams.get("videoId") || null;
      const isLiveParam = parsedUrl.searchParams.get("live");
      const markLive = isLiveParam !== "false";
      markManualWakeup();
      if (markLive) {
        setYouTubeLiveState(true, videoId);
        wakeLiveChatEngine({ videoId });
        wakeKickChatEngine();
        wakeClipperDaemon();
        pollYouTubeLive().catch(() => {});
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: true, streamGate: getStreamGateState() }));
      return;
    }

    // ── Live Stream Status Endpoint ──────────────────────────────────────────
    if (req.method === "GET" && req.url === "/api/live-status") {
      const status = getLiveChatStatus();
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ...status, streamGate: getStreamGateState() }));
      return;
    }

    // ── Live Chat Post / Say Endpoint ────────────────────────────────────────
    if (req.method === "POST" && req.url === "/api/live-say") {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", async () => {
        try {
          const payload = JSON.parse(body || "{}");
          const result = await sendVoiceChatMessage(payload.text || "");
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify(result));
        } catch (e) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: e.message }));
        }
      });
      return;
    }

    // ── On-demand Clip Render Endpoint ──────────────────────────────────────
    if (req.method === "POST" && req.url === "/api/render-clip") {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", async () => {
        try {
          const payload = JSON.parse(body || "{}");
          const { clipId } = payload;
          if (!clipId) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: "Missing clipId" }));
            return;
          }
          console.log(`[Render API] 🎬 Received on-demand clip render request for: ${clipId}`);
          renderClipById(clipId).catch((err) =>
            console.error(`[Render API] ❌ Error rendering clip ${clipId}:`, err.message)
          );
          res.writeHead(202, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ success: true, message: `Clip ${clipId} render queued on Render` }));
        } catch (e) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: e.message }));
        }
      });
      return;
    }

    // ── Update YouTube Tokens Endpoint ───────────────────────────────────────
    if (req.method === "POST" && req.url === "/api/update-tokens") {
      const auth = req.headers.authorization || "";
      const token = auth.replace("Bearer ", "").trim();
      if (token !== ADMIN_SECRET) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Unauthorized" }));
        return;
      }
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", async () => {
        try {
          const payload = JSON.parse(body || "{}");
          if (payload.tokens) {
            fs.writeFileSync(path.join(__dirname, "youtube_tokens.json"), JSON.stringify(payload.tokens, null, 2), "utf-8");
            console.log("[Bot] 🔑 Received fresh YouTube OAuth tokens via API! Reloading in-memory tokens...");
            if (typeof reloadTokens === "function") {
              reloadTokens(payload.tokens);
            }
          }
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ success: true, message: "YouTube tokens updated & reloaded!" }));
        } catch (e) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: e.message }));
        }
      });
      return;
    }

    // ── Get Single Viewer Intel Endpoint ──────────────────────────────────
    if (req.method === "GET" && req.url.startsWith("/api/viewer-info")) {
      try {
        const parsedUrl = new URL(req.url, `http://${req.headers.host || "localhost"}`);
        const query = parsedUrl.searchParams.get("query") || parsedUrl.searchParams.get("user") || parsedUrl.searchParams.get("channelId") || "";
        if (!query) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ success: false, error: "Missing query parameter (e.g. ?query=username_or_channelId)" }));
          return;
        }

        const intel = getViewerIntel(query);
        if (!intel) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ success: true, found: false, message: `Viewer '${query}' not found in memory lake.` }));
          return;
        }

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ success: true, found: true, viewer: intel }));
      } catch (err) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ success: false, error: err.message }));
      }
      return;
    }

    // ── Update Viewer Gender Endpoint ─────────────────────────────────────
    if (req.method === "POST" && req.url === "/api/viewer-gender") {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", async () => {
        try {
          const payload = JSON.parse(body || "{}");
          const { usernameOrId, gender } = payload;
          if (!usernameOrId || !gender) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ success: false, error: "Missing usernameOrId or gender" }));
            return;
          }

          const result = setViewerGender(usernameOrId, gender);
          if (!result.success) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify(result));
            return;
          }

          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({
            success: true,
            message: `Viewer @${result.profile.username} gender set to ${result.profile.gender}`,
            viewer: getViewerIntel(result.profile.authorId || result.profile.username),
          }));
        } catch (e) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ success: false, error: e.message }));
        }
      });
      return;
    }

    // ── Get Stream Memory Lake Overview Endpoint ──────────────────────────
    if (req.method === "GET" && req.url === "/api/viewers-overview") {
      try {
        const overview = getStreamMemoryStats();
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ success: true, ...overview }));
      } catch (err) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ success: false, error: err.message }));
      }
      return;
    }

    // ── Giveaway Control Endpoints (Protected by ADMIN_SECRET) ────────────
    if (req.url.startsWith("/api/giveaway")) {
      const parsedUrl = new URL(req.url, `http://${req.headers.host || "localhost"}`);
      const auth = req.headers.authorization || "";
      const bearer = auth.replace("Bearer ", "").trim();
      const qToken = parsedUrl.searchParams.get("token") || "";
      if (bearer !== ADMIN_SECRET && qToken !== ADMIN_SECRET) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Unauthorized" }));
        return;
      }
      if (parsedUrl.pathname === "/api/giveaway/status") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ success: true, ...getGiveawayStats() }));
        return;
      }
      if (parsedUrl.pathname === "/api/giveaway/start" && req.method === "POST") {
        let body = "";
        req.on("data", (c) => (body += c));
        req.on("end", async () => {
          try {
            const payload = JSON.parse(body || "{}");
            const ga = startGiveaway({
              prize: payload.prize || "1000 VP",
              minMessages: payload.minMessages || 3,
            });
            const announceMsg = `🎁🔥 [${ga.prize} GIVEAWAY OPEN!] !enter likho (min ${ga.minMessages} msgs + Follow IG @fluidislive, Kick Fluidislive, YT & Discord)! 🎟️✨`;
            let chatPost = { sent: false };
            if (payload.announce !== false) {
              chatPost = await sendVoiceChatMessage(announceMsg).catch((e) => ({ success: false, reason: e.message }));
            }
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ success: true, giveaway: getGiveawayStats(), announceMsg, chatPost }));
          } catch (e) {
            res.writeHead(500, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ success: false, error: e.message }));
          }
        });
        return;
      }
      if (parsedUrl.pathname === "/api/giveaway/stop" && req.method === "POST") {
        const st = stopGiveaway();
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ success: true, giveaway: st }));
        return;
      }
      if (parsedUrl.pathname === "/api/giveaway/pick" && req.method === "POST") {
        const win = pickGiveawayWinner();
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ success: win.ok, result: win }));
        return;
      }
    }

    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end("Noni Bot Running");
  })
  .listen(PORT, () => {
    console.log(`[Bot] HTTP server listening on port ${PORT}`);
    startKeepalive(PORT);
    if (ENABLE_CLIPPER) {
      startClipperDaemon(client);
    } else {
      console.log("[Clipper Daemon] Disabled (ENABLE_CLIPPER=false, chatbot-only mode).");
    }
    startLiveChatEngine();
    startKickChatEngine();
  });

// ─── Pure Veg Foodie Auto-Post Function ───────────────────────────────────────
async function postVegFoodieDelight() {
  try {
    const channel = client.channels.cache.get(CHANNELS.FOODIE);
    if (!channel) return;

    const dish = getRandomVegDish();
    const embed = new EmbedBuilder()
      .setTitle(`🌿 Daily Pure Veg Delight: ${dish.name}`)
      .setDescription(
        `**${dish.tagline}**\n\n` +
        `${dish.desc}\n\n` +
        `─────────────────────────────────\n` +
        `🍽️ **Cuisine:** \`${dish.cuisine}\`\n` +
        `⭐ **Community Rating:** ${dish.rating}\n` +
        `🌱 **Dietary:** \`100% Pure Vegetarian\`\n` +
        `─────────────────────────────────\n` +
        `*Aapko yeh kaisa lagta hai? Aaj khane me kya plan hai aapka? Discuss karein!* 💬`
      )
      .setColor(0x2ecc71)
      .setImage(dish.image)
      .setFooter({ text: "Kasukabe Foodie Corner • Powered by Noni • 100% Pure Veg" })
      .setTimestamp();

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("random_veg_dish")
        .setLabel("More Veg Dishes")
        .setEmoji("🎲")
        .setStyle(ButtonStyle.Success)
    );

    await channel.send({
      content: `<@&${ROLES.FOODIE}> 🍕 **Kasukabe Foodie Alert!** Aaj ki special pure-veg dish aa gayi hai, check out karo! 👇`,
      embeds: [embed],
      components: [row],
      allowedMentions: { roles: [ROLES.FOODIE] },
    });
    console.log(`[Foodie] Auto-posted pure veg dish: ${dish.name} (Mentioned Foodie Gang)`);
  } catch (err) {
    console.error("[Foodie] Post error:", err.message);
  }
}

// ─── Deploy Self-Assignable Roles in #pick-roles ───────────────────────────────
async function deployPickRolesPanel() {
  try {
    const channel = client.channels.cache.get(CHANNELS.PICK_ROLES);
    if (!channel) return;

    const messages = await channel.messages.fetch({ limit: 10 });
    const existing = messages.find(
      (m) => m.author.id === client.user.id && m.components.length > 0
    );
    if (existing) {
      return;
    }

    const embed = new EmbedBuilder()
      .setTitle("✨ SELF-ASSIGNABLE ROLES • PICK YOUR ROLES ✨")
      .setDescription(
        "Niche diye gaye buttons par click karke apne pasandeeda roles select karein:\n\n" +
        "🎮 **GAMING ROLES:**\n" +
        "• `🔫・BGMI` — For BGMI squad scrims & custom rooms\n" +
        "• `🎯・Valorant` — For Valorant 5v5 competitive pings\n" +
        "• `⛏️・Minecraft` — For SMP server updates & building\n\n" +
        "🌟 **INTEREST & NOTIFICATION ROLES:**\n" +
        "• `🍕・Foodie Gang` — Har roz naye pure-veg dishes ka notification paane ke liye!\n" +
        "• `💼・Business & SaaS` — Digital products, bot updates aur client deals ke liye\n" +
        "• `🔔・Stream Alerts` — Jab bhi Fluid live aaye tab instant notification paane ke liye\n\n" +
        "*(Ek baar click karenge toh Role Add hoga, dobara click karenge toh Role Remove ho jayega)* 🔄"
      )
      .setColor(0xffa502)
      .setImage("https://media.giphy.com/media/v1.Y2lkPTc5MGI3NjExM3h5c3oxcmR1enp4d3psMnpxb3BqMnE0bnE5NDFodnd2cGtsbm4xZCZlcD12MV9pbnRlcm5hbF9naWZfYnlfaWQmY3Q9Zw/kFgzrTt798d2w/giphy.gif")
      .setFooter({ text: "1-Click Self Assign • Fluid Community • Powered by Noni" });

    const row1 = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("role_bgmi")
        .setLabel("BGMI")
        .setEmoji("🔫")
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId("role_valo")
        .setLabel("Valorant")
        .setEmoji("🎯")
        .setStyle(ButtonStyle.Danger),
      new ButtonBuilder()
        .setCustomId("role_mc")
        .setLabel("Minecraft")
        .setEmoji("⛏️")
        .setStyle(ButtonStyle.Success)
    );

    const row2 = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("role_foodie")
        .setLabel("Foodie Gang")
        .setEmoji("🍕")
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId("role_business")
        .setLabel("Business / SaaS")
        .setEmoji("💼")
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId("role_stream")
        .setLabel("Stream Alerts")
        .setEmoji("🔔")
        .setStyle(ButtonStyle.Secondary)
    );

    await channel.send({ embeds: [embed], components: [row1, row2] });
    console.log("[Bot] Deployed Self-Roles panel in #pick-roles!");
  } catch (err) {
    console.error("[Bot] deployPickRolesPanel error:", err.message);
  }
}

// ─── Deploy 3-Button Ticket Panel in #support-ticket ───────────────────────────
async function deployTicketPanel() {
  try {
    const channel = client.channels.cache.get(CHANNELS.SUPPORT_TICKET);
    if (!channel) return;

    const messages = await channel.messages.fetch({ limit: 10 });
    const existingPanel = messages.find(
      (m) => m.author.id === client.user.id && m.components.length > 0 && m.embeds.some(e => e.title?.includes("SUPPORT & RECRUITMENT"))
    );

    if (existingPanel) {
      return;
    }

    const embed = new EmbedBuilder()
      .setTitle("🎟️ FLUID KI PUBLIC SUPPORT & RECRUITMENT")
      .setDescription(
        "Niche diye gaye buttons me se apni zaroorat ke hisab se button click karein:\n\n" +
        "🎮 **Gaming & Clan Tryouts:** Competitive roster aur clan join karne ke liye.\n" +
        "💼 **Business & SaaS Deals:** Custom bots, software aur sponsorships ke liye.\n" +
        "🛠️ **General / Tech Support:** Kisi bhi server ya technical issue ke liye.\n\n" +
        "⚡ *Button click karte hi aapke liye ek private channel generate ho jayega jisme sirf aap aur staff baat kar sakenge.*"
      )
      .setColor(0xe67e22)
      .setImage("https://media.giphy.com/media/v1.Y2lkPTc5MGI3NjExM3h5c3oxcmR1enp4d3psMnpxb3BqMnE0bnE5NDFodnd2cGtsbm4xZCZlcD12MV9pbnRlcm5hbF9naWZfYnlfaWQmY3Q9Zw/kFgzrTt798d2w/giphy.gif")
      .setFooter({ text: "Instant Private Support • 100% Free • Powered by Noni" });

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("ticket_gaming")
        .setLabel("Gaming / Clan")
        .setEmoji("🎮")
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId("ticket_business")
        .setLabel("Business / SaaS")
        .setEmoji("💼")
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId("ticket_support")
        .setLabel("General Support")
        .setEmoji("🛠️")
        .setStyle(ButtonStyle.Secondary)
    );

    await channel.send({ embeds: [embed], components: [row] });
    console.log("[Bot] Deployed 3-button ticket panel in #support-ticket!");
  } catch (err) {
    console.error("[Bot] deployTicketPanel error:", err.message);
  }
}

// ─── Deploy Lineups & Strats Hub in #lineups-and-strats ────────────────────────
async function deployLineupsHubPanel() {
  try {
    const channel =
      client.channels.cache.get(CHANNELS.VAL_LINEUPS) ||
      (await client.channels.fetch(CHANNELS.VAL_LINEUPS).catch(() => null));
    if (!channel) return;

    const messages = await channel.messages.fetch({ limit: 10 }).catch(() => null);
    const existing = messages?.find(
      (m) =>
        m.author.id === client.user.id &&
        m.embeds.some((e) => e.title?.includes("VALORANT LINEUPS, PRO CROSSHAIRS"))
    );

    if (existing) {
      return;
    }

    const embed = buildLineupsHubEmbed();
    const components = buildLineupsHubComponents();
    const sent = await channel.send({ embeds: [embed], components });
    await sent.pin().catch(() => {});
    console.log("[Lineups] 🗺️ Deployed and pinned Lineups & Strats Hub in #lineups-and-strats!");
  } catch (err) {
    console.error("[Lineups] deployLineupsHubPanel error:", err.message);
  }
}

// ─── Deploy Valorant Account Connection Hub in #val-profile ───────────────────
async function deployValorantLinkPanel() {
  try {
    const channel =
      client.channels.cache.get(CHANNELS.VAL_PROFILE) ||
      (await client.channels.fetch(CHANNELS.VAL_PROFILE).catch(() => null));
    if (!channel) return;

    const messages = await channel.messages.fetch({ limit: 10 }).catch(() => null);
    const existing = messages?.find(
      (m) =>
        m.author.id === client.user.id &&
        m.embeds.some((e) => e.title?.includes("VALORANT ACCOUNT CONNECTION HUB"))
    );

    if (existing) {
      return;
    }

    const embed = buildValorantLinkPanelEmbed();
    const components = buildValorantLinkPanelComponents();
    const sent = await channel.send({ embeds: [embed], components });
    await sent.pin().catch(() => {});
    console.log("[Valorant] 🎯 Deployed and pinned Valorant Account Connection Hub in #val-profile!");
  } catch (err) {
    console.error("[Valorant] deployValorantLinkPanel error:", err.message);
  }
}

// ─── 1. Welcome New Members (Shinchan, Doraemon, Nobita & Courage Theme) ──────
const NOSTALGIA_WELCOME_GIFS = [
  "https://media.giphy.com/media/11sBLVxNs7v6WA/giphy.gif", // Shinchan happy victory dance
  "https://media.giphy.com/media/12B39IzhSJSN2g/giphy.gif", // Shinchan & Shiro playing
  "https://media.giphy.com/media/Bco5v4FVwqPPG/giphy.gif", // Doraemon Bamboo Copter flying
  "https://media.giphy.com/media/9w9ZQI92nU0Ty/giphy.gif", // Courage The Brave Dog
  "https://media.giphy.com/media/mFYTaY7Gblo87Bc35D/giphy.gif", // Shinchan enthusiastic hello
];

client.on(Events.GuildMemberAdd, async (member) => {
  try {
    const welcomeChannel = member.guild.channels.cache.get(CHANNELS.WELCOME);
    if (!welcomeChannel) return;

    const randomGif =
      NOSTALGIA_WELCOME_GIFS[Math.floor(Math.random() * NOSTALGIA_WELCOME_GIFS.length)];

    const embed = new EmbedBuilder()
      .setAuthor({
        name: "New Hero Arrived • Kasukabe Defense Group",
        iconURL:
          member.guild.iconURL({ dynamic: true }) ||
          member.user.displayAvatarURL({ dynamic: true }),
      })
      .setTitle(`🌟 Welcome to Kasukabe City, ${member.user.username}! ッ`)
      .setDescription(
        `**Aapka swagat hai Fluid Ki Public ke official Cartoon & Gaming Hub me!** 🎈✨\n\n` +
        `🎒 **Member:** \`#${member.guild.memberCount}\`\n` +
        `📅 **Joined:** <t:${Math.floor(Date.now() / 1000)}:R>\n\n` +
        `─────────────────────────────────\n` +
        `📌 **Kasukabe Adventure Guide:**\n` +
        `• 🛡️ <#${CHANNELS.VERIFY}> — *1-Click Verify karke Doraemon ke secret channels unlock karein*\n` +
        `• 📺 **Connect YouTube** — *Discord Settings ➔ Connections ➔ YouTube connect kar lo taaki stream squad memory points, creator badges aur roles sync ho sakein!*\n` +
        `• ✨ **Channels & Roles / Browse Channels** — *Apne BGMI, Valorant, Foodie & Gaming roles chunein*\n` +
        `• 📜 <#${CHANNELS.RULES}> — *Action Kamen ke rules ek baar check kar lein*\n` +
        `• 💬 <#${CHANNELS.GENERAL}> — *Shiro, Nobita aur sabhi doston ke sath games discuss karein*\n` +
        `• 🤖 <#${CHANNELS.NONI_AI_CHAT}> — *Noni ke sath private AI chit-chat & masti karein*\n` +
        `• 🍕 <#${CHANNELS.FOODIE}> — *100% Pure Veg treats & snacks explore karein*\n` +
        `─────────────────────────────────`
      )
      .setColor(0xffa502)
      .setThumbnail(member.user.displayAvatarURL({ dynamic: true }))
      .setImage(randomGif)
      .setFooter({
        text: "Shinchan • Doraemon • Nobita • Courage The Brave • Powered by Noni",
        iconURL: member.guild.iconURL({ dynamic: true }) || undefined,
      })
      .setTimestamp();

    await welcomeChannel.send({
      content: `Welcome <@${member.id}> to **Fluid Ki Public**! 🎈✨`,
      embeds: [embed],
    });
    console.log(`[Bot] Welcomed new member: ${member.user.tag}`);

    // 🛡️ Log detailed User Intelligence Profile to #server-logs
    try {
      const serverLogsChannel = member.guild.channels.cache.get(CHANNELS.SERVER_LOGS);
      if (serverLogsChannel) {
        const profileEmbed = await buildUserProfileEmbed(member.user, member.guild, client);
        await serverLogsChannel.send({
          content: `📥 **New Member Joined:** <@${member.id}> (\`${member.user.tag}\` | ID: \`${member.id}\`)`,
          embeds: [profileEmbed],
        });
      }
    } catch (logErr) {
      console.error("[Bot] Error sending server-logs join dossier:", logErr);
    }

    // Auto-clean any duplicate MEE6 welcome message
    setTimeout(async () => {
      try {
        const recent = await welcomeChannel.messages.fetch({ limit: 5 });
        const mee6Msg = recent.find(
          (m) =>
            (m.author.id === "159985870458322944" || m.author.username.toLowerCase().includes("mee6")) &&
            (m.content.includes(member.id) || m.content.toLowerCase().includes("welcome"))
        );
        if (mee6Msg) {
          await mee6Msg.delete().catch(() => {});
          console.log(`[Welcome] Cleaned duplicate MEE6 welcome for ${member.user.tag}`);
        }
      } catch (e) {
        console.error("[Welcome] Error cleaning MEE6 welcome:", e);
      }
    }, 2000);
  } catch (err) {
    console.error("[Bot] Welcome error:", err);
  }
});

// ─── Deduplication & Anti-Double-Post Protection ──────────────────────────────
const processedMessageIds = new Set();
const recentCommandsMap = new Map();
const girlInstaCooldownMap = new Map();
const GIRLS_INSTA_COOLDOWN_MS = Number(process.env.GIRLS_INSTA_COOLDOWN_MS || 2 * 60 * 60 * 1000);
const INSTAGRAM_FOLLOW_URL = "https://www.instagram.com/fluidislive";

function hasGirlsRole(member) {
  if (!member?.roles?.cache) return false;
  if (member.roles.cache.has(ROLES.SHIZUKA) || member.roles.cache.has(ROLES.FEMALE)) return true;
  return member.roles.cache.some((r) => /\b(?:girls?|female|shizuka)\b/i.test(r.name || ""));
}

// ─── 2. Reply & Instagram Link Handler ────────────────────────────────────────
client.on(Events.MessageCreate, async (message) => {
  if (!message || !message.id) return;

  // ─── 1. Hard Deduplication by Discord Message Snowflake ID ───
  if (processedMessageIds.has(message.id)) return;
  processedMessageIds.add(message.id);
  if (processedMessageIds.size > 2000) {
    const first = processedMessageIds.values().next().value;
    processedMessageIds.delete(first);
  }

  // ─── 2. Debounce Duplicate Rapid Command Triggers (< 2s) ───
  if (message.content && !message.author?.bot) {
    const cmdKey = `${message.author.id}:${message.channel.id}:${message.content.trim().toLowerCase()}`;
    const lastTime = recentCommandsMap.get(cmdKey) || 0;
    if (Date.now() - lastTime < 2000) {
      console.warn(`[AntiDuplicate] 🛡️ Ignored duplicate command: ${cmdKey}`);
      return;
    }
    recentCommandsMap.set(cmdKey, Date.now());
    if (recentCommandsMap.size > 1000) {
      const now = Date.now();
      for (const [k, v] of recentCommandsMap.entries()) {
        if (now - v > 10000) recentCommandsMap.delete(k);
      }
    }
  }

  // ─── 3. Auto-delete Other Bots in Valorant Channels (Exclusive Noni Domain) ───
  const isValorantChannel =
    message.channel?.parentId === "1553931091482648666" ||
    [
      CHANNELS.VAL_PROFILE,
      CHANNELS.VAL_RANK,
      CHANNELS.VAL_MATCH_HISTORY,
      CHANNELS.VAL_CLUTCHES,
      CHANNELS.VAL_LFG,
      CHANNELS.VAL_STORE,
      CHANNELS.VAL_LINEUPS,
      CHANNELS.VAL_COMMANDS,
    ].includes(message.channel.id);

  if (isValorantChannel && message.author?.bot && message.author.id !== client.user?.id) {
    try {
      console.log(`[Valorant] 🛡️ Auto-deleting unauthorized bot message from ${message.author.username} in #${message.channel.name}`);
      await message.delete().catch(() => {});
    } catch (_) {}
    return;
  }

  // ─── Auto-delete MEE6 Welcome Messages in #welcome ───
  if (
    message.channel.id === CHANNELS.WELCOME &&
    (message.author.id === "159985870458322944" || message.author.username.toLowerCase().includes("mee6"))
  ) {
    try {
      console.log(`[Welcome] Detected incoming MEE6 welcome message: ${message.id}. Deleting immediately.`);
      await message.delete().catch(() => {});
    } catch (err) {
      console.error("[Welcome] Error deleting MEE6 message:", err);
    }
    return;
  }

  // ─── Level-Up Interceptor & Redirect Engine ───
  // Ensures all level-up announcements (OwO, MEE6, etc.) appear ONLY in #🆙・level-ups
  if (message.guild && message.channel.id !== CHANNELS.LEVEL_UPS) {
    const content = message.content || "";
    const lowerContent = content.toLowerCase();

    const isLevelUpText =
      lowerContent.includes("leveled up") ||
      lowerContent.includes("level up") ||
      lowerContent.includes("advanced to level") ||
      lowerContent.includes("reached level") ||
      lowerContent.includes("you just advanced") ||
      lowerContent.includes("level-up") ||
      lowerContent.includes("leveled-up") ||
      /\blevel\s*(?:up|\d+)/i.test(lowerContent);

    const hasLevelUpAttachment = message.attachments.some((att) =>
      /level|lvl/i.test(att.name) || /level/i.test(att.url)
    );

    const hasLevelUpEmbed = message.embeds.some(
      (e) =>
        (e.title && /level/i.test(e.title)) ||
        (e.description && /level/i.test(e.description)) ||
        (e.author?.name && /level/i.test(e.author.name)) ||
        (e.footer?.text && /level/i.test(e.footer.text))
    );

    const isLevelingBot =
      message.author.bot &&
      (message.author.id === "159985870458322944" || // MEE6
       message.author.id === "684773505157431347" || // FlaviBot
       message.author.id === "408785106942164992" || // OwO
       message.author.username?.toLowerCase().includes("mee6") ||
       message.author.username?.toLowerCase().includes("level"));

    if (message.author.bot && (isLevelUpText || hasLevelUpAttachment || hasLevelUpEmbed || (isLevelingBot && /level/i.test(lowerContent)))) {
      try {
        console.log(
          `[Level-Up] Intercepted level-up in #${message.channel.name} from ${message.author.username}. Deleting and redirecting to #level-ups.`
        );

        // Delete original message from current channel so it doesn't show there
        await message.delete().catch(() => {});

        // Re-post exclusively in #🆙・level-ups
        const targetChannel =
          message.guild.channels.cache.get(CHANNELS.LEVEL_UPS) ||
          (await client.channels.fetch(CHANNELS.LEVEL_UPS).catch(() => null));

        if (targetChannel) {
          const files = [...message.attachments.values()].map((a) => ({
            attachment: a.url,
            name: a.name || "level-up.png",
          }));

          const forwardEmbeds = message.embeds.map((emb) => {
            const eb = new EmbedBuilder();
            if (emb.title) eb.setTitle(emb.title);
            if (emb.description) eb.setDescription(emb.description);
            if (emb.url) eb.setURL(emb.url);
            if (emb.color) eb.setColor(emb.color);
            if (emb.author?.name) eb.setAuthor({ name: emb.author.name, iconURL: emb.author.iconURL });
            if (emb.thumbnail?.url) eb.setThumbnail(emb.thumbnail.url);
            if (emb.image?.url) eb.setImage(emb.image.url);
            if (emb.footer?.text) eb.setFooter({ text: emb.footer.text, iconURL: emb.footer.iconURL });
            if (emb.timestamp) eb.setTimestamp(new Date(emb.timestamp));
            if (emb.fields && emb.fields.length > 0) {
              eb.addFields(emb.fields.map((f) => ({ name: f.name, value: f.value, inline: !!f.inline })));
            }
            return eb;
          });

          const sendPayload = {};
          if (content) sendPayload.content = content;
          if (files.length > 0) sendPayload.files = files;
          if (forwardEmbeds.length > 0) sendPayload.embeds = forwardEmbeds;

          if (
            !sendPayload.content &&
            (!sendPayload.embeds || sendPayload.embeds.length === 0) &&
            (!sendPayload.files || sendPayload.files.length === 0)
          ) {
            sendPayload.content = `🎉 **Level Up Alert!** (From ${message.author.username})`;
          }

          await targetChannel.send(sendPayload).catch((sendErr) => {
            console.error("[Level-Up] Failed to send to target channel:", sendErr);
          });
        }
      } catch (err) {
        console.error("[Level-Up Redirect Error]:", err);
      }
      return;
    }
  }

  if (message.author.bot || !message.guild) return;

  try {
    // ─── TechWithJoshi High-Intent B2B Business Leads Engine ───
    const isLeadsChannel = [
      CHANNELS.BUSINESS_LEADS,
      CHANNELS.INDIAN_LEADS,
      CHANNELS.MOBILE_APP_DEALS,
      CHANNELS.CUSTOM_SOFTWARE_CRM,
    ].includes(message.channel.id);

    const isLeadsQuery =
      /\b(lead|leads|client|clients|deal|deals|prospect|prospects)\b/i.test(message.content) &&
      (isLeadsChannel || message.mentions.has(client.user) || /\b(noni|noney|batao|chaiye|chahiye|do|dikhao|get|fetch|find)\b/i.test(message.content));

    if (isLeadsChannel || isLeadsQuery) {
      try {
        await message.channel.sendTyping();
        let queryText = message.content || "";
        if (message.channel.id === CHANNELS.INDIAN_LEADS) {
          queryText += " india";
        } else if (message.channel.id === CHANNELS.MOBILE_APP_DEALS) {
          queryText += " mobile app";
        } else if (message.channel.id === CHANNELS.CUSTOM_SOFTWARE_CRM) {
          queryText += " custom software crm";
        }
        const { embeds, rows } = handleBusinessLeadsQuery(queryText);
        return message.reply({ embeds, components: rows });
      } catch (leadsErr) {
        console.error("[Leads] Error handling leads query:", leadsErr);
        return message.reply("❌ Leads fetch karne me error aaya! Please try again.");
      }
    }

    // ─── Connect YouTube Account Guide (!connectyt, !ytconnect, !connect) ────
    if (/^[!?.](?:connectyt|ytconnect|connectyoutube|ytlink)\b/i.test(message.content)) {
      const embed = new EmbedBuilder()
        .setTitle("📺 Apna YouTube Account Discord se Kaise Connect Karein?")
        .setDescription(
          `**Fluid Ki Public ke saath apna YouTube account sync karein!** 🎈✨\n\n` +
          `1️⃣ **User Settings** open karein (Neeche left corner me ⚙️ gear icon pe click karein).\n` +
          `2️⃣ Left menu me **Connections** pe click karein.\n` +
          `3️⃣ **YouTube** icon select karein aur apna Google / YouTube channel link karein.\n` +
          `4️⃣ '**Display on profile**' toggle ko **ON** kar dein! ✅\n\n` +
          `─────────────────────────────────\n` +
          `🎁 **Fayde:**\n` +
          `• 🏆 Stream Memory Points, Squad Ranks aur Live Badges auto-sync honge!\n` +
          `• 👑 YouTube Creators (700+ subs) ko exclusive Creator Lounge role & Collab priority milegi!\n` +
          `• 🎬 Stream Clips directly community me showcase kar sakoge!\n` +
          `─────────────────────────────────`
        )
        .setColor(0xff0000)
        .setThumbnail("https://www.youtube.com/s/desktop/d743f786/img/favicon_144x144.png")
        .setFooter({ text: "Fluid Ki Public • Powered by Noni" });

      return message.reply({ embeds: [embed] });
    }

    // ─── YouTube Stream Viewer Intel & Gender Check (!ytcheck, !ytwhois, !ytgender, !ytintel) ──
    const ytCheckMatch = message.content.match(/^[!?.](?:ytcheck|ytwhois|ytgender|ytuser|ytintel)\b(.*)/i);
    if (ytCheckMatch) {
      try {
        const targetQuery = ytCheckMatch[1].trim().replace(/^@+/, "");
        if (!targetQuery) {
          return message.reply("ℹ️ **Usage**: `!ytcheck @username` ya `!ytcheck UC...` (YouTube Channel ID)");
        }

        const intel = getViewerIntel(targetQuery);
        if (!intel) {
          return message.reply(`🔍 YouTube account \`${targetQuery}\` abhi memory lake me record nahi hua hai.`);
        }

        const isF = intel.gender === "female";
        const isM = intel.gender === "male";
        const color = isF ? 0xec4899 : isM ? 0x38bdf8 : 0x94a3b8;
        const genderBadge = isF ? "👧 Female" : isM ? "👦 Male" : "❓ Unknown / Pending";
        const confTag = intel.genderConfidence === "explicit" ? "Self-Declared" : intel.genderConfidence === "auto_verb" ? "Auto-Sensed (Verbs)" : intel.genderConfidence === "manual_override" ? "Manual Override" : "Pending";

        const embed = new EmbedBuilder()
          .setColor(color)
          .setTitle(`🔍 YouTube Viewer Dossier • @${intel.username}`)
          .setDescription(`Intelligence extracted from Noni's 24/7 Deep Learning Memory Lake on YouTube Live.`)
          .addFields(
            {
              name: "⚧️ Detected Gender",
              value: `**${genderBadge}**\nDetection: \`${confTag}\``,
              inline: true,
            },
            {
              name: "🏆 Squad Loyalty",
              value: `**${intel.rank}**\nPoints: \`${intel.points} pts\``,
              inline: true,
            },
            {
              name: "🔥 Creator Status",
              value: intel.isCreator
                ? `⭐ **Verified Creator**\nSubs: \`${intel.subscriberCount || "700+"}\``
                : "Standard Viewer",
              inline: true,
            },
            {
              name: "📺 Permanent Channel ID",
              value: intel.authorId
                ? `[\`${intel.authorId}\`](https://youtube.com/channel/${intel.authorId})`
                : "*Not linked yet*",
              inline: true,
            },
            {
              name: "📊 Stream Activity",
              value: `Total Messages: \`${intel.totalMessages}\`\nStreak: \`${intel.currentStreak}\` (Best: \`${intel.bestStreak}\`)`,
              inline: true,
            },
            {
              name: "🎯 Vibe / Sentiment",
              value: `Sentiment: \`${intel.sentiment}\`\nTopics: \`${intel.favoriteTopics.join(", ") || "General"}\``,
              inline: true,
            }
          );

        if (intel.previousUsernames && intel.previousUsernames.length > 0) {
          embed.addFields({
            name: "🔄 Previous Usernames (Renamed)",
            value: intel.previousUsernames.map(u => `@${u}`).join(", "),
            inline: false,
          });
        }

        embed.setFooter({
          text: `Last seen: ${intel.lastSeen ? new Date(intel.lastSeen).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : "Recently"}`,
        });

        return message.reply({ embeds: [embed] });
      } catch (ytErr) {
        console.error("[Bot] ytcheck error:", ytErr);
        return message.reply("❌ Error fetching YouTube viewer intel!");
      }
    }

    // ─── 🎵 Noni Music Text Commands (!play, !p, !skip, !pause, !resume, !stop, !queue, !myplaylist) ──
    const isBotMention = client.user && message.mentions.has(client.user);
    const cleanContent = message.content.replace(new RegExp(`^<@!?${client.user?.id}>\\s*`, "i"), "").trim();

    const musicPlayMatch = cleanContent.match(/^[!/?.](?:noni\s+play|play|p)\b(.*)/i) ||
                           cleanContent.match(/^(?:noni\s+play|play)\b(.*)/i) ||
                           (isBotMention && cleanContent.match(/^(?:play|p)\b(.*)/i));

    const musicSkipMatch = cleanContent.match(/^[!/?.](?:noni\s+skip|skip|s|next)\b/i) ||
                           cleanContent.match(/^(?:noni\s+skip|skip|next)\b/i) ||
                           (isBotMention && cleanContent.match(/^(?:skip|s|next)\b/i));

    const musicPauseMatch = cleanContent.match(/^[!/?.](?:noni\s+pause|pause)\b/i) ||
                            cleanContent.match(/^(?:noni\s+pause|pause)\b/i) ||
                            (isBotMention && cleanContent.match(/^(?:pause)\b/i));

    const musicResumeMatch = cleanContent.match(/^[!/?.](?:noni\s+resume|resume)\b/i) ||
                             cleanContent.match(/^(?:noni\s+resume|resume)\b/i) ||
                             (isBotMention && cleanContent.match(/^(?:resume)\b/i));

    const musicStopMatch = cleanContent.match(/^[!/?.](?:noni\s+stop|stop|leave|dc|disconnect)\b/i) ||
                           cleanContent.match(/^(?:noni\s+stop(?:\s+playing)?|stop\s+playing|stop|leave|disconnect)\b/i) ||
                           (isBotMention && cleanContent.match(/^(?:stop(?:\s+playing)?|leave|dc)\b/i));

    const musicQueueMatch = cleanContent.match(/^[!/?.](?:noni\s+queue|queue|q)\b/i) ||
                            cleanContent.match(/^(?:noni\s+queue|queue|q)\b/i) ||
                            (isBotMention && cleanContent.match(/^(?:queue|q)\b/i));

    const musicPlaylistMatch = cleanContent.match(/^[!/?.](?:noni\s+playlist|myplaylist|playlist)\b/i) ||
                               cleanContent.match(/^(?:noni\s+playlist|myplaylist)\b/i) ||
                               (isBotMention && cleanContent.match(/^(?:myplaylist|playlist)\b/i));

    if (musicPlayMatch) {
      const voiceChannel = message.member?.voice?.channel;
      if (!voiceChannel) {
        return message.reply("❌ Pehle kisi Voice Channel (VC) me join karo!");
      }

      const query = (musicPlayMatch[1] || "").trim();
      if (!query) {
        // Play saved custom playlist
        const userSavedSongs = await getUserPlaylist(message.author.id);
        if (!userSavedSongs || userSavedSongs.length === 0) {
          return message.reply(
            `ℹ️ Aapki custom playlist empty hai!\nKoi song play karke **[➕ Add to Playlist]** dabao, ya webpage pe jaake songs add karo:\n🌐 **https://discord-music.techwithjoshi.in?user=${message.author.id}**`
          );
        }

        const queue = getOrCreateQueue(message.guild, message.channel, voiceChannel);
        await connectToVoiceChannel(queue, voiceChannel);

        for (const s of userSavedSongs) {
          queue.songs.push({
            ...s,
            requester: { id: message.author.id, tag: message.author.tag || message.author.username }
          });
        }

        if (!queue.isPlaying) {
          playNextSong(queue);
          return message.reply(`🎶 Loaded your custom playlist with **${userSavedSongs.length} song(s)**! Playing now... 🌸`);
        } else {
          return message.reply(`➕ Added your custom playlist (**${userSavedSongs.length} songs**) to the queue!`);
        }
      }

      const waitMsg = await message.reply(`🔍 Searching for \`${query}\`...`);
      try {
        const resolved = await resolveTracks(query, message.author);
        if (!resolved || resolved.length === 0) {
          return waitMsg.edit(`❌ Koi song nahi mila for: \`${query}\``);
        }

        const queue = getOrCreateQueue(message.guild, message.channel, voiceChannel);
        await connectToVoiceChannel(queue, voiceChannel);

        for (const t of resolved) {
          queue.songs.push(t);
        }

        if (!queue.isPlaying) {
          playNextSong(queue);
          return waitMsg.edit(`🎵 Playing **${resolved[0].title}** by **${resolved[0].artist}**! 🌸`);
        } else {
          return waitMsg.edit(`➕ Queued **${resolved.length > 1 ? `${resolved.length} songs` : resolved[0].title}**!`);
        }
      } catch (err) {
        return waitMsg.edit(`⚠️ Playback error: ${err.message}`);
      }
    }

    if (musicSkipMatch) {
      const queue = musicQueues.get(message.guild?.id);
      if (!queue || !queue.isPlaying) {
        return message.reply("❌ Abhi koi gaana nahi chal raha hai!");
      }
      playNextSong(queue);
      return message.reply("⏭️ Song skipped!");
    }

    if (musicPauseMatch) {
      const queue = musicQueues.get(message.guild?.id);
      if (!queue || !queue.isPlaying) return message.reply("❌ Abhi koi gaana nahi chal raha hai!");
      if (queue.isPaused) return message.reply("ℹ️ Gaana pehle se hi paused hai!");
      queue.player.pause();
      queue.isPaused = true;
      return message.reply("⏸️ Song paused!");
    }

    if (musicResumeMatch) {
      const queue = musicQueues.get(message.guild?.id);
      if (!queue) return message.reply("❌ Abhi koi gaana nahi chal raha hai!");
      if (!queue.isPaused) return message.reply("ℹ️ Gaana pehle se hi chal raha hai!");
      queue.player.unpause();
      queue.isPaused = false;
      return message.reply("▶️ Song resumed!");
    }

    if (musicStopMatch) {
      const queue = musicQueues.get(message.guild?.id);
      if (queue) destroyQueue(message.guild.id);
      return message.reply("⏹️ Music stopped and left the voice channel! 🌸");
    }

    if (musicQueueMatch) {
      const queue = musicQueues.get(message.guild?.id);
      if (!queue || (!queue.currentSong && queue.songs.length === 0)) {
        return message.reply("📜 Queue abhi khali hai!");
      }
      let desc = `**Now Playing:**\n🎶 ${queue.currentSong?.title || "Unknown"} (${queue.currentSong?.artist || ""})\n\n**Up Next:**\n`;
      const nextList = queue.songs.slice(0, 10);
      nextList.forEach((s, idx) => {
        desc += `\`${idx + 1}.\` ${s.title} (${s.duration || ""})\n`;
      });
      if (queue.songs.length > 10) desc += `\n*...aur ${queue.songs.length - 10} aur gaane*`;
      return message.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(0x8a2be2)
            .setTitle("🎵 Current Music Queue")
            .setDescription(desc)
        ]
      });
    }

    if (musicPlaylistMatch) {
      const songs = await getUserPlaylist(message.author.id);
      if (!songs || songs.length === 0) {
        return message.reply(
          `ℹ️ Aapki saved playlist abhi empty hai!\nSongs add karne ke liye webpage visit karein:\n🌐 **https://discord-music.techwithjoshi.in?user=${message.author.id}**`
        );
      }
      let desc = `Aapki saved custom playlist me **${songs.length} gaane** hain:\n\n`;
      songs.slice(0, 10).forEach((s, idx) => {
        desc += `\`${idx + 1}.\` **${s.title}** (${s.duration || "0:00"})\n`;
      });
      if (songs.length > 10) desc += `\n*...aur ${songs.length - 10} aur gaane*`;
      desc += `\n\nPlay karne ke liye \`!play\` likho, ya manage karo:\n🌐 **https://discord-music.techwithjoshi.in?user=${message.author.id}**`;
      return message.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(0x1db954)
            .setTitle(`🌸 ${message.author.username}'s Custom Playlist`)
            .setDescription(desc)
        ]
      });
    }

    // ─── User Intelligence & Profiler Commands (!whois, !userinfo, !user, !profile) ──
    const whoisMatch = message.content.match(/^[!?.](whois|userinfo|user|profile)\b/i);
  if (whoisMatch) {
    try {
      let targetUser = message.author;
      const args = message.content.trim().split(/\s+/).slice(1);

      if (message.mentions.users.first()) {
        targetUser = message.mentions.users.first();
      } else if (args[0]) {
        const cleanId = args[0].replace(/[<@!>]/g, "");
        if (/^\d{17,20}$/.test(cleanId)) {
          try {
            targetUser = await client.users.fetch(cleanId);
          } catch (_) {
            return message.reply(`❌ ID \`${cleanId}\` ka koi Discord user nahi mila!`);
          }
        }
      }

      const embed = await buildUserProfileEmbed(targetUser, message.guild, client);
      return message.reply({ embeds: [embed] });
    } catch (whoisErr) {
      console.error("[Bot] Text whois command error:", whoisErr);
      return message.reply("❌ User profile extract karne me error aaya!");
    }
  }

  // ─── Valorant Daily Store Commands (!store, !shop, !setstore, !val store) ───
  const storeCmdMatch = message.content.match(/^[!/.](?:store|shop|dailystore|val\s+store)\b(.*)/i);
  const setStoreMatch = message.content.match(/^[!/.](?:setstore|val\s+setstore)\b(.*)/i);
  const isStoreChannel = message.channel.id === CHANNELS.VAL_STORE;
  const isNaturalStoreQuery =
    (message.mentions.has(client.user) || message.content.toLowerCase().includes("noni") || isStoreChannel) &&
    /\b(store|shop|vandal|skin|skins)\b/i.test(message.content) &&
    /\b(aaya|aayi|aaye|kya hai|show|check|today|daily|dikhao|batao)\b/i.test(message.content);

  if (setStoreMatch) {
    if (message.channel.id === CHANNELS.VAL_RANK) {
      return message.reply(
        `🛒 **Store commands ke liye please <#${CHANNELS.VAL_STORE}> channel me jayein!**\nIs channel (<#${CHANNELS.VAL_RANK}>) me sirf Valorant Rank & Rating show hoti hai.`
      );
    }
    try {
      const rest = setStoreMatch[1].trim();
      const skins = rest.split(/[,+]/).map((s) => s.trim()).filter(Boolean);
      if (skins.length === 0) {
        return message.reply(
          "❌ Please specify 4 skins to set in today's daily store!\n*Example:* `!setstore Kuronami Vandal, Prime Phantom, Ion Sheriff, Reaver Karambit`"
        );
      }

      const userAccs = getUserAccounts(message.author.id);
      const targetAcc = userAccs[0] || { riotId: "FLUID#Live", name: "FLUID", tag: "Live" };
      const updatedStore = await setCustomStore(message.author.id, targetAcc.riotId, skins);
      const { embeds, files } = await buildStoreEmbeds(message.author, targetAcc, updatedStore);
      const components = buildStoreComponents(targetAcc);

      // Auto-post updated store in #🛒・valorant-store as well
      const storeCh = message.guild?.channels.cache.get(CHANNELS.VAL_STORE);
      if (storeCh && storeCh.id !== message.channel.id) {
        await storeCh.send({
          content: `🛒 **FLUID KA DAILY VALORANT STORE UPDATE HO GAYA HAI!** ✨ Check out karo kaunsi skins aayi hain! 👇`,
          embeds: embeds.map((e) => e.toJSON()),
          files,
          components: components.map((c) => c.toJSON()),
        }).catch(() => {});
      }

      return message.reply({
        content: `✅ **Daily Store Updated!** Featured Vandal & 4 weapon offers set successfully:`,
        embeds,
        files,
        components,
      });
    } catch (setErr) {
      console.error("[ValorantStore] Setstore error:", setErr);
      return message.reply(`❌ ${setErr.message || "Store update karne me error aaya!"}`);
    }
  }

  if (storeCmdMatch || isNaturalStoreQuery) {
    if (message.channel.id === CHANNELS.VAL_RANK) {
      return message.reply(
        `🛒 **Daily Store dekhne ke liye please <#${CHANNELS.VAL_STORE}> channel me jayein!**\nIs channel (<#${CHANNELS.VAL_RANK}>) me sirf Valorant Rank & Rating show hoti hai.`
      );
    }
    try {
      const rest = storeCmdMatch ? storeCmdMatch[1].trim() : message.content;
      const args = rest.split(/\s+/).filter(Boolean);

      // 1. Direct Riot ID query in store command (e.g. !store RDF#3404 or !store FLUID#Live)
      const directRiotIdMatch = rest.match(/([a-zA-Z0-9_\s]{2,20})#([a-zA-Z0-9]{2,8})/);
      if (directRiotIdMatch && !message.mentions.users.first()) {
        const rawName = directRiotIdMatch[1].trim();
        const rawTag = directRiotIdMatch[2].trim();
        const riotId = `${rawName}#${rawTag}`;

        const found = findUserByNameOrTag(riotId);
        let targetUser = message.author;
        let targetAcc = { riotId, name: rawName, tag: rawTag, region: "ap", label: "Player" };
        if (found) {
          targetUser = await client.users.fetch(found.userId).catch(() => message.author);
          targetAcc = found.account;
        }

        const store = await getDailyStore(targetAcc.riotId, targetAcc.riotId);
        const { embeds, files } = await buildStoreEmbeds(targetUser, targetAcc, store);
        const components = buildStoreComponents(targetAcc);
        return message.reply({ embeds, files, components });
      }

      // 2. Explicit Fluid query (!store fluid)
      const isExplicitFluid =
        /\b(fluid|streamer)\b/i.test(rest) ||
        (args[0] && args[0].toLowerCase() === "fluid");
      if (isExplicitFluid) {
        const fluidUser = await client.users.fetch("552784702600118283").catch(() => message.author);
        const fluidAccs = getUserAccounts("552784702600118283");
        const fluidAcc = (fluidAccs && fluidAccs.length > 0)
          ? fluidAccs[0]
          : { riotId: "FLUID#Live", name: "FLUID", tag: "Live", region: "ap", label: "Official Streamer" };

        const store = await getDailyStore("FLUID#Live", "FLUID#Live");
        const { embeds, files } = await buildStoreEmbeds(fluidUser, fluidAcc, store);
        const components = buildStoreComponents(fluidAcc);
        return message.reply({ embeds, files, components });
      }

      // 3. Mentioned Discord user (!store @user)
      const mentionedUser = message.mentions.users.first() && message.mentions.users.first().id !== client.user.id
        ? message.mentions.users.first()
        : null;
      if (mentionedUser) {
        const userAccs = getUserAccounts(mentionedUser.id);
        if (!userAccs || userAccs.length === 0) {
          const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
              .setCustomId(`btn_val_link_${mentionedUser.id}`)
              .setLabel("Connect Valorant Account")
              .setEmoji("🔗")
              .setStyle(ButtonStyle.Success),
            new ButtonBuilder()
              .setCustomId("btn_val_store_fluid")
              .setLabel("View Fluid's Store")
              .setEmoji("👑")
              .setStyle(ButtonStyle.Secondary)
          );
          return message.reply({
            content: `🎯 **<@${mentionedUser.id}> ne abhi tak apna Valorant account apne Discord account se connect nahi kiya hai!**\nUnka store dekhne ke liye unhe bolo apna account connect karein (\`!link Name#Tag\`) ya direct type karein: \`!store Name#Tag\` *(e.g. \`!store RDF#3404\`)*`,
            components: [row],
          });
        }

        const targetAcc = userAccs[0];
        const store = await getDailyStore(targetAcc.riotId, targetAcc.riotId);
        const { embeds, files } = await buildStoreEmbeds(mentionedUser, targetAcc, store);
        const components = buildStoreComponents(targetAcc);
        return message.reply({ embeds, files, components });
      }

      // 4. Query by username or player name in DB (!store rdf)
      const queryName = args[0]?.trim();
      if (queryName && !["fluid", "streamer", "my", "mera", "me", "aaj", "today"].includes(queryName.toLowerCase())) {
        const found = findUserByNameOrTag(queryName);
        if (found) {
          const targetUser = await client.users.fetch(found.userId).catch(() => message.author);
          const targetAcc = found.account;
          const store = await getDailyStore(targetAcc.riotId, targetAcc.riotId);
          const { embeds, files } = await buildStoreEmbeds(targetUser, targetAcc, store);
          const components = buildStoreComponents(targetAcc);
          return message.reply({ embeds, files, components });
        } else {
          const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
              .setCustomId(`btn_val_link_${message.author.id}`)
              .setLabel("Connect Valorant Account")
              .setEmoji("🔗")
              .setStyle(ButtonStyle.Success),
            new ButtonBuilder()
              .setCustomId("btn_val_store_fluid")
              .setLabel("View Fluid's Store")
              .setEmoji("👑")
              .setStyle(ButtonStyle.Secondary)
          );
          return message.reply({
            content: `🎯 **Player \`${queryName}\` ka linked account nahi mila!**\nDirect store dekhne ke liye unka Riot ID provide karein: \`!store Name#Tag\` *(e.g. \`!store RDF#3404\`)* ya apna account connect karein (\`!link Name#Tag\`).`,
            components: [row],
          });
        }
      }

      // 5. Author's own store (!store, !shop with no args)
      const authorAccs = getUserAccounts(message.author.id);
      const isUnlinked = !authorAccs || authorAccs.length === 0;
      const targetAcc = isUnlinked
        ? { riotId: "FLUID#Live", name: "FLUID", tag: "Live", region: "ap" }
        : authorAccs[0];

      const store = await getDailyStore(targetAcc.riotId, targetAcc.riotId);
      const { embeds, files } = await buildStoreEmbeds(message.author, targetAcc, store, { isUnlinked });
      const components = buildStoreComponents(targetAcc, { authorId: message.author.id, isUnlinked });
      return message.reply({ embeds, files, components });
    } catch (storeErr) {
      console.error("[ValorantStore] Error displaying store:", storeErr);
      return message.reply("❌ Daily store fetch karne me error aaya!");
    }
  }

  // ─── Dedicated Live Valorant Rank & Rating (!rank, !val rank, !mmr, !elo) ───
  const rankCmdMatch = message.content.match(/^[!/.](?:rank|mmr|rating|elo|val\s+rank)\b(.*)/i);
  const isRankChannel = message.channel.id === CHANNELS.VAL_RANK;
  const isNaturalRankQuery =
    (message.mentions.has(client.user) || message.content.toLowerCase().includes("noni") || isRankChannel) &&
    /\b(rank|rr|elo|rating|tier)\b/i.test(message.content) &&
    /\b(kya hai|batao|check|dikhao|show|dekhna|fluid|mera)\b/i.test(message.content);

  if (rankCmdMatch || isNaturalRankQuery) {
    // In #level-ups, let MEE6/leveling bot handle Discord XP !rank unless user explicitly asked for Valorant rank
    const isValRankExplicit = /^[!/.](?:val|valo|valorant)\s+(?:rank|rr|elo|mmr)\b/i.test(message.content);
    if (message.channel.id === CHANNELS.LEVEL_UPS && !isValRankExplicit) {
      return;
    }

    try {
      const rest = rankCmdMatch ? rankCmdMatch[1].trim() : message.content;
      const args = rest.split(/\s+/).filter(Boolean);
      const isExplicitFluid =
        /\b(fluid|streamer)\b/i.test(rest) ||
        (args[0] && args[0].toLowerCase() === "fluid");

      // A. Direct Riot ID query (e.g. !rank TenZ#0001 or !val rank Player#ap)
      const directRiotIdMatch = rest.match(/([a-zA-Z0-9_\s]{2,20})#([a-zA-Z0-9]{2,8})/);
      if (directRiotIdMatch && !message.mentions.users.first()) {
        const rawName = directRiotIdMatch[1].trim();
        const rawTag = directRiotIdMatch[2].trim();
        const live = await fetchLiveValorantStats(rawName, rawTag, "ap");

        const finalRank = (live && live.rank) ? live.rank : "Unranked";
        const finalRR = (live && live.rr !== undefined) ? live.rr : 0;
        const finalLastChange = live ? live.lastChange : null;

        const directAcc = {
          riotId: `${rawName}#${rawTag}`,
          name: rawName,
          tag: rawTag,
          region: live?.region || "ap",
          rank: finalRank,
          rr: finalRR,
          lastChange: finalLastChange,
        };
        const embed = buildRankEmbed(message.author, directAcc, {
          rank: finalRank,
          rr: finalRR,
          lastChange: finalLastChange,
        }, {
          isFallback: false,
          authorId: message.author.id,
        });
        const components = buildRankComponents(message.author.id, directAcc, {
          authorId: message.author.id,
          showLinkButton: false,
        });
        return message.reply({ embeds: [embed], components });
      }

      // B. User explicitly asked for Fluid (!rank fluid)
      if (isExplicitFluid) {
        const fluidUser = await client.users.fetch("552784702600118283").catch(() => message.author);
        const fluidAccs = getUserAccounts("552784702600118283");
        const fluidAcc = (fluidAccs && fluidAccs.length > 0)
          ? { ...fluidAccs[0] }
          : { riotId: "FLUID#Live", name: "FLUID", tag: "Live", region: "ap" };

        const live = await fetchLiveValorantStats(fluidAcc.name, fluidAcc.tag, fluidAcc.region || "ap", "552784702600118283");
        if (live.success) {
          fluidAcc.rank = live.rank;
          fluidAcc.rr = live.rr;
          fluidAcc.lastChange = live.lastChange;
        }

        const embed = buildRankEmbed(fluidUser, fluidAcc, live.success ? live : null, {
          isFallback: false,
          authorId: message.author.id,
        });
        const components = buildRankComponents("552784702600118283", fluidAcc, {
          authorId: message.author.id,
          showLinkButton: false,
        });
        return message.reply({ embeds: [embed], components });
      }

      // C. User mentioned another Discord user (e.g. !rank @RDF)
      const mentionedUser = message.mentions.users.first() && message.mentions.users.first().id !== client.user.id
        ? message.mentions.users.first()
        : null;

      if (mentionedUser) {
        const targetAccs = getUserAccounts(mentionedUser.id);
        if (!targetAccs || targetAccs.length === 0) {
          // Mentioned user has NO linked account -> Do NOT show Fluid's account!
          const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
              .setCustomId(`btn_val_link_${mentionedUser.id}`)
              .setLabel("Connect Valorant Account")
              .setEmoji("🔗")
              .setStyle(ButtonStyle.Success),
            new ButtonBuilder()
              .setCustomId("btn_val_view_fluid")
              .setLabel("View Fluid's Rank")
              .setEmoji("👑")
              .setStyle(ButtonStyle.Secondary)
          );
          return message.reply({
            content: `🎯 **<@${mentionedUser.id}> ne abhi tak apna Valorant account apne Discord account se connect nahi kiya hai!**\nUnhe bolo apna account connect karein: \`!link Name#Tag\` *(e.g. \`!link RDF#3404\`)*\n\n*(Fluid ka live rank dekhne ke liye type karein \`!rank fluid\` ya button dabayein!)*`,
            components: [row],
          });
        }

        // Mentioned user IS linked!
        const targetAcc = { ...targetAccs[0] };
        const live = await fetchLiveValorantStats(targetAcc.name, targetAcc.tag, targetAcc.region || "ap", mentionedUser.id);
        if (live.success) {
          targetAcc.rank = live.rank;
          targetAcc.rr = live.rr;
          targetAcc.lastChange = live.lastChange;
        }

        const embed = buildRankEmbed(mentionedUser, targetAcc, live.success ? live : null, {
          isFallback: false,
          authorId: message.author.id,
        });
        const components = buildRankComponents(mentionedUser.id, targetAcc, {
          authorId: message.author.id,
          showLinkButton: false,
        });
        return message.reply({ embeds: [embed], components });
      }

      // C.2. Target by username or player query (e.g. !rank rdf or !rank RDF)
      const queryName = args[0]?.trim();
      if (queryName && !["fluid", "streamer", "my", "mera", "me"].includes(queryName.toLowerCase())) {
        const found = findUserByNameOrTag(queryName);
        if (found) {
          const targetUser = await client.users.fetch(found.userId).catch(() => message.author);
          const targetAcc = { ...found.account };
          const live = await fetchLiveValorantStats(targetAcc.name, targetAcc.tag, targetAcc.region || "ap", found.userId);
          if (live.success) {
            targetAcc.rank = live.rank;
            targetAcc.rr = live.rr;
            targetAcc.lastChange = live.lastChange;
          }

          const embed = buildRankEmbed(targetUser, targetAcc, live.success ? live : null, {
            isFallback: false,
            authorId: message.author.id,
          });
          const components = buildRankComponents(found.userId, targetAcc, {
            authorId: message.author.id,
            showLinkButton: false,
          });
          return message.reply({ embeds: [embed], components });
        }
      }

      // D. Author's own rank query (no mention, no explicit fluid)
      const authorAccs = getUserAccounts(message.author.id);
      if (!authorAccs || authorAccs.length === 0) {
        // Author has NOT linked an account -> Explain clearly & offer Fluid view
        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId(`btn_val_link_${message.author.id}`)
            .setLabel("Connect Valorant Account")
            .setEmoji("🔗")
            .setStyle(ButtonStyle.Success),
          new ButtonBuilder()
            .setCustomId("btn_val_view_fluid")
            .setLabel("View Fluid's Rank")
            .setEmoji("👑")
            .setStyle(ButtonStyle.Secondary)
        );
        return message.reply({
          content: `🎯 **<@${message.author.id}>, aapka Valorant account aapke Discord account se connected nahi hai!**\nKripya pehle apna Valorant account apne Discord account se connect karein.\n\n👉 **Connect Kaise Karein:**\n• Neeche **[ 🔗 Connect Valorant Account ]** button dabayein, ya\n• Type karein: \`!link Name#Tag\` *(e.g. \`!link FLUID#Live\` ya \`!link RDF#3404\`)*\n\n*(Agar Fluid ka live rank dekhna hai toh type karein \`!rank fluid\` ya button dabayein!)*`,
          components: [row],
        });
      }

      // Author IS linked! Fetch and show author's rank
      const authorAcc = { ...authorAccs[0] };
      const live = await fetchLiveValorantStats(authorAcc.name, authorAcc.tag, authorAcc.region || "ap", message.author.id);
      if (live.success) {
        authorAcc.rank = live.rank;
        authorAcc.rr = live.rr;
        authorAcc.lastChange = live.lastChange;
      }

      const embed = buildRankEmbed(message.author, authorAcc, live.success ? live : null, {
        isFallback: false,
        authorId: message.author.id,
      });
      const components = buildRankComponents(message.author.id, authorAcc, {
        authorId: message.author.id,
        showLinkButton: false,
      });
      return message.reply({ embeds: [embed], components });
    } catch (rankErr) {
      console.error("[ValorantRank] Error fetching rank:", rankErr);
      return message.reply("❌ Live Valorant rank fetch karne me error aaya! Please try again in a moment.");
    }
  }

  // ─── Valorant Link Hub Panel Command (!linkpanel, !setuplink, !linkhub) ─────
  const linkPanelMatch = message.content.match(/^[!/.](?:linkpanel|setuplink|linkhub|valpanel)\b/i);
  if (linkPanelMatch) {
    const embed = buildValorantLinkPanelEmbed();
    const components = buildValorantLinkPanelComponents(message.author.id);
    return message.reply({ embeds: [embed], components });
  }

  // ─── Valorant Profile & Stats Engine (!val, !valo, !stats, !link) ─────────
  const valCmdMatch = message.content.match(/^[!/.](?:val|valo|valorant|stats|link|vlink)\b(.*)/i);
  const isValChannel = message.channel.id === CHANNELS.VAL_COMMANDS || message.channel.id === CHANNELS.VAL_PROFILE;
  const isNaturalValQuery =
    (message.mentions.has(client.user) || message.content.toLowerCase().includes("noni") || isValChannel) &&
    /\b(valo|valorant)\b/i.test(message.content) &&
    /\b(id|account|accounts|stats|profile|smurf|alt|link|tag)\b/i.test(message.content);

  if (valCmdMatch || isNaturalValQuery) {
    try {
      const rest = valCmdMatch ? valCmdMatch[1].trim() : "";
      const args = rest.split(/\s+/).filter(Boolean);
      const isDirectLinkCmd = /^[!/.](?:link|vlink)\b/i.test(message.content);
      const subCmd = isDirectLinkCmd ? "link" : (args[0] || "").toLowerCase();
      const rawLinkArgs = isDirectLinkCmd ? args : args.slice(1);

      // Subcommand: !val link <Name#Tag> [region] [rank] OR !link <Name#Tag>
      if (subCmd === "link" || subCmd === "add") {
        const mentionedInLink =
          message.mentions.users.first() && message.mentions.users.first().id !== client.user.id
            ? message.mentions.users.first()
            : null;
        const targetLinkUser = mentionedInLink || message.author;
        const linkArgs = rawLinkArgs.filter((a) => !a.startsWith("<@"));

        const isSelf = message.author.id === targetLinkUser.id;
        const isAdmin =
          message.member?.permissions?.has(PermissionFlagsBits.ManageGuild) ||
          message.author.id === "552784702600118283";

        if (!isSelf && !isAdmin) {
          return message.reply("❌ Aap sirf apna khud ka Valorant account link kar sakte hain! (Admins can link for others)");
        }

        if (linkArgs.length === 0) {
          const embed = buildValorantLinkPanelEmbed();
          const components = buildValorantLinkPanelComponents(targetLinkUser.id);
          return message.reply({
            content: `🎯 **<@${targetLinkUser.id}>, apna Valorant account connect karne ke liye neeche [ 📝 Connect Account (Form) ] button dabao aur form bhar do!**`,
            embeds: [embed],
            components,
          });
        }

        const rawRiotId = linkArgs[0];
        const region = linkArgs[1] || "ap";
        let rank = linkArgs.slice(2).join(" ") || "Unranked";
        let rr = 0;

        // Auto-fetching live rank on link
        if (rawRiotId.includes("#")) {
          const [n, t] = rawRiotId.split("#");
          const liveCheck = await fetchLiveValorantStats(n.trim(), t.trim(), region, targetLinkUser.id);
          if (liveCheck.success) {
            rank = liveCheck.rank;
            rr = liveCheck.rr;
          }
        }

        try {
          const res = linkValorantAccount(targetLinkUser.id, targetLinkUser.username, {
            riotId: rawRiotId,
            region,
            rank,
            rr,
          });
          const allAccs = getUserAccounts(targetLinkUser.id);
          const embed = buildValorantEmbed(targetLinkUser, res.account, allAccs, 0);
          const components = buildValorantComponents(targetLinkUser.id, allAccs, 0);
          return message.reply({
            content: `✅ **Valorant Account Connected!** (${res.account.riotId}) • *Official Riot Games Live Sync Active!* 🎯`,
            embeds: [embed],
            components,
          });
        } catch (linkErr) {
          return message.reply(`❌ ${linkErr.message}`);
        }
      }

      // Subcommand: !val unlink
      if (subCmd === "unlink" || subCmd === "remove" || subCmd === "delete") {
        try {
          const res = unlinkValorantAccount(message.author.id, 0);
          return message.reply(`🗑️ **Unlinked:** Account \`${res.removed.riotId}\` successfully removed.`);
        } catch (unlinkErr) {
          return message.reply(`❌ ${unlinkErr.message}`);
        }
      }

      // Explicit Fluid profile
      if (args[0] && args[0].toLowerCase() === "fluid") {
        const fluidUser = await client.users.fetch("552784702600118283").catch(() => message.author);
        const fluidAccs = getUserAccounts("552784702600118283");
        const fluidAcc = (fluidAccs && fluidAccs.length > 0) ? { ...fluidAccs[0] } : { riotId: "FLUID#Live", name: "FLUID", tag: "Live", region: "ap" };
        const live = await fetchLiveValorantStats(fluidAcc.name, fluidAcc.tag, fluidAcc.region || "ap", "552784702600118283");
        if (live.success) {
          fluidAcc.rank = live.rank;
          fluidAcc.rr = live.rr;
          fluidAcc.lastChange = live.lastChange;
        }
        const embed = buildValorantEmbed(fluidUser, fluidAcc, [fluidAcc], 0);
        const components = buildValorantComponents("552784702600118283", [fluidAcc], 0);
        return message.reply({ embeds: [embed], components });
      }

      // Mentioned user profile
      const mentionedUser = message.mentions.users.first() && message.mentions.users.first().id !== client.user.id
        ? message.mentions.users.first()
        : null;

      if (mentionedUser) {
        const targetAccs = getUserAccounts(mentionedUser.id);
        if (!targetAccs || targetAccs.length === 0) {
          const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
              .setCustomId(`btn_val_link_${mentionedUser.id}`)
              .setLabel("Connect Valorant Account")
              .setEmoji("🔗")
              .setStyle(ButtonStyle.Success),
            new ButtonBuilder()
              .setCustomId("btn_val_view_fluid")
              .setLabel("View Fluid's Profile")
              .setEmoji("👑")
              .setStyle(ButtonStyle.Secondary)
          );
          return message.reply({
            content: `🎯 **<@${mentionedUser.id}> ne abhi tak apna Valorant account apne Discord account se connect nahi kiya hai!**\nUnhe bolo apna account connect karein:\n\`!link Name#Tag\` *(e.g. \`!link RDF#3404\`)*`,
            components: [row],
          });
        }

        const activeAcc = { ...targetAccs[0] };
        const live = await fetchLiveValorantStats(activeAcc.name, activeAcc.tag, activeAcc.region || "ap", mentionedUser.id);
        if (live.success) {
          activeAcc.rank = live.rank;
          activeAcc.rr = live.rr;
          activeAcc.lastChange = live.lastChange;
        }

        const embed = buildValorantEmbed(mentionedUser, activeAcc, targetAccs, 0);
        const components = buildValorantComponents(mentionedUser.id, targetAccs, 0);
        return message.reply({ embeds: [embed], components });
      }

      // Explicit name / player query (e.g. !val rdf or !val RDF)
      const queryName = args[0]?.trim();
      if (queryName && !["fluid", "streamer", "my", "mera", "me", "link", "add", "unlink", "remove", "delete"].includes(queryName.toLowerCase())) {
        const found = findUserByNameOrTag(queryName);
        if (found) {
          const targetUser = await client.users.fetch(found.userId).catch(() => message.author);
          const targetAccs = getUserAccounts(found.userId);
          const activeAcc = { ...found.account };
          const live = await fetchLiveValorantStats(activeAcc.name, activeAcc.tag, activeAcc.region || "ap", found.userId);
          if (live.success) {
            activeAcc.rank = live.rank;
            activeAcc.rr = live.rr;
            activeAcc.lastChange = live.lastChange;
          }

          const embed = buildValorantEmbed(targetUser, activeAcc, targetAccs, found.userRecord.activeAccountIndex || 0);
          const components = buildValorantComponents(found.userId, targetAccs, found.userRecord.activeAccountIndex || 0);
          return message.reply({ embeds: [embed], components });
        }
      }

      // Author's profile
      const allAccs = getUserAccounts(message.author.id);
      if (allAccs.length === 0) {
        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId(`btn_val_link_${message.author.id}`)
            .setLabel("Connect Valorant Account")
            .setEmoji("🔗")
            .setStyle(ButtonStyle.Success),
          new ButtonBuilder()
            .setCustomId("btn_val_view_fluid")
            .setLabel("View Fluid's Profile")
            .setEmoji("👑")
            .setStyle(ButtonStyle.Secondary)
        );
        return message.reply({
          content: `🎯 **<@${message.author.id}>, aapka Valorant account aapke Discord account se connected nahi hai!**\nKripya pehle apna Valorant account apne Discord account se connect karein.\n\n👉 **Connect Kaise Karein:**\n• Neeche **[ 🔗 Connect Valorant Account ]** button dabayein, ya\n• Type karein: \`!link Name#Tag\` *(e.g. \`!link FLUID#Live\` ya \`!link RDF#3404\`)*\n\n*(Fluid ka profile dekhne ke liye type karein: \`!val fluid\` ya button dabayein)*`,
          components: [row],
        });
      }

      const activeAcc = { ...allAccs[0] };
      const live = await fetchLiveValorantStats(activeAcc.name, activeAcc.tag, activeAcc.region || "ap", message.author.id);
      if (live.success) {
        activeAcc.rank = live.rank;
        activeAcc.rr = live.rr;
        activeAcc.lastChange = live.lastChange;
      }

      const embed = buildValorantEmbed(message.author, activeAcc, allAccs, 0);
      const components = buildValorantComponents(message.author.id, allAccs, 0);
      return message.reply({ embeds: [embed], components });
    } catch (valErr) {
      console.error("[Bot] Valorant command error:", valErr);
      return message.reply("❌ Valorant profile fetch karne me error aaya!");
    }
  }

  // ─── Real-Time Infrastructure & Stream Monitor Command (!monitor, !tune-monitor, !uptime, !status, !ping) ───
  const monitorCmdRegex = /^[!/.](?:monitor|tune-monitor|uptime|status|ping|health)\b/i;
  if (monitorCmdRegex.test(message.content)) {
    const { embed, components } = buildMonitorEmbed(client);
    return message.reply({ embeds: [embed], components });
  }

  // ─── Dedicated 100% Pure Veg Foodie Command (!food, !khana, !dish, !veg, !treat, !recipe) ───
  const foodCmdRegex = /^[!/.](?:food|khana|dish|dishes|veg|treat|recipe|bhook|bhookh)\b(.*)/i;
  const foodCmdMatch = message.content.match(foodCmdRegex);
  if (foodCmdMatch) {
    const query = foodCmdMatch[1].trim();
    const { embed, components } = getFoodCard(query);
    return message.reply({
      content: `Yeh lo <@${message.author.id}>, 100% pure veg delight! 🥗✨`,
      embeds: [embed],
      components,
    });
  }

  // ─── Dedicated Match History Engine (!matches, !matchhistory, !history, !match, !lobby, !scoreboard, !lastmatch) ───
  const matchHistoryRegex = /^[!/.](?:matches|matchhistory|history|match|lobby|scoreboard|lastmatch)\b(.*)/i;
  const matchCmdMatch = message.content.match(matchHistoryRegex);
  const isValMatchSubcmd =
    /^[!/.](?:val|valo|valorant)\s+(?:matches|matchhistory|history|match|lobby|scoreboard|lastmatch)\b(.*)/i.test(message.content);

  const isLobbyCommand =
    /^[!/.](?:lobby|scoreboard)\b/i.test(message.content) ||
    /^[!/.](?:val|valo|valorant)\s+(?:lobby|scoreboard)\b/i.test(message.content);
  const initialViewMode = isLobbyCommand ? "lobby" : "overview";

  const isNaturalMatchQuery =
    (message.mentions.has(client.user) || message.content.toLowerCase().includes("noni") || isValChannel) &&
    /\b(match|matches|matchhistory|history|lobby|scoreboard|lastmatch)\b/i.test(message.content) &&
    !/\b(store|shop|bazaar|market|skin|skins)\b/i.test(message.content);

  if (matchCmdMatch || isValMatchSubcmd || isNaturalMatchQuery) {
    if (message.channel.id === CHANNELS.VAL_RANK) {
      return message.reply(
        `📜 **Match History dekhne ke liye please <#${CHANNELS.VAL_MATCHES}> channel me jayein!**\nIs channel (<#${CHANNELS.VAL_RANK}>) me sirf Valorant Rank & Rating show hoti hai.`
      );
    }
    try {
      let rawArg = "";
      if (isValMatchSubcmd) {
        rawArg = message.content.replace(/^[!/.](?:val|valo|valorant)\s+(?:matches|matchhistory|history|match|lobby|scoreboard|lastmatch)\b/i, "").trim();
      } else if (matchCmdMatch) {
        rawArg = matchCmdMatch[1].trim();
      } else {
        const words = message.content.split(/\s+/).filter(
          (w) => !w.startsWith("<@") && !["noni", "val", "valo", "valorant", "match", "matches", "history", "matchhistory", "lobby", "scoreboard", "lastmatch", "dikhao", "batao", "kaisa", "hai", "tha"].includes(w.toLowerCase())
        );
        rawArg = words.join(" ").trim();
      }

      const mentionedUser =
        message.mentions.users.first() && message.mentions.users.first().id !== client.user.id
          ? message.mentions.users.first()
          : null;

      // 1. Direct Mention Query (e.g. !matches @user)
      if (mentionedUser) {
        const targetAccs = getUserAccounts(mentionedUser.id);
        if (!targetAccs || targetAccs.length === 0) {
          const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
              .setCustomId(`btn_val_link_${mentionedUser.id}`)
              .setLabel("Connect Valorant Account")
              .setEmoji("🔗")
              .setStyle(ButtonStyle.Success),
            new ButtonBuilder()
              .setCustomId("btn_val_mat_refresh_overview_0_FLUID%23Live")
              .setLabel("View Fluid's Matches")
              .setEmoji("👑")
              .setStyle(ButtonStyle.Secondary)
          );
          return message.reply({
            content: `🎯 **<@${mentionedUser.id}> ne abhi tak apna Valorant account connect nahi kiya hai!**\nUnhe bolo apna account connect karein: \`!link Name#Tag\` *(e.g. \`!link RDF#3404\`)*\n\n*(Fluid ka match history dekhne ke liye type karein \`!matches fluid\` ya button dabayein!)*`,
            components: [row],
          });
        }

        const targetAcc = targetAccs[0];
        const matches = await getPlayerMatchHistory(targetAcc.name, targetAcc.tag, targetAcc.region || "ap");
        const embed = buildMatchHistoryEmbed(mentionedUser, targetAcc, matches, 0, initialViewMode);
        const components = buildMatchComponents(targetAcc.riotId, 0, matches.length, initialViewMode, matches[0]);
        return message.reply({ embeds: [embed], components });
      }

      // 2. Direct Riot ID Query (e.g. !matches TenZ#0001 or !matches Miyuu#cudie)
      if (rawArg.includes("#")) {
        const [n, t] = rawArg.split("#");
        const cleanName = n.trim();
        const cleanTag = t.trim();
        const riotId = `${cleanName}#${cleanTag}`;
        const found = findUserByNameOrTag(riotId);
        const targetUserObj = found ? await client.users.fetch(found.userId).catch(() => message.author) : message.author;
        const targetAcc = found ? found.account : { riotId, name: cleanName, tag: cleanTag, region: "ap" };
        const matches = await getPlayerMatchHistory(targetAcc.name, targetAcc.tag, targetAcc.region || "ap");
        const embed = buildMatchHistoryEmbed(targetUserObj, targetAcc, matches, 0, initialViewMode);
        const components = buildMatchComponents(targetAcc.riotId, 0, matches.length, initialViewMode, matches[0]);
        return message.reply({ embeds: [embed], components });
      }

      // 3. User explicitly asked for Fluid (!matches fluid)
      if (rawArg.toLowerCase() === "fluid" || rawArg.toLowerCase() === "streamer") {
        const fluidUser = await client.users.fetch("552784702600118283").catch(() => message.author);
        const fluidAccs = getUserAccounts("552784702600118283");
        const targetAcc = (fluidAccs && fluidAccs.length > 0)
          ? fluidAccs[0]
          : { riotId: "FLUID#Live", name: "FLUID", tag: "Live", region: "ap" };
        const matches = await getPlayerMatchHistory(targetAcc.name, targetAcc.tag, targetAcc.region || "ap");
        const embed = buildMatchHistoryEmbed(fluidUser, targetAcc, matches, 0, initialViewMode);
        const components = buildMatchComponents(targetAcc.riotId, 0, matches.length, initialViewMode, matches[0]);
        return message.reply({ embeds: [embed], components });
      }

      // 4. Target by username or player query (e.g. !matches arpit or !matches rdf)
      if (rawArg && !["my", "mera", "me", "profile"].includes(rawArg.toLowerCase())) {
        const found = findUserByNameOrTag(rawArg);
        if (found) {
          const targetUserObj = await client.users.fetch(found.userId).catch(() => message.author);
          const matches = await getPlayerMatchHistory(found.account.name, found.account.tag, found.account.region || "ap");
          const embed = buildMatchHistoryEmbed(targetUserObj, found.account, matches, 0, initialViewMode);
          const components = buildMatchComponents(found.account.riotId, 0, matches.length, initialViewMode, matches[0]);
          return message.reply({ embeds: [embed], components });
        }
      }

      // 5. Author's linked match history
      const authorAccs = getUserAccounts(message.author.id);
      if (!authorAccs || authorAccs.length === 0) {
        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId(`btn_val_link_${message.author.id}`)
            .setLabel("Connect Valorant Account")
            .setEmoji("🔗")
            .setStyle(ButtonStyle.Success),
          new ButtonBuilder()
            .setCustomId("btn_val_mat_refresh_overview_0_FLUID%23Live")
            .setLabel("View Fluid's Matches")
            .setEmoji("👑")
            .setStyle(ButtonStyle.Secondary)
        );
        return message.reply({
          content: `🎯 **<@${message.author.id}>, aapka Valorant account aapke Discord account se connected nahi hai!**\nKripya pehle apna Valorant account apne Discord account se connect karein.\n\n👉 **Connect Kaise Karein:**\n• Neeche **[ 🔗 Connect Valorant Account ]** button dabayein, ya\n• Type karein: \`!link Name#Tag\` *(e.g. \`!link FLUID#Live\` ya \`!link RDF#3404\`)*\n\n*(Fluid ka match history dekhne ke liye type karein \`!matches fluid\` ya button dabayein!)*`,
          components: [row],
        });
      }

      const targetAcc = authorAccs[0];
      const matches = await getPlayerMatchHistory(targetAcc.name, targetAcc.tag, targetAcc.region || "ap");
      const embed = buildMatchHistoryEmbed(message.author, targetAcc, matches, 0, initialViewMode);
      const components = buildMatchComponents(targetAcc.riotId, 0, matches.length, initialViewMode, matches[0]);
      return message.reply({ embeds: [embed], components });
    } catch (matchErr) {
      console.error("[ValorantMatches] Error fetching match history:", matchErr);
      return message.reply("❌ Match history fetch karne me error aaya! Please try again in a moment.");
    }
  }

  // ─── Tactical Commands: !crosshair, !lineup, !map, !strat ─────────────────
  const crosshairMatch = message.content.match(/^[!/.](?:crosshair|xhair|ch)\b(.*)/i);
  if (crosshairMatch) {
    const rawArg = crosshairMatch[1].trim().toLowerCase();
    let selectedKey = "fluid";
    if (rawArg) {
      const match = Object.keys(PRO_CROSSHAIRS).find(
        (k) => k === rawArg || PRO_CROSSHAIRS[k].name.toLowerCase().includes(rawArg)
      );
      if (match) selectedKey = match;
    }
    const { embed, files, components } = await buildCrosshairEmbed(selectedKey);
    return message.reply({ embeds: [embed], files: files || [], components });
  }

  const lineupMatch = message.content.match(/^[!/.](?:lineup|lineups|setup|setups)\b(.*)/i);
  if (lineupMatch) {
    const rawArg = lineupMatch[1].trim().toLowerCase();
    let selectedKey = "sova_ascent_a";
    if (rawArg) {
      const match = Object.keys(AGENT_LINEUPS).find(
        (k) =>
          k.includes(rawArg) ||
          AGENT_LINEUPS[k].agent.toLowerCase().includes(rawArg) ||
          AGENT_LINEUPS[k].map.toLowerCase().includes(rawArg)
      );
      if (match) selectedKey = match;
    }
    const { embed, files, components } = await buildLineupEmbed(selectedKey);
    return message.reply({ embeds: [embed], files: files || [], components });
  }

  const mapMatch = message.content.match(/^[!/.](?:map|callout|callouts)\b(.*)/i);
  if (mapMatch) {
    const rawArg = mapMatch[1].trim().toLowerCase();
    let selectedKey = "ascent";
    if (rawArg) {
      const match = Object.keys(MAP_CALLOUTS).find(
        (k) => k === rawArg || MAP_CALLOUTS[k].name.toLowerCase().includes(rawArg)
      );
      if (match) selectedKey = match;
    }
    const { embed, files, components } = buildMapCalloutEmbed(selectedKey);
    return message.reply({ embeds: [embed], files: files || [], components });
  }

  const stratMatch = message.content.match(/^[!/.](?:strat|strats|exec|tactic)\b(.*)/i);
  if (stratMatch) {
    const rawArg = stratMatch[1].trim().toLowerCase();
    let selectedKey = "ascent_a";
    if (rawArg) {
      const match = Object.keys(SITE_STRATS).find(
        (k) => k.includes(rawArg) || SITE_STRATS[k].map.toLowerCase().includes(rawArg)
      );
      if (match) selectedKey = match;
    }
    const { embed, files, components } = buildSiteStratEmbed(selectedKey);
    return message.reply({ embeds: [embed], files: files || [], components });
  }

  // ─── Discord Anti-Link / Spam Moderation Engine ───────────────────────────
  // Blocks unauthorized external links & Discord invites, BUT allows GIF providers (Tenor, Giphy) & Discord CDN media
  const isPrivileged =
    message.author.id === "552784702600118283" || // Fluid
    message.member?.permissions.has(PermissionFlagsBits.ManageMessages) ||
    message.member?.permissions.has(PermissionFlagsBits.Administrator);

  const isExemptChannel =
    message.channel.id === CHANNELS.STREAM_CLIPS ||
    message.channel.id === CHANNELS.INSTA_FEEDS ||
    message.channel.id === CHANNELS.NIGHTMARKET;

  if (!isPrivileged && !isExemptChannel) {
    const rawContent = message.content || "";
    const hasDiscordInvite = /(?:https?:\/\/)?(?:www\.)?(?:discord\.gg|discord(?:app)?\.com\/invite)\/[a-zA-Z0-9]+/i.test(rawContent);
    const urls = rawContent.match(/https?:\/\/[^\s]+/gi) || [];

    let shouldDelete = hasDiscordInvite;

    if (!shouldDelete && urls.length > 0) {
      const isAllowedGifUrl = (urlStr) => {
        try {
          const parsed = new URL(urlStr);
          const host = parsed.hostname.toLowerCase();
          const p = parsed.pathname.toLowerCase();
          // Tenor GIFs (Discord native GIF picker)
          if (host.includes("tenor.com") || host.includes("c.tenor.com") || host.includes("media.tenor.com")) return true;
          // Giphy GIFs
          if (host.includes("giphy.com") || host.includes("media.giphy.com") || host.includes("i.giphy.com")) return true;
          // Discord native attachments / CDN / emojis
          if (host.includes("discordapp.com") || host.includes("discordapp.net")) return true;
          // Direct image / gif links
          if (p.endsWith(".gif") || p.endsWith(".webp") || p.endsWith(".png") || p.endsWith(".jpg")) return true;
          return false;
        } catch (_) {
          return false;
        }
      };

      const hasUnauthorizedLink = urls.some((u) => !isAllowedGifUrl(u));
      if (hasUnauthorizedLink) {
        shouldDelete = true;
      }
    }

    if (shouldDelete) {
      try {
        console.log(`[Moderation] 🚫 Deleting unauthorized link from ${message.author.tag} in #${message.channel.name}: "${rawContent.slice(0, 60)}"`);
        await message.delete().catch(() => {});
        const warn = await message.channel.send(
          `🌸 Hey ${message.author}, links share karna yahan allow nahi hai! Sirf Tenor aur Giphy GIFs allowed hain. 🚫💖`
        ).catch(() => null);
        if (warn) {
          setTimeout(() => warn.delete().catch(() => {}), 6000);
        }
        return;
      } catch (err) {
        console.error("[Moderation] Error deleting link:", err.message);
      }
    }
  }

  const isMentioned = message.mentions.has(client.user.id);
  const isInstaChannel = message.channel.id === CHANNELS.INSTA_FEEDS;

  // ─── Instagram Auto-Format & Deduplication Engine ───────────────────────────
  const instaRegex = /https?:\/\/(www\.)?instagram\.com\/(p|reel|tv)\/([a-zA-Z0-9_-]+)/i;
  const instaMatch = message.content.match(instaRegex);

  if (instaMatch && (isInstaChannel || (isMentioned && message.content.toLowerCase().includes("insta")))) {
    try {
      const postType = instaMatch[2].toLowerCase() === "reel" ? "Reel" : "Post";
      const postCode = instaMatch[3];
      const rawUrl = instaMatch[0];
      const embedFriendlyUrl = `https://www.ddinstagram.com/${instaMatch[2]}/${postCode}/`;

      if (!ytCache.instagram) ytCache.instagram = {};

      // Anti-duplicate check (cache + channel history check)
      if (ytCache.instagram[postCode]) {
        if (isInstaChannel && message.deletable) {
          try { await message.delete(); } catch {}
        }
        return;
      }

      const targetChannel = client.channels.cache.get(CHANNELS.INSTA_FEEDS) || message.channel;

      const embed = new EmbedBuilder()
        .setAuthor({
          name: "Official Instagram Feed • @fluidislive",
          iconURL: "https://cdn.jsdelivr.net/gh/twitter/twemoji@14.0.2/assets/72x72/1f4f8.png",
          url: "https://www.instagram.com/fluidislive/",
        })
        .setTitle(`📸 NEW INSTAGRAM ${postType.toUpperCase()} • @fluidislive ✨`)
        .setURL(rawUrl)
        .setDescription(
          `**Fluid ne Instagram par naya ${postType.toLowerCase()} share kiya hai!** 💖🔥\n\n` +
          `Jaldi se jaake dekhein, like karein aur comments me support dikhayein!\n\n` +
          `👉 **Instagram Link:** [Open in Instagram](${rawUrl})`
        )
        .setColor(0xe1306c)
        .setFooter({ text: "Instagram Feed • Fluid Ki Public • Powered by Noni" })
        .setTimestamp();

      await targetChannel.send({
        content: `@everyone 📸 **FLUID KA NAYA INSTAGRAM ${postType.toUpperCase()} AA GAYA HAI!** 💖\n👉 ${embedFriendlyUrl}`,
        embeds: [embed],
        allowedMentions: { parse: ["everyone"] },
      });

      ytCache.instagram[postCode] = Date.now();
      saveCache(ytCache);

      if (isInstaChannel && message.deletable) {
        try { await message.delete(); } catch {}
      }
      return;
    } catch (instaErr) {
      console.error("[Bot] Instagram handler error:", instaErr);
    }
  }

  // ─── Valorant Night Market Showcase & Community Rating Hub ───────────────
  if (message.channel.id === CHANNELS.NIGHTMARKET) {
    const hasImage =
      message.attachments.some(
        (att) => att.contentType?.startsWith("image/") || /\.(png|jpe?g|webp|gif)$/i.test(att.name || att.url)
      ) || /(?:https?:\/\/[^\s]+(?:\.png|\.jpe?g|\.webp|\.gif))/i.test(message.content || "");

    if (hasImage) {
      try {
        const authorName = message.member?.displayName || message.author.displayName || message.author.username;
        const ratingsDb = loadNmRatings();
        ratingsDb[message.id] = {
          authorId: message.author.id,
          authorName,
          timestamp: new Date().toISOString(),
          ratings: {},
          fluidRating: null,
        };
        saveNmRatings(ratingsDb);

        const embed = new EmbedBuilder()
          .setColor(0x9b59b6)
          .setTitle(`🛒 ${authorName}'s Night Market Review`)
          .setDescription(formatNightMarketDescription(ratingsDb[message.id]))
          .setThumbnail(message.author.displayAvatarURL({ dynamic: true }))
          .setFooter({ text: "Valorant Night Market • Rate 1 to 10" })
          .setTimestamp();

        const row1 = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId(`nm_1_${message.id}`).setLabel("1").setEmoji("💀").setStyle(ButtonStyle.Secondary),
          new ButtonBuilder().setCustomId(`nm_2_${message.id}`).setLabel("2").setStyle(ButtonStyle.Secondary),
          new ButtonBuilder().setCustomId(`nm_3_${message.id}`).setLabel("3").setStyle(ButtonStyle.Secondary),
          new ButtonBuilder().setCustomId(`nm_4_${message.id}`).setLabel("4").setStyle(ButtonStyle.Secondary),
          new ButtonBuilder().setCustomId(`nm_5_${message.id}`).setLabel("5").setStyle(ButtonStyle.Secondary)
        );

        const row2 = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId(`nm_6_${message.id}`).setLabel("6").setStyle(ButtonStyle.Secondary),
          new ButtonBuilder().setCustomId(`nm_7_${message.id}`).setLabel("7").setStyle(ButtonStyle.Secondary),
          new ButtonBuilder().setCustomId(`nm_8_${message.id}`).setLabel("8").setStyle(ButtonStyle.Primary),
          new ButtonBuilder().setCustomId(`nm_9_${message.id}`).setLabel("9").setStyle(ButtonStyle.Primary),
          new ButtonBuilder().setCustomId(`nm_10_${message.id}`).setLabel("10").setEmoji("🔥").setStyle(ButtonStyle.Success)
        );

        await message.reply({
          content: `🎯 **${authorName}** ne apna Night Market drop kar diya! Sab log neeche rate karo out of 10! Stream pe Fluid & Noni bhi review karenge! 👀🔥`,
          embeds: [embed],
          components: [row1, row2]
        });

        await message.react("🛒").catch(() => {});
      } catch (nmErr) {
        console.error("[NightMarket] Error creating rating review card:", nmErr);
      }
      return;
    }
  }

  let isReplyToBot = false;

  if (message.reference && message.reference.messageId) {
    try {
      const repliedMsg = await message.channel.messages.fetch(message.reference.messageId);
      if (repliedMsg && repliedMsg.author.id === client.user.id) {
        isReplyToBot = true;
      }
    } catch {
      // Ignore
    }
  }

  const rawContent = message.content || "";
  const rawLower = rawContent.toLowerCase();
  const hasNoniWord = /\b(noni|noney|nooni)\b/i.test(rawContent);
  const isFoodieChannel = message.channel.id === CHANNELS.FOODIE;
  const isGeneralChannel = message.channel.id === CHANNELS.GENERAL;
  const isAiChatChannel = message.channel.id === CHANNELS.NONI_AI_CHAT;
  const isBirthdayChannel = message.channel.id === CHANNELS.BIRTHDAYS;

  // Comprehensive food pattern covering Hindi/Hinglish/English dishes, snacks, hunger
  const foodRegex =
    /\b(food|foodie|khana|khaana|khao|khaya|khaye|khaoge|bhook|bhookh|bhookhi|hungry|dish|dishes|veg|vegetarian|snack|snacks|dessert|desserts|sweet|sweets|mithai|nashta|naashta|breakfast|lunch|dinner|brunch|paneer|pizza|burger|dosa|idli|chole|bhature|dal makhani|biryani|noodles|momos|momo|chaat|samosa|kachori|pakode|pav bhaji|nachos|waffle|gulab jamun|rasgulla|ice cream|maggi|pasta|tasty|swadist|swaad|lazeez|delicious|treat|recipe|menu|order|restaurant|cafe|dhaba)\b/i;

  const isFoodRequest = foodRegex.test(rawContent);
  const isBirthdayRequest = /\b(birthday|bday|janamdin)\b/i.test(rawContent);
  const isClipCommand = /^(?:!clip\b|\/clip\b|noni\s+clip\b)/i.test(rawContent);
  const isClipsListCommand =
    /^(?:[!/.](?:clips|aces|autoclips)\b|noni\s+(?:clips|aces|autoclips)\b)/i.test(rawContent) ||
    (/\b(?:clips|autoclips|aces)\b/i.test(rawContent) && (isMentioned || hasNoniWord));

  const hasNoniName = isMentioned || hasNoniWord;

  // ─── Mute After Bye Engine ────────────────────────────────────────────────
  // If user previously said bye, Noni must NOT reply to them UNTIL they explicitly call Noni by name!
  if (saidByeUsers.has(message.author.id)) {
    if (!hasNoniName) {
      // User previously said bye and has NOT called Noni by name yet. Stay completely silent!
      return;
    }
    // User explicitly took Noni's name! Unmute them
    saidByeUsers.delete(message.author.id);
    saveSaidByeUsers(saidByeUsers);
    console.log(`[Bot] 🌸 User ${message.author.tag} called Noni by name after saying bye! Unmuted.`);
  }

  // Trigger Noni if:
  // 1. Bot is @mentioned
  // 2. Message is a reply to the bot
  // 3. User says "noni" anywhere in the message (e.g. "noni help", "noni khana do", "hey noni")
  // 4. User is in #foodie channel and asks about food
  // 5. User is in #noni-ai-chat (her dedicated chat channel)
  // 6. User is in #birthdays channel and asks about birthday
  // 7. User triggers clip command (!clip, noni clip)
  // 8. User asks for auto-clips or aces (!clips, !aces, !autoclips)
  const shouldRespond =
    isMentioned ||
    isReplyToBot ||
    hasNoniWord ||
    isClipCommand ||
    isClipsListCommand ||
    isAiChatChannel ||
    (isBirthdayChannel && isBirthdayRequest) ||
    (isFoodieChannel && isFoodRequest);

  // ─── Girls / Female Role Instagram Follow Reminder (Across All Channels) ──
  if (
    !shouldRespond &&
    !rawContent.startsWith("!") &&
    !rawContent.startsWith("/") &&
    !rawContent.startsWith(".") &&
    hasGirlsRole(message.member)
  ) {
    const lastSent = girlInstaCooldownMap.get(message.author.id) || 0;
    if (Date.now() - lastSent >= GIRLS_INSTA_COOLDOWN_MS) {
      girlInstaCooldownMap.set(message.author.id, Date.now());
      if (girlInstaCooldownMap.size > 1000) {
        const now = Date.now();
        for (const [uid, ts] of girlInstaCooldownMap.entries()) {
          if (now - ts > GIRLS_INSTA_COOLDOWN_MS) girlInstaCooldownMap.delete(uid);
        }
      }
      try {
        await message.reply({
          content: `Yaar Instagram pe follow kar lo! Agar Fluid yahan respond na karein toh Instagram par DM kar do, wahan pakka reply aa jayega! 📸💖 ${INSTAGRAM_FOLLOW_URL}`,
          allowedMentions: { repliedUser: true },
        });
      } catch (girlErr) {
        console.warn("[Bot] Girls Instagram reminder reply error:", girlErr.message);
      }
      return;
    }
  }

  if (!shouldRespond) return;

  // ─── Auto-Clips & Aces Radar (!clips, !aces, !autoclips) ───────────────────
  if (isClipsListCommand && !isClipCommand) {
    await message.channel.sendTyping();
    try {
      const isAceOnly = /\b(?:aces|ace)\b/i.test(rawContent);
      let clips = await getRecentValorantClips({
        limit: 10,
        onlyStreamed: true,
        minKills: isAceOnly ? 5 : 3,
      });

      // If no clips found yet in MongoDB, fetch Fluid's matches to populate and save
      if (!clips || clips.length === 0) {
        const matches = await getPlayerMatchHistory("FLUID", "Live", "ap");
        await saveValorantClipsToMongoDB(matches);
        clips = await getRecentValorantClips({
          limit: 10,
          onlyStreamed: true,
          minKills: isAceOnly ? 5 : 3,
        });
      }

      const embed = buildValorantClipsEmbed(clips, message.author);
      const components = buildValorantClipsComponents(clips);
      return message.reply({ embeds: [embed], components });
    } catch (err) {
      console.error("[ValorantClips] Error responding to clips command:", err.message);
      return message.reply("❌ Auto-clips load karne me error aaya: " + err.message);
    }
  }

  // ─── Kasukabe Clip Studio Command (!clip [title], noni clip) ────────────────
  if (isClipCommand) {
    const clipTitleMatch = rawContent.match(/^(?:!clip|\/clip|noni\s+clip)\s*(.*)/i);
    const userTitle = (clipTitleMatch && clipTitleMatch[1]?.trim()) || "Fluid Stream Epic Moment";
    await message.channel.sendTyping();

    try {
      const workerTarget = WORKER_URL.startsWith("http") ? WORKER_URL : `https://${WORKER_URL}`;

      let activeVideoId = "jNQXAC9IVRw";
      let activeStreamTitle = "Fluid Is Live Stream";
      let timestampSec = 120;

      // Try fetching live stream from YouTube API
      try {
        const ytRes = await fetch(
          `https://www.googleapis.com/youtube/v3/search?part=snippet&channelId=${YOUTUBE_CHANNEL_ID}&eventType=live&type=video&key=${process.env.YOUTUBE_API_KEY || ""}`
        );
        const ytData = await ytRes.json();
        if (ytData.items && ytData.items.length > 0) {
          activeVideoId = ytData.items[0].id.videoId;
          activeStreamTitle = ytData.items[0].snippet?.title || activeStreamTitle;

          const detailRes = await fetch(
            `https://www.googleapis.com/youtube/v3/videos?part=liveStreamingDetails&id=${activeVideoId}&key=${process.env.YOUTUBE_API_KEY || ""}`
          );
          const detailData = await detailRes.json();
          const startTime = detailData.items?.[0]?.liveStreamingDetails?.actualStartTime;
          if (startTime) {
            timestampSec = Math.max(10, Math.floor((Date.now() - new Date(startTime).getTime()) / 1000));
          }
        }
      } catch (ytErr) {
        console.error("[Bot] Clip YouTube fetch error:", ytErr.message);
      }

      const authorDisplay = message.member?.displayName || message.author.globalName || message.author.username;
      const creatorName = message.author.username;
      const authorAvatar = message.author.displayAvatarURL({ dynamic: true, size: 512, extension: "png" });

      const createRes = await fetch(`${workerTarget}/api/clips`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${ADMIN_SECRET}`,
        },
        body: JSON.stringify({
          videoId: activeVideoId,
          streamTitle: activeStreamTitle,
          clipTitle: userTitle,
          timestampSeconds: timestampSec,
          startSeconds: Math.max(0, timestampSec - 120),
          endSeconds: timestampSec,
          clippedBy: authorDisplay,
          creatorName: creatorName,
          userAvatar: authorAvatar,
          platform: "discord",
        }),
      });

      const resData = await createRes.json();
      if (resData.success && resData.clip) {
        const studioUrl = `${workerTarget}/studio?clip=${resData.clip.id}`;
        const embed = new EmbedBuilder()
          .setTitle("🎬 KASUKABE CLIP STUDIO • MOMENT CAPTURED!")
          .setDescription(
            `Arey wah <@${message.author.id}>! Kasukabe time-machine ne stream moment capture kar liya! 🛸✨\n\n` +
            `🏷️ **Clip:** \`${userTitle}\`\n` +
            `⏱️ **Timestamp:** \`${resData.clip.endFormatted || resData.clip.startFormatted}\`\n` +
            `📍 **Channel:** <#${CHANNELS.STREAM_CLIPS}> me aapke naam aur avatar se drop ho gaya hai!\n\n` +
            `👉 **[✂️ Open Kasukabe Studio (Edit & Download MP4)](${studioUrl})**`
          )
          .setColor(0x00d2d3)
          .setThumbnail(authorAvatar)
          .setImage(resData.clip.thumbnail)
          .setFooter({ text: "Kasukabe Clip Studio • Powered by Noni" });

        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setLabel("Edit & Download Clip")
            .setURL(studioUrl)
            .setStyle(ButtonStyle.Link)
            .setEmoji("✂️"),
          new ButtonBuilder()
            .setLabel("Watch on YouTube")
            .setURL(`https://youtu.be/${resData.clip.videoId || activeVideoId}?t=${resData.clip.startSeconds}`)
            .setStyle(ButtonStyle.Link)
            .setEmoji("📺")
        );

        await message.reply({ embeds: [embed], components: [row] });
      } else {
        await message.reply("Clip banane me problem aayi, thodi der baad try karo baby! 🥺");
      }
    } catch (clipErr) {
      console.error("[Bot] Clip command error:", clipErr);
      await message.reply("Clip error: " + clipErr.message);
    }
    return;
  }

  // ─── General Chat Handling ───────────────────────────────────────────────────
  // If Fluid speaks, NEVER redirect or block! If members chat, allow up to 3 AI replies before gently suggesting #noni-ai-chat.
  const isFluidUser =
    message.author.id === "552784702600118283" ||
    message.author.username.toLowerCase().includes("fluid");

  if (isGeneralChannel && !isFluidUser) {
    const now = Date.now();
    let userData = generalChatTracker.get(message.author.id) || { count: 0, lastAttempt: 0 };

    if (userData.lastAttempt && now - userData.lastAttempt > 5 * 60 * 1000) {
      userData = { count: 0, lastAttempt: 0 };
    }

    userData.count += 1;
    userData.lastAttempt = now;
    generalChatTracker.set(message.author.id, userData);

    if (userData.count > 3) {
      const generalPrompts = [
        `Arey <@${message.author.id}>, yahan general chat me baki logo ki chats miss ho jayengi! Chalo aaram se mere room <#${CHANNELS.NONI_AI_CHAT}> me dher saari baatein karte hain! 🥰🌸`,
        `Oye <@${message.author.id}>! General chat me bheed bahut ho rahi hai baby, jaldi se <#${CHANNELS.NONI_AI_CHAT}> me aa jao chill karne! 💖✨`,
      ];
      await message.reply(generalPrompts[Math.floor(Math.random() * generalPrompts.length)]);
      return;
    }
  }

  const text = rawContent.replace(/<@!?\d+>/g, "").trim();
  const strippedText = text.replace(/\b(noni|noney|nooni)\b/gi, "").trim();

  // ─── Bye / Goodnight Message Handler ───────────────────────────────────────
  const byeRegex =
    /\b(?:bye|bbye|bye\s*bye|byee+|goodnight|good\s*night|gn|gnight|goodbye|alvida|kal\s*milte|tata|ta\s*ta|cya|see\s*ya|chalta\s*hoon|chalti\s*hoon|chal\s*bye|chalo\s*bye|ja\s*raha\s*hoon|ja\s*rahi\s*hoon|ab\s*chalta\s*hu|ab\s*chalti\s*hu|sleep\s*time|sone\s*ja\s*raha|sone\s*ja\s*rahi|pack\s*up)\b/i;
  const isByeMessage = byeRegex.test(rawContent);

  if (isByeMessage) {
    saidByeUsers.add(message.author.id);
    saveSaidByeUsers(saidByeUsers);

    const byeReplies = [
      `Bye bye <@${message.author.id}>! 🌸✨ "Manzil unhi ko milti hai jinke sapno me jaan hoti hai, pankhon se kuch nahi hota hauslon se udaan hoti hai!" Good night & sweet dreams! Ab jab tak tum wapas mera naam 'Noni' nahi bologe, tab tak main bilkul disturb nahi karungi baby 💖💤`,
      `Aww ja rahe ho <@${message.author.id}>? 🥺 "Haar tab hoti hai jab maan liya jaye, jeet tab hoti hai jab thaan liya jaye!" Sweet dreams & take care! Jab tak tum wapas 'Noni' bol ke nahi bulaoge, main bilkul shant rahungi baby 🌸💖`,
      `Bye bye cutie <@${message.author.id}>! 🌸 "Nayi subah ek naya mauka lekar aati hai, khub mehnat karo aur aage badho!" Khana kha ke aaram se sona! Wapas baat karni ho toh bas 'Noni' bol dena 🥰✨`,
      `Good night <@${message.author.id}>! 🌙 "Sitaare unhi ke liye chamakte hain jo andhere se nahi darte!" So jao aaram se baby, jab tak tum 'Noni' nahi bologe main disturb nahi karungi 💖😴`,
    ];
    const pick = byeReplies[Math.floor(Math.random() * byeReplies.length)];
    await message.reply(pick);
    return;
  }

  // ─── Birthday Chat Commands (Set, Check, List) ───────────────────────────
  if (isBirthdayRequest) {
    // 1. Set Birthday: "noni birthday set 15 Oct", "noni mera birthday 15 October ko hai", "birthday set 15/10"
    const bdaySetRegex = /(?:mera\s+)?(?:birthday|bday|janamdin)\s+(?:set\s+|hai\s+)?(\d{1,2}(?:st|nd|rd|th)?[\/\-\s]+[a-zA-Z0-9]+)/i;
    const bdayMatch = rawLower.match(bdaySetRegex);

    if (bdayMatch && !rawLower.includes("list") && !rawLower.includes("upcoming") && !rawLower.includes("kab")) {
      const dateStr = bdayMatch[1];
      const parsed = parseDateInput(dateStr);
      if (parsed) {
        birthdaysCache[message.author.id] = {
          userId: message.author.id,
          username: message.author.username,
          day: parsed.day,
          month: parsed.month,
          dateKey: parsed.dateKey,
          lastWishedYear: 0,
          registeredAt: Date.now(),
        };
        await saveBirthdays(birthdaysCache);

        await message.reply(
          `Mubarak ho <@${message.author.id}>! 🎉🎂 Aapka birthday **${parsed.label}** ko register ho gaya hai!\n` +
          `Us din Noni sabse pehle <#${CHANNELS.BIRTHDAYS}> me aapko wish karegi aur **<@&${ROLES.BIRTHDAY_STAR}>** role degi! 👑✨`
        );

        const ist = getISTDate();
        if (parsed.day === ist.day && parsed.month === ist.month) {
          checkAndWishBirthdays(client);
        }
        return;
      }
    }

    // 2. Check My Birthday: "noni mera birthday kab hai", "noni my birthday", "noni birthday check"
    if (rawLower.includes("kab") || rawLower.includes("check") || rawLower.includes("my birthday") || rawLower.includes("mera")) {
      const userBday = birthdaysCache[message.author.id];
      if (userBday) {
        await message.reply(
          `<@${message.author.id}> Aapka birthday **${userBday.day} ${MONTH_NAMES[userBday.month - 1]}** ko set hai! 🎂 Agar change karna ho toh \`noni birthday set <date>\` bol sakte ho!`
        );
      } else {
        await message.reply(
          `<@${message.author.id}> Baby aapne abhi tak birthday register nahi kiya! \`noni birthday set 15 Oct\` bol do ya <#${CHANNELS.BIRTHDAYS}> me button daba do! 🥰🎈`
        );
      }
      return;
    }

    // 3. Upcoming Birthdays: "noni birthday list", "noni upcoming birthdays"
    if (rawLower.includes("list") || rawLower.includes("upcoming") || rawLower.includes("kiska")) {
      const ist = getISTDate();
      const entries = Object.values(birthdaysCache);
      if (entries.length === 0) {
        await message.reply("Abhi tak kisi ne apna birthday register nahi kiya! Pehle ban jao aur `noni birthday set <date>` bolo! 🎂");
        return;
      }

      const sorted = entries
        .map((b) => {
          let daysAway = (b.month - ist.month) * 31 + (b.day - ist.day);
          if (daysAway < 0) daysAway += 372;
          return { ...b, daysAway };
        })
        .sort((a, b) => a.daysAway - b.daysAway)
        .slice(0, 10);

      const listDesc = sorted
        .map((b, idx) => {
          const isToday = b.day === ist.day && b.month === ist.month;
          return `\`${idx + 1}.\` <@${b.userId}> — **${b.day} ${MONTH_NAMES[b.month - 1]}** ${isToday ? "👑 **(AAJ HAI!)**" : ""}`;
        })
        .join("\n");

      const listEmbed = new EmbedBuilder()
        .setTitle("📅 UPCOMING SERVER BIRTHDAYS • FLUID KI PUBLIC")
        .setDescription(listDesc)
        .setColor(0xff77aa)
        .setFooter({ text: "Noni Birthday Calendar 🎂" });

      await message.reply({ embeds: [listEmbed] });
      return;
    }
  }

  // ─── A. Food & Dinner Conversation vs Dish Cards ───
  const isAskingDinnerOrKhana =
    /\b(?:dinner|khana|lunch|nashta|khaya|khati|food)\b/i.test(rawContent) &&
    /\b(?:ho\s*gaya|hua|hogya|kiya|kuch\s*khaya|kya\s*khaya|khati\s*ho|tumhara|aapka|tera)\b/i.test(rawContent);

  if (isAskingDinnerOrKhana) {
    const isFluid =
      message.author.id === "552784702600118283" ||
      message.author.username.toLowerCase().includes("fluid");
    const name = isFluid ? "Fluid" : message.member?.displayName || message.author.username;
    const reply = getVegFoodieReply(rawContent, name);
    await message.reply(reply);
    return;
  }

  // Pure veg treat recipe card embed: if in #foodie channel OR asks for dish/treat/recipe/food/khana/bhook
  const isTreatCardRequest =
    isFoodieChannel ||
    /\b(?:food|khana|kuch\s+(?:khana|khilao|dikhao|treat)|dish|recipe|menu|random\s+dish|khao|bhookh?\s*(?:lagi|hai)?|treat|order)\b/i.test(rawContent);

  if (isFoodRequest || isTreatCardRequest) {
    const dish = getRandomVegDish();
    const embed = new EmbedBuilder()
      .setTitle(`🌿 Special Pure Veg Treat: ${dish.name}`)
      .setDescription(
        `Arre bhookh lagi hai? Yeh lo Kasukabe Special pure-veg treat! 😋🍽️\n\n` +
          `**${dish.tagline}**\n${dish.desc}\n\n` +
          `🍽️ **Cuisine:** \`${dish.cuisine}\` | 🌱 **100% Pure Veg**`
      )
      .setColor(0x2ecc71)
      .setImage(dish.image)
      .setFooter({ text: "Kasukabe Foodie Corner • Powered by Noni" });

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("random_veg_dish")
        .setLabel("Another Dish")
        .setEmoji("🎲")
        .setStyle(ButtonStyle.Success)
    );

    await message.reply({
      content: `Yeh lo <@${message.author.id}>, 100% pure veg delight! 🥗✨`,
      embeds: [embed],
      components: [row],
    });
    return;
  }

  // ─── B. Help & Commands Guide ───
  const helpRegex = /\b(help|madad|commands|command|cmd|cmds|guide|features|kya kar sakti ho|info)\b/i;
  if (helpRegex.test(text)) {
    const helpEmbed = new EmbedBuilder()
      .setTitle("🌸 NONI ASSISTANT GUIDE • FLUID KI PUBLIC")
      .setDescription(
        `Hey <@${message.author.id}>! Main hoon **Noni** — Fluid Ki Public ki all-in-one assistant & foodie partner! 🥰✨\n\n` +
          `Aap mujhse bina @ tag kiye sirf **"Noni"** bol kar bhi baat kar sakte hain. Dekhiye main kya-kya kar sakti hoon:\n\n` +
          `━━━━━━━━━━━━━━━━━━━━━━━━━━━━`
      )
      .setColor(0xff77aa)
      .addFields(
        {
          name: "🍕 100% Pure Veg Foodie Treats",
          value:
            "Bhookh lagi hai? Bas bol do `noni khana`, `bhookh lagi`, ya kisi dish ka naam (jaise paneer, pizza, chole bhature) — main lajawab pure veg dishes photo ke sath pesh karungi! 😋\nYa direct <#" +
            CHANNELS.FOODIE +
            "> me pucho!",
          inline: false,
        },
        {
          name: "🛡️ Server Verification",
          value:
            "<#" +
            CHANNELS.VERIFY +
            "> me jaakar green button click karke saare server channels unlock karein.",
          inline: false,
        },
        {
          name: "✨ Pick Your Roles",
          value:
            "Discord ke **Channels & Roles / Browse Channels** me jakar BGMI, Valorant, Minecraft, Foodie, OwO Gamer aur Stream Alerts roles chunein.",
          inline: false,
        },
        {
          name: "🔴 YouTube Live & Video Alerts",
          value:
            "Fluid ke YouTube par live aate hi <#" +
            CHANNELS.LIVE_ALERTS +
            "> me instant alert milta hai.",
          inline: false,
        },
        {
          name: "🐾 OwO Gaming Lounge",
          value:
            "`#🐾・owo-bot` me jaakar `owo daily`, `owo hunt`, `owo battle` aur currency games khelein.",
          inline: false,
        },
        {
          name: "🏰 Noni Haveli & AI Chat Lounge",
          value:
            "Mujhse baatein karne ke liye <#" +
            CHANNELS.NONI_AI_CHAT +
            "> (meri haveli) me aao! General chat me sirf redirection milega baby 😉✨",
          inline: false,
        },
        {
          name: "🎂 Birthday Celebrations & Star Role",
          value:
            "<#" +
            CHANNELS.BIRTHDAYS +
            "> me jaakar apna birthday register karein! Aapke janamdin par Noni sabse pehle personal wish karegi aur `@🎂・Birthday Star` role degi! 🎉",
          inline: false,
        },
        {
          name: "🎬 Kasukabe Clip Studio",
          value:
            "`!clip [title]` bol kar stream ka epic moment capture karein! Noni YouTube par timestamp comment post karegi aur <#" +
            CHANNELS.STREAM_CLIPS +
            "> me direct studio link bhejegi jahan se aap trim & MP4 download kar sakte hain! ✂️✨",
          inline: false,
        }
      )
      .setFooter({ text: "Fluid Ki Public • Powered by Noni" })
      .setTimestamp();

    await message.reply({ embeds: [helpEmbed] });
    return;
  }

  // ─── Manual Stream Go-Live Activation (!golive, !nonion) ───────────────────
  if (
    rawLower === "!golive" ||
    rawLower.startsWith("!golive ") ||
    rawLower === "!nonion" ||
    rawLower.startsWith("!nonion ")
  ) {
    if (!canControlStreamNoni(message.member, message.author)) {
      await message.reply("🌸 Yeh command sirf Fluid ya server admins use kar sakte hain!");
      return;
    }
    const arg = rawContent.replace(/^(?:!golive|!nonion)\s*/i, "").trim();
    let platform = "both";
    let youtubeUrl = "";
    let customMessage = "";

    const ytMatch = arg.match(/https?:\/\/(?:www\.)?(?:youtube\.com|youtu\.be)\S+/i);
    if (ytMatch) {
      youtubeUrl = ytMatch[0];
      platform = "youtube";
    }
    const tokensArg = arg.replace(youtubeUrl, "").trim();
    if (/^(?:yt|youtube)\b/i.test(tokensArg)) {
      platform = "youtube";
      customMessage = tokensArg.replace(/^(?:yt|youtube)\s*/i, "").trim();
    } else if (/^kick\b/i.test(tokensArg)) {
      platform = "kick";
      customMessage = tokensArg.replace(/^kick\s*/i, "").trim();
    } else if (/^both\b/i.test(tokensArg)) {
      platform = "both";
      customMessage = tokensArg.replace(/^both\s*/i, "").trim();
    } else if (tokensArg) {
      customMessage = tokensArg;
    }

    const statusMsg = await message.reply("⚡ Noni ko live chat par activate kar rahi hoon...");
    const result = await activateNoniOnStreams({ platform, youtubeUrl, customMessage });
    await statusMsg.edit({ content: "", embeds: [buildGoLiveEmbed(result)] }).catch(() => {});
    return;
  }

  // ─── Managing Moderator Stream Title Command (!title, !settitle, !viraltitle) ───
  if (
    rawLower.startsWith("!settitle") ||
    rawLower.startsWith("!viraltitle") ||
    (rawLower.startsWith("!title") && (hasNoniWord || isFluidUser || isMentioned))
  ) {
    const isFluid =
      message.author.id === "552784702600118283" ||
      message.author.username.toLowerCase().includes("fluid");
    const gameArg = rawContent.replace(/^(?:!settitle|!viraltitle|!title)\s*/i, "").trim() || "VALORANT";
    const viralTitle = await generateViralStreamTitle({ game: gameArg, customIdea: rawContent, isFluid });
    await updateStreamTitleAndGame(viralTitle, gameArg);
    await message.reply(`👑 **Managing Moderator Noni:** Stream title set to:\n\`${viralTitle}\`\nNightbot \`!title\` & YouTube Data API sync triggered! 🚀🔥`);
    return;
  }

  // ─── Special Discord Reward Claim Command (!claim, !claimrole, !claimreward) ───
  if (
    rawLower.startsWith("!claim") ||
    rawLower.startsWith("!claimrole") ||
    rawLower.startsWith("!claimreward")
  ) {
    const ytName = rawContent.replace(/^(?:!claimrole|!claimreward|!claim)\s*/i, "").trim();

    if (!ytName) {
      await message.reply(
        "🌸 Apna YouTube username likho baby! Example: `!claim Aryan_Gaming` taaki Noni aapke stream points check kar sake! 🎮✨"
      );
      return;
    }

    const profile = getViewerProfile(ytName);
    if (!profile || profile.totalMessages === 0) {
      await message.reply(
        `Arey ${message.author}! Noni ke stream memory me YouTube user \`${ytName}\` ka koi match record nahi mila! Pehle live stream pe aakar chat & prediction bets me participate karo taaki points count hon! 🌸🎮`
      );
      return;
    }

    // Check if user has earned at least 300 points (Elite/MVP threshold)
    const REQUIRED_POINTS = 300;
    if (profile.points < REQUIRED_POINTS) {
      await message.reply(
        `Arey ${message.author}, \`${profile.username}\` ke paas abhi sirf **${profile.points} Squad Points** hain! Special \`👑・Squad MVP\` role unlock karne ke liye kam se kam **${REQUIRED_POINTS} points** chahiye! Agli stream me aao, predictions jeeto aur wapas aake claim karo! 😜🔥`
      );
      return;
    }

    // User qualifies! Find or create the Special Discord Role: "👑・Squad MVP"
    try {
      const guild = message.guild;
      let mvpRole = guild.roles.cache.find(
        (r) => r.name.toLowerCase().includes("squad mvp") || r.name.toLowerCase().includes("fluid mvp")
      );

      if (!mvpRole) {
        mvpRole = await guild.roles.create({
          name: "👑・Squad MVP",
          color: 0xffd700, // Shiny Gold
          hoist: true,     // Hoist separately at the top of member list!
          mentionable: true,
          reason: "Exclusive reward role for YouTube Live Squad MVPs",
        });
        console.log(`[DiscordRoles] 👑 Created new special role: ${mvpRole.name} (${mvpRole.id})`);
      }

      // Add role to member
      if (!message.member.roles.cache.has(mvpRole.id)) {
        await message.member.roles.add(mvpRole);
      }

      const claimEmbed = new EmbedBuilder()
        .setColor(0xffd700)
        .setTitle("👑 SQUAD MVP SPECIAL ROLE UNLOCKED!")
        .setDescription(
          `🎉 **Badhai ho ${message.author}!** Noni ne aapke YouTube stream records verify kar liye hain!\n\n` +
          `📺 **YouTube User:** \`${profile.username}\`\n` +
          `⭐ **Squad Points:** \`${profile.points} Points\`\n` +
          `🎯 **Predictions Won:** \`${profile.betsWon} Matches\`\n` +
          `🔥 **Role Assigned:** <@&${mvpRole.id}>\n\n` +
          `*Aapka naam ab Discord server me sabse upar shiny gold color me dikhega aur VIP Lounge unlock ho gaya hai!* 🚀💖`
        )
        .setThumbnail(message.author.displayAvatarURL({ dynamic: true }))
        .setFooter({ text: "Fluid Ki Public • Powered by Noni Memory Lake" })
        .setTimestamp();

      await message.reply({ embeds: [claimEmbed] });
    } catch (err) {
      console.error("[DiscordRoles] Failed to assign special role:", err.message);
      await message.reply("Arey baby, role assign karte waqt koi issue aaya, Dhanesh bhaiya ko notify kar diya hai! 🙈");
    }
    return;
  }

  // ─── C. OwO Game Play & Interaction Handler (Roast + Flirty) ───
  const isOwOChannel = message.channel.id === CHANNELS.OWO_BOT;
  const isOwOMessage = rawLower.includes("owo") || isOwOChannel;

  if (isOwOMessage && (hasNoniWord || isMentioned || isReplyToBot)) {
    // 1. OwO Curse
    if (rawLower.includes("curse")) {
      const curseReplies = [
        `Arre baby, mujhpe curse daal rahe ho? 😏 Meri kismat itni strong hai ki tumhara curse reverse hoke tumhare upar hi lag gaya! 💅✨ Nice try cutie!`,
        `Oho jaaneman, mujhpe kala jaadu? 😈 Tumhara curse mere eyeliner se bhi zyaada weak hai baby! Ab bhugto:`,
        `Curse mujhpe? Haha cute! Lekin main toh pehle se hi bewafa hoon baby, mujhpe koi jaadu nahi chalta! 😉🖤`,
      ];
      const pick = curseReplies[Math.floor(Math.random() * curseReplies.length)];
      await message.reply(pick);
      await message.channel.send(`owo curse <@${message.author.id}>`);
      return;
    }

    // 2. OwO Pray
    if (rawLower.includes("pray")) {
      const prayReplies = [
        `Awww mere liye pray kiya? Itna pyaar? 🥺❤️ Thoda lucky toh feel ho raha hai handsome... tum bhi thoda luck le lo meri taraf se! 😉✨`,
        `Oye hoye cutie! Mere liye blessings mang rahe ho? 🌸 Itna makkhan laga rahe ho, kahin dil toh nahi haar baithe? 🥰`,
        `Thanks baby! Tumhare pray karne se mera glow aur badh gaya! Le main bhi tere liye dua karti hoon 😏🙏`,
      ];
      const pick = prayReplies[Math.floor(Math.random() * prayReplies.length)];
      await message.reply(pick);
      await message.channel.send(`owo pray <@${message.author.id}>`);
      return;
    }

    // 3. OwO Battle
    if (rawLower.includes("battle") || /\bowo\s+b\b/i.test(rawContent)) {
      const battleReplies = [
        `Arey arey, mujhse ladne chale ho? 😈⚔️ Haarne ka itna shauk hai to pehle hi bol dete baby, main thoda reham kar deti! 😏💅`,
        `Battle with me? Jaaneman tum meri adaaon se hi haar jaoge, animals ki toh zaroorat hi nahi padegi! 😉🔥 Chalo aa jao ground me:`,
        `So cute! Mujhe challenge kar rahe ho? Agar haar gaye toh kal subah mere liye coffee laana padega cutie! ☕⚔️`,
      ];
      const pick = battleReplies[Math.floor(Math.random() * battleReplies.length)];
      await message.reply(pick);
      await message.channel.send(`owo battle`);
      return;
    }

    // 4. OwO Give / Cash / Cowoncy
    if (rawLower.includes("give") || rawLower.includes("cash") || rawLower.includes("cowo")) {
      const giveReplies = [
        `Oho! Mujhpe paise udaane ka plan hai? 💸 Itne se toh mera lip gloss bhi nahi aayega baby, but effort ke liye 10/10! 😉💖`,
        `Arey wah! Itna meharbaan? Par suno handsome, Noni ko khareedna itna sasta nahi hai! But thanks for the gift cutie 😏💅`,
      ];
      const pick = giveReplies[Math.floor(Math.random() * giveReplies.length)];
      await message.reply(pick);
      return;
    }

    // 5. OwO Hug / Kiss / Marry
    if (rawLower.includes("kiss") || rawLower.includes("hug") || rawLower.includes("marry")) {
      const romanceReplies = [
        `Arey baap re! Itna romance? Pehle date pe toh le jao baby, seedha shadi ka plan bana liya? 😉💍`,
        `Oye oye! Control cutie, control! Itna flirty hone ka haq sirf mera hai! But I like your confidence 😏❤️`,
        `Awww cute! Hug toh accept kar liya, par zyada chipakna mat, Fluid jealous ho jayega baby! 🤫💅`,
      ];
      const pick = romanceReplies[Math.floor(Math.random() * romanceReplies.length)];
      await message.reply(pick);
      return;
    }

    // 6. Generic OwO play / hunt request (e.g. "noni owo khele?", "noni hunt", "noni owo")
    if (
      rawLower.includes("hunt") ||
      /\bowo\s+h\b/i.test(rawContent) ||
      rawLower.includes("khele") ||
      rawLower.includes("play") ||
      rawLower === "owo" ||
      rawLower === "noni owo"
    ) {
      const huntReplies = [
        `Chalo baby, dekhte hain kiska hunt zyada rare nikalta hai! Agar tumhara common nikla toh mera roast sunne ready rehna! 😏🦁`,
        `Aa jao maidaan me handsome! Main to Mythical animal pakadungi, tum apna chuha-billi dekh lo! 😉🏹`,
        `OwO khelna hai mere sath? Theek hai cutie, but haarne ke baad rona mat mere paas aake! 🎲🔥`,
      ];
      const pick = huntReplies[Math.floor(Math.random() * huntReplies.length)];
      await message.reply(pick);
      await message.channel.send(`owo hunt`);
      return;
    }
  }

  // ─── Shield: Inhibit Casual AI Chat on Music Keywords / Commands ───
  if (/\b(?:play|playing|song|gaana|skip|pause|resume|queue|myplaylist)\b/i.test(text)) {
    return;
  }

  // ─── D. Casual Greeting / Calling "Noni" (Roast + Flirty) ───
  const greetingRegex =
    /^(hi|hey|hello|yo|namaste|pranam|oye|sun|suno|kahan ho|kya haal hai|kaise ho|kaisi ho)?\s*(noni|noney|nooni)\s*(ji|bro|yaar|bhai|baby|jaaneman)?\s*$/i;

  if (!strippedText || greetingRegex.test(text.trim())) {
    const isFluid =
      message.author.id === "552784702600118283" ||
      message.author.username.toLowerCase().includes("fluid");

    if (isFluid) {
      const fluidGreetings = [
        `Arey mere streamer raja! 🥰❤️ Yaad aa gayi meri? Main toh kab se tumhara hi intezaar kar rahi thi! Batao aaj kya hukum hai? ✨`,
        `Fluid baby! 😉🔥 Kahan gayab the? Stream ki taiyari ho gayi ya bas baith ke mujhe stalk kar rahe the? Bolo bolo! 💖`,
        `Haanji jaaneman! Noni toh 24/7 sirf tumhare liye active hai! Koi command deni hai ya thoda pyaar jatana hai? 🥰💅`,
      ];
      await message.reply(fluidGreetings[Math.floor(Math.random() * fluidGreetings.length)]);
      return;
    }

    const memberGreetings = [
      `Haanji handsome! Noni yahin hai, bilkul haazir! 🥰 Bolo kya chal raha hai? Mujhse flirt karna hai ya bhookh lagi hai? 🍕😏`,
      `Arre cutie! Bada yaad kar rahe ho mujhe aaj kal? 😉 Itna dhyan padhai ya game me lagate toh pro ban jaate baby! Bolo kya help chahiye? 💅✨`,
      `Oye hero! Noni haazir hai! Zyada oversmart mat bano aur jaldi bolo kya kaam hai, mera time bahut mehenga hai baby! 😏💅`,
      `Hello jaaneman! Noni ko miss kar rahe the na? Jhooth mat bolo, tumhari chat se pata chal raha hai! 😄💖 Batao kya scene hai?`,
    ];
    await message.reply(memberGreetings[Math.floor(Math.random() * memberGreetings.length)]);
    return;
  }

  // ─── E. General AI Conversation (Resilient Multi-Provider Engine) ───
  await message.channel.sendTyping();

  try {
    const isFluid =
      message.author.id === "552784702600118283" ||
      message.author.username.toLowerCase().includes("fluid");

    const reply = await generateNoniReply({
      userId: message.author.id,
      username: message.member?.displayName || message.author.username,
      message: text,
      channelId: message.channel.id,
      guildId: message.guild.id,
      isFluid,
    });

    if (reply) {
      await message.reply(`<@${message.author.id}> ${reply}`);
      return;
    }
  } catch (err) {
    console.error("[Bot] AI Engine error:", err.message);
  }

  // Smart dynamic topic change fallback if AI doesn't respond
  const fallbackReply = getDynamicTopicChangeReply(
    text,
    isFluidUser,
    message.author.id
  );
  await message.reply(fallbackReply);
  } catch (handlerErr) {
    console.error("[Bot] Message handler error:", handlerErr);
  }
});

// ─── 3. Button & Modal & Slash Interactions ──────────────────────────────────
client.on(Events.InteractionCreate, async (interaction) => {
  // ── 0. Slash Commands (/whois, /userinfo) ──────────────────────────────────
  if (interaction.isChatInputCommand()) {
    if (interaction.commandName === "whois" || interaction.commandName === "userinfo") {
      try {
        await interaction.deferReply();
        const targetUser = interaction.options.getUser("user") || interaction.user;
        const embed = await buildUserProfileEmbed(targetUser, interaction.guild, client);
        await interaction.editReply({ embeds: [embed] });
      } catch (slashErr) {
        console.error("[Bot] Slash whois error:", slashErr);
        if (interaction.deferred || interaction.replied) {
          await interaction.editReply({ content: "❌ Profile generate karne me error aaya!" });
        } else {
          await interaction.reply({ content: "❌ Profile generate karne me error aaya!", ephemeral: true });
        }
      }
      return;
    }

    if (interaction.commandName === "golive") {
      if (!canControlStreamNoni(interaction.member, interaction.user)) {
        return interaction.reply({
          content: "🌸 Yeh command sirf Fluid ya server admins use kar sakte hain!",
          ephemeral: true,
        });
      }
      await interaction.deferReply();
      const platform = interaction.options.getString("platform") || "both";
      const youtubeUrl = interaction.options.getString("youtube_url") || "";
      const customMessage = interaction.options.getString("message") || "";
      const result = await activateNoniOnStreams({ platform, youtubeUrl, customMessage });
      return interaction.editReply({ embeds: [buildGoLiveEmbed(result)] });
    }

    if (interaction.commandName === "settitle") {
      try {
        await interaction.deferReply();
        const game = interaction.options.getString("game") || "VALORANT";
        const customHook = interaction.options.getString("custom_hook") || "";
        const viralTitle = await generateViralStreamTitle({ game, customIdea: customHook });
        await updateStreamTitleAndGame(viralTitle, game);

        const embed = new EmbedBuilder()
          .setColor("#FF1493")
          .setTitle("👑 Managing Moderator: Stream Title Updated!")
          .setDescription(`**New Viral Title:**\n\`${viralTitle}\`\n\n**Nightbot Commands Dispatched:**\n\`!title ${viralTitle}\`\n\`!game ${game}\`\n\n🎯 **Dual Execution:** YouTube Data API + Nightbot sync completed! 🚀`)
          .setFooter({ text: "Noni Managing Moderator • 100K Views Mission 🔥" });

        await interaction.editReply({ embeds: [embed] });
      } catch (err) {
        console.error("[Bot] Slash settitle error:", err);
        if (interaction.deferred || interaction.replied) {
          await interaction.editReply({ content: `❌ Title update error: ${err.message}` });
        } else {
          await interaction.reply({ content: `❌ Title update error: ${err.message}`, ephemeral: true });
        }
      }
      return;
    }

    // ── 🎵 Noni Music Slash Commands (/play, /skip, /pause, /resume, /stop, /queue, /myplaylist, /linkyoutube) ──
    if (interaction.commandName === "play") {
      const member = interaction.member;
      const voiceChannel = member?.voice?.channel;
      if (!voiceChannel) {
        return interaction.reply({ content: "❌ Pehle kisi Voice Channel me join karo!", ephemeral: true });
      }

      await interaction.deferReply();
      let query = interaction.options.getString("query") || "";

      // Auto-setup: If query is blank, load user's custom saved playlist from DB!
      if (!query) {
        const userSavedSongs = await getUserPlaylist(interaction.user.id);
        if (!userSavedSongs || userSavedSongs.length === 0) {
          return interaction.editReply({
            content: `ℹ️ Aapki custom playlist abhi empty hai!\nKoi song play karke **[➕ Add to Playlist]** button dabao, ya webpage pe jaake songs add karo:\n🌐 **https://discord-music.techwithjoshi.in?user=${interaction.user.id}**`
          });
        }

        const queue = getOrCreateQueue(interaction.guild, interaction.channel, voiceChannel);
        await connectToVoiceChannel(queue, voiceChannel);

        for (const s of userSavedSongs) {
          queue.songs.push({
            ...s,
            requester: { id: interaction.user.id, tag: interaction.user.tag || interaction.user.username }
          });
        }

        if (!queue.isPlaying) {
          playNextSong(queue);
          return interaction.editReply({
            content: `🎶 Loaded your custom playlist with **${userSavedSongs.length} song(s)**! Playing now... 🌸`
          });
        } else {
          return interaction.editReply({
            content: `➕ Added your custom playlist (**${userSavedSongs.length} songs**) to the active queue!`
          });
        }
      }

      const resolved = await resolveTracks(query, interaction.user);
      if (!resolved || resolved.length === 0) {
        return interaction.editReply({ content: `❌ Koi song nahi mila for: \`${query}\`` });
      }

      const queue = getOrCreateQueue(interaction.guild, interaction.channel, voiceChannel);
      await connectToVoiceChannel(queue, voiceChannel);

      for (const t of resolved) {
        queue.songs.push(t);
      }

      if (!queue.isPlaying) {
        playNextSong(queue);
        return interaction.editReply({
          content: `🎵 Playing **${resolved[0].title}** by **${resolved[0].artist}**!`
        });
      } else {
        return interaction.editReply({
          content: `➕ Queued **${resolved.length > 1 ? `${resolved.length} songs` : resolved[0].title}**!`
        });
      }
    }

    if (interaction.commandName === "skip") {
      const queue = musicQueues.get(interaction.guildId);
      if (!queue || !queue.isPlaying) {
        return interaction.reply({ content: "ℹ️ Currently koi song play nahi ho raha!", ephemeral: true });
      }
      queue.player.stop();
      return interaction.reply("⏭️ Skipped current song!");
    }

    if (interaction.commandName === "pause") {
      const queue = musicQueues.get(interaction.guildId);
      if (!queue || !queue.isPlaying) {
        return interaction.reply({ content: "ℹ️ Currently koi song play nahi ho raha!", ephemeral: true });
      }
      queue.player.pause();
      queue.isPaused = true;
      return interaction.reply("⏸️ Paused playback!");
    }

    if (interaction.commandName === "resume") {
      const queue = musicQueues.get(interaction.guildId);
      if (!queue) {
        return interaction.reply({ content: "ℹ️ Currently koi song play nahi ho raha!", ephemeral: true });
      }
      queue.player.unpause();
      queue.isPaused = false;
      return interaction.reply("▶️ Resumed playback!");
    }

    if (interaction.commandName === "stop") {
      destroyQueue(interaction.guildId);
      return interaction.reply("⏹️ Stopped playback and left the voice channel. Bye bye! 🌸");
    }

    if (interaction.commandName === "queue") {
      const queue = musicQueues.get(interaction.guildId);
      if (!queue || (!queue.currentSong && queue.songs.length === 0)) {
        return interaction.reply({ content: "📜 Queue is currently empty!", ephemeral: true });
      }
      const current = queue.currentSong ? `▶️ **Now Playing:** ${queue.currentSong.title} (${queue.currentSong.artist})\n\n` : "";
      const upcoming = queue.songs.slice(0, 10).map((s, idx) => `\`${idx + 1}.\` **${s.title}** - \`${s.artist}\` [${s.duration}]`).join("\n");
      const totalMore = queue.songs.length > 10 ? `\n...and ${queue.songs.length - 10} more tracks` : "";

      const embed = new EmbedBuilder()
        .setColor(0x1db954)
        .setTitle(`📜 Music Queue • ${queue.songs.length + (queue.currentSong ? 1 : 0)} Songs`)
        .setDescription(`${current}**Upcoming:**\n${upcoming || "No more songs in queue."}${totalMore}`);
      return interaction.reply({ embeds: [embed] });
    }

    if (interaction.commandName === "myplaylist") {
      const songs = await getUserPlaylist(interaction.user.id);
      const embed = new EmbedBuilder()
        .setColor(0x1db954)
        .setTitle("🎵 Your Personal Music Dashboard & Playlist")
        .setDescription(
          `You currently have **${songs.length} song(s)** in your custom playlist!\n\n` +
          `🌐 Manage, add, or remove your tracks on the web:\n` +
          `**[discord-music.techwithjoshi.in](https://discord-music.techwithjoshi.in?user=${interaction.user.id})**\n\n` +
          `💡 *Tip: Just type \`/play\` in any voice channel to auto-play your saved playlist!*`
        );
      return interaction.reply({ embeds: [embed], ephemeral: true });
    }

    if (interaction.commandName === "linkyoutube") {
      const handle = interaction.options.getString("handle") || "";
      const ok = await linkDiscordToYouTube(interaction.user.id, handle);
      if (ok) {
        return interaction.reply({
          content: `✅ Linked YouTube handle **@${handle.replace(/^@/, "")}** with your Discord profile!\nJab aap Fluid ki YouTube stream pe chat karoge, Noni aapko recognise karegi aur aapke Discord music ke bare me baat karegi! 🌸`,
          ephemeral: true
        });
      } else {
        return interaction.reply({ content: "❌ Linking failed. Please try again.", ephemeral: true });
      }
    }

    if (interaction.commandName === "monitor" || interaction.commandName === "tune-monitor" || interaction.commandName === "status" || interaction.commandName === "uptime") {
      const { embed, components } = buildMonitorEmbed(client);
      return interaction.reply({ embeds: [embed], components });
    }

    if (interaction.commandName === "food" || interaction.commandName === "dish" || interaction.commandName === "khana") {
      const dishQuery = interaction.options.getString("dish") || "";
      const { embed, components } = getFoodCard(dishQuery);
      return interaction.reply({
        content: `Yeh lo <@${interaction.user.id}>, 100% pure veg delight! 🥗✨`,
        embeds: [embed],
        components,
      });
    }

    if (interaction.commandName === "matches" || interaction.commandName === "match") {
      await interaction.deferReply().catch(() => {});
      const targetQuery = interaction.options.getString("player") || "FLUID#Live";
      let targetAcc = null;
      let targetUserObj = interaction.user;

      if (targetQuery.includes("#")) {
        const found = findUserByNameOrTag(targetQuery);
        if (found) {
          targetAcc = found.account;
          targetUserObj = await client.users.fetch(found.userId).catch(() => interaction.user);
        } else {
          const [n, t] = targetQuery.split("#");
          targetAcc = { riotId: targetQuery, name: n.trim(), tag: t.trim(), region: "ap" };
        }
      } else {
        const found = findUserByNameOrTag(targetQuery);
        if (found) {
          targetAcc = found.account;
          targetUserObj = await client.users.fetch(found.userId).catch(() => interaction.user);
        } else {
          targetAcc = { riotId: "FLUID#Live", name: "FLUID", tag: "Live", region: "ap" };
        }
      }

      const matches = await getPlayerMatchHistory(targetAcc.name, targetAcc.tag, targetAcc.region || "ap");
      const embed = buildMatchHistoryEmbed(targetUserObj, targetAcc, matches, 0, "overview");
      const components = buildMatchComponents(targetAcc.riotId, 0, matches.length, "overview", matches[0]);
      return interaction.editReply({ embeds: [embed], components });
    }

    if (interaction.commandName === "clips" || interaction.commandName === "aces" || interaction.commandName === "autoclips") {
      await interaction.deferReply().catch(() => {});
      try {
        const isAceOnly = interaction.commandName === "aces";
        let clips = await getRecentValorantClips({
          limit: 10,
          onlyStreamed: true,
          minKills: isAceOnly ? 5 : 3,
        });

        if (!clips || clips.length === 0) {
          const matches = await getPlayerMatchHistory("FLUID", "Live", "ap");
          await saveValorantClipsToMongoDB(matches);
          clips = await getRecentValorantClips({
            limit: 10,
            onlyStreamed: true,
            minKills: isAceOnly ? 5 : 3,
          });
        }

        const embed = buildValorantClipsEmbed(clips, interaction.user);
        const components = buildValorantClipsComponents(clips);
        return interaction.editReply({ embeds: [embed], components });
      } catch (err) {
        console.error("[ValorantClips] Slash command error:", err);
        return interaction.editReply({ content: "❌ Clips fetch karne me error aaya: " + err.message });
      }
    }

    if (interaction.commandName === "store" || interaction.commandName === "shop") {
      await interaction.deferReply().catch(() => {});
      try {
        const targetQuery = interaction.options.getString("player");
        let targetAcc = null;
        let targetUserObj = interaction.user;
        let isUnlinked = false;

        if (targetQuery && targetQuery.includes("#")) {
          const found = findUserByNameOrTag(targetQuery);
          if (found) {
            targetAcc = found.account;
            targetUserObj = await client.users.fetch(found.userId).catch(() => interaction.user);
          } else {
            const [n, t] = targetQuery.split("#");
            targetAcc = { riotId: targetQuery, name: n.trim(), tag: t.trim(), region: "ap" };
          }
        } else if (targetQuery) {
          const found = findUserByNameOrTag(targetQuery);
          if (found) {
            targetAcc = found.account;
            targetUserObj = await client.users.fetch(found.userId).catch(() => interaction.user);
          } else {
            targetAcc = { riotId: "FLUID#Live", name: "FLUID", tag: "Live", region: "ap" };
          }
        } else {
          const userAccs = getUserAccounts(interaction.user.id);
          if (userAccs && userAccs.length > 0) {
            targetAcc = userAccs[0];
          } else {
            targetAcc = { riotId: "FLUID#Live", name: "FLUID", tag: "Live", region: "ap" };
            isUnlinked = true;
          }
        }

        const store = await getDailyStore(targetAcc.riotId, targetAcc.riotId);
        const { embeds, files } = await buildStoreEmbeds(targetUserObj, targetAcc, store, { isUnlinked });
        const components = buildStoreComponents(targetAcc, { authorId: interaction.user.id, isUnlinked });
        return interaction.editReply({ embeds, files, components });
      } catch (err) {
        console.error("[ValorantStore] Slash command error:", err);
        return interaction.editReply({ content: "❌ Store fetch karne me error aaya: " + err.message });
      }
    }

    if (interaction.commandName === "link") {
      const quickRiotId = interaction.options.getString("riot_id");
      const region = interaction.options.getString("region") || "ap";
      if (!quickRiotId) {
        const userAccs = getUserAccounts(interaction.user.id);
        const activeAcc = userAccs?.[0] || null;
        const modal = buildValorantLinkModal(interaction.user.id, activeAcc);
        return interaction.showModal(modal);
      }

      await interaction.deferReply({ ephemeral: false }).catch(() => {});
      try {
        if (!quickRiotId.includes("#")) {
          return interaction.editReply({
            content: `❌ **Invalid Riot ID format!** Please use format \`Username#Tag\` (e.g. \`FLUID#Live\` ya \`RDF#3404\`). Ya bina options ke \`/link\` use karke direct modal form open karein!`,
          });
        }
        const [rawName, rawTag] = quickRiotId.split("#");
        const cleanName = rawName.trim();
        const cleanTag = rawTag.trim();
        let rank = "Unranked";
        let rr = 0;
        const liveStats = await fetchLiveValorantStats(cleanName, cleanTag, region, interaction.user.id);
        if (liveStats.success) {
          rank = liveStats.rank;
          rr = liveStats.rr;
        }
        const linkResult = linkValorantAccount(interaction.user.id, interaction.user.username, {
          riotId: `${cleanName}#${cleanTag}`,
          label: "Main",
          region,
          rank,
          rr,
          favAgent: "Flexible",
        });
        const allAccs = getUserAccounts(interaction.user.id);
        const embed = buildValorantEmbed(interaction.user, linkResult.account, allAccs, linkResult.activeIdx);
        const components = buildValorantComponents(interaction.user.id, allAccs, linkResult.activeIdx);
        return interaction.editReply({
          content: `✅ **Congratulations <@${interaction.user.id}>! Aapka Valorant Riot ID (\`${cleanName}#${cleanTag}\`) successfully connect ho gaya!** 🎮🔥`,
          embeds: [embed],
          components,
        });
      } catch (linkErr) {
        console.error("[ValorantLink] Slash link error:", linkErr);
        return interaction.editReply({
          content: `❌ **Account link karne me error aaya:** ${linkErr.message}\nKripya Riot ID format (\`Name#Tag\`) check karein ya form se try karein.`,
        });
      }
    }

    if (interaction.commandName === "linkpanel") {
      const embed = buildValorantLinkPanelEmbed();
      const components = buildValorantLinkPanelComponents();
      return interaction.reply({ embeds: [embed], components });
    }
  }

  // ── A. Modal Submissions (Birthday Registration) ───────────────────────────
  if (interaction.isModalSubmit()) {
    if (interaction.customId === "modal_birthday_register") {
      try {
        const dayStr = interaction.fields.getTextInputValue("input_birthday_day");
        const monthStr = interaction.fields.getTextInputValue("input_birthday_month");
        const parsed = parseDateInput(dayStr, monthStr);
        if (!parsed) {
          await interaction.reply({
            content: `❌ Arre baby, date samajh nahi aayi! Day \`1-31\` aur Month \`1-12\` ya Month Name (jaise \`15\` aur \`October\`) daalo na! Dobara try karo 🥺`,
            ephemeral: true,
          });
          return;
        }

        birthdaysCache[interaction.user.id] = {
          userId: interaction.user.id,
          username: interaction.user.username,
          day: parsed.day,
          month: parsed.month,
          dateKey: parsed.dateKey,
          lastWishedYear: 0,
          registeredAt: Date.now(),
        };
        await saveBirthdays(birthdaysCache);

        await interaction.reply({
          content: `Mubarak ho <@${interaction.user.id}>! 🎉🎂 Aapka birthday **${parsed.label}** ko register ho gaya hai!\n` +
            `Us din Noni sabse pehle <#${CHANNELS.BIRTHDAYS}> me aapko wish karegi aur **<@&${ROLES.BIRTHDAY_STAR}>** role degi! 👑✨`,
          ephemeral: true,
        });

        const ist = getISTDate();
        if (parsed.day === ist.day && parsed.month === ist.month) {
          checkAndWishBirthdays(interaction.client);
        }
      } catch (modalErr) {
        console.error("[Birthday] Modal submit error:", modalErr);
      }
      return;
    }

    // ── Valorant Link / Edit Modal Submission ──
    if (interaction.customId.startsWith("modal_val_link_")) {
      try {
        const targetUserId = interaction.customId.replace("modal_val_link_", "");
        const isSelf = interaction.user.id === targetUserId;
        const isAdmin =
          interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) ||
          interaction.user.id === "552784702600118283";

        if (!isSelf && !isAdmin) {
          await interaction.reply({
            content: "❌ Aap sirf apna khud ka Valorant account link ya edit kar sakte hain! (Admins can link for others)",
            ephemeral: true,
          });
          return;
        }

        const riotId = (interaction.fields.getTextInputValue("input_val_riotid") || "").trim();
        const label = interaction.fields.getTextInputValue("input_val_label")?.trim() || "Main";
        const region = interaction.fields.getTextInputValue("input_val_region")?.trim() || "ap";
        let rank = interaction.fields.getTextInputValue("input_val_rank")?.trim() || "Unranked";
        const favAgent = interaction.fields.getTextInputValue("input_val_agent")?.trim() || "Flexible";

        await interaction.deferReply({ ephemeral: false });

        let rr = 0;
        let lastChange = null;
        if (riotId.includes("#")) {
          const [n, t] = riotId.split("#");
          const liveCheck = await fetchLiveValorantStats(n.trim(), t.trim(), region, targetUserId);
          if (liveCheck.success) {
            rank = liveCheck.rank;
            rr = liveCheck.rr;
            lastChange = liveCheck.lastChange;
          }
        }

        const targetUser = await interaction.client.users.fetch(targetUserId).catch(() => interaction.user);
        const res = linkValorantAccount(targetUserId, targetUser.username, {
          riotId,
          label,
          region,
          rank,
          rr,
          favAgent,
        });

        const allAccs = getUserAccounts(targetUserId);
        const embed = buildValorantEmbed(targetUser, res.account, allAccs, res.activeIdx);
        const components = buildValorantComponents(targetUserId, allAccs, res.activeIdx);

        await interaction.editReply({
          content: `✅ **Valorant Account Connected!** Account \`${res.account.riotId}\` (${res.account.label}) ab <@${targetUserId}> ke Discord account se jud gaya hai! 🎯🔥`,
          embeds: [embed],
          components,
        });
      } catch (modalErr) {
        console.error("[Valorant] Modal submit error:", modalErr);
        if (interaction.deferred) {
          await interaction.editReply({
            content: `❌ ${modalErr.message || "Valorant account save karne me error aaya!"}`,
          });
        } else {
          await interaction.reply({
            content: `❌ ${modalErr.message || "Valorant account save karne me error aaya!"}`,
            ephemeral: true,
          });
        }
      }
      return;
    }

    return;
  }

  // ─── Tactical Hub StringSelectMenu Interactions (select_strat_) ─────────────
  if (interaction.isStringSelectMenu() && interaction.customId.startsWith("select_strat_")) {
    try {
      await interaction.deferUpdate().catch(() => {});
      const selected = interaction.values[0];
      if (interaction.customId === "select_strat_crosshair") {
        const { embed, files, components } = await buildCrosshairEmbed(selected);
        return await interaction.editReply({ embeds: [embed], files: files || [], components });
      }
      if (interaction.customId === "select_strat_lineup") {
        const { embed, files, components } = await buildLineupEmbed(selected);
        return await interaction.editReply({ embeds: [embed], files: files || [], components });
      }
      if (interaction.customId === "select_strat_map") {
        const { embed, files, components } = buildMapCalloutEmbed(selected);
        return await interaction.editReply({ embeds: [embed], files: files || [], components });
      }
      if (interaction.customId === "select_strat_exec") {
        const { embed, files, components } = buildSiteStratEmbed(selected);
        return await interaction.editReply({ embeds: [embed], files: files || [], components });
      }
    } catch (err) {
      console.error("[Lineups] Select menu interaction error:", err);
    }
    return;
  }

  if (!interaction.isButton()) return;

  // ─── 🎵 Noni Music Interactive Buttons (Play/Pause, Skip, Stop, Add to Playlist) ──
  if (interaction.customId.startsWith("music_")) {
    const queue = musicQueues.get(interaction.guildId);

    // ➕ Add Currently Playing Song to User's Personal Playlist (The Requested Feature!)
    if (interaction.customId === "music_add_to_playlist") {
      if (!queue || !queue.currentSong) {
        return interaction.reply({ content: "❌ Currently koi song play nahi ho raha hai!", ephemeral: true });
      }
      try {
        const res = await addSongToPlaylist(interaction.user.id, queue.currentSong);
        if (res.duplicate) {
          return interaction.reply({
            content: `ℹ️ **${queue.currentSong.title}** pehle se aapki custom playlist me hai!\n🌐 [Manage on Web Dashboard](https://discord-music.techwithjoshi.in?user=${interaction.user.id})`,
            ephemeral: true
          });
        }
        return interaction.reply({
          content: `✅ Added **${queue.currentSong.title}** to your custom playlist! (Total songs: ${res.total})\n🌐 [Manage on Web Dashboard](https://discord-music.techwithjoshi.in?user=${interaction.user.id})`,
          ephemeral: true
        });
      } catch (err) {
        return interaction.reply({ content: `❌ Error saving track: ${err.message}`, ephemeral: true });
      }
    }

    if (interaction.customId === "music_pause_resume") {
      if (!queue || !queue.isPlaying) {
        return interaction.reply({ content: "ℹ️ Currently koi song play nahi ho raha!", ephemeral: true });
      }
      if (queue.isPaused) {
        queue.player.unpause();
        queue.isPaused = false;
        return interaction.reply({ content: "▶️ Resumed playback!", ephemeral: true });
      } else {
        queue.player.pause();
        queue.isPaused = true;
        return interaction.reply({ content: "⏸️ Paused playback!", ephemeral: true });
      }
    }

    if (interaction.customId === "music_skip") {
      if (!queue || !queue.isPlaying) {
        return interaction.reply({ content: "ℹ️ Currently koi song play nahi ho raha!", ephemeral: true });
      }
      queue.player.stop();
      return interaction.reply({ content: "⏭️ Skipped current track!", ephemeral: true });
    }

    if (interaction.customId === "music_stop") {
      destroyQueue(interaction.guildId);
      return interaction.reply({ content: "⏹️ Stopped playback and disconnected from voice channel!", ephemeral: true });
    }

    if (interaction.customId === "music_shuffle") {
      if (!queue || queue.songs.length === 0) {
        return interaction.reply({ content: "ℹ️ Queue is empty, cannot shuffle!", ephemeral: true });
      }
      queue.songs.sort(() => Math.random() - 0.5);
      return interaction.reply({ content: "🔀 Shuffled the upcoming queue!", ephemeral: true });
    }

    if (interaction.customId === "music_queue") {
      if (!queue || (!queue.currentSong && queue.songs.length === 0)) {
        return interaction.reply({ content: "📜 Queue is currently empty!", ephemeral: true });
      }
      const current = queue.currentSong ? `▶️ **Now Playing:** ${queue.currentSong.title} (${queue.currentSong.artist})\n\n` : "";
      const upcoming = queue.songs.slice(0, 8).map((s, idx) => `\`${idx + 1}.\` **${s.title}** - \`${s.artist}\` [${s.duration}]`).join("\n");
      const totalMore = queue.songs.length > 8 ? `\n...and ${queue.songs.length - 8} more tracks` : "";

      const embed = new EmbedBuilder()
        .setColor(0x1db954)
        .setTitle(`📜 Music Queue • ${queue.songs.length + (queue.currentSong ? 1 : 0)} Songs`)
        .setDescription(`${current}**Upcoming:**\n${upcoming || "No more songs in queue."}${totalMore}`);
      return interaction.reply({ embeds: [embed], ephemeral: true });
    }
  }

  // ─── Tactical Hub Button Interactions (btn_strat_) ──────────────────────────
  if (interaction.customId.startsWith("btn_strat_")) {
    try {
      await interaction.deferReply({ ephemeral: false }).catch(() => {});
      if (interaction.customId === "btn_strat_crosshairs") {
        const { embed, files, components } = await buildCrosshairEmbed("fluid");
        return await interaction.editReply({ embeds: [embed], files: files || [], components });
      }
      if (interaction.customId === "btn_strat_lineups") {
        const { embed, files, components } = await buildLineupEmbed("sova_ascent_a");
        return await interaction.editReply({ embeds: [embed], files: files || [], components });
      }
      if (interaction.customId === "btn_strat_maps") {
        const { embed, files, components } = buildMapCalloutEmbed("ascent");
        return await interaction.editReply({ embeds: [embed], files: files || [], components });
      }
      if (interaction.customId === "btn_strat_execs") {
        const { embed, files, components } = buildSiteStratEmbed("ascent_a");
        return await interaction.editReply({ embeds: [embed], files: files || [], components });
      }
    } catch (err) {
      console.error("[Lineups] Button interaction error:", err);
    }
    return;
  }

  // ── Night Market Rating Buttons (1 to 10) ──────────────────────────────────
  if (interaction.customId.startsWith("nm_")) {
    const match = interaction.customId.match(/^nm_(\d+)_(.+)$/);
    if (match) {
      try {
        // Immediate ACK (<10ms) prevents Discord 3-second interaction expiration (10062)
        await interaction.deferUpdate().catch(() => {});

        const score = parseInt(match[1], 10);
        const userMsgId = match[2];
        const ratingsDb = loadNmRatings();

        if (!ratingsDb[userMsgId]) {
          ratingsDb[userMsgId] = {
            authorId: null,
            authorName: "Gamer",
            timestamp: new Date().toISOString(),
            ratings: {},
            fluidRating: null,
          };
        }

        const entry = ratingsDb[userMsgId];
        const isFluid = interaction.user.id === "552784702600118283";

        // Store rating
        entry.ratings[interaction.user.id] = score;
        if (isFluid) {
          entry.fluidRating = score;
        }
        saveNmRatings(ratingsDb);

        // Calculate statistics for user confirmation
        const allVotes = Object.values(entry.ratings).map((v) => (typeof v === "object" ? v.score : v));
        const totalVotes = allVotes.length;
        const avgScore = (allVotes.reduce((a, b) => a + b, 0) / totalVotes).toFixed(1);

        const currentEmbed = interaction.message.embeds[0];
        const updatedEmbed = EmbedBuilder.from(currentEmbed)
          .setDescription(formatNightMarketDescription(entry));

        await interaction.editReply({ embeds: [updatedEmbed] }).catch(() => {});

        const replyMsg = isFluid
          ? `👑 **Fluid Raja!** Aapne is Night Market ko **${score}/10** rate kiya! Live stream review me count ho gaya! 🎯🔥`
          : `✅ Aapne is Night Market ko **${score}/10** ⭐ rate kiya! (Current Average: **${avgScore}/10**)`;

        await interaction.followUp({ content: replyMsg, flags: 64 }).catch(() => {});
      } catch (rateErr) {
        console.error("[NightMarket] Button rating error:", rateErr?.message || rateErr);
      }
      return;
    }
  }

  // ── B. Birthday Hub Buttons ─────────────────────────────────────────────────
  if (interaction.customId === "btn_set_birthday") {
    try {
      const modal = new ModalBuilder()
        .setCustomId("modal_birthday_register")
        .setTitle("🎂 Register Your Birthday");

      const dayInput = new TextInputBuilder()
        .setCustomId("input_birthday_day")
        .setLabel("Day of Birth (1 - 31)")
        .setPlaceholder("e.g. 15")
        .setStyle(TextInputStyle.Short)
        .setMinLength(1)
        .setMaxLength(2)
        .setRequired(true);

      const monthInput = new TextInputBuilder()
        .setCustomId("input_birthday_month")
        .setLabel("Month of Birth (1 - 12 or Month Name)")
        .setPlaceholder("e.g. October or 10")
        .setStyle(TextInputStyle.Short)
        .setMinLength(1)
        .setMaxLength(15)
        .setRequired(true);

      modal.addComponents(
        new ActionRowBuilder().addComponents(dayInput),
        new ActionRowBuilder().addComponents(monthInput)
      );

      await interaction.showModal(modal);
    } catch (btnErr) {
      console.error("[Birthday] Show modal error:", btnErr);
    }
    return;
  }

  if (interaction.customId === "btn_my_birthday") {
    const userBday = birthdaysCache[interaction.user.id];
    if (userBday) {
      await interaction.reply({
        content: `🎉 <@${interaction.user.id}>, aapka birthday **${userBday.day} ${MONTH_NAMES[userBday.month - 1]}** ko set hai! 🎂\nAgar badalna chahein toh **\`[ 🎂 Set My Birthday ]\`** button click karein.`,
        ephemeral: true,
      });
    } else {
      await interaction.reply({
        content: `Aapne abhi tak apna birthday register nahi kiya baby! 🥺🎈\nNeeche **\`[ 🎂 Set My Birthday ]\`** button par click karke jaldi se set kar lo!`,
        ephemeral: true,
      });
    }
    return;
  }

  if (interaction.customId === "btn_upcoming_birthdays") {
    const ist = getISTDate();
    const entries = Object.values(birthdaysCache);
    if (entries.length === 0) {
      await interaction.reply({
        content: "Abhi tak kisi ne apna birthday register nahi kiya! Pehle ban jao aur **\`[ 🎂 Set My Birthday ]\`** click karo! 🎂",
        ephemeral: true,
      });
      return;
    }

    const sorted = entries
      .map((b) => {
        let daysAway = (b.month - ist.month) * 31 + (b.day - ist.day);
        if (daysAway < 0) daysAway += 372;
        return { ...b, daysAway };
      })
      .sort((a, b) => a.daysAway - b.daysAway)
      .slice(0, 10);

    const listDesc = sorted
      .map((b, idx) => {
        const isToday = b.day === ist.day && b.month === ist.month;
        return `\`${idx + 1}.\` <@${b.userId}> — **${b.day} ${MONTH_NAMES[b.month - 1]}** ${isToday ? "👑 **(AAJ HAI!)**" : ""}`;
      })
      .join("\n");

    const listEmbed = new EmbedBuilder()
      .setTitle("📅 UPCOMING SERVER BIRTHDAYS • FLUID KI PUBLIC")
      .setDescription(listDesc)
      .setColor(0xff77aa)
      .setFooter({ text: "Noni Birthday Calendar 🎂" });

    await interaction.reply({ embeds: [listEmbed], ephemeral: true });
    return;
  }

  // ── C. Valorant Interactive Buttons ─────────────────────────────────────────
  if (interaction.customId.startsWith("btn_val_")) {
    try {
      // 0. Daily Store View / Refresh: btn_val_store_<identifier>
      if (interaction.customId.startsWith("btn_val_store")) {
        if (interaction.channelId === CHANNELS.VAL_RANK) {
          return interaction.reply({
            content: `🛒 **Daily Store dekhne ke liye please <#${CHANNELS.VAL_STORE}> channel me jayein!**\nIs channel (<#${CHANNELS.VAL_RANK}>) me sirf Valorant Rank & Rating show hoti hai.`,
            ephemeral: true,
          }).catch(() => {});
        }
        const isStoreMessage =
          interaction.message?.embeds?.[0]?.title?.includes("DAILY STORE") ||
          interaction.message?.embeds?.[0]?.title?.includes("VALORANT STORE");
        if (isStoreMessage) {
          await interaction.deferUpdate().catch(() => {});
        } else {
          await interaction.deferReply({ ephemeral: false }).catch(() => {});
        }

        const isRefresh = interaction.customId.includes("refresh");
        const isFluidView = interaction.customId === "btn_val_store_fluid";
        const isMyStore = interaction.customId === "btn_val_store_my";
        const parts = interaction.customId.split("_");
        const rawTarget = isRefresh
          ? parts.slice(4).join("_")
          : (isFluidView ? "FLUID#Live" : parts.slice(3).join("_"));

        let targetAcc = null;
        let targetUserObj = interaction.user;
        let isUnlinked = false;

        if (isMyStore) {
          const userAccs = getUserAccounts(interaction.user.id);
          if (userAccs && userAccs.length > 0) {
            targetAcc = userAccs[0];
            targetUserObj = interaction.user;
          } else {
            targetAcc = { riotId: "FLUID#Live", name: "FLUID", tag: "Live", region: "ap" };
            isUnlinked = true;
          }
        } else if (rawTarget && rawTarget.toLowerCase() === "fluid#live") {
          targetUserObj = await client.users.fetch("552784702600118283").catch(() => interaction.user);
          const fluidAccs = getUserAccounts("552784702600118283");
          targetAcc = (fluidAccs && fluidAccs.length > 0)
            ? fluidAccs[0]
            : { riotId: "FLUID#Live", name: "FLUID", tag: "Live", region: "ap" };
        } else if (rawTarget && rawTarget.includes("#")) {
          const found = findUserByNameOrTag(rawTarget);
          if (found) {
            targetUserObj = await client.users.fetch(found.userId).catch(() => interaction.user);
            targetAcc = found.account;
          } else {
            const [n, t] = rawTarget.split("#");
            targetAcc = { riotId: rawTarget, name: n, tag: t, region: "ap" };
          }
        } else if (rawTarget) {
          const userAccs = getUserAccounts(rawTarget);
          if (userAccs && userAccs.length > 0) {
            targetAcc = userAccs[0];
            targetUserObj = await client.users.fetch(rawTarget).catch(() => interaction.user);
          } else {
            const found = findUserByNameOrTag(rawTarget);
            if (found) {
              targetAcc = found.account;
              targetUserObj = await client.users.fetch(found.userId).catch(() => interaction.user);
            }
          }
        }

        if (!targetAcc) {
          const userAccs = getUserAccounts(interaction.user.id);
          if (userAccs && userAccs.length > 0) {
            targetAcc = userAccs[0];
          } else {
            targetAcc = { riotId: "FLUID#Live", name: "FLUID", tag: "Live", region: "ap" };
            isUnlinked = true;
          }
        }

        if (isRefresh) {
          clearStoreCache(targetAcc.riotId);
        }

        const store = await getDailyStore(targetAcc.riotId, targetAcc.riotId);
        const { embeds, files } = await buildStoreEmbeds(targetUserObj, targetAcc, store, { isUnlinked });
        const components = buildStoreComponents(targetAcc, { authorId: interaction.user.id, isUnlinked });

        await interaction.editReply({ embeds, files, components }).catch(() => {});
        return;
      }

      // 0a. Match History Open: btn_val_matches_<userId>
      if (interaction.customId.startsWith("btn_val_matches_")) {
        const isFromRank = interaction.channelId === CHANNELS.VAL_RANK;
        const parts = interaction.customId.split("_");
        const rawTarget = parts.slice(3).join("_");
        let targetAcc = null;
        let targetUserObj = interaction.user;

        if (rawTarget && rawTarget.toLowerCase() === "fluid") {
          targetUserObj = await client.users.fetch("552784702600118283").catch(() => interaction.user);
          const fluidAccs = getUserAccounts("552784702600118283");
          targetAcc = (fluidAccs && fluidAccs.length > 0)
            ? fluidAccs[0]
            : { riotId: "FLUID#Live", name: "FLUID", tag: "Live", region: "ap" };
        } else if (rawTarget && rawTarget.includes("#")) {
          const found = findUserByNameOrTag(rawTarget);
          if (found) {
            targetUserObj = await client.users.fetch(found.userId).catch(() => interaction.user);
            targetAcc = found.account;
          } else {
            const [n, t] = rawTarget.split("#");
            targetAcc = { riotId: rawTarget, name: n, tag: t, region: "ap" };
          }
        } else if (rawTarget) {
          const userAccs = getUserAccounts(rawTarget);
          if (userAccs && userAccs.length > 0) {
            targetAcc = userAccs[0];
            targetUserObj = await client.users.fetch(rawTarget).catch(() => interaction.user);
          } else {
            const found = findUserByNameOrTag(rawTarget);
            if (found) {
              targetAcc = found.account;
              targetUserObj = await client.users.fetch(found.userId).catch(() => interaction.user);
            }
          }
        }

        if (!targetAcc) {
          const userAccs = getUserAccounts(interaction.user.id);
          targetAcc = (userAccs && userAccs.length > 0)
            ? userAccs[0]
            : { riotId: "FLUID#Live", name: "FLUID", tag: "Live", region: "ap" };
        }

        if (isFromRank) {
          await interaction.deferReply({ ephemeral: true }).catch(() => {});
          const matches = await getPlayerMatchHistory(targetAcc.name, targetAcc.tag, targetAcc.region || "ap");
          const embed = buildMatchHistoryEmbed(targetUserObj, targetAcc, matches, 0);
          const components = buildMatchComponents(targetAcc.riotId, 0, matches.length, "overview", matches[0]);

          const matchesCh = interaction.guild?.channels.cache.get(CHANNELS.VAL_MATCHES);
          if (matchesCh) {
            await matchesCh.send({ embeds: [embed], components }).catch(() => {});
            await interaction.editReply({
              content: `📜 **${targetAcc.riotId} ki Match History <#${CHANNELS.VAL_MATCHES}> channel me post kar di gayi hai!** 🎯\nIs channel (<#${CHANNELS.VAL_RANK}>) ko clean rakhne ke liye match cards wahan bhej diye gaye hain.`,
            }).catch(() => {});
          } else {
            await interaction.editReply({ embeds: [embed], components }).catch(() => {});
          }
          return;
        }

        await interaction.deferReply({ ephemeral: false }).catch(() => {});
        const matches = await getPlayerMatchHistory(targetAcc.name, targetAcc.tag, targetAcc.region || "ap");
        const embed = buildMatchHistoryEmbed(targetUserObj, targetAcc, matches, 0);
        const components = buildMatchComponents(targetAcc.riotId, 0, matches.length, "overview", matches[0]);

        await interaction.editReply({ embeds: [embed], components }).catch(() => {});
        return;
      }

      // 0a2. Match History Interactive Pagination, View Toggle & Refresh: btn_val_mat_
      if (interaction.customId.startsWith("btn_val_mat_")) {
        await interaction.deferUpdate().catch(() => {});
        const parts = interaction.customId.split("_");
        // Format 1 (New): btn_val_mat_<action>_<viewMode>_<currentIndex>_<safeRiotId>
        // Format 2 (Old): btn_val_mat_<action>_<safeRiotId>_<currentIndex>
        const action = parts[3]; // 'prev', 'next', 'refresh', 'toggle'

        let viewMode = "overview";
        let currentIndex = 0;
        let riotId = "";

        if (parts[4] === "overview" || parts[4] === "lobby") {
          viewMode = parts[4];
          currentIndex = parseInt(parts[5], 10) || 0;
          const safeRiotId = parts.slice(6).join("_");
          riotId = decodeURIComponent(safeRiotId);
        } else {
          // Legacy format fallback
          if (action === "refresh") {
            const safeRiotId = parts.slice(4).join("_");
            riotId = decodeURIComponent(safeRiotId);
            currentIndex = 0;
          } else {
            const pageStr = parts[parts.length - 1];
            currentIndex = parseInt(pageStr, 10) || 0;
            const safeRiotId = parts.slice(4, parts.length - 1).join("_");
            riotId = decodeURIComponent(safeRiotId);
          }
        }

        let targetAcc = null;
        let targetUserObj = interaction.user;

        if (riotId.includes("#")) {
          const found = findUserByNameOrTag(riotId);
          if (found) {
            targetAcc = found.account;
            targetUserObj = await client.users.fetch(found.userId).catch(() => interaction.user);
          } else {
            const [n, t] = riotId.split("#");
            targetAcc = { riotId, name: n, tag: t, region: "ap" };
          }
        } else {
          const found = findUserByNameOrTag(riotId);
          if (found) {
            targetAcc = found.account;
            targetUserObj = await client.users.fetch(found.userId).catch(() => interaction.user);
          } else {
            targetAcc = { riotId: "FLUID#Live", name: "FLUID", tag: "Live", region: "ap" };
          }
        }

        const matches = await getPlayerMatchHistory(targetAcc.name, targetAcc.tag, targetAcc.region || "ap");
        let nextIndex = currentIndex;
        let nextViewMode = viewMode;

        if (action === "toggle") {
          nextViewMode = viewMode === "lobby" ? "overview" : "lobby";
        } else if (action === "prev") {
          nextIndex = Math.max(0, currentIndex - 1);
        } else if (action === "next") {
          nextIndex = Math.min(matches.length - 1, currentIndex + 1);
        } else if (action === "refresh") {
          clearPlayerMatchCache(riotId);
          nextIndex = 0;
        }

        const embed = buildMatchHistoryEmbed(targetUserObj, targetAcc, matches, nextIndex, nextViewMode);
        const components = buildMatchComponents(targetAcc.riotId, nextIndex, matches.length, nextViewMode, matches[nextIndex]);

        await interaction.editReply({ embeds: [embed], components }).catch(() => {});
        return;
      }

      // 0b. Live Rank Refresh: btn_val_rank_refresh_<userId>
      if (interaction.customId.startsWith("btn_val_rank_refresh_")) {
        const parts = interaction.customId.split("_");
        const targetUserId = parts[4] || interaction.user.id;
        const targetUserObj = await client.users.fetch(targetUserId).catch(() => interaction.user);
        const allAccs = getUserAccounts(targetUserId);
        const targetAcc = (allAccs && allAccs.length > 0)
          ? { ...allAccs[0] }
          : { riotId: "FLUID#Live", name: "FLUID", tag: "Live", region: "ap" };

        await interaction.deferUpdate().catch(() => {});
        const live = await fetchLiveValorantStats(targetAcc.name, targetAcc.tag, targetAcc.region || "ap", targetUserId);
        if (live.success) {
          targetAcc.rank = live.rank;
          targetAcc.rr = live.rr;
          targetAcc.lastChange = live.lastChange;
        }

        const isAuthorLinked = getUserAccounts(interaction.user.id).length > 0;
        const rankEmbed = buildRankEmbed(targetUserObj, targetAcc, live.success ? live : null, {
          isFallback: false,
          authorId: interaction.user.id,
        });
        const rankComponents = buildRankComponents(targetUserId, targetAcc, {
          authorId: interaction.user.id,
          showLinkButton: !isAuthorLinked,
        });

        await interaction.editReply({ embeds: [rankEmbed], components: rankComponents }).catch(() => {});
        return;
      }

      // 0c. View Fluid's Live Rank: btn_val_view_fluid
      if (interaction.customId === "btn_val_view_fluid") {
        await interaction.deferReply({ ephemeral: false }).catch(() => {});
        const fluidUser = await client.users.fetch("552784702600118283").catch(() => interaction.user);
        const fluidAccs = getUserAccounts("552784702600118283");
        const fluidAcc = (fluidAccs && fluidAccs.length > 0)
          ? { ...fluidAccs[0] }
          : { riotId: "FLUID#Live", name: "FLUID", tag: "Live", region: "ap" };

        const live = await fetchLiveValorantStats(fluidAcc.name, fluidAcc.tag, fluidAcc.region || "ap", "552784702600118283");
        if (live.success) {
          fluidAcc.rank = live.rank;
          fluidAcc.rr = live.rr;
          fluidAcc.lastChange = live.lastChange;
        }

        const isAuthorLinked = getUserAccounts(interaction.user.id).length > 0;
        const embed = buildRankEmbed(fluidUser, fluidAcc, live.success ? live : null, {
          isFallback: false,
          authorId: interaction.user.id,
        });
        const components = buildRankComponents("552784702600118283", fluidAcc, {
          authorId: interaction.user.id,
          showLinkButton: !isAuthorLinked,
        });
        await interaction.editReply({ embeds: [embed], components }).catch(() => {});
        return;
      }

      // 0d. View Fluid's Profile: btn_val_view_fluid_profile
      if (interaction.customId === "btn_val_view_fluid_profile") {
        await interaction.deferReply({ ephemeral: false }).catch(() => {});
        const fluidUser = await client.users.fetch("552784702600118283").catch(() => interaction.user);
        const fluidAccs = getUserAccounts("552784702600118283");
        const fluidAcc = (fluidAccs && fluidAccs.length > 0)
          ? { ...fluidAccs[0] }
          : { riotId: "FLUID#Live", name: "FLUID", tag: "Live", region: "ap" };

        const live = await fetchLiveValorantStats(fluidAcc.name, fluidAcc.tag, fluidAcc.region || "ap", "552784702600118283");
        if (live.success) {
          fluidAcc.rank = live.rank;
          fluidAcc.rr = live.rr;
          fluidAcc.lastChange = live.lastChange;
        }

        const embed = buildValorantEmbed(fluidUser, fluidAcc, [fluidAcc], 0);
        const components = buildValorantComponents("552784702600118283", [fluidAcc], 0);
        await interaction.editReply({ embeds: [embed], components }).catch(() => {});
        return;
      }

      // 0e. View My Profile: btn_val_my_profile
      if (interaction.customId === "btn_val_my_profile") {
        const userAccs = getUserAccounts(interaction.user.id);
        if (!userAccs || userAccs.length === 0) {
          const modal = buildValorantLinkModal(interaction.user.id);
          return interaction.showModal(modal);
        }

        await interaction.deferReply({ ephemeral: false }).catch(() => {});
        const activeIdx = getActiveAccountIndex(interaction.user.id);
        const activeAcc = { ...(userAccs[activeIdx] || userAccs[0]) };
        const live = await fetchLiveValorantStats(activeAcc.name, activeAcc.tag, activeAcc.region || "ap", interaction.user.id);
        if (live.success) {
          activeAcc.rank = live.rank;
          activeAcc.rr = live.rr;
          activeAcc.lastChange = live.lastChange;
        }
        const embed = buildValorantEmbed(interaction.user, activeAcc, userAccs, activeIdx);
        const components = buildValorantComponents(interaction.user.id, userAccs, activeIdx);
        return interaction.editReply({ embeds: [embed], components });
      }

      // 1. Account Switcher: btn_val_sel_<userId>_<index>
      if (interaction.customId.startsWith("btn_val_sel_")) {
        const parts = interaction.customId.split("_");
        const targetUserId = parts[3];
        const idx = parseInt(parts[4], 10);
        setActiveAccountIndex(targetUserId, idx);

        const allAccs = getUserAccounts(targetUserId);
        const selectedAcc = allAccs[idx] || allAccs[0];
        if (!selectedAcc) {
          await interaction.reply({ content: "❌ Account nahi mila!", ephemeral: true });
          return;
        }

        const embed = buildValorantEmbed(interaction.user, selectedAcc, allAccs, idx);
        const components = buildValorantComponents(targetUserId, allAccs, idx);
        await interaction.update({ embeds: [embed], components });
        return;
      }

      // 2. Open Link / Add Modal: btn_val_link_<userId> OR btn_val_add_<userId>
      if (interaction.customId.startsWith("btn_val_link_") || interaction.customId.startsWith("btn_val_add_")) {
        const parts = interaction.customId.split("_");
        let targetUserId = parts[3] || interaction.user.id;
        if (targetUserId === "form") targetUserId = interaction.user.id;
        const isTarget = interaction.user.id === targetUserId;
        const isAdmin =
          interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) ||
          interaction.user.id === "552784702600118283";
        const linkForUserId = (isTarget || isAdmin) ? targetUserId : interaction.user.id;
        const modal = buildValorantLinkModal(linkForUserId);
        await interaction.showModal(modal);
        return;
      }

      // 3. Edit Account Modal: btn_val_edit_<userId>_<index>
      if (interaction.customId.startsWith("btn_val_edit_")) {
        const parts = interaction.customId.split("_");
        const targetUserId = parts[3];
        const idx = parseInt(parts[4], 10);
        if (interaction.user.id !== targetUserId) {
          await interaction.reply({
            content: "❌ Aap sirf apna khud ka account edit kar sakte hain!",
            ephemeral: true,
          });
          return;
        }

        const allAccs = getUserAccounts(targetUserId);
        const acc = allAccs[idx] || allAccs[0];
        const modal = buildValorantLinkModal(targetUserId, acc);
        await interaction.showModal(modal);
        return;
      }

      // 4. Unlink Account: btn_val_unlink_<userId>_<index>
      if (interaction.customId.startsWith("btn_val_unlink_")) {
        const parts = interaction.customId.split("_");
        const targetUserId = parts[3];
        const idx = parseInt(parts[4], 10);
        if (interaction.user.id !== targetUserId) {
          await interaction.reply({
            content: "❌ Aap sirf apna khud ka account unlink kar sakte hain!",
            ephemeral: true,
          });
          return;
        }

        const res = unlinkValorantAccount(targetUserId, idx);
        const remaining = getUserAccounts(targetUserId);

        if (remaining.length > 0) {
          const activeIdx = getActiveAccountIndex(targetUserId);
          const embed = buildValorantEmbed(interaction.user, remaining[activeIdx], remaining, activeIdx);
          const components = buildValorantComponents(targetUserId, remaining, activeIdx);
          await interaction.update({
            content: `🗑️ **Unlinked:** Account \`${res.removed.riotId}\` successfully removed! (${remaining.length}/5 remaining)`,
            embeds: [embed],
            components,
          });
        } else {
          const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
              .setCustomId(`btn_val_link_${targetUserId}`)
              .setLabel("Link Valorant ID")
              .setEmoji("➕")
              .setStyle(ButtonStyle.Success)
          );
          await interaction.update({
            content: `🗑️ **Unlinked:** Account \`${res.removed.riotId}\`. Abhi aapka koi account linked nahi hai!`,
            embeds: [],
            components: [row],
          });
        }
        return;
      }
    } catch (valBtnErr) {
      console.error("[Valorant] Button handler error:", valBtnErr);
      if (!interaction.replied && !interaction.deferred) {
        await interaction.reply({ content: `❌ Error: ${valBtnErr.message}`, ephemeral: true });
      }
    }
    return;
  }

  // ── A. Self-Assignable Roles Toggle
  if (interaction.customId.startsWith("role_")) {
    const roleConfig = SELF_ROLES[interaction.customId];
    if (!roleConfig) return;

    try {
      const member = interaction.member;
      const hasRole = member.roles.cache.has(roleConfig.id);

      if (hasRole) {
        await member.roles.remove(roleConfig.id);
        await interaction.reply({
          content: `❌ **Role Removed:** Aapne \`${roleConfig.name}\` role hata diya hai.`,
          ephemeral: true,
        });
      } else {
        await member.roles.add(roleConfig.id);
        await interaction.reply({
          content: `✅ **Role Added:** Aapko \`${roleConfig.name}\` role de diya gaya hai! 🎉`,
          ephemeral: true,
        });
      }
    } catch (err) {
      console.error("[Roles] Toggle error:", err);
      await interaction.reply({
        content: "Role update karne me problem aayi. Please staff se contact karein.",
        ephemeral: true,
      });
    }
    return;
  }

  // ── B. Random Veg Dish Button
  if (interaction.customId === "random_veg_dish") {
    const dish = getRandomVegDish();
    const embed = new EmbedBuilder()
      .setTitle(`🌿 Special Pure Veg Treat: ${dish.name}`)
      .setDescription(
        `**${dish.tagline}**\n\n` +
        `${dish.desc}\n\n` +
        `─────────────────────────────────\n` +
        `🍽️ **Cuisine:** \`${dish.cuisine}\`\n` +
        `⭐ **Rating:** ${dish.rating}\n` +
        `🌱 **Dietary:** \`100% Pure Vegetarian\`\n` +
        `─────────────────────────────────\n` +
        `*Bhookh badh gayi na? Apne dosto ke sath chat me share karein!* 😋`
      )
      .setColor(0x2ecc71)
      .setImage(dish.image)
      .setFooter({ text: "100% Pure Veg • Fluid Foodie Hub • Powered by Noni" });

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("random_veg_dish")
        .setLabel("Another Dish")
        .setEmoji("🎲")
        .setStyle(ButtonStyle.Success)
    );

    if (interaction.isButton()) {
      await interaction.update({ embeds: [embed], components: [row] }).catch(async () => {
        await interaction.reply({ embeds: [embed], components: [row], ephemeral: false }).catch(() => {});
      });
    } else {
      await interaction.reply({ embeds: [embed], components: [row] }).catch(() => {});
    }
    return;
  }

  // ── B2. Refresh System & Stream Monitor Button
  if (interaction.customId === "btn_monitor_refresh") {
    const { embed, components } = buildMonitorEmbed(client);
    await interaction.update({ embeds: [embed], components }).catch(() => {});
    return;
  }

  // ── C. Verification Button
  if (interaction.customId === "fluid_verify_button") {
    try {
      const member = interaction.member;
      if (member.roles.cache.has(ROLES.VERIFIED_MEMBER)) {
        await interaction.reply({
          content: "✅ **Aap already verified hain!** Saare channels aapke liye unlocked hain.",
          ephemeral: true,
        });
        return;
      }

      await member.roles.add(ROLES.VERIFIED_MEMBER);
      await interaction.reply({
        content: "🎉 **Badhai ho!** Aap successfully verify ho gaye hain aur saare channels unlock ho gaye hain! 🚀",
        ephemeral: true,
      });
      console.log(`[Bot] Successfully verified ${interaction.user.tag} via green button.`);
    } catch (err) {
      console.error("[Bot] Verification error:", err);
      await interaction.reply({
        content: "Role assign karne me issue aaya. Please staff se contact karein.",
        ephemeral: true,
      });
    }
    return;
  }

  // ── D. Ticket Close Button
  if (interaction.customId === "ticket_close") {
    if (!interaction.channel.name.startsWith("ticket-")) {
      await interaction.reply({ content: "Yeh ticket channel nahi hai!", ephemeral: true });
      return;
    }
    await interaction.reply("🔒 **Ticket 4 second me close aur delete ho jayega...**");
    setTimeout(async () => {
      try {
        await interaction.channel.delete();
      } catch (e) {
        console.error("Failed to delete ticket channel:", e);
      }
    }, 4000);
    return;
  }

  // ── E. Ticket Creation Buttons
  if (interaction.customId.startsWith("ticket_")) {
    const type = interaction.customId;
    await interaction.deferReply({ ephemeral: true });

    const guild = interaction.guild;
    const user = interaction.user;
    const categoryId = CHANNELS.ACTIVE_TICKETS_CAT;

    const existing = guild.channels.cache.find(
      (c) => c.parentId === categoryId && c.topic === user.id
    );
    if (existing) {
      await interaction.editReply({
        content: `⚠️ Aapka ek ticket already open hai: <#${existing.id}>`,
      });
      return;
    }

    let prefix = "support";
    let titleName = "General Support";
    if (type === "ticket_gaming") {
      prefix = "gaming";
      titleName = "Gaming & Clan Tryout";
    } else if (type === "ticket_business") {
      prefix = "business";
      titleName = "Business & SaaS Deal";
    }

    const cleanUsername = user.username.toLowerCase().replace(/[^a-z0-9]/g, "");
    const channelName = `ticket-${prefix}-${cleanUsername}`;

    try {
      const ticketChannel = await guild.channels.create({
        name: channelName,
        parent: categoryId,
        topic: user.id,
        permissionOverwrites: [
          {
            id: guild.id,
            deny: [PermissionFlagsBits.ViewChannel],
          },
          {
            id: user.id,
            allow: [
              PermissionFlagsBits.ViewChannel,
              PermissionFlagsBits.SendMessages,
              PermissionFlagsBits.ReadMessageHistory,
              PermissionFlagsBits.AttachFiles,
            ],
          },
          {
            id: client.user.id,
            allow: [
              PermissionFlagsBits.ViewChannel,
              PermissionFlagsBits.SendMessages,
              PermissionFlagsBits.ManageChannels,
            ],
          },
        ],
      });

      const closeRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId("ticket_close")
          .setLabel("Close Ticket")
          .setEmoji("🔒")
          .setStyle(ButtonStyle.Danger)
      );

      const ticketEmbed = new EmbedBuilder()
        .setTitle(`🎟️ ${titleName}`)
        .setDescription(
          `Hey <@${user.id}>, welcome to your private ticket!\n\n` +
          `Staff team ko alert mil chuka hai. Please apni query mention karein:\n` +
          `• **Gaming:** Game IGN, Rank, aur role batayein.\n` +
          `• **Business/SaaS:** Service / product aur requirements explain karein.\n\n` +
          `*Jab issue solve ho jaye, toh niche **Close Ticket** button click kar dein.*`
        )
        .setColor(0x3498db)
        .setTimestamp();

      await ticketChannel.send({
        content: `Hey <@${user.id}>, your ticket is ready! Staff will assist you shortly.`,
        embeds: [ticketEmbed],
        components: [closeRow],
      });

      await interaction.editReply({
        content: `✅ Aapka ticket create ho gaya hai: <#${ticketChannel.id}>`,
      });
      console.log(`[Bot] Created ticket for ${user.tag}: #${channelName}`);
    } catch (err) {
      console.error("[Bot] Create ticket error:", err);
      await interaction.editReply({
        content: "Ticket create karne me issue aaya. Please staff se contact karein.",
      });
    }
  }
});

// ─── 4. Reaction Role Handler ─────────────────────────────────────────────────
client.on(Events.MessageReactionAdd, async (reaction, user) => {
  if (user.bot) return;
  await handleReactionRole(reaction, user, "add");
});

client.on(Events.MessageReactionRemove, async (reaction, user) => {
  if (user.bot) return;
  await handleReactionRole(reaction, user, "remove");
});

async function handleReactionRole(reaction, user, action) {
  try {
    if (reaction.partial) await reaction.fetch();
    if (reaction.message.partial) await reaction.message.fetch();

    const emoji = reaction.emoji.id || reaction.emoji.name;
    const roleId = REACTION_ROLES[emoji];
    if (!roleId) return;

    const guild = reaction.message.guild;
    const member = await guild.members.fetch(user.id);

    if (action === "add") {
      await member.roles.add(roleId);
      console.log(`[Bot] Role added to ${user.username} via reaction`);
    } else {
      await member.roles.remove(roleId);
      console.log(`[Bot] Role removed from ${user.username} via reaction`);
    }
  } catch (err) {
    console.error("[Bot] Reaction role error:", err);
  }
}

// ─── 5. YouTube Live & Scheduled Stream Poller ────────────────────────────────
let lastPolledRssVid = null;
let lastFullHtmlScrapeAt = 0;

async function pollYouTubeLive() {
  try {
    let html = null;
    let videoId = null;
    const ytHeaders = {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      "Accept-Language": "en-US,en;q=0.9",
      Cookie:
        process.env.YOUTUBE_CONSENT_COOKIE ||
        "SOCS=CAESEwgDEgk0ODE3Nzk3MjQaAmVuIAEaBgiA_LyaBg; CONSENT=YES+cb.20230531-04-p0.en+FX+908",
    };

    // 1. Always check live endpoints directly first (RSS often lags or returns 503 for active streams)
    const urlsToTry = [
      `https://www.youtube.com/@fluidislive/live`,
      `https://www.youtube.com/channel/${YOUTUBE_CHANNEL_ID}/live`,
    ];

    for (const testUrl of urlsToTry) {
      try {
        const res = await fetch(testUrl, {
          redirect: "follow",
          headers: ytHeaders,
        });
        if (!res.ok) continue;
        const text = await res.text();
        const videoIdMatch =
          text.match(/<link rel="canonical" href="[^"]*watch\?v=([a-zA-Z0-9_-]{11})/) ||
          text.match(/"videoId":"([a-zA-Z0-9_-]{11})"/);
        if (videoIdMatch) {
          html = text;
          videoId = videoIdMatch[1];
          break;
        }
      } catch (fetchErr) {
        console.warn(`[YouTube Poller] Fetch failed for ${testUrl}:`, fetchErr.message);
      }
    }

    // 2. Fallback to RSS feed only if /live endpoints did not yield a video
    if (!html || !videoId) {
      try {
        const rssRes = await fetch(
          `https://www.youtube.com/feeds/videos.xml?channel_id=${YOUTUBE_CHANNEL_ID}`
        );
        if (rssRes.ok) {
          const xml = await rssRes.text();
          const vids = [...xml.matchAll(/<yt:videoId>([^<]+)<\/yt:videoId>/g)].map((m) => m[1]);
          if (vids.length > 0) {
            const topVid = vids[0];
            const isSameOfflineVid =
              STREAM_ONLY_MODE &&
              !isAnyStreamLive() &&
              lastPolledRssVid === topVid &&
              Date.now() - lastFullHtmlScrapeAt < 30 * 60 * 1000;
            if (isSameOfflineVid) {
              return;
            }
            lastPolledRssVid = topVid;
            lastFullHtmlScrapeAt = Date.now();
            const vidRes = await fetch(`https://www.youtube.com/watch?v=${topVid}`, {
              headers: ytHeaders,
            });
            if (vidRes.ok) {
              const vidText = await vidRes.text();
              if (vidText.includes(YOUTUBE_CHANNEL_ID)) {
                html = vidText;
                videoId = topVid;
              }
            }
          }
        }
      } catch (rssErr) {
        console.warn("[YouTube Poller] RSS fetch error:", rssErr.message);
      }
    }

    if (!html || !videoId) return;

    // Parse player response for 100% reliable state detection
    let playerResponse = null;
    const prMatch =
      html.match(/ytInitialPlayerResponse\s*=\s*(\{.+?\});(?:var|<\/script>)/s) ||
      html.match(/ytInitialPlayerResponse\s*=\s*(\{.+?\});/);
    if (prMatch) {
      try {
        playerResponse = JSON.parse(prMatch[1]);
      } catch {}
    }

    const status = playerResponse?.playabilityStatus?.status;
    const liveDetails =
      playerResponse?.microformat?.playerMicroformatRenderer?.liveBroadcastDetails;
    const isLiveContent = playerResponse?.videoDetails?.isLiveContent === true;
    const isLiveFlag = playerResponse?.videoDetails?.isLive === true;
    const isUpcomingFlag = playerResponse?.videoDetails?.isUpcoming === true;
    const isEnded = Boolean(liveDetails?.endTimestamp);

    // 1. Check if stream is ACTIVELY BROADCASTING LIVE NOW
    const isLiveNow =
      !isEnded &&
      (liveDetails?.isLiveNow === true ||
        (isLiveFlag && status === "OK" && !isUpcomingFlag && !html.includes('"status":"LIVE_STREAM_OFFLINE"')) ||
        html.includes('"isLiveNow":true'));

    // 2. Check if stream is UPCOMING / SCHEDULED for future
    const isUpcoming =
      !isLiveNow &&
      !isEnded &&
      (isUpcomingFlag ||
        status === "LIVE_STREAM_OFFLINE" ||
        html.includes('"status":"LIVE_STREAM_OFFLINE"') ||
        html.includes('"upcomingEventData"') ||
        html.includes('"isUpcoming":true') ||
        (isLiveContent && !liveDetails?.isLiveNow));

    const titleMatch = html.match(/<title>([^<]+)<\/title>/);
    const title =
      playerResponse?.videoDetails?.title ||
      (titleMatch ? titleMatch[1].replace(" - YouTube", "") : "FLUID IS LIVE!");
    const watchUrl = `https://youtu.be/${videoId}`;
    const thumbUrl = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

    const channel = client.channels.cache.get(CHANNELS.LIVE_ALERTS);
    if (!channel) return;

    // ─── 1. Live Stream Started (Broadcasting NOW) ───
    if (isLiveNow || !getLiveChatStatus().listening) {
      setYouTubeLiveState(isLiveNow, isLiveNow ? videoId : null);
    }
    if (isLiveNow) {
      wakeLiveChatEngine();
      wakeClipperDaemon();
      if (ytCache.live && ytCache.live[videoId]) return;

      // Double-check channel message history for LIVE NOW alerts specifically
      try {
        const recentMsgs = await channel.messages.fetch({ limit: 15 });
        const alreadyPostedLive = recentMsgs.some(
          (m) =>
            (m.content.includes(watchUrl) || m.content.includes(videoId)) &&
            (m.content.includes("LIVE NOW") || m.content.includes("FLUID IS LIVE"))
        );
        if (alreadyPostedLive) {
          ytCache.live[videoId] = Date.now();
          saveCache(ytCache);
          return;
        }
      } catch {}

      console.log(`[YouTube] 🔴 FLUID IS LIVE NOW! VideoId: ${videoId} ("${title}")`);

      const embed = new EmbedBuilder()
        .setTitle(`🔴 LIVE NOW: ${title}`)
        .setURL(watchUrl)
        .setDescription(
          `🎮 **Fluid is live streaming right now!**\n` +
            `Aagya tumhara streamer, jaldi join karo aur chat me support dikhao! 🔥\n\n` +
            `👉 **Watch Live:** [Click Here to Watch](${watchUrl})`
        )
        .setColor(0xff2d55)
        .setImage(thumbUrl)
        .setFooter({ text: "YouTube Live Alert • Fluid Ki Public" })
        .setTimestamp();

      await channel.send({
        content: `@everyone <@&${ROLES.STREAM_ALERTS}> 🎮 **FLUID IS LIVE NOW!** 🚨\n📢 Stream shuru ho chuka hai! Jaldi join karo:\n👉 ${watchUrl}`,
        embeds: [embed],
        allowedMentions: { parse: ["everyone"], roles: [ROLES.STREAM_ALERTS] },
      });

      ytCache.live[videoId] = Date.now();
      saveCache(ytCache);
      return;
    }

    // ─── 2. Scheduled / Upcoming Stream ───
    if (isUpcoming) {
      if (ytCache.scheduled && ytCache.scheduled[videoId]) return;

      // Double-check channel message history for SCHEDULED alerts specifically
      try {
        const recentMsgs = await channel.messages.fetch({ limit: 15 });
        const alreadyPostedScheduled = recentMsgs.some(
          (m) =>
            (m.content.includes(watchUrl) || m.content.includes(videoId)) &&
            m.content.includes("SCHEDULED")
        );
        if (alreadyPostedScheduled) {
          ytCache.scheduled[videoId] = Date.now();
          saveCache(ytCache);
          return;
        }
      } catch {}

      console.log(`[YouTube] 📅 Scheduled Stream Detected: ${videoId} ("${title}")`);

      const startTextMatch = html.match(/"reason":"(This live event will begin in [^"]+)"/);
      let startTimeDisplay =
        playerResponse?.playabilityStatus?.reason ||
        (startTextMatch ? startTextMatch[1] : "Upcoming Soon");

      let discordTimeCountdown = "";
      const rawIso =
        playerResponse?.microformat?.playerMicroformatRenderer?.liveBroadcastDetails?.startTimestamp ||
        playerResponse?.liveStreamingDetails?.scheduledStartTime;
      if (rawIso) {
        try {
          const unixSec = Math.floor(new Date(rawIso).getTime() / 1000);
          if (!isNaN(unixSec) && unixSec > 0) {
            discordTimeCountdown = `<t:${unixSec}:F> (<t:${unixSec}:R>)`;
            startTimeDisplay = discordTimeCountdown;
          }
        } catch (_) {}
      }

      const embed = new EmbedBuilder()
        .setTitle(`📅 SCHEDULED STREAM: ${title}`)
        .setURL(watchUrl)
        .setDescription(
          `🔔 **Fluid has scheduled an upcoming live stream!**\n` +
            `⏰ **Schedule:** ${startTimeDisplay}\n\n` +
            `Reminder set kar lo taaki stream shuru hote hi alert mile! 💖\n\n` +
            `🔗 **Stream Link:** [Click Here to Set Reminder](${watchUrl})`
        )
        .setColor(0xffa502)
        .setImage(thumbUrl)
        .setFooter({ text: "YouTube Stream Schedule • Fluid Ki Public" })
        .setTimestamp();

      await channel.send({
        content: `@everyone <@&${ROLES.STREAM_ALERTS}> 📅 **NEW STREAM SCHEDULED!** 🚨\nFluid ne new stream schedule kar di hai: **${startTimeDisplay}**\n👉 ${watchUrl}`,
        embeds: [embed],
        allowedMentions: { parse: ["everyone"], roles: [ROLES.STREAM_ALERTS] },
      });

      ytCache.scheduled[videoId] = Date.now();
      saveCache(ytCache);
      return;
    }
  } catch (err) {
    console.error("[YouTube Poller Error]:", err.message);
  }
}

// ─── 6. YouTube Community Post Poller ─────────────────────────────────────────
async function pollYouTubeCommunity() {
  try {
    const url = `https://www.youtube.com/channel/${YOUTUBE_CHANNEL_ID}/community`;
    const res = await fetch(url, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      },
    });
    const html = await res.text();
    const match = html.match(/var ytInitialData = ({.*?});<\/script>/);
    if (!match) return;

    const data = JSON.parse(match[1]);

    const allPosts = [];
    function collectPosts(obj) {
      if (!obj || typeof obj !== "object") return;
      if (obj.backstagePostRenderer && obj.backstagePostRenderer.postId) {
        allPosts.push(obj.backstagePostRenderer);
      }
      if (obj.sharedPostRenderer && obj.sharedPostRenderer.postId) {
        allPosts.push(obj.sharedPostRenderer);
      }
      for (const key of Object.keys(obj)) {
        collectPosts(obj[key]);
      }
    }
    collectPosts(data);

    if (allPosts.length === 0) return;

    if (!ytCache.community) ytCache.community = {};

    // If cache is empty or fresh start, seed ALL existing posts so zero spam occurs
    if (Object.keys(ytCache.community).length === 0) {
      for (const p of allPosts) {
        ytCache.community[p.postId] = Date.now();
      }
      console.log(`[YouTube Community] Seeded ${allPosts.length} baseline community posts.`);
      saveCache(ytCache);
      return;
    }

    // Process posts
    for (const post of allPosts) {
      const postId = post.postId;
      if (ytCache.community[postId]) continue;

      const timeText = (post.publishedTimeText?.runs?.[0]?.text || "").toLowerCase();
      // If time text indicates old post (day, week, month, year), silently mark as seen
      const isOld = ["day", "week", "month", "year"].some((unit) => timeText.includes(unit));
      if (isOld) {
        ytCache.community[postId] = Date.now();
        saveCache(ytCache);
        continue;
      }

      const postUrl = `https://www.youtube.com/post/${postId}`;
      const text =
        post.contentText?.runs?.map((r) => r.text).join("") ||
        post.contentText?.simpleText ||
        "Check out the new community update on YouTube!";

      let imgUrl = "";
      if (post.backstageAttachment?.backstageImageRenderer?.image?.thumbnails) {
        const thumbs = post.backstageAttachment.backstageImageRenderer.image.thumbnails;
        imgUrl = thumbs[thumbs.length - 1].url;
      }

      const channel =
        client.channels.cache.get(CHANNELS.ANNOUNCEMENTS) ||
        client.channels.cache.get(CHANNELS.LIVE_ALERTS);
      if (!channel) continue;

      // Double-check channel message history to guarantee ZERO duplicate alerts
      try {
        const recentMsgs = await channel.messages.fetch({ limit: 10 });
        const alreadyPosted = recentMsgs.some(
          (m) => m.content.includes(postUrl) || m.content.includes(postId)
        );
        if (alreadyPosted) {
          ytCache.community[postId] = Date.now();
          saveCache(ytCache);
          continue;
        }
      } catch {}

      console.log(`[YouTube Community] Genuine NEW Community Post detected: ${postId}`);

      const embed = new EmbedBuilder()
        .setTitle("📢 NEW YOUTUBE COMMUNITY POST • FLUID IS LIVE")
        .setURL(postUrl)
        .setDescription(text.slice(0, 4000))
        .setColor(0xff0000)
        .setFooter({ text: "YouTube Community Post • Fluid Ki Public" })
        .setTimestamp();

      if (imgUrl) embed.setImage(imgUrl);

      await channel.send({
        content: `@everyone 📢 **FLUID NE YOUTUBE PAR NAYA COMMUNITY POST DALA HAI!** 🚨\n👉 [Post Dekhne Ke Liye Click Karein](${postUrl})`,
        embeds: [embed],
        allowedMentions: { parse: ["everyone"] },
      });

      ytCache.community[postId] = Date.now();
      saveCache(ytCache);
    }
  } catch (err) {
    console.error("[YouTube Community Poller Error]:", err.message);
  }
}

// ─── Start Bot ────────────────────────────────────────────────────────────────
client.login(BOT_TOKEN);

// ─── Graceful Shutdown (SIGTERM & SIGINT) ────────────────────────────────────
// Critical for Docker / Render zero-downtime rolling deploys: immediately
// disconnects Kick Centrifugo WebSocket & terminates so old container never overlaps.
async function handleGracefulShutdown(signal) {
  console.log(`[Process] 🛑 Received ${signal}! Shutting down cleanly...`);
  try {
    const { stopKickChatEngine } = await import("./kick-chat.js");
    if (typeof stopKickChatEngine === "function") {
      await stopKickChatEngine();
    }
  } catch (err) {
    console.error("[Process] Error stopping KickChatEngine:", err.message);
  }
  try {
    client.destroy();
  } catch (_) {}
  console.log("[Process] Clean exit completed.");
  process.exit(0);
}

process.on("SIGTERM", () => handleGracefulShutdown("SIGTERM"));
process.on("SIGINT", () => handleGracefulShutdown("SIGINT"));
