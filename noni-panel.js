/**
 * noni-panel.js
 * Unified Web Control Panel & Stream Activation Engine for Noni (YouTube + Kick + Giveaway).
 * Routes:
 *   - GET  /panel                         -> Password-gated Noni Control Panel UI
 *   - GET  /api/panel/status              -> Aggregated YT, Kick, StreamGate & Giveaway status (Auth required)
 *   - POST /api/panel/golive              -> Force-wake & post "Main aa gayi" intro to YT and/or Kick (Auth required)
 *   - POST /api/panel/say                 -> Send custom message to YT, Kick, or Both (Auth required)
 *   - POST /api/panel/giveaway/:action    -> Start / Stop / Pick Winner for Giveaway (Auth required)
 */

import {
  wakeLiveChatEngine,
  getLiveChatStatus,
  sendVoiceChatMessage,
  extractYouTubeVideoId,
} from "./live-chat.js";
import {
  wakeKickChatEngine,
  getKickChatStatus,
  postKickChatMessage,
} from "./kick-chat.js";
import {
  getStreamGateState,
  markManualWakeup,
} from "./stream-gate.js";
import {
  getGiveawayStats,
  startGiveaway,
  stopGiveaway,
  pickGiveawayWinner,
} from "./stream-memory-game.js";

const DEFAULT_INTRO_MSG =
  `🌸✨ Main aa gayi guys! Noni is here & STREAM IS LIVE! Baat karni ho toh "noni hello" likho! 🎮🔥`;

/**
 * Shared activation helper used by Discord (/golive, !golive) and Web Panel (/api/panel/golive).
 */
export async function activateNoniOnStreams({
  platform = "both",
  youtubeUrl = "",
  customMessage = "",
} = {}) {
  const target = String(platform || "both").toLowerCase();
  const wantYt = target === "both" || target === "yt" || target === "youtube";
  const wantKick = target === "both" || target === "kick";
  const cleanMsg = (customMessage || "").trim() || DEFAULT_INTRO_MSG;
  const videoId = extractYouTubeVideoId(youtubeUrl);

  markManualWakeup();

  const tasks = [];
  if (wantYt) {
    tasks.push(
      wakeLiveChatEngine({
        videoId,
        force: true,
        announce: true,
        customMessage: cleanMsg,
      }).then((res) => ({ platform: "youtube", ...res }))
    );
  }
  if (wantKick) {
    tasks.push(
      wakeKickChatEngine({
        force: true,
        announce: true,
        customMessage: cleanMsg,
      }).then((res) => ({ platform: "kick", ...res }))
    );
  }

  const results = await Promise.allSettled(tasks);
  const out = {
    success: true,
    platform: target,
    youtube: null,
    kick: null,
    streamGate: getStreamGateState(),
  };

  for (const r of results) {
    if (r.status === "fulfilled") {
      if (r.value.platform === "youtube") out.youtube = r.value;
      if (r.value.platform === "kick") out.kick = r.value;
    } else {
      const msg = r.reason?.message || String(r.reason);
      if (wantYt && !out.youtube) out.youtube = { ok: false, error: msg };
      else if (wantKick && !out.kick) out.kick = { ok: false, error: msg };
    }
  }

  return out;
}

function parseJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      try {
        resolve(JSON.parse(body || "{}"));
      } catch (err) {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function isAuthorized(req, urlObj, panelPassword) {
  const expected = panelPassword || process.env.PANEL_PASSWORD || "fluidislive@2024";
  const auth = req.headers.authorization || "";
  const bearer = auth.replace(/^Bearer\s+/i, "").trim();
  const headerPass = (req.headers["x-panel-password"] || "").trim();
  const qToken = (urlObj.searchParams.get("password") || urlObj.searchParams.get("token") || "").trim();
  return bearer === expected || headerPass === expected || qToken === expected;
}

export async function handleNoniPanelRequest(req, res, { panelPassword = "" } = {}) {
  const urlObj = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const pathname = urlObj.pathname;

  if (pathname !== "/panel" && !pathname.startsWith("/api/panel")) {
    return false;
  }

  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Panel-Password");

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return true;
  }

  if (req.method === "GET" && pathname === "/panel") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(renderNoniPanelHtml());
    return true;
  }

  if (!isAuthorized(req, urlObj, panelPassword)) {
    res.writeHead(401, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ success: false, error: "Galat password! Access denied." }));
    return true;
  }

  if (req.method === "GET" && pathname === "/api/panel/status") {
    try {
      const [yt, kick] = await Promise.all([
        Promise.resolve(getLiveChatStatus()),
        getKickChatStatus(),
      ]);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          success: true,
          youtube: yt,
          kick: {
            connected: kick.connected,
            isLive: kick.isLive,
            wsDiagnostic: kick.wsDiagnostic,
            wsError: kick.wsError,
            channelSlug: kick.channelSlug,
            botUsername: kick.botUsername,
            tokenValid: kick.tokenValid,
            streamTitle: kick.streamTitle,
            viewersCount: kick.viewersCount,
          },
          streamGate: getStreamGateState(),
          giveaway: getGiveawayStats(),
        })
      );
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: false, error: err.message }));
    }
    return true;
  }

  if (req.method === "POST" && pathname === "/api/panel/golive") {
    try {
      const body = await parseJsonBody(req);
      const result = await activateNoniOnStreams({
        platform: body.platform || "both",
        youtubeUrl: body.youtubeUrl || "",
        customMessage: body.message || "",
      });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(result));
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: false, error: err.message }));
    }
    return true;
  }

  if (req.method === "POST" && pathname === "/api/panel/say") {
    try {
      const body = await parseJsonBody(req);
      const text = (body.text || "").trim();
      const platform = String(body.platform || "both").toLowerCase();
      if (!text) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ success: false, error: "Message text is required" }));
        return true;
      }

      const out = { success: true, youtube: null, kick: null };
      if (platform === "both" || platform === "youtube" || platform === "yt") {
        out.youtube = await sendVoiceChatMessage(text);
      }
      if (platform === "both" || platform === "kick") {
        const ok = await postKickChatMessage(text);
        out.kick = { success: ok };
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(out));
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: false, error: err.message }));
    }
    return true;
  }

  if (req.method === "POST" && pathname.startsWith("/api/panel/giveaway/")) {
    const action = pathname.split("/").pop();
    try {
      const body = await parseJsonBody(req).catch(() => ({}));
      if (action === "start") {
        const ga = startGiveaway({
          prize: body.prize || "1000 VP",
          minMessages: body.minMessages || 3,
        });
        const announceMsg = `🎁🔥 [${ga.prize} GIVEAWAY OPEN!] !enter likho (min ${ga.minMessages} msgs + Follow IG @fluidislive, Kick Fluidislive, YT & Discord)! 🎟️✨`;
        const chatPost = await sendVoiceChatMessage(announceMsg).catch((e) => ({ success: false, reason: e.message }));
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ success: true, giveaway: getGiveawayStats(), announceMsg, chatPost }));
        return true;
      }
      if (action === "stop") {
        const st = stopGiveaway();
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ success: true, giveaway: st }));
        return true;
      }
      if (action === "pick") {
        const win = pickGiveawayWinner();
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ success: win.ok, result: win }));
        return true;
      }
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: false, error: err.message }));
      return true;
    }
  }

  return false;
}

function renderNoniPanelHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Noni Live Control Panel • YT + Kick</title>
  <style>
    :root {
      --bg: #0b0e14;
      --card: #131823;
      --border: rgba(255,255,255,0.08);
      --accent: #ff2d75;
      --green: #10b981;
      --red: #ef4444;
      --amber: #f59e0b;
      --text: #f3f4f6;
      --muted: #9ca3af;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      min-height: 100vh;
      padding: 24px 16px;
      display: flex;
      justify-content: center;
    }
    .wrap { width: 100%; max-width: 820px; display: flex; flex-direction: column; gap: 16px; }
    .card {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 20px;
    }
    h1 { font-size: 22px; margin-bottom: 4px; }
    h2 { font-size: 16px; margin-bottom: 12px; color: #fff; }
    .sub { font-size: 13px; color: var(--muted); }
    .row { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 12px; }
    input, select, textarea {
      width: 100%;
      background: #0a0d13;
      border: 1px solid var(--border);
      color: #fff;
      padding: 10px 12px;
      border-radius: 10px;
      font-size: 14px;
      outline: none;
    }
    input:focus, select:focus, textarea:focus { border-color: var(--accent); }
    button {
      background: var(--accent);
      color: #fff;
      border: none;
      border-radius: 10px;
      padding: 10px 16px;
      font-weight: 700;
      cursor: pointer;
      font-size: 14px;
    }
    button:hover { opacity: 0.92; }
    button.sec { background: #1f2937; }
    button.green { background: var(--green); color: #052e16; }
    button.red { background: var(--red); }
    .pill {
      display: inline-block;
      padding: 3px 10px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 700;
      background: rgba(255,255,255,0.08);
    }
    .ok { background: rgba(16,185,129,0.2); color: #34d399; }
    .bad { background: rgba(239,68,68,0.2); color: #f87171; }
    .warn { background: rgba(245,158,11,0.2); color: #fbbf24; }
    .kv { font-size: 13px; color: var(--muted); line-height: 1.7; margin-top: 8px; }
    .kv b { color: #e5e7eb; }
    .hidden { display: none !important; }
    pre {
      background: #0a0d13;
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 12px;
      font-size: 12px;
      color: #cbd5e1;
      overflow-x: auto;
      white-space: pre-wrap;
    }
  </style>
</head>
<body>
  <div class="wrap">
    <div id="loginCard" class="card" style="max-width:440px; margin: 60px auto; width:100%;">
      <h1>🔒 Noni Panel Login</h1>
      <p class="sub" style="margin: 6px 0 14px;">Sirf Fluid ke liye — password daal ke panel unlock karein.</p>
      <div class="row">
        <input id="secret" type="password" placeholder="Enter Panel Password" onkeydown="if(event.key==='Enter')login()" />
        <button onclick="login()" style="width:100%;">🔓 Unlock Noni Panel</button>
      </div>
      <div id="loginErr" class="sub" style="color:#f87171; margin-top:10px;"></div>
    </div>

    <div id="app" class="hidden" style="display:flex; flex-direction:column; gap:16px;">
      <div class="card">
        <div class="row" style="justify-content: space-between;">
          <div>
            <h1>🌸 Noni Live Control Panel</h1>
            <div class="sub">One-click YouTube + Kick activation, live chat intro, and giveaway controls</div>
          </div>
          <div class="row">
            <button class="sec" onclick="loadStatus()">🔄 Refresh</button>
            <button class="red" onclick="logout()">🔒 Lock</button>
          </div>
        </div>
      </div>

      <div class="grid">
        <div class="card">
          <h2>📺 YouTube Live Chat</h2>
          <div id="ytBadge" class="pill warn">Checking...</div>
          <div id="ytInfo" class="kv">Loading...</div>
        </div>
        <div class="card">
          <h2>🟢 Kick Live Chat</h2>
          <div id="kickBadge" class="pill warn">Checking...</div>
          <div id="kickInfo" class="kv">Loading...</div>
        </div>
      </div>

      <div class="card">
        <h2>🚀 Activate Noni on Stream ("Main aa gayi" + Chat Active)</h2>
        <div class="grid" style="margin-bottom: 10px;">
          <div>
            <label class="sub">Platform</label>
            <select id="goPlatform">
              <option value="both">Both (YouTube + Kick)</option>
              <option value="youtube">YouTube Only</option>
              <option value="kick">Kick Only</option>
            </select>
          </div>
          <div>
            <label class="sub">YouTube Stream URL / Video ID (Optional)</label>
            <input id="goYtUrl" placeholder="https://youtube.com/live/... or videoId" />
          </div>
        </div>
        <div style="margin-bottom: 12px;">
          <label class="sub">Intro Message (Optional — blank = default "Main aa gayi" intro)</label>
          <input id="goMsg" placeholder='🌸✨ Main aa gayi guys! Noni is here & STREAM IS LIVE! Baat karni ho toh "noni hello" likho! 🎮🔥' />
        </div>
        <button class="green" onclick="goLive()">⚡ Activate Noni &amp; Post Intro</button>
      </div>

      <div class="card">
        <h2>💬 Send Live Chat Message</h2>
        <div class="row">
          <select id="sayPlatform" style="width: 170px;">
            <option value="both">Both (YT + Kick)</option>
            <option value="youtube">YouTube Only</option>
            <option value="kick">Kick Only</option>
          </select>
          <input id="sayText" placeholder="Noni se chat me kuch bulwao..." style="flex:1; min-width: 220px;" />
          <button onclick="sendSay()">Send</button>
        </div>
      </div>

      <div class="card">
        <h2>🎁 Giveaway Controls</h2>
        <div id="gaInfo" class="kv" style="margin-bottom: 10px;">—</div>
        <div class="row">
          <input id="gaPrize" value="1000 VP" style="width: 160px;" />
          <button class="green" onclick="gaAction('start')">Start</button>
          <button class="sec" onclick="gaAction('pick')">Pick Winner</button>
          <button class="red" onclick="gaAction('stop')">Stop</button>
        </div>
      </div>

      <div class="card">
        <h2>📋 Action Log</h2>
        <pre id="log">Ready.</pre>
      </div>
    </div>
  </div>

  <script>
    const secretEl = document.getElementById("secret");
    const loginCard = document.getElementById("loginCard");
    const appEl = document.getElementById("app");
    const loginErr = document.getElementById("loginErr");
    const logEl = document.getElementById("log");

    function getPass() {
      return localStorage.getItem("noni_panel_password") || "";
    }
    function showApp(unlocked) {
      loginCard.classList.toggle("hidden", unlocked);
      appEl.classList.toggle("hidden", !unlocked);
    }
    async function login() {
      loginErr.textContent = "";
      const p = secretEl.value.trim();
      if (!p) { loginErr.textContent = "Password enter karo."; return; }
      localStorage.setItem("noni_panel_password", p);
      const ok = await loadStatus(true);
      if (!ok) {
        localStorage.removeItem("noni_panel_password");
        showApp(false);
        loginErr.textContent = "Galat password!";
      }
    }
    function logout() {
      localStorage.removeItem("noni_panel_password");
      secretEl.value = "";
      showApp(false);
    }
    function log(obj) {
      logEl.textContent = typeof obj === "string" ? obj : JSON.stringify(obj, null, 2);
    }
    async function api(path, opts = {}) {
      const headers = { "Content-Type": "application/json", ...(opts.headers || {}) };
      const pass = getPass();
      if (pass) headers["Authorization"] = "Bearer " + pass;
      const res = await fetch(path, { ...opts, headers });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || ("HTTP " + res.status));
      return data;
    }
    async function loadStatus(isLoginAttempt = false) {
      try {
        const d = await api("/api/panel/status");
        showApp(true);
        const yt = d.youtube || {};
        const ytBadge = document.getElementById("ytBadge");
        ytBadge.className = "pill " + (yt.isLive ? "ok" : yt.listening ? "warn" : "bad");
        ytBadge.textContent = yt.isLive ? "LIVE & POSTING" : yt.listening ? "LISTENING (NO CHAT ID)" : "IDLE / OFFLINE";
        document.getElementById("ytInfo").innerHTML =
          "<b>Video ID:</b> " + (yt.videoId || "none") + "<br>" +
          "<b>Chat ID:</b> " + (yt.chatId ? "Ready" : "Missing") + "<br>" +
          "<b>OAuth Tokens:</b> " + (yt.hasYouTubeTokens ? "✅ Loaded" : "❌ Missing") + "<br>" +
          "<b>Token Error:</b> " + (yt.tokenError || "none") + "<br>" +
          "<b>Connect Error:</b> " + (yt.lastConnectError || "none") + "<br>" +
          "<b>Replies Today:</b> " + (yt.dailyReplyCount || 0) + "/180";

        const k = d.kick || {};
        const kBadge = document.getElementById("kickBadge");
        kBadge.className = "pill " + (k.connected ? "ok" : "bad");
        kBadge.textContent = k.connected ? "WS CONNECTED" : "DISCONNECTED";
        document.getElementById("kickInfo").innerHTML =
          "<b>Channel:</b> " + (k.channelSlug || "fluidislive") + " (" + (k.isLive ? "LIVE" : "Offline") + ")<br>" +
          "<b>Bot:</b> @" + (k.botUsername || "Noni_Ai") + "<br>" +
          "<b>Token Valid:</b> " + (k.tokenValid ? "✅ Yes" : "❌ Invalid") + "<br>" +
          "<b>WS State:</b> " + (k.wsDiagnostic || "unknown") + "<br>" +
          "<b>WS Error:</b> " + (k.wsError || "none");

        const g = d.giveaway || {};
        document.getElementById("gaInfo").innerHTML =
          "<b>Active:</b> " + (g.active ? "✅ YES" : "No") + " | <b>Prize:</b> " + (g.prize || "1000 VP") +
          " | <b>Entries:</b> " + (g.totalEntries || 0) + " (" + (g.totalTickets || 0) + " tickets)";
        log("Status refreshed.");
        return true;
      } catch (e) {
        if (!isLoginAttempt) log("Error: " + e.message);
        return false;
      }
    }
    async function goLive() {
      log("Activating Noni on stream...");
      try {
        const res = await api("/api/panel/golive", {
          method: "POST",
          body: JSON.stringify({
            platform: document.getElementById("goPlatform").value,
            youtubeUrl: document.getElementById("goYtUrl").value.trim(),
            message: document.getElementById("goMsg").value.trim(),
          }),
        });
        log(res);
        loadStatus();
      } catch (e) { log("Error: " + e.message); }
    }
    async function sendSay() {
      try {
        const res = await api("/api/panel/say", {
          method: "POST",
          body: JSON.stringify({
            platform: document.getElementById("sayPlatform").value,
            text: document.getElementById("sayText").value.trim(),
          }),
        });
        document.getElementById("sayText").value = "";
        log(res);
      } catch (e) { log("Error: " + e.message); }
    }
    async function gaAction(action) {
      try {
        const body = action === "start" ? { prize: document.getElementById("gaPrize").value.trim() || "1000 VP" } : {};
        const res = await api("/api/panel/giveaway/" + action, { method: "POST", body: JSON.stringify(body) });
        log(res);
        loadStatus();
      } catch (e) { log("Error: " + e.message); }
    }

    if (getPass()) {
      loadStatus(true).then((ok) => { if (!ok) showApp(false); });
    } else {
      showApp(false);
    }
  </script>
</body>
</html>`;
}
