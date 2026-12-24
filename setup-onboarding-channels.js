/**
 * setup-onboarding-channels.js
 * Automatically configures Discord permissions and default channels
 * so Discord Community Onboarding meets all minimum requirements (7 Default Channels, 5+ Chat Channels).
 */

import "dotenv/config";

const TOKEN = process.env.DISCORD_BOT_TOKEN;
const GUILD_ID = "756767720686485605";

// The 5 Public Chat Channels where @everyone needs View + Chat
const CHAT_CHANNELS = [
  { id: "756767720917172273", name: "general-chat" },
  { id: "758954930110857227", name: "memes" },
  { id: "756767721076817990", name: "media" },
  { id: "1494096551646072883", name: "foodie" },
  { id: "1490102066256019527", name: "noni-ai-chat" },
  { id: "1552263368163983421", name: "nightmarket" }
];

// The 2 Info / Read-only channels
const INFO_CHANNELS = [
  { id: "756767720917172266", name: "welcome" },
  { id: "756767720917172268", name: "rules" }
];

// Permissions
// VIEW_CHANNEL = 1024, SEND_MESSAGES = 2048, READ_MESSAGE_HISTORY = 65536
const CHAT_ALLOW = String(1024n | 2048n | 65536n);

async function discordFetch(endpoint, options = {}) {
  const res = await fetch(`https://discord.com/api/v10${endpoint}`, {
    ...options,
    headers: {
      Authorization: `Bot ${TOKEN}`,
      "Content-Type": "application/json",
      ...options.headers
    }
  });
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`[${res.status}] ${txt}`);
  }
  if (res.status === 204) return null;
  return await res.json();
}

export async function configureOnboardingPermissions() {
  console.log("🛠️ [Onboarding] Updating channel permissions for @everyone role...");

  for (const ch of CHAT_CHANNELS) {
    console.log(`Setting View + Send Messages for @everyone in #${ch.name}...`);
    // PUT /channels/{channel.id}/permissions/{overwrite.id}
    await discordFetch(`/channels/${ch.id}/permissions/${GUILD_ID}`, {
      method: "PUT",
      body: JSON.stringify({
        type: 0, // Role
        allow: CHAT_ALLOW,
        deny: "0"
      })
    });
  }

  console.log(" Updating Guild Onboarding Default Channels in Discord API...");
  const currentOnboarding = await discordFetch(`/guilds/${GUILD_ID}/onboarding`);

  const allDefaultIds = [
    ...INFO_CHANNELS.map(c => c.id),
    ...CHAT_CHANNELS.map(c => c.id)
  ];

  await discordFetch(`/guilds/${GUILD_ID}/onboarding`, {
    method: "PUT",
    body: JSON.stringify({
      ...currentOnboarding,
      default_channel_ids: allDefaultIds,
      enabled: false // Ready to be enabled once Server Guide is completed
    })
  });

  console.log("✅ [Onboarding] Successfully configured 7 Default Channels with 5 chat channels!");
}

if (process.argv[1].endsWith("setup-onboarding-channels.js")) {
  configureOnboardingPermissions().catch(err => console.error("❌ Error:", err));
}
