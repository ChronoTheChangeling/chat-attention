# Chat Attention

Standalone Foundry VTT module for text RP:

1. When a **new** message is sent, chat jumps to it for **2 seconds**
2. After that — or as soon as you scroll/click the log — chat works normally so you can read history between posts
3. Loud ping when a message arrives while Foundry is **unfocused**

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
| Scroll to new messages (2 seconds) | on | Jump to bottom only for a freshly sent message |
| Ping when unfocused | on | Loud ping when a message arrives and Foundry isn’t focused |
| Ping for my own messages | off | Also ping for messages you send |
| Ping volume | 0.75 | 0–1 |
