const { bmbtz } = require("../../devbmb/bmbtz");
const axios = require('axios');
const yts = require('yt-search');

const BOT_NAME = 'BMB-TECH'; // Change as you want
const NEWSLETTER_JID = '120363382023564830@newsletter';
const NEWSLETTER_NAME = 'Bmb Tech Info';

const API_BASE = 'https://apiziaul.vercel.app/api/downloader';
const API_TIMEOUT_MS = 30000;

/**
 * What the user sees (2 messages, nothing else):
 *   1. the picture with the details, sent as soon as the YouTube search is done
 *   2. the song / video itself
 *
 * To make it fast, the request that fetches the download link is started at the same time as
 * the search (audio) or at the same time as the caption is sent (video), instead of one after another.
 */

const buildCaption = (type, video) => {
  const banner = type === "video" ? `${BOT_NAME} VIDEO PLAYER` : `${BOT_NAME} SONG PLAYER`;
  return (
    `*${banner}*\n\n` +
    `╭───────────────◆\n` +
    `│⿻ *Title:* ${video.title}\n` +
    `│⿻ *Duration:* ${video.timestamp || 'LIVE'}\n` +
    `│⿻ *Views:* ${Number(video.views || 0).toLocaleString()}\n` +
    `│⿻ *Uploaded:* ${video.ago || '-'}\n` +
    `│⿻ *Channel:* ${(video.author && video.author.name) || '-'}\n` +
    `╰────────────────◆\n\n` +
    `🔗 ${video.url}`
  );
};

// getContextInfo takes the query and the bot name, and includes body and title
const getContextInfo = (query = '', botName = BOT_NAME) => ({
  forwardingScore: 1,
  isForwarded: true,
  forwardedNewsletterMessageInfo: {
    newsletterJid: NEWSLETTER_JID,
    newsletterName: NEWSLETTER_NAME,
    serverMessageId: -1
  },
  body: query ? `Requested song: ${query}` : undefined,
  title: botName
});

/** Asks the download API for a link. One retry, because this API sometimes fails on the first try. */
async function fetchDownloadLink(endpoint, params) {
  let lastError = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const response = await axios.get(`${API_BASE}/${endpoint}`, { params, timeout: API_TIMEOUT_MS });
      const data = response && response.data;
      if (data && data.status && data.result && data.result.downloadUrl) return data.result;
      lastError = new Error('The download API did not return a link.');
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError;
}

/** Starts a request now and makes sure an early failure can never crash the bot while we wait for the search. */
function startEarly(promiseFactory) {
  const promise = promiseFactory();
  promise.catch(() => {});
  return promise;
}

const text = (client, to, ms, message) =>
  client.sendMessage(to, { text: message, contextInfo: getContextInfo() }, { quoted: ms });

/**
 * One implementation for the three commands.
 *   kind "audio"    -> .play  (audio message)
 *   kind "document" -> .song  (audio as a file)
 *   kind "video"    -> .video (mp4)
 */
function registerCommand({ nomCom, reaction, kind, askText, label }) {
  bmbtz(
    { nomCom, categorie: "Search", reaction },
    async (origineMessage, client, commandeOptions) => {
      const { ms, arg } = commandeOptions;
      const query = arg.join(' ');
      if (!query) return text(client, origineMessage, ms, askText);

      try {
        // Audio: the API takes the search words, so it can start at the same moment as the search.
        const audioLinkEarly = kind !== 'video'
          ? startEarly(() => fetchDownloadLink('ytplaymp3', { query }))
          : null;

        const search = await yts(query);
        const video = search.videos[0];
        if (!video) return text(client, origineMessage, ms, 'No results found for your query.');

        // Video: the API needs the YouTube link, so it starts right after the search...
        const videoLinkEarly = kind === 'video'
          ? startEarly(() => fetchDownloadLink('ytmp4', { url: video.url }))
          : null;

        // ...while the picture with the details is already on its way.
        await client.sendMessage(
          origineMessage,
          {
            image: { url: video.thumbnail },
            caption: buildCaption(kind === 'video' ? 'video' : (kind === 'document' ? 'song' : 'audio'), video),
            contextInfo: getContextInfo(kind === 'audio' ? query : '')
          },
          { quoted: ms }
        );

        let result;
        try {
          result = await (audioLinkEarly || videoLinkEarly);
        } catch (err) {
          console.error(`[${nomCom.toUpperCase()}] download link error:`, err && err.message ? err.message : err);
          return text(client, origineMessage, ms, `Failed to retrieve the ${label} download link.`);
        }

        const safeTitle = video.title.replace(/[\\/:*?"<>|]/g, '');
        const downloadUrl = result.downloadUrl;

        if (kind === 'audio') {
          const fileName = `${result.title || safeTitle}.mp3`;
          await client.sendMessage(
            origineMessage,
            {
              audio: { url: downloadUrl },
              mimetype: 'audio/mpeg',
              fileName,
              title: BOT_NAME,
              body: `Requested song :${query}`,
              image: { url: video.thumbnail, renderSmallThumbnail: true },
              contextInfo: getContextInfo()
            },
            { quoted: ms }
          );
        } else if (kind === 'document') {
          const fileName = `${result.title || safeTitle}.mp3`;
          await client.sendMessage(
            origineMessage,
            { document: { url: downloadUrl }, mimetype: 'audio/mpeg', fileName },
            { quoted: ms }
          );
        } else {
          const fileName = `${result.title || result.filename || safeTitle}.mp4`;
          await client.sendMessage(
            origineMessage,
            { video: { url: downloadUrl }, mimetype: 'video/mp4', fileName },
            { quoted: ms }
          );
        }
      } catch (err) {
        console.error(`[${nomCom.toUpperCase()}] Error:`, err);
        await text(client, origineMessage, ms, 'An error occurred while processing your request.');
      }
    }
  );
}

// SONG COMMAND (audio as document) - sends the file straight away
registerCommand({ nomCom: "song", reaction: "🎶", kind: "document", askText: 'Please provide a song name or keyword.', label: 'MP3' });

// ---------------------------------------------------------------------------
// PLAY and VIDEO with buttons (Toxic-MD style)
//   .play <name>  or  .video <name>  -> picture + details + 3 buttons: [🎵 AUDIO] [📄 DOCUMENT] [🎬 VIDEO]
//   tapping a button sends that format for the song that was found.
// The buttons carry a short code; the found video is kept in memory for 30 minutes.
// ---------------------------------------------------------------------------
let buttons = null;
try {
  buttons = require('../../lib/buttons');
} catch (e) {
  console.log('⚠️ [play] lib/buttons.js is missing - upload it to get the buttons. Using plain text for now.');
}

const CHOICE_TTL_MS = 30 * 60 * 1000;
const pending = new Map(); // code -> { video, query, at }

function rememberChoice(video, query) {
  const now = Date.now();
  for (const [k, v] of pending) if (now - v.at > CHOICE_TTL_MS) pending.delete(k);
  if (pending.size > 500) pending.delete(pending.keys().next().value);
  let code;
  do { code = Math.random().toString(36).slice(2, 8); } while (pending.has(code));
  pending.set(code, { video, query, at: now });
  return code;
}

async function pictureOf(video) {
  try {
    const res = await axios.get(video.thumbnail, { responseType: 'arraybuffer', timeout: 8000 });
    return Buffer.from(res.data);
  } catch (e) {
    return undefined; // the picture from settings.js is used instead
  }
}

function registerChoice({ nomCom, reaction, askText, banner }) {
  bmbtz(
    { nomCom, categorie: "Search", reaction },
    async (origineMessage, client, commandeOptions) => {
      const { ms, arg, prefixe, mybotpic } = commandeOptions;
      const query = arg.join(' ');
      if (!query) return text(client, origineMessage, ms, askText);
      const p = prefixe || '.';

      try {
        const search = await yts(query);
        const video = search.videos[0];
        if (!video) return text(client, origineMessage, ms, 'No results found for your query.');

        const code = rememberChoice(video, query);
        const list = [
          { text: '🎵 AUDIO', id: `${p}playaudio ${code}` },
          { text: '📄 DOCUMENT', id: `${p}playdoc ${code}` },
          { text: '🎬 VIDEO', id: `${p}playvideo ${code}` },
        ];
        const body = buildCaption(banner, video);

        if (!buttons) {
          return text(client, origineMessage, ms, `${body}\n\nType one of these:\n${list.map((b) => '• ' + b.id).join('\n')}`);
        }
        await buttons.sendButtons(client, origineMessage, {
          body,
          title: banner === 'video' ? 'VIDEO PLAYER' : 'SONG PLAYER',
          buttons: list,
          thumbnail: await pictureOf(video),
          mybotpic,
        });
      } catch (err) {
        console.error(`[${nomCom.toUpperCase()}] Error:`, err);
        await text(client, origineMessage, ms, 'An error occurred while processing your request.');
      }
    }
  );
}

/** The commands behind the buttons. They are hidden from the menu. */
function registerDeliver({ nomCom, kind, label, reaction }) {
  bmbtz(
    { nomCom, categorie: "Search", reaction, hidden: true },
    async (origineMessage, client, commandeOptions) => {
      const { ms, arg } = commandeOptions;
      const item = pending.get(String((arg && arg[0]) || '').trim());
      if (!item) {
        return text(client, origineMessage, ms, 'This choice has expired. Search again, for example: .play <song name>');
      }
      const { video, query } = item;
      try {
        let result;
        try {
          result = kind === 'video'
            ? await fetchDownloadLink('ytmp4', { url: video.url })
            : await fetchDownloadLink('ytplaymp3', { query: video.title || query });
        } catch (err) {
          console.error(`[${nomCom.toUpperCase()}] download link error:`, err && err.message ? err.message : err);
          return text(client, origineMessage, ms, `Failed to retrieve the ${label} download link.`);
        }

        const safeTitle = video.title.replace(/[\\/:*?"<>|]/g, '');
        const downloadUrl = result.downloadUrl;

        if (kind === 'audio') {
          await client.sendMessage(
            origineMessage,
            {
              audio: { url: downloadUrl },
              mimetype: 'audio/mpeg',
              fileName: `${result.title || safeTitle}.mp3`,
              title: BOT_NAME,
              body: `Requested song :${query}`,
              image: { url: video.thumbnail, renderSmallThumbnail: true },
              contextInfo: getContextInfo()
            },
            { quoted: ms }
          );
        } else if (kind === 'document') {
          await client.sendMessage(
            origineMessage,
            { document: { url: downloadUrl }, mimetype: 'audio/mpeg', fileName: `${result.title || safeTitle}.mp3` },
            { quoted: ms }
          );
        } else {
          await client.sendMessage(
            origineMessage,
            { video: { url: downloadUrl }, mimetype: 'video/mp4', fileName: `${result.title || result.filename || safeTitle}.mp4` },
            { quoted: ms }
          );
        }
      } catch (err) {
        console.error(`[${nomCom.toUpperCase()}] Error:`, err);
        await text(client, origineMessage, ms, 'An error occurred while processing your request.');
      }
    }
  );
}

registerChoice({ nomCom: "play", reaction: "🎵", askText: 'Please provide a song name or keyword.', banner: 'audio' });
registerChoice({ nomCom: "video", reaction: "🎬", askText: 'Please provide a video name or keyword.', banner: 'video' });

registerDeliver({ nomCom: "playaudio", kind: "audio", label: "MP3", reaction: "🎵" });
registerDeliver({ nomCom: "playdoc", kind: "document", label: "MP3", reaction: "📄" });
registerDeliver({ nomCom: "playvideo", kind: "video", label: "MP4", reaction: "🎬" });
