const { bmbtz } = require("../../devbmb/bmbtz");
const axios = require("axios");
const yts = require("yt-search");
const buttons = require("../../lib/buttons");
const { generateWAMessageFromContent, proto, prepareWAMessageMedia } = require("@whiskeysockets/baileys");

const BOT_NAME = "BMB-TECH";
const API_BASE = "https://apiziaul.vercel.app/api/downloader";
const API_TIMEOUT_MS = 30000;

const buildCaption = (video) =>
  `*${BOT_NAME} MUSIC PLAYER*\n\n` +
  `╭───────────────◆\n` +
  `│⿻ *Title:* ${video.title}\n` +
  `│⿻ *Duration:* ${video.timestamp || "LIVE"}\n` +
  `│⿻ *Views:* ${Number(video.views || 0).toLocaleString()}\n` +
  `│⿻ *Uploaded:* ${video.ago || "-"}\n` +
  `│⿻ *Channel:* ${(video.author && video.author.name) || "-"}\n` +
  `╰────────────────◆\n\n` +
  `🔗 ${video.url}\n\n` +
  `Choose the format to download:`;

async function fetchDownloadLink(endpoint, params) {
  let lastError = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const response = await axios.get(`${API_BASE}/${endpoint}`, {
        params,
        timeout: API_TIMEOUT_MS,
      });
      const data = response && response.data;
      if (data && data.status && data.result && data.result.downloadUrl) {
        return data.result;
      }
      lastError = new Error("The download API did not return a link.");
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

const sendText = (client, to, ms, message) =>
  client.sendMessage(to, { text: message }, { quoted: ms });

/** Sends one interactive card, with the YouTube thumbnail in its media header. */
async function sendMusicCard(chatId, client, video, query, prefix) {
  const p = prefix || ".";
  const media = await prepareWAMessageMedia(
    { image: { url: video.thumbnail } },
    { upload: client.waUploadToServer }
  );
  const header = proto.Message.InteractiveMessage.Header.create({
    hasMediaAttachment: true,
    ...media,
  });
  const interactive = proto.Message.InteractiveMessage.create({
    body: proto.Message.InteractiveMessage.Body.create({ text: buildCaption(video) }),
    footer: proto.Message.InteractiveMessage.Footer.create({ text: buttons.FOOTER || "© BMB-TECH" }),
    header,
    nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.create({
      messageVersion: 1,
      buttons: [
        { name: "quick_reply", buttonParamsJson: JSON.stringify({ display_text: "🎵 Audio", id: `${p}play audio ${query}` }) },
        { name: "quick_reply", buttonParamsJson: JSON.stringify({ display_text: "🎬 Video", id: `${p}play video ${query}` }) },
        { name: "quick_reply", buttonParamsJson: JSON.stringify({ display_text: "📄 Song (Document)", id: `${p}play document ${query}` }) },
      ],
    }),
  });
  const content = {
    viewOnceMessage: {
      message: {
        messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 },
        interactiveMessage: interactive,
      },
    },
  };
  const message = generateWAMessageFromContent(chatId, content, {
    userJid: (client.user && client.user.id) || "",
  });
  if (typeof client.rememberSentId === "function") client.rememberSentId(message.key.id);
  await client.relayMessage(chatId, message.message, { messageId: message.key.id });
}

async function showFormatChoices(chatId, client, ms, query, prefix) {
  const search = await yts(query);
  const video = search.videos && search.videos[0];
  if (!video) return sendText(client, chatId, ms, "No results found for your query.");
  try {
    return await sendMusicCard(chatId, client, video, query, prefix);
  } catch (error) {
    // If media upload/interactive card fails, use the standard button helper as a graceful fallback.
    console.error("[PLAY] Image button card failed:", error && error.message ? error.message : error);
    const p = prefix || ".";
    return buttons.sendButtons(client, chatId, {
      body: buildCaption(video),
      title: "MUSIC DOWNLOAD",
      thumbnail: video.thumbnail,
      buttons: [
        { text: "🎵 Audio", id: `${p}play audio ${query}` },
        { text: "🎬 Video", id: `${p}play video ${query}` },
        { text: "📄 Song (Document)", id: `${p}play document ${query}` },
      ],
    });
  }
}

async function downloadMedia(chatId, client, ms, kind, query) {
  const search = await yts(query);
  const video = search.videos && search.videos[0];
  if (!video) return sendText(client, chatId, ms, "No results found for your query.");

  const result = kind === "video"
    ? await fetchDownloadLink("ytmp4", { url: video.url })
    : await fetchDownloadLink("ytplaymp3", { query });
  const safeTitle = String(result.title || video.title).replace(/[\\/:*?"<>|]/g, "");
  const downloadUrl = result.downloadUrl;

  if (kind === "audio") {
    return client.sendMessage(chatId, {
      audio: { url: downloadUrl },
      mimetype: "audio/mpeg",
      fileName: `${safeTitle}.mp3`,
      title: BOT_NAME,
      body: `Requested song: ${query}`,
      image: { url: video.thumbnail, renderSmallThumbnail: true },
    }, { quoted: ms });
  }

  if (kind === "document") {
    return client.sendMessage(chatId, {
      document: { url: downloadUrl },
      mimetype: "audio/mpeg",
      fileName: `${safeTitle}.mp3`,
    }, { quoted: ms });
  }

  return client.sendMessage(chatId, {
    video: { url: downloadUrl },
    mimetype: "video/mp4",
    fileName: `${String(result.title || result.filename || video.title).replace(/[\\/:*?"<>|]/g, "")}.mp4`,
  }, { quoted: ms });
}

// .play <query> shows the three format buttons in one image card.
bmbtz(
  { nomCom: "play", categorie: "Search", reaction: "🎵" },
  async (chatId, client, options) => {
    const { ms, arg, prefixe } = options;
    const args = Array.isArray(arg) ? arg : [];
    const selectedKind = ["audio", "video", "document"].includes(String(args[0] || "").toLowerCase())
      ? String(args[0]).toLowerCase()
      : null;
    const query = (selectedKind ? args.slice(1) : args).join(" ").trim();

    if (!query) return sendText(client, chatId, ms, "Please provide a song name or keyword.");

    try {
      if (selectedKind) return await downloadMedia(chatId, client, ms, selectedKind, query);
      return await showFormatChoices(chatId, client, ms, query, prefixe);
    } catch (error) {
      console.error("[PLAY] Error:", error);
      return sendText(client, chatId, ms, "An error occurred while processing your request.");
    }
  }
);

// Keep .song and .video available; both show the same three image-button choices.
for (const command of [
  { nomCom: "song", reaction: "🎶", ask: "Please provide a song name or keyword." },
  { nomCom: "video", reaction: "🎬", ask: "Please provide a video name or keyword." },
]) {
  bmbtz(
    { nomCom: command.nomCom, categorie: "Search", reaction: command.reaction },
    async (chatId, client, options) => {
      const { ms, arg, prefixe } = options;
      const query = (Array.isArray(arg) ? arg : []).join(" ").trim();
      if (!query) return sendText(client, chatId, ms, command.ask);
      try {
        return await showFormatChoices(chatId, client, ms, query, prefixe);
      } catch (error) {
        console.error(`[${command.nomCom.toUpperCase()}] Error:`, error);
        return sendText(client, chatId, ms, "An error occurred while processing your request.");
      }
    }
  );
}
