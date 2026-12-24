/**
 * stream-audio-listener.js
 * 24/7 Cloud-Based Real-Time Live Stream Audio Listener for Fluid Is Live.
 * Runs directly on Render inside Noni's container.
 * Zero local PC software required!
 *
 * Flow:
 * 1. When Fluid starts streaming on YouTube, live-chat.js detects the videoId.
 * 2. This module extracts the live audio stream using yt-dlp & ffmpeg.
 * 3. Decodes continuous 16kHz mono audio.
 * 4. Buffers 3.5s chunks, computes RMS energy to detect speech.
 * 5. Sends speech chunks to Cloudflare Worker Groq Whisper Large V3 Turbo.
 * 6. Filters for "Noni" wake-word + Fluid's voice intent.
 * 7. Dispatches the action (e.g. stream uptime, like/share banner, AI response)
 *    directly into YouTube Live Chat!
 */

import { spawn, exec } from "child_process";
import { getFfmpegLocation, ensureYtDlp } from "./clipper-daemon.js";

const WORKER_BASE =
  process.env.WORKER_BASE_URL && !process.env.WORKER_BASE_URL.includes("workers.dev")
    ? process.env.WORKER_BASE_URL.replace(/\/+$/, "")
    : "https://discord-music.techwithjoshi.in";

let lastActionTime = 0;
const activeListeners = new Map(); // targetKey -> { isListening, ffmpegProcess, reconnectTimer, onCommandDetected }

function resolveStreamAudioUrl(target) {
  const str = String(target).trim();
  if (str.startsWith("http://") || str.startsWith("https://")) {
    return str;
  }
  if (str.startsWith("kick:")) {
    const slug = str.replace(/^kick:/, "").trim();
    return `https://kick.com/${slug}`;
  }
  return `https://www.youtube.com/watch?v=${str}`;
}

function pcmToWav(pcmBuffer, sampleRate = 16000, numChannels = 1, bitDepth = 16) {
  const header = Buffer.alloc(44);
  const dataSize = pcmBuffer.length;
  const fileSize = dataSize + 36;
  const byteRate = (sampleRate * numChannels * bitDepth) / 8;
  const blockAlign = (numChannels * bitDepth) / 8;

  header.write("RIFF", 0);
  header.writeUInt32LE(fileSize, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitDepth, 34);
  header.write("data", 36);
  header.writeUInt32LE(dataSize, 40);

  return Buffer.concat([header, pcmBuffer]);
}

function calculateRms(buffer) {
  if (!buffer || buffer.length === 0) return 0;
  let sum = 0;
  const sampleCount = Math.floor(buffer.length / 2);
  for (let i = 0; i < sampleCount * 2; i += 2) {
    const sample = buffer.readInt16LE(i);
    sum += sample * sample;
  }
  return Math.sqrt(sum / sampleCount);
}

async function transcribeChunk(wavBuffer) {
  // Method 1: Direct Groq Whisper API if GROQ_API_KEY is configured on Render
  const groqKey = (
    process.env.GROQ_API_KEY || ""
  ).trim();
  if (groqKey) {
    try {
      const formData = new FormData();
      formData.append("file", new Blob([wavBuffer], { type: "audio/wav" }), "audio.wav");
      formData.append("model", "whisper-large-v3-turbo");
      formData.append(
        "prompt",
        "Fluid, Noni, live stream, gaming, Valorant, BGMI, Hindi, Hinglish, kitna time hua, kesi ho, stream kaisi lag rahi hai"
      );

      const res = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${groqKey}`,
        },
        body: formData,
      });

      if (res.ok) {
        const data = await res.json();
        return (data.text || "").trim();
      }
    } catch (directErr) {
      console.warn("[AudioListener] Direct Groq transcription error:", directErr.message);
    }
  }

  // Method 2: Worker proxy
  try {
    const res = await fetch(`${WORKER_BASE}/api/voice-transcribe`, {
      method: "POST",
      headers: {
        "Content-Type": "audio/wav",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0.0.0",
      },
      body: wavBuffer,
    });
    if (!res.ok) return "";
    const data = await res.json();
    return (data.text || "").trim();
  } catch (err) {
    console.error("[AudioListener] Transcribe error:", err.message);
    return "";
  }
}

export function isAudioListenerActive(target) {
  if (!target) return false;
  const targetKey = String(target).trim();
  const state = activeListeners.get(targetKey);
  if (!state || !state.isListening) return false;
  return Boolean(state.ffmpegProcess || state.reconnectTimer || state.isResolvingUrl);
}

export function startStreamAudioListener(target, onCommandDetected) {
  if (!target) return;
  const targetKey = String(target).trim();
  const existing = activeListeners.get(targetKey);
  // Only skip if already actively listening WITH a live FFmpeg process or resolving URL
  if (existing && existing.isListening && (existing.ffmpegProcess || existing.isResolvingUrl)) return;

  stopStreamAudioListener(targetKey);

  const state = {
    isListening: true,
    isResolvingUrl: true,
    ffmpegProcess: null,
    reconnectTimer: null,
    stallWatchdogInterval: null,
    lastDataTime: Date.now(),
    onCommandDetected,
  };
  activeListeners.set(targetKey, state);

  const fullUrl = resolveStreamAudioUrl(targetKey);
  console.log(`[AudioListener] 🎙️ Initializing cloud live stream audio listener for: ${targetKey} (${fullUrl})...`);

  const ytDlp = ensureYtDlp();
  const ffmpeg = getFfmpegLocation();

  const getUrlCmd = `"${ytDlp}" --no-check-certificates --geo-bypass -g -f "ba/b" "${fullUrl}"`;

  exec(getUrlCmd, { timeout: 25000 }, (err, stdout, stderr) => {
    state.isResolvingUrl = false;
    if (!state.isListening) return;

    if (err || !stdout.trim()) {
      console.warn(`[AudioListener] Notice: Stream audio URL not yet ready for ${targetKey}:`, (err?.message || stderr || "").slice(0, 100));
      if (state.reconnectTimer) clearTimeout(state.reconnectTimer);
      state.reconnectTimer = setTimeout(() => {
        if (state.isListening) {
          activeListeners.delete(targetKey);
          startStreamAudioListener(targetKey, onCommandDetected);
        }
      }, 10000);
      return;
    }

    const streamUrl = stdout.trim().split("\n")[0];
    console.log(`[AudioListener] 🎧 Stream audio URL resolved for ${targetKey}. Connecting FFmpeg decoder...`);

    const ff = spawn(ffmpeg, [
      "-fflags", "nobuffer",
      "-flags", "low_delay",
      "-reconnect", "1",
      "-reconnect_at_eof", "1",
      "-reconnect_streamed", "1",
      "-reconnect_delay_max", "5",
      "-rw_timeout", "15000000",
      "-nostdin",
      "-loglevel", "error",
      "-i", streamUrl,
      "-vn",
      "-ac", "1",
      "-ar", "16000",
      "-f", "s16le",
      "-",
    ]);

    state.ffmpegProcess = ff;
    state.lastDataTime = Date.now();

    // Stall watchdog: if live stream stops sending PCM chunks for >20 seconds, terminate to trigger auto-reconnect
    state.stallWatchdogInterval = setInterval(() => {
      if (!state.isListening || !state.ffmpegProcess) {
        if (state.stallWatchdogInterval) clearInterval(state.stallWatchdogInterval);
        return;
      }
      if (Date.now() - state.lastDataTime > 20000) {
        console.warn(`[AudioListener] ⚠️ Audio stream stalled for ${targetKey} (no data for 20s). Restarting...`);
        if (state.stallWatchdogInterval) {
          clearInterval(state.stallWatchdogInterval);
          state.stallWatchdogInterval = null;
        }
        try {
          state.ffmpegProcess.kill("SIGKILL");
        } catch (_) {}
      }
    }, 5000);

    // 1.75 seconds of 16kHz 16-bit mono = 1.75 * 16000 * 2 = 56000 bytes (Ultra-low latency!)
    const CHUNK_SIZE = 56000;
    let audioBuffer = Buffer.alloc(0);
    let isProcessingChunk = false;

    ff.stdout.on("data", async (chunk) => {
      state.lastDataTime = Date.now();
      audioBuffer = Buffer.concat([audioBuffer, chunk]);

      // Always drop backlog to guarantee we analyze REAL-TIME live audio (no delay accumulation)
      if (audioBuffer.length > CHUNK_SIZE * 1.5 && !isProcessingChunk) {
        audioBuffer = audioBuffer.slice(audioBuffer.length - CHUNK_SIZE);
      }

      if (audioBuffer.length >= CHUNK_SIZE && !isProcessingChunk) {
        const currentSlice = audioBuffer.slice(0, CHUNK_SIZE);
        // Keep a 0.375s overlap (12000 bytes) so words split between chunks are preserved
        audioBuffer = audioBuffer.slice(CHUNK_SIZE - 12000);

        const rms = calculateRms(currentSlice);

        // Lower threshold to 90 so soft speech/whispers are reliably detected
        if (rms > 90) {
          isProcessingChunk = true;
          try {
            const wavBuffer = pcmToWav(currentSlice);
            const text = await transcribeChunk(wavBuffer);

            if (text) {
              console.log(`[AudioListener] 👂 Heard on stream (${targetKey}): "${text}"`);

              // Wake word check: English Hinglish variations + Hindi Devanagari script (नोनी, नोनि, नानी, नोनू, नौनी)
              const wakeWordRegex = /(?:\b(?:noni|noney|nooni|no\s*ni|nani|mouni|moni|nonny|nohnee|nony|nono|nonu|knowney|knownie|lonie|loni)\b|नोनी|नोनि|नानी|नोनू|नौनी|नोणी)/i;
              if (wakeWordRegex.test(text)) {
                const now = Date.now();
                // Cooldown: 6 seconds between triggered commands
                if (now - lastActionTime > 6000) {
                  lastActionTime = now;
                  console.log(`[AudioListener] 🎯 Wake-word detected in stream audio (${targetKey}): "${text}"`);
                  if (typeof onCommandDetected === "function") {
                    onCommandDetected(text);
                  }
                }
              }
            }
          } catch (e) {
            console.error(`[AudioListener] Chunk processing error (${targetKey}):`, e.message);
          } finally {
            isProcessingChunk = false;
          }
        }
      }

      // Safeguard against memory growth if idle
      if (audioBuffer.length > CHUNK_SIZE * 2) {
        audioBuffer = audioBuffer.slice(audioBuffer.length - CHUNK_SIZE);
      }
    });

    ff.stderr.on("data", () => {});

    ff.on("close", (code) => {
      console.log(`[AudioListener] 🔌 FFmpeg audio stream closed for ${targetKey} (code ${code}). Auto-reconnecting in 5s...`);
      state.ffmpegProcess = null;
      if (state.stallWatchdogInterval) {
        clearInterval(state.stallWatchdogInterval);
        state.stallWatchdogInterval = null;
      }
      if (state.reconnectTimer) clearTimeout(state.reconnectTimer);
      if (state.isListening) {
        state.reconnectTimer = setTimeout(() => {
          if (state.isListening) {
            activeListeners.delete(targetKey);
            startStreamAudioListener(targetKey, onCommandDetected);
          }
        }, 5000);
      }
    });

    ff.on("error", (spawnErr) => {
      console.error(`[AudioListener] ⚠️ FFmpeg error (${targetKey}):`, spawnErr.message);
      state.ffmpegProcess = null;
      if (state.stallWatchdogInterval) {
        clearInterval(state.stallWatchdogInterval);
        state.stallWatchdogInterval = null;
      }
      if (state.reconnectTimer) clearTimeout(state.reconnectTimer);
      if (state.isListening) {
        state.reconnectTimer = setTimeout(() => {
          if (state.isListening) {
            activeListeners.delete(targetKey);
            startStreamAudioListener(targetKey, onCommandDetected);
          }
        }, 5000);
      }
    });
  });
}

export function stopStreamAudioListener(target) {
  if (!target) {
    for (const [key, state] of activeListeners.entries()) {
      state.isListening = false;
      if (state.stallWatchdogInterval) clearInterval(state.stallWatchdogInterval);
      if (state.reconnectTimer) clearTimeout(state.reconnectTimer);
      if (state.ffmpegProcess) {
        try {
          state.ffmpegProcess.kill("SIGKILL");
        } catch (_) {}
      }
    }
    activeListeners.clear();
    return;
  }

  const targetKey = String(target).trim();
  const state = activeListeners.get(targetKey);
  if (state) {
    state.isListening = false;
    if (state.stallWatchdogInterval) clearInterval(state.stallWatchdogInterval);
    if (state.reconnectTimer) clearTimeout(state.reconnectTimer);
    if (state.ffmpegProcess) {
      try {
        state.ffmpegProcess.kill("SIGKILL");
      } catch (_) {}
    }
    activeListeners.delete(targetKey);
  }
}
