/**
 * valorant-store.js
 * Daily Valorant Store Engine with High-Res Weapon Skins & Vandal Spotlight.
 * 
 * Features:
 * - Fetches & caches official weapon skins and high-res renders from valorant-api.com.
 * - Manages daily store rotations per user (resets at 5:30 AM IST / 00:00 UTC).
 * - Spotlight on Vandal skin with proper large image embed.
 * - Multi-embed display so all 4 daily weapon skins render with high-res images.
 * - Allows setting custom daily store via command (!setstore <skin1>, <skin2>, ...).
 * - Direct integration with linked Discord Valorant account.
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import sharp from "sharp";
import {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  AttachmentBuilder,
} from "discord.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const STORE_DB_FILE = path.join(__dirname, "valorant_store.json");

// Content Tier Pricing Standards (in Valorant Points)
const CONTENT_TIER_PRICES = {
  // Ultra (Yellow)
  "411e4a55-4e59-7757-41f0-86a53f101bb5": { name: "Ultra", gunPrice: 2475, meleePrice: 4950, color: "#fad663" },
  // Exclusive (Orange)
  "e046854e-406c-37f4-6607-19a9ba8426fc": { name: "Exclusive", gunPrice: 2175, meleePrice: 4350, color: "#f5955b" },
  // Premium (Pink)
  "60bca009-4182-7998-dee7-b8a2558dc369": { name: "Premium", gunPrice: 1775, meleePrice: 3550, color: "#d1548d" },
  // Deluxe (Teal)
  "0cebb8be-46d7-c12a-d306-e9907bfc5a25": { name: "Deluxe", gunPrice: 1275, meleePrice: 2550, color: "#009587" },
  // Select (Blue)
  "12683d76-48d7-84a3-4e09-6985794f0445": { name: "Select", gunPrice: 875, meleePrice: 1750, color: "#5a9fe2" },
};

let cachedSkins = null;
let lastSkinsFetch = 0;

/**
 * Loads all skins from valorant-api.com (cached for 12 hours)
 */
export async function getSkinsDatabase() {
  const now = Date.now();
  if (cachedSkins && now - lastSkinsFetch < 12 * 60 * 60 * 1000) {
    return cachedSkins;
  }

  try {
    const res = await fetch("https://valorant-api.com/v1/weapons/skins");
    const json = await res.json();
    if (!json.data) throw new Error("Failed to fetch skins from valorant-api.com");

    const validSkins = json.data
      .filter((s) => s.displayIcon && !s.displayName.startsWith("Standard") && !s.displayName.startsWith("Random"))
      .map((s) => {
        const tierInfo = CONTENT_TIER_PRICES[s.contentTierUuid] || {
          name: "Edition",
          gunPrice: 1775,
          meleePrice: 3550,
          color: "#ff4655",
        };

        const isMelee =
          s.displayName.toLowerCase().includes("melee") ||
          s.displayName.toLowerCase().includes("knife") ||
          s.displayName.toLowerCase().includes("sword") ||
          s.displayName.toLowerCase().includes("karambit") ||
          s.displayName.toLowerCase().includes("dagger") ||
          s.displayName.toLowerCase().includes("blade") ||
          s.displayName.toLowerCase().includes("axe") ||
          s.displayName.toLowerCase().includes("bat") ||
          s.displayName.toLowerCase().includes("kunai");

        const isVandal = s.displayName.toLowerCase().includes("vandal");
        const isPhantom = s.displayName.toLowerCase().includes("phantom");
        const isOperator = s.displayName.toLowerCase().includes("operator");
        const isSheriff = s.displayName.toLowerCase().includes("sheriff");

        let weaponType = "Gun";
        if (isVandal) weaponType = "Vandal";
        else if (isPhantom) weaponType = "Phantom";
        else if (isOperator) weaponType = "Operator";
        else if (isSheriff) weaponType = "Sheriff";
        else if (isMelee) weaponType = "Melee";
        else {
          const parts = s.displayName.split(" ");
          weaponType = parts[parts.length - 1] || "Weapon";
        }

        const price = isMelee ? tierInfo.meleePrice : tierInfo.gunPrice;

        return {
          uuid: s.uuid,
          name: s.displayName,
          icon: s.displayIcon,
          tier: tierInfo.name,
          color: tierInfo.color,
          price,
          weaponType,
          isVandal,
          isMelee,
        };
      });

    cachedSkins = validSkins;
    lastSkinsFetch = now;
    console.log(`[ValorantStore] Cached ${validSkins.length} valid weapon skins from valorant-api.com.`);
    return cachedSkins;
  } catch (err) {
    console.error("[ValorantStore] Error fetching skins:", err);
    if (cachedSkins) return cachedSkins;
    return [];
  }
}

/**
 * Searches a skin by name (fuzzy matching)
 */
export async function searchSkin(query) {
  const skins = await getSkinsDatabase();
  const cleanQ = query.trim().toLowerCase();

  // 1. Exact match
  const exact = skins.find((s) => s.name.toLowerCase() === cleanQ);
  if (exact) return exact;

  // 2. Starts with query
  const starts = skins.find((s) => s.name.toLowerCase().startsWith(cleanQ));
  if (starts) return starts;

  // 3. Includes query
  const includes = skins.find((s) => s.name.toLowerCase().includes(cleanQ));
  if (includes) return includes;

  return null;
}

/**
 * Returns current IST Date string (YYYY-MM-DD)
 */
export function getISTStoreDate() {
  const now = new Date();
  // IST is UTC + 5:30. Valorant shop resets at 00:00 UTC (5:30 AM IST).
  // If current IST time is before 5:30 AM, it belongs to yesterday's shop cycle.
  const utcHours = now.getUTCHours();
  const utcMinutes = now.getUTCMinutes();
  const isBeforeReset = utcHours === 0 && utcMinutes < 0; // 00:00 UTC reset point

  const dateOffset = isBeforeReset ? -1 : 0;
  const d = new Date(now.getTime() + (5.5 * 60 + dateOffset * 24 * 60) * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

/**
 * Next daily store reset timestamp (Unix seconds)
 */
export function getNextResetTimestamp() {
  const now = new Date();
  const nextReset = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0));
  return Math.floor(nextReset.getTime() / 1000);
}

/**
 * Loads store database
 */
export function loadStoreDb() {
  try {
    if (!fs.existsSync(STORE_DB_FILE)) {
      const initial = { stores: {} };
      fs.writeFileSync(STORE_DB_FILE, JSON.stringify(initial, null, 2));
      return initial;
    }
    return JSON.parse(fs.readFileSync(STORE_DB_FILE, "utf-8"));
  } catch (_) {
    return { stores: {} };
  }
}

/**
 * Saves store database
 */
export function saveStoreDb(db) {
  try {
    fs.writeFileSync(STORE_DB_FILE, JSON.stringify(db, null, 2));
  } catch (err) {
    console.error("[ValorantStore] Error saving store DB:", err);
  }
}

/**
 * Generates or retrieves today's daily store for a user.
 * ALWAYS guarantees at least 1 top-tier Vandal skin!
 */
export async function getDailyStore(userIdOrKey, riotId = "FLUID#Live") {
  const db = loadStoreDb();
  const today = getISTStoreDate();

  // Normalize key: if riotId is provided and contains '#', key by riotId, else userIdOrKey
  const rawId = (riotId && riotId.includes("#")) ? riotId : (userIdOrKey || "FLUID#Live");
  const storeKey = rawId.trim().toLowerCase();

  if (db.stores[storeKey] && db.stores[storeKey].date === today && db.stores[storeKey].skins?.length === 4) {
    return db.stores[storeKey];
  }
  if (userIdOrKey && db.stores[userIdOrKey] && db.stores[userIdOrKey].date === today && db.stores[userIdOrKey].skins?.length === 4) {
    return db.stores[userIdOrKey];
  }

  const allSkins = await getSkinsDatabase();
  if (allSkins.length === 0) {
    throw new Error("Skins database is currently unavailable.");
  }

  // Top tier curated Vandal skins
  const topVandals = allSkins.filter(
    (s) =>
      s.isVandal &&
      (s.name.includes("Kuronami") ||
        s.name.includes("Reaver") ||
        s.name.includes("Prime") ||
        s.name.includes("Araxys") ||
        s.name.includes("ChronoVoid") ||
        s.name.includes("Prelude") ||
        s.name.includes("Glitchpop") ||
        s.name.includes("Gaia") ||
        s.name.includes("Oni") ||
        s.name.includes("Cryostasis") ||
        s.name.includes("Imperium") ||
        s.name.includes("Evori") ||
        s.name.includes("Xerofang") ||
        s.name.includes("Overdrive") ||
        s.name.includes("Neptune"))
  );

  const vandalsPool = topVandals.length > 0 ? topVandals : allSkins.filter((s) => s.isVandal);

  // Top Phantoms / Operators / Sheriffs
  const secondaryWeapons = allSkins.filter(
    (s) =>
      (s.weaponType === "Phantom" || s.weaponType === "Operator" || s.weaponType === "Sheriff") &&
      (s.tier === "Premium" || s.tier === "Exclusive" || s.tier === "Ultra")
  );

  // Top Melee / Knives
  const melees = allSkins.filter((s) => s.isMelee && (s.tier === "Premium" || s.tier === "Exclusive"));

  // Secondary guns (Ghost, Classic, Spectre, Guardian, Outlaw)
  const otherGuns = allSkins.filter(
    (s) =>
      !s.isVandal &&
      !s.isMelee &&
      (s.weaponType === "Ghost" ||
        s.weaponType === "Classic" ||
        s.weaponType === "Spectre" ||
        s.weaponType === "Guardian" ||
        s.weaponType === "Outlaw")
  );

  // Pick deterministic/random daily selection for today based on this account's storeKey
  const seedStr = `${storeKey}_${today}`;
  let seedNum = 0;
  for (let i = 0; i < seedStr.length; i++) {
    seedNum = (seedNum * 31 + seedStr.charCodeAt(i)) >>> 0;
  }

  const pickFrom = (arr, offset = 0) => {
    const idx = (seedNum + offset) % arr.length;
    return arr[idx];
  };

  const vandalSkin = pickFrom(vandalsPool, 1);
  const secondarySkin = pickFrom(secondaryWeapons.length > 0 ? secondaryWeapons : allSkins, 7);
  const meleeSkin = pickFrom(melees.length > 0 ? melees : allSkins, 13);
  const otherSkin = pickFrom(otherGuns.length > 0 ? otherGuns : allSkins, 19);

  const chosenSkins = [vandalSkin, secondarySkin, meleeSkin, otherSkin].filter(Boolean);

  const cleanRiotId = (riotId && riotId.includes("#")) ? riotId : (userIdOrKey || "FLUID#Live");
  const storeEntry = {
    userId: userIdOrKey,
    riotId: cleanRiotId,
    storeKey,
    date: today,
    generatedAt: Date.now(),
    totalPrice: chosenSkins.reduce((sum, s) => sum + (s.price || 0), 0),
    skins: chosenSkins,
  };

  db.stores[storeKey] = storeEntry;
  if (userIdOrKey && userIdOrKey !== storeKey) {
    db.stores[userIdOrKey] = storeEntry;
  }
  saveStoreDb(db);
  return storeEntry;
}

/**
 * Sets custom 4 skins for a user's store
 */
export async function setCustomStore(userIdOrKey, riotId, skinQueries) {
  const resolved = [];
  for (const q of skinQueries) {
    if (!q || !q.trim()) continue;
    const skin = await searchSkin(q.trim());
    if (skin) resolved.push(skin);
  }

  if (resolved.length < 1) {
    throw new Error("Koi bhi skin identify nahi hui! Please check skin names.");
  }

  // Ensure exactly 4 skins by filling if less than 4
  const allSkins = await getSkinsDatabase();
  while (resolved.length < 4) {
    const randomSkin = allSkins[Math.floor(Math.random() * allSkins.length)];
    if (!resolved.some((s) => s.uuid === randomSkin.uuid)) {
      resolved.push(randomSkin);
    }
  }

  const db = loadStoreDb();
  const today = getISTStoreDate();
  const rawId = (riotId && riotId.includes("#")) ? riotId : (userIdOrKey || "FLUID#Live");
  const storeKey = rawId.trim().toLowerCase();

  const storeEntry = {
    userId: userIdOrKey,
    riotId: rawId,
    storeKey,
    date: today,
    generatedAt: Date.now(),
    totalPrice: resolved.reduce((sum, s) => sum + (s.price || 0), 0),
    skins: resolved.slice(0, 4),
  };

  db.stores[storeKey] = storeEntry;
  if (userIdOrKey && userIdOrKey !== storeKey) {
    db.stores[userIdOrKey] = storeEntry;
  }
  saveStoreDb(db);
  storeShowcaseCache.delete(storeKey);
  if (userIdOrKey) storeShowcaseCache.delete(userIdOrKey.toLowerCase());
  return storeEntry;
}

const storeShowcaseCache = new Map();

export function clearStoreCache(key) {
  if (key) {
    storeShowcaseCache.delete(key.toLowerCase());
  } else {
    storeShowcaseCache.clear();
  }
}

/**
 * Generates a unified 2x2 high-res Valorant Store Showcase image (1200x680)
 * containing all 4 daily weapon skins with tier badges, weapon renders, and VP prices.
 */
export async function generateStoreShowcase(store, riotId = "FLUID#Live") {
  const cleanKey = (store.storeKey || riotId || "FLUID#Live").trim().toLowerCase();
  const cacheKey = `${cleanKey}_${store.date || getISTStoreDate()}`;
  if (storeShowcaseCache.has(cacheKey)) {
    return storeShowcaseCache.get(cacheKey);
  }

  const W = 1200;
  const H = 680;
  const skins = (store.skins || []).slice(0, 4);

  const cardCoords = [
    { x: 20, y: 80, w: 570, h: 280 },
    { x: 610, y: 80, w: 570, h: 280 },
    { x: 20, y: 380, w: 570, h: 280 },
    { x: 610, y: 380, w: 570, h: 280 },
  ];

  let svgCards = "";
  const weaponComposites = [];

  for (let i = 0; i < skins.length; i++) {
    const s = skins[i];
    const c = cardCoords[i];
    const accent = s.color || "#ff4655";
    const isVandal = s.isVandal;

    // Card background SVG
    svgCards += `
      <!-- Card ${i + 1} Container -->
      <g transform="translate(${c.x}, ${c.y})">
        <!-- Card Base -->
        <rect width="${c.w}" height="${c.h}" rx="10" fill="#121b24" stroke="${accent}" stroke-width="${isVandal ? "2.5" : "1.5"}" stroke-opacity="${isVandal ? "0.9" : "0.5"}" />
        <rect width="${c.w}" height="${c.h}" rx="10" fill="url(#cardGrad_${i})" />

        <!-- Accent Top Line -->
        <rect x="0" y="0" width="${c.w}" height="4" rx="2" fill="${accent}" />

        <!-- Radial Weapon Glow -->
        <circle cx="${c.w / 2}" cy="130" r="140" fill="${accent}" fill-opacity="${isVandal ? "0.22" : "0.14"}" filter="url(#blurGlow)" />

        <!-- Corner Accents -->
        <polygon points="${c.w - 80},0 ${c.w},0 ${c.w},80" fill="${accent}" fill-opacity="0.12" />
        <line x1="12" y1="12" x2="36" y2="12" stroke="${accent}" stroke-width="2" stroke-opacity="0.8" />
        <line x1="12" y1="12" x2="12" y2="36" stroke="${accent}" stroke-width="2" stroke-opacity="0.8" />

        <!-- Weapon Category Tag (Top-Left) -->
        <rect x="18" y="16" width="90" height="22" rx="4" fill="${accent}" fill-opacity="0.2" stroke="${accent}" stroke-width="1" />
        <text x="63" y="31" font-family="DejaVu Sans, Arial, sans-serif" font-size="11" font-weight="bold" fill="#ffffff" text-anchor="middle" letter-spacing="1.5">
          ${isVandal ? "FEATURED" : s.weaponType?.toUpperCase() || "WEAPON"}
        </text>

        <!-- Tier Name (Top-Right) -->
        <text x="${c.w - 20}" y="32" font-family="DejaVu Sans, Arial, sans-serif" font-size="12" font-weight="bold" fill="${accent}" text-anchor="end" letter-spacing="1">
          ${s.tier?.toUpperCase()} EDITION
        </text>

        <!-- Bottom Info Panel -->
        <rect x="0" y="${c.h - 68}" width="${c.w}" height="68" rx="0" fill="#090e13" fill-opacity="0.9" />
        <line x1="0" y1="${c.h - 68}" x2="${c.w}" y2="${c.h - 68}" stroke="${accent}" stroke-width="1" stroke-opacity="0.4" />

        <!-- Skin Name -->
        <text x="20" y="${c.h - 38}" font-family="DejaVu Sans, Arial, sans-serif" font-size="17" font-weight="bold" fill="#ffffff">
          ${(s.name || "Weapon Skin").replace(/&/g, "&amp;")}
        </text>
        <text x="20" y="${c.h - 16}" font-family="DejaVu Sans, Arial, sans-serif" font-size="12" font-weight="normal" fill="#8899a6">
          ${s.weaponType || "Weapon"} • ${s.tier || "Standard"} Collection
        </text>

        <!-- Price Badge (Bottom-Right) -->
        <rect x="${c.w - 140}" y="${c.h - 52}" width="122" height="34" rx="6" fill="#1b2733" stroke="${accent}" stroke-width="1.2" />
        <circle cx="${c.w - 122}" cy="${c.h - 35}" r="8" fill="#e6af2e" />
        <text x="${c.w - 122}" y="${c.h - 31}" font-family="DejaVu Sans, Arial, sans-serif" font-size="10" font-weight="900" fill="#000000" text-anchor="middle">V</text>
        <text x="${c.w - 70}" y="${c.h - 30}" font-family="DejaVu Sans, Arial, sans-serif" font-size="14" font-weight="bold" fill="#ffffff" text-anchor="middle">
          ${(s.price || 1775).toLocaleString()} VP
        </text>
      </g>
    `;

    // Fetch and resize weapon render
    try {
      const res = await fetch(s.icon);
      if (res.ok) {
        const rawBuf = Buffer.from(await res.arrayBuffer());
        const resized = await sharp(rawBuf)
          .resize(480, 160, {
            fit: "inside",
            background: { r: 0, g: 0, b: 0, alpha: 0 },
          })
          .toBuffer();

        const meta = await sharp(resized).metadata();
        const posX = c.x + Math.round((c.w - meta.width) / 2);
        const posY = c.y + 44 + Math.round((168 - meta.height) / 2);

        weaponComposites.push({
          input: resized,
          left: posX,
          top: posY,
        });
      }
    } catch (e) {
      console.error("[ValorantStore] Error loading weapon icon:", e.message);
    }
  }

  const cleanDisplayId = (riotId || store.riotId || "FLUID#Live").toUpperCase();

  // Base SVG Canvas
  const baseSvg = `
  <svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="bgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#0a0f14" />
        <stop offset="50%" stop-color="#0e161f" />
        <stop offset="100%" stop-color="#06090d" />
      </linearGradient>

      <filter id="blurGlow" x="-50%" y="-50%" width="200%" height="200%">
        <feGaussianBlur stdDeviation="30" />
      </filter>

      ${skins.map((s, i) => `
        <linearGradient id="cardGrad_${i}" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="${s.color || "#ff4655"}" stop-opacity="0.08" />
          <stop offset="100%" stop-color="#000000" stop-opacity="0.4" />
        </linearGradient>
      `).join("")}
    </defs>

    <!-- Background -->
    <rect width="${W}" height="${H}" fill="url(#bgGrad)" />

    <!-- Top Header -->
    <rect x="0" y="0" width="${W}" height="64" fill="#0d141b" />
    <line x1="0" y1="64" x2="${W}" y2="64" stroke="#ff4655" stroke-width="2" />

    <!-- Header Logo & Title -->
    <rect x="24" y="16" width="32" height="32" rx="4" fill="#ff4655" />
    <polygon points="34,22 46,22 46,34 40,40 34,40" fill="#ffffff" />
    <text x="68" y="38" font-family="DejaVu Sans, Arial, sans-serif" font-size="20" font-weight="900" fill="#ffffff" letter-spacing="1">
      VALORANT DAILY STORE // ${cleanDisplayId}
    </text>
    <text x="${W - 24}" y="38" font-family="DejaVu Sans, Arial, sans-serif" font-size="14" font-weight="bold" fill="#ff4655" text-anchor="end" letter-spacing="1.5">
      // RESETS DAILY AT 5:30 AM IST
    </text>

    <!-- Render Cards -->
    ${svgCards}
  </svg>
  `;

  try {
    const finalImg = await sharp(Buffer.from(baseSvg))
      .composite(weaponComposites)
      .png()
      .toBuffer();

    storeShowcaseCache.set(cacheKey, finalImg);
    return finalImg;
  } catch (err) {
    console.error("[ValorantStore] Error building showcase image:", err);
    return null;
  }
}

/**
 * Builds rich Store Embed with unified 4-skin showcase banner.
 * Completely eliminates multi-embed clutter and ensures crystal-clear visibility.
 */
export async function buildStoreEmbeds(user, account, store, options = {}) {
  const resetSec = getNextResetTimestamp();
  const vandalSkin = store.skins.find((s) => s.isVandal) || store.skins[0];
  const files = [];

  const showcaseBuf = await generateStoreShowcase(store, account?.riotId);
  let showcaseImgUrl = vandalSkin?.icon;
  if (showcaseBuf) {
    const fileName = "valorant_daily_store.png";
    files.push(new AttachmentBuilder(showcaseBuf, { name: fileName }));
    showcaseImgUrl = `attachment://${fileName}`;
  }

  const s1 = store.skins[0];
  const s2 = store.skins[1];
  const s3 = store.skins[2];
  const s4 = store.skins[3];

  const unlinkedNotice = options.isUnlinked
    ? `💡 *Showing **${account.riotId}** store by default! Apna personal store dekhne ke liye click karein **[ 🔗 Connect Valorant Account ]** neeche!*\n\n`
    : "";

  const mainEmbed = new EmbedBuilder()
    .setColor(vandalSkin?.color || "#ff4655")
    .setAuthor({
      name: `${user.globalName || user.username || "Valorant Agent"} • Daily Weapon Store`,
      iconURL: user.displayAvatarURL ? user.displayAvatarURL({ dynamic: true }) : undefined,
    })
    .setTitle(`🛒 VALORANT DAILY STORE • ${account.riotId}`)
    .setDescription(
      `${unlinkedNotice}` +
      `🕒 **Shop Resets:** <t:${resetSec}:R> *(Daily at 5:30 AM IST)*\n` +
      `💰 **Total Shop Cost:** \`${store.totalPrice.toLocaleString()} VP\`\n\n` +
      `🔥 **TODAY'S 4 WEAPON OFFERS:**\n` +
      `• ${s1?.isVandal ? "💥" : "🎯"} **${s1?.name || "Weapon"}** — \`${(s1?.price || 1775).toLocaleString()} VP\` (*${s1?.tier || "Standard"}*)\n` +
      `• ${s2?.isVandal ? "💥" : "🎯"} **${s2?.name || "Weapon"}** — \`${(s2?.price || 1775).toLocaleString()} VP\` (*${s2?.tier || "Standard"}*)\n` +
      `• ${s3?.isMelee ? "🔪" : "🎯"} **${s3?.name || "Weapon"}** — \`${(s3?.price || 1775).toLocaleString()} VP\` (*${s3?.tier || "Standard"}*)\n` +
      `• 🎯 **${s4?.name || "Weapon"}** — \`${(s4?.price || 1775).toLocaleString()} VP\` (*${s4?.tier || "Standard"}*)\n\n` +
      `👇 *High-resolution in-game weapon cards rendered below:*`
    )
    .setImage(showcaseImgUrl)
    .setFooter({
      text: "Fluid Ki Public • Valorant Daily Store • Resets Daily at 5:30 AM IST",
      iconURL: "https://media.valorant-api.com/contenttiers/e046854e-406c-37f4-6607-19a9ba8426fc/displayicon.png",
    })
    .setTimestamp();

  return {
    embeds: [mainEmbed],
    files,
  };
}

/**
 * Builds clean action buttons for store view
 */
export function buildStoreComponents(account, options = {}) {
  const riotId = account?.riotId || "FLUID#Live";
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`btn_val_store_refresh_${riotId}`)
      .setLabel("Refresh Store")
      .setEmoji("🔄")
      .setStyle(ButtonStyle.Primary)
  );

  if (account?.riotId?.toLowerCase() !== "fluid#live") {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId("btn_val_store_fluid")
        .setLabel("Fluid's Store")
        .setEmoji("👑")
        .setStyle(ButtonStyle.Secondary)
    );
  }

  if (options.authorId && options.isUnlinked) {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(`btn_val_link_${options.authorId}`)
        .setLabel("Connect My Account")
        .setEmoji("🔗")
        .setStyle(ButtonStyle.Success)
    );
  } else if (options.authorId && account?.riotId?.toLowerCase() === "fluid#live") {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId("btn_val_store_my")
        .setLabel("My Store")
        .setEmoji("👤")
        .setStyle(ButtonStyle.Secondary)
    );
  }

  row.addComponents(
    new ButtonBuilder()
      .setCustomId("random_veg_dish")
      .setLabel("Foodie Snack")
      .setEmoji("🍕")
      .setStyle(ButtonStyle.Secondary)
  );

  return [row];
}
