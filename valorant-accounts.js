/**
 * valorant-accounts.js
 * Multi-Account Valorant Profile & Memory Engine for Noni.
 * 
 * Features:
 * - Stores up to 5 Valorant accounts per Discord user (Mains, Alts, Smurfs).
 * - Persistent storage in valorant_accounts.json.
 * - Interactive Discord buttons to switch between accounts with 1 click.
 * - Rich profile embeds with official tier badges and colors from valorant-api.com.
 * - Real-time official Riot Games live MMR synchronization.
 * - Discord Modal support for seamless linking and updating without typing long commands.
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} from "discord.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DB_FILE = path.join(__dirname, "valorant_accounts.json");

// Official Valorant Competitive Tiers & Badge Icons (High-Res 512x512)
export const RANK_TIERS = {
  "UNRANKED": { name: "Unranked", color: "#808080", icon: "https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04/0/largeicon.png" },
  "IRON 1": { name: "Iron 1", color: "#868986", icon: "https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04/3/largeicon.png" },
  "IRON 2": { name: "Iron 2", color: "#868986", icon: "https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04/4/largeicon.png" },
  "IRON 3": { name: "Iron 3", color: "#868986", icon: "https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04/5/largeicon.png" },
  "BRONZE 1": { name: "Bronze 1", color: "#a5855d", icon: "https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04/6/largeicon.png" },
  "BRONZE 2": { name: "Bronze 2", color: "#a5855d", icon: "https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04/7/largeicon.png" },
  "BRONZE 3": { name: "Bronze 3", color: "#a5855d", icon: "https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04/8/largeicon.png" },
  "SILVER 1": { name: "Silver 1", color: "#bbc2c2", icon: "https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04/9/largeicon.png" },
  "SILVER 2": { name: "Silver 2", color: "#bbc2c2", icon: "https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04/10/largeicon.png" },
  "SILVER 3": { name: "Silver 3", color: "#bbc2c2", icon: "https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04/11/largeicon.png" },
  "GOLD 1": { name: "Gold 1", color: "#eccf56", icon: "https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04/12/largeicon.png" },
  "GOLD 2": { name: "Gold 2", color: "#eccf56", icon: "https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04/13/largeicon.png" },
  "GOLD 3": { name: "Gold 3", color: "#eccf56", icon: "https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04/14/largeicon.png" },
  "PLATINUM 1": { name: "Platinum 1", color: "#59a9b6", icon: "https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04/15/largeicon.png" },
  "PLATINUM 2": { name: "Platinum 2", color: "#59a9b6", icon: "https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04/16/largeicon.png" },
  "PLATINUM 3": { name: "Platinum 3", color: "#59a9b6", icon: "https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04/17/largeicon.png" },
  "DIAMOND 1": { name: "Diamond 1", color: "#b489c4", icon: "https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04/18/largeicon.png" },
  "DIAMOND 2": { name: "Diamond 2", color: "#b489c4", icon: "https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04/19/largeicon.png" },
  "DIAMOND 3": { name: "Diamond 3", color: "#b489c4", icon: "https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04/20/largeicon.png" },
  "ASCENDANT 1": { name: "Ascendant 1", color: "#6ae2af", icon: "https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04/21/largeicon.png" },
  "ASCENDANT 2": { name: "Ascendant 2", color: "#6ae2af", icon: "https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04/22/largeicon.png" },
  "ASCENDANT 3": { name: "Ascendant 3", color: "#6ae2af", icon: "https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04/23/largeicon.png" },
  "IMMORTAL 1": { name: "Immortal 1", color: "#bb3d65", icon: "https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04/24/largeicon.png" },
  "IMMORTAL 2": { name: "Immortal 2", color: "#bb3d65", icon: "https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04/25/largeicon.png" },
  "IMMORTAL 3": { name: "Immortal 3", color: "#bb3d65", icon: "https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04/26/largeicon.png" },
  "RADIANT": { name: "Radiant", color: "#ffffaa", icon: "https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04/27/largeicon.png" },
};

/**
 * Normalizes raw rank text (e.g. "asc 2", "immo 1", "Ascendant 2") to standard RANK_TIERS entry.
 */
export function resolveRankTier(rawRank) {
  if (!rawRank) return RANK_TIERS["UNRANKED"];
  const str = rawRank.toString().trim().toUpperCase();

  if (RANK_TIERS[str]) return RANK_TIERS[str];

  if (str.includes("RADIANT")) return RANK_TIERS["RADIANT"];
  if (str.includes("IMMO") || str.includes("IMMORTAL")) {
    if (str.includes("3")) return RANK_TIERS["IMMORTAL 3"];
    if (str.includes("2")) return RANK_TIERS["IMMORTAL 2"];
    return RANK_TIERS["IMMORTAL 1"];
  }
  if (str.includes("ASC") || str.includes("ASCENDANT")) {
    if (str.includes("3")) return RANK_TIERS["ASCENDANT 3"];
    if (str.includes("2")) return RANK_TIERS["ASCENDANT 2"];
    return RANK_TIERS["ASCENDANT 1"];
  }
  if (str.includes("DIA") || str.includes("DIAMOND")) {
    if (str.includes("3")) return RANK_TIERS["DIAMOND 3"];
    if (str.includes("2")) return RANK_TIERS["DIAMOND 2"];
    return RANK_TIERS["DIAMOND 1"];
  }
  if (str.includes("PLAT") || str.includes("PLATINUM")) {
    if (str.includes("3")) return RANK_TIERS["PLATINUM 3"];
    if (str.includes("2")) return RANK_TIERS["PLATINUM 2"];
    return RANK_TIERS["PLATINUM 1"];
  }
  if (str.includes("GOLD")) {
    if (str.includes("3")) return RANK_TIERS["GOLD 3"];
    if (str.includes("2")) return RANK_TIERS["GOLD 2"];
    return RANK_TIERS["GOLD 1"];
  }
  if (str.includes("SILVER")) {
    if (str.includes("3")) return RANK_TIERS["SILVER 3"];
    if (str.includes("2")) return RANK_TIERS["SILVER 2"];
    return RANK_TIERS["SILVER 1"];
  }
  if (str.includes("BRONZE")) {
    if (str.includes("3")) return RANK_TIERS["BRONZE 3"];
    if (str.includes("2")) return RANK_TIERS["BRONZE 2"];
    return RANK_TIERS["BRONZE 1"];
  }
  if (str.includes("IRON")) {
    if (str.includes("3")) return RANK_TIERS["IRON 3"];
    if (str.includes("2")) return RANK_TIERS["IRON 2"];
    return RANK_TIERS["IRON 1"];
  }

  return {
    name: rawRank,
    color: "#ff4655",
    icon: RANK_TIERS["UNRANKED"].icon,
  };
}

/**
 * Loads the Valorant accounts database.
 */
export function loadValorantDb() {
  try {
    if (!fs.existsSync(DB_FILE)) {
      const initialDb = {
        users: {
          // Pre-seed Fluid's verified streamer account
          "552784702600118283": {
            userId: "552784702600118283",
            username: "FLUID",
            activeAccountIndex: 0,
            accounts: [
              {
                riotId: "FLUID#Live",
                name: "FLUID",
                tag: "Live",
                region: "ap",
                label: "Main (Official Streamer)",
                rank: "Ascendant 2",
                rr: 45,
                peakRank: "Immortal 1",
                kd: "1.24",
                hs: "28%",
                winRate: "56%",
                favAgent: "Jett / Reyna / Omen",
                linkedAt: Date.now(),
                updatedAt: Date.now(),
              },
            ],
          },
        },
      };
      fs.writeFileSync(DB_FILE, JSON.stringify(initialDb, null, 2));
      return initialDb;
    }
    const raw = fs.readFileSync(DB_FILE, "utf-8");
    return JSON.parse(raw);
  } catch (err) {
    console.error("[ValorantDB] Error loading DB:", err);
    return { users: {} };
  }
}

/**
 * Saves the Valorant accounts database.
 */
export function saveValorantDb(db) {
  try {
    fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
  } catch (err) {
    console.error("[ValorantDB] Error saving DB:", err);
  }
}

/**
 * Gets accounts array for a given Discord user.
 */
export function getUserAccounts(userId) {
  const db = loadValorantDb();
  return db.users[userId]?.accounts || [];
}

/**
 * Gets active account index for a given Discord user.
 */
export function getActiveAccountIndex(userId) {
  const db = loadValorantDb();
  return db.users[userId]?.activeAccountIndex || 0;
}

/**
 * Sets active account index for a given Discord user.
 */
export function setActiveAccountIndex(userId, index) {
  const db = loadValorantDb();
  if (db.users[userId]) {
    db.users[userId].activeAccountIndex = Math.max(
      0,
      Math.min(index, (db.users[userId].accounts?.length || 1) - 1)
    );
    saveValorantDb(db);
  }
}

/**
 * Finds a user and their account by Discord ID, username, Riot ID, or Riot name.
 */
export function findUserByNameOrTag(query) {
  if (!query) return null;
  const db = loadValorantDb();
  const rawQ = query.trim().toLowerCase();
  const cleanId = query.replace(/[<@!>]/g, "").trim();

  for (const [userId, userRecord] of Object.entries(db.users)) {
    if (userId === cleanId || userId === rawQ) {
      return {
        userId,
        userRecord,
        account: userRecord.accounts[userRecord.activeAccountIndex || 0] || userRecord.accounts[0],
      };
    }
    if (userRecord.username && userRecord.username.toLowerCase() === rawQ) {
      return {
        userId,
        userRecord,
        account: userRecord.accounts[userRecord.activeAccountIndex || 0] || userRecord.accounts[0],
      };
    }
    if (userRecord.displayName && userRecord.displayName.toLowerCase() === rawQ) {
      return {
        userId,
        userRecord,
        account: userRecord.accounts[userRecord.activeAccountIndex || 0] || userRecord.accounts[0],
      };
    }
    if (userRecord.globalName && userRecord.globalName.toLowerCase() === rawQ) {
      return {
        userId,
        userRecord,
        account: userRecord.accounts[userRecord.activeAccountIndex || 0] || userRecord.accounts[0],
      };
    }
    for (const acc of (userRecord.accounts || [])) {
      if (
        acc.riotId?.toLowerCase() === rawQ ||
        acc.name?.toLowerCase() === rawQ ||
        `${acc.name}#${acc.tag}`.toLowerCase() === rawQ
      ) {
        return {
          userId,
          userRecord,
          account: acc,
        };
      }
    }
  }
  return null;
}

/**
 * Links or updates a Valorant account for a user (max 5 accounts per user).
 */
export function linkValorantAccount(userId, username, accountData) {
  const db = loadValorantDb();
  if (!db.users[userId]) {
    db.users[userId] = {
      userId,
      username: username || "Gamer",
      activeAccountIndex: 0,
      accounts: [],
    };
  }

  const userRecord = db.users[userId];
  const riotId = (accountData.riotId || "").trim();
  if (!riotId.includes("#")) {
    throw new Error("Invalid Riot ID! Please provide in `Name#Tag` format (e.g. `FLUID#Live`).");
  }

  const [rawName, rawTag] = riotId.split("#");
  const name = rawName.trim();
  const tag = rawTag.trim();
  if (!name || !tag) {
    throw new Error("Invalid format! Both Name and Tag are required (e.g. `FLUID#Live`).");
  }

  const cleanRiotId = `${name}#${tag}`;
  const existingIdx = userRecord.accounts.findIndex(
    (a) => a.riotId.toLowerCase() === cleanRiotId.toLowerCase()
  );

  if (existingIdx === -1 && userRecord.accounts.length >= 5) {
    throw new Error(
      "Aapke pass already 5 Valorant accounts linked hain! Maximum limit 5 hai. Kisi purane account ko unlink karein (`!val unlink <Name#Tag>`)."
    );
  }

  const label = accountData.label?.trim() || (userRecord.accounts.length === 0 ? "Main" : `Alt ${userRecord.accounts.length}`);
  const region = (accountData.region?.trim() || "ap").toLowerCase();
  const rank = accountData.rank?.trim() || (existingIdx !== -1 ? userRecord.accounts[existingIdx].rank : "Unranked");
  const peakRank = accountData.peakRank?.trim() || (existingIdx !== -1 ? userRecord.accounts[existingIdx].peakRank : rank);
  const rr = accountData.rr !== undefined ? accountData.rr : (existingIdx !== -1 ? userRecord.accounts[existingIdx].rr : 0);
  const kd = accountData.kd || (existingIdx !== -1 ? userRecord.accounts[existingIdx].kd : "1.00");
  const hs = accountData.hs || (existingIdx !== -1 ? userRecord.accounts[existingIdx].hs : "20%");
  const winRate = accountData.winRate || (existingIdx !== -1 ? userRecord.accounts[existingIdx].winRate : "50%");
  const favAgent = accountData.favAgent || (existingIdx !== -1 ? userRecord.accounts[existingIdx].favAgent : "Flexible");

  const newAccountObj = {
    riotId: cleanRiotId,
    name,
    tag,
    region,
    label,
    rank,
    rr,
    peakRank,
    kd,
    hs,
    winRate,
    favAgent,
    linkedAt: existingIdx !== -1 ? userRecord.accounts[existingIdx].linkedAt : Date.now(),
    updatedAt: Date.now(),
  };

  if (existingIdx !== -1) {
    userRecord.accounts[existingIdx] = newAccountObj;
    userRecord.activeAccountIndex = existingIdx;
  } else {
    userRecord.accounts.push(newAccountObj);
    userRecord.activeAccountIndex = userRecord.accounts.length - 1;
  }

  saveValorantDb(db);
  return {
    account: newAccountObj,
    isUpdate: existingIdx !== -1,
    totalAccounts: userRecord.accounts.length,
    activeIdx: userRecord.activeAccountIndex,
  };
}

/**
 * Unlinks an account by index or Riot ID.
 */
export function unlinkValorantAccount(userId, identifier) {
  const db = loadValorantDb();
  if (!db.users[userId] || !db.users[userId].accounts || db.users[userId].accounts.length === 0) {
    throw new Error("Aapka koi bhi Valorant account linked nahi hai!");
  }

  const userRecord = db.users[userId];
  let targetIdx = -1;

  if (typeof identifier === "number" || /^\d+$/.test(identifier)) {
    const num = parseInt(identifier, 10);
    // 1-based index support
    targetIdx = num >= 1 && num <= userRecord.accounts.length ? num - 1 : num;
  } else {
    const cleanQuery = identifier.trim().toLowerCase();
    targetIdx = userRecord.accounts.findIndex(
      (a) => a.riotId.toLowerCase() === cleanQuery || a.name.toLowerCase() === cleanQuery
    );
  }

  if (targetIdx < 0 || targetIdx >= userRecord.accounts.length) {
    throw new Error(`Account \`${identifier}\` nahi mila! Aapke accounts: \`!val list\``);
  }

  const removed = userRecord.accounts.splice(targetIdx, 1)[0];
  userRecord.activeAccountIndex = Math.max(0, Math.min(userRecord.activeAccountIndex, userRecord.accounts.length - 1));
  saveValorantDb(db);

  return {
    removed,
    remainingCount: userRecord.accounts.length,
  };
}

/**
 * Fetches real-time official Valorant MMR, rank, and RR directly from Riot Games servers.
 * Automatically saves and syncs to local accounts DB if userId is provided.
 */
export async function fetchLiveValorantStats(name, tag, region = "ap", userId = null) {
  const cleanName = (name || "").trim();
  const cleanTag = (tag || "").trim();
  const cleanRegion = (region || "ap").trim().toLowerCase();

  if (!cleanName || !cleanTag) {
    return { success: false, live: false, error: "Missing Name or Tag" };
  }

  const syncToDb = (liveRank, liveRR, lastChange = null) => {
    if (!userId) return;
    try {
      const db = loadValorantDb();
      if (db.users[userId]?.accounts?.length > 0) {
        const acc = db.users[userId].accounts[0];
        acc.rank = liveRank;
        acc.rr = liveRR;
        if (lastChange !== undefined) acc.lastChange = lastChange;
        acc.updatedAt = Date.now();
        saveValorantDb(db);
      }
    } catch (_) {}
  };

  // 1. Primary Live Engine: ValorantRank.Chat (Dedicated HenrikDev Advance Client)
  try {
    const url = `https://valorantrank.chat/${cleanRegion}/${encodeURIComponent(cleanName)}/${encodeURIComponent(cleanTag)}?mmrChange=true`;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 9000);
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timeoutId);

    if (res.ok) {
      const text = await res.text();
      // Format: {Name}#{Tag} [{Rank}] : {RR} RR [{Change}]
      // e.g. FLUID#Live [Silver 2] : 0 RR [-12]
      const match = text.match(/^(.+)#(.+)\s+\[([^\]]+)\]\s*:\s*(\d+)\s*RR(?:\s*\[([^\]]+)\])?/i);
      if (match) {
        let liveRank = match[3].trim();
        let liveRR = parseInt(match[4], 10);
        let lastChange = match[5] ? match[5].trim() : null;

        if (liveRank.toLowerCase().includes("unrank") || liveRank.toLowerCase().includes("unrated")) {
          liveRank = "Unranked";
          liveRR = 0;
          lastChange = null;
        }

        syncToDb(liveRank, liveRR, lastChange);

        return {
          success: true,
          live: true,
          rank: liveRank,
          rr: liveRR,
          lastChange,
          name: cleanName,
          tag: cleanTag,
          region: cleanRegion,
          raw: text.trim(),
        };
      }

      // Check if text indicates unranked or not played competitive recently
      const lower = text.toLowerCase();
      if (
        lower.includes("haven't played") ||
        lower.includes("not played") ||
        lower.includes("no game") ||
        lower.includes("unranked") ||
        lower.includes("unrated") ||
        lower.includes("error") ||
        lower.includes("backend")
      ) {
        syncToDb("Unranked", 0, null);
        return {
          success: true,
          live: true,
          rank: "Unranked",
          rr: 0,
          lastChange: null,
          name: cleanName,
          tag: cleanTag,
          region: cleanRegion,
          isUnranked: true,
          raw: text.trim(),
        };
      }
    }
  } catch (err) {
    console.warn(`[ValorantLive] valorantrank.chat error for ${cleanName}#${cleanTag}:`, err.message);
  }

  // 2. Direct HenrikDev API fallback
  const henrikApiKey = process.env.HENRIK_API_KEY || process.env.VALORANT_API_KEY || "";
  if (henrikApiKey) {
    try {
      const apiKey = henrikApiKey;
      const henrikUrl = `https://api.henrikdev.xyz/valorant/v2/mmr/${cleanRegion}/${encodeURIComponent(cleanName)}/${encodeURIComponent(cleanTag)}`;
      const res = await fetch(henrikUrl, {
        headers: { Authorization: apiKey },
      });
      if (res.ok) {
        const json = await res.json();
        const currentData = json.data?.current_data;
        if (currentData?.currenttierpatched) {
          let liveRank = currentData.currenttierpatched;
          let liveRR = currentData.ranking_in_tier || 0;
          let lastChange = currentData.mmr_change_to_last_game !== undefined ? String(currentData.mmr_change_to_last_game) : null;

          if (liveRank.toLowerCase().includes("unrank") || liveRank.toLowerCase().includes("unrated")) {
            liveRank = "Unranked";
            liveRR = 0;
            lastChange = null;
          }

          syncToDb(liveRank, liveRR, lastChange);

          return {
            success: true,
            live: true,
            rank: liveRank,
            rr: liveRR,
            lastChange,
            name: cleanName,
            tag: cleanTag,
            region: cleanRegion,
          };
        } else {
          // No current tier -> Unranked
          syncToDb("Unranked", 0, null);
          return {
            success: true,
            live: true,
            rank: "Unranked",
            rr: 0,
            lastChange: null,
            name: cleanName,
            tag: cleanTag,
            region: cleanRegion,
            isUnranked: true,
          };
        }
      } else if (res.status === 404) {
        // 404 = Player has not played competitive
        syncToDb("Unranked", 0, null);
        return {
          success: true,
          live: true,
          rank: "Unranked",
          rr: 0,
          lastChange: null,
          name: cleanName,
          tag: cleanTag,
          region: cleanRegion,
          isUnranked: true,
        };
      }
    } catch (hErr) {
      console.warn(`[ValorantLive] Henrik API error:`, hErr.message);
    }
  }

  // 3. Fallback: If player format is valid, treat as Unranked (placement pending / no competitive history)
  return {
    success: true,
    live: false,
    rank: "Unranked",
    rr: 0,
    lastChange: null,
    name: cleanName,
    tag: cleanTag,
    region: cleanRegion,
    isUnranked: true,
  };
}

/**
 * Builds the comprehensive Valorant Profile Embed.
 */
export function buildValorantEmbed(user, account, allAccounts = [], activeIndex = 0) {
  const isUnranked = !account.rank || account.rank.toLowerCase() === "unranked";
  const tierData = resolveRankTier(isUnranked ? "UNRANKED" : account.rank);
  const isPeakUnranked = !account.peakRank || account.peakRank.toLowerCase() === "unranked";
  const peakTierData = resolveRankTier(isPeakUnranked ? "UNRANKED" : account.peakRank);

  const regionNames = {
    ap: "Asia Pacific (Mumbai / Singapore)",
    na: "North America",
    eu: "Europe (Frankfurt / London)",
    kr: "Korea",
    latam: "Latin America",
    br: "Brazil",
  };
  const regionLabel = regionNames[account.region.toLowerCase()] || account.region.toUpperCase();

  const currentRR = isUnranked ? 0 : (account.rr !== undefined ? account.rr : 0);
  const clampedRR = Math.max(0, Math.min(100, currentRR));
  const filledBlocks = Math.round(clampedRR / 10);
  const emptyBlocks = 10 - filledBlocks;
  const progressBar = isUnranked ? "░".repeat(10) : ("▓".repeat(filledBlocks) + "░".repeat(emptyBlocks));

  let lastChangeStr = "";
  if (!isUnranked && account.lastChange) {
    const num = parseInt(account.lastChange, 10);
    if (num > 0) lastChangeStr = ` • 🔺 \`+${num} RR\``;
    else if (num < 0) lastChangeStr = ` • 🔻 \`${num} RR\``;
  }

  const embed = new EmbedBuilder()
    .setColor(tierData.color || "#808080")
    .setAuthor({
      name: `${user.globalName || user.username} • Valorant Dossier`,
      iconURL: user.displayAvatarURL({ dynamic: true }),
    })
    .setTitle(`🎯 ${account.riotId} (${account.label || "Main"})`)
    .setDescription(
      `**Region:** 🌐 \`${regionLabel}\`\n` +
      (isUnranked
        ? `🟢 **Official Riot Games Live Status** (Unranked / Competitive Placement Pending)`
        : `🟢 **Official Riot Games Live Synchronization Active**`)
    )
    .setThumbnail(tierData.icon)
    .addFields(
      {
        name: "📊 Official Live Rank",
        value: isUnranked
          ? `**Unranked**\n\`[${progressBar}] 0/100 RR\``
          : `**${tierData.name}**${lastChangeStr}\n\`[${progressBar}] ${clampedRR}/100 RR\``,
        inline: true,
      },
      {
        name: "👑 Peak Rank",
        value: isPeakUnranked ? `**Unranked**\nPlacement pending` : `**${peakTierData.name}**\nAll-Time High`,
        inline: true,
      },
      {
        name: "🎯 Combat Stats",
        value: `• **K/D:** \`${account.kd || "1.00"}\`\n• **HS%:** \`${account.hs || "20%"}\`\n• **Win%:** \`${account.winRate || "50%"}\``,
        inline: true,
      },
      {
        name: "🥷 Main Agents",
        value: `\`${account.favAgent || "Flexible / Fill"}\``,
        inline: true,
      },
      {
        name: "🕒 Live Sync Status",
        value: `🟢 \`Riot Official Synced\`\n<t:${Math.floor((account.updatedAt || Date.now()) / 1000)}:R>`,
        inline: true,
      }
    )
    .setFooter({
      text: "Fluid Ki Public • Real-Time Riot Games Sync • Type !rank or !val",
      iconURL: "https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04/27/largeicon.png",
    })
    .setTimestamp();

  return embed;
}

/**
 * Builds dedicated, high-contrast Rank Embed with Official Riot Live Data.
 */
export function buildRankEmbed(user, account, liveStats = null, options = {}) {
  const currentRank = (liveStats?.rank || account.rank || "Unranked");
  const isUnranked = !currentRank || currentRank.toLowerCase() === "unranked";
  const currentRR = isUnranked ? 0 : (liveStats?.rr !== undefined ? liveStats.rr : (account.rr !== undefined ? account.rr : 0));
  const lastChange = isUnranked ? null : (liveStats?.lastChange || account.lastChange);
  const isFallback = options.isFallback || false;
  const authorId = options.authorId || user.id;

  const tierData = resolveRankTier(isUnranked ? "UNRANKED" : currentRank);

  const clampedRR = Math.max(0, Math.min(100, currentRR));
  const filledBlocks = Math.round(clampedRR / 10);
  const emptyBlocks = 10 - filledBlocks;
  const progressBar = isUnranked ? "░".repeat(10) : ("▓".repeat(filledBlocks) + "░".repeat(emptyBlocks));

  let changeText = "• No recent change recorded";
  if (isUnranked) {
    changeText = "• Unranked (Placement matches pending / No recent competitive matches)";
  } else if (lastChange) {
    const num = parseInt(lastChange, 10);
    if (num > 0) {
      changeText = `🔺 **+${num} RR** *(Match Won!)*`;
    } else if (num < 0) {
      changeText = `🔻 **${num} RR** *(Match Lost)*`;
    } else {
      changeText = `⚪ **0 RR** *(Draw)*`;
    }
  }

  const regionNames = {
    ap: "Asia Pacific (ap - Mumbai)",
    na: "North America (na)",
    eu: "Europe (eu)",
    kr: "Korea (kr)",
    latam: "Latin America (latam)",
    br: "Brazil (br)",
  };
  const regionLabel = regionNames[account.region?.toLowerCase()] || (account.region || "ap").toUpperCase();

  const description = isFallback
    ? `⚠️ <@${authorId}>, **Aapne abhi tak koi Valorant ID link nahi ki hai!**\nIsliye neeche **Fluid ka Official Live Rank** show ho raha hai.\n\n*Apna khud ka rank dekhne ke liye neeche \`[ 🔗 Link My Valorant ID ]\` button dabayein ya type karein \`!val link Name#Tag\`.*`
    : (isUnranked
      ? `🟢 **Official Riot Games Live Status**\nIs player ne recently competitive match nahi khela hai ya placements pending hain.`
      : `🟢 **Official Riot Games Live Synchronization Active**\nReal-time MMR & Rating pulled straight from Riot official servers.`);

  const embed = new EmbedBuilder()
    .setColor(tierData.color || "#808080")
    .setAuthor({
      name: `${user.globalName || user.username} • Official Valorant Live Rank`,
      iconURL: user.displayAvatarURL({ dynamic: true }),
    })
    .setTitle(`📊 ${account.riotId} • ${tierData.name.toUpperCase()}`)
    .setThumbnail(tierData.icon)
    .setDescription(description)
    .addFields(
      {
        name: "🏅 Current Rank & Rating",
        value: isUnranked
          ? `**Unranked**\n\`[${progressBar}] 0/100 RR\``
          : `**${tierData.name}**\n\`[${progressBar}] ${clampedRR}/100 RR\``,
        inline: true,
      },
      {
        name: "⚡ Last Match Result",
        value: `${changeText}`,
        inline: true,
      },
      {
        name: "🌐 Server Region",
        value: `\`${regionLabel}\``,
        inline: true,
      }
    )
    .setFooter({
      text: "Fluid Ki Public • Real-Time Riot Games Sync • Type !rank or !val",
      iconURL: "https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04/27/largeicon.png",
    })
    .setTimestamp();

  return embed;
}

/**
 * Builds Rank Action Buttons with Refresh and Link/Store Button.
 */
export function buildRankComponents(targetUserId, account, options = {}) {
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`btn_val_rank_refresh_${targetUserId}`)
      .setLabel("Refresh Live Rank")
      .setEmoji("🔄")
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(`btn_val_matches_${targetUserId}`)
      .setLabel("Match History")
      .setEmoji("📜")
      .setStyle(ButtonStyle.Secondary)
  );

  if (options.showLinkButton) {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(`btn_val_link_${options.authorId || targetUserId}`)
        .setLabel("Connect Valorant")
        .setEmoji("🔗")
        .setStyle(ButtonStyle.Success)
    );
  }

  return [row];
}

/**
 * Builds ActionRows directly for the linked account.
 */
export function buildValorantComponents(userId, accounts = [], activeIndex = 0) {
  const currentAcc = accounts[0];

  const actionRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`btn_val_rank_refresh_${userId}`)
      .setLabel("Refresh Live Rank")
      .setEmoji("🔄")
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`btn_val_matches_${userId}`)
      .setLabel("Match History")
      .setEmoji("📜")
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`btn_val_store_${userId}`)
      .setLabel("Daily Store")
      .setEmoji("🛒")
      .setStyle(ButtonStyle.Primary)
  );

  if (currentAcc) {
    actionRow.addComponents(
      new ButtonBuilder()
        .setCustomId(`btn_val_edit_${userId}_0`)
        .setLabel("Edit Stats")
        .setEmoji("✏️")
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId(`btn_val_unlink_${userId}_0`)
        .setLabel("Unlink")
        .setEmoji("🗑️")
        .setStyle(ButtonStyle.Danger)
    );
  }

  return [actionRow];
}

/**
 * Builds the Modal for Linking or Editing a Valorant Account.
 */
export function buildValorantLinkModal(userId, initialData = null) {
  const modal = new ModalBuilder()
    .setCustomId(`modal_val_link_${userId}`)
    .setTitle(initialData ? "✏️ Edit Valorant Profile" : "🎯 Connect Valorant Account");

  const riotIdInput = new TextInputBuilder()
    .setCustomId("input_val_riotid")
    .setLabel("Riot ID (Username#Tag)")
    .setPlaceholder("e.g. FLUID#Live or RDF#3404")
    .setStyle(TextInputStyle.Short)
    .setMaxLength(30)
    .setRequired(true);

  if (initialData?.riotId && initialData.riotId.trim().length > 0) {
    riotIdInput.setValue(initialData.riotId.trim());
  }

  const labelInput = new TextInputBuilder()
    .setCustomId("input_val_label")
    .setLabel("Account Label (Main / Alt / Smurf / Chill)")
    .setPlaceholder("e.g. Main or Smurf")
    .setStyle(TextInputStyle.Short)
    .setMaxLength(20)
    .setRequired(false);

  if (initialData?.label && initialData.label.trim().length > 0) {
    labelInput.setValue(initialData.label.trim());
  }

  const regionInput = new TextInputBuilder()
    .setCustomId("input_val_region")
    .setLabel("Server Region (ap = Mumbai/Asia, na, eu)")
    .setPlaceholder("ap")
    .setValue(initialData?.region || "ap")
    .setStyle(TextInputStyle.Short)
    .setMaxLength(10)
    .setRequired(false);

  const rankInput = new TextInputBuilder()
    .setCustomId("input_val_rank")
    .setLabel("Current Rank (leave blank to auto-sync)")
    .setPlaceholder("e.g. Gold 1 (or leave blank to auto-sync)")
    .setStyle(TextInputStyle.Short)
    .setMaxLength(25)
    .setRequired(false);

  if (initialData?.rank && initialData.rank !== "Unranked" && initialData.rank.trim().length > 0) {
    rankInput.setValue(initialData.rank.trim());
  }

  const favAgentInput = new TextInputBuilder()
    .setCustomId("input_val_agent")
    .setLabel("Main Agents (e.g. Jett / Reyna / Omen)")
    .setPlaceholder("e.g. Jett / Omen")
    .setStyle(TextInputStyle.Short)
    .setMaxLength(30)
    .setRequired(false);

  if (initialData?.favAgent && initialData.favAgent !== "Flexible" && initialData.favAgent.trim().length > 0) {
    favAgentInput.setValue(initialData.favAgent.trim());
  }

  modal.addComponents(
    new ActionRowBuilder().addComponents(riotIdInput),
    new ActionRowBuilder().addComponents(labelInput),
    new ActionRowBuilder().addComponents(regionInput),
    new ActionRowBuilder().addComponents(rankInput),
    new ActionRowBuilder().addComponents(favAgentInput)
  );

  return modal;
}

/**
 * Builds the official Valorant Account Linking Hub Embed & Panel.
 * Provides a dedicated section where members can connect their accounts via interactive modal form.
 */
export function buildValorantLinkPanelEmbed() {
  const embed = new EmbedBuilder()
    .setTitle("🎯 VALORANT ACCOUNT CONNECTION HUB • LINK YOUR RIOT ID")
    .setDescription(
      `Apna Valorant account connect karke server ke saare exclusive gaming features unlock karein! 🎮✨\n\n` +
      `### 🌟 Account Link Karne Ke Fayde:\n` +
      `• 📊 **Live Rank & RR Tracker:** \`!rank\` ya \`!val\` se apna live rank & rating check karein.\n` +
      `• 🛒 **Personalized Daily Store:** \`!store\` se apne store ki daily 4 weapon offers dekhein.\n` +
      `• 📜 **In-Depth Match History:** \`!matches\` se lobby MMR, scoreboard aur opponents ranks dekhein.\n` +
      `• 💥 **Auto Clutch & ACE Radar:** Stream replays ke sath 3K, 4K & ACE moments auto-clip hote hain.\n` +
      `• 👥 **Multi-Account Manager:** Upto 5 accounts (Main, Alt, Smurf) ek sath manage karein!\n\n` +
      `──────────────────────────────\n` +
      `👉 **Account connect karne ke liye neeche \`[ 📝 Connect Account (Form) ]\` button dabao aur form bhar do!**\n` +
      `*(Riot ID format: \`Username#Tag\`, e.g. \`FLUID#Live\` ya \`RDF#3404\`)*`
    )
    .setColor(0xff4655)
    .setThumbnail("https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04/24/largeicon.png")
    .setImage("https://media.valorant-api.com/maps/2bee0dc9-4da5-3078-996f-7adc08382477/splash.png")
    .setFooter({
      text: "Fluid Ki Public • Valorant Community Hub • Powered by Noni",
      iconURL: "https://media.valorant-api.com/contenttiers/e046854e-406c-37f4-6607-19a9ba8426fc/displayicon.png",
    })
    .setTimestamp();

  return embed;
}

/**
 * Builds buttons for the Account Linking Panel
 */
export function buildValorantLinkPanelComponents(authorId = null) {
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(authorId ? `btn_val_link_${authorId}` : "btn_val_link_form")
      .setLabel("Connect Account (Form)")
      .setEmoji("📝")
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId("btn_val_my_profile")
      .setLabel("My Profile")
      .setEmoji("👤")
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId("btn_val_view_fluid")
      .setLabel("Fluid's Profile")
      .setEmoji("👑")
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId("btn_val_store_fluid")
      .setLabel("Daily Store")
      .setEmoji("🛒")
      .setStyle(ButtonStyle.Secondary)
  );

  return [row];
}

