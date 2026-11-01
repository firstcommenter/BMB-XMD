"use strict";
/**
 * lib/buttons.js  —  ButtonV2 implementation ported exactly from Toxic-MD's WABuilder.js
 *
 * ButtonV2.send() sends a buttonsMessage with:
 *   - headerType 6 (location card)
 *   - jpegThumbnail: image resized to 300x300 PNG (exactly as Toxic-MD does)
 *   - relayMessage with the biz/native_flow additionalNodes
 *
 * This is the exact same code that makes the Toxic-MD menu buttons show.
 * replyId() reads the tapped button id back.
 */
const fs = require("fs");
const path = require("path");

let sharp = null;
try { sharp = require("sharp"); } catch (e) {}

const MAX_BUTTONS = 3;
const STYLES = ["toxic", "native", "list", "text"];

// ---------------------------------------------------------------------------
// Bold font (Toxic-MD style labels)
// ---------------------------------------------------------------------------
function boldFont(text) {
  return String(text).replace(/[A-Za-z0-9]/g, (ch) => {
    const c = ch.charCodeAt(0);
    if (c >= 65 && c <= 90) return String.fromCodePoint(0x1d400 + (c - 65));
    if (c >= 97 && c <= 122) return String.fromCodePoint(0x1d41a + (c - 97));
    if (c >= 48 && c <= 57) return String.fromCodePoint(0x1d7ce + (c - 48));
    return ch;
  });
}

// ---------------------------------------------------------------------------
// Reading the tapped button id
// ---------------------------------------------------------------------------
function unwrap(message) {
  let m = message || {};
  for (let i = 0; i < 4; i++) {
    const inner = (m.ephemeralMessage && m.ephemeralMessage.message) ||
      (m.viewOnceMessage && m.viewOnceMessage.message) ||
      (m.deviceSentMessage && m.deviceSentMessage.message);
    if (!inner) break;
    m = inner;
  }
  return m;
}

function replyId(message) {
  const m = unwrap(message);
  if (m.buttonsResponseMessage && m.buttonsResponseMessage.selectedButtonId)
    return m.buttonsResponseMessage.selectedButtonId;
  if (m.templateButtonReplyMessage && m.templateButtonReplyMessage.selectedId)
    return m.templateButtonReplyMessage.selectedId;
  if (m.listResponseMessage && m.listResponseMessage.singleSelectReply)
    return m.listResponseMessage.singleSelectReply.selectedRowId || "";
  const flow = m.interactiveResponseMessage && m.interactiveResponseMessage.nativeFlowResponseMessage;
  if (flow && flow.paramsJson) {
    try {
      const p = typeof flow.paramsJson === "string" ? JSON.parse(flow.paramsJson) : flow.paramsJson;
      if (p && p.id) return String(p.id);
    } catch (e) {}
  }
  return "";
}

// ---------------------------------------------------------------------------
// BaseBuilder.resize — ported exactly from Toxic-MD (uses PNG like the original)
// ---------------------------------------------------------------------------
async function resize(buffer, x, y, fit = "cover") {
  if (!sharp) return buffer;
  return await sharp(buffer)
    .resize(x, y, {
      fit,
      position: "center",
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png()
    .toBuffer();
}

async function fetchBuffer(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

// ---------------------------------------------------------------------------
// Thumbnail helpers
// ---------------------------------------------------------------------------
async function makeThumbnail(source) {
  if (!source) return null;
  try {
    const buf = Buffer.isBuffer(source) ? source :
      /^https?:\/\//i.test(String(source)) ? await fetchBuffer(source) :
      fs.readFileSync(source);
    return await resize(buf, 300, 300);
  } catch (e) { return null; }
}

async function defaultThumbnail(mybotpic) {
  try {
    const dir = path.join(__dirname, "..", "plugins", "scs");
    const files = fs.readdirSync(dir).filter(f => /^menu\d+\.(jpg|jpeg|png)$/i.test(f));
    if (files.length) {
      const thumb = await makeThumbnail(path.join(dir, files[Math.floor(Math.random() * files.length)]));
      if (thumb) return thumb;
    }
  } catch (e) {}
  try {
    const url = typeof mybotpic === "function" ? mybotpic() : "";
    if (url) return await makeThumbnail(url);
  } catch (e) {}
  return null;
}

// ---------------------------------------------------------------------------
// Current style
// ---------------------------------------------------------------------------
function currentStyle() {
  let value = process.env.BUTTON_STYLE;
  try {
    const stored = require("./settingsCache").getSetting("BUTTON_STYLE", "");
    if (stored) value = stored;
  } catch (e) {}
  value = String(value || "toxic").toLowerCase().trim();
  return STYLES.includes(value) ? value : "toxic";
}

function plainTextVersion(body, footer, btns) {
  return `${body}\n\nType one of these:\n${btns.map(b => "• " + b.id).join("\n")}${footer ? "\n\n" + footer : ""}`;
}

// ---------------------------------------------------------------------------
// BIZ node (exact copy from Toxic-MD's ButtonV2.send)
// ---------------------------------------------------------------------------
const BIZ_NODE = [
  {
    tag: "biz",
    attrs: {},
    content: [
      {
        tag: "interactive",
        attrs: { type: "native_flow", v: "1" },
        content: [
          { tag: "native_flow", attrs: { v: "9", name: "mixed" } },
        ],
      },
    ],
  },
];

// ---------------------------------------------------------------------------
// Toxic style  — exact port of ButtonV2.build() + ButtonV2.send()
// ---------------------------------------------------------------------------
async function sendToxicStyle(client, jid, { body, footer, title, subtitle, buttons, thumbnail, mybotpic, mentions }) {
  const { generateWAMessageFromContent } = require("@whiskeysockets/baileys");

  // Resize to 300x300 PNG exactly like ButtonV2.build() does
  const rawPic = thumbnail || await defaultThumbnail(mybotpic);
  let _thumbnail = null;
  if (rawPic) {
    const buf = Buffer.isBuffer(rawPic) ? rawPic : await fetchBuffer(rawPic);
    if (buf.length > 0) _thumbnail = await resize(buf, 300, 300);
  }

  const contextInfo = {};
  if (mentions && mentions.length) contextInfo.mentionedJid = mentions;

  const msg = generateWAMessageFromContent(
    jid,
    {
      buttonsMessage: {
        contentText: body,
        footerText: footer,
        headerType: 6,
        locationMessage: {
          degreesLatitude: 0,
          degreesLongitude: 0,
          name: title || "",
          address: subtitle || "",
          jpegThumbnail: _thumbnail,
        },
        viewOnce: true,
        contextInfo,
        buttons: buttons.map(b => ({
          buttonId: b.id,
          buttonText: { displayText: b.text },
          type: 1,
        })),
      },
    },
    {},
  );

  if (typeof client.rememberSentId === "function") client.rememberSentId(msg.key.id);

  await client.relayMessage(msg.key.remoteJid, msg.message, {
    messageId: msg.key.id,
    additionalNodes: BIZ_NODE,
  });
}

// ---------------------------------------------------------------------------
// Native style  — quick_reply interactiveMessage (the pair.js way, always works)
// ---------------------------------------------------------------------------
async function sendNativeStyle(client, jid, { body, footer, title, buttons, mentions }) {
  const { generateWAMessageFromContent, proto } = require("@whiskeysockets/baileys");
  const Interactive = proto.Message.InteractiveMessage;

  const interactive = Interactive.create({
    body: Interactive.Body.create({ text: body }),
    footer: Interactive.Footer.create({ text: footer }),
    header: Interactive.Header.create({ title, subtitle: "", hasMediaAttachment: false }),
    ...(mentions && mentions.length ? { contextInfo: { mentionedJid: mentions } } : {}),
    nativeFlowMessage: Interactive.NativeFlowMessage.create({
      buttons: buttons.map(b => ({
        name: "quick_reply",
        buttonParamsJson: JSON.stringify({ display_text: b.text, id: b.id }),
      })),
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
  const msg = generateWAMessageFromContent(jid, content, {});
  if (typeof client.rememberSentId === "function") client.rememberSentId(msg.key.id);
  await client.relayMessage(jid, msg.message, { messageId: msg.key.id });
}

// ---------------------------------------------------------------------------
// List style  — sendMessage with sections
// ---------------------------------------------------------------------------
async function sendListStyle(client, jid, { body, footer, title, buttons, mentions }) {
  await client.sendMessage(jid, {
    text: body,
    footer: footer || "",
    title: title || "",
    buttonText: "Choose an option",
    sections: [{ title: title || "Options", rows: buttons.map(b => ({ rowId: b.id, title: b.text, description: b.id })) }],
    ...(mentions && mentions.length ? { mentions } : {}),
  });
}

// ---------------------------------------------------------------------------
// Main send function
// ---------------------------------------------------------------------------
async function sendButtons(client, jid, { body, footer = "", buttons, title = "", subtitle = "", mentions = [], thumbnail = null, style, mybotpic } = {}) {
  const list = (buttons || []).slice(0, MAX_BUTTONS);
  const asText = async () => {
    await client.sendMessage(jid, { text: plainTextVersion(body, footer, list), mentions });
    return "text";
  };

  if (!list.length || String(process.env.BUTTONS || "").toLowerCase() === "off") return asText();

  const wanted = STYLES.includes(style) ? style : currentStyle();
  if (wanted === "text") return asText();

  const args = { body, footer, title, subtitle, buttons: list, thumbnail, mentions, mybotpic };

  const senders = {
    toxic: sendToxicStyle,
    native: sendNativeStyle,
    list: sendListStyle,
  };

  const order = wanted === "native" ? ["native"] :
                wanted === "list"   ? ["list", "native"] :
                ["toxic", "native"]; // toxic tries native if it fails

  for (const name of order) {
    try {
      await senders[name](client, jid, args);
      return name;
    } catch (e) {
      console.log(`[buttons] "${name}" failed:`, e && e.message ? e.message : e);
    }
  }
  return asText();
}

module.exports = { sendButtons, replyId, boldFont, makeThumbnail, defaultThumbnail, currentStyle, STYLES, MAX_BUTTONS };
