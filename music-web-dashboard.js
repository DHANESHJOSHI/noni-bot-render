/**
 * music-web-dashboard.js
 * High-performance Web Dashboard & REST API for discord-music.techwithjoshi.in
 * Allows users to view, add, and remove tracks from their personal playlist,
 * and link their YouTube channel handle for cross-platform live stream recognition.
 */

import {
  getUserPlaylist,
  addSongToPlaylist,
  removeSongFromPlaylist,
  linkDiscordToYouTube,
  getPlaylistDb
} from "./user-playlist-db.js";
import { resolveTracks } from "./music-engine.js";

/**
 * Main HTTP Request Handler for the Music Web Dashboard.
 * Can be hooked into http.createServer in index.js.
 */
export async function handleMusicDashboardRequest(req, res) {
  const urlObj = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const pathname = urlObj.pathname;

  // CORS headers
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return true;
  }

  // 1. API: Get User Playlist & Profile
  if (req.method === "GET" && pathname === "/api/playlist") {
    const userId = urlObj.searchParams.get("userId") || "";
    if (!userId) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Missing userId" }));
      return true;
    }

    try {
      const songs = await getUserPlaylist(userId);
      const db = await getPlaylistDb();
      let youtubeHandle = "";
      if (db) {
        const profile = await db.collection("user_music_profiles").findOne({ userId });
        youtubeHandle = profile?.youtubeHandle || "";
      }

      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: true, userId, songs, youtubeHandle }));
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: err.message }));
    }
    return true;
  }

  // 2. API: Add Track to Playlist
  if (req.method === "POST" && pathname === "/api/playlist/add") {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", async () => {
      try {
        const data = JSON.parse(body || "{}");
        const { userId, query } = data;
        if (!userId || !query) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "userId and query are required" }));
          return;
        }

        const resolved = await resolveTracks(query, { id: userId, username: "WebUser" });
        if (!resolved || resolved.length === 0) {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Song not found" }));
          return;
        }

        let addedCount = 0;
        for (const track of resolved) {
          const resAdd = await addSongToPlaylist(userId, track);
          if (resAdd.success) addedCount++;
        }

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ success: true, addedCount, tracks: resolved }));
      } catch (err) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return true;
  }

  // 3. API: Remove Track from Playlist
  if (req.method === "POST" && pathname === "/api/playlist/remove") {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", async () => {
      try {
        const data = JSON.parse(body || "{}");
        const { userId, songId } = data;
        if (!userId || !songId) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "userId and songId required" }));
          return;
        }

        const ok = await removeSongFromPlaylist(userId, songId);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ success: ok }));
      } catch (err) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return true;
  }

  // 4. API: Link YouTube Handle
  if (req.method === "POST" && pathname === "/api/playlist/link-youtube") {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", async () => {
      try {
        const data = JSON.parse(body || "{}");
        const { userId, youtubeHandle } = data;
        if (!userId || !youtubeHandle) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "userId and youtubeHandle required" }));
          return;
        }

        const ok = await linkDiscordToYouTube(userId, youtubeHandle);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ success: ok, youtubeHandle }));
      } catch (err) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return true;
  }

  // 5. Webpage HTML UI
  const forwardedHost = req.headers["x-forwarded-host"] || "";
  const isDashboardHost = (req.headers.host || "").includes("discord-music.techwithjoshi.in") ||
                          forwardedHost.includes("discord-music.techwithjoshi.in");
  if (isDashboardHost || pathname === "/playlist" || pathname === "/music") {
    const prefillUser = urlObj.searchParams.get("user") || urlObj.searchParams.get("userId") || "";
    const html = getDashboardHTML(prefillUser);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(html);
    return true;
  }

  return false;
}

/**
 * Returns the modern, responsive Web Dashboard HTML.
 */
function getDashboardHTML(prefillUser) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Noni Music • Discord Custom Playlist & Sync</title>
  <link rel="icon" href="https://storage.googleapis.com/pr-newsroom-wp/1/2018/11/Spotify_Logo_RGB_Green.png">
  <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet">
  <style>
    :root {
      --bg: #090b10;
      --card-bg: rgba(22, 27, 34, 0.7);
      --border: rgba(255, 255, 255, 0.08);
      --accent: #1db954;
      --accent-hover: #1ed760;
      --text: #f0f6fc;
      --text-muted: #8b949e;
      --danger: #f85149;
    }

    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: 'Plus Jakarta Sans', -apple-system, sans-serif;
      background-color: var(--bg);
      color: var(--text);
      min-height: 100vh;
      display: flex;
      flex-direction: column;
      align-items: center;
      padding: 30px 16px;
      background-image: 
        radial-gradient(circle at 10% 20%, rgba(29, 185, 84, 0.12) 0%, transparent 40%),
        radial-gradient(circle at 90% 80%, rgba(138, 43, 226, 0.12) 0%, transparent 40%);
    }

    .container {
      width: 100%;
      max-width: 850px;
      display: flex;
      flex-direction: column;
      gap: 24px;
    }

    /* Header */
    .header {
      background: var(--card-bg);
      backdrop-filter: blur(16px);
      border: 1px solid var(--border);
      border-radius: 20px;
      padding: 24px;
      display: flex;
      flex-direction: column;
      gap: 16px;
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.4);
    }
    .top-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 12px;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .brand-icon {
      font-size: 28px;
      background: rgba(29, 185, 84, 0.2);
      border-radius: 12px;
      padding: 8px;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .brand h1 {
      font-size: 22px;
      font-weight: 800;
      letter-spacing: -0.5px;
    }
    .brand p {
      font-size: 13px;
      color: var(--text-muted);
    }

    /* Identity Bar */
    .identity-row {
      display: flex;
      align-items: center;
      gap: 12px;
      flex-wrap: wrap;
      padding-top: 12px;
      border-top: 1px solid var(--border);
    }
    .input-box {
      flex: 1;
      min-width: 220px;
      background: rgba(0, 0, 0, 0.4);
      border: 1px solid var(--border);
      color: #fff;
      padding: 10px 14px;
      border-radius: 10px;
      font-size: 14px;
      outline: none;
      transition: all 0.2s;
    }
    .input-box:focus {
      border-color: var(--accent);
      box-shadow: 0 0 10px rgba(29, 185, 84, 0.3);
    }
    .btn {
      background: var(--accent);
      color: #000;
      font-weight: 700;
      padding: 10px 18px;
      border-radius: 10px;
      border: none;
      cursor: pointer;
      font-size: 14px;
      transition: all 0.2s;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .btn:hover {
      background: var(--accent-hover);
      transform: translateY(-1px);
    }
    .btn-secondary {
      background: rgba(255, 255, 255, 0.08);
      color: #fff;
    }
    .btn-secondary:hover {
      background: rgba(255, 255, 255, 0.15);
    }

    /* Add Song Card */
    .card {
      background: var(--card-bg);
      backdrop-filter: blur(16px);
      border: 1px solid var(--border);
      border-radius: 20px;
      padding: 20px;
    }
    .card-title {
      font-size: 16px;
      font-weight: 700;
      margin-bottom: 12px;
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .add-row {
      display: flex;
      gap: 10px;
      flex-wrap: wrap;
    }

    /* Playlist Container */
    .playlist-stats {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 8px 4px;
      font-size: 14px;
      color: var(--text-muted);
    }
    .song-list {
      display: flex;
      flex-direction: column;
      gap: 10px;
      margin-top: 10px;
    }
    .song-item {
      display: flex;
      align-items: center;
      justify-content: space-between;
      background: rgba(255, 255, 255, 0.03);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 12px 16px;
      transition: all 0.2s ease;
    }
    .song-item:hover {
      background: rgba(255, 255, 255, 0.06);
      transform: scale(1.005);
      border-color: rgba(29, 185, 84, 0.3);
    }
    .song-left {
      display: flex;
      align-items: center;
      gap: 14px;
      overflow: hidden;
    }
    .song-thumb {
      width: 48px;
      height: 48px;
      border-radius: 8px;
      object-fit: cover;
      flex-shrink: 0;
    }
    .song-info {
      display: flex;
      flex-direction: column;
      gap: 2px;
      overflow: hidden;
    }
    .song-title {
      font-size: 15px;
      font-weight: 600;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .song-artist {
      font-size: 12px;
      color: var(--text-muted);
    }
    .song-meta {
      display: flex;
      align-items: center;
      gap: 16px;
      flex-shrink: 0;
    }
    .song-duration {
      font-size: 13px;
      color: var(--text-muted);
      font-weight: 500;
    }
    .btn-delete {
      background: rgba(248, 81, 73, 0.12);
      color: var(--danger);
      border: 1px solid rgba(248, 81, 73, 0.3);
      padding: 6px 12px;
      border-radius: 8px;
      cursor: pointer;
      font-size: 12px;
      font-weight: 600;
      transition: all 0.2s;
    }
    .btn-delete:hover {
      background: var(--danger);
      color: #fff;
    }

    .empty-state {
      text-align: center;
      padding: 40px 20px;
      color: var(--text-muted);
    }
    .badge {
      display: inline-block;
      padding: 3px 8px;
      border-radius: 6px;
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      background: rgba(29, 185, 84, 0.2);
      color: var(--accent);
    }

    #notification {
      position: fixed;
      bottom: 24px;
      right: 24px;
      padding: 12px 20px;
      border-radius: 12px;
      background: #1f242c;
      color: #fff;
      font-size: 14px;
      font-weight: 600;
      border: 1px solid var(--border);
      box-shadow: 0 10px 25px rgba(0,0,0,0.5);
      display: none;
      z-index: 1000;
    }
  </style>
</head>
<body>

<div class="container">
  <!-- Top Navigation & Profile Bar -->
  <div class="header">
    <div class="top-bar">
      <div class="brand">
        <div class="brand-icon">🎵</div>
        <div>
          <h1>Noni Music Dashboard</h1>
          <p>discord-music.techwithjoshi.in • 100% Ad-Free Audio Engine</p>
        </div>
      </div>
      <div>
        <span class="badge">Live Sync Active</span>
      </div>
    </div>

    <!-- User Identity & YouTube Link -->
    <div class="identity-row">
      <input type="text" id="discordUserId" class="input-box" placeholder="Your Discord User ID" value="${prefillUser}">
      <button class="btn btn-secondary" onclick="loadUserPlaylist()">🔄 Load Library</button>
      
      <input type="text" id="youtubeHandle" class="input-box" placeholder="Your YouTube Handle (e.g. @FluidIsLive)">
      <button class="btn btn-secondary" onclick="linkYouTubeAccount()">🔗 Link YouTube</button>
    </div>
  </div>

  <!-- Add New Music Card -->
  <div class="card">
    <div class="card-title">➕ Add Song to Playlist</div>
    <div class="add-row">
      <input type="text" id="songQuery" class="input-box" placeholder="Paste Spotify URL, YouTube URL, or Song Title...">
      <button class="btn" id="btnAddSong" onclick="addSong()">Add Track</button>
    </div>
  </div>

  <!-- Saved Tracks List -->
  <div class="card">
    <div class="playlist-stats">
      <span id="trackCount">0 Songs in Your Custom Playlist</span>
      <span>Synced with Discord <code>/play</code></span>
    </div>

    <div class="song-list" id="songList">
      <div class="empty-state">Enter your Discord User ID above and click "Load Library" to view your playlist!</div>
    </div>
  </div>
</div>

<div id="notification"></div>

<script>
  function showToast(msg, isError = false) {
    const toast = document.getElementById("notification");
    toast.textContent = msg;
    toast.style.borderColor = isError ? "var(--danger)" : "var(--accent)";
    toast.style.display = "block";
    setTimeout(() => { toast.style.display = "none"; }, 3500);
  }

  async function loadUserPlaylist() {
    const userId = document.getElementById("discordUserId").value.trim();
    if (!userId) {
      showToast("Please enter your Discord User ID", true);
      return;
    }

    try {
      const res = await fetch('/api/playlist?userId=' + encodeURIComponent(userId));
      const data = await res.json();
      if (!data.success) {
        showToast(data.error || "Failed to load playlist", true);
        return;
      }

      if (data.youtubeHandle) {
        document.getElementById("youtubeHandle").value = "@" + data.youtubeHandle;
      }

      renderSongs(data.songs || []);
      showToast("Playlist loaded successfully!");
    } catch (e) {
      showToast("Network error loading playlist", true);
    }
  }

  function renderSongs(songs) {
    const list = document.getElementById("songList");
    const count = document.getElementById("trackCount");
    count.textContent = songs.length + " Songs in Your Custom Playlist";

    if (!songs || songs.length === 0) {
      list.innerHTML = '<div class="empty-state">Your playlist is empty! Add songs above or click [➕ Add to Playlist] on Discord.</div>';
      return;
    }

    list.innerHTML = songs.map((s, index) => \`
      <div class="song-item">
        <div class="song-left">
          <img src="\${s.thumbnail || 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?auto=format&fit=crop&w=100&q=80'}" class="song-thumb" alt="art">
          <div class="song-info">
            <span class="song-title">\${escapeHtml(s.title)}</span>
            <span class="song-artist">\${escapeHtml(s.artist)} • \${s.source === 'spotify' ? '🟢 Spotify' : '🔴 YouTube'}</span>
          </div>
        </div>
        <div class="song-meta">
          <span class="song-duration">\${s.duration || '0:00'}</span>
          <button class="btn-delete" onclick="removeSong('\${s.id}')">🗑️ Remove</button>
        </div>
      </div>
    \`).join("");
  }

  async function addSong() {
    const userId = document.getElementById("discordUserId").value.trim();
    const query = document.getElementById("songQuery").value.trim();
    if (!userId) {
      showToast("Please enter your Discord User ID first", true);
      return;
    }
    if (!query) {
      showToast("Please enter a song name or Spotify/YouTube URL", true);
      return;
    }

    const btn = document.getElementById("btnAddSong");
    btn.disabled = true;
    btn.textContent = "Resolving...";

    try {
      const res = await fetch('/api/playlist/add', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, query })
      });
      const data = await res.json();
      if (data.success) {
        showToast("Added " + data.addedCount + " track(s)!");
        document.getElementById("songQuery").value = "";
        loadUserPlaylist();
      } else {
        showToast(data.error || "Failed to add song", true);
      }
    } catch (e) {
      showToast("Error adding song", true);
    } finally {
      btn.disabled = false;
      btn.textContent = "Add Track";
    }
  }

  async function removeSong(songId) {
    const userId = document.getElementById("discordUserId").value.trim();
    if (!userId || !songId) return;

    try {
      const res = await fetch('/api/playlist/remove', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, songId })
      });
      const data = await res.json();
      if (data.success) {
        showToast("Track removed from your playlist");
        loadUserPlaylist();
      } else {
        showToast("Failed to remove track", true);
      }
    } catch (e) {
      showToast("Error removing track", true);
    }
  }

  async function linkYouTubeAccount() {
    const userId = document.getElementById("discordUserId").value.trim();
    const handle = document.getElementById("youtubeHandle").value.trim();
    if (!userId || !handle) {
      showToast("Enter both Discord User ID & YouTube Handle", true);
      return;
    }

    try {
      const res = await fetch('/api/playlist/link-youtube', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, youtubeHandle: handle })
      });
      const data = await res.json();
      if (data.success) {
        showToast("Linked YouTube: @" + data.youtubeHandle);
      } else {
        showToast(data.error || "Failed to link YouTube", true);
      }
    } catch (e) {
      showToast("Error linking YouTube account", true);
    }
  }

  function escapeHtml(str) {
    if (!str) return "";
    return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  // Auto-load if user param present
  window.addEventListener('DOMContentLoaded', () => {
    if (document.getElementById("discordUserId").value.trim()) {
      loadUserPlaylist();
    }
  });
</script>

</body>
</html>`;
}
