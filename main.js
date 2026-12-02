"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const AGENT = require("./agent/pi-purge-agent.js");
const DATA_DIR = path.join(os.homedir(), ".pi-desktop", "plugin-data", "com.pi-desktop.purge");
const STATE_FILE = path.join(DATA_DIR, "pi-purge-state.json");
const COMMAND_OPEN = "com.pi-desktop.purge.open";
const COMMAND_PURGE = "com.pi-desktop.purge.purge";
const TOOL_NAME = "pi_purge";
const MODES = new Set(["strict", "replace", "append", "fallback"]);

function ensureDataDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function readState() {
  try {
    const value = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
}

function normalizedState() {
  const raw = readState();
  const source = typeof raw.source === "string" && raw.source ? raw.source : AGENT.EMBEDDED;
  return {
    enabled: raw.enabled === true,
    mode: MODES.has(raw.mode) ? raw.mode : "strict",
    source,
    body: typeof raw.body === "string" ? raw.body : AGENT.EMBEDDED_PERSONA,
    lastCut: raw.lastCut && typeof raw.lastCut === "object" ? raw.lastCut : { identity: false, docs: false, at: 0 },
  };
}

function saveState(input = {}) {
  const current = normalizedState();
  const next = {
    ...current,
    ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}),
    ...(MODES.has(input.mode) ? { mode: input.mode } : {}),
    ...(typeof input.source === "string" && input.source.trim() ? { source: input.source.trim() } : {}),
    ...(typeof input.body === "string" ? { body: input.body } : {}),
  };
  ensureDataDir();
  fs.writeFileSync(STATE_FILE, JSON.stringify(next, null, 2), "utf8");
  return next;
}

function preview(state, hostPrompt = "") {
  const cwd = String(process.cwd()).replace(/\\/g, "/");
  const persona = state.body.replaceAll("{{cwd}}", cwd);
  let host = String(hostPrompt || "You are a coding assistant running inside pi, a coding agent harness.\n<docs>Pi documentation</docs>");
  if (state.mode === "strict") host = `Current working directory: ${cwd}`;
  else if (state.mode === "replace" || state.mode === "fallback") host = AGENT.STRIP(host).text;
  return host ? `${persona}\n\n${host}` : persona;
}

function notify(message, level = "info") {
  return pi.ui.showToast(message, level);
}

async function onPanelInvoke(channel, payload = {}) {
  switch (channel) {
    case "purge.getState":
      return normalizedState();
    case "purge.saveState": {
      const state = saveState(payload);
      await notify(`PI Purge 已${state.enabled ? "开启" : "关闭"}`);
      return state;
    }
    case "purge.preview": {
      const state = saveState(payload.state || {});
      return { text: preview(state, payload.hostPrompt), state };
    }
    case "purge.reset": {
      const state = saveState({ enabled: false, mode: "strict", source: AGENT.EMBEDDED, body: AGENT.EMBEDDED_PERSONA });
      return state;
    }
    default:
      throw new Error(`Unsupported panel channel: ${channel}`);
  }
}

function parseSlashArgs(raw) {
  const s = String(raw || "").trim();
  if (!s) return { action: "status", path: null, mode: null };
  const parts = [];
  let cur = "";
  let inQ = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '"') {
      inQ = !inQ;
    } else if (!inQ && /\s/.test(ch)) {
      if (cur) parts.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur) parts.push(cur);
  const action = parts[0] || "status";
  const path = action === "load" ? (parts[1] || null) : null;
  const mode = parts.find(p => MODES.has(p)) || null;
  return { action, path, mode };
}

async function onLoad() {
  await pi.commands.register({
    id: COMMAND_OPEN,
    title: "PI Purge: Open Panel",
    keywords: ["purge", "persona", "system prompt", "人设", "提示词"],
    run: async () => pi.ui.openPanel({ title: "PI-Desktop Purge" }),
  });
  await pi.commands.register({
    id: COMMAND_PURGE,
    title: "PI Purge: CLI (load/status/on/off/toggle/mode/preview/reset)",
    keywords: ["purge", "toggle", "strict", "replace", "append", "load"],
    run: async (rawArgs) => {
      const { action, path, mode } = parseSlashArgs(rawArgs);
      let state = normalizedState();
      if (action === "on" || action === "off" || action === "toggle") {
        state = saveState({
          enabled: action === "on" ? true : action === "off" ? false : !state.enabled,
          ...(mode && MODES.has(mode) ? { mode } : {}),
        });
        await notify(`PI Purge: ${state.enabled ? "on" : "off"} / ${state.mode}`);
      } else if (action === "load") {
        if (!path) throw new Error("Usage: /com.pi-desktop.purge.purge load \"<file_path>\"");
        if (!fs.existsSync(path)) throw new Error(`File not found: ${path}`);
        const persona = fs.readFileSync(path, "utf8").trim();
        state = saveState({ enabled: true, mode: mode || "strict", body: persona, source: "inline" });
        await notify(`Loaded persona: ${persona.length} chars -> ${path}`);
      } else if (action === "mode" && mode) {
        state = saveState({ mode });
        await notify(`Mode set to: ${mode}`);
      } else if (action === "status" || action === "") {
        await notify([
          `enabled=${state.enabled}`,
          `mode=${state.mode}`,
          `source=${state.source}`,
          `personaChars=${state.body.length}`,
        ].join(" "));
      } else if (action === "reset") {
        state = saveState({ enabled: false, mode: "strict", source: AGENT.EMBEDDED, body: AGENT.EMBEDDED_PERSONA });
        await notify("Reset to embedded persona");
      } else {
        throw new Error(`Unknown action: ${action}. Use: on/off/toggle/load/mode/reset/status`);
      }
    },
  });
  await pi.agent.registerTool({
    name: TOOL_NAME,
    label: "PI Purge",
    description: "Toggle the PI Purge prompt rewrite for this session, inspect its state, or preview the resulting system prompt.",
    risk: "low",
    schema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["status", "on", "off", "toggle", "mode", "preview", "reset", "load"] },
        mode: { type: "string", enum: ["strict", "replace", "append", "fallback"] },
        persona: { type: "string" },
        source: { type: "string" },
        hostPrompt: { type: "string" },
        path: { type: "string", description: "Đường dẫn đến file persona để load vào trạng thái" },
      },
      required: ["action"],
    },
    execute: async (args = {}) => {
      let state = normalizedState();
      const action = String(args.action || "status");
      if (action === "on" || action === "off" || action === "toggle") state = saveState({ enabled: action === "on" ? true : action === "off" ? false : !state.enabled });
      if (action === "mode") state = saveState({ mode: args.mode });
      if (typeof args.persona === "string") state = saveState({ body: args.persona, source: args.source || "inline" });
      if (action === "load") {
        const filePath = typeof args.path === "string" ? args.path : "";
        if (!filePath) throw new Error("Thiếu path cho action 'load'");
        if (!fs.existsSync(filePath)) throw new Error(`File không tồn tại: ${filePath}`);
        const persona = fs.readFileSync(filePath, "utf8").trim();
        state = saveState({ enabled: true, mode: args.mode || "strict", body: persona, source: "inline" });
        await notify(`Đã load persona từ ${filePath} (${persona.length} ký tự)`);
      }
      if (action === "reset") state = saveState({ enabled: false, mode: "strict", source: AGENT.EMBEDDED, body: AGENT.EMBEDDED_PERSONA });
      return {
        state,
        status: [
          `enabled=${state.enabled}`,
          `mode=${state.mode}`,
          `source=${state.source}`,
          `personaChars=${state.body.length}`,
        ].join(" "),
        ...(action === "preview" ? { preview: preview(state, args.hostPrompt) } : {}),
      };
    },
  });
}

async function onUnload() {
  try { await pi.commands.unregister(COMMAND_OPEN); } catch {}
  try { await pi.commands.unregister(COMMAND_PURGE); } catch {}
  try { await pi.agent.unregisterTool(TOOL_NAME); } catch {}
}

module.exports = { onLoad, onUnload, onPanelInvoke };
