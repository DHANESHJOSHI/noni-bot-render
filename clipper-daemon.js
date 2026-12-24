/**
 * clipper-daemon.js
 * Automated Stream Clipper, Cloudflare R2 Uploader & Discord #stream-clips poster.
 * Runs 24/7 inside Noni on Render without needing any local PC to stay on.
 */

import { exec, execSync } from "child_process";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import ffmpegPath from "ffmpeg-static";
import {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
} from "discord.js";

import {
  shouldKeepRenderAwake,
  isAnyStreamLive,
  STREAM_ONLY_MODE,
} from "./stream-gate.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PUBLIC_DOMAIN = "https://discord-music.techwithjoshi.in";
const API_BASE =
  process.env.WORKER_BASE_URL && !process.env.WORKER_BASE_URL.includes("workers.dev")
    ? process.env.WORKER_BASE_URL.replace(/\/+$/, "")
    : PUBLIC_DOMAIN;
const ADMIN_SECRET =
  process.env.ADMIN_SECRET ||
  "";
const POLL_INTERVAL_MS = 45000; // Poll every 45s ONLY when stream is live / grace window
const STREAM_CLIPS_URL_CHANNEL_ID = process.env.DISCORD_STREAM_CLIPS_URL_CHANNEL_ID || "757163992803442760"; // #🎬・stream-clips-url
const STREAM_VIDEO_CLIPS_CHANNEL_ID = process.env.DISCORD_STREAM_VIDEO_CLIPS_CHANNEL_ID || "1553924142384939169"; // #📹・stream-video-clips

const cachedClipsSet = new Set();
const POSTED_CACHE_FILE = path.join(__dirname, "posted_clips_cache.json");
const postedDiscordClipsSet = new Set();

// Track clips that failed processing so we don't stall the queue on problematic streams
// clipId -> { count: number, lastAttempt: number, error: string, permanent?: boolean }
const failedClipsMap = new Map();
const FAILED_CACHE_FILE = path.join(__dirname, "failed_clips_cache.json");

try {
  if (fs.existsSync(POSTED_CACHE_FILE)) {
    const list = JSON.parse(fs.readFileSync(POSTED_CACHE_FILE, "utf8"));
    if (Array.isArray(list)) {
      list.forEach((id) => postedDiscordClipsSet.add(id));
    }
  }
} catch (e) {
  console.warn("[Clipper] posted_clips_cache.json read error:", e.message);
}

try {
  if (fs.existsSync(FAILED_CACHE_FILE)) {
    const data = JSON.parse(fs.readFileSync(FAILED_CACHE_FILE, "utf8"));
    if (typeof data === "object" && data !== null) {
      for (const [k, v] of Object.entries(data)) {
        failedClipsMap.set(k, v);
      }
    }
  }
} catch (e) {
  console.warn("[Clipper] failed_clips_cache.json read error:", e.message);
}

function savePostedClipsCache() {
  try {
    fs.writeFileSync(
      POSTED_CACHE_FILE,
      JSON.stringify(Array.from(postedDiscordClipsSet)),
      "utf8"
    );
  } catch (_) {}
}

function saveFailedClipsCache() {
  try {
    const obj = {};
    for (const [k, v] of failedClipsMap.entries()) {
      if (v.permanent || v.count >= 3) {
        obj[k] = v;
      }
    }
    fs.writeFileSync(FAILED_CACHE_FILE, JSON.stringify(obj, null, 2), "utf8");
  } catch (_) {}
}

let discordClient = null;
let isProcessing = false;
let ytDlpBinary = "";
let resolvedFfmpegPath = "";

export function setDiscordClient(client) {
  discordClient = client;
}

// ─── 1. Robust FFmpeg Location Resolver ──────────────────────────────────────
export function getFfmpegLocation() {
  if (resolvedFfmpegPath) return resolvedFfmpegPath;

  try {
    const sysFfmpeg = execSync("which ffmpeg 2>/dev/null").toString().trim();
    if (sysFfmpeg && fs.existsSync(sysFfmpeg)) {
      resolvedFfmpegPath = sysFfmpeg;
      return resolvedFfmpegPath;
    }
  } catch (_) {}

  for (const p of ["/usr/bin/ffmpeg", "/usr/local/bin/ffmpeg"]) {
    if (fs.existsSync(p)) {
      resolvedFfmpegPath = p;
      return resolvedFfmpegPath;
    }
  }

  if (ffmpegPath && fs.existsSync(ffmpegPath)) {
    resolvedFfmpegPath = ffmpegPath;
    return resolvedFfmpegPath;
  }

  resolvedFfmpegPath = "ffmpeg";
  return resolvedFfmpegPath;
}

// ─── 2. yt-dlp Resolver ──────────────────────────────────────────────────────
export function ensureYtDlp() {
  if (ytDlpBinary && fs.existsSync(ytDlpBinary)) return ytDlpBinary;

  try {
    const res = execSync("which yt-dlp 2>/dev/null").toString().trim();
    if (res && fs.existsSync(res)) {
      ytDlpBinary = res;
      return ytDlpBinary;
    }
  } catch (_) {}

  for (const p of [
    "/home/dhanesh/.local/bin/yt-dlp",
    "/usr/local/bin/yt-dlp",
    "/usr/bin/yt-dlp",
  ]) {
    if (fs.existsSync(p)) {
      ytDlpBinary = p;
      return ytDlpBinary;
    }
  }

  const tmpBin = path.join("/tmp", "yt-dlp");
  if (fs.existsSync(tmpBin)) {
    ytDlpBinary = tmpBin;
    return ytDlpBinary;
  }

  console.log("[Clipper] ⬇️ Downloading standalone yt-dlp binary to /tmp/yt-dlp...");
  try {
    execSync(
      "curl -sL https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux -o /tmp/yt-dlp && chmod +x /tmp/yt-dlp",
      { timeout: 30000 }
    );
    ytDlpBinary = tmpBin;
    console.log("[Clipper] ✅ yt-dlp binary ready at /tmp/yt-dlp");
    return ytDlpBinary;
  } catch (err) {
    console.error("[Clipper] ❌ Failed to download yt-dlp:", err.message);
    ytDlpBinary = "yt-dlp";
    return ytDlpBinary;
  }
}

// ─── 3. YouTube Cookies Resolver ─────────────────────────────────────────────
export function getCookiesArg() {
  // If cookies are provided as base64 string via env var (e.g. Render secret)
  if (process.env.YOUTUBE_COOKIES_BASE64) {
    try {
      const decoded = Buffer.from(process.env.YOUTUBE_COOKIES_BASE64, "base64").toString("utf-8");
      const p = "/tmp/yt_cookies.txt";
      fs.writeFileSync(p, decoded, "utf-8");
      return `--cookies "${p}"`;
    } catch (e) {
      console.error("[Clipper] ❌ Failed to decode YOUTUBE_COOKIES_BASE64:", e.message);
    }
  }

  const candidatePaths = [
    process.env.YOUTUBE_COOKIES_PATH,
    path.join(__dirname, "cookies.txt"),
    path.join(process.cwd(), "cookies.txt"),
    "/app/cookies.txt",
    "/tmp/yt_cookies.txt",
    "/tmp/cookies.txt",
  ];

  for (const p of candidatePaths) {
    if (p && fs.existsSync(p)) {
      return `--cookies "${p}"`;
    }
  }

  return "";
}

function cleanClipTempFiles(clipId) {
  try {
    const tmpFiles = fs.readdirSync("/tmp");
    for (const file of tmpFiles) {
      if (file.includes(clipId)) {
        try {
          fs.unlinkSync(path.join("/tmp", file));
        } catch (_) {}
      }
    }
  } catch (_) {}
}

function runCmd(cmd) {
  return new Promise((resolve, reject) => {
    exec(cmd, { maxBuffer: 1024 * 1024 * 50 }, (err, stdout, stderr) => {
      if (err) {
        const error = new Error(stderr || err.message);
        error.stdout = stdout;
        error.stderr = stderr;
        error.code = err.code;
        return reject(error);
      }
      resolve(stdout);
    });
  });
}

export async function checkClipCached(clipId) {
  try {
    const url = `${API_BASE}/api/clips/download/clips/${clipId}.mp4`;
    const res = await fetch(url, { method: "GET", headers: { Range: "bytes=0-1" } });
    return res.status === 200 || res.status === 206;
  } catch (e) {
    return false;
  }
}

async function uploadToR2(clipId, filePath) {
  const fileStat = fs.statSync(filePath);
  if (fileStat.size > 95 * 1024 * 1024) {
    throw new Error(
      `File size (${(fileStat.size / (1024 * 1024)).toFixed(2)} MB) exceeds Cloudflare 100MB limit`
    );
  }
  const url = `${API_BASE}/api/clips/upload/clips/${clipId}.mp4`;
  const fileStream = fs.createReadStream(filePath);

  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${ADMIN_SECRET}`,
      "Content-Type": "video/mp4",
      "Content-Length": String(fileStat.size),
    },
    body: fileStream,
    duplex: "half",
  });

  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Upload failed (${res.status}): ${txt}`);
  }

  return await res.json();
}

// ─── Fluid Channel Filter ─────────────────────────────────────────────────────
export function isFluidClip(clip) {
  if (!clip) return false;
  const pf = (clip.platform || "").toLowerCase();
  const st = (clip.streamTitle || "").toLowerCase();
  const ct = (clip.clipTitle || "").toLowerCase();
  const vid = clip.videoId || "";

  // Auto-radar, Valorant radar and Nightbot live clipper strictly monitor Fluid's active stream
  if (pf === "auto-radar" || pf === "nightbot" || pf === "chat-radar" || pf.includes("valorant")) return true;

  // Definite Fluid stream signatures
  if (
    st.includes("being yourself") ||
    st.includes("fluid") ||
    ct.includes("fluid") ||
    vid === "Bk6Ysi824bw" ||
    vid === "FYADQeZKG3o" ||
    vid === "5xLH19eB_O0" ||
    vid === "9qz3PtWSrJU"
  ) {
    return true;
  }

  const ch = (clip.channelTitle || "").toLowerCase();
  const cr = (clip.creatorName || "").toLowerCase();

  // If explicitly another creator (TrulyDistracted, CaptainRajat, Somenathxd, etc.)
  if (/distracted|captainrajat|somenathxd/i.test(ch) || cr === "distracted" || cr === "captainrajat" || cr === "somenathxd") {
    return false;
  }
  // If custom-url and not explicitly Fluid
  if (pf === "custom-url" && !/fluid|ishita|fluidislive/i.test(ch + " " + cr + " " + st)) {
    return false;
  }
  return false;
}

// ─── 4. Post Clip to Discord #stream-clips ───────────────────────────────────
export async function postClipToDiscord(clip, localFile = null) {
  if (!discordClient) return false;

  // ── STRICT FILTER: ONLY post Fluid's own clips to Discord! ──
  if (!isFluidClip(clip)) {
    console.log(
      `[Clipper] ⛔ Skipping Discord drop for non-Fluid channel: "${clip.channelTitle || clip.clippedBy || clip.streamTitle}" (${clip.id})`
    );
    return false;
  }

  try {
    const urlChannel = discordClient.channels.cache.get(STREAM_CLIPS_URL_CHANNEL_ID) || await discordClient.channels.fetch(STREAM_CLIPS_URL_CHANNEL_ID).catch(() => null);
    const videoChannel = discordClient.channels.cache.get(STREAM_VIDEO_CLIPS_CHANNEL_ID) || await discordClient.channels.fetch(STREAM_VIDEO_CLIPS_CHANNEL_ID).catch(() => null);

    const streamTitle = clip.streamTitle || "Fluid Is Live Stream";
    const clipTitle = clip.clipTitle || "Stream Highlight Moment";
    const formattedTime =
      clip.endFormatted ||
      (clip.startFormatted ? `${clip.startFormatted} - ${clip.endFormatted}` : "Live Highlight");
    const creatorDisplay = clip.creatorName || clip.clippedBy || "Kasukabe Auto Radar";
    const thumbUrl = clip.thumbnail || `https://i.ytimg.com/vi/${clip.videoId}/hqdefault.jpg`;
    const studioUrl = `${PUBLIC_DOMAIN}/studio?clip=${clip.id}`;
    const cleanTitle = (clipTitle || "fluid_clip").replace(/[^a-zA-Z0-9_. -]/g, "_").trim();
    const directMp4Url = `${PUBLIC_DOMAIN}/api/clips/download/clips/${clip.id}.mp4?download=1&title=${encodeURIComponent(cleanTitle + ".mp4")}`;
    const ytUrl = `https://www.youtube.com/watch?v=${clip.videoId}&t=${clip.startSeconds || clip.timestampSeconds || 0}s`;

    // 1. 🔗 Post to #🎬・stream-clips-url
    if (urlChannel) {
      try {
        let alreadyInUrl = false;
        try {
          const recentMsgs = await urlChannel.messages.fetch({ limit: 30 });
          alreadyInUrl = recentMsgs.some(
            (m) =>
              m.content?.includes(clip.id) ||
              m.content?.includes(clipTitle) ||
              m.embeds?.some((e) => e.url?.includes(clip.id) || e.title?.includes(clipTitle))
          );
        } catch (_) {}

        if (alreadyInUrl) {
          console.log(`[Clipper] ℹ️ Clip ${clip.id} already posted in #stream-clips-url, skipping duplicate.`);
        } else {
          const embed = new EmbedBuilder()
            .setTitle(`🎬 ${clipTitle}`)
            .setURL(studioUrl)
            .setColor(0xe50914)
            .addFields(
              { name: "Stream", value: streamTitle, inline: false },
              { name: "Clipped By", value: `👑 ${creatorDisplay}`, inline: true },
              { name: "Timestamp", value: `⏱️ ${formattedTime}`, inline: true },
              {
                name: "Duration",
                value: `⏳ ${clip.duration || (clip.endSeconds && clip.startSeconds ? clip.endSeconds - clip.startSeconds : 30)}s`,
                inline: true,
              },
              { name: "YouTube Timestamp", value: `[Jump to Moment](${ytUrl})`, inline: true },
              { name: "Clips Website", value: `[clips.techwithjoshi.in](https://clips.techwithjoshi.in)`, inline: true }
            )
            .setImage(thumbUrl)
            .setFooter({ text: "Kasukabe Clip Studio • Fluid Ki Public" })
            .setTimestamp(clip.createdAt || Date.now());

          const urlRow = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
              .setStyle(ButtonStyle.Link)
              .setLabel("Watch on YouTube")
              .setEmoji("▶️")
              .setURL(ytUrl),
            new ButtonBuilder()
              .setStyle(ButtonStyle.Link)
              .setLabel("Watch Clip Online")
              .setEmoji("✨")
              .setURL(studioUrl),
            new ButtonBuilder()
              .setStyle(ButtonStyle.Link)
              .setLabel("clips.techwithjoshi.in")
              .setEmoji("🌐")
              .setURL("https://clips.techwithjoshi.in"),
            new ButtonBuilder()
              .setStyle(ButtonStyle.Link)
              .setLabel("Download 1080p MP4")
              .setEmoji("⬇️")
              .setURL(directMp4Url)
          );

          await urlChannel.send({
            content: `🎬 **${clipTitle}**`,
            embeds: [embed],
            components: [urlRow],
          });
          console.log(`[Clipper] 🔗 Successfully posted URL card to #stream-clips-url!`);
        }
      } catch (urlErr) {
        console.error(`[Clipper] ❌ Error posting to #stream-clips-url:`, urlErr.message);
      }
    }

    // 2. 📹 Post Video File to #📹・stream-video-clips
    if (videoChannel) {
      let fileToPost = localFile;
      let downloadedR2Temp = false;

      // If local file wasn't passed directly, fetch from R2
      if (!fileToPost || !fs.existsSync(fileToPost)) {
        try {
          const r2Res = await fetch(directMp4Url);
          if (r2Res.ok) {
            const contentType = r2Res.headers.get("content-type") || "";
            // Strictly reject HTML progress/waiting pages (~13.38 KB)
            if (!contentType.includes("text/html")) {
              const arr = await r2Res.arrayBuffer();
              const buf = Buffer.from(arr);
              // Must be > 300KB and contain the MP4 magic header 'ftyp' at offset 4
              const hasFtyp = buf.length > 300 * 1024 && buf.toString("ascii", 4, 8) === "ftyp";
              if (hasFtyp && buf.length <= 10 * 1024 * 1024) {
                fileToPost = path.join("/tmp", `video_${clip.id}.mp4`);
                fs.writeFileSync(fileToPost, buf);
                downloadedR2Temp = true;
              } else {
                console.warn(`[Clipper] ⚠️ R2 direct URL returned non-mp4 or small data (${buf.length} bytes, type: ${contentType}). Skipping drop.`);
              }
            }
          }
        } catch (_) {}
      }

      if (fileToPost && fs.existsSync(fileToPost)) {
        const rawSize = fs.statSync(fileToPost).size;
        if (rawSize < 200 * 1024) {
          console.warn(`[Clipper] ⚠️ File size (${rawSize} bytes) is too small to be a playable video. Skipping drop.`);
          if (downloadedR2Temp) {
            try { fs.unlinkSync(fileToPost); } catch (_) {}
          }
          return;
        }

        let discordFileToUpload = fileToPost;
        let createdDiscordTemp = false;

        try {
          const sizeMb = rawSize / (1024 * 1024);
          if (sizeMb > 9.5) {
            console.log(`[Clipper] 🎬 Optimizing high quality MP4 for Discord attachment (${sizeMb.toFixed(2)} MB -> <9.5 MB)...`);
            const ffmpegLoc = getFfmpegLocation();
            const discordTmp = path.join("/tmp", `discord_${clip.id}.mp4`);
            const durSec = Math.max(10, (clip.endSeconds && clip.startSeconds ? clip.endSeconds - clip.startSeconds : 50));
            const totalBudgetKb = 9.0 * 8192;
            const videoBitrateKb = Math.floor(Math.max(500, (totalBudgetKb - 128 * durSec) / durSec));
            execSync(
              `"${ffmpegLoc}" -y -i "${fileToPost}" -vf "scale='min(1280,iw)':-2" -c:v libx264 -preset veryfast -b:v ${videoBitrateKb}k -maxrate ${Math.floor(videoBitrateKb * 1.3)}k -bufsize ${videoBitrateKb * 2}k -c:a aac -b:a 128k -movflags +faststart "${discordTmp}"`,
              { timeout: 120000 }
            );
            if (fs.existsSync(discordTmp) && fs.statSync(discordTmp).size > 100000) {
              discordFileToUpload = discordTmp;
              createdDiscordTemp = true;
            }
          }

          const videoRow = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
              .setStyle(ButtonStyle.Link)
              .setLabel("Watch on YouTube")
              .setEmoji("▶️")
              .setURL(ytUrl),
            new ButtonBuilder()
              .setStyle(ButtonStyle.Link)
              .setLabel("clips.techwithjoshi.in")
              .setEmoji("🌐")
              .setURL("https://clips.techwithjoshi.in")
          );

          let alreadyInVideo = false;
          try {
            const recentVidMsgs = await videoChannel.messages.fetch({ limit: 30 });
            alreadyInVideo = recentVidMsgs.some(
              (m) =>
                m.content?.includes(clipTitle) ||
                m.attachments?.some((a) => a.name?.includes(cleanTitle))
            );
          } catch (_) {}

          if (alreadyInVideo) {
            console.log(`[Clipper] ℹ️ Clip ${clip.id} already posted in #stream-video-clips, skipping duplicate.`);
          } else {
            // User requirement: "jb button hai to text q aara hai ?sirf title rakho"
            // Only title is in content!
            await videoChannel.send({
              content: `🎬 **${clipTitle}**`,
              files: [{ attachment: discordFileToUpload, name: `${cleanTitle}.mp4` }],
              components: [videoRow],
            });
            console.log(`[Clipper] 🎥 Successfully dropped direct playable video into #stream-video-clips!`);
          }

          if (createdDiscordTemp && fs.existsSync(discordFileToUpload)) {
            try { fs.unlinkSync(discordFileToUpload); } catch (_) {}
          }
        } catch (vidErr) {
          console.error(`[Clipper] ❌ Error uploading video to #stream-video-clips:`, vidErr.message);
        }

        if (downloadedR2Temp && fs.existsSync(fileToPost)) {
          try { fs.unlinkSync(fileToPost); } catch (_) {}
        }
      }
    }

    postedDiscordClipsSet.add(clip.id);
    savePostedClipsCache();
    return true;
  } catch (err) {
    console.error("[Clipper] ❌ Failed to post clip to Discord:", err.message);
    return false;
  }
}

// ─── 5. Render and Upload a Single Clip ───────────────────────────────────────
export async function renderAndUploadClip(clip) {
  const videoId = clip.videoId;
  if (!videoId) throw new Error("Missing videoId");

  const start = Math.max(0, clip.startSeconds || 0);
  const rawEnd = Math.max(start + 5, clip.endSeconds || start + 60);
  // Highlight clips are capped at 180s (3 mins) to ensure fast rendering & avoid payload limits
  const MAX_CLIP_SEC = 180;
  const end = (rawEnd - start > MAX_CLIP_SEC) ? (start + MAX_CLIP_SEC) : rawEnd;
  const tmpFile = path.join("/tmp", `${clip.id}.mp4`);

  console.log(
    `[Clipper] 🎬 Cutting clip: "${clip.clipTitle}" (${clip.id}) [${start}s - ${end}s] from ${videoId}...`
  );

  cleanClipTempFiles(clip.id);

  const bin = ensureYtDlp();
  const ffmpegLoc = getFfmpegLocation();
  const ffmpegArg = ffmpegLoc ? `--ffmpeg-location "${ffmpegLoc}"` : "";
  const cookiesArg = getCookiesArg();

  // Enforce true 1080p60 / 720p60 HD formats (299/298 + 140) to prevent any blurry/360p downloads
  const formatArg = '-f "299+140/298+140/bestvideo[height<=1080][vcodec^=avc1]+bestaudio[acodec^=mp4a]/bestvideo[height<=1080]+bestaudio/best[height<=1080]/best"';
  const mergeArg = "--merge-output-format mp4";
  const jsRuntimeArg = "--js-runtimes node";
  const keyframeArg = "--force-keyframes-at-cuts";
  const extraArgs = "--no-playlist --socket-timeout 30 --retries 3 --fragment-retries 3 --no-update";

  const cmd = `"${bin}" ${ffmpegArg} ${jsRuntimeArg} ${cookiesArg} ${formatArg} ${mergeArg} ${keyframeArg} ${extraArgs} --download-sections "*${start}-${end}" --force-overwrites "https://www.youtube.com/watch?v=${videoId}" -o "${tmpFile}"`;

  await runCmd(cmd);

  // Check for candidate generated files (yt-dlp may output .mp4, .mkv, .webm, or append extensions)
  const baseName = tmpFile.replace(/\.mp4$/, "");
  const candidatePaths = [
    tmpFile,
    `${tmpFile}.mp4`,
    `${tmpFile}.mkv`,
    `${tmpFile}.webm`,
    `${baseName}.mp4`,
    `${baseName}.mkv`,
    `${baseName}.webm`,
  ];
  let found = candidatePaths.find((p) => fs.existsSync(p) && fs.statSync(p).size > 0);

  if (!found) {
    try {
      const tmpDirFiles = fs.readdirSync("/tmp");
      const matching = tmpDirFiles.find(
        (f) => f.includes(clip.id) && !f.endsWith(".part") && fs.statSync(path.join("/tmp", f)).size > 0
      );
      if (matching) found = path.join("/tmp", matching);
    } catch (_) {}
  }

  if (!found || !fs.existsSync(found)) {
    throw new Error(`Output file not generated for ${clip.id}`);
  }

  // If the found file is not cleanly named tmpFile or is an MKV/WebM container, remux to MP4
  if (found !== tmpFile || !found.endsWith(".mp4")) {
    console.log(`[Clipper] 🔄 Remuxing ${found} -> ${tmpFile}...`);
    try {
      execSync(
        `"${ffmpegLoc}" -y -i "${found}" -c:v copy -c:a aac -movflags +faststart "${tmpFile}"`,
        { timeout: 60000 }
      );
      try {
        fs.unlinkSync(found);
      } catch (_) {}
    } catch (remuxErr) {
      console.warn(`[Clipper] Stream copy remux failed, attempting full transcode:`, remuxErr.message);
      execSync(
        `"${ffmpegLoc}" -y -i "${found}" -c:v libx264 -preset veryfast -crf 23 -c:a aac -movflags +faststart "${tmpFile}"`,
        { timeout: 120000 }
      );
      try {
        fs.unlinkSync(found);
      } catch (_) {}
    }
  }

  if (!fs.existsSync(tmpFile)) {
    throw new Error(`Failed to produce final MP4 at ${tmpFile}`);
  }

  let stat = fs.statSync(tmpFile);
  if (stat.size < 50000) {
    try {
      fs.unlinkSync(tmpFile);
    } catch (_) {}
    throw new Error(`File too small (${stat.size} bytes) — video may still be in post-live processing`);
  }

  // Cloudflare Free/Pro has a strict 100MB body limit. Any upload > 100MB returns 413 Payload Too Large.
  // Ensure the MP4 is compressed and within safe limits (max 80MB) with high quality.
  const MAX_SAFE_UPLOAD_BYTES = 80 * 1024 * 1024;
  if (stat.size > MAX_SAFE_UPLOAD_BYTES) {
    console.log(
      `[Clipper] ⚠️ File size (${(stat.size / (1024 * 1024)).toFixed(2)} MB) exceeds Cloudflare 80MB safety threshold. Compressing with FFmpeg...`
    );
    const compressedTmp = path.join("/tmp", `${clip.id}_compressed.mp4`);
    const durationSec = Math.max(10, end - start);
    // Target ~45 MB total size so it never exceeds Cloudflare's 100 MB body limit.
    const audioBitrateK = 96;
    const totalBudgetKbits = 45 * 8192; // 368,640 kbits
    const maxVideoBudgetKbits = Math.max(3000, totalBudgetKbits - (audioBitrateK * durationSec));
    const targetBitrateK = Math.min(3800, Math.max(300, Math.floor(maxVideoBudgetKbits / durationSec)));
    const scaleFilter = targetBitrateK < 1000 ? "scale='min(1280,iw)':-2" : "scale='min(1920,iw)':-2";

    try {
      execSync(
        `"${ffmpegLoc}" -y -i "${tmpFile}" -vf "${scaleFilter}" -c:v libx264 -preset veryfast -b:v ${targetBitrateK}k -maxrate ${Math.floor(targetBitrateK * 1.3)}k -bufsize ${targetBitrateK * 2}k -c:a aac -b:a ${audioBitrateK}k -movflags +faststart "${compressedTmp}"`,
        { timeout: 300000 }
      );
      if (fs.existsSync(compressedTmp) && fs.statSync(compressedTmp).size > 50000) {
        fs.unlinkSync(tmpFile);
        fs.renameSync(compressedTmp, tmpFile);
        stat = fs.statSync(tmpFile);
        console.log(`[Clipper] ⚡ Compressed successfully to ${(stat.size / (1024 * 1024)).toFixed(2)} MB`);
      }
    } catch (compressErr) {
      console.warn(`[Clipper] ⚠️ Fast compression error, falling back to CRF 28:`, compressErr.message);
      try {
        execSync(
          `"${ffmpegLoc}" -y -i "${tmpFile}" -vf "scale='min(1280,iw)':-2" -c:v libx264 -preset veryfast -crf 28 -c:a aac -b:a 96k -movflags +faststart "${compressedTmp}"`,
          { timeout: 180000 }
        );
        if (fs.existsSync(compressedTmp) && fs.statSync(compressedTmp).size > 50000) {
          fs.unlinkSync(tmpFile);
          fs.renameSync(compressedTmp, tmpFile);
          stat = fs.statSync(tmpFile);
          console.log(`[Clipper] ⚡ Fallback CRF compression success: ${(stat.size / (1024 * 1024)).toFixed(2)} MB`);
        }
      } catch (fbErr) {
        console.error(`[Clipper] ❌ All compression attempts failed:`, fbErr.message);
      }
    }
  } else {
    // Ensure faststart is applied so mobile and browser video player can stream immediately
    try {
      const faststartTmp = path.join("/tmp", `${clip.id}_faststart.mp4`);
      execSync(
        `"${ffmpegLoc}" -y -i "${tmpFile}" -c copy -movflags +faststart "${faststartTmp}"`,
        { timeout: 60000 }
      );
      if (fs.existsSync(faststartTmp) && fs.statSync(faststartTmp).size > 50000) {
        fs.unlinkSync(tmpFile);
        fs.renameSync(faststartTmp, tmpFile);
        stat = fs.statSync(tmpFile);
      }
    } catch (_) {}
  }

  console.log(
    `[Clipper] ☁️ Uploading ${clip.id}.mp4 (${(stat.size / (1024 * 1024)).toFixed(2)} MB) to Cloudflare R2...`
  );
  await uploadToR2(clip.id, tmpFile);
  cachedClipsSet.add(clip.id);
  failedClipsMap.delete(clip.id);
  console.log(`[Clipper] ✅ Successfully cached ${clip.id}.mp4 in Cloudflare R2!`);

  // Post rendered clip to Discord #stream-clips with video attachment!
  await postClipToDiscord(clip, tmpFile);

  try {
    fs.unlinkSync(tmpFile);
  } catch (_) {}

  return true;
}

export async function renderClipById(clipId) {
  const isCached = await checkClipCached(clipId);
  if (isCached) {
    cachedClipsSet.add(clipId);
    return true;
  }
  const res = await fetch(`${API_BASE}/api/clips`);
  const data = await res.json();
  if (!data.success || !data.clips) throw new Error("Could not fetch clips list");
  const clip = data.clips.find((c) => c.id === clipId || c.shortId === clipId);
  if (!clip) throw new Error(`Clip ${clipId} not found`);
  return await renderAndUploadClip(clip);
}

// ─── 6. Main Processing Loop ─────────────────────────────────────────────────
async function processClips() {
  if (isProcessing) return;
  isProcessing = true;

  try {
    const res = await fetch(`${API_BASE}/api/clips`);
    if (res.status === 429) {
      console.warn(
        "[Clipper] ⚠️ Cloudflare Worker rate limit/quota reached (429). Pausing clipper poll for 60s..."
      );
      await new Promise((r) => setTimeout(r, 60000));
      return;
    }
    const data = await res.json();

    if (!data.success || !data.clips || data.clips.length === 0) {
      return;
    }

    // Prioritize clips created in the last 24 hours, newest first
    const sortedClips = [...data.clips].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

    let processedCountInCycle = 0;
    const MAX_CLIPS_PER_CYCLE = 2; // Process at most 2 heavy clips per poll to stay responsive

    for (const clip of sortedClips) {
      if (processedCountInCycle >= MAX_CLIPS_PER_CYCLE) break;

      // 1. If already cached in R2, verify if it was posted to Discord
      if (cachedClipsSet.has(clip.id)) {
        continue;
      }

      const isCached = await checkClipCached(clip.id);
      if (isCached) {
        cachedClipsSet.add(clip.id);
        postedDiscordClipsSet.add(clip.id);
        savePostedClipsCache();
        continue;
      }

      // Check failure backoff: if permanent or failed 3+ times in the last 30 minutes, skip
      const failure = failedClipsMap.get(clip.id);
      if (failure && failure.permanent) {
        continue;
      }
      if (failure && failure.count >= 3 && Date.now() - failure.lastAttempt < 30 * 60 * 1000) {
        continue;
      }

      const videoId = clip.videoId;
      if (!videoId) continue;

      try {
        await renderAndUploadClip(clip);
        processedCountInCycle++;
      } catch (procErr) {
        const msg = procErr.stderr || procErr.message || "";
        const prevCount = failure?.count || 0;

        const isPermanent =
          msg.includes("This video has been removed") ||
          msg.includes("Video unavailable") ||
          msg.includes("Private video") ||
          msg.includes("Premieres in") ||
          msg.includes("account associated with this video has been terminated");

        if (isPermanent) {
          console.warn(`[Clipper] 🛑 Video ${videoId} is permanently unavailable on YouTube. Marking clip ${clip.id} as permanently failed.`);
          failedClipsMap.set(clip.id, {
            count: 999,
            lastAttempt: Date.now(),
            permanent: true,
            error: "Video removed or unavailable on YouTube",
          });
          saveFailedClipsCache();
          continue;
        }

        failedClipsMap.set(clip.id, {
          count: prevCount + 1,
          lastAttempt: Date.now(),
          error: msg.slice(0, 200),
        });
        saveFailedClipsCache();

        if (
          msg.includes("This live event has ended") ||
          msg.includes("Invalid data found") ||
          msg.includes("post_live")
        ) {
          console.log(
            `[Clipper] ⏳ Stream ${videoId} is still undergoing YouTube VOD archival processing. Will retry clip ${clip.id} later...`
          );
        } else {
          console.error(`[Clipper] ❌ Error processing ${clip.id} (attempt ${prevCount + 1}):`, msg.slice(0, 300));
        }
      }
    }
  } catch (err) {
    console.error("[Clipper] Poll error:", err.message);
  } finally {
    isProcessing = false;
  }
}

// ─── 7. Stream-Only Render Keepalive ─────────────────────────────────────────
export function startKeepalive(port = 3000) {
  const targetUrl = process.env.RENDER_EXTERNAL_URL || `http://127.0.0.1:${port}/`;
  console.log(`[Keepalive] 💤 Stream-gated keepalive active (pings ONLY when stream is live): ${targetUrl}`);

  setInterval(async () => {
    if (!shouldKeepRenderAwake()) return;
    try {
      const pingUrl = process.env.RENDER_EXTERNAL_URL || `http://127.0.0.1:${port}/`;
      await fetch(pingUrl, { method: "GET" });
    } catch (_) {}
  }, 8 * 60 * 1000);
}

export function startClipperDaemon(client = null) {
  if (client) discordClient = client;
  console.log(
    `🚀 [Clipper Daemon] Initialized (streamOnlyMode=${STREAM_ONLY_MODE}). Polling runs ONLY during live streams.`
  );
  ensureYtDlp();
  if (shouldKeepRenderAwake()) {
    processClips();
  }
  setInterval(() => {
    if (STREAM_ONLY_MODE && !shouldKeepRenderAwake()) return;
    processClips();
  }, POLL_INTERVAL_MS);
}

export function wakeClipperDaemon() {
  if (isAnyStreamLive()) {
    processClips();
  }
}
