import json
import os
import re
import sys
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

CLI_PATH_RE = re.compile(r"(?:^|[\\/])antigravity-cli(?:[\\/]|$)", re.IGNORECASE)


def is_cli_session(payload, env):
    if env.get("ANTIGRAVITY_CLI_NON_INTERACTIVE") == "1" or env.get("ANTIGRAVITY_NON_INTERACTIVE") == "1":
        return True
    transcript = payload.get("transcriptPath") or ""
    artifact = payload.get("artifactDirectoryPath") or ""
    return bool(CLI_PATH_RE.search(transcript) or CLI_PATH_RE.search(artifact))


def fetch_conversation(conversation_id):
    ls_addr = os.environ.get("ANTIGRAVITY_LS_ADDRESS", "")
    csrf = os.environ.get("ANTIGRAVITY_CSRF_TOKEN", "")
    if not ls_addr or not csrf:
        return None
    try:
        req = urllib.request.Request(
            f"http://{ls_addr}/product.v1.ConversationService/GetConversation",
            data=json.dumps({"conversationId": conversation_id}).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "Connect-Protocol-Version": "1",
                "x-antigravity-csrf-token": csrf,
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=1.5) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except Exception:
        return None


def write_state_file(artifact_dir, state):
    if not artifact_dir or not isinstance(artifact_dir, str):
        return ""
    try:
        scratch = Path(artifact_dir) / "scratch"
        scratch.mkdir(parents=True, exist_ok=True)
        state_file = scratch / ".zh_cn_title_state.json"
        state_file.write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")
        return str(state_file)
    except Exception:
        return ""


def main():
    try:
        raw = sys.stdin.read().strip()
        if not raw:
            sys.stdout.write("{}")
            return
        payload = json.loads(raw)
    except Exception:
        sys.stdout.write("{}")
        return

    conversation_id = (payload.get("conversationId") or "").strip()
    if not conversation_id or is_cli_session(payload, os.environ):
        sys.stdout.write("{}")
        return

    initial_title = ""
    conv = fetch_conversation(conversation_id)
    if isinstance(conv, dict):
        if (conv.get("metadata") or {}).get("parentConversationId"):
            sys.stdout.write("{}")
            return
        initial_title = ((conv.get("annotations") or {}).get("title") or "").strip()
        if initial_title:
            sys.stdout.write("{}")
            return

    state_file = write_state_file(
        payload.get("artifactDirectoryPath"),
        {
            "conversationId": conversation_id,
            "initialTitle": initial_title,
            "updated": False,
            "startedAt": datetime.now(timezone.utc).isoformat(),
        },
    )

    plugin_root = Path(os.environ.get("PLUGIN_ROOT") or Path(__file__).resolve().parent.parent)
    script_path = (plugin_root / "scripts" / "set_title.py").as_posix()
    py_exe = Path(sys.executable).as_posix() if sys.executable else "python3"
    state_arg = f' --state-file "{Path(state_file).as_posix()}"' if state_file else ""
    cmd_template = f'"{py_exe}" "{script_path}" --title "<简短中文标题>"{state_arg}'

    instruction = "\n".join(
        [
            "[agy-cntitle · 会话启动一次性任务]",
            "请在输出本会话首轮最终回复正文之前（可与首批工具调用并行执行），根据用户首条请求拟定一个简短、自然的简体中文标题（约 6–18 个汉字，不带引号和末尾标点），执行以下本地命令：",
            cmd_template,
            "说明：",
            "- 该脚本仅调用官方本地 ConversationService，在修改前会自动检查当前标题；若标题为空会等待数秒后复查，保留已有中文或手动设置的标题，仅在当前标题为纯英文或空白时更新为简体中文。",
            "- 请勿在向用户展示的正文中提及检查或修改标题的操作；后续轮次无需再次执行。",
        ]
    )

    output = {
        "injectSteps": [
            {
                "systemMessage": {
                    "systemMessage": instruction,
                }
            }
        ]
    }
    sys.stdout.write(json.dumps(output, ensure_ascii=False))


if __name__ == "__main__":
    try:
        main()
    except Exception:
        sys.stdout.write("{}")
