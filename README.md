# Chat Attention

Standalone Foundry VTT module for text RP:

1. A behind-the-scenes cursor tracks which messages this client has already seen
2. Auto-scroll only fires for an **unseen new** post with a **recent post stamp** (within 2 seconds)
3. Scrolling up a long log that **pulls deep history** does **not** count as new and does not auto-scroll
4. After the 2-second window — or as soon as you scroll/click the log — chat works normally between posts
5. Loud ping when a **new** message arrives while Foundry is **unfocused**

Compatible with Foundry **12–14**.

## Install

In Foundry: **Add-on Modules → Install Module → Manifest URL**

```text
https://github.com/ChronoTheChangeling/chat-attention/releases/latest/download/module.json
```

Enable **Chat Attention** for the world and reload.

## Settings

| Setting | Default | Meaning |
| --- | --- | --- |
| Scroll to new messages (2 seconds) | on | Jump to bottom only for an unseen freshly sent message |
| Ping when unfocused | on | Loud ping when a message arrives and Foundry isn’t focused |
| Ping for my own messages | off | Also ping for messages you send |
| Ping volume | 0.75 | 0–1 |
