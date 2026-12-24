/**
 * music-engine.js
 * Full-featured Ad-Free Spotify, YouTube & SoundCloud Music Streaming Engine for Noni.
 * Powered by @discordjs/voice and play-dl.
 */

import {
  joinVoiceChannel,
  createAudioPlayer,
  createAudioResource,
  AudioPlayerStatus,
  VoiceConnectionStatus,
  entersState,
  StreamType
} from "@discordjs/voice";
import play from "play-dl";
import {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle
} from "discord.js";
import spInfo from "spotify-url-info";
const spotify = spInfo(fetch);
import { exec, spawn, execSync } from "child_process";
import fs from "fs";
import path from "path";
import ffmpegStatic from "ffmpeg-static";
let cachedFfmpegBin = null;
function getFfmpegBin() {
  if (cachedFfmpegBin) return cachedFfmpegBin;
  try {
    execSync("ffmpeg -version", { stdio: "ignore" });
    cachedFfmpegBin = "ffmpeg";
    return cachedFfmpegBin;
  } catch (_) {}

  if (ffmpegStatic && fs.existsSync(ffmpegStatic)) {
    cachedFfmpegBin = ffmpegStatic;
    return cachedFfmpegBin;
  }

  try {
    const installScript = path.join(process.cwd(), "node_modules", "ffmpeg-static", "install.js");
    if (fs.existsSync(installScript)) {
      console.log("[MusicEngine] Installing ffmpeg-static binary via install.js...");
      execSync(`node "${installScript}"`, { stdio: "ignore" });
      if (ffmpegStatic && fs.existsSync(ffmpegStatic)) {
        cachedFfmpegBin = ffmpegStatic;
        return cachedFfmpegBin;
      }
    }
  } catch (e) {
    console.warn("[MusicEngine] ffmpeg-static install note:", e.message);
  }

  cachedFfmpegBin = ffmpegStatic || "ffmpeg";
  return cachedFfmpegBin;
}

let cachedYtDlpBin = null;
function getYtDlpBin() {
  if (cachedYtDlpBin) return cachedYtDlpBin;
  try {
    execSync("yt-dlp --version", { stdio: "ignore" });
    cachedYtDlpBin = "yt-dlp";
    return cachedYtDlpBin;
  } catch (_) {}

  const localBin = path.join(process.cwd(), "yt-dlp");
  if (fs.existsSync(localBin)) {
    cachedYtDlpBin = localBin;
    return cachedYtDlpBin;
  }

  try {
    console.log("[MusicEngine] yt-dlp not found in PATH. Downloading standalone yt-dlp binary...");
    execSync("curl -sL https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux -o ./yt-dlp && chmod +x ./yt-dlp", { stdio: "ignore" });
    if (fs.existsSync(localBin)) {
      console.log("[MusicEngine] Standalone yt-dlp binary successfully ready!");
      cachedYtDlpBin = localBin;
      return cachedYtDlpBin;
    }
  } catch (err) {
    console.warn("[MusicEngine] Could not download standalone yt-dlp binary:", err.message);
  }

  cachedYtDlpBin = "yt-dlp";
  return cachedYtDlpBin;
}

import { promisify } from "util";
const execAsync = promisify(exec);
import { recordSongPlay, addSongToPlaylist } from "./user-playlist-db.js";

// Global Guild Queues: guildId -> QueueObject
export const musicQueues = new Map();

const WEB_DASHBOARD_URL = "https://discord-music.techwithjoshi.in";

/**
 * Creates or retrieves active queue for a guild.
 */
export function getOrCreateQueue(guild, textChannel, voiceChannel) {
  let queue = musicQueues.get(guild.id);
  if (!queue) {
    const player = createAudioPlayer();

    queue = {
      guildId: guild.id,
      guild,
      textChannel,
      voiceChannel,
      connection: null,
      player,
      songs: [],
      currentSong: null,
      isPlaying: false,
      isPaused: false,
      loop: false,
      volume: 1.0,
      disconnectTimeout: null,
      nowPlayingMessage: null
    };

    // Attach Player Event Handlers
    player.on(AudioPlayerStatus.Idle, () => {
      handleSongFinish(queue);
    });

    player.on("error", (error) => {
      console.error(`[MusicEngine] Audio player error in guild ${guild.id}:`, error.message);
      if (queue.textChannel) {
        queue.textChannel.send(`⚠️ Error playing track: ${error.message}`).catch(() => {});
      }
      handleSongFinish(queue);
    });

    musicQueues.set(guild.id, queue);
  } else {
    // Update channels if changed
    if (textChannel) queue.textChannel = textChannel;
    if (voiceChannel) queue.voiceChannel = voiceChannel;
  }
  return queue;
}

/**
 * Connects to the user's voice channel.
 */
export async function connectToVoiceChannel(queue, voiceChannel) {
  if (queue.connection && queue.connection.state.status === VoiceConnectionStatus.Ready) {
    return queue.connection;
  }

  if (queue.connection && queue.connection.state.status !== VoiceConnectionStatus.Destroyed) {
    try {
      await entersState(queue.connection, VoiceConnectionStatus.Ready, 5_000);
      return queue.connection;
    } catch (_) {
      try { queue.connection.destroy(); } catch (_) {}
    }
  }

  const connection = joinVoiceChannel({
    channelId: voiceChannel.id,
    guildId: voiceChannel.guild.id,
    adapterCreator: voiceChannel.guild.voiceAdapterCreator,
    selfDeaf: false
  });

  connection.on(VoiceConnectionStatus.Disconnected, async () => {
    try {
      await Promise.race([
        entersState(connection, VoiceConnectionStatus.Signalling, 5_000),
        entersState(connection, VoiceConnectionStatus.Connecting, 5_000),
      ]);
    } catch {
      destroyQueue(queue.guildId);
    }
  });

  try {
    await entersState(connection, VoiceConnectionStatus.Ready, 20_000);
  } catch (err) {
    console.warn("[MusicEngine] Notice while entering Ready state:", err.message);
  }

  connection.subscribe(queue.player);
  queue.connection = connection;
  return connection;
}

/**
 * Resolves song query or URL into one or more track objects.
 * Supports Spotify tracks, albums, playlists, YouTube links, and search queries.
 */
export async function resolveTracks(query, requester) {
  const tracks = [];
  const cleanQuery = String(query).trim();

  try {
    // 1. Spotify URL (Tracks, Albums, Playlists)
    if (cleanQuery.includes("spotify.com")) {
      try {
        if (cleanQuery.includes("/playlist/") || cleanQuery.includes("/album/")) {
          const spTracks = await spotify.getTracks(cleanQuery);
          for (const t of spTracks) {
            tracks.push({
              title: t.name || t.title,
              artist: t.artists ? t.artists.map(a => a.name).join(", ") : (t.artist || "Spotify Artist"),
              url: t.external_urls?.spotify || cleanQuery,
              duration: formatSeconds(Math.floor((t.duration_ms || 180000) / 1000)),
              durationSec: Math.floor((t.duration_ms || 180000) / 1000),
              thumbnail: "https://storage.googleapis.com/pr-newsroom-wp/1/2018/11/Spotify_Logo_RGB_Green.png",
              source: "spotify",
              requester: requester ? { id: requester.id, tag: requester.tag || requester.username, avatar: requester.displayAvatarURL?.() } : null
            });
          }
          return tracks;
        } else {
          const spData = await spotify.getData(cleanQuery);
          tracks.push({
            title: spData.name || spData.title,
            artist: spData.artists ? spData.artists.map(a => a.name).join(", ") : (spData.artist || "Spotify Artist"),
            url: spData.external_urls?.spotify || cleanQuery,
            duration: formatSeconds(Math.floor((spData.duration_ms || 180000) / 1000)),
            durationSec: Math.floor((spData.duration_ms || 180000) / 1000),
            thumbnail: spData.coverArt?.sources?.[0]?.url || "https://storage.googleapis.com/pr-newsroom-wp/1/2018/11/Spotify_Logo_RGB_Green.png",
            source: "spotify",
            requester: requester ? { id: requester.id, tag: requester.tag || requester.username, avatar: requester.displayAvatarURL?.() } : null
          });
          return tracks;
        }
      } catch (spErr) {
        console.warn("[MusicEngine] Spotify extraction warning:", spErr.message);
      }
    }

    // 2. YouTube URL or Search
    const ytType = play.yt_validate(cleanQuery);
    if (ytType === "video") {
      const info = await play.video_basic_info(cleanQuery);
      const details = info.video_details;
      tracks.push({
        title: details.title,
        artist: details.channel?.name || "YouTube Creator",
        url: details.url,
        duration: details.durationRaw || formatSeconds(details.durationInSec),
        durationSec: details.durationInSec,
        thumbnail: details.thumbnails?.[0]?.url || "https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?auto=format&fit=crop&w=300&q=80",
        source: "youtube",
        requester: requester ? { id: requester.id, tag: requester.tag || requester.username, avatar: typeof requester.displayAvatarURL === "function" ? requester.displayAvatarURL() : (requester.avatar || null) } : null
      });
      return tracks;
    } else if (ytType === "playlist") {
      const playlist = await play.playlist_info(cleanQuery, { incomplete: true });
      const allVideos = await playlist.all_videos();
      for (const v of allVideos) {
        tracks.push({
          title: v.title,
          artist: v.channel?.name || playlist.channel?.name || "YouTube Creator",
          url: v.url,
          duration: v.durationRaw || formatSeconds(v.durationInSec),
          durationSec: v.durationInSec,
          thumbnail: v.thumbnails?.[0]?.url || "https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?auto=format&fit=crop&w=300&q=80",
          source: "youtube",
          requester: requester ? { id: requester.id, tag: requester.tag || requester.username, avatar: typeof requester.displayAvatarURL === "function" ? requester.displayAvatarURL() : (requester.avatar || null) } : null
        });
      }
      return tracks;
    }

    // 3. General Search (Default to YouTube search for song title / artist)
    const searchResults = await play.search(cleanQuery, { limit: 1 });
    if (searchResults && searchResults.length > 0) {
      const top = searchResults[0];
      tracks.push({
        title: top.title,
        artist: top.channel?.name || "Music Artist",
        url: top.url,
        duration: top.durationRaw || formatSeconds(top.durationInSec),
        durationSec: top.durationInSec,
        thumbnail: top.thumbnails?.[0]?.url || "https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?auto=format&fit=crop&w=300&q=80",
        source: "youtube",
        requester: requester ? { id: requester.id, tag: requester.tag || requester.username, avatar: typeof requester.displayAvatarURL === "function" ? requester.displayAvatarURL() : (requester.avatar || null) } : null
      });
    }
  } catch (err) {
    console.error("[MusicEngine] Resolve error:", err.message);
  }

  return tracks;
}

/**
 * Creates a playable audio resource with multi-tier resilience:
 * Tier 1: yt-dlp direct audio playback URL (fastest & most stable across YouTube API changes)
 * Tier 2: play-dl stream fallback
 * Tier 3: ffmpeg raw PCM pipe
 */
export async function createPlayableAudioResource(track, volume = 1.0) {
  let targetUrl = track.url;
  if (track.source === "spotify" || (!targetUrl.includes("youtube.com") && !targetUrl.includes("youtu.be"))) {
    const searchQuery = `${track.title} ${track.artist || ""} audio`.trim();
    targetUrl = `ytsearch1:${searchQuery}`;
  }

  const cookieFile = [
    process.env.YOUTUBE_COOKIES_FILE,
    "/tmp/youtube_cookies.txt",
    path.join(process.cwd(), "cookies.txt"),
    path.join(process.cwd(), "..", "cookies.txt")
  ].find(p => p && fs.existsSync(p));

  // Method 1 (Primary): Direct stream URL via yt-dlp -> ffmpeg with native auto-reconnect
  try {
    const ytdlpArgs = ["-g", "-f", "bestaudio/ba", "--no-playlist"];
    if (cookieFile) {
      ytdlpArgs.push("--cookies", cookieFile);
    }
    ytdlpArgs.push(targetUrl);

    const streamUrl = await new Promise((resolve, reject) => {
      exec(`${getYtDlpBin()} ${ytdlpArgs.map(a => `"${a}"`).join(" ")}`, (err, stdout, stderr) => {
        if (err) return reject(new Error(stderr || err.message));
        const url = stdout.trim().split("\n").filter(l => l.startsWith("http")).pop();
        if (!url) return reject(new Error("No valid stream URL extracted by yt-dlp"));
        resolve(url);
      });
    });

    console.log(`[MusicEngine] 🎵 Stream URL ready for "${track.title}"! Launching ffmpeg PCM stream...`);

    const ffmpegProc = spawn(getFfmpegBin(), [
      "-reconnect", "1",
      "-reconnect_streamed", "1",
      "-reconnect_delay_max", "5",
      "-i", streamUrl,
      "-f", "s16le",
      "-ar", "48000",
      "-ac", "2",
      "pipe:1"
    ]);

    ffmpegProc.stderr.on("data", () => {});
    ffmpegProc.on("error", (err) => {
      console.warn("[MusicEngine] ffmpeg process error:", err.message);
    });

    const resource = createAudioResource(ffmpegProc.stdout, {
      inputType: StreamType.Raw,
      inlineVolume: true,
    });
    resource.volume?.setVolume(volume);

    resource.playStream.on("close", () => {
      try { ffmpegProc.kill(); } catch (_) {}
    });

    return resource;
  } catch (urlErr) {
    console.warn(`[MusicEngine] yt-dlp URL method note for "${track.title}", trying stdout pipe:`, urlErr.message);
  }

  // Method 2 (Secondary): Direct yt-dlp to ffmpeg stdout pipe
  try {
    return await new Promise((resolve, reject) => {
      const ytdlpArgs = [
        "-f", "bestaudio/ba",
        "-o", "-",
        "--no-playlist",
        "--quiet",
      ];
      if (cookieFile) {
        ytdlpArgs.push("--cookies", cookieFile);
      }
      ytdlpArgs.push(targetUrl);

      const ytdlpProc = spawn(getYtDlpBin(), ytdlpArgs);

      const ffmpegProc = spawn(getFfmpegBin(), [
        "-i", "pipe:0",
        "-f", "s16le",
        "-ar", "48000",
        "-ac", "2",
        "pipe:1"
      ]);

      ytdlpProc.stdout.pipe(ffmpegProc.stdin);
      ytdlpProc.stdout.on("error", () => {});
      ffmpegProc.stdin.on("error", () => {});
      ytdlpProc.stderr.on("data", () => {});
      ffmpegProc.stderr.on("data", () => {});

      let resolved = false;
      ytdlpProc.on("error", (err) => {
        if (!resolved) { resolved = true; reject(err); }
      });
      ffmpegProc.on("error", (err) => {
        if (!resolved) { resolved = true; reject(err); }
      });

      const resource = createAudioResource(ffmpegProc.stdout, {
        inputType: StreamType.Raw,
        inlineVolume: true,
      });
      resource.volume?.setVolume(volume);

      resource.playStream.on("close", () => {
        try { ytdlpProc.kill(); } catch (_) {}
        try { ffmpegProc.kill(); } catch (_) {}
      });

      resolved = true;
      resolve(resource);
    });
  } catch (pipeErr) {
    console.warn(`[MusicEngine] yt-dlp pipe note for "${track.title}", trying play-dl:`, pipeErr.message);
  }

  // Method 2 (Fallback): play-dl
  try {
    let playUrl = targetUrl;
    if (playUrl.startsWith("ytsearch1:")) {
      const searchRes = await play.search(playUrl.replace(/^ytsearch1:/, ""), { limit: 1 });
      if (searchRes && searchRes.length > 0 && searchRes[0].url) {
        playUrl = searchRes[0].url;
      }
    }
    const playStream = await play.stream(playUrl);
    const resource = createAudioResource(playStream.stream, {
      inputType: playStream.type,
      inlineVolume: true,
    });
    resource.volume?.setVolume(volume);
    return resource;
  } catch (fallbackErr) {
    throw new Error(`Failed to create audio stream: ${fallbackErr.message}`);
  }
}

/**
 * Plays the next song in queue.
 */
export async function playNextSong(queue) {
  if (!queue || queue.songs.length === 0) {
    queue.isPlaying = false;
    queue.currentSong = null;
    
    // Auto-leave timer after 3 minutes of inactivity
    if (queue.disconnectTimeout) clearTimeout(queue.disconnectTimeout);
    queue.disconnectTimeout = setTimeout(() => {
      if (!queue.isPlaying && queue.connection) {
        destroyQueue(queue.guildId);
      }
    }, 180_000);
    return;
  }

  if (queue.disconnectTimeout) {
    clearTimeout(queue.disconnectTimeout);
    queue.disconnectTimeout = null;
  }

  const track = queue.songs.shift();
  queue.currentSong = track;
  queue.isPlaying = true;
  queue.isPaused = false;

  try {
    const resource = await createPlayableAudioResource(track, queue.volume || 1.0);
    queue.player.play(resource);

    // Record last played song for requester's cross-platform memory
    if (track.requester?.id) {
      recordSongPlay(track.requester.id, track, track.requester.tag);
    }

    // Send Now Playing Embed with Interactive Buttons
    sendNowPlayingEmbed(queue, track);
  } catch (err) {
    console.error(`[MusicEngine] Stream error for "${track.title}":`, err.message);
    if (queue.textChannel) {
      queue.textChannel.send(`⚠️ Could not stream **${track.title}**: ${err.message}. Skipping...`).catch(() => {});
    }
    handleSongFinish(queue);
  }
}

/**
 * Handles completion of a track.
 */
function handleSongFinish(queue) {
  if (!queue) return;
  if (queue.loop && queue.currentSong) {
    queue.songs.unshift(queue.currentSong);
  }
  playNextSong(queue);
}

/**
 * Builds and sends the rich Now Playing embed with interactive Discord buttons.
 */
export async function sendNowPlayingEmbed(queue, track) {
  if (!queue.textChannel) return;

  const isSpotify = track.source === "spotify";
  const sourceBadge = isSpotify ? "🟢 Spotify (Ad-Free)" : "🔴 YouTube Music";

  const embed = new EmbedBuilder()
    .setColor(isSpotify ? 0x1db954 : 0xff0000)
    .setAuthor({
      name: `NOW STREAMING (${sourceBadge})`,
      iconURL: isSpotify 
        ? "https://storage.googleapis.com/pr-newsroom-wp/1/2018/11/Spotify_Logo_RGB_Green.png" 
        : "https://www.youtube.com/s/desktop/d743f786/img/favicon_144x144.png"
    })
    .setTitle(`🎵 ${track.title.slice(0, 100)}`)
    .setURL(track.url)
    .setDescription(
      `👤 **Artist:** \`${track.artist}\`\n` +
      `⏱️ **Duration:** \`${track.duration}\`\n` +
      `🎧 **Requested By:** <@${track.requester?.id || "Noni"}>\n` +
      `📜 **Queue:** \`${queue.songs.length} song(s) remaining\``
    )
    .setImage(track.thumbnail)
    .setFooter({
      text: "Noni Music • Click [➕ Add to Playlist] below to save this track!",
      iconURL: "https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?auto=format&fit=crop&w=64&q=80"
    })
    .setTimestamp();

  // Control Buttons Row 1
  const rowControls = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("music_pause_resume")
      .setLabel("Pause / Resume")
      .setEmoji("⏯️")
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId("music_skip")
      .setLabel("Skip")
      .setEmoji("⏭️")
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId("music_stop")
      .setLabel("Stop")
      .setEmoji("⏹️")
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId("music_shuffle")
      .setLabel("Shuffle")
      .setEmoji("🔀")
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId("music_queue")
      .setLabel("Queue")
      .setEmoji("📜")
      .setStyle(ButtonStyle.Secondary)
  );

  // Personalization Row 2 (The Requested Interactive Button!)
  const rowPersonal = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("music_add_to_playlist")
      .setLabel("Add to My Playlist")
      .setEmoji("➕")
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setLabel("Open Web Dashboard")
      .setEmoji("🌐")
      .setStyle(ButtonStyle.Link)
      .setURL(`${WEB_DASHBOARD_URL}?user=${track.requester?.id || ""}`)
  );

  try {
    const msg = await queue.textChannel.send({
      embeds: [embed],
      components: [rowControls, rowPersonal]
    });
    queue.nowPlayingMessage = msg;
  } catch (err) {
    console.error("[MusicEngine] Failed to send now playing message:", err.message);
  }
}

/**
 * Stops playback, disconnects voice, and cleans up queue.
 */
export function destroyQueue(guildId) {
  const queue = musicQueues.get(guildId);
  if (!queue) return;

  if (queue.disconnectTimeout) clearTimeout(queue.disconnectTimeout);
  queue.player.stop();
  if (queue.connection) {
    try {
      queue.connection.destroy();
    } catch {}
  }
  musicQueues.delete(guildId);
}

/**
 * Formats seconds into MM:SS format.
 */
function formatSeconds(secs) {
  if (!secs || isNaN(secs)) return "0:00";
  const m = Math.floor(secs / 60);
  const s = Math.floor(secs % 60);
  return `${m}:${s < 10 ? "0" : ""}${s}`;
}
