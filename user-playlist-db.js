/**
 * user-playlist-db.js
 * MongoDB persistence layer for Noni's user custom playlists,
 * Discord-YouTube identity linking, and cross-platform stream music memory.
 */

import { MongoClient } from "mongodb";
import dotenv from "dotenv";
dotenv.config();

const MONGODB_URI = process.env.MONGODB_URI || "";

let client = null;
let db = null;

export async function getPlaylistDb() {
  if (db) return db;
  if (!MONGODB_URI) {
    console.warn("[PlaylistDB] ⚠️ MONGODB_URI not found in environment.");
    return null;
  }
  try {
    if (!client) {
      client = new MongoClient(MONGODB_URI, {
        maxPoolSize: 10,
        serverSelectionTimeoutMS: 5000,
      });
      await client.connect();
    }
    db = client.db();
    const dbName = db.databaseName || "youtube_clips";
    console.log(`[PlaylistDB] 🍃 Connected to MongoDB: ${dbName}`);
    
    // Ensure index on userId and youtubeHandle
    const colPlaylists = db.collection("user_music_playlists");
    const colProfiles = db.collection("user_music_profiles");
    await colPlaylists.createIndex({ userId: 1 }, { unique: true }).catch(() => {});
    await colProfiles.createIndex({ userId: 1 }, { unique: true }).catch(() => {});
    await colProfiles.createIndex({ youtubeHandle: 1 }).catch(() => {});

    return db;
  } catch (err) {
    console.error("[PlaylistDB] Connection failed:", err.message);
    return null;
  }
}

/**
 * Normalizes YouTube handle for clean matching (strips @, lowercases, trims).
 */
export function normalizeHandle(handle) {
  if (!handle) return "";
  return String(handle).trim().toLowerCase().replace(/^@/, "");
}

/**
 * Retrieves a user's saved playlist.
 */
export async function getUserPlaylist(userId) {
  if (!userId) return [];
  const database = await getPlaylistDb();
  if (!database) return [];

  const record = await database.collection("user_music_playlists").findOne({ userId: String(userId) });
  return record?.songs || [];
}

/**
 * Adds a song to a user's playlist. Prevents exact URL duplicates.
 */
export async function addSongToPlaylist(userId, song) {
  if (!userId || !song) return { success: false, reason: "Missing userId or song data" };
  const database = await getPlaylistDb();
  if (!database) return { success: false, reason: "Database not connected" };

  const col = database.collection("user_music_playlists");
  const trackId = song.id || `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const track = {
    id: trackId,
    title: song.title || "Unknown Title",
    artist: song.artist || "Unknown Artist",
    url: song.url || "",
    thumbnail: song.thumbnail || "https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?auto=format&fit=crop&w=300&q=80",
    duration: song.duration || "0:00",
    source: song.source || (song.url?.includes("spotify") ? "spotify" : "youtube"),
    addedAt: Date.now()
  };

  const existing = await col.findOne({ userId: String(userId) });
  if (existing) {
    // Check for duplicate URL or Title
    const isDuplicate = (existing.songs || []).some(
      (s) => (s.url && s.url === track.url) || (s.title.toLowerCase() === track.title.toLowerCase() && s.artist.toLowerCase() === track.artist.toLowerCase())
    );
    if (isDuplicate) {
      return { success: false, duplicate: true, track, total: existing.songs.length };
    }

    await col.updateOne(
      { userId: String(userId) },
      { 
        $push: { songs: track },
        $set: { updatedAt: Date.now() }
      }
    );
    return { success: true, track, total: existing.songs.length + 1 };
  } else {
    await col.insertOne({
      userId: String(userId),
      songs: [track],
      createdAt: Date.now(),
      updatedAt: Date.now()
    });
    return { success: true, track, total: 1 };
  }
}

/**
 * Removes a song from a user's playlist by ID or URL.
 */
export async function removeSongFromPlaylist(userId, songIdOrUrl) {
  if (!userId || !songIdOrUrl) return false;
  const database = await getPlaylistDb();
  if (!database) return false;

  const col = database.collection("user_music_playlists");
  const result = await col.updateOne(
    { userId: String(userId) },
    { 
      $pull: { 
        songs: { 
          $or: [
            { id: String(songIdOrUrl) },
            { url: String(songIdOrUrl) }
          ] 
        } 
      },
      $set: { updatedAt: Date.now() }
    }
  );
  return result.modifiedCount > 0;
}

/**
 * Records the last played song for a user and resets stream question state.
 */
export async function recordSongPlay(userId, song, username = "") {
  if (!userId || !song) return;
  const database = await getPlaylistDb();
  if (!database) return;

  const col = database.collection("user_music_profiles");
  await col.updateOne(
    { userId: String(userId) },
    {
      $set: {
        userId: String(userId),
        username: username || "",
        lastPlayedSong: {
          title: song.title || "Unknown Title",
          artist: song.artist || "Unknown Artist",
          url: song.url || "",
          thumbnail: song.thumbnail || "",
          playedAt: Date.now(),
          askedOnStream: false // Ready to be asked on stream
        },
        updatedAt: Date.now()
      },
      $setOnInsert: {
        createdAt: Date.now(),
        youtubeHandle: ""
      }
    },
    { upsert: true }
  );
}

/**
 * Links a Discord User ID to a YouTube Handle.
 */
export async function linkDiscordToYouTube(userId, rawHandle) {
  if (!userId || !rawHandle) return false;
  const database = await getPlaylistDb();
  if (!database) return false;

  const cleanHandle = normalizeHandle(rawHandle);
  const col = database.collection("user_music_profiles");

  await col.updateOne(
    { userId: String(userId) },
    {
      $set: {
        userId: String(userId),
        youtubeHandle: cleanHandle,
        updatedAt: Date.now()
      },
      $setOnInsert: {
        createdAt: Date.now()
      }
    },
    { upsert: true }
  );
  return true;
}

/**
 * Finds user profile and their recent song by YouTube Handle or Author Name.
 */
export async function findUserByYouTubeHandle(authorName) {
  if (!authorName) return null;
  const database = await getPlaylistDb();
  if (!database) return null;

  const clean = normalizeHandle(authorName);
  const col = database.collection("user_music_profiles");

  // Try exact match or match ignoring spaces/case
  let user = await col.findOne({ youtubeHandle: clean });
  if (!user) {
    // Try matching if handle contains author or author contains handle
    user = await col.findOne({
      youtubeHandle: { $regex: new RegExp(`^${clean.replace(/[^a-z0-9]/gi, "")}$`, "i") }
    });
  }
  return user;
}

/**
 * Marks that Noni has already asked this user about their recent song on stream.
 */
export async function markSongAskedOnStream(userId) {
  if (!userId) return;
  const database = await getPlaylistDb();
  if (!database) return;

  const col = database.collection("user_music_profiles");
  await col.updateOne(
    { userId: String(userId) },
    {
      $set: {
        "lastPlayedSong.askedOnStream": true,
        lastAskedAt: Date.now()
      }
    }
  );
}
