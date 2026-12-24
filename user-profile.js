/**
 * user-profile.js
 * Advanced User & Bot Intelligence Profiler for Noni.
 * 
 * Features:
 * 1. Account Creation Date & Exact Timestamp (from Discord Snowflake ID).
 * 2. Relative Age (<t:...:R>) & Days Counter with Alt / Raid Security Alert.
 * 3. Bot Identification (Human vs Discord Bot / Application).
 * 4. Mutual / Shared Servers tracking across all guilds Noni belongs to.
 * 5. Server Membership details (Join Date, Roles, Highest Role, Key Permissions).
 * 6. High-res Avatar & Banner extraction.
 */

import { EmbedBuilder, PermissionFlagsBits } from "discord.js";

/**
 * Builds a comprehensive User Intelligence profile embed.
 * @param {import("discord.js").User} targetUser
 * @param {import("discord.js").Guild|null} guild
 * @param {import("discord.js").Client} client
 * @returns {Promise<EmbedBuilder>}
 */
export async function buildUserProfileEmbed(targetUser, guild, client) {
  // 1. Fetch full user object (forces banner and accent color)
  let fullUser = targetUser;
  try {
    fullUser = await client.users.fetch(targetUser.id, { force: true });
  } catch (_) {}

  // 2. Fetch Guild Member details if in a server
  let member = null;
  if (guild) {
    try {
      member = guild.members.cache.get(targetUser.id) || await guild.members.fetch(targetUser.id).catch(() => null);
    } catch (_) {}
  }

  // 3. Mutual / Shared Guilds with Noni
  const mutualGuilds = [];
  for (const [, g] of client.guilds.cache) {
    if (g.members.cache.has(targetUser.id)) {
      mutualGuilds.push(g.name);
    } else {
      try {
        const found = await g.members.fetch(targetUser.id).catch(() => null);
        if (found) mutualGuilds.push(g.name);
      } catch (_) {}
    }
  }

  // 4. Account Age Calculations (from Snowflake ID)
  const createdSec = Math.floor(fullUser.createdTimestamp / 1000);
  const ageMs = Date.now() - fullUser.createdTimestamp;
  const ageDays = Math.floor(ageMs / (1000 * 60 * 60 * 24));
  const ageYears = (ageDays / 365.25).toFixed(1);

  let trustBadge = "🛡️ **Standard User**";
  let embedColor = 0x2ecc71; // Green

  if (ageDays < 3) {
    trustBadge = "🚨 **HIGH RISK ALT (< 3 days old!)**";
    embedColor = 0xe74c3c; // Red
  } else if (ageDays < 7) {
    trustBadge = "⚠️ **NEW ACCOUNT RISK (< 7 days old)**";
    embedColor = 0xe67e22; // Orange
  } else if (ageDays < 30) {
    trustBadge = "🌱 **Recent Account (< 1 month)**";
    embedColor = 0xf1c40f; // Yellow
  } else if (ageDays > 365) {
    trustBadge = `⭐ **Veteran Account (${ageYears} yrs)**`;
    embedColor = 0x3498db; // Blue
  }

  // 5. Bot vs Human Identification
  let entityType = "👤 **Human Member**";
  if (fullUser.bot) {
    entityType = "🤖 **Verified Discord Bot / Application**";
    embedColor = 0x5865f2; // Discord Blurple
  } else if (fullUser.system) {
    entityType = "⚙️ **Official Discord System Account**";
  }

  // 6. Mutual Servers Text
  let mutualText = "Current Server Only";
  if (mutualGuilds.length > 1) {
    mutualText = `${mutualGuilds.length} shared servers:\n${mutualGuilds.map(name => `• \`${name}\``).join("\n")}`;
  } else if (mutualGuilds.length === 1) {
    mutualText = `\`${mutualGuilds[0]}\``;
  } else {
    mutualText = "No shared servers";
  }

  // 7. Assemble Embed
  const embed = new EmbedBuilder()
    .setAuthor({
      name: `${fullUser.tag} • Intelligence Dossier`,
      iconURL: fullUser.displayAvatarURL({ dynamic: true }),
    })
    .setTitle(`${fullUser.bot ? "🤖 Bot Profile:" : "👤 User Profile:"} ${fullUser.globalName || fullUser.username}`)
    .setThumbnail(fullUser.displayAvatarURL({ dynamic: true, size: 512 }))
    .setColor(embedColor)
    .addFields(
      {
        name: "🆔 User Identity",
        value:
          `• **Username:** \`${fullUser.username}\`\n` +
          `• **Display Name:** \`${fullUser.globalName || "None"}\`\n` +
          `• **User ID:** \`${fullUser.id}\`\n` +
          `• **Entity:** ${entityType}\n` +
          `• **Badges / Flags:** \`${fullUser.flags?.toArray().join(", ") || "Standard"}\``,
        inline: false,
      },
      {
        name: "📅 Account Created (Discord Snowflake ID)",
        value:
          `• **Created At:** <t:${createdSec}:F>\n` +
          `• **Account Age:** <t:${createdSec}:R> (\`${ageDays} days / ${ageYears} years old\`)\n` +
          `• **Trust Assessment:** ${trustBadge}`,
        inline: false,
      },
      {
        name: "🌐 Mutual Servers (Noni Co-Presence)",
        value: `• **Shared with Noni (${mutualGuilds.length}):**\n${mutualText}`,
        inline: false,
      }
    );

  // 8. Server Membership info (if in current guild)
  if (member) {
    const joinedSec = Math.floor(member.joinedTimestamp / 1000);
    const memberJoinAgeDays = Math.floor((Date.now() - member.joinedTimestamp) / (1000 * 60 * 60 * 24));

    // Calculate Join Position
    let joinPosition = "Unknown";
    try {
      const sortedMembers = [...guild.members.cache.values()]
        .sort((a, b) => (a.joinedTimestamp || 0) - (b.joinedTimestamp || 0));
      const pos = sortedMembers.findIndex(m => m.id === member.id) + 1;
      if (pos > 0) joinPosition = `#${pos} of ${guild.memberCount}`;
    } catch (_) {}

    // Roles (excluding @everyone)
    const roles = member.roles.cache
      .filter(r => r.id !== guild.id)
      .sort((a, b) => b.position - a.position)
      .map(r => `<@&${r.id}>`);

    const rolesFormatted = roles.length > 0
      ? (roles.length > 8 ? `${roles.slice(0, 8).join(" ")} *(+${roles.length - 8} more)*` : roles.join(" "))
      : "None";

    // Key Privileges
    const perms = [];
    if (member.permissions.has(PermissionFlagsBits.Administrator)) perms.push("👑 Administrator");
    if (member.permissions.has(PermissionFlagsBits.ManageGuild)) perms.push("🛠️ Manage Server");
    if (member.permissions.has(PermissionFlagsBits.ManageChannels)) perms.push("📁 Manage Channels");
    if (member.permissions.has(PermissionFlagsBits.ManageRoles)) perms.push("🛡️ Manage Roles");
    if (member.permissions.has(PermissionFlagsBits.BanMembers)) perms.push("🔨 Ban Members");
    if (member.permissions.has(PermissionFlagsBits.KickMembers)) perms.push("👢 Kick Members");
    if (member.permissions.has(PermissionFlagsBits.ModerateMembers)) perms.push("⏳ Timeout Members");

    const permsText = perms.length > 0 ? perms.join(" • ") : "Standard Member";

    embed.addFields({
      name: `📥 Server Membership (${guild.name})`,
      value:
        `• **Joined Server:** <t:${joinedSec}:F> (<t:${joinedSec}:R>)\n` +
        `• **Server Tenure:** \`${memberJoinAgeDays} days\` (Rank: \`${joinPosition}\`)\n` +
        `• **Server Nickname:** \`${member.nickname || "None"}\`\n` +
        `• **Highest Role:** ${member.roles.highest.id !== guild.id ? `<@&${member.roles.highest.id}>` : "`@everyone`"}\n` +
        `• **Key Privileges:** \`${permsText}\`\n` +
        `• **Assigned Roles [${roles.length}]:**\n${rolesFormatted}`,
      inline: false,
    });
  }

  // 9. High-res Profile Banner if set
  if (fullUser.bannerURL()) {
    embed.setImage(fullUser.bannerURL({ dynamic: true, size: 1024 }));
  }

  embed.setFooter({
    text: "Noni User Intelligence System • Kasukabe Defense Group",
    iconURL: client.user.displayAvatarURL(),
  }).setTimestamp();

  return embed;
}
