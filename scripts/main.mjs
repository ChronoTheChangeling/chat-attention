/**
 * Chat Attention — live-message cursor: only yank for unseen new posts (2s window).
 * Loud ping when Foundry is unfocused.
 */

const MODULE_ID = "chat-attention";
const NEW_MESSAGE_WINDOW_MS = 2000;
const CURSOR_POLL_MS = 250;

/** Tracked window focus — more reliable than hasFocus() alone (Electron + browsers). */
let windowFocused = true;

/** Ignore the next scroll events we cause ourselves. */
let ignoreProgrammaticScrollUntil = 0;

/** Pending auto-scroll timers for the current new message. */
const pendingScrollTimers = [];
let autoScrollUntil = 0;
let userReleasedScroll = false;

/** Behind-the-scenes chat cursor: ids already seen on this client. */
const knownMessageIds = new Set();
let lastSeenNewestId = null;
let lastSeenTimestamp = 0;
let cursorPollId = null;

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
  // No post stamp → not a live send. Deep history pulls must not count as new.
  if (!created) return false;
  return Date.now() - created <= NEW_MESSAGE_WINDOW_MS;
}

function isInMessageCollection(message) {
  if (!message?.id || !game.messages) return false;
  if (typeof game.messages.get === "function") return Boolean(game.messages.get(message.id));
  return (game.messages.contents ?? []).some((m) => m.id === message.id);
}

/** Older cards loaded because the log scrolled up — not a recent send. */
function isHistoryPull(message) {
  const ts = messageCreatedAt(message);
  if (ts && Date.now() - ts > NEW_MESSAGE_WINDOW_MS) return true;
  if (ts && lastSeenTimestamp && ts < lastSeenTimestamp) return true;
  const newest = newestMessage();
  // Already in the collection, but not the newest post: Foundry is painting history.
  if (newest && message?.id && newest.id !== message.id && isInMessageCollection(message)) {
    return true;
  }
  return false;
}

function newestMessage() {
  const list = game.messages?.contents;
  if (!list?.length) return null;
  return list[list.length - 1] ?? null;
}

function seedChatCursor() {
  knownMessageIds.clear();
  for (const msg of game.messages?.contents ?? []) {
    if (msg?.id) knownMessageIds.add(msg.id);
  }
  const newest = newestMessage();
  lastSeenNewestId = newest?.id ?? null;
  lastSeenTimestamp = messageCreatedAt(newest);
}

/**
 * True only for a live send: unseen, recent post stamp, not a history batch.
 * Scrolling up to pull deep history must never pass this gate.
 */
function isLiveNewMessage(message) {
  if (!message?.id) return false;
  if (knownMessageIds.has(message.id)) return false;
  if (lastSeenNewestId && message.id === lastSeenNewestId) return false;
  if (isHistoryPull(message)) return false;
  return isFreshMessage(message);
}

function rememberMessage(message) {
  if (!message?.id) return;
  knownMessageIds.add(message.id);
  const ts = messageCreatedAt(message);
  if (ts >= lastSeenTimestamp) {
    lastSeenTimestamp = ts;
    lastSeenNewestId = message.id;
  }
  if (knownMessageIds.size > 500) {
    const first = knownMessageIds.values().next().value;
    knownMessageIds.delete(first);
  }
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

/**
 * Cursor gate: remember every message, but only activate the 2s auto-scroll
 * for a live unseen post.
 */
function considerLiveMessage(message) {
  if (!message?.id) return false;
  if (knownMessageIds.has(message.id)) {
    rememberMessage(message);
    return false;
  }

  const live = isLiveNewMessage(message);
  rememberMessage(message);
  if (!live) return false;

  scheduleScrollForNewMessage(message);
  return true;
}

function checkChatCursor() {
  const newest = newestMessage();
  if (!newest?.id) return;
  if (newest.id === lastSeenNewestId) return;
  considerLiveMessage(newest);
}

function startChatCursor() {
  seedChatCursor();
  if (cursorPollId) clearInterval(cursorPollId);
  cursorPollId = setInterval(checkChatCursor, CURSOR_POLL_MS);
}

function onUserChatScroll(event) {
  if (Date.now() < ignoreProgrammaticScrollUntil) return;
  const log = event.currentTarget;
  if (!(log instanceof HTMLElement)) return;
  const max = log.scrollHeight - log.clientHeight;
  if (max <= 0) return;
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
 * Patch ChatLog#postOne so only a live unseen append can request scroll.
 * History prepends (`before`) and already-seen messages are left to Foundry.
 */
function patchChatLogPostOne() {
  const ChatLog = getChatLogClass();
  if (!ChatLog?.prototype?.postOne || ChatLog.prototype.postOne.__chatAttentionPatched) return;

  const original = ChatLog.prototype.postOne;
  async function patchedPostOne(message, options = {}) {
    const opts = { ...options };
    const live =
      game.settings.get(MODULE_ID, "alwaysScrollNew") &&
      !opts.before &&
      isLiveNewMessage(message);

    if (live) opts.scroll = true;
    const result = await original.call(this, message, opts);
    // `before` = prepended history while scrolling up. Remember, never yank.
    if (opts.before) {
      if (message?.id) rememberMessage(message);
    } else {
      considerLiveMessage(message);
    }
    return result;
  }
  patchedPostOne.__chatAttentionPatched = true;
  ChatLog.prototype.postOne = patchedPostOne;
}

function registerSettings() {
  game.settings.register(MODULE_ID, "alwaysScrollNew", {
    name: "Scroll to new messages (2 seconds)",
    hint: "Jump chat to the bottom when a new unseen message is sent. After 2 seconds — or as soon as you scroll/click the log — chat behaves normally. Already-read history never triggers this.",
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

function maybePing(message, userId) {
  if (isGameFocused()) return;
  if (!game.settings.get(MODULE_ID, "notifyWhenUnfocused")) return;

  const own = isOwnMessage(message, userId);
  if (own && !game.settings.get(MODULE_ID, "notifyOwnMessages")) return;

  const volume = Number(game.settings.get(MODULE_ID, "notifyVolume") ?? 0.75);
  if (volume <= 0) return;
  void playAttentionPing(volume);
}

function onChatMessage(message, _options, userId) {
  bindUserScrollGuards();
  const live = considerLiveMessage(message);
  if (!live) return;
  maybePing(message, userId);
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
  startChatCursor();
  bindUserScrollGuards();

  const unlock = () => {
    const ctx = getAudioContext();
    if (ctx?.state === "suspended") void ctx.resume();
  };
  window.addEventListener("pointerdown", unlock, { once: true, capture: true });
  window.addEventListener("keydown", unlock, { once: true, capture: true });
  console.log(`${MODULE_ID} | ready — live cursor + 2s new-message scroll`);
});

Hooks.on("renderChatLog", () => {
  bindUserScrollGuards();
});

Hooks.on("createChatMessage", onChatMessage);
