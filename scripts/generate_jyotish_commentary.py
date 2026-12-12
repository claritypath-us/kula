#!/usr/bin/env python3
"""Generate AI commentary for every pre-computed jatakam in a tree.json file.

Uses the local llama.cpp OpenAI-compatible chat endpoint at
http://127.0.0.1:8080/v1 by default.  Run this after the importer has written
tree.json and while llama.cpp is running on the Windows host.

Examples:
    .venv/bin/python scripts/generate_jyotish_commentary.py
    .venv/bin/python scripts/generate_jyotish_commentary.py --tree ~/.kula/trees/peru/tree.json --dry-run --pid B002
    .venv/bin/python scripts/generate_jyotish_commentary.py --limit 3 --output /tmp/with_commentary.json

Be selective (AI is opt-in per person, never run implicitly):
    .venv/bin/python scripts/generate_jyotish_commentary.py --tree ~/.kula/trees/peru/tree.json --pid B002
    .venv/bin/python scripts/generate_jyotish_commentary.py --only-missing --limit 5

Each generated reading is stamped in ``chart["commentary_meta"]`` (source, model,
date) so the site can label it as AI-assisted. A reading you write yourself in
``chart["commentary"]`` without that stamp is shown unlabelled.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))
import jyotish_ai  # noqa: E402

DEFAULT_URL = "http://127.0.0.1:8080/v1/chat/completions"
DEFAULT_MODEL = "local"

SYSTEM_PROMPT = jyotish_ai.DEFAULT_SYSTEM

USER_TEMPLATE = """Here is a sidereal birth chart computed with Lahiri ayanamsha:

{chart_summary}

Act as a digital jothishi and give a concise reading. Cover, in order:

1. **Lagna and overall temperament** — what the ascendant suggests about personality.
2. **Moon (manas/emotions)** — the emotional nature from moon rashi and nakshatra.
3. **Key planets and combinations** — 2-3 notable placements, including any retrograde planets, and what they hint at.
4. **Life themes** — one short paragraph on relationships, work/calling, or spiritual inclinations shown by the chart.

Respond ONLY with a JSON object like:
{{"commentary": "<your reading here>", "traits": ["Short trait 1", "Short trait 2", "Short trait 3"]}}

Keep the commentary to about 150-250 words and the traits to 3-5 short phrases (2-4 words each)."""


def load_tree(path: str) -> dict[str, Any]:
    with open(path, "r", encoding="utf-8") as fh:
        return json.load(fh)


def save_tree(path: str, tree: dict[str, Any]) -> None:
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(tree, fh, indent=2, ensure_ascii=False)
        fh.write("\n")


def chart_summary(chart: dict[str, Any]) -> str:
    lines = [
        f"Lagna: {chart.get('lagna')} at {chart.get('lagna_deg', 0):.2f}°",
        (
            f"Moon: {chart.get('moon', {}).get('rashi')} rashi, "
            f"{chart.get('moon', {}).get('nakshatra')} nakshatra, "
            f"pada {chart.get('moon', {}).get('pada')}"
        ),
        "Planets:",
    ]
    for code, planet in (chart.get("planets") or {}).items():
        retro = " retrograde" if planet.get("retro") else ""
        lines.append(
            f"  {planet.get('name', code)} — {planet.get('rasi')} "
            f"{planet.get('deg', 0):.2f}°, {planet.get('nakshatra')} "
            f"pada {planet.get('pada')}{retro}"
        )
    return "\n".join(lines)


def ask_llm(
    chart: dict[str, Any],
    url: str,
    model: str,
    system: str,
    temperature: float,
    max_tokens: int,
) -> str:
    messages = [
        {"role": "system", "content": system},
        {"role": "user", "content": USER_TEMPLATE.format(chart_summary=chart_summary(chart))},
    ]
    payload = {
        "model": model,
        "messages": messages,
        "temperature": temperature,
        "max_tokens": max_tokens,
    }
    data = json.dumps(payload).encode("utf-8")
    request = urllib.request.Request(
        url,
        data=data,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=120) as response:
            result = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")[:600]
        raise RuntimeError(f"LLM endpoint returned {exc.code}: {body}") from exc
    except Exception as exc:
        raise RuntimeError(f"Could not reach LLM endpoint at {url}: {exc}") from exc

    try:
        content = result["choices"][0]["message"]["content"]
    except (KeyError, IndexError, TypeError) as exc:
        raise RuntimeError(f"Unexpected LLM response shape: {result}") from exc
    return jyotish_ai.parse_commentary_response(content or "")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Add AI jothishi commentary to tree.json jatakams using a local LLM."
    )
    parser.add_argument(
        "--tree",
        required=True,
        help="Path to tree.json, for example ~/.kula/trees/peru/tree.json.",
    )
    parser.add_argument(
        "--output",
        default=None,
        help="Output path. Defaults to the input tree path (a .bak backup is made).",
    )
    parser.add_argument(
        "--url",
        default=DEFAULT_URL,
        help="OpenAI-compatible chat completions endpoint.",
    )
    parser.add_argument("--model", default=DEFAULT_MODEL, help="Model name to send.")
    parser.add_argument(
        "--temperature", type=float, default=0.7, help="Sampling temperature."
    )
    parser.add_argument(
        "--max-tokens", type=int, default=700, help="Maximum tokens per commentary."
    )
    parser.add_argument(
        "--system-prompt", default=SYSTEM_PROMPT, help="Override the system prompt."
    )
    parser.add_argument(
        "--limit", type=int, default=None, help="Only generate N commentaries."
    )
    parser.add_argument(
        "--pid",
        action="append",
        default=None,
        help="Only generate commentary for this person ID (repeat for several).",
    )
    parser.add_argument(
        "--only-missing",
        action="store_true",
        help="Skip people who already have commentary (keeps hand-edited readings).",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Print the prompt and the first response without writing any file.",
    )
    parser.add_argument(
        "--delay",
        type=float,
        default=0.0,
        help="Seconds to wait between requests (useful for slower local models).",
    )
    args = parser.parse_args(argv)

    tree = load_tree(args.tree)
    people = tree.get("people", [])

    targets: list[tuple[str, dict[str, Any], dict[str, Any]]] = []
    for person in people:
        chart = (person.get("vedic") or {}).get("chart")
        if not chart:
            continue
        if args.pid and person.get("id") not in args.pid:
            continue
        if args.only_missing and chart.get("commentary"):
            continue
        targets.append((person.get("id", "?"), person, chart))
        if args.limit and len(targets) >= args.limit:
            break

    if not targets:
        print("No charts found to annotate.")
        return 1

    print(f"Found {len(targets)} chart(s) to annotate. Endpoint: {args.url}")

    if args.dry_run:
        pid, person, chart = targets[0]
        print(f"\n--- Dry run for {pid}: {person.get('name', {}).get('display', '')} ---")
        print("\nSYSTEM PROMPT:\n", args.system_prompt)
        print("\nUSER PROMPT:\n", USER_TEMPLATE.format(chart_summary=chart_summary(chart)))
        print("\nWaiting for LLM response...")
        result = ask_llm(
            chart,
            args.url,
            args.model,
            args.system_prompt,
            args.temperature,
            args.max_tokens,
        )
        print("\nCOMMENTARY:\n", result.get("commentary"))
        print("\nTRAITS:\n", result.get("traits", []))
        return 0

    updated = 0
    errors: list[str] = []
    for idx, (pid, person, chart) in enumerate(targets, 1):
        name = person.get("name", {}).get("display", pid)
        print(f"[{idx}/{len(targets)}] {pid} {name} ... ", end="", flush=True)
        try:
            result = ask_llm(
                chart,
                args.url,
                args.model,
                args.system_prompt,
                args.temperature,
                args.max_tokens,
            )
            chart["commentary"] = result["commentary"]
            chart["commentary_meta"] = {
                "source": "ai",
                "model": args.model,
                "generated": dt.date.today().isoformat(),
            }
            if result.get("traits"):
                chart["traits"] = result["traits"]
            updated += 1
            print("ok")
        except Exception as exc:
            errors.append(f"{pid}: {exc}")
            print(f"ERROR: {exc}")
        if args.delay and idx < len(targets):
            time.sleep(args.delay)

    out_path = args.output or args.tree
    if out_path == args.tree:
        backup = args.tree + ".bak"
        save_tree(backup, load_tree(args.tree))
        print(f"Wrote backup to {backup}")

    save_tree(out_path, tree)
    print(f"Wrote updated tree to {out_path} ({updated}/{len(targets)} commentaries added).")

    if errors:
        print("\nErrors:")
        for err in errors:
            print(f"  - {err}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
