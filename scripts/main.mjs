/**
 * Chat Attention — yank to brand-new messages for 2 seconds, then leave chat alone.
 * Loud ping when Foundry is unfocused.
 */

const MODULE_ID = "chat-attention";
const NEW_MESSAGE_WINDOW_MS = 2000;

/** Tracked window focus — more reliable than hasFocus() alone (Electron + browsers). */
let windowFocused = true;

/** Ignore the next scroll events we cause ourselves. */
let ignoreProgrammaticScrollUntil = 0;

/** Pending auto-scroll timers for the current new message. */
const pendingScrollTimers = [];
let autoScrollUntil = 0;
let userReleasedScroll = false;

function trackFocus() {
  const sync = () => {
    windowFocused = !document.hidden && document.hasFocus();
  };
  window.addEventListener("focus", () => {
    windowFocused = true;
  });
  window.addEventListener("blur", () => {
    windowFocused = false;
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) windowFocused = false;
    else sync();
  });
  sync();
}

function isGameFocused() {
  if (document.hidden) return false;
  return windowFocused;
}

function isOwnMessage(message, userId) {
  const me = game.user?.id;
  if (!me) return false;
  if (userId && userId === me) return true;
  if (message?.user?.id === me) return true;
  if (message?.author?.id === me) return true;
  return false;
}

function messageCreatedAt(message) {
  const ts = Number(message?.timestamp ?? message?.createdAt ?? 0);
  return Number.isFinite(ts) ? ts : 0;
}

function isFreshMessage(message) {
  const created = messageCreatedAt(message);
  if (!created) return true;
  return Date.now() - created <= NEW_MESSAGE_WINDOW_MS;
}

function canAutoScroll() {
  if (!game.settings.get(MODULE_ID, "alwaysScrollNew")) return false;
  if (userReleasedScroll) return false;
  if (Date.now() > autoScrollUntil) return false;
  return true;
}

function cancelPendingScrolls() {
  while (pendingScrollTimers.length) {
    const id = pendingScrollTimers.pop();
    clearTimeout(id);
  }
}

function releaseAutoScroll() {
  userReleasedScroll = true;
  autoScrollUntil = 0;
  cancelPendingScrolls();
}

/** Attention-grabbing triple ping via Web Audio. */
let sharedAudioCtx = null;

function getAudioContext() {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === "closed") {
    sharedAudioCtx = new AudioCtx();
  }
  return sharedAudioCtx;
}

async function playAttentionPing(volume = 0.75) {
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    if (ctx.state === "suspended") await ctx.resume();
  } catch {
    return;
  }

  const now = ctx.currentTime;
  const master = ctx.createGain();
  master.gain.setValueAtTime(Math.max(0, Math.min(1, volume)) * 0.9, now);
  master.connect(ctx.destination);

  const tones = [
    { freq: 880, start: 0.0, dur: 0.11 },
    { freq: 1175, start: 0.14, dur: 0.11 },
    { freq: 1568, start: 0.28, dur: 0.16 },
  ];

  for (const tone of tones) {
    for (const [type, level] of [
      ["square", 0.55],
      ["triangle", 0.35],
    ]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(tone.freq, now + tone.start);
      gain.gain.setValueAtTime(0.0001, now + tone.start);
      gain.gain.exponentialRampToValueAtTime(level, now + tone.start + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + tone.start + tone.dur);
      osc.connect(gain);
      gain.connect(master);
      osc.start(now + tone.start);
      osc.stop(now + tone.start + tone.dur + 0.03);
    }
  }
}

function getChatLogClass() {
  return (
    foundry?.applications?.sidebar?.tabs?.ChatLog ??
    ui.chat?.constructor ??
    null
  );
}

function rootElementsForChat(chat = ui.chat) {
  const roots = [];
  if (!chat) return roots;
  if (chat.element) roots.push(chat.element?.[0] ?? chat.element);
  if (chat.popout?.element) roots.push(chat.popout.element?.[0] ?? chat.popout.element);
  return roots.filter(Boolean);
}

function chatLogElements(chat = ui.chat) {
  const els = [];
  for (const root of rootElementsForChat(chat)) {
    if (!root?.querySelectorAll) continue;
    root
      .querySelectorAll("#chat-log, .chat-log, [data-application-part='log'], ol.chat-log")
      .forEach((el) => els.push(el));
  }
  if (!els.length) {
    document
      .querySelectorAll("#chat-log, .chat-log, [data-application-part='log']")
      .forEach((el) => els.push(el));
  }
  return els;
}

function forceScrollToNewest(chat = ui.chat) {
  if (!canAutoScroll()) return;

  ignoreProgrammaticScrollUntil = Date.now() + 80;

  if (chat && typeof chat.scrollBottom === "function") {
    void chat.scrollBottom({
      popout: true,
      waitImages: false,
      scrollOptions: { behavior: "instant", block: "end" },
    });
  }

  for (const log of chatLogElements(chat)) {
    log.scrollTop = log.scrollHeight;
  }
}

function scheduleScrollForNewMessage(message) {
  if (!game.settings.get(MODULE_ID, "alwaysScrollNew")) return;
  if (!isFreshMessage(message)) return;

  const created = messageCreatedAt(message) || Date.now();
  userReleasedScroll = false;
  autoScrollUntil = created + NEW_MESSAGE_WINDOW_MS;
  cancelPendingScrolls();

  const run = () => {
    if (!canAutoScroll()) {
      cancelPendingScrolls();
      return;
    }
    forceScrollToNewest();
  };

  run();
  requestAnimationFrame(run);
  pendingScrollTimers.push(setTimeout(run, 50));
  pendingScrollTimers.push(setTimeout(run, 150));
  pendingScrollTimers.push(
    setTimeout(() => {
      cancelPendingScrolls();
    }, NEW_MESSAGE_WINDOW_MS)
  );
}

function onUserChatScroll(event) {
  if (Date.now() < ignoreProgrammaticScrollUntil) return;
  const log = event.currentTarget;
  if (!(log instanceof HTMLElement)) return;
  const max = log.scrollHeight - log.clientHeight;
  if (max <= 0) return;
  // Treat any user movement away from bottom as taking over.
  if (log.scrollTop < max - 8) releaseAutoScroll();
}

function bindUserScrollGuards() {
  for (const log of chatLogElements()) {
    if (log.__chatAttentionScrollGuard) continue;
    log.addEventListener("wheel", releaseAutoScroll, { passive: true });
    log.addEventListener("pointerdown", releaseAutoScroll, { passive: true });
    log.addEventListener("scroll", onUserChatScroll, { passive: true });
    log.__chatAttentionScrollGuard = true;
  }
}

/**
 * Patch ChatLog#postOne so a *fresh* append can scroll once.
 * History prepends (`before`) and stale messages are left to Foundry.
 */
function patchChatLogPostOne() {
  const ChatLog = getChatLogClass();
  if (!ChatLog?.prototype?.postOne || ChatLog.prototype.postOne.__chatAttentionPatched) return;

  const original = ChatLog.prototype.postOne;
  async function patchedPostOne(message, options = {}) {
    const opts = { ...options };
    const fresh =
      game.settings.get(MODULE_ID, "alwaysScrollNew") &&
      !opts.before &&
      isFreshMessage(message);

    if (fresh) opts.scroll = true;
    const result = await original.call(this, message, opts);
    if (fresh) scheduleScrollForNewMessage(message);
    return result;
  }
  patchedPostOne.__chatAttentionPatched = true;
  ChatLog.prototype.postOne = patchedPostOne;
}

function registerSettings() {
  game.settings.register(MODULE_ID, "alwaysScrollNew", {
    name: "Scroll to new messages (2 seconds)",
    hint: "Jump chat to the bottom when a message is sent. After 2 seconds — or as soon as you scroll/click the log — chat behaves normally so you can read history between posts.",
    scope: "client",
    config: true,
    type: Boolean,
    default: true,
  });

  game.settings.register(MODULE_ID, "notifyWhenUnfocused", {
    name: "Ping when unfocused",
    hint: "Play a loud attention ping when a new chat message arrives and Foundry is not the focused window/tab.",
    scope: "client",
    config: true,
    type: Boolean,
    default: true,
  });

  game.settings.register(MODULE_ID, "notifyOwnMessages", {
    name: "Ping for my own messages",
    hint: "Also ping when you post a message while Foundry is unfocused (usually leave off).",
    scope: "client",
    config: true,
    type: Boolean,
    default: false,
  });

  game.settings.register(MODULE_ID, "notifyVolume", {
    name: "Ping volume",
    hint: "0 (silent) to 1 (loud).",
    scope: "client",
    config: true,
    type: Number,
    range: { min: 0, max: 1, step: 0.05 },
    default: 0.75,
  });
}

function onChatMessage(message, _options, userId) {
  scheduleScrollForNewMessage(message);
  bindUserScrollGuards();

  if (isGameFocused()) return;
  if (!game.settings.get(MODULE_ID, "notifyWhenUnfocused")) return;

  const own = isOwnMessage(message, userId);
  if (own && !game.settings.get(MODULE_ID, "notifyOwnMessages")) return;

  const volume = Number(game.settings.get(MODULE_ID, "notifyVolume") ?? 0.75);
  if (volume <= 0) return;
  void playAttentionPing(volume);
}

Hooks.once("init", () => {
  registerSettings();
});

Hooks.once("setup", () => {
  patchChatLogPostOne();
});

Hooks.once("ready", () => {
  trackFocus();
  patchChatLogPostOne();
  bindUserScrollGuards();

  const unlock = () => {
    const ctx = getAudioContext();
    if (ctx?.state === "suspended") void ctx.resume();
  };
  window.addEventListener("pointerdown", unlock, { once: true, capture: true });
  window.addEventListener("keydown", unlock, { once: true, capture: true });
  console.log(`${MODULE_ID} | ready — 2s new-message scroll, then normal chat`);
});

Hooks.on("renderChatLog", () => {
  bindUserScrollGuards();
});

Hooks.on("createChatMessage", onChatMessage);
