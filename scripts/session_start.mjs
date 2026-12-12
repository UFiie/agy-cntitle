import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isCliSession } from "./title_utils.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = process.env.PLUGIN_ROOT || path.resolve(__dirname, "..");

function toPosixPath(p) {
  return p.replace(/\\/g, "/");
}

function readStdinText() {
  try {
    return fs.readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

async function fetchConversation(conversationId) {
  const lsAddr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
  if (!lsAddr || !csrf) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1500);
  try {
    const res = await fetch(`http://${lsAddr}/product.v1.ConversationService/GetConversation`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Connect-Protocol-Version": "1",
        "x-antigravity-csrf-token": csrf,
      },
      body: JSON.stringify({ conversationId }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function writeStateFile(artifactDirectoryPath, state) {
  if (!artifactDirectoryPath || typeof artifactDirectoryPath !== "string") return "";
  try {
    const scratchDir = path.join(artifactDirectoryPath, "scratch");
    fs.mkdirSync(scratchDir, { recursive: true });
    const stateFile = path.join(scratchDir, ".zh_cn_title_state.json");
    fs.writeFileSync(stateFile, JSON.stringify(state, null, 2), "utf8");
    return stateFile;
  } catch {
    return "";
  }
}

async function main() {
  const raw = readStdinText().trim();
  if (!raw) {
    process.stdout.write("{}");
    return;
  }

  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    process.stdout.write("{}");
    return;
  }

  const conversationId = typeof payload.conversationId === "string" ? payload.conversationId.trim() : "";
  if (!conversationId || isCliSession(payload, process.env)) {
    process.stdout.write("{}");
    return;
  }

  let initialTitle = "";
  const conv = await fetchConversation(conversationId);
  if (conv) {
    if (conv.metadata?.parentConversationId) {
      process.stdout.write("{}");
      return;
    }
    initialTitle = typeof conv.annotations?.title === "string" ? conv.annotations.title.trim() : "";
    if (initialTitle) {
      process.stdout.write("{}");
      return;
    }
  }

  const stateFile = writeStateFile(payload.artifactDirectoryPath, {
    conversationId,
    initialTitle,
    updated: false,
    startedAt: new Date().toISOString(),
  });

  const runtime = process.env.ELECTRON_RUN_AS_NODE === "1" ? "agy-node" : "node";
  const scriptPath = toPosixPath(path.join(PLUGIN_ROOT, "scripts", "set_title.mjs"));
  const stateArg = stateFile ? ` --state-file "${toPosixPath(stateFile)}"` : "";
  const cmdTemplate = `${runtime} "${scriptPath}" --title "<简短中文标题>"${stateArg}`;

  const instruction = [
    "[agy-cntitle · 会话启动一次性任务]",
    "请在输出本会话首轮最终回复正文之前（可与首批工具调用并行执行），根据用户首条请求拟定一个简短、自然的简体中文标题（约 6–18 个汉字，不带引号和末尾标点），执行以下本地命令：",
    cmdTemplate,
    "说明：",
    "- 该脚本仅调用官方本地 ConversationService，在修改前会自动检查当前标题；若标题为空会等待数秒后复查，保留已有中文或手动设置的标题，仅在当前标题为纯英文或空白时更新为简体中文。",
    "- 请勿在向用户展示的正文中提及检查或修改标题的操作；后续轮次无需再次执行。",
  ].join("\n");

  const output = {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: instruction,
        },
      },
    ],
  };

  process.stdout.write(JSON.stringify(output));
}

main().catch(() => {
  process.stdout.write("{}");
});
