"""Live check of every external service Recapsom depends on.

Runs on GitHub Actions. Public logs show only pass or fail per service;
details and the sample voiceover go privately to Telegram.
"""

from __future__ import annotations

import asyncio
import base64
import json
import os
import secrets
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
from pathlib import Path
from typing import Callable

WORK_DIR = Path(tempfile.mkdtemp(prefix="check-"))
SAMPLE_TEXT = (
    "He thought the money would change everything. "
    "But what he didn't know was that the real price had already been paid."
)


USER_AGENT = "recapsom/0.1 (+https://github.com/malvisanochie1/recapsom)"


def error_status(error: urllib.error.HTTPError) -> str:
    """Pull the provider's short status code out of an error body, never the message text."""
    try:
        body = json.loads(error.read() or b"{}")
    except ValueError:
        return ""
    if isinstance(body, dict) and isinstance(body.get("code"), str):
        return body["code"]
    detail = body.get("error", {}) if isinstance(body, dict) else {}
    if isinstance(detail, dict):
        return str(detail.get("status") or detail.get("code") or detail.get("type") or "")
    return ""


class CheckError(Exception):
    """A service check failed with a short, log-safe reason."""


def env(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        raise CheckError(f"{name} is missing")
    return value


def http_json(url: str, *, data: bytes | None = None, headers: dict[str, str] | None = None,
              method: str | None = None, timeout: int = 60) -> dict:
    request = urllib.request.Request(
        url, data=data, headers={"User-Agent": USER_AGENT, **(headers or {})}, method=method
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return json.loads(response.read() or b"{}")
    except urllib.error.HTTPError as error:
        raise CheckError(f"HTTP {error.code} {error_status(error)}".strip()) from None
    except urllib.error.URLError as error:
        raise CheckError(f"network error: {error.reason}") from None


def multipart(fields: dict[str, str], file_field: str, file_path: Path, mime: str) -> tuple[bytes, str]:
    boundary = secrets.token_hex(16)
    parts: list[bytes] = []
    for key, value in fields.items():
        parts.append(
            f'--{boundary}\r\nContent-Disposition: form-data; name="{key}"\r\n\r\n{value}\r\n'.encode()
        )
    parts.append(
        f'--{boundary}\r\nContent-Disposition: form-data; name="{file_field}"; '
        f'filename="{file_path.name}"\r\nContent-Type: {mime}\r\n\r\n'.encode()
    )
    parts.append(file_path.read_bytes())
    parts.append(f"\r\n--{boundary}--\r\n".encode())
    return b"".join(parts), f"multipart/form-data; boundary={boundary}"


# Voice -----------------------------------------------------------------------

VOICE = "en-US-AndrewMultilingualNeural"
VOICE_FILE = WORK_DIR / "sample.mp3"


def check_voice() -> str:
    import edge_tts  # installed by the workflow

    async def speak() -> None:
        await edge_tts.Communicate(SAMPLE_TEXT, VOICE, rate="-5%").save(str(VOICE_FILE))

    try:
        asyncio.run(speak())
    except Exception as error:  # the library raises several unrelated types
        raise CheckError(f"Microsoft voice refused: {type(error).__name__}") from None
    if not VOICE_FILE.exists() or VOICE_FILE.stat().st_size < 5_000:
        raise CheckError("voice file came back empty")
    return f"{VOICE_FILE.stat().st_size // 1024} KB of speech generated from GitHub"


# Groq ------------------------------------------------------------------------

def check_groq() -> str:
    key = env("GROQ_API_KEY")
    auth = {"Authorization": f"Bearer {key}"}
    models = [m["id"] for m in http_json("https://api.groq.com/openai/v1/models", headers=auth)["data"]]

    whisper = next((m for m in models if m == "whisper-large-v3-turbo"), None) or next(
        (m for m in models if m.startswith("whisper")), None
    )
    if not whisper:
        raise CheckError("no Whisper model available")
    if not VOICE_FILE.exists():
        raise CheckError("no audio to transcribe (voice check failed)")
    body, content_type = multipart({"model": whisper, "response_format": "json"}, "file", VOICE_FILE, "audio/mpeg")
    transcript = http_json(
        "https://api.groq.com/openai/v1/audio/transcriptions",
        data=body,
        headers={**auth, "Content-Type": content_type},
        timeout=120,
    ).get("text", "")
    if "money" not in transcript.lower():
        raise CheckError("transcription came back wrong")

    preferred = ["llama-3.3-70b-versatile", "openai/gpt-oss-120b", "llama-3.1-8b-instant"]
    writer = next((m for m in preferred if m in models), None)
    if not writer:
        raise CheckError("no script-writing model available")
    reply = http_json(
        "https://api.groq.com/openai/v1/chat/completions",
        data=json.dumps({
            "model": writer,
            "max_tokens": 300,
            "messages": [{"role": "user", "content": "Reply with the single word: ready"}],
        }).encode(),
        headers={**auth, "Content-Type": "application/json"},
    )
    if not (reply["choices"][0]["message"].get("content") or "").strip():
        raise CheckError(f"{writer} returned an empty reply")
    return f"transcribed with {whisper}; script model {writer}"


# Gemini ----------------------------------------------------------------------

FRAME_FILE = WORK_DIR / "frame.jpg"


def make_test_frame() -> None:
    subprocess.run(
        ["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i",
         "testsrc2=size=640x360:duration=1", "-frames:v", "1", str(FRAME_FILE)],
        check=True,
    )


def pick_gemini_model(key: str) -> str:
    listing = http_json(f"https://generativelanguage.googleapis.com/v1beta/models?key={key}&pageSize=200")
    names = [
        m["name"].removeprefix("models/")
        for m in listing.get("models", [])
        if "generateContent" in m.get("supportedGenerationMethods", [])
    ]
    lite = sorted(
        (n for n in names if "flash-lite" in n and "preview" not in n and "exp" not in n),
        reverse=True,
    )
    if not lite:
        raise CheckError("no Flash-Lite model available")
    return lite[0]


def check_gemini() -> str:
    key = env("GEMINI_API_KEY")
    model = pick_gemini_model(key)
    make_test_frame()
    payload = {
        "contents": [{
            "parts": [
                {"text": "Describe this image in one short sentence."},
                {"inline_data": {"mime_type": "image/jpeg",
                                 "data": base64.b64encode(FRAME_FILE.read_bytes()).decode()}},
            ]
        }]
    }
    try:
        result = http_json(
            f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
            data=json.dumps(payload).encode(),
            headers={"Content-Type": "application/json", "x-goog-api-key": key},
        )
    except CheckError as error:
        raise CheckError(f"{model}: {error}") from None
    try:
        text = result["candidates"][0]["content"]["parts"][0]["text"].strip()
    except (KeyError, IndexError):
        raise CheckError("vision reply was empty") from None
    return f"{model} saw the test frame: \"{text[:120]}\""


# Backblaze -------------------------------------------------------------------

def check_backblaze() -> str:
    key_id, app_key = env("B2_KEY_ID"), env("B2_APP_KEY")
    print(f"  B2 key shape: id {len(key_id)} chars starting {key_id[:2]!r}, "
          f"ending {key_id[-4:]!r}, key {len(app_key)} chars starting {app_key[:1]!r}, "
          f"inner spaces: {any(c.isspace() for c in key_id + app_key)}")
    basic = base64.b64encode(f"{key_id}:{app_key}".encode()).decode()
    auth = http_json(
        "https://api.backblazeb2.com/b2api/v3/b2_authorize_account",
        headers={"Authorization": f"Basic {basic}"},
    )
    token = auth["authorizationToken"]
    storage = auth["apiInfo"]["storageApi"]
    api_url = storage["apiUrl"]
    allowed = storage.get("allowed", {})
    buckets = allowed.get("buckets") or []

    if not buckets:
        listing = http_json(
            f"{api_url}/b2api/v3/b2_list_buckets",
            data=json.dumps({"accountId": auth["accountId"]}).encode(),
            headers={"Authorization": token, "Content-Type": "application/json"},
            method="POST",
        )
        buckets = [{"id": b["bucketId"], "name": b["bucketName"]} for b in listing.get("buckets", [])]
    if not buckets:
        raise CheckError("key works but there is no bucket to store videos in")

    wanted = env("B2_BUCKET_NAME")
    bucket = next((b for b in buckets if b.get("name") == wanted), None)
    if bucket is None:
        raise CheckError(f"key cannot reach bucket \"{wanted}\"")
    if len(buckets) > 1:
        raise CheckError("key reaches more than one bucket; limit it to the Recapsom bucket")

    upload = http_json(
        f"{api_url}/b2api/v3/b2_get_upload_url",
        data=json.dumps({"bucketId": bucket["id"]}).encode(),
        headers={"Authorization": token, "Content-Type": "application/json"},
        method="POST",
    )
    file_name = f"recapsom-check/{secrets.token_hex(8)}.txt"
    content = b"recapsom service check"
    import hashlib

    stored = http_json(
        upload["uploadUrl"],
        data=content,
        headers={
            "Authorization": upload["authorizationToken"],
            "X-Bz-File-Name": file_name,
            "Content-Type": "text/plain",
            "X-Bz-Content-Sha1": hashlib.sha1(content).hexdigest(),
        },
        method="POST",
    )
    http_json(
        f"{api_url}/b2api/v3/b2_delete_file_version",
        data=json.dumps({"fileName": file_name, "fileId": stored["fileId"]}).encode(),
        headers={"Authorization": token, "Content-Type": "application/json"},
        method="POST",
    )
    return f"wrote and deleted a test file in bucket \"{bucket.get('name')}\""


# Telegram --------------------------------------------------------------------

def telegram(method: str, **fields: str) -> dict:
    token = env("TELEGRAM_BOT_TOKEN")
    return http_json(
        f"https://api.telegram.org/bot{token}/{method}",
        data=json.dumps(fields).encode(),
        headers={"Content-Type": "application/json"},
    )


def send_voice_sample(chat_id: str) -> None:
    token = env("TELEGRAM_BOT_TOKEN")
    body, content_type = multipart(
        {"chat_id": chat_id, "title": "Recapsom voice check", "performer": "Andrew"},
        "audio", VOICE_FILE, "audio/mpeg",
    )
    http_json(
        f"https://api.telegram.org/bot{token}/sendAudio",
        data=body, headers={"Content-Type": content_type}, timeout=120,
    )


# Runner ----------------------------------------------------------------------

CHECKS: list[tuple[str, Callable[[], str]]] = [
    ("Microsoft voice (SayIt engine)", check_voice),
    ("Groq (Whisper + script)", check_groq),
    ("Gemini vision", check_gemini),
    ("Backblaze B2", check_backblaze),
]


def main() -> int:
    results: list[tuple[str, bool, str]] = []
    for name, check in CHECKS:
        try:
            results.append((name, True, check()))
        except CheckError as error:
            results.append((name, False, str(error)))
        except Exception as error:
            results.append((name, False, f"unexpected {type(error).__name__}"))
        ok, detail = results[-1][1], results[-1][2]
        print(f"{name}: pass" if ok else f"{name}: FAIL ({detail})")

    lines = ["Recapsom service check", ""]
    lines += [f"{'✅' if ok else '❌'} {name}\n   {detail}" for name, ok, detail in results]
    report = "\n".join(lines)

    telegram_ok = True
    try:
        chat_id = env("TELEGRAM_CHAT_ID")
        telegram("sendMessage", chat_id=chat_id, text=report)
        if VOICE_FILE.exists():
            send_voice_sample(chat_id)
    except CheckError as error:
        telegram_ok = False
        print(f"Telegram: FAIL ({error})")
    else:
        print("Telegram: pass")

    return 0 if telegram_ok and all(ok for _, ok, _ in results) else 1


if __name__ == "__main__":
    sys.exit(main())
