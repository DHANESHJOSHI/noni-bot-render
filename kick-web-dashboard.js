/**
 * kick-web-dashboard.js
 * 🌸 Modern Web Dashboard & REST API for Noni Kick Chat Engine
 * Routes:
 *   - GET  /kick or /kick-dashboard    -> Responsive HTML GUI
 *   - GET  /api/kick/status            -> Realtime Engine & Stream Status
 *   - POST /api/kick/update-token      -> Direct Login & Credential Hot-Reload
 *   - POST /api/kick/send-test         -> Send Test Message to Kick Chat
 */

import {
  getKickChatStatus,
  verifyKickUser,
  reloadKickCredentials,
  postKickChatMessage,
} from "./kick-chat.js";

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

export async function handleKickDashboardRequest(req, res) {
  const urlObj = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const pathname = urlObj.pathname;

  // CORS & Private Network Access headers
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.setHeader("Access-Control-Allow-Private-Network", "true");

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return true;
  }

  // ── 1. GET /api/kick/status ────────────────────────────────────────────────
  if (req.method === "GET" && pathname === "/api/kick/status") {
    try {
      const status = await getKickChatStatus();
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: true, ...status }));
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: false, error: err.message }));
    }
    return true;
  }

  // ── 2. POST /api/kick/update-token ─────────────────────────────────────────
  if (req.method === "POST" && pathname === "/api/kick/update-token") {
    try {
      const body = await parseJsonBody(req);
      let token = (body.token || body.auth_token || body.authorization || "").trim();
      let cookie = (body.cookie || "").trim();
      const channelSlug = (body.channelSlug || body.channel_slug || "fluidislive").trim();

      // Auto-extract from raw request text or header paste if provided
      if (!token && body.raw) {
        const authMatch = body.raw.match(/authorization:\s*(Bearer\s+[^\r\n]+)/i);
        if (authMatch) token = authMatch[1].trim();
        const cookieMatch = body.raw.match(/cookie:\s*([^\r\n]+)/i);
        if (cookieMatch) cookie = cookieMatch[1].trim();
      }

      // If token is just session_token, format as Bearer
      if (token && !token.startsWith("Bearer ") && token.includes("|")) {
        token = `Bearer ${token}`;
      }

      if (!token && cookie) {
        const sessionMatch = cookie.match(/session_token=([^;]+)/);
        if (sessionMatch) {
          token = `Bearer ${decodeURIComponent(sessionMatch[1])}`;
        }
      }

      if (!token) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ success: false, error: "Missing token or authorization header" }));
        return true;
      }

      // Verify token directly with Kick API
      const userCheck = await verifyKickUser(token, cookie);
      if (!userCheck.success) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          success: false,
          error: "Kick rejected the token: " + (userCheck.error || "User is not authenticated."),
          raw: userCheck.raw
        }));
        return true;
      }

      const user = userCheck.user;
      await reloadKickCredentials({
        authToken: token,
        cookie,
        channelSlug,
        botUsername: user.username,
        botUserId: String(user.id)
      });

      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        success: true,
        message: `Successfully authenticated & connected as @${user.username}!`,
        user: {
          id: user.id,
          username: user.username,
          email: user.email,
          profilepic: user.profilepic,
          is_2fa_setup: user.is_2fa_setup
        }
      }));
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: false, error: err.message }));
    }
    return true;
  }

  // ── 3. POST /api/kick/send-test ────────────────────────────────────────────
  if (req.method === "POST" && pathname === "/api/kick/send-test") {
    try {
      const body = await parseJsonBody(req);
      const message = (body.message || body.text || "").trim();
      if (!message) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ success: false, error: "Empty message" }));
        return true;
      }

      const sent = await postKickChatMessage(message);
      if (sent) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ success: true, message: `Sent: "${message}"` }));
      } else {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ success: false, error: "Failed to dispatch message to Kick" }));
      }
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: false, error: err.message }));
    }
    return true;
  }

  // ── 4. GET / HEAD /kick or /kick-dashboard ────────────────────────────────
  if ((req.method === "GET" || req.method === "HEAD") && (pathname === "/kick" || pathname === "/kick-dashboard")) {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    if (req.method === "HEAD") {
      res.end();
    } else {
      res.end(renderKickDashboardHtml());
    }
    return true;
  }

  return false;
}

function renderKickDashboardHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Noni 🌸 Kick Live Chat Command Center</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500;600&display=swap" rel="stylesheet">
  <style>
    :root {
      --bg: #0b0e14;
      --card-bg: rgba(21, 26, 38, 0.75);
      --card-border: rgba(255, 255, 255, 0.08);
      --kick-green: #53FC18;
      --kick-glow: rgba(83, 252, 24, 0.25);
      --noni-pink: #DEB2FF;
      --noni-glow: rgba(222, 178, 255, 0.25);
      --text: #f0f3f8;
      --muted: #8c9bb0;
      --danger: #ff4757;
      --success: #2ed573;
    }

    * { box-sizing: border-box; margin: 0; padding: 0; }

    body {
      font-family: 'Plus Jakarta Sans', sans-serif;
      background-color: var(--bg);
      color: var(--text);
      min-height: 100vh;
      display: flex;
      flex-direction: column;
      align-items: center;
      padding: 30px 16px;
      background-image: 
        radial-gradient(circle at 10% 20%, rgba(83, 252, 24, 0.08) 0%, transparent 45%),
        radial-gradient(circle at 90% 80%, rgba(222, 178, 255, 0.08) 0%, transparent 45%);
    }

    .container {
      width: 100%;
      max-width: 960px;
      display: flex;
      flex-direction: column;
      gap: 24px;
    }

    /* Header */
    .header {
      background: var(--card-bg);
      backdrop-filter: blur(16px);
      border: 1px solid var(--card-border);
      border-radius: 20px;
      padding: 24px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 16px;
      box-shadow: 0 10px 30px rgba(0,0,0,0.4);
    }

    .brand {
      display: flex;
      align-items: center;
      gap: 14px;
    }

    .brand-icon {
      font-size: 32px;
      background: var(--noni-glow);
      border: 1px solid rgba(222, 178, 255, 0.3);
      border-radius: 14px;
      width: 52px;
      height: 52px;
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .brand h1 {
      font-size: 22px;
      font-weight: 800;
      letter-spacing: -0.5px;
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .kick-badge {
      font-size: 11px;
      font-weight: 800;
      background: var(--kick-green);
      color: #000;
      padding: 3px 8px;
      border-radius: 6px;
      letter-spacing: 0.5px;
    }

    .brand p {
      font-size: 13px;
      color: var(--muted);
      margin-top: 3px;
    }

    .status-pill-group {
      display: flex;
      gap: 10px;
      flex-wrap: wrap;
    }

    .status-pill {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 8px 14px;
      border-radius: 30px;
      font-size: 12px;
      font-weight: 700;
      background: rgba(255,255,255,0.04);
      border: 1px solid var(--card-border);
    }

    .dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: var(--muted);
    }
    .dot.active {
      background: var(--kick-green);
      box-shadow: 0 0 10px var(--kick-green);
      animation: pulse 2s infinite;
    }
    .dot.live {
      background: #ff4757;
      box-shadow: 0 0 10px #ff4757;
      animation: pulse 1.5s infinite;
    }

    @keyframes pulse {
      0%, 100% { transform: scale(1); opacity: 1; }
      50% { transform: scale(1.2); opacity: 0.7; }
    }

    /* Grid Layout */
    .grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 24px;
    }
    @media (max-width: 768px) {
      .grid { grid-template-columns: 1fr; }
    }

    /* Card */
    .card {
      background: var(--card-bg);
      backdrop-filter: blur(16px);
      border: 1px solid var(--card-border);
      border-radius: 20px;
      padding: 24px;
      box-shadow: 0 10px 30px rgba(0,0,0,0.3);
      display: flex;
      flex-direction: column;
      gap: 18px;
    }

    .card-title {
      font-size: 16px;
      font-weight: 700;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }

    .card-title span {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    /* Inputs */
    .form-group {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .form-label {
      font-size: 12px;
      font-weight: 600;
      color: var(--muted);
      text-transform: uppercase;
      letter-spacing: 0.5px;
    }

    input, textarea {
      width: 100%;
      background: rgba(0,0,0,0.35);
      border: 1px solid var(--card-border);
      border-radius: 12px;
      padding: 12px 14px;
      color: #fff;
      font-family: inherit;
      font-size: 14px;
      outline: none;
      transition: all 0.2s ease;
    }
    input:focus, textarea:focus {
      border-color: var(--kick-green);
      box-shadow: 0 0 0 3px var(--kick-glow);
    }
    textarea {
      font-family: 'JetBrains Mono', monospace;
      font-size: 12px;
      resize: vertical;
      min-height: 80px;
    }

    /* Buttons */
    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      padding: 12px 20px;
      border-radius: 12px;
      font-weight: 700;
      font-size: 14px;
      cursor: pointer;
      border: none;
      transition: all 0.2s ease;
    }
    .btn-kick {
      background: var(--kick-green);
      color: #000;
    }
    .btn-kick:hover {
      box-shadow: 0 0 20px var(--kick-glow);
      transform: translateY(-1px);
    }
    .btn-secondary {
      background: rgba(255,255,255,0.06);
      color: var(--text);
      border: 1px solid var(--card-border);
    }
    .btn-secondary:hover {
      background: rgba(255,255,255,0.12);
    }
    .btn-bookmarklet {
      background: linear-gradient(135deg, #DEB2FF, #8a2be2);
      color: #fff;
      text-decoration: none;
      font-size: 13px;
      padding: 10px 16px;
      border-radius: 10px;
      cursor: grab;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }

    /* Chat Stream View */
    .chat-box {
      background: rgba(0,0,0,0.4);
      border: 1px solid var(--card-border);
      border-radius: 14px;
      height: 320px;
      overflow-y: auto;
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 8px;
      font-family: 'JetBrains Mono', monospace;
      font-size: 13px;
    }

    .chat-msg {
      background: rgba(255,255,255,0.02);
      border: 1px solid rgba(255,255,255,0.04);
      border-radius: 8px;
      padding: 8px 10px;
      line-height: 1.4;
      word-break: break-word;
    }
    .chat-msg.noni {
      border-color: rgba(222, 178, 255, 0.3);
      background: rgba(222, 178, 255, 0.05);
    }
    .chat-author {
      font-weight: 700;
      color: var(--kick-green);
      margin-right: 6px;
    }
    .chat-author.noni {
      color: var(--noni-pink);
    }
    .chat-time {
      font-size: 10px;
      color: var(--muted);
      float: right;
    }

    /* Toast */
    #toast {
      position: fixed;
      bottom: 24px;
      right: 24px;
      background: #1e2535;
      color: #fff;
      padding: 14px 20px;
      border-radius: 12px;
      border: 1px solid var(--card-border);
      box-shadow: 0 10px 30px rgba(0,0,0,0.5);
      font-size: 14px;
      font-weight: 600;
      display: none;
      z-index: 9999;
    }
  </style>
</head>
<body>
  <div class="container">
    <!-- Top Header -->
    <header class="header">
      <div class="brand">
        <div class="brand-icon">🌸</div>
        <div>
          <h1>Noni Command Center <span class="kick-badge">KICK LIVE</span></h1>
          <p>Zero-Quota Realtime Kick Chat Engine for <strong>kick.com/fluidislive</strong></p>
        </div>
      </div>
      <div class="status-pill-group">
        <div class="status-pill">
          <span id="wsDot" class="dot"></span>
          <span id="wsText">Connecting...</span>
        </div>
        <div class="status-pill">
          <span id="queueDot" class="dot active"></span>
          <span id="queueText">Queue: Idle</span>
        </div>
        <div class="status-pill">
          <span id="streamDot" class="dot"></span>
          <span id="streamText">Stream Status</span>
        </div>
        <div class="status-pill">
          <span id="authDot" class="dot"></span>
          <span id="authText">Auth: Checking...</span>
        </div>
      </div>
    </header>

    <!-- Quick Action / 1-Click Bookmarklet Card -->
    <div class="card" style="border-color: rgba(222, 178, 255, 0.3); background: linear-gradient(135deg, rgba(222, 178, 255, 0.05) 0%, rgba(83, 252, 24, 0.05) 100%);">
      <div class="card-title">
        <span>⭐ 1-Click Kick Token Synchronizer (Bookmarklet)</span>
      </div>
      <p style="font-size: 13.5px; color: var(--muted); line-height: 1.5;">
        Jab bhi Kick login expire ho, bar-bar DevTools kholne ki zaroorat nahi! Neeche diye gaye button ko drag karke apne Browser ke <strong>Bookmarks Bar</strong> me drop karein. Jab bhi aap <strong>kick.com</strong> par honge, bas is bookmark par 1-click karein aur Noni automatically authenticated ho jayegi!
      </p>
      <div style="display: flex; gap: 12px; align-items: center; flex-wrap: wrap;">
        <a class="btn-bookmarklet" id="bookmarkletLink" href="#" onclick="alert('Is button ko drag karke apne Bookmarks bar me drop karein! Jab kick.com par ho toh bas click karein.'); return false;">
          🪄 Sync Noni Kick Login
        </a>
        <button class="btn btn-secondary" onclick="copyBookmarkletCode()">📋 Copy Bookmarklet JS</button>
      </div>
    </div>

    <!-- Main Grid -->
    <div class="grid">
      <!-- Left Card: Update Credentials -->
      <div class="card">
        <div class="card-title">
          <span>🔐 Direct Kick Login & Token Update</span>
        </div>

        <!-- Raw Paste Helper -->
        <div class="form-group">
          <label class="form-label">🚀 Quick Paste (Headers, cURL, or Token)</label>
          <textarea id="rawInput" placeholder="Yahan Network tab ka raw header, cURL, ya Bearer token paste karein... Auto-detect ho jayega!" oninput="handleRawPaste()"></textarea>
        </div>

        <div class="form-group">
          <label class="form-label">Authorization Token (Bearer ...)</label>
          <input type="text" id="authTokenInput" placeholder="Bearer 451237577|c0oRbnrTeQMxzwYnIPxA9zNe...">
        </div>

        <div class="form-group">
          <label class="form-label">Full Cookie String</label>
          <textarea id="cookieInput" style="min-height: 60px;" placeholder="_tt_enable_cookie=1; kick_session=...; session_token=..."></textarea>
        </div>

        <button class="btn btn-kick" id="saveBtn" onclick="saveCredentials()">
          💾 Save & Reconnect Engine
        </button>
      </div>

      <!-- Right Card: Live Test & Chat Monitor -->
      <div class="card">
        <div class="card-title">
          <span>💬 Live Kick Chat & Test Dispatcher</span>
          <span style="font-size: 11px; color: var(--muted);" id="msgCount">0 messages</span>
        </div>

        <!-- Live Queue Notice Banner -->
        <div id="queueNotice" style="display:none; padding: 10px 14px; margin-bottom: 12px; border-radius: 12px; background: rgba(245, 158, 11, 0.12); border: 1px solid rgba(245, 158, 11, 0.35); font-size: 13px; color: #fbbf24; align-items: center; justify-content: space-between;">
          <span>⏳ <strong>Message Queue Active:</strong> <span id="queueNoticeText">0 chatters waiting</span></span>
          <span style="font-size: 11px; opacity: 0.85;">Paced at 2.8s</span>
        </div>

        <!-- Live Chat Messages View -->
        <div class="chat-box" id="chatBox">
          <div style="color: var(--muted); text-align: center; margin-top: 100px;">Chat messages load ho rahe hain...</div>
        </div>

        <!-- Send Test Message -->
        <div style="display: flex; gap: 8px;">
          <input type="text" id="testMsgInput" placeholder="🌸 Type test message for Kick chat..." onkeydown="if(event.key==='Enter') sendTestMessage()">
          <button class="btn btn-kick" style="white-space: nowrap;" onclick="sendTestMessage()">Send 🚀</button>
        </div>
      </div>
    </div>

    <!-- Real-Time Execution Trace & Anti-Dual-Text Monitor -->
    <div class="card" style="margin-top: 24px;">
      <div class="card-header">
        <h2 class="card-title">
          <span>⚡ Live Anti-Dual-Text Execution Logs</span>
          <span style="font-size: 11px; color: var(--muted); font-weight: normal; font-family: 'JetBrains Mono', monospace;" id="instanceBadge"></span>
        </h2>
      </div>
      <div id="executionLogBox" style="background: rgba(0,0,0,0.6); border: 1px solid var(--card-border); border-radius: 12px; height: 180px; overflow-y: auto; padding: 12px; font-family: 'JetBrains Mono', monospace; font-size: 11px; color: #a0aec0; display: flex; flex-direction: column; gap: 4px;">
        <div>Waiting for execution events...</div>
      </div>
    </div>
  </div>

  <div id="toast"></div>

  <script>
    function showToast(msg, isError = false) {
      const toast = document.getElementById('toast');
      toast.innerText = msg;
      toast.style.display = 'block';
      toast.style.borderColor = isError ? 'var(--danger)' : 'var(--kick-green)';
      setTimeout(() => { toast.style.display = 'none'; }, 4000);
    }

    // Bookmarklet Code (uses current dashboard origin so it works on Render and localhost)
    const targetApiUrl = window.location.origin + '/api/kick/update-token';
    const bookmarkletCode =
      "javascript:(async()=>{try{" +
      "if(!location.hostname.includes('kick.com')){alert('Pehle kick.com par jao aur login karo, phir ye bookmark click karo!');return;}" +
      "const c=document.cookie;" +
      "const m=c.match(/session_token=([^;]+)/);" +
      "let t=m?decodeURIComponent(m[1]):'';" +
      "if(!t){try{t=localStorage.getItem('session_token')||localStorage.getItem('auth_token')||localStorage.getItem('token')||'';}catch(_){}}" +
      "if(!t){alert('session_token JS se read nahi ho paya (Kick HttpOnly cookie ho sakti hai). F12 -> Network se Authorization header copy karke dashboard me paste karein.');return;}" +
      "const res=await fetch('" + targetApiUrl + "',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:t,cookie:c})});" +
      "const txt=await res.text();" +
      "let d;try{d=JSON.parse(txt);}catch(_){throw new Error('HTTP '+res.status+': '+txt.slice(0,120));}" +
      "if(d.success){alert('🎉 Noni Kick Token Synced! Logged in as: @'+d.user.username);}else{alert('⚠️ Failed: '+(d.error||'Unknown'));}" +
      "}catch(e){alert('Error: '+e.message);}})();";
    document.getElementById('bookmarkletLink').href = bookmarkletCode;

    function copyBookmarkletCode() {
      navigator.clipboard.writeText(bookmarkletCode);
      showToast('📋 Bookmarklet code copied to clipboard!');
    }

    // Auto Parse Raw Header paste
    function handleRawPaste() {
      const raw = document.getElementById('rawInput').value;
      if (!raw) return;

      // Check for authorization header
      const authMatch = raw.match(/authorization\\s*:\\s*(Bearer\\s+[^\\r\\n]+|[0-9]+\\|[^\\r\\n]+)/i);
      if (authMatch) {
        let val = authMatch[1].trim();
        if (!val.startsWith('Bearer ')) val = 'Bearer ' + val;
        document.getElementById('authTokenInput').value = val;
      } else if (raw.trim().includes('|') && raw.trim().length > 30 && !raw.includes(' ')) {
        document.getElementById('authTokenInput').value = 'Bearer ' + raw.trim();
      }

      // Check for cookie header
      const cookieMatch = raw.match(/cookie\\s*:\\s*([^\\r\\n]+)/i);
      if (cookieMatch) {
        document.getElementById('cookieInput').value = cookieMatch[1].trim();
      }
    }

    // Save Credentials API
    async function saveCredentials() {
      const btn = document.getElementById('saveBtn');
      const token = document.getElementById('authTokenInput').value.trim();
      const cookie = document.getElementById('cookieInput').value.trim();

      if (!token) {
        showToast('⚠️ Please provide an authorization token!', true);
        return;
      }

      btn.disabled = true;
      btn.innerText = 'Verifying with Kick...';

      try {
        const res = await fetch('/api/kick/update-token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token, cookie })
        });
        const data = await res.json();
        if (data.success) {
          showToast('🎉 Authenticated as @' + data.user.username + '! Reconnected.');
          document.getElementById('rawInput').value = '';
          fetchStatus();
        } else {
          showToast('❌ ' + (data.error || 'Failed to authenticate'), true);
        }
      } catch (err) {
        showToast('❌ Network error: ' + err.message, true);
      } finally {
        btn.disabled = false;
        btn.innerText = '💾 Save & Reconnect Engine';
      }
    }

    // Send Test Message API
    async function sendTestMessage() {
      const input = document.getElementById('testMsgInput');
      const message = input.value.trim();
      if (!message) return;

      input.value = '';
      try {
        const res = await fetch('/api/kick/send-test', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message })
        });
        const data = await res.json();
        if (data.success) {
          showToast('🚀 Message sent to Kick chat!');
          fetchStatus();
        } else {
          showToast('❌ ' + (data.error || 'Failed to send message'), true);
        }
      } catch (err) {
        showToast('❌ ' + err.message, true);
      }
    }

    // Poll Engine Status
    async function fetchStatus() {
      try {
        const res = await fetch('/api/kick/status');
        const data = await res.json();
        if (!data.success) return;

        // WebSocket Dot
        const wsDot = document.getElementById('wsDot');
        const wsText = document.getElementById('wsText');
        if (data.connected) {
          wsDot.className = 'dot active';
          wsText.innerText = 'WS: Connected (' + data.chatroomId + ')';
        } else {
          wsDot.className = 'dot';
          wsText.innerText = 'WS: Disconnected';
        }

        // Stream Dot
        const streamDot = document.getElementById('streamDot');
        const streamText = document.getElementById('streamText');
        if (data.isLive) {
          streamDot.className = 'dot live';
          streamText.innerText = 'LIVE: ' + (data.streamTitle || 'Fluid Is Live');
        } else {
          streamDot.className = 'dot';
          streamText.innerText = 'Stream: Offline';
        }

        // Auth Dot
        const authDot = document.getElementById('authDot');
        const authText = document.getElementById('authText');
        if (data.tokenValid && data.user) {
          authDot.className = 'dot active';
          authText.innerText = 'Bot: @' + data.user.username;
        } else {
          authDot.className = 'dot';
          authText.innerText = 'Auth: Expired / Invalid';
        }

        // Queue Dot & Notice
        const queueDot = document.getElementById('queueDot');
        const queueText = document.getElementById('queueText');
        const queueNotice = document.getElementById('queueNotice');
        const queueNoticeText = document.getElementById('queueNoticeText');
        const qLen = data.queueLength || 0;
        if (qLen > 0) {
          if (queueDot) queueDot.className = 'dot live';
          if (queueText) queueText.innerText = 'Queue: ' + qLen + ' waiting';
          if (queueNotice && queueNoticeText) {
            queueNotice.style.display = 'flex';
            const usersList = (data.queuedUsers || []).map(u => '@' + u.author).join(', ');
            queueNoticeText.innerText = qLen + ' chatters waiting (' + usersList + ')';
          }
        } else {
          if (queueDot) queueDot.className = 'dot active';
          if (queueText) queueText.innerText = 'Queue: Idle';
          if (queueNotice) {
            queueNotice.style.display = 'none';
          }
        }

        // Render Chat Messages
        renderChat(data.recentMessages || []);

        // Realtime Execution Logs
        if (data.instanceId) {
          const badge = document.getElementById('instanceBadge');
          if (badge) {
            badge.innerText = 'Node: ' + data.instanceId + ' (' + (data.instanceUptimeSec || 0) + 's uptime)';
          }
        }
        const logBox = document.getElementById('executionLogBox');
        if (logBox && data.executionLogs && data.executionLogs.length > 0) {
          logBox.innerHTML = data.executionLogs.map(l => \`<div>\${escapeHtml(l)}</div>\`).join('');
          logBox.scrollTop = logBox.scrollHeight;
        }
      } catch (err) {
        console.warn('Status fetch error:', err);
      }
    }

    function renderChat(messages) {
      const box = document.getElementById('chatBox');
      document.getElementById('msgCount').innerText = messages.length + ' messages';
      if (messages.length === 0) {
        box.innerHTML = '<div style="color: var(--muted); text-align: center; margin-top: 100px;">No messages received yet.</div>';
        return;
      }

      box.innerHTML = messages.map(m => {
        const isNoni = (m.authorName && m.authorName.toLowerCase().includes('noni')) || m.isBotOutbound;
        const time = new Date(m.timestamp).toLocaleTimeString();
        return \`
          <div class="chat-msg \${isNoni ? 'noni' : ''}">
            <span class="chat-time">\${time}</span>
            <span class="chat-author \${isNoni ? 'noni' : ''}">@\${m.authorName}:</span>
            <span>\${escapeHtml(m.text)}</span>
          </div>
        \`;
      }).join('');
      box.scrollTop = box.scrollHeight;
    }

    function escapeHtml(str) {
      return (str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }

    // Initial load & Polling
    fetchStatus();
    setInterval(fetchStatus, 3000);
  </script>
</body>
</html>`;
}
