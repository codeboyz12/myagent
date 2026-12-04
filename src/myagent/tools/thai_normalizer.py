"""Strip Thai sentence-final particles and filler words to reduce LLM input tokens.

Removes common Thai particles (คำลงท้าย, คำสร้อย) that add politeness or rhythm
but carry no semantic content. Negation particles (ไม่, ไม่นะ, ไม่ใช่นะ) are
preserved. The original text is kept for display/storage; only the LLM input
is normalized.
"""

from __future__ import annotations

import os
import re

# Sentence-final politeness particles and common filler words.
# Ordered longest-first so the regex engine matches greedily.
_PARTICLES = [
    # Polite sentence enders
    "ครับผม", "นะครับ", "นะคะ", "นะค่ะ", "ด้วยครับ", "ด้วยค่ะ",
    "ครับ", "ค่ะ", "คะ", "นะ", "เนอะ", "เนาะ", "นะเออ", "เออนะ",
    # Filler / rhythm particles
    "ซิ", "ซิน่า", "ล่ะ", "ล่ะกัน", "เล่า", "เถอะ", "เถอะนะ", "เถิด",
    "ด้วย", "หน่อย", "หน่อยนะ", "หน่อยได้ไหม", "สิ", "สิครับ", "สิคะ",
    # Discourse particles
    "อ่ะ", "อ่า", "อ้า", "เอ้า", "เออ", "โอ้", "โอ",
]

# Negation guards — if the particle is immediately preceded by these, keep it.
# "ไม่นะ", "ไม่ครับ" etc. carry actual meaning.
_NEG_PREFIX = re.compile(r"ไม่\s*$")

# Build a single alternation regex anchored to whitespace / end-of-string.
# Matches any particle that follows optional whitespace and either begins the
# string or is preceded by a non-negation context.
_PARTICLE_PATTERN = re.compile(
    r"(?<!\S)(" + "|".join(re.escape(p) for p in _PARTICLES) + r")(?=\s|$)",
    re.UNICODE,
)


def strip_thai_particles(text: str) -> str:
    """Remove sentence-final particles and filler words from Thai text.

    Preserves negations (ไม่นะ, ไม่ครับ) so meaning is not changed.
    Non-Thai text passes through unchanged.
    """
    if not text:
        return text

    result = []
    for segment in text.split("\n"):
        cleaned = _strip_line(segment)
        result.append(cleaned)
    return "\n".join(result)


def _strip_line(line: str) -> str:
    # Iteratively remove particles until stable (handles "นะครับ" → "" in two passes).
    prev = None
    current = line
    while current != prev:
        prev = current
        current = _remove_particles(current)
    return current.strip()


def _remove_particles(text: str) -> str:
    def replacer(m: re.Match) -> str:
        start = m.start()
        preceding = text[:start].rstrip()
        # Preserve if preceded by negation marker
        if _NEG_PREFIX.search(preceding):
            return m.group(0)
        return ""

    return _PARTICLE_PATTERN.sub(replacer, text)


def is_enabled() -> bool:
    """Return True if Thai particle stripping is enabled via env var."""
    return os.getenv("MYAGENT_STRIP_THAI_PARTICLES", "true").lower() not in ("false", "0", "no")
