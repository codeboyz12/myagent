"""Normalize and strip Thai text to reduce LLM input tokens.

Pipeline (applied in order):
  1. Zero-width character removal  — ZWSP/ZWJ/ZWNJ add tokens without meaning
  2. Unicode NFC normalization      — collapses decomposed combining chars
  3. Repeated character reduction   — มากกกก → มาก, 555555 → 55
  4. Particle / filler stripping    — ครับ, ค่ะ, นะ, หน่อย, etc.
  5. Whitespace cleanup             — collapses runs of spaces/tabs

Original text is preserved for display and storage; only the LLM input is
normalized. Negation particles (ไม่นะ, ไม่ครับ) are guarded and kept.
"""

from __future__ import annotations

import os
import re
import unicodedata

# ---------------------------------------------------------------------------
# Zero-width characters
# ---------------------------------------------------------------------------
_ZERO_WIDTH = re.compile(
    r"[\u200b\u200c\u200d\u200e\u200f\ufeff\u00ad]",
    re.UNICODE,
)

# ---------------------------------------------------------------------------
# Repeated character reduction
# Thai: collapse 3+ identical consonants/vowels to 2 (keeps emphasis readable).
# ASCII digits / laughs (555): collapse 3+ to 2.
# ASCII letters: collapse 3+ to 2.
# ---------------------------------------------------------------------------
_REPEAT_THAI = re.compile(r"([\u0e00-\u0e7f])\1{2,}", re.UNICODE)
_REPEAT_ASCII = re.compile(r"([a-zA-Z0-9])\1{2,}")

# ---------------------------------------------------------------------------
# Sentence-final politeness particles and filler words (คำลงท้าย / คำสร้อย).
# Ordered longest-first so the regex engine matches greedily.
# ---------------------------------------------------------------------------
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

# Negation guard — if immediately preceded by ไม่, keep the particle.
_NEG_PREFIX = re.compile(r"ไม่\s*$")

_PARTICLE_PATTERN = re.compile(
    r"(?<!\S)(" + "|".join(re.escape(p) for p in _PARTICLES) + r")(?=\s|$)",
    re.UNICODE,
)

# Multiple spaces / tabs → single space
_MULTI_SPACE = re.compile(r"[ \t]{2,}")


# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------

def normalize(text: str) -> str:
    """Full normalization pipeline. Returns cleaned text ready for the LLM."""
    if not text:
        return text
    text = _remove_zero_width(text)
    text = unicodedata.normalize("NFC", text)
    text = _reduce_repeats(text)
    text = "\n".join(_strip_line(line) for line in text.split("\n"))
    text = _MULTI_SPACE.sub(" ", text)
    return text.strip()


def is_enabled() -> bool:
    """Return True if normalization is enabled (default on)."""
    return os.getenv("MYAGENT_STRIP_THAI_PARTICLES", "true").lower() not in ("false", "0", "no")


# ---------------------------------------------------------------------------
# Internal helpers
# ---------------------------------------------------------------------------

def _remove_zero_width(text: str) -> str:
    return _ZERO_WIDTH.sub("", text)


def _reduce_repeats(text: str) -> str:
    text = _REPEAT_THAI.sub(r"\1\1", text)
    text = _REPEAT_ASCII.sub(r"\1\1", text)
    return text


def _strip_line(line: str) -> str:
    prev = None
    current = line
    while current != prev:
        prev = current
        current = _remove_particles(current)
    return current.strip()


def _remove_particles(text: str) -> str:
    def replacer(m: re.Match) -> str:
        preceding = text[: m.start()].rstrip()
        if _NEG_PREFIX.search(preceding):
            return m.group(0)
        return ""

    return _PARTICLE_PATTERN.sub(replacer, text)
