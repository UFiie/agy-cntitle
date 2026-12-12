import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { sanitizeTitle, shouldUpdateTitle } from "./title_utils.mjs";

function parseArgs(argv) {
  const args = {
    title: "",
    conversationId: process.env.ANTIGRAVITY_CONVERSATION_ID || "",
    waitMs: 2000,
    maxWaitMs: 6000,
    stateFile: "",
    dryRun: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--title" && i + 1 < argv.length) {
      args.title = argv[++i];
    } else if (token.startsWith("--title=")) {
      args.title = token.slice("--title=".length);
    } else if (token === "--conversation-id" && i + 1 < argv.length) {
      args.conversationId = argv[++i];
    } else if (token.startsWith("--conversation-id=")) {
      args.conversationId = token.slice("--conversation-id=".length);
    } else if (token === "--wait-ms" && i + 1 < argv.length) {
      args.waitMs = Math.max(0, Number.parseInt(argv[++i], 10) || 0);
    } else if (token === "--max-wait-ms" && i + 1 < argv.length) {
      args.maxWaitMs = Math.max(0, Number.parseInt(argv[++i], 10) || 0);
    } else if (token === "--state-file" && i + 1 < argv.length) {
      args.stateFile = argv[++i];
    } else if (token.startsWith("--state-file=")) {
      args.stateFile = token.slice("--state-file=".length);
    } else if (token === "--dry-run") {
      args.dryRun = true;
    }
  }
  return args;
}

async function callConversationService(method, body) {
  const lsAddr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`http://${lsAddr}/product.v1.ConversationService/${method}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Connect-Protocol-Version": "1",
        "x-antigravity-csrf-token": csrf,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`HTTP ${res.status}: ${text.slice(0, 120)}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function readState(stateFile) {
  if (!stateFile) return null;
  try {
    return JSON.parse(fs.readFileSync(stateFile, "utf8"));
  } catch {
    return null;
  }
}

function writeState(stateFile, data) {
  if (!stateFile) return;
  try {
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    fs.writeFileSync(stateFile, JSON.stringify(data, null, 2), "utf8");
  } catch {
    // Ignore state write failures
  }
}

function emit(obj) {
  process.stdout.write(JSON.stringify(obj) + "\n");
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cleanTitle = sanitizeTitle(args.title);

  if (!process.env.ANTIGRAVITY_LS_ADDRESS || !process.env.ANTIGRAVITY_CSRF_TOKEN || !args.conversationId) {
    emit({ action: "skipped", reason: "missing_env" });
    return;
  }

  if (!cleanTitle) {
    emit({ action: "skipped", reason: "empty_target_title" });
    return;
  }

  const state = readState(args.stateFile);
  if (state && state.conversationId === args.conversationId && state.updated === true) {
    emit({ action: "skipped", reason: "already_processed", currentTitle: state.updatedTitle || "" });
    return;
  }

  const initialTitle =
    state && state.conversationId === args.conversationId && typeof state.initialTitle === "string"
      ? state.initialTitle.trim()
      : "";

  let conv = await callConversationService("GetConversation", { conversationId: args.conversationId });
  if (conv?.metadata?.parentConversationId) {
    emit({ action: "skipped", reason: "subagent_conversation" });
    return;
  }

  let currentTitle = typeof conv?.annotations?.title === "string" ? conv.annotations.title.trim() : "";

  if (!currentTitle && args.maxWaitMs > 0 && args.waitMs > 0) {
    const start = Date.now();
    while (!currentTitle) {
      const elapsed = Date.now() - start;
      const remaining = args.maxWaitMs - elapsed;
      if (remaining <= 0) break;
      await delay(Math.min(args.waitMs, remaining));
      conv = await callConversationService("GetConversation", { conversationId: args.conversationId });
      currentTitle = typeof conv?.annotations?.title === "string" ? conv.annotations.title.trim() : "";
    }
  }

  const decision = shouldUpdateTitle({ currentTitle, initialTitle });
  if (!decision.shouldUpdate) {
    if (args.stateFile) {
      writeState(args.stateFile, {
        ...(state || {}),
        conversationId: args.conversationId,
        initialTitle,
        updated: true,
        skippedReason: decision.reason,
        observedTitle: currentTitle,
        checkedAt: new Date().toISOString(),
      });
    }
    emit({ action: "skipped", reason: decision.reason, currentTitle });
    return;
  }

  if (args.dryRun) {
    emit({
      action: "dry_run",
      reason: decision.reason,
      previousTitle: currentTitle,
      newTitle: cleanTitle,
    });
    return;
  }

  await callConversationService("UpdateConversation", {
    conversationId: args.conversationId,
    annotations: { title: cleanTitle },
  });

  if (args.stateFile) {
    writeState(args.stateFile, {
      ...(state || {}),
      conversationId: args.conversationId,
      initialTitle,
      updated: true,
      previousTitle: currentTitle,
      updatedTitle: cleanTitle,
      updatedAt: new Date().toISOString(),
    });
  }

  emit({
    action: "updated",
    reason: decision.reason,
    previousTitle: currentTitle,
    newTitle: cleanTitle,
  });
}

main().catch((err) => {
  emit({ action: "error", error: err instanceof Error ? err.message : String(err) });
});
