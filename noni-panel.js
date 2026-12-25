/**
 * noni-panel.js
 * Unified Common Control Panel & Stream Activation Engine for Noni
 * (YouTube + Kick + Live Runtime Logs + Render Deploy Status + Giveaway).
 *
 * Routes:
 *   - GET  /panel                         -> Password-gated Common Control Panel UI
 *   - GET  /api/panel/status              -> Aggregated YT, Kick, StreamGate, Giveaway & Build status
 *   - GET  /api/panel/logs                -> Live Node runtime logs + Kick logs
 *   - GET  /api/panel/deploys             -> Render Deploy status (uses RENDER_API_KEY + RENDER_SERVICE_ID if configured)
 *   - POST /api/panel/golive              -> Force-wake & post "Main aa gayi" intro to YT and/or Kick
 *   - POST /api/panel/say                 -> Send custom message to YT, Kick, or Both
 *   - POST /api/panel/giveaway/:action    -> Start / Stop / Pick Winner for Giveaway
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
import { getRuntimeLogs, getServerBuildInfo } from "./runtime-logs.js";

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

async function fetchRenderDeploys() {
  const apiKey = process.env.RENDER_API_KEY;
  const serviceId = process.env.RENDER_SERVICE_ID;
  const build = getServerBuildInfo();

  if (!apiKey || !serviceId) {
    return {
      configured: false,
      build,
      deploys: [],
      note: "Render Deploy list live dekhne ke liye Render Dashboard -> Environment me RENDER_API_KEY add karein (RENDER_SERVICE_ID Render khud inject karta hai).",
    };
  }

  try {
    const res = await fetch(`https://api.render.com/v1/services/${encodeURIComponent(serviceId)}/deploys?limit=6`, {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json",
      },
    });
    if (!res.ok) {
      return {
        configured: true,
        build,
        deploys: [],
        error: `Render API HTTP ${res.status}`,
      };
    }
    const raw = await res.json();
    const deploys = (Array.isArray(raw) ? raw : []).map((entry) => {
      const d = entry.deploy || entry;
      return {
        id: d.id,
        status: d.status,
        trigger: d.trigger,
        commitId: d.commit?.id ? d.commit.id.slice(0, 7) : null,
        commitMessage: d.commit?.message || "",
        createdAt: d.createdAt,
        finishedAt: d.finishedAt,
      };
    });
    return { configured: true, build, deploys };
  } catch (err) {
    return { configured: true, build, deploys: [], error: err.message };
  }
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
          build: getServerBuildInfo(),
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

  if (req.method === "GET" && pathname === "/api/panel/logs") {
    try {
      const limit = Number(urlObj.searchParams.get("limit") || 150);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          success: true,
          build: getServerBuildInfo(),
          logs: getRuntimeLogs(limit),
        })
      );
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: false, error: err.message }));
    }
    return true;
  }

  if (req.method === "GET" && pathname === "/api/panel/deploys") {
    const info = await fetchRenderDeploys();
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ success: true, ...info }));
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
  <title>Noni Common Control Panel • YT + Kick + Render Logs</title>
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
    .wrap { width: 100%; max-width: 960px; display: flex; flex-direction: column; gap: 16px; }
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
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 12px; }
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
    button, a.btn {
      background: var(--accent);
      color: #fff;
      border: none;
      border-radius: 10px;
      padding: 10px 16px;
      font-weight: 700;
      cursor: pointer;
      font-size: 14px;
      text-decoration: none;
      display: inline-block;
    }
    button:hover, a.btn:hover { opacity: 0.92; }
    button.sec, a.btn.sec { background: #1f2937; }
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
      background: #070a0f;
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 12px;
      font-size: 12px;
      line-height: 1.5;
      color: #cbd5e1;
      overflow-x: auto;
      white-space: pre-wrap;
      max-height: 360px;
      overflow-y: auto;
    }
    .deploy-item {
      display: flex;
      justify-content: space-between;
      gap: 10px;
      padding: 8px 10px;
      border-bottom: 1px solid var(--border);
      font-size: 13px;
    }
    .deploy-item:last-child { border-bottom: none; }
  </style>
</head>
<body>
  <div class="wrap">
    <div id="loginCard" class="card" style="max-width:440px; margin: 60px auto; width:100%;">
      <h1>🔒 Noni Common Panel</h1>
      <p class="sub" style="margin: 6px 0 14px;">Sirf Fluid ke liye — password daal ke panel unlock karein.</p>
      <div class="row">
        <input id="secret" type="password" placeholder="Enter Panel Password" onkeydown="if(event.key==='Enter')login()" />
        <button onclick="login()" style="width:100%;">🔓 Unlock Common Panel</button>
      </div>
      <div id="loginErr" class="sub" style="color:#f87171; margin-top:10px;"></div>
    </div>

    <div id="app" class="hidden" style="display:flex; flex-direction:column; gap:16px;">
      <div class="card">
        <div class="row" style="justify-content: space-between;">
          <div>
            <h1>🌸 Noni Common Control Panel</h1>
            <div class="sub">YouTube + Kick + Live Render Console Logs + Deploy Tracker + Giveaway</div>
          </div>
          <div class="row">
            <a class="btn sec" href="/kick" target="_blank">🟢 Kick Token Panel</a>
            <a class="btn sec" href="/playlist" target="_blank">🎵 Music Panel</a>
            <button class="sec" onclick="refreshAll()">🔄 Refresh All</button>
            <button class="red" onclick="logout()">🔒 Lock</button>
          </div>
        </div>
        <div id="buildMeta" class="kv" style="margin-top:10px;">Loading build info...</div>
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
        <div class="row" style="justify-content: space-between; margin-bottom: 10px;">
          <h2 style="margin:0;">📜 Live Render Runtime Logs (Auto-refresh 5s)</h2>
          <div class="row">
            <select id="logFilter" style="width: 150px;" onchange="renderLogs()">
              <option value="ALL">All Logs</option>
              <option value="LiveChat">YouTube Only</option>
              <option value="Kick">Kick Only</option>
              <option value="ERROR">Errors Only</option>
            </select>
            <label class="sub" style="display:flex; align-items:center; gap:6px; cursor:pointer;">
              <input id="autoLogs" type="checkbox" checked style="width:auto;" /> Live 5s
            </label>
            <button class="sec" onclick="loadLogs()">Refresh Logs</button>
          </div>
        </div>
        <pre id="runtimeLogs">Loading logs...</pre>
      </div>

      <div class="card">
        <div class="row" style="justify-content: space-between; margin-bottom: 10px;">
          <h2 style="margin:0;">🚢 Render Deploys Status</h2>
          <button class="sec" onclick="loadDeploys()">Check Deploys</button>
        </div>
        <div id="deploysBox" class="kv">Loading deploy status...</div>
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
        <h2>📋 Action Output</h2>
        <pre id="log" style="max-height: 180px;">Ready.</pre>
      </div>
    </div>
  </div>

  <script>
    const secretEl = document.getElementById("secret");
    const loginCard = document.getElementById("loginCard");
    const appEl = document.getElementById("app");
    const loginErr = document.getElementById("loginErr");
    const logEl = document.getElementById("log");
    let cachedLogs = [];
    let pollTimer = null;

    function getPass() {
      return localStorage.getItem("noni_panel_password") || "";
    }
    function showApp(unlocked) {
      loginCard.classList.toggle("hidden", unlocked);
      appEl.classList.toggle("hidden", !unlocked);
      if (unlocked && !pollTimer) {
        pollTimer = setInterval(() => {
          if (document.getElementById("autoLogs").checked) loadLogs();
        }, 5000);
      } else if (!unlocked && pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
    }
    async function login() {
      loginErr.textContent = "";
      const p = secretEl.value.trim();
      if (!p) { loginErr.textContent = "Password enter karo."; return; }
      localStorage.setItem("noni_panel_password", p);
      const ok = await refreshAll(true);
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
      const ts = new Date().toLocaleTimeString();
      const line = "[" + ts + "] " + (typeof obj === "string" ? obj : JSON.stringify(obj, null, 2));
      const history = JSON.parse(localStorage.getItem("noni_action_log_history") || "[]");
      history.push(line);
      while (history.length > 30) history.shift();
      localStorage.setItem("noni_action_log_history", JSON.stringify(history));
      logEl.textContent = history.join("\\n\\n");
      logEl.scrollTop = logEl.scrollHeight;
    }
    (function initActionLog() {
      const history = JSON.parse(localStorage.getItem("noni_action_log_history") || "[]");
      if (history.length) {
        logEl.textContent = history.join("\\n\\n");
        logEl.scrollTop = logEl.scrollHeight;
      }
    })();
    async function api(path, opts = {}) {
      const headers = { "Content-Type": "application/json", ...(opts.headers || {}) };
      const pass = getPass();
      if (pass) headers["Authorization"] = "Bearer " + pass;
      const res = await fetch(path, { ...opts, headers });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || ("HTTP " + res.status));
      return data;
    }
    function fmtUptime(sec) {
      const s = Number(sec || 0);
      const h = Math.floor(s / 3600);
      const m = Math.floor((s % 3600) / 60);
      const r = s % 60;
      return h + "h " + m + "m " + r + "s";
    }
    async function loadStatus(isLoginAttempt = false) {
      try {
        const d = await api("/api/panel/status");
        showApp(true);

        const b = d.build || {};
        document.getElementById("buildMeta").innerHTML =
          "<b>Running Commit:</b> <code>" + (b.renderCommit ? b.renderCommit.slice(0, 7) : "local/unknown") + "</code>" +
          " | <b>Uptime:</b> " + fmtUptime(b.uptimeSec) +
          " | <b>Started:</b> " + (b.startedAtIso || "—") +
          " | <b>Node:</b> " + (b.nodeVersion || "");

        const yt = d.youtube || {};
        const ytBadge = document.getElementById("ytBadge");
        ytBadge.className = "pill " + (yt.isLive ? "ok" : yt.listening ? "warn" : "bad");
        ytBadge.textContent = yt.isLive
          ? "LIVE & POSTING" + (yt.transport ? " (" + yt.transport + ")" : "")
          : yt.listening
            ? "LISTENING (NO CHAT ID)"
            : "IDLE / OFFLINE";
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
          "<b>Token Valid:</b> " + (k.tokenValid ? "✅ Yes (use Kick Panel if expired)" : "❌ Invalid — sync on /kick") + "<br>" +
          "<b>WS State:</b> " + (k.wsDiagnostic || "unknown") + "<br>" +
          "<b>WS Error:</b> " + (k.wsError || "none");

        const g = d.giveaway || {};
        document.getElementById("gaInfo").innerHTML =
          "<b>Active:</b> " + (g.active ? "✅ YES" : "No") + " | <b>Prize:</b> " + (g.prize || "1000 VP") +
          " | <b>Entries:</b> " + (g.totalEntries || 0) + " (" + (g.totalTickets || 0) + " tickets)";
        return true;
      } catch (e) {
        if (!isLoginAttempt) log("Error: " + e.message);
        return false;
      }
    }
    function renderLogs() {
      const f = document.getElementById("logFilter").value;
      const box = document.getElementById("runtimeLogs");
      const filtered = cachedLogs.filter((l) => {
        if (f === "ALL") return true;
        if (f === "ERROR") return l.level === "ERROR" || l.level === "WARN";
        return l.text.toLowerCase().includes(f.toLowerCase());
      });
      box.textContent = filtered.map((l) => "[" + l.ts + "] [" + l.level + "] " + l.text).join("\\n") || "No matching logs yet.";
      box.scrollTop = box.scrollHeight;
    }
    async function loadLogs() {
      try {
        const d = await api("/api/panel/logs?limit=200");
        cachedLogs = d.logs || [];
        renderLogs();
      } catch (e) {}
    }
    async function loadDeploys() {
      const box = document.getElementById("deploysBox");
      try {
        const d = await api("/api/panel/deploys");
        if (!d.configured) {
          box.innerHTML =
            "<b>Current Commit:</b> <code>" + (d.build?.renderCommit ? d.build.renderCommit.slice(0, 7) : "unknown") + "</code><br>" +
            "<span class='sub'>" + (d.note || "Render API key not configured.") + "</span>";
          return;
        }
        if (d.error) {
          box.innerHTML = "<span style='color:#f87171'>" + d.error + "</span>";
          return;
        }
        box.innerHTML = (d.deploys || []).map((dep) => {
          const cls = dep.status === "live" ? "ok" : dep.status.includes("fail") ? "bad" : "warn";
          return "<div class='deploy-item'><div><code>" + (dep.commitId || "—") + "</code> " +
            (dep.commitMessage || "").slice(0, 65) +
            "</div><div><span class='pill " + cls + "'>" + dep.status + "</span></div></div>";
        }).join("") || "No deploys found.";
      } catch (e) {
        box.textContent = "Deploy check error: " + e.message;
      }
    }
    async function refreshAll(isLoginAttempt = false) {
      const ok = await loadStatus(isLoginAttempt);
      if (ok) {
        loadLogs();
        loadDeploys();
      }
      return ok;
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
        refreshAll();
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
        loadLogs();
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
      refreshAll(true).then((ok) => { if (!ok) showApp(false); });
    } else {
      showApp(false);
    }
  </script>
</body>
</html>`;
}
