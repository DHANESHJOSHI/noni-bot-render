/**
 * valorant-lineups.js
 * Comprehensive Lineups, Pro Crosshairs, Map Callouts & Strats Engine for Fluid Ki Public.
 *
 * Features:
 * - Dynamic SVG + Sharp high-resolution Crosshair reticle renderer.
 * - Dynamic Tactical Blueprint Infographic generator for Agent Lineups.
 * - Pro Crosshairs (Fluid, TenZ, aspas, Demon1, f0rsakeN, Chronicle + Cute/Troll).
 * - Agent Lineups (Sova God Recons, Viper Mollys, Killjoy Setups, Brimstone, Fade).
 * - Official Riot Radar Maps & Site Execution Strats.
 */

import sharp from "sharp";
import {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
} from "discord.js";

// ─── 1. Crosshairs Database ──────────────────────────────────────────────────
export const PRO_CROSSHAIRS = {
  fluid: {
    id: "fluid",
    name: "Fluid (Official Streamer)",
    tag: "👑 Streamer Custom",
    color: "Cyan / Light Green Dot",
    code: "0;P;c;5;o;1;d;1;z;1;f;0;0t;1;0l;2;0v;2;0a;1;0f;0;1b;0",
    description: "Fluid's clean competitive headshot dot crosshair. Compact, ultra-precise, minimal screen clutter.",
  },
  tenz: {
    id: "tenz",
    name: "TenZ (Sentinels)",
    tag: "⚡ VCT Masters Champion",
    color: "Classic Cyan (1-4-2-2)",
    code: "0;s;1;P;c;5;h;0;m;1;0l;4;0v;4;0g;1;0a;1;0f;0;1b;0;S;c;4;o;1",
    description: "Tyson 'TenZ' Ngo's legendary cyan crosshair used in international VCT tournaments. Perfect balance of visibility and spray control.",
  },
  aspas: {
    id: "aspas",
    name: "aspas (Leviatán)",
    tag: "🌪️ World Champion Duelist",
    color: "Solid White (1-4-2-0)",
    code: "0;P;c;1;h;0;0l;4;0o;0;0a;1;0f;0;1b;0",
    description: "Erick 'aspas' Santos's ultra-clean white crosshair. Best for high-FPS aggressive Jett & Reyna entry players.",
  },
  demon1: {
    id: "demon1",
    name: "Demon1 (Champions MVP)",
    tag: "🎯 Champions MVP One-Tap",
    color: "Pure Center Dot",
    code: "0;s;1;P;o;1;d;1;m;1;0b;0;1b;0",
    description: "Max 'Demon1' Mazanov's lethal center-dot reticle. Forces 100% first-bullet accuracy on Vandal and Sheriff.",
  },
  f0rsaken: {
    id: "f0rsaken",
    name: "f0rsakeN (Paper Rex)",
    tag: "🔥 PRX Aggressive Flex",
    color: "Micro White Reticle",
    code: "0;s;1;P;o;1;0t;1;0l;1;0v;1;0g;1;0o;0;0a;1;0f;0;1t;1;1l;1;1v;1;1g;1;1o;0;1a;1;1m;0;1f;0;S;c;0",
    description: "Jason 'f0rsakeN' Susanto's micro reticle. Made for quick flick headshots and frantic site pushes.",
  },
  chronicle: {
    id: "chronicle",
    name: "Chronicle (Fnatic)",
    tag: "🏆 3x International Trophy Winner",
    color: "Cyan Static (1-4-2-0)",
    code: "0;P;c;5;h;0;0l;4;0o;0;0a;1;0f;0;1b;0",
    description: "The most decorated player in Valorant history. Solid, unwavering crosshair for all initiator & flex agents.",
  },
  troll_flower: {
    id: "troll_flower",
    name: "Cute Flower",
    tag: "🌸 Aesthetic & Fun",
    color: "Pink Petals",
    code: "0;P;c;6;o;1;d;1;z;4;f;0;m;1;0t;3;0l;3;0v;3;0g;1;0o;2;0a;1;0f;0;1t;6;1l;1;1v;1;1g;1;1o;3;1a;1;1m;0;1f;0",
    description: "Blooming sakura flower crosshair! Looks super cute in unrated, swiftplay, and fun community customs.",
  },
  troll_heart: {
    id: "troll_heart",
    name: "Sweet Heart",
    tag: "💖 Love & Headshots",
    color: "Red / Hot Pink",
    code: "0;P;c;7;o;0.1;d;1;z;1;a;0;m;1;0t;10;0l;5;0v;5;0g;1;0o;1;0a;1;0f;0;1t;10;1l;3;1v;3;1g;1;1o;2;1a;1;1m;0;1f;0",
    description: "Spread love on the battlefield with heart-shaped headshots! Viral TikTok / YouTube shorts crosshair.",
  },
  troll_glasses: {
    id: "troll_glasses",
    name: "Nerd Spectacles",
    tag: "🤓 200 IQ Lineup Specs",
    color: "Black Spectacles",
    code: "0;s;1;P;c;8;u;000000FF;t;2;o;1;d;1;b;1;z;6;a;0;m;1;0t;3;0l;3;0v;0;0g;1;0o;17;0a;1;0f;0;1t;3;1l;3;1v;0;1g;1;1o;17;1a;1;1m;0;1f;0;S;c;1",
    description: "Big nerd glasses on your screen to calculate the 200 IQ lineup angles with scientific precision!",
  },
};

// ─── 2. Lineups Database ─────────────────────────────────────────────────────
export const AGENT_LINEUPS = {
  sova_ascent_a: {
    id: "sova_ascent_a",
    agent: "Sova",
    map: "Ascent",
    site: "A-Site",
    title: "🏹 Sova • Ascent A-Site God Recon Dart",
    position: "A-Lobby park bench corner (tuck tightly against the left wall)",
    aim: "Align the lower-left HUD charge bar diamond with the antenna tip on the roof.",
    charge: "1 Bounce • 2 Bars Charge",
    landing: "Lands high on A-Site Generator outer roof. Scans Hell, Generator, Wine, and default plant area completely!",
    difficulty: "🟢 Easy (Essential Meta Lineup)",
    videoUrl: "https://www.youtube.com/results?search_query=sova+ascent+a+site+god+recon+dart",
  },
  sova_ascent_b: {
    id: "sova_ascent_b",
    agent: "Sova",
    map: "Ascent",
    site: "B-Site",
    title: "🏹 Sova • Ascent B-Main High Shed Recon Dart",
    position: "B-Main entrance wooden barrels corner (stand directly against the wall).",
    aim: "Place crosshair on top-left window corner of B-Site building roof.",
    charge: "No Bounce • 1 Bar Charge",
    landing: "Lands high on outer B-Site shed. Reveals CT stairs, Market switch, and Lane crossfires immediately.",
    difficulty: "🟢 Very Easy",
    videoUrl: "https://www.youtube.com/results?search_query=sova+ascent+b+main+high+shed+recon",
  },
  viper_bind_b: {
    id: "viper_bind_b",
    agent: "Viper",
    map: "Bind",
    site: "B-Site",
    title: "🐍 Viper • Bind B-Site Post-Plant Snakebite (Safe from Long B)",
    position: "Tuck into the corner of the Long B fountain bench.",
    aim: "Align fuel HUD line with the lower cable of the solar panel.",
    charge: "Standing Left-Click Throw",
    landing: "Lands directly on B-Site Default container plant. Melts defusing enemies in 3.5 seconds!",
    difficulty: "🟡 Medium (Game-Winning)",
    videoUrl: "https://www.youtube.com/results?search_query=viper+bind+b+site+long+post+plant+molly",
  },
  brimstone_ascent_a: {
    id: "brimstone_ascent_a",
    agent: "Brimstone",
    map: "Ascent",
    site: "A-Site",
    title: "🔥 Brimstone • Ascent A-Site Post-Plant Molly (from A-Main)",
    position: "Stand behind A-Main wooden boxes.",
    aim: "Aim at the cloud notch directly above the A-Rafters roofline.",
    charge: "Left Click Throw (Instant)",
    landing: "Covers entire A-Site default plant & corner generator for 7.5 seconds of pure denial.",
    difficulty: "🟢 Easy",
    videoUrl: "https://www.youtube.com/results?search_query=brimstone+ascent+a+site+post+plant+molly",
  },
  killjoy_ascent_b: {
    id: "killjoy_ascent_b",
    agent: "Killjoy",
    map: "Ascent",
    site: "B-Site",
    title: "⚙️ Killjoy • Ascent B-Site Unbreakable Defense Setup",
    position: "Alarmbot on B-Lane entrance, Turret on high double-box overlooking Main.",
    aim: "Hide Nanoswarm 1 inside the B-Main stairs wooden ledge, Nanoswarm 2 at default plant box.",
    charge: "Manual Pop on Spike Plant Audio",
    landing: "Shuts down 5-man B rush cold without taking any direct gunfights. Guarantees round win.",
    difficulty: "⭐ High Impact Competitive Setup",
    videoUrl: "https://www.youtube.com/results?search_query=killjoy+ascent+b+site+lockdown+setup",
  },
  fade_haven_a: {
    id: "fade_haven_a",
    agent: "Fade",
    map: "Haven",
    site: "A-Site",
    title: "👁️ Fade • Haven A-Lobby to A-Site Roof Haunt",
    position: "A-Lobby corner near flower pots.",
    aim: "Aim at the pagoda roof corner notch.",
    charge: "Jump Throw (Single Click)",
    landing: "Lands on top of A-Site Pagoda. Tags entire site, Heaven, and Hell immediately for fast execute.",
    difficulty: "🟡 Medium",
    videoUrl: "https://www.youtube.com/results?search_query=fade+haven+a+site+haunt+lineup",
  },
};

// ─── 3. Map Callouts & Blueprints Database ────────────────────────────────────
export const MAP_CALLOUTS = {
  abyss: {
    id: "abyss",
    name: "Abyss",
    description: "The 11th Valorant map featuring thrilling no-boundary vertical drops, secret jump shortcuts, and 3 high-intensity lanes.",
    keyCallouts:
      "• **A-Site**: Danger Drop, A Tower (Heaven), A Bridge, A Library, Default Plant\n" +
      "• **Mid**: Mid Catwalk, Mid Library, Vent Room, Bend\n" +
      "• **B-Site**: B Tower, B Danger Pit, B Main, B Link, Pocket",
    tips: "Watch out for drop falls! Jett updraft and Omen shadow step can bypass key chokepoints.",
    splash: "https://media.valorant-api.com/maps/224b0a95-48b9-f703-1bd8-67aca101a61f/splash.png",
  },
  sunset: {
    id: "sunset",
    name: "Sunset",
    description: "Los Angeles inspired 2-site map built around intense Mid Courtyard control and tight angle retakes.",
    keyCallouts:
      "• **A-Site**: A Main, A Lobby, A Elbow, A Link, A Alley, Default Plant\n" +
      "• **Mid**: Mid Courtyard, Mid Top, Mid Tiles, B Market\n" +
      "• **B-Site**: B Main, B Boba (Drop), B Pillar, B Site, Backsite",
    tips: "Control Mid Tiles early. A smoke on Market allows seamless splits into B-Site.",
    splash: "https://media.valorant-api.com/maps/92584fbe-486a-b1b2-9faa-39b0f486b498/splash.png",
  },
  lotus: {
    id: "lotus",
    name: "Lotus",
    description: "Western Ghats, India setting! 3-Site map with revolving doors, a destructible stone wall, and silent drops.",
    keyCallouts:
      "• **A-Site**: A Root, A Rubble, A Tree (Door), A Top, A Drop\n" +
      "• **B-Site**: B Pillars, B Main, B Link\n" +
      "• **C-Site**: C Mound, C Main, C Bend, C Gravel, C Hall",
    tips: "Rotate through revolving doors carefully. Fade and Killjoy dominate C-Site hold.",
    splash: "https://media.valorant-api.com/maps/2fe4ed3a-450a-948b-6d6e-e82e7400e206/splash.png",
  },
  ascent: {
    id: "ascent",
    name: "Ascent",
    description: "The classic competitive gold standard in Venice, Italy. Heavy Mid control dictates round wins.",
    keyCallouts:
      "• **A-Site**: A Main, A Rafters (Heaven), Hell, Generator, Wine, Tree (Door)\n" +
      "• **Mid**: Mid Courtyard, Pizza, Catwalk, Bottom Mid, Market\n" +
      "• **B-Site**: B Main, B Lane, B Backsite, B Stairs, B Logs",
    tips: "Sova and Killjoy are almost mandatory. Closing Market and Tree doors secures fast plants.",
    splash: "https://media.valorant-api.com/maps/7eaecc1b-4337-bbf6-6ab9-04b8f06b3319/splash.png",
  },
  bind: {
    id: "bind",
    name: "Bind",
    description: "Morocco setting with no Mid lane! Features two one-way teleport chambers for lightning fast rotations.",
    keyCallouts:
      "• **A-Site**: A Short, Showers (Bath), A Lamps (U-Hall), A Tower (Heaven), Triple\n" +
      "• **B-Site**: B Short (Hookah), B Long, Garden, Elbow, B Backsite, Container",
    tips: "Viper and Brimstone mollys rule both post-plants. Fake TP audio distracts rotations.",
    splash: "https://media.valorant-api.com/maps/2c9d57ec-4431-9c5e-2939-8f9ef6dd5cba/splash.png",
  },
  haven: {
    id: "haven",
    name: "Haven",
    description: "Thimphu, Bhutan setting! 3 bomb sites (A, B, C) requiring dynamic defense rotations and patient lurkers.",
    keyCallouts:
      "• **A-Site**: A Long, A Short (Sewers), A Lobby, A Tower (Heaven), Hell\n" +
      "• **B-Site**: B Site, Mid Window, Mid Courtyard, Backsite\n" +
      "• **C-Site**: C Long, C Short (Garage), C Link, C Platform, Logs",
    tips: "Controlling Garage is the key to breaking defense on B and C sites simultaneously.",
    splash: "https://media.valorant-api.com/maps/2bee0c3d-442b-e792-6042-7296e4c85469/splash.png",
  },
};

// ─── 4. Site Execution Strats Database ───────────────────────────────────────
export const SITE_STRATS = {
  ascent_a: {
    id: "ascent_a",
    map: "Ascent",
    site: "A-Site",
    title: "⚡ Ascent A-Site Fast Split Execution",
    composition: "Omen/Astra, Sova, Jett/Reyna, Killjoy, KAY/O",
    steps: [
      "1. **Smokes**: Drop smokes on **A Rafters (Heaven)** + **A Tree** simultaneously at 1:40.",
      "2. **Information**: Sova casts God Recon Dart onto Generator roof; KAY/O knives A-Site to suppress Sentinel utility.",
      "3. **Entry**: Jett dashes onto Generator corner with flash cover; close A-Tree mechanical door immediately to isolate site.",
      "4. **Plant**: Plant default open to A-Main.",
      "5. **Post-Plant Setup**: 2 players hold A-Main with Brimstone/Sova mollys, 1 player anchors Wine crossfire, 1 holds Tree door.",
    ],
  },
  bind_b: {
    id: "bind_b",
    map: "Bind",
    site: "B-Site",
    title: "⚡ Bind B-Site Hookah & Long B Pincer Attack",
    composition: "Brimstone/Viper, Raze, Skye/Fade, Cypher, Sova",
    steps: [
      "1. **Smokes**: Brimstone smokes **B Tower (Elbow/CT)** and **B Backsite** container.",
      "2. **Clear Hookah**: Raze sends Boombot through Hookah window; Fade sends Prowler to clear corners.",
      "3. **Long B Pinch**: Long B team flashes Garden and entries simultaneously as Hookah drops.",
      "4. **Plant**: Safe plant behind B-Site green container.",
      "5. **Post-Plant Setup**: Fall back to Long B Fountain bench for Viper Snakebite / Brimstone Incendiary lineup.",
    ],
  },
};

// ─── 5. Dynamic High-Definition Image Generators ────────────────────────────

/**
 * Generates an in-game authentic Crosshair Preview PNG Buffer using Sharp & SVG.
 */
export async function generateCrosshairImage(crosshair) {
  const type = crosshair.id;
  let crosshairSvg = "";

  if (type === "fluid") {
    crosshairSvg = `
      <!-- Fluid Dot + Subtle Ticks -->
      <circle cx="250" cy="140" r="3.2" fill="#00f0ff" stroke="#000000" stroke-width="1.2"/>
      <line x1="250" y1="130" x2="250" y2="133" stroke="#00f0ff" stroke-width="1.5"/>
      <line x1="250" y1="147" x2="250" y2="150" stroke="#00f0ff" stroke-width="1.5"/>
      <line x1="240" y1="140" x2="243" y2="140" stroke="#00f0ff" stroke-width="1.5"/>
      <line x1="257" y1="140" x2="260" y2="140" stroke="#00f0ff" stroke-width="1.5"/>
    `;
  } else if (type === "tenz") {
    crosshairSvg = `
      <!-- TenZ Cyan 1-4-2-2 -->
      <line x1="250" y1="125" x2="250" y2="135" stroke="#000000" stroke-width="4" stroke-linecap="square"/>
      <line x1="250" y1="145" x2="250" y2="155" stroke="#000000" stroke-width="4" stroke-linecap="square"/>
      <line x1="235" y1="140" x2="245" y2="140" stroke="#000000" stroke-width="4" stroke-linecap="square"/>
      <line x1="255" y1="140" x2="265" y2="140" stroke="#000000" stroke-width="4" stroke-linecap="square"/>
      <line x1="250" y1="125" x2="250" y2="135" stroke="#00ffff" stroke-width="2.2"/>
      <line x1="250" y1="145" x2="250" y2="155" stroke="#00ffff" stroke-width="2.2"/>
      <line x1="235" y1="140" x2="245" y2="140" stroke="#00ffff" stroke-width="2.2"/>
      <line x1="255" y1="140" x2="265" y2="140" stroke="#00ffff" stroke-width="2.2"/>
    `;
  } else if (type === "aspas") {
    crosshairSvg = `
      <!-- aspas Solid White 1-4-2-0 -->
      <line x1="250" y1="130" x2="250" y2="140" stroke="#000000" stroke-width="4" stroke-linecap="square"/>
      <line x1="250" y1="140" x2="250" y2="150" stroke="#000000" stroke-width="4" stroke-linecap="square"/>
      <line x1="240" y1="140" x2="250" y2="140" stroke="#000000" stroke-width="4" stroke-linecap="square"/>
      <line x1="250" y1="140" x2="260" y2="140" stroke="#000000" stroke-width="4" stroke-linecap="square"/>
      <line x1="250" y1="130" x2="250" y2="140" stroke="#ffffff" stroke-width="2.2"/>
      <line x1="250" y1="140" x2="250" y2="150" stroke="#ffffff" stroke-width="2.2"/>
      <line x1="240" y1="140" x2="250" y2="140" stroke="#ffffff" stroke-width="2.2"/>
      <line x1="250" y1="140" x2="260" y2="140" stroke="#ffffff" stroke-width="2.2"/>
    `;
  } else if (type === "demon1") {
    crosshairSvg = `
      <!-- Demon1 One-Tap Center Dot -->
      <circle cx="250" cy="140" r="3" fill="#ffffff" stroke="#000000" stroke-width="1.2"/>
    `;
  } else if (type === "troll_flower") {
    crosshairSvg = `
      <!-- Cute Sakura Flower -->
      <circle cx="250" cy="133" r="4.5" fill="#ff77a9" opacity="0.9"/>
      <circle cx="250" cy="147" r="4.5" fill="#ff77a9" opacity="0.9"/>
      <circle cx="243" cy="140" r="4.5" fill="#ff77a9" opacity="0.9"/>
      <circle cx="257" cy="140" r="4.5" fill="#ff77a9" opacity="0.9"/>
      <circle cx="250" cy="140" r="2.5" fill="#ffffff" stroke="#000" stroke-width="0.8"/>
    `;
  } else if (type === "troll_heart") {
    crosshairSvg = `
      <!-- Sweet Red Heart -->
      <path d="M250,146 A4,4 0 0,0 242,138 A4,4 0 0,0 250,146 A4,4 0 0,0 258,138 A4,4 0 0,0 250,146 Z" fill="#ff2a5f" stroke="#000" stroke-width="1" transform="scale(1.4) translate(-71, -40)"/>
    `;
  } else if (type === "troll_glasses") {
    crosshairSvg = `
      <!-- Nerd Glasses -->
      <circle cx="241" cy="140" r="7" fill="none" stroke="#22c55e" stroke-width="2"/>
      <circle cx="259" cy="140" r="7" fill="none" stroke="#22c55e" stroke-width="2"/>
      <line x1="248" y1="140" x2="252" y2="140" stroke="#22c55e" stroke-width="2"/>
    `;
  } else {
    // Default Clean Cross
    crosshairSvg = `
      <line x1="250" y1="130" x2="250" y2="150" stroke="#00ffff" stroke-width="2"/>
      <line x1="240" y1="140" x2="260" y2="140" stroke="#00ffff" stroke-width="2"/>
    `;
  }

  const svg = `
  <svg width="500" height="280" viewBox="0 0 500 280" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="cardBg" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#0b1219" />
        <stop offset="100%" stop-color="#14212e" />
      </linearGradient>
    </defs>
    <!-- Background Card -->
    <rect width="500" height="280" fill="url(#cardBg)" rx="14" stroke="#223344" stroke-width="1.5"/>

    <!-- Header Banner -->
    <rect x="0" y="0" width="500" height="42" fill="#0f1923" rx="14 14 0 0"/>
    <rect x="0" y="40" width="500" height="2" fill="#ff4655"/>
    <text x="20" y="27" font-family="sans-serif" font-size="14" font-weight="900" fill="#ffffff" letter-spacing="1">🎯 ${crosshair.name.toUpperCase()} RETICLE</text>
    <text x="480" y="26" font-family="sans-serif" font-size="11" font-weight="bold" fill="#38bdf8" text-anchor="end">${crosshair.color}</text>

    <!-- Crosshair Target Sightbox -->
    <rect x="25" y="55" width="450" height="170" fill="#080d13" rx="8" stroke="#1a2938" stroke-width="1.5"/>

    <!-- Subtle Range Grid -->
    <line x1="25" y1="140" x2="475" y2="140" stroke="#162534" stroke-width="1" stroke-dasharray="3,5"/>
    <line x1="250" y1="55" x2="250" y2="225" stroke="#162534" stroke-width="1" stroke-dasharray="3,5"/>

    <!-- Enemy Head Silhouette at Headshot Level -->
    <ellipse cx="250" cy="140" rx="26" ry="34" fill="#13202e" stroke="#2d4257" stroke-width="1.5"/>
    <circle cx="250" cy="140" r="7" fill="none" stroke="#ff4655" stroke-width="1" stroke-dasharray="2,2" opacity="0.6"/>

    <!-- The Exact Rendered Crosshair -->
    ${crosshairSvg}

    <!-- In-Game 1-Click Code Box at Bottom -->
    <rect x="25" y="235" width="450" height="32" fill="#0f1923" rx="6" stroke="#25384d" stroke-width="1"/>
    <text x="35" y="256" font-family="monospace" font-size="11" font-weight="bold" fill="#38bdf8">CODE: ${crosshair.code.slice(0, 52)}...</text>
    <text x="465" y="255" font-family="sans-serif" font-size="10" font-weight="bold" fill="#4ade80" text-anchor="end">1-CLICK IMPORT</text>
  </svg>
  `;

  return await sharp(Buffer.from(svg)).png().toBuffer();
}

/**
 * Generates an informative Tactical Lineup Blueprint Infographic using Sharp & SVG.
 */
export async function generateLineupBlueprintImage(lineup) {
  const svg = `
  <svg width="600" height="350" viewBox="0 0 600 350" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#0f1923" />
        <stop offset="100%" stop-color="#152433" />
      </linearGradient>
      <linearGradient id="accent" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="#ff4655" />
        <stop offset="100%" stop-color="#38bdf8" />
      </linearGradient>
    </defs>
    <!-- Card Frame -->
    <rect width="600" height="350" fill="url(#bg)" rx="16" stroke="#223344" stroke-width="1.5"/>
    <rect x="0" y="0" width="6" height="350" fill="url(#accent)"/>

    <!-- Title Bar -->
    <text x="30" y="36" font-family="sans-serif" font-size="17" font-weight="900" fill="#ffffff" letter-spacing="1">${lineup.title.toUpperCase()}</text>
    <text x="30" y="56" font-family="sans-serif" font-size="12" fill="#94a3b8">Map: ${lineup.map} • Site: ${lineup.site} • Difficulty: ${lineup.difficulty}</text>

    <!-- Step 1: Standing Position -->
    <rect x="25" y="75" width="265" height="110" rx="8" fill="#0d1822" stroke="#203448" stroke-width="1.5"/>
    <text x="40" y="100" font-family="sans-serif" font-size="12" font-weight="bold" fill="#ff4655">📍 STEP 1: STANDING POSITION</text>
    <text x="40" y="125" font-family="sans-serif" font-size="11" font-weight="bold" fill="#f1f5f9">${lineup.position.slice(0, 36)}</text>
    <text x="40" y="145" font-family="sans-serif" font-size="10.5" fill="#94a3b8">${lineup.position.slice(36, 75) || "Tuck firmly against wall"}</text>
    <text x="40" y="165" font-family="sans-serif" font-size="10" fill="#4ade80">✓ Lock position before aiming</text>

    <!-- Step 2: Aim Alignment -->
    <rect x="310" y="75" width="265" height="110" rx="8" fill="#0d1822" stroke="#203448" stroke-width="1.5"/>
    <text x="325" y="100" font-family="sans-serif" font-size="12" font-weight="bold" fill="#38bdf8">🎯 STEP 2: HUD / AIM ALIGNMENT</text>
    <text x="325" y="125" font-family="sans-serif" font-size="11" font-weight="bold" fill="#f1f5f9">${lineup.aim.slice(0, 36)}</text>
    <text x="325" y="145" font-family="sans-serif" font-size="10.5" fill="#94a3b8">${lineup.aim.slice(36, 75) || "Line up with roof edge/cloud"}</text>
    <text x="325" y="165" font-family="sans-serif" font-size="10" fill="#38bdf8">✓ Precision reference point</text>

    <!-- Step 3: Power & Bounce -->
    <rect x="25" y="200" width="265" height="110" rx="8" fill="#0d1822" stroke="#203448" stroke-width="1.5"/>
    <text x="40" y="225" font-family="sans-serif" font-size="12" font-weight="bold" fill="#facc15">⚡ STEP 3: CHARGE &amp; BOUNCE</text>
    <text x="40" y="252" font-family="sans-serif" font-size="13" font-weight="900" fill="#22c55e">${lineup.charge}</text>
    <text x="40" y="275" font-family="sans-serif" font-size="10.5" fill="#94a3b8">Do not move during mouse release</text>
    <text x="40" y="295" font-family="sans-serif" font-size="10" fill="#facc15">✓ Perfect trajectory lock</text>

    <!-- Step 4: Landing & Coverage -->
    <rect x="310" y="200" width="265" height="110" rx="8" fill="#0d1822" stroke="#203448" stroke-width="1.5"/>
    <text x="325" y="225" font-family="sans-serif" font-size="12" font-weight="bold" fill="#c084fc">💥 STEP 4: IMPACT &amp; SCAN</text>
    <text x="325" y="250" font-family="sans-serif" font-size="11" font-weight="bold" fill="#f1f5f9">${lineup.landing.slice(0, 36)}</text>
    <text x="325" y="270" font-family="sans-serif" font-size="10.5" fill="#94a3b8">${lineup.landing.slice(36, 75) || "Full site denial / scan coverage"}</text>
    <text x="325" y="295" font-family="sans-serif" font-size="10" fill="#4ade80">✓ Round-Winning Advantage</text>

    <!-- Footer Bar -->
    <text x="30" y="335" font-family="sans-serif" font-size="10" fill="#64748b">Fluid Ki Public • Real-Time Lineup Blueprint • Click Video Button below for 15s Tutorial</text>
  </svg>
  `;

  return await sharp(Buffer.from(svg)).png().toBuffer();
}

// ─── 6. Embed & Component Builders ──────────────────────────────────────────

/**
 * Builds the Master Pinned Guide Embed for #🗺️・lineups-and-strats
 */
export function buildLineupsHubEmbed() {
  const embed = new EmbedBuilder()
    .setColor(0xfa4454) // Valorant Red
    .setTitle("🗺️ VALORANT LINEUPS, PRO CROSSHAIRS & STRATS HUB • FLUID KI PUBLIC")
    .setDescription(
      `Welcome to the **Official Valorant Tactical Hub**! 🎯✨\n\n` +
      `Yahan aapko game ke top **Agent Lineups**, VCT Pros ke **1-Click Crosshair Codes**, **Map Callouts**, aur **Site Execution Strats** milenge.\n\n` +
      `Neeche diye gaye buttons ya commands se instant guides unlock karein!`
    )
    .setImage("https://images.contentstack.io/v3/assets/bltb6530b271fddd0b1/blt72d17c7689c3bc8a/665f8c6eb53e7f9dc8e75db7/Val_EP9A1_Social_Hero_Map_Abyss_1920x1080.jpg")
    .addFields(
      {
        name: "🎯 1-Click Pro Crosshairs",
        value: "• **Fluid's Custom Dot**, TenZ, aspas, Demon1, f0rsakeN, Chronicle\n• Plus funny/cute crosshairs (Flower, Heart, Nerd Glasses)!\n• *Command:* `!crosshair tenz` ya `!crosshair fluid`",
        inline: false,
      },
      {
        name: "🏹 Agent Lineups & Setups",
        value: "• **Sova** God Recons, **Viper** Post-Plant Mollys, **Killjoy** B-Site Setups, **Brimstone** Incendiary, **Fade** Haunts.\n• *Command:* `!lineup sova ascent` ya `!lineup viper bind`",
        inline: false,
      },
      {
        name: "🗺️ Radar Blueprints & Map Callouts",
        value: "• Sabhi competitive maps ke official radar callouts: **Abyss, Sunset, Lotus, Ascent, Bind, Haven**.\n• *Command:* `!map abyss` ya `!map lotus`",
        inline: false,
      },
      {
        name: "💡 Site Executions & Pro Strats",
        value: "• Smoke timings, flash pathing, default plant positions, and post-plant defense crossfires.\n• *Command:* `!strat ascent` ya `!strat bind`",
        inline: false,
      }
    )
    .setFooter({
      text: "Fluid Ki Public • Real-Time Tactical Guide • Click buttons below to browse",
      iconURL: "https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04/27/largeicon.png",
    })
    .setTimestamp();

  return embed;
}

/**
 * Builds Main Action Row Buttons for the Pinned Hub
 */
export function buildLineupsHubComponents() {
  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("btn_strat_crosshairs")
      .setLabel("Pro Crosshairs")
      .setEmoji("🎯")
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId("btn_strat_lineups")
      .setLabel("Agent Lineups")
      .setEmoji("🏹")
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId("btn_strat_maps")
      .setLabel("Map Callouts")
      .setEmoji("🗺️")
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId("btn_strat_execs")
      .setLabel("Site Strats")
      .setEmoji("💡")
      .setStyle(ButtonStyle.Primary)
  );

  return [row1];
}

/**
 * Builds Crosshair Display Embed with Real Generated PNG Reticle
 */
export async function buildCrosshairEmbed(key = "fluid") {
  const item = PRO_CROSSHAIRS[key.toLowerCase()] || PRO_CROSSHAIRS.fluid;
  const imageBuffer = await generateCrosshairImage(item);

  const embed = new EmbedBuilder()
    .setColor(0x00f0ff) // Neon Cyan
    .setTitle(`🎯 ${item.name} • Crosshair Preview & Code`)
    .setDescription(
      `**Description:** ${item.description}\n\n` +
      `🎨 **Color/Style:** \`${item.color}\` • **Category:** \`${item.tag}\`\n\n` +
      `📋 **1-Click In-Game Import Code:**\n` +
      `\`\`\`\n${item.code}\n\`\`\`\n` +
      `👉 *Settings ➡️ Crosshair ➡️ Import Profile Code ➡️ Paste this code!*`
    )
    .setImage("attachment://crosshair_preview.png")
    .setFooter({
      text: "Fluid Ki Public • Real Crosshair Reticle Preview • Select below to switch",
      iconURL: "https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04/27/largeicon.png",
    })
    .setTimestamp();

  const selectMenu = new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId("select_strat_crosshair")
      .setPlaceholder("🎯 Switch Crosshair Profile...")
      .addOptions(
        Object.entries(PRO_CROSSHAIRS).map(([k, v]) =>
          new StringSelectMenuOptionBuilder()
            .setLabel(v.name)
            .setDescription(`${v.tag} (${v.color})`)
            .setValue(k)
            .setDefault(k === item.id)
        )
      )
  );

  return {
    embed,
    files: [{ attachment: imageBuffer, name: "crosshair_preview.png" }],
    components: [selectMenu],
  };
}

/**
 * Builds Agent Lineup Display Embed with Tactical Blueprint Image & Video Button
 */
export async function buildLineupEmbed(lineupKey = "sova_ascent_a") {
  const item = AGENT_LINEUPS[lineupKey] || AGENT_LINEUPS.sova_ascent_a;
  const imageBuffer = await generateLineupBlueprintImage(item);

  const embed = new EmbedBuilder()
    .setColor(0x3b82f6)
    .setTitle(item.title)
    .setDescription(
      `**Map:** \`${item.map}\` • **Site:** \`${item.site}\` • **Difficulty:** ${item.difficulty}\n\n` +
      `📍 **Step 1 — Standing Position:**\n${item.position}\n\n` +
      `🎯 **Step 2 — Aim / HUD Alignment:**\n${item.aim}\n\n` +
      `⚡ **Step 3 — Bounce & Charge Power:**\n\`${item.charge}\`\n\n` +
      `💥 **Step 4 — Landing Zone & Scan Impact:**\n${item.landing}`
    )
    .setImage("attachment://lineup_blueprint.png")
    .setFooter({
      text: "Fluid Ki Public • Real-Time Lineup Blueprint • Click Video Button below",
      iconURL: "https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04/27/largeicon.png",
    })
    .setTimestamp();

  const buttonRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setLabel("Watch Video Tutorial")
      .setEmoji("🎬")
      .setStyle(ButtonStyle.Link)
      .setURL(item.videoUrl)
  );

  const selectMenu = new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId("select_strat_lineup")
      .setPlaceholder("🏹 Switch Agent Lineup...")
      .addOptions(
        Object.entries(AGENT_LINEUPS).map(([k, v]) =>
          new StringSelectMenuOptionBuilder()
            .setLabel(`${v.agent} • ${v.map} (${v.site})`)
            .setDescription(v.title.slice(0, 50))
            .setValue(k)
            .setDefault(k === item.id)
        )
      )
  );

  return {
    embed,
    files: [{ attachment: imageBuffer, name: "lineup_blueprint.png" }],
    components: [buttonRow, selectMenu],
  };
}

/**
 * Builds Map Callouts & Radar Blueprint Embed
 */
export function buildMapCalloutEmbed(mapKey = "ascent") {
  const item = MAP_CALLOUTS[mapKey.toLowerCase()] || MAP_CALLOUTS.ascent;

  const embed = new EmbedBuilder()
    .setColor(0x10b981)
    .setTitle(`🗺️ ${item.name} • Official Radar Callouts & Guide`)
    .setDescription(
      `**Overview:** ${item.description}\n\n` +
      `📍 **Essential Competitive Callouts:**\n${item.keyCallouts}\n\n` +
      `💡 **Pro Map Tip:** ${item.tips}`
    )
    .setImage(item.splash)
    .setFooter({
      text: "Fluid Ki Public • Official Riot Map Blueprint • Type !map <name>",
      iconURL: "https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04/27/largeicon.png",
    })
    .setTimestamp();

  const selectMenu = new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId("select_strat_map")
      .setPlaceholder("🗺️ Switch Map Radar Blueprint...")
      .addOptions(
        Object.entries(MAP_CALLOUTS).map(([k, v]) =>
          new StringSelectMenuOptionBuilder()
            .setLabel(v.name)
            .setDescription(`Official Callouts & Strategy for ${v.name}`)
            .setValue(k)
            .setDefault(k === item.id)
        )
      )
  );

  return { embed, files: [], components: [selectMenu] };
}

/**
 * Builds Site Execution Strat Embed
 */
export function buildSiteStratEmbed(stratKey = "ascent_a") {
  const item = SITE_STRATS[stratKey] || SITE_STRATS.ascent_a;

  const embed = new EmbedBuilder()
    .setColor(0xf59e0b)
    .setTitle(item.title)
    .setDescription(
      `**Recommended Agent Composition:** \`${item.composition}\`\n\n` +
      `📋 **Step-by-Step Execution Plan:**\n` +
      item.steps.join("\n\n")
    )
    .setFooter({
      text: "Fluid Ki Public • Competitive Site Execution Strats • Type !strat <map>",
      iconURL: "https://media.valorant-api.com/competitivetiers/03621f52-342b-cf4e-4f86-9350a49c6d04/27/largeicon.png",
    })
    .setTimestamp();

  const selectMenu = new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId("select_strat_exec")
      .setPlaceholder("💡 Switch Site Execution Plan...")
      .addOptions(
        Object.entries(SITE_STRATS).map(([k, v]) =>
          new StringSelectMenuOptionBuilder()
            .setLabel(`${v.map} (${v.site})`)
            .setDescription(v.title.slice(0, 50))
            .setValue(k)
            .setDefault(k === item.id)
        )
      )
  );

  return { embed, files: [], components: [selectMenu] };
}
