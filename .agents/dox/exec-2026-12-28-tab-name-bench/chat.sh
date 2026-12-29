#!/bin/sh
# Usage: chat.sh MODEL PROMPTS_JSON > results.jsonl
# Runs each prompt through MODEL with the extension's system prompt and prints
# one JSON line per prompt: model, title, latency (ms) and cost (USD).
set -eu
model=$1
prompts=$2
sys="Name the user's request for a terminal tab. Reply with only a 2-4 word title in the user's language. No quotes, no punctuation, no explanation."
python3 -c 'import json,sys; [print(p) for p in json.load(open(sys.argv[1]))]' "$prompts" |
while IFS= read -r p; do
  pi --mode json --no-session --no-extensions --no-tools --no-context-files \
    --no-skills --thinking off --model "$model" --system-prompt "$sys" "$p" </dev/null \
    2>/dev/null |
    python3 -c '
import json, sys
model = sys.argv[1]
for line in sys.stdin:
    e = json.loads(line)
    if e.get("type") != "turn_end": continue
    m = e["message"]
    text = "".join(c.get("text", "") for c in m["content"] if c["type"] == "text").strip()
    print(json.dumps({"model": model, "title": text, "ms": m.get("durationMs"),
                      "cost": m["usage"]["cost"]["total"], "stop": m["stopReason"]}))
' "$model"
done
