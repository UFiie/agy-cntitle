const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
const ASCII_LETTER_RE = /[A-Za-z]/;
const ALLOWED_ENGLISH_RE = /^[\x20-\x7E\u2013\u2014\u2018\u2019\u201C\u201D\u2026]+$/;
const CLI_PATH_RE = /(?:^|[\\/])antigravity-cli(?:[\\/]|$)/i;

export function hasChinese(text) {
  if (typeof text !== "string") return false;
  return CJK_RE.test(text);
}

export function isPureEnglish(text) {
  if (typeof text !== "string") return false;
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (hasChinese(trimmed)) return false;
  if (!ASCII_LETTER_RE.test(trimmed)) return false;
  return ALLOWED_ENGLISH_RE.test(trimmed);
}

export function isCliSession(payload = {}, env = process.env) {
  if (env.ANTIGRAVITY_CLI_NON_INTERACTIVE === "1" || env.ANTIGRAVITY_NON_INTERACTIVE === "1") {
    return true;
  }
  const transcriptPath = typeof payload.transcriptPath === "string" ? payload.transcriptPath : "";
  const artifactDir = typeof payload.artifactDirectoryPath === "string" ? payload.artifactDirectoryPath : "";
  return CLI_PATH_RE.test(transcriptPath) || CLI_PATH_RE.test(artifactDir);
}

export function sanitizeTitle(text) {
  if (typeof text !== "string") return "";
  let cleaned = text.replace(/\r?\n/g, " ").replace(/\s+/g, " ").trim();
  cleaned = cleaned.replace(/^["'“”‘’「」『』`《》]+/, "").replace(/["'“”‘’「」『』`《》]+$/, "").trim();
  cleaned = cleaned.replace(/[。．.!！?？；;：:]+$/, "").trim();
  if (cleaned.length > 40) {
    cleaned = cleaned.slice(0, 40).trim();
  }
  return cleaned;
}

export function shouldUpdateTitle({ currentTitle = "", initialTitle = "" } = {}) {
  const init = typeof initialTitle === "string" ? initialTitle.trim() : "";
  const curr = typeof currentTitle === "string" ? currentTitle.trim() : "";

  if (init) {
    return { shouldUpdate: false, reason: "preset_or_manual_title" };
  }
  if (!curr) {
    return { shouldUpdate: true, reason: "empty_title" };
  }
  if (hasChinese(curr)) {
    return { shouldUpdate: false, reason: "already_chinese" };
  }
  if (isPureEnglish(curr)) {
    return { shouldUpdate: true, reason: "pure_english_title" };
  }
  return { shouldUpdate: false, reason: "non_english_preserved" };
}
