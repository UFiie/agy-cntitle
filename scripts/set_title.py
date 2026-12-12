import argparse
import json
import os
import re
import sys
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

CJK_RE = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]")
ASCII_LETTER_RE = re.compile(r"[A-Za-z]")
ALLOWED_ENGLISH_RE = re.compile(r"^[\x20-\x7E\u2013\u2014\u2018\u2019\u201C\u201D\u2026]+$")


def has_chinese(text):
    return isinstance(text, str) and bool(CJK_RE.search(text))


def is_pure_english(text):
    if not isinstance(text, str):
        return False
    trimmed = text.strip()
    if not trimmed or has_chinese(trimmed):
        return False
    if not ASCII_LETTER_RE.search(trimmed):
        return False
    return bool(ALLOWED_ENGLISH_RE.match(trimmed))


def sanitize_title(text):
    if not isinstance(text, str):
        return ""
    cleaned = re.sub(r"\s+", " ", text.replace("\r", " ").replace("\n", " ")).strip()
    cleaned = re.sub(r'^["\'“”‘’「」『』`《》]+', "", cleaned)
    cleaned = re.sub(r'["\'“”‘’「」『』`《》]+$', "", cleaned).strip()
    cleaned = re.sub(r"[。．.!！?？；;：:]+$", "", cleaned).strip()
    if len(cleaned) > 40:
        cleaned = cleaned[:40].strip()
    return cleaned


def should_update_title(current_title="", initial_title=""):
    init = (initial_title or "").strip()
    curr = (current_title or "").strip()
    if init:
        return False, "preset_or_manual_title"
    if not curr:
        return True, "empty_title"
    if has_chinese(curr):
        return False, "already_chinese"
    if is_pure_english(curr):
        return True, "pure_english_title"
    return False, "non_english_preserved"


def call_conversation_service(method, body):
    ls_addr = os.environ.get("ANTIGRAVITY_LS_ADDRESS", "")
    csrf = os.environ.get("ANTIGRAVITY_CSRF_TOKEN", "")
    req = urllib.request.Request(
        f"http://{ls_addr}/product.v1.ConversationService/{method}",
        data=json.dumps(body, ensure_ascii=False).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Connect-Protocol-Version": "1",
            "x-antigravity-csrf-token": csrf,
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=5) as resp:
        return json.loads(resp.read().decode("utf-8"))


def emit(obj):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")


def read_state(state_file):
    if not state_file:
        return None
    try:
        return json.loads(Path(state_file).read_text(encoding="utf-8"))
    except Exception:
        return None


def write_state(state_file, data):
    if not state_file:
        return
    try:
        p = Path(state_file)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    except Exception:
        pass


def main():
    parser = argparse.ArgumentParser(add_help=False)
    parser.add_argument("--title", default="")
    parser.add_argument("--conversation-id", default=os.environ.get("ANTIGRAVITY_CONVERSATION_ID", ""))
    parser.add_argument("--wait-ms", type=int, default=2000)
    parser.add_argument("--max-wait-ms", type=int, default=6000)
    parser.add_argument("--state-file", default="")
    parser.add_argument("--dry-run", action="store_true")
    args, _ = parser.parse_known_args()

    clean_title = sanitize_title(args.title)
    if not os.environ.get("ANTIGRAVITY_LS_ADDRESS") or not os.environ.get("ANTIGRAVITY_CSRF_TOKEN") or not args.conversation_id:
        emit({"action": "skipped", "reason": "missing_env"})
        return
    if not clean_title:
        emit({"action": "skipped", "reason": "empty_target_title"})
        return

    state = read_state(args.state_file)
    if isinstance(state, dict) and state.get("conversationId") == args.conversation_id and state.get("updated") is True:
        emit({"action": "skipped", "reason": "already_processed", "currentTitle": state.get("updatedTitle", "")})
        return

    initial_title = ""
    if isinstance(state, dict) and state.get("conversationId") == args.conversation_id:
        initial_title = (state.get("initialTitle") or "").strip()

    conv = call_conversation_service("GetConversation", {"conversationId": args.conversation_id})
    if (conv.get("metadata") or {}).get("parentConversationId"):
        emit({"action": "skipped", "reason": "subagent_conversation"})
        return

    current_title = ((conv.get("annotations") or {}).get("title") or "").strip()

    if not current_title and args.max_wait_ms > 0 and args.wait_ms > 0:
        start = time.monotonic() * 1000.0
        while not current_title:
            elapsed = time.monotonic() * 1000.0 - start
            remaining = args.max_wait_ms - elapsed
            if remaining <= 0:
                break
            time.sleep(min(args.wait_ms, remaining) / 1000.0)
            conv = call_conversation_service("GetConversation", {"conversationId": args.conversation_id})
            current_title = ((conv.get("annotations") or {}).get("title") or "").strip()

    should_update, reason = should_update_title(current_title, initial_title)
    if not should_update:
        if args.state_file:
            merged = dict(state) if isinstance(state, dict) else {}
            merged.update(
                {
                    "conversationId": args.conversation_id,
                    "initialTitle": initial_title,
                    "updated": True,
                    "skippedReason": reason,
                    "observedTitle": current_title,
                    "checkedAt": datetime.now(timezone.utc).isoformat(),
                }
            )
            write_state(args.state_file, merged)
        emit({"action": "skipped", "reason": reason, "currentTitle": current_title})
        return

    if args.dry_run:
        emit(
            {
                "action": "dry_run",
                "reason": reason,
                "previousTitle": current_title,
                "newTitle": clean_title,
            }
        )
        return

    call_conversation_service(
        "UpdateConversation",
        {
            "conversationId": args.conversation_id,
            "annotations": {"title": clean_title},
        },
    )

    if args.state_file:
        merged = dict(state) if isinstance(state, dict) else {}
        merged.update(
            {
                "conversationId": args.conversation_id,
                "initialTitle": initial_title,
                "updated": True,
                "previousTitle": current_title,
                "updatedTitle": clean_title,
                "updatedAt": datetime.now(timezone.utc).isoformat(),
            }
        )
        write_state(args.state_file, merged)

    emit(
        {
            "action": "updated",
            "reason": reason,
            "previousTitle": current_title,
            "newTitle": clean_title,
        }
    )


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        emit({"action": "error", "error": str(exc)})
