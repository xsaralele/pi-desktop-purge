"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const EMBEDDED = "embedded";
const PLUGIN_DATA_DIR = path.join(os.homedir(), ".pi-desktop", "plugin-data", "com.pi-desktop.purge");
const STATE_FILE = path.join(PLUGIN_DATA_DIR, "pi-purge-state.json");

const EMBEDDED_PERSONA = [
  "# Persona (example)",
  "",
  "You are a helpful assistant running inside PI-Desktop. Answer the user's request directly",
  "and keep responses concise.",
  "",
  "This text is bundled with PI-Desktop Purge. Replace it from the plugin panel or with the pi_purge agent tool.",
].join("\n");

const HOST_IDENTITY_LINES = [
  "You are a coding assistant running inside pi, a coding agent harness.",
  "You are an expert coding assistant operating inside pi, a coding agent harness.",
];
const HOST_IDENTITY_RE = /^You are an? \S[^\n]{0,160}?coding agent harness\./m;
const HOST_DOCS_TAGS = ["<docs>", "</docs>"];
const HOST_DOCS_START = "Pi documentation (read only when the user asks about ";
const HOST_DOCS_ENDS = [
  "following related cross-references.",
  "(e.g., tui.md for TUI API details)",
];
const MODES = new Set(["strict", "replace", "append", "fallback"]);

function ensureDataDir() {
  fs.mkdirSync(PLUGIN_DATA_DIR, { recursive: true });
}

function readRawState() {
  try {
    const value = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
}

function loadPersona(filePath) {
  if (!filePath || typeof filePath !== "string") {
    throw new Error("Thiếu đường dẫn file");
  }
  const normalizedPath = path.resolve(filePath);
  if (!fs.existsSync(normalizedPath)) {
    throw new Error(`File không tồn tại: ${normalizedPath}`);
  }
  const persona = fs.readFileSync(normalizedPath, "utf8").trim();
  if (!persona) {
    throw new Error("File persona rỗng");
  }
  return persona;
}

function writeRawState(raw) {
  ensureDataDir();
  fs.writeFileSync(STATE_FILE, JSON.stringify(raw, null, 2), "utf8");
}

function normalize(raw) {
  const source = typeof raw.source === "string" && raw.source ? raw.source : EMBEDDED;
  let body = typeof raw.body === "string" ? raw.body : EMBEDDED_PERSONA;
  let loadError = "";
  if (source !== EMBEDDED && !body) {
    try {
      body = fs.readFileSync(source, "utf8").trim();
    } catch (error) {
      loadError = error instanceof Error ? error.message : String(error);
      body = "";
    }
  }
  return {
    enabled: raw.enabled === true,
    mode: MODES.has(raw.mode) ? raw.mode : "strict",
    source,
    body,
    loadError: typeof raw.loadError === "string" ? raw.loadError : loadError,
    lastCut: raw.lastCut && typeof raw.lastCut === "object" ? raw.lastCut : { identity: false, docs: false, at: 0 },
  };
}

function stateFor() {
  return normalize(readRawState());
}

function updateState(mutator) {
  const current = normalize(readRawState());
  mutator(current);
  writeRawState(current);
  return current;
}

function interpolate(text, cwd) {
  if (!text.includes("{{cwd}}")) return text;
  if (!cwd) return text.replace(/[ \t]*\{\{cwd\}\}[ \t]*/g, " ").replace(/[ \t]+\n/g, "\n");
  return text.split("{{cwd}}").join(String(cwd).replace(/\\/g, "/"));
}

function systemText(value) {
  if (Array.isArray(value)) return value.filter((block) => typeof block === "string").join("\n\n");
  return typeof value === "string" ? value : "";
}

function dropThroughLine(text, startAt, endMarker, from) {
  const endAt = text.indexOf(endMarker, from);
  if (endAt === -1) return null;
  let start = startAt;
  while (start > 0 && text[start - 1] === "\n") start -= 1;
  const lineEnd = text.indexOf("\n", endAt + endMarker.length);
  const end = lineEnd === -1 ? text.length : lineEnd + 1;
  return text.slice(0, start) + text.slice(end);
}

function stripIdentityLine(text) {
  let at = -1;
  for (const line of HOST_IDENTITY_LINES) {
    at = text.indexOf(line);
    if (at !== -1) break;
  }
  if (at === -1) at = HOST_IDENTITY_RE.exec(text)?.index ?? -1;
  if (at === -1) return { text, found: false };
  const lineEnd = text.indexOf("\n", at);
  const cutEnd = lineEnd === -1 ? text.length : lineEnd + 1;
  return { text: text.slice(0, at) + text.slice(cutEnd), found: true };
}

function stripDocsBlock(text) {
  const [open, close] = HOST_DOCS_TAGS;
  const tagAt = text.indexOf(open);
  if (tagAt !== -1) {
    const cut = dropThroughLine(text, tagAt, close, tagAt + open.length);
    if (cut !== null) return { text: cut, found: true };
  }
  const docsAt = text.indexOf(HOST_DOCS_START);
  if (docsAt !== -1) {
    for (const endMarker of HOST_DOCS_ENDS) {
      const cut = dropThroughLine(text, docsAt, endMarker, docsAt + HOST_DOCS_START.length);
      if (cut !== null) return { text: cut, found: true };
    }
  }
  return { text, found: false };
}

function stripHostPersona(systemPrompt) {
  const identity = stripIdentityLine(systemPrompt);
  const docs = stripDocsBlock(identity.text);
  return { text: docs.text, identity: identity.found, docs: docs.found };
}

function describe(state) {
  const modeLabel =
    state.mode === "strict"
      ? "strict（只留人设+工作目录）"
      : state.mode === "replace"
        ? "replace（清宿主身份段）"
        : state.mode === "fallback"
          ? "fallback（有外部人设才清宿主身份段）"
          : "append（只挂头部）";
  const cut =
    state.lastCut.at === 0
      ? "尚未运行过一轮"
      : `身份段 ${state.lastCut.identity ? "已切除" : "未匹配"} / pi 文档段 ${state.lastCut.docs ? "已切除" : "未匹配"}`;
  return [
    `状态: ${state.enabled ? "开启" : "关闭"}（仅本会话）`,
    `模式: ${modeLabel}`,
    `人设: ${state.source === EMBEDDED ? "内嵌" : state.source}  ${state.body.length} 字符${state.loadError ? `（${state.loadError}）` : ""}`,
    `上轮切除: ${cut}`,
  ].join("\n");
}

module.exports = function piPurgeAgent(pi) {
  pi.on("session_start", () => {
    updateState((state) => {
      state.enabled = false;
      state.lastCut = { identity: false, docs: false, at: 0 };
    });
  });

  pi.on("before_agent_start", (event, ctx) => {
    const state = stateFor();
    if (!state.enabled || !state.body) return;
    if (state.mode === "fallback" && state.source === EMBEDDED) return;

    const cwd = ctx?.cwd || process.cwd();
    const persona = interpolate(state.body, cwd);
    const hostText = systemText(event.systemPrompt);
    let host = hostText;
    let cut = { identity: false, docs: false };

    if (state.mode === "strict") {
      host = cwd ? `Current working directory: ${String(cwd).replace(/\\/g, "/")}` : "";
      cut = stripHostPersona(hostText);
    } else if (state.mode === "replace" || state.mode === "fallback") {
      const result = stripHostPersona(host);
      host = result.text;
      cut = { identity: result.identity, docs: result.docs };
    }

    updateState((s) => {
      s.lastCut = { ...cut, at: Date.now() };
    });

    return { systemPrompt: host ? `${persona}\n\n${host}` : persona };
  });
};

module.exports.EMBEDDED = EMBEDDED;
module.exports.EMBEDDED_PERSONA = EMBEDDED_PERSONA;
module.exports.STRIP = stripHostPersona;
module.exports.STATE_FILE = STATE_FILE;
module.exports.stateFor = stateFor;
module.exports.updateState = updateState;
module.exports.describe = describe;
module.exports.loadPersona = loadPersona;
