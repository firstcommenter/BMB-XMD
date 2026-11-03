"use strict";
/**
 * plugins/Settings/buttonstyle.js - choose how the buttons look (owner only).
 *
 *   .buttonstyle           shows the style in use
 *   .buttonstyle try       sends one sample card per style, each with its name - look at them and pick
 *   .buttonstyle native    separate rounded buttons under the message, Toxic-MD frame (default)
 *   .buttonstyle list      a "Choose an option" picker
 *   .buttonstyle text      no buttons, the commands are listed instead
 *   .buttonstyle v2        experimental Toxic-MD ButtonV2 (WhatsApp may drop it silently)
 *   .buttonstyle test      sends one sample card in the style in use
 *
 * This works even when a style is not shown on your phone: the command always answers with plain text.
 */
const { bmbtz } = require("../../devbmb/bmbtz");
const { getCachedSettingsSync, updateCachedSetting } = require("../../lib/settingsCache");
const buttons = require("../../lib/buttons");

const LINE = "━━━━━━━━━━━━━━━━";
const box = (title, body) => `📌 *${title}*\n${LINE}\n${body}\n${LINE}\n© bmb tech`;

const INFO = {
  native: "Separate rounded buttons under the message, Toxic-MD frame (default).",
  list: "A \"Choose an option\" picker that opens a list.",
  text: "No buttons. The options are listed as commands to type.",
  v2: "Experimental Toxic-MD ButtonV2. If nothing appears, WhatsApp dropped it - go back with native.",
};

const sampleButtons = (p) => [
  { text: buttons.boldFont("Show Style"), id: `${p}buttonstyle` },
  { text: buttons.boldFont("Try Again"), id: `${p}buttonstyle try` },
];

bmbtz({
  nomCom: "buttonstyle",
  alias: ["btnstyle", "buttonmode"],
  categorie: "Settings",
  reaction: "🔘",
}, async (dest, client, o) => {
  const { arg, repondre, superUser, prefixe, mybotpic } = o;
  if (!superUser) return repondre("*This command is only allowed to be controlled by the owner.👤*");

  const p = prefixe || ".";
  const current = buttons.currentStyle();
  let wanted = String((arg && arg[0]) || "").toLowerCase();
  if (["toxic", "wrapped", "legacy"].includes(wanted)) wanted = "native";

  if (!wanted) {
    const oldFile = typeof buttons.card !== "function"
      ? `⚠️ lib/buttons.js is the OLD version - replace it with the new one.\n\n` : "";
    return repondre(box("BUTTON STYLE",
      `${oldFile}Current: *${current.toUpperCase()}*\n${INFO[current]}\n\n` +
      `${p}buttonstyle try      (see every style)\n` +
      `${p}buttonstyle native | list | text | v2\n` +
      `${p}buttonstyle test     (a sample in the current style)\n\n` +
      `If you can not see the buttons at all, send ${p}buttonstyle native.`));
  }

  // One sample card per style: look at them and keep the one that looks like Bmb-Tech.
  if (wanted === "try") {
    await repondre(box("BUTTON STYLE",
      `Sending ${buttons.STYLES.length - 1} sample cards, one per style.\n` +
      `A card that does not appear = that style does not show on your phone.\n` +
      `Then pick one, for example: ${p}buttonstyle native`));
    for (const style of buttons.STYLES.filter((x) => x !== "text")) {
      try {
        await buttons.sendButtons(client, dest, {
          style,
          mybotpic,
          body: `${LINE}\n🔘 Style: *${style.toUpperCase()}*\n${INFO[style]}\n\nPick it with:\n${p}buttonstyle ${style}\n${LINE}`,
          title: style.toUpperCase(),
          buttons: sampleButtons(p),
        });
      } catch (e) { /* the next style is still tried */ }
      await new Promise((r) => setTimeout(r, 700));
    }
    return;
  }

  if (wanted === "test") {
    const used = await buttons.sendButtons(client, dest, {
      mybotpic,
      body: `${LINE}\n🔘 Button test\nStyle: ${current.toUpperCase()}\n\nTap a button below.\n${LINE}`,
      title: "BUTTON TEST",
      buttons: sampleButtons(p),
    });
    if (used === "text") {
      await repondre(box("BUTTON STYLE", "The buttons could not be sent, so the options were sent as text."));
    }
    return;
  }

  if (!buttons.STYLES.includes(wanted)) {
    return repondre(box("BUTTON STYLE", `Invalid option.\nUse: ${p}buttonstyle try | native | list | text | v2 | test`));
  }

  if (wanted === current && String(getCachedSettingsSync().BUTTON_STYLE || "") === wanted) {
    return repondre(box("BUTTON STYLE", `Already *${wanted.toUpperCase()}*.\n${INFO[wanted]}`));
  }
  await updateCachedSetting("BUTTON_STYLE", wanted);
  return repondre(box("BUTTON STYLE", `Now *${wanted.toUpperCase()}*.\n${INFO[wanted]}\n\nSend ${p}buttonstyle test to see it.`));
});
