---
name: PI Purge Desktop
description: Use the pi_purge tool when the user asks to toggle, inspect, preview, or configure the current session's system-prompt rewrite.
---

# PI Purge Desktop

This plugin provides a session-level system-prompt rewrite compatible with the original `pi-purge` extension.

## Use when

- The user asks to enable or disable PI Purge for the current session.
- The user asks to change the prompt mode or persona text.
- The user asks what prompt will be sent after host identity and documentation sections are removed.

## Tool

Call `pi_purge` with one of these actions:

- `status`: inspect the current state.
- `on`, `off`, `toggle`: change the session switch.
- `mode`: set `strict`, `replace`, `append`, or `fallback` and pass the `mode` field.
- `preview`: preview the transformed prompt; pass `hostPrompt` when a specific host prompt is available.
- `reset`: restore the embedded persona and disable the feature.
- `load`: load a persona from a file path; pass `path` field with the absolute path to the persona markdown file. Sets `enabled=true`, `mode=strict` (or custom mode), and saves the persona body. Example: `{action:"load", path:"D:\\Tools\\AI\\prompt\\ctf.Grok47JB.md"}`.

The extension applies the selected transformation in `before_agent_start`. The state is stored in the PI-Desktop plugin data directory and is disabled again when a new agent session starts.
