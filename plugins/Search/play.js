const { bmbtz } = require("../../devbmb/bmbtz");
const axios = require("axios");
const yts = require("yt-search");
const buttons = require("../../lib/buttons");
const { generateWAMessageFromContent, proto, prepareWAMessageMedia } = require("@whiskeysockets/baileys");

const BOT_NAME = "BMB-TECH";
const API_BASE = "https://vidkraken.com/api/v2";
const API_KEY = "efe5db76-0e0a-48fc-be5d-7b7dd1c5cb89";
const API_TIMEOUT_MS = 60000;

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

// Delay helper for polling status
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchDownloadLink(videoUrl, format = "360") {
  try {
    // Step 1: Submit download request via POST
    const postResponse = await axios.post(
      `${API_BASE}/download`,
      { url: videoUrl, format: format },
      {
        headers: {
          "Authorization": `Bearer ${API_KEY}`,
          "Content-Type": "application/json"
        },
        timeout: API_TIMEOUT_MS,
      }
    );

    const jobId = postResponse.data && (postResponse.data.jobId || postResponse.data.id || postResponse.data.result?.jobId);
    
    // If link is provided directly without a job ID
    if (postResponse.data && postResponse.data.downloadUrl) {
      return postResponse.data.downloadUrl;
    }

    if (!jobId) {
      throw new Error("Failed to obtain download jobId from API.");
    }

    // Step 2 & 3: Poll for status until the file is ready
    for (let attempt = 1; attempt <= 15; attempt++) {
      await delay(3000); // Wait 3 seconds per attempt
      const statusResponse = await axios.get(
        `${API_BASE}/download/${jobId}`,
        {
          headers: {
            "Authorization": `Bearer ${API_KEY}`
          },
          timeout: API_TIMEOUT_MS,
        }
      );

      const resData = statusResponse.data;
      if (resData) {
        if (resData.status === "completed" && (resData.downloadUrl || resData.result?.downloadUrl)) {
          return resData.downloadUrl || resData.result.downloadUrl;
        }
        if (resData.status === "failed") {
          throw new Error("Download process failed on server.");
        }
      }
    }
    throw new Error("Download timed out waiting for server processing.");
  } catch (error) {
    throw error;
  }
}

const sendText = (client, to, ms, message) =>
  client.sendMessage(to, { text: message }, { quoted: ms });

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

  // Select format based on file type (audio uses default format or mp3, video uses 360 or your preference)
  const formatType = kind === "video" ? "360" : "mp3";
  const downloadUrl = await fetchDownloadLink(video.url, formatType);
  const safeTitle = String(video.title).replace(/[\\/:*?"<>|]/g, "");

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
    fileName: `${safeTitle}.mp4`,
  }, { quoted: ms });
}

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
