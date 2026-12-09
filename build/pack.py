#!/usr/bin/env python3
"""
把 data/words.json + web/shell.html + web/app.js 打包成单个自包含 HTML。

用法:
    python build/pack.py --target web  --out web/index.html
    python build/pack.py --target apk  --out android/app/src/main/assets/index.html

两个目标均生成离线页面。APK 额外使用 Android 原生发音。
"""
import argparse
import base64
import hashlib
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)

CSP_COMMON = (
    "default-src 'none'; "
    "style-src 'unsafe-inline'; "
    "img-src data:; "
    "font-src 'none'; "
    "connect-src 'none'; "
    "media-src 'none'; "
    "form-action 'none'; "
    "base-uri 'none'; "
    "object-src 'none'; "
    "worker-src 'none'; "
    "manifest-src 'none'"
)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--target", choices=["web", "apk"], default="web")
    ap.add_argument("--out", required=True)
    ap.add_argument("--data", default=os.path.join(ROOT, "data", "words.json"))
    args = ap.parse_args()

    shell = open(os.path.join(ROOT, "web", "shell.html"), encoding="utf-8").read()
    appjs = open(os.path.join(ROOT, "web", "app.js"), encoding="utf-8").read()
    raw = open(args.data, encoding="utf-8").read()

    # 先校验 JSON 合法，避免把坏数据打进包里
    parsed = json.loads(raw)
    words = parsed.get("words") or []
    if not words or len({w.get("w") for w in words}) != len(words) or any(
        not w.get("w") or not any(sense[1].strip() for sense in w.get("pos", [])) for w in words
    ):
        print("ERROR: expected unique headwords with non-empty definitions", file=sys.stderr)
        return 1

    # </script> 出现在内联 JSON 里会提前闭合脚本块 —— 必须转义
    payload = json.dumps(parsed, ensure_ascii=False, separators=(",", ":"))
    payload = payload.replace("</", "<\\/")
    payload = payload.replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")

    data_script = "window.__WORDS__=" + payload + ";"
    hashes = [base64.b64encode(hashlib.sha256(code.encode("utf-8")).digest()).decode("ascii")
              for code in (data_script, appjs)]
    script_policy = "script-src " + " ".join("'sha256-" + h + "'" for h in hashes)
    out = shell.replace("__CSP__", CSP_COMMON + "; " + script_policy)
    notices = []
    for name, label in (("ECDICT-LICENSE.txt", "ECDICT"), ("WORDNET-LICENSE.txt", "Princeton WordNet 3.0")):
        license_path = os.path.join(ROOT, "data", name)
        if os.path.isfile(license_path):
            with open(license_path, encoding="utf-8") as notice:
                notices.append("<!-- " + label + "\n" + notice.read() + "-->\n")
    if notices:
        out = "<!DOCTYPE html>\n" + "".join(notices) + out.split("\n", 1)[1]
    out = out.replace("/*__DATA__*/", data_script).replace("/*__APP__*/", appjs)

    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with open(args.out, "w", encoding="utf-8", newline="\n") as f:
        f.write(out)

    size = os.path.getsize(args.out)
    print(f"target={args.target} words={len(words)} size={size/1048576:.2f}MB -> {args.out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
