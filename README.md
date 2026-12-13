# Chat Attention

Standalone Foundry VTT module for text RP:

1. A behind-the-scenes cursor tracks which messages this client has already seen
2. Auto-scroll only fires for an **unseen new** post (not deep history loaded by scrolling up)
3. That auto-scroll lasts **2 seconds**, then releases so chat is not stuck on the newest line
4. Scrolling or clicking the log also releases auto-scroll immediately
5. Loud ping when a **new** message arrives while Foundry is **unfocused**

Compatible with Foundry **12–14**.

API reference for package authors: see Chrono’s `FOUNDRY_API_CAN_CANNOT.md` / [foundryvtt.com/api](https://foundryvtt.com/api/). For agent testing without desktop control, use **foundry-agent-bridge** (`POST http://127.0.0.1:8791/command`).

## Install

In Foundry: **Add-on Modules → Install Module → Manifest URL**

```text
https://github.com/ChronoTheChangeling/chat-attention/releases/latest/download/module.json
```

Enable **Chat Attention** for the world and reload.

## Settings

| Setting | Default | Meaning |
| --- | --- | --- |
| Scroll to new messages | on | Yank to a new post for 2 seconds, then stop |
| Ping when unfocused | on | Loud ping when a message arrives and Foundry isn’t focused |
| Ping for my own messages | off | Also ping for messages you send |
| Ping volume | 0.75 | 0–1 |
