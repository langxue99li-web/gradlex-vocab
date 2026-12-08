#!/usr/bin/env python3
"""
把 data/words.json + web/shell.html + web/app.js 打包成单个自包含 HTML。

用法:
    python build/pack.py --target web  --out web/index.html
    python build/pack.py --target apk  --out android/app/src/main/assets/index.html

两个目标的差别只在 CSP：
  * apk  ：不允许任何网络来源（应用本身也没有 INTERNET 权限）
  * web  ：允许 media-src 指向在线词典音频，供"在线发音"模式使用
"""
import argparse
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)

CSP_COMMON = (
    "default-src 'none'; "
    "script-src 'unsafe-inline'; "
    "style-src 'unsafe-inline'; "
    "img-src data:; "
    "font-src 'none'; "
    "connect-src 'none'; "
    "form-action 'none'; "
    "base-uri 'none'; "
    "object-src 'none'; "
    "worker-src 'none'; "
    "manifest-src 'none'"
)


def csp_for(target: str) -> str:
    if target == "web":
        # 仅放行在线发音的音频源；脚本/样式/连接仍然全部锁死
        return CSP_COMMON + "; media-src https://dict.youdao.com"
    return CSP_COMMON + "; media-src 'none'"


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

    out = shell.replace("__CSP__", csp_for(args.target))
    license_path = os.path.join(os.path.dirname(args.data), "ECDICT-LICENSE.txt")
    if os.path.isfile(license_path):
        with open(license_path, encoding="utf-8") as notice:
            out = "<!DOCTYPE html>\n<!-- ECDICT: https://github.com/skywind3000/ECDICT\n" + notice.read() + "-->\n" + out.split("\n", 1)[1]
    # 运行环境标记：APK 无联网权限，禁掉在线发音入口
    out = out.replace(
        "<script>/*__DATA__*/</script>",
        "<script>window.__NO_NETWORK__=%s;</script>\n<script>/*__DATA__*/</script>"
        % ("true" if args.target == "apk" else "false"),
    )
    out = out.replace("/*__DATA__*/", "window.__WORDS__=" + payload + ";")
    out = out.replace("/*__APP__*/", appjs)

    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as f:
        f.write(out)

    size = os.path.getsize(args.out)
    print(f"target={args.target} words={len(words)} size={size/1048576:.2f}MB -> {args.out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
