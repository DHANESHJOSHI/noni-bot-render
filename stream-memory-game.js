/**
 * stream-memory-game.js
 * ═════════════════════════════════════════════════════════════════════════════
 * Advanced Deep Learning Memory Lake & Interactive Chat Gamification Engine
 * for Noni on YouTube Live (@FLUID_X_Noni).
 *
 * Capabilities:
 * 1. Persistent Memory Lake: Tracks every viewer's historical engagement,
 *    loyalty score, squad points, prediction streaks, and inside jokes.
 * 2. In-Context Deep Learning (RAG): Injects viewer intelligence into Gemini
 *    prompts so Noni remembers viewers across days and streams.
 * 3. Chat Gamification (Prediction Bets & Challenges):
 *    - Live "Clutch vs Choke", "Win vs Loss" bets voted directly in chat (0 quota).
 *    - Automated squad points calculation & win streak multipliers.
 *    - Live Leaderboard & MVP recognition.
 * 4. Streamer Voice-Activated: Fluid can trigger or resolve bets naturally via mic!
 * ═════════════════════════════════════════════════════════════════════════════
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { MongoClient } from "mongodb";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MEMORY_FILE = path.join(__dirname, "youtube_stream_memory.json");
const GIVEAWAY_MONGO_DOC_ID = "noni_giveaway_state";
let gaMongoDb = null;

async function getGiveawayMongoDb() {
  if (gaMongoDb) return gaMongoDb;
  const uri = process.env.MONGODB_URI || "";
  if (!uri) return null;
  try {
    const client = new MongoClient(uri, { maxPoolSize: 5, serverSelectionTimeoutMS: 5000 });
    await client.connect();
    gaMongoDb = client.db();
    return gaMongoDb;
  } catch (e) {
    console.warn("[GiveawayMongo] Connect note:", e.message);
    return null;
  }
}

async function syncGiveawayFromMongo() {
  try {
    const db = await getGiveawayMongoDb();
    if (!db) return;
    const doc = await db.collection("youtube_clips").findOne({ _id: GIVEAWAY_MONGO_DOC_ID });
    if (doc && doc.giveaway && typeof doc.giveaway === "object") {
      // Only overwrite if Mongo copy is newer or local has no active giveaway
      if ((doc.giveaway.startedAt || 0) >= (giveawayState.startedAt || 0)) {
        giveawayState = {
          active: Boolean(doc.giveaway.active),
          prize: doc.giveaway.prize || "1000 VP",
          minMessages: Number(doc.giveaway.minMessages || 3),
          startedAt: Number(doc.giveaway.startedAt || 0),
          entries: doc.giveaway.entries && typeof doc.giveaway.entries === "object" ? doc.giveaway.entries : {},
          winners: Array.isArray(doc.giveaway.winners) ? doc.giveaway.winners : [],
        };
        console.log(`[GiveawayMongo] 🍃 Restored giveaway state (active=${giveawayState.active}, prize=${giveawayState.prize}, entries=${Object.keys(giveawayState.entries).length})`);
      }
    }
  } catch (e) {
    console.warn("[GiveawayMongo] Sync read note:", e.message);
  }
}

function saveGiveawayToMongo() {
  const snapshot = JSON.parse(JSON.stringify(giveawayState));
  getGiveawayMongoDb()
    .then((db) => {
      if (!db) return;
      return db.collection("youtube_clips").updateOne(
        { _id: GIVEAWAY_MONGO_DOC_ID },
        { $set: { type: "giveaway_state", giveaway: snapshot, updatedAt: new Date() } },
        { upsert: true }
      );
    })
    .catch((e) => console.warn("[GiveawayMongo] Save note:", e.message));
}

// In-Memory Storage
// Primary Index: Immutable YouTube Channel ID (authorId, e.g. UCxxxxxx)
const channelIdToProfile = new Map();
// Secondary Index / Alias: Lowercase username (cleanAuthorLower -> Profile)
const usernameToProfile = new Map();
export const userProfiles = usernameToProfile; // Backward compatibility
let isDirty = false;
let saveDebounceTimer = null;

// Persistent Giveaway State (Watch-Time / Activity Verified)
export let giveawayState = {
  active: false,
  prize: "1000 VP",
  minMessages: 3,
  startedAt: 0,
  entries: {},
  winners: [],
};

// Ranks based on points
const SQUAD_RANKS = [
  { min: 3000, title: "👑 Squad Legend" },
  { min: 1500, title: "⚡ Fluid MVP" },
  { min: 750,  title: "🔥 Elite Veteran" },
  { min: 300,  title: "🌟 Dedicated Fan" },
  { min: 100,  title: "🎮 Active Supporter" },
  { min: 0,    title: "🌱 Rookie Member" },
];

export function getSquadRankTitle(points) {
  for (const r of SQUAD_RANKS) {
    if (points >= r.min) return r.title;
  }
  return "🌱 Rookie Member";
}

// ─── 1. Persistent Memory Lake (Load & Save) ────────────────────────────────

export function loadStreamMemory() {
  try {
    if (fs.existsSync(MEMORY_FILE)) {
      const raw = fs.readFileSync(MEMORY_FILE, "utf-8");
      const data = JSON.parse(raw);
      if (data && typeof data === "object") {
        for (const [key, val] of Object.entries(data.users || {})) {
          if (!val.previousUsernames) val.previousUsernames = [];
          if (!val.gender) val.gender = "unknown";
          if (!val.genderConfidence) val.genderConfidence = "none";

          if (val.authorId) {
            channelIdToProfile.set(val.authorId, val);
          }
          if (val.username) {
            usernameToProfile.set(val.username.toLowerCase(), val);
          }
          if (!val.authorId && key.startsWith("UC")) {
            val.authorId = key;
            channelIdToProfile.set(key, val);
          }
          usernameToProfile.set(key.toLowerCase(), val);
        }
        if (data.giveaway && typeof data.giveaway === "object") {
          giveawayState = {
            active: Boolean(data.giveaway.active),
            prize: data.giveaway.prize || "1000 VP",
            minMessages: Number(data.giveaway.minMessages || 3),
            startedAt: Number(data.giveaway.startedAt || 0),
            entries: data.giveaway.entries && typeof data.giveaway.entries === "object" ? data.giveaway.entries : {},
            winners: Array.isArray(data.giveaway.winners) ? data.giveaway.winners : [],
          };
        }
        console.log(`[StreamMemory] 🧠 Loaded ${channelIdToProfile.size} channels (${usernameToProfile.size} viewer aliases) from disk.`);
        return;
      }
    }
  } catch (err) {
    console.warn("[StreamMemory] Could not load memory file, starting fresh:", err.message);
  }
}

export function saveStreamMemory(forceImmediate = false) {
  isDirty = true;
  if (forceImmediate) {
    persistToDisk();
    return;
  }
  if (saveDebounceTimer) return;
  saveDebounceTimer = setTimeout(() => {
    saveDebounceTimer = null;
    persistToDisk();
  }, 10000); // 10s debounce to save disk I/O
}

function persistToDisk() {
  if (!isDirty) return;
  try {
    const allProfiles = new Set([
      ...channelIdToProfile.values(),
      ...usernameToProfile.values(),
    ]);

    const usersObj = {};
    for (const p of allProfiles) {
      // Primary key: Channel ID if present, otherwise lowercase username
      const primaryKey = p.authorId || p.username.toLowerCase();
      usersObj[primaryKey] = p;
    }

    const data = {
      version: "2.3",
      lastSaved: new Date().toISOString(),
      totalUsers: Object.keys(usersObj).length,
      users: usersObj,
      giveaway: giveawayState,
    };
    fs.writeFileSync(MEMORY_FILE, JSON.stringify(data, null, 2), "utf-8");
    isDirty = false;
  } catch (err) {
    console.error("[StreamMemory] Failed to write memory to disk:", err.message);
  }
}

// Initialize memory immediately on module load
loadStreamMemory();
syncGiveawayFromMongo();

export function getViewerProfile(usernameOrId) {
  if (!usernameOrId) return null;
  let clean = String(usernameOrId).replace(/^@+/, "").trim();

  // Strip YouTube URL if pasted
  const urlMatch = clean.match(/(?:youtube\.com\/(?:channel\/|@))([a-zA-Z0-9_\-\.]+)/i);
  if (urlMatch) clean = urlMatch[1];
  clean = clean.replace(/^@+/, "").trim();

  // Direct lookup
  let profile = channelIdToProfile.get(clean) || usernameToProfile.get(clean.toLowerCase());
  if (profile) return profile;

  // Case-insensitive / alias search
  const lower = clean.toLowerCase();
  for (const [k, v] of usernameToProfile.entries()) {
    if (k === lower || (v.username && v.username.toLowerCase() === lower)) {
      return v;
    }
  }
  for (const [cid, v] of channelIdToProfile.entries()) {
    if (cid.toLowerCase() === lower) {
      return v;
    }
  }

  // Previous usernames lookup
  for (const v of channelIdToProfile.values()) {
    if (v.previousUsernames && v.previousUsernames.some(u => u.toLowerCase() === lower)) {
      return v;
    }
  }

  return null;
}

export function detectViewerGender(text) {
  if (!text) return null;
  const lower = text.toLowerCase().trim();

  // 1. Explicit self-identification
  if (
    /\b(?:mai|main|i|im|i'm)\s*(?:bhi\s*)?(?:ek\s*)?(?:ladki|girl|female)\b/i.test(lower) ||
    /\b(?:girl|ladki|female)\s*(?:hu|hoon|thi)\b/i.test(lower) ||
    /^(?:girl|ladki|female)$/i.test(lower)
  ) {
    return { gender: "female", confidence: "explicit" };
  }

  if (
    /\b(?:mai|main|i|im|i'm)\s*(?:bhi\s*)?(?:ek\s*)?(?:ladka|boy|male)\b/i.test(lower) ||
    /\b(?:boy|ladka|male)\s*(?:hu|hoon|tha)\b/i.test(lower) ||
    /^(?:boy|ladka|male)$/i.test(lower)
  ) {
    return { gender: "male", confidence: "explicit" };
  }

  // 2. Hindi first-person verb inflections (Auto-sensing based on how chatter writes)
  const female1stPerson = /\b(?:(?:main|mai)\s+[^.?!,]*\b(?:likhti|karti|khelti|sochti|bolti|samajhti|aati|jati|rahi|aayi|gayi|bataungi|karungi|dekhungi|aaungi|khelungi)\b|\b(?:likhti|karti|khelti|sochti|bolti|samajhti|aati|jati)\s*(?:hu|hoon)\b|\b(?:dekh|soch|bol|kar|aa|sun|ja|hans|ro|khel)\s*rahi\s*(?:hu|hoon|thi)\b|\b(?:bataungi|karungi|dekhungi|aaungi|khelungi)\b|\b(?:aayi|gayi|chali)\s*(?:hu|hoon|thi)\b)\b/i;

  const male1stPerson = /\b(?:(?:main|mai)\s+[^.?!,]*\b(?:likhta|karta|khelta|sochta|bolta|samajhta|aata|jata|raha|aaya|gaya|bataunga|karunga|dekhunga|aaunga|khelunga)\b|\b(?:likhta|karta|khelta|sochta|bolta|samajhta|aata|jata)\s*(?:hu|hoon)\b|\b(?:dekh|soch|bol|kar|aa|sun|ja|hans|ro|khel)\s*raha\s*(?:hu|hoon|tha)\b|\b(?:bataunga|karunga|dekhunga|aaunga|khelunga)\b|\b(?:aaya|gaya|chala)\s*(?:hu|hoon|tha)\b)\b/i;

  const isF = female1stPerson.test(lower);
  const isM = male1stPerson.test(lower);

  if (isF && !isM) return { gender: "female", confidence: "auto_verb" };
  if (isM && !isF) return { gender: "male", confidence: "auto_verb" };

  return null;
}

export function getOrCreateUserProfile(authorId, authorName) {
  const cleanName = (authorName || "viewer").replace(/^@+/, "").trim();
  const lowerName = cleanName.toLowerCase();

  let profile = null;

  // 1. PRIMARY LOOKUP: Immutable YouTube Channel ID (authorId)
  if (authorId && channelIdToProfile.has(authorId)) {
    profile = channelIdToProfile.get(authorId);
  }

  // 2. SECONDARY LOOKUP: Lowercase username alias lookup
  if (!profile && usernameToProfile.has(lowerName)) {
    profile = usernameToProfile.get(lowerName);
    if (authorId && !profile.authorId) {
      profile.authorId = authorId;
      channelIdToProfile.set(authorId, profile);
    }
  }

  // 3. If found, handle potential USERNAME CHANGE / RENAME
  if (profile) {
    if (!profile.previousUsernames) profile.previousUsernames = [];
    if (!profile.gender) profile.gender = "unknown";
    if (!profile.genderConfidence) profile.genderConfidence = "none";

    // Detect if user changed their display name!
    if (profile.username && profile.username.toLowerCase() !== lowerName) {
      const oldName = profile.username;
      if (!profile.previousUsernames.includes(oldName)) {
        profile.previousUsernames.push(oldName);
        if (profile.previousUsernames.length > 5) profile.previousUsernames.shift();
      }
      console.log(`[StreamMemory] 🔄 Channel ID ${profile.authorId} RENAMED from @${oldName} to @${cleanName}! History & Gender (${profile.gender}) preserved.`);
      usernameToProfile.delete(oldName.toLowerCase());
      profile.username = cleanName;
      usernameToProfile.set(lowerName, profile);
      saveStreamMemory();
    } else {
      profile.username = cleanName;
    }

    if (authorId && !profile.authorId) {
      profile.authorId = authorId;
      channelIdToProfile.set(authorId, profile);
    }
    return profile;
  }

  // 4. Brand New Profile
  const isFluidUser = lowerName === "fluid" || lowerName.includes("fluid");
  profile = {
    authorId: authorId || "",
    username: cleanName,
    previousUsernames: [],
    firstSeen: Date.now(),
    lastSeen: Date.now(),
    totalMessages: 0,
    points: 50, // 50 welcome bonus points!
    betsWon: 0,
    betsLost: 0,
    currentStreak: 0,
    bestStreak: 0,
    gender: isFluidUser ? "male" : "unknown", // "female" | "male" | "unknown"
    genderConfidence: isFluidUser ? "explicit" : "none",
    subscriberCount: null,
    videoCount: 0,
    isCreator: false,
    creatorCheckedAt: 0,
    sentiment: "neutral", // "supporter", "troller", "hypeman"
    favoriteTopics: [],   // e.g. ["vandal", "clutch", "whiff"]
    insideJokes: [],
    lastInteractionNote: "",
  };

  if (authorId) channelIdToProfile.set(authorId, profile);
  usernameToProfile.set(lowerName, profile);
  saveStreamMemory();
  return profile;
}

export function recordViewerActivity(authorId, authorName, text) {
  if (!authorName || !text) return;
  const profile = getOrCreateUserProfile(authorId, authorName);
  profile.totalMessages++;
  profile.lastSeen = Date.now();

  const lower = text.toLowerCase();

  // ─── Auto-Sense or Record Viewer Gender ───────────────────────
  const detectedGender = detectViewerGender(text);
  if (detectedGender) {
    if (!profile.gender || profile.gender === "unknown" || detectedGender.confidence === "explicit") {
      profile.gender = detectedGender.gender;
      profile.genderConfidence = detectedGender.confidence;
      console.log(`[StreamMemory] 🧠 Sensed gender for @${profile.username}: ${detectedGender.gender} (${detectedGender.confidence})`);
    }
  }

  // Sentiment & Topic Classification (Deep Learning Experience Extraction)
  if (/\b(?:whiff|choke|noob|hawa|missed|bot|lol|lmao|xd)\b/i.test(lower)) {
    profile.sentiment = "playful_troller";
    if (!profile.favoriteTopics.includes("aim_roast")) {
      profile.favoriteTopics.push("aim_roast");
      if (profile.favoriteTopics.length > 5) profile.favoriteTopics.shift();
    }
  } else if (/\b(?:op|pro|clutch|fire|king|god|insane|smooth)\b/i.test(lower)) {
    profile.sentiment = "loyal_hypeman";
    if (!profile.favoriteTopics.includes("pro_clutches")) {
      profile.favoriteTopics.push("pro_clutches");
      if (profile.favoriteTopics.length > 5) profile.favoriteTopics.shift();
    }
  }

  // Weapon / Game Preferences detection
  if (/\bvandal\b/i.test(lower) && !profile.favoriteTopics.includes("vandal")) profile.favoriteTopics.push("vandal");
  if (/\bphantom\b/i.test(lower) && !profile.favoriteTopics.includes("phantom")) profile.favoriteTopics.push("phantom");
  if (/\bclassic\b/i.test(lower) && !profile.favoriteTopics.includes("classic")) profile.favoriteTopics.push("classic");
  if (/\boperator|op\b/i.test(lower) && !profile.favoriteTopics.includes("sniper")) profile.favoriteTopics.push("sniper");

  saveStreamMemory();
}

/**
 * Formats a rich deep learning context block for injection into Gemini AI prompts.
 */
export function formatViewerIntelligencePrompt(authorId, authorName) {
  const profile = getOrCreateUserProfile(authorId, authorName);
  const rank = getSquadRankTitle(profile.points);
  const isRegular = profile.totalMessages > 10 || (Date.now() - profile.firstSeen > 86400000);

  const notes = [];
  notes.push(`Squad Rank: ${rank} (${profile.points} Points)`);

  // Gender guidance in dossier
  if (profile.gender === "female") {
    notes.push(`Gender: FEMALE / Girl. INSTRUCTION: Unleash full 'Fluid ki baddie' girlie energy! Use slangs like 'slay', 'clock it', 'gurliee', 'period', 'queen', 'bestie', 'cutie'. Proudly tell her that Fluid is the best, cutest, sweetest pookie ever! NEVER call her bhai or bro.`);
  } else if (profile.gender === "male") {
    notes.push(`Gender: MALE / Ladka (Confirmed from chat/verbs). Address him as dost / champ / bhai / bro (except Fluid - never call Fluid bhai).`);
  } else {
    notes.push(`Gender: UNKNOWN. Use friendly gender-neutral tone ('aap / dost'). If having a sweet chat, you can playfully ask: "Waise aap boy ho ya girl? Taki main aapko sahi se address karu! 🌸"`);
  }

  // Permanent Channel & Rename Awareness
  if (profile.previousUsernames && profile.previousUsernames.length > 0) {
    const prev = profile.previousUsernames[profile.previousUsernames.length - 1];
    notes.push(`CHANNEL HISTORY (RENAMED): Permanent Channel ID ${profile.authorId}. They previously went by @${prev}. You recognize them 100%! If fun/natural, playfully mention you recognized them despite the new name!`);
  }

  // VIP Fellow Creator Recognition & Collaboration Guidance
  if (profile.isCreator) {
    const subText = profile.subscriberCount ? `${profile.subscriberCount >= 1000 ? `${(profile.subscriberCount / 1000).toFixed(1)}K` : profile.subscriberCount}+ Subscribers` : "Creator Channel";
    notes.push(`🌟 VIP FELLOW YOUTUBE CREATOR (${subText}). CRITICAL INSTRUCTIONS FOR NONI:
1) GLAZE THEM (ZERO SELF-GLAZE): Deeply respect and glaze their channel and content grind! Do NOT brag about yourself. Treat them like a VIP fellow creator ("W creator", "respect your content!").
2) PROPOSE COLLAB WITH FLUID:
   - Story Mode Games: Fluid plays Story Mode / Campaign / Co-op games too — invite them for a duo collab!
   - Valorant Duo: ${profile.gender === "female" ? "Ask her playfully to duo with Fluid in Valorant so she can carry him! ('Fluid ka duo ban jao taki aap isko carry kar sako haha! 🙈🎮')" : "Ask him to duo with Fluid in Valorant for full high-energy lobby bakchodi! ('Fluid ke saath duo aao aur full masti/bakchodi karo lobby me! 🔥🎮')"}
3) PROMOTE CLIPS PORTAL: Tell them they can visit 'clips.techwithjoshi.in' to download high-quality stream clips & funny shorts to use or edit for their content!`);
  }

  if (profile.currentStreak >= 2) notes.push(`Active Win Streak: ${profile.currentStreak} in prediction bets!`);
  if (profile.sentiment === "playful_troller") notes.push(`Vibe: Loves teasing/roasting Fluid about whiffs/aim.`);
  if (profile.sentiment === "loyal_hypeman") notes.push(`Vibe: High-energy supporter, loves Fluid's clutches.`);
  if (profile.favoriteTopics.length > 0) notes.push(`Topics: Discusses [${profile.favoriteTopics.join(", ")}].`);
  if (isRegular) notes.push(`Status: Regular community member (Seen ${profile.totalMessages} times across streams).`);

  return `[VIEWER INTELLIGENCE DOSSIER for @${profile.username} (Channel: ${profile.authorId || "known"}):
${notes.join(" • ")}
INSTRUCTION FOR NONI: Naturally reference this history, remember their gender, glaze them if creator, and address them correctly!]`;
}

// ─── 3. Interactive Prediction Bet & Chat Gamification ───────────────────────

export const activePredictionBet = {
  isActive: false,
  betId: null,
  question: "",
  option1: "CLUTCH",
  option2: "CHOKE",
  startTime: 0,
  durationSec: 45,
  votes: new Map(), // cleanAuthorLower -> { option: 1 | 2, username: string, pointsWagered: number }
  timer: null,
};

/**
 * Starts a new live prediction bet.
 */
export function startPredictionBet({
  question = "Kya Fluid ye round clutch karega?",
  option1 = "CLUTCH",
  option2 = "CHOKE",
  durationSec = 45,
} = {}) {
  if (activePredictionBet.isActive && activePredictionBet.timer) {
    clearTimeout(activePredictionBet.timer);
  }

  activePredictionBet.isActive = true;
  activePredictionBet.betId = `bet_${Date.now()}`;
  activePredictionBet.question = question;
  activePredictionBet.option1 = option1.toUpperCase();
  activePredictionBet.option2 = option2.toUpperCase();
  activePredictionBet.startTime = Date.now();
  activePredictionBet.durationSec = durationSec;
  activePredictionBet.votes.clear();

  const announcement = `🎮 [SQUAD PREDICTION BET] "${question}"
👉 Type '1' for ${activePredictionBet.option1}
👉 Type '2' for ${activePredictionBet.option2}
⏳ ${durationSec} seconds to vote! (Winners get +50 Squad Points & Streak bonus! 🔥)`;

  return announcement;
}

/**
 * Processes a vote from chat during an active prediction bet.
 */
export function processBetVote(authorId, authorName, text) {
  if (!activePredictionBet.isActive) return null;
  const cleanName = (authorName || "viewer").replace(/^@+/, "").trim();
  const key = cleanName.toLowerCase();

  // If already voted, ignore duplicate votes
  if (activePredictionBet.votes.has(key)) return null;

  const trimmed = (text || "").trim().toLowerCase();
  let chosenOption = 0;

  if (trimmed === "1" || trimmed === "!1" || trimmed.includes("clutch") || trimmed.includes("win") || trimmed === activePredictionBet.option1.toLowerCase()) {
    chosenOption = 1;
  } else if (trimmed === "2" || trimmed === "!2" || trimmed.includes("choke") || trimmed.includes("loss") || trimmed === activePredictionBet.option2.toLowerCase()) {
    chosenOption = 2;
  }

  if (chosenOption === 1 || chosenOption === 2) {
    activePredictionBet.votes.set(key, {
      option: chosenOption,
      username: cleanName,
      authorId: authorId || "",
      votedAt: Date.now(),
    });
    return { voted: true, option: chosenOption, username: cleanName };
  }

  return null;
}

/**
 * Resolves the active bet when the round concludes.
 */
export function resolvePredictionBet(winningOption, outcomeDescription = "") {
  if (!activePredictionBet.isActive) {
    return { success: false, reason: "No active bet to resolve" };
  }

  const optionNum = Number(winningOption);
  const winningLabel = optionNum === 1 ? activePredictionBet.option1 : activePredictionBet.option2;
  const totalVotes = activePredictionBet.votes.size;
  const winners = [];
  const losers = [];

  for (const [key, vote] of activePredictionBet.votes.entries()) {
    const profile = getOrCreateUserProfile(vote.authorId, vote.username);
    if (vote.option === optionNum) {
      // Winner!
      profile.betsWon++;
      profile.currentStreak++;
      if (profile.currentStreak > profile.bestStreak) {
        profile.bestStreak = profile.currentStreak;
      }
      const streakBonus = Math.min(profile.currentStreak * 10, 50); // up to 50 streak bonus
      const totalAwarded = 50 + streakBonus;
      profile.points += totalAwarded;
      winners.push({ username: vote.username, points: totalAwarded, streak: profile.currentStreak });
    } else {
      // Loser
      profile.betsLost++;
      profile.currentStreak = 0;
      profile.points = Math.max(0, profile.points - 10); // small 10 pt friendly deduction
      losers.push(vote.username);
    }
  }

  // End bet state
  activePredictionBet.isActive = false;
  if (activePredictionBet.timer) clearTimeout(activePredictionBet.timer);
  saveStreamMemory(true);

  // Format celebratory co-host message
  const winnerNames = winners.slice(0, 4).map(w => `@${w.username} (+${w.points})`).join(", ");
  const winnerCount = winners.length;

  let resolveMessage = `🏆 [BET RESOLVED: ${winningLabel}!] ${outcomeDescription || ""}\n`;
  if (winnerCount > 0) {
    resolveMessage += `🎉 Sahi predict kiya: ${winnerNames}${winnerCount > 4 ? ` aur ${winnerCount - 4} aur log` : ""}! 🥳🔥 Points add ho gaye!`;
  } else {
    resolveMessage += `😅 Kisine bhi sahi guess nahi kiya! Better luck next round! 🎮`;
  }

  return {
    success: true,
    winningOption: optionNum,
    winningLabel,
    totalVotes,
    winnerCount,
    message: resolveMessage,
  };
}

export function cancelPredictionBet() {
  if (!activePredictionBet.isActive) return false;
  activePredictionBet.isActive = false;
  if (activePredictionBet.timer) clearTimeout(activePredictionBet.timer);
  activePredictionBet.votes.clear();
  return true;
}

// ─── 4. Command Detectors for Chat & Voice ───────────────────────────────────

export function isBetCommand(text) {
  if (!text) return false;
  const lower = text.toLowerCase();
  return /\b(?:bet|prediction|satta|shart)\b/i.test(lower) && /\b(?:start|lagao|karo|pucho|chalu)\b/i.test(lower);
}

export function isBetResolveWinCommand(text) {
  if (!text) return false;
  const lower = text.toLowerCase();
  return /\b(?:clutch ho gaya|clutch hua|round jeet gaye|win ho gaya|option 1 win|option 1 jeeta)\b/i.test(lower);
}

export function isBetResolveLossCommand(text) {
  if (!text) return false;
  const lower = text.toLowerCase();
  return /\b(?:choke ho gaya|mar gaya|round haar gaye|loss ho gaya|option 2 win|option 2 jeeta)\b/i.test(lower);
}

export function isPointsCommand(text) {
  if (!text) return false;
  const lower = text.toLowerCase();
  return /^(?:!points|!score|!rank|!points\b)/i.test(lower) || /\b(?:mere kitne points|mera score|mera rank)\b/i.test(lower);
}

export function isLeaderboardCommand(text) {
  if (!text) return false;
  const lower = text.toLowerCase();
  return /^(?:!leaderboard|!top|!mvp)/i.test(lower) || /\b(?:leaderboard|top score|sabse aage kaun)\b/i.test(lower);
}

export function getTopLeaderboardSummary(limit = 4) {
  const allUnique = [...new Set([...channelIdToProfile.values(), ...usernameToProfile.values()])];
  const sorted = allUnique
    .filter(u => u.points > 50)
    .sort((a, b) => b.points - a.points)
    .slice(0, limit);

  if (sorted.length === 0) {
    return "🏆 Squad Leaderboard abhi fresh hai! Predictions me vote karke top rank claim karo! 🚀";
  }

  const medals = ["🥇", "🥈", "🥉", "⭐"];
  const list = sorted.map((u, i) => `${medals[i] || "•"} @${u.username}: ${u.points} pts (${getSquadRankTitle(u.points)})`).join(" | ");
  return `🏆 [FLUID SQUAD TOP LEADERBOARD] ${list} 🔥`;
}

export function getUserPointsSummary(authorId, authorName) {
  const profile = getOrCreateUserProfile(authorId, authorName);
  const rank = getSquadRankTitle(profile.points);
  return `@${profile.username} Aapke paas ${profile.points} Squad Points hain! 🌟 Rank: ${rank} | Win Streak: ${profile.currentStreak} 🔥`;
}

// ─── 5. Viewer Gender Management & Dossier Extraction ────────────────────────

/**
 * Manually updates or overrides a viewer's gender in the memory lake.
 */
export function setViewerGender(usernameOrId, gender) {
  const profile = getViewerProfile(usernameOrId);
  if (!profile) return { success: false, reason: "user_not_found" };

  const g = String(gender || "").toLowerCase().trim();
  let normalized = "unknown";
  if (["female", "girl", "ladki", "f"].includes(g)) normalized = "female";
  else if (["male", "boy", "ladka", "m"].includes(g)) normalized = "male";
  else if (["unknown", "reset"].includes(g)) normalized = "unknown";
  else return { success: false, reason: "invalid_gender" };

  profile.gender = normalized;
  profile.genderConfidence = "manual_override";
  saveStreamMemory(true);
  console.log(`[StreamMemory] ✏️ Manually updated @${profile.username} gender to: ${normalized}`);
  return { success: true, profile };
}

/**
 * Extracts a complete dossier intel block for any viewer.
 */
export function getViewerIntel(usernameOrId) {
  const profile = getViewerProfile(usernameOrId);
  if (!profile) return null;
  return {
    authorId: profile.authorId || "",
    username: profile.username || "",
    previousUsernames: profile.previousUsernames || [],
    gender: profile.gender || "unknown",
    genderConfidence: profile.genderConfidence || "none",
    points: profile.points || 0,
    rank: getSquadRankTitle(profile.points || 0),
    currentStreak: profile.currentStreak || 0,
    bestStreak: profile.bestStreak || 0,
    betsWon: profile.betsWon || 0,
    betsLost: profile.betsLost || 0,
    isCreator: !!profile.isCreator,
    subscriberCount: profile.subscriberCount ?? null,
    sentiment: profile.sentiment || "neutral",
    favoriteTopics: profile.favoriteTopics || [],
    totalMessages: profile.totalMessages || 0,
    firstSeen: profile.firstSeen || 0,
    lastSeen: profile.lastSeen || 0,
  };
}

/**
 * Aggregates high-level stats of all viewers tracked in memory.
 */
export function getStreamMemoryStats() {
  const allUnique = [...new Set([...channelIdToProfile.values(), ...usernameToProfile.values()])];
  let female = 0, male = 0, unknown = 0, creators = 0;

  for (const p of allUnique) {
    if (p.gender === "female") female++;
    else if (p.gender === "male") male++;
    else unknown++;

    if (p.isCreator || (p.subscriberCount && p.subscriberCount >= 700)) {
      creators++;
    }
  }

  const recent = [...allUnique]
    .filter(p => p.lastSeen)
    .sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0))
    .slice(0, 15)
    .map(p => ({
      authorId: p.authorId,
      username: p.username,
      gender: p.gender || "unknown",
      genderConfidence: p.genderConfidence || "none",
      points: p.points || 0,
      rank: getSquadRankTitle(p.points || 0),
      isCreator: !!p.isCreator,
      subscriberCount: p.subscriberCount ?? null,
      lastSeen: p.lastSeen,
    }));

  return {
    totalViewers: allUnique.length,
    genderBreakdown: { female, male, unknown },
    creatorCount: creators,
    recentViewers: recent,
  };
}

// ─── 6. Watch-Time / Activity Verified Giveaway Engine ──────────────────────

export function calculateGiveawayTickets(profile) {
  const pts = Number(profile?.points || 0);
  const msgs = Number(profile?.totalMessages || 0);
  const bonusFromPts = Math.max(0, Math.floor((pts - 100) / 150));
  const bonusFromMsgs = Math.floor(msgs / 15);
  return Math.min(5, 1 + Math.max(bonusFromPts, bonusFromMsgs));
}

export function startGiveaway({ prize = "1000 VP", minMessages = 3 } = {}) {
  const cleanPrize = String(prize || "1000 VP").trim() || "1000 VP";
  const cleanMin = Math.max(1, Math.min(20, Number(minMessages) || 3));
  giveawayState = {
    active: true,
    prize: cleanPrize,
    minMessages: cleanMin,
    startedAt: Date.now(),
    entries: {},
    winners: giveawayState.winners || [],
  };
  saveStreamMemory(true);
  saveGiveawayToMongo();
  return giveawayState;
}

export function stopGiveaway() {
  giveawayState.active = false;
  saveStreamMemory(true);
  saveGiveawayToMongo();
  return getGiveawayStats();
}

export function getGiveawayStats() {
  const entriesList = Object.values(giveawayState.entries || {});
  const totalTickets = entriesList.reduce((sum, e) => sum + (Number(e.tickets) || 1), 0);
  return {
    active: giveawayState.active,
    prize: giveawayState.prize,
    minMessages: giveawayState.minMessages,
    totalEntries: entriesList.length,
    totalTickets,
    lastWinner: giveawayState.winners?.length ? giveawayState.winners[giveawayState.winners.length - 1] : null,
  };
}

export function enterGiveaway(authorId, authorName) {
  if (!giveawayState.active) {
    return { ok: false, reason: "inactive", prize: giveawayState.prize };
  }
  const profile = getOrCreateUserProfile(authorId, authorName);
  const key = profile.authorId || profile.username.toLowerCase();
  const minMsgs = giveawayState.minMessages || 3;
  const msgs = Number(profile.totalMessages || 0);

  if (msgs < minMsgs) {
    return {
      ok: false,
      reason: "not_enough_activity",
      username: profile.username,
      currentMessages: msgs,
      minMessages: minMsgs,
      prize: giveawayState.prize,
    };
  }

  const tickets = calculateGiveawayTickets(profile);
  const alreadyEntered = Boolean(giveawayState.entries[key]);
  giveawayState.entries[key] = {
    key,
    authorId: profile.authorId || "",
    username: profile.username,
    tickets,
    points: profile.points || 0,
    totalMessages: msgs,
    enteredAt: alreadyEntered ? giveawayState.entries[key].enteredAt : Date.now(),
  };
  saveStreamMemory(true);
  saveGiveawayToMongo();

  const stats = getGiveawayStats();
  return {
    ok: true,
    alreadyEntered,
    entry: giveawayState.entries[key],
    ...stats,
  };
}

export function getGiveawayTicketSummary(authorId, authorName) {
  const profile = getOrCreateUserProfile(authorId, authorName);
  const key = profile.authorId || profile.username.toLowerCase();
  const stats = getGiveawayStats();
  const entry = giveawayState.entries[key];
  if (!giveawayState.active) {
    return `@${profile.username} Abhi koi active giveaway nahi chal raha. Next ${giveawayState.prize} giveaway start hone par !enter likhna! 🎁`;
  }
  if (!entry) {
    const potentialTickets = calculateGiveawayTickets(profile);
    return `@${profile.username} Aap abhi ${giveawayState.prize} giveaway me entered nahi ho! Chat me !enter likho (aapko ${potentialTickets} tickets milenge, min ${stats.minMessages} msgs zaroori hain). 🎟️`;
  }
  return `@${profile.username} Aap ${giveawayState.prize} giveaway me ENTERED ho! 🎟️ Tickets: ${entry.tickets} | Total Entries: ${stats.totalEntries} (${stats.totalTickets} tickets) 🔥`;
}

export function getGiveawayStatusSummary() {
  const stats = getGiveawayStats();
  if (!stats.active) {
    if (stats.lastWinner) {
      return `🎁 Last Giveaway (${stats.lastWinner.prize}) Winner: @${stats.lastWinner.username}! Naya giveaway start karne ke liye mods !giveaway start likhein. 🌸`;
    }
    return `🎁 Abhi koi giveaway open nahi hai! Fluid ya mods !giveaway start likh kar ${stats.prize} giveaway start kar sakte hain. ✨`;
  }
  return `🎁 [${stats.prize} GIVEAWAY LIVE] Entries: ${stats.totalEntries} | Total Tickets: ${stats.totalTickets} | Min Activity: ${stats.minMessages} msgs. Join karne ke liye !enter likho! 🎟️🔥`;
}

export function pickGiveawayWinner() {
  const entriesList = Object.values(giveawayState.entries || {});
  if (entriesList.length === 0) {
    return { ok: false, reason: "no_entries", prize: giveawayState.prize };
  }

  const totalTickets = entriesList.reduce((sum, e) => sum + Math.max(1, Number(e.tickets) || 1), 0);
  let roll = Math.random() * totalTickets;
  let winner = entriesList[entriesList.length - 1];
  for (const entry of entriesList) {
    roll -= Math.max(1, Number(entry.tickets) || 1);
    if (roll <= 0) {
      winner = entry;
      break;
    }
  }

  const record = {
    username: winner.username,
    authorId: winner.authorId,
    tickets: winner.tickets,
    points: winner.points,
    totalMessages: winner.totalMessages,
    prize: giveawayState.prize,
    pickedAt: Date.now(),
  };

  if (!Array.isArray(giveawayState.winners)) giveawayState.winners = [];
  giveawayState.winners.push(record);
  if (giveawayState.winners.length > 50) giveawayState.winners.shift();
  giveawayState.active = false;
  saveStreamMemory(true);
  saveGiveawayToMongo();

  return {
    ok: true,
    winner: record,
    totalEntries: entriesList.length,
    totalTickets,
    prize: record.prize,
  };
}

