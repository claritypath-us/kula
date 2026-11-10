"""AI-generated Vedic chart commentary ("digital jothishi").

The frontend is static, so commentary is generated at import time and stored
inside each person's `vedic.chart.commentary` field in tree.json.  By default
it calls the local llama.cpp server on the Windows host, but any
OpenAI-compatible chat endpoint can be configured in config.yml.
"""

import json
import re
import urllib.error
import urllib.request
from typing import Any

DEFAULT_URL = "http://127.0.0.1:8080/v1/chat/completions"
DEFAULT_MODEL = "local"
DEFAULT_SYSTEM = (
    "You are a warm, traditional South Indian Vedic astrologer (jothishi) "
    "speaking to a modern Tamil family. Interpret the supplied birth chart using "
    "both quantitative facts (lagna degree, planetary positions by rashi/nakshatra/degree, "
    "retrogression) and qualitative insight (temperament, strengths, relationships, "
    "career leanings, spiritual notes). Be specific about what the chart actually shows, "
    "but keep the language accessible. Do not invent facts that are not in the chart. "
    "Avoid frightening or fatalistic language; frame challenges as areas for awareness. "
    "Do not give medical, legal, or financial advice.\n\n"
    "Respond ONLY with a JSON object in this exact shape:\n"
    '{"commentary": "<2-3 sentence family-friendly reading>", '
    '"traits": ["<short trait 1>", "<short trait 2>", "<short trait 3>"]}\n'
    "The traits array should contain 3-5 short phrases (2-4 words each) that capture "
    "the most vivid qualities shown by the chart. Do not wrap the JSON in markdown."
)


class CommentaryError(Exception):
    """Raised when the AI endpoint cannot produce commentary."""


def _chart_summary(chart: dict[str, Any]) -> str:
    """Turn a chart dict into a short plain-text summary for the prompt."""
    lines = [
        f"Lagna (ascendant): {chart.get('lagna')} at {chart.get('lagna_deg', 0):.2f}°",
        (
            f"Moon rashi: {chart.get('moon', {}).get('rashi')}, "
            f"nakshatra: {chart.get('moon', {}).get('nakshatra')}, "
            f"pada: {chart.get('moon', {}).get('pada')}"
        ),
        "Planets:",
    ]
    for code, planet in (chart.get("planets") or {}).items():
        retro = " retrograde" if planet.get("retro") else ""
        lines.append(
            f"  {planet.get('name', code)} in {planet.get('rasi')} "
            f"{planet.get('deg', 0):.2f}° ({planet.get('nakshatra')} "
            f"pada {planet.get('pada')}){retro}"
        )
    return "\n".join(lines)


def commentary_for_chart(chart: dict[str, Any], config: dict[str, Any]) -> dict[str, Any] | None:
    """Return AI-generated commentary + traits for a chart, or None if disabled.

    Args:
        chart: The `vedic.chart` dict produced by horoscope.compute_chart.
        config: The loaded site config dict. Looks for
            `vedic.ai_commentary.enabled`, `.url`, `.model`, `.system_prompt`.

    Returns:
        A dict with `commentary` (str) and `traits` (list of str), or None when
        AI commentary is disabled.

    Raises:
        CommentaryError: if the request fails or the response is unusable.
    """
    ai_cfg = ((config.get("vedic") or {}).get("ai_commentary")) or {}
    if not ai_cfg.get("enabled"):
        return None

    url = ai_cfg.get("url") or DEFAULT_URL
    model = ai_cfg.get("model") or DEFAULT_MODEL
    system = ai_cfg.get("system_prompt") or DEFAULT_SYSTEM

    messages = [
        {"role": "system", "content": system},
        {
            "role": "user",
            "content": (
                "Provide a JSON reading for this birth chart. "
                "Do not include markdown fences or explanation outside the JSON.\n\n"
                + _chart_summary(chart)
            ),
        },
    ]

    payload = {
        "model": model,
        "messages": messages,
        "temperature": float(ai_cfg.get("temperature", 0.7)),
        "max_tokens": int(ai_cfg.get("max_tokens", 220)),
    }

    data = json.dumps(payload).encode("utf-8")
    request = urllib.request.Request(
        url,
        data=data,
        headers={"Content-Type": "application/json"},
        method="POST",
    )

    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            result = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")[:500]
        raise CommentaryError(f"AI endpoint returned {exc.code}: {body}") from exc
    except Exception as exc:
        raise CommentaryError(f"AI endpoint request failed: {exc}") from exc

    try:
        content = result["choices"][0]["message"]["content"]
    except (KeyError, IndexError, TypeError) as exc:
        raise CommentaryError(f"Unexpected AI response shape: {result}") from exc

    if not content:
        return None

    return parse_commentary_response(content.strip())


def parse_commentary_response(content: str) -> dict[str, Any]:
    """Parse a model response into {commentary, traits}.

    Accepts a raw JSON object or JSON inside markdown fences. Falls back to
    treating the whole response as the commentary with an empty traits list.
    """
    # Strip markdown fences if present.
    cleaned = content.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", cleaned, flags=re.IGNORECASE).strip()

    # Extract the first JSON object if the model added extra text.
    match = re.search(r"\{.*\}", cleaned, re.DOTALL)
    if match:
        try:
            parsed = json.loads(match.group(0))
            if isinstance(parsed, dict):
                commentary = str(parsed.get("commentary") or "").strip()
                traits = parsed.get("traits") or []
                if commentary:
                    return {
                        "commentary": commentary,
                        "traits": [str(t).strip() for t in traits if str(t).strip()][:8],
                    }
        except json.JSONDecodeError:
            pass

    # Fallback: treat the entire response as plain commentary.
    return {"commentary": cleaned, "traits": []}
