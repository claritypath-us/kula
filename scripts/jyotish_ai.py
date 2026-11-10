"""AI-generated Vedic chart commentary ("digital jothishi").

The frontend is static, so commentary is generated at import time and stored
inside each person's `vedic.chart.commentary` field in tree.json.  By default
it calls the local llama.cpp server on the Windows host, but any
OpenAI-compatible chat endpoint can be configured in config.yml.
"""

import json
import urllib.error
import urllib.request
from typing import Any

DEFAULT_URL = "http://127.0.0.1:8080/v1/chat/completions"
DEFAULT_MODEL = "local"
DEFAULT_SYSTEM = (
    "You are a warm, traditional South Indian Vedic astrologer (jothishi) "
    "speaking to a family audience. Interpret the supplied birth chart briefly "
    "and kindly. Mention the lagna, moon rashi/nakshatra, and one or two "
    "notable planetary placements. Avoid frightening predictions. Keep the "
    "reading to 2-3 sentences, in English."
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


def commentary_for_chart(chart: dict[str, Any], config: dict[str, Any]) -> str | None:
    """Return an AI-generated commentary string for a chart, or None if disabled.

    Args:
        chart: The `vedic.chart` dict produced by horoscope.compute_chart.
        config: The loaded site config dict. Looks for
            `vedic.ai_commentary.enabled`, `.url`, `.model`, `.system_prompt`.

    Returns:
        A plain-text commentary string, or None when AI commentary is disabled.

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
                "Please give a brief, family-friendly Vedic reading for this "
                "birth chart:\n\n" + _chart_summary(chart)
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

    return content.strip() if content else None
