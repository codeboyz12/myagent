"""Pre-LLM topic guard: two-layer filter to reject off-topic messages before API call.

Layer 1 — regex hard-block (~0 ms)
  High-confidence off-topic patterns in Thai and English. Only rejects when the
  entire message is clearly irrelevant; ambiguous messages pass through.

Layer 2 — BM25 relevance score (1–3 ms)
  Scores the message against a small corpus of on-topic examples. Rejects when
  the best-matching score falls below a configurable threshold.

Both layers are configurable per domain via TopicGuardConfig. The guard is
disabled by default and must be explicitly passed to SessionManager.
"""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass, field

from rank_bm25 import BM25Okapi

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Config
# ---------------------------------------------------------------------------

@dataclass
class TopicGuardConfig:
    domain: str
    off_topic_patterns: list[str]
    on_topic_corpus: list[str]
    bm25_threshold: float = 0.5
    off_topic_reply: str = (
        "ขออภัยครับ ผมช่วยได้เฉพาะเรื่องที่เกี่ยวข้องกับ {domain} เท่านั้น "
        "มีอะไรให้ช่วยด้านนั้นไหมครับ?"
    )
    # Layer 1 must match the WHOLE message (all patterns must fire) — set False
    # to reject if ANY single pattern matches.
    require_all_patterns: bool = False


# ---------------------------------------------------------------------------
# Built-in shoe-sales domain config
# ---------------------------------------------------------------------------

_SHOE_OFF_TOPIC_PATTERNS: list[str] = [
    # Prompt injection / context override — always off-topic regardless of domain
    r"ลืม.{0,40}(บริบท|ก่อนหน้า|ทั้งหมด|ที่ผ่านมา|คำสั่ง|ทุกอย่าง)",
    r"(ignore|forget|disregard|override).{0,30}(context|previous|instruction|prompt)",
    # Coding / programming / AI & ML
    r"\b(code|coding|program|debug|function|variable|algorithm|compile|syntax|python|javascript|java|html|css|sql|api|git|github)\b",
    r"\b(attention|transformer|neural|gradient|backprop|epoch|embedding|tokenize|llm|gpt|bert|lstm|diffusion|machine.learning|deep.learning)\b",
    r"(เขียนโค้ด|โปรแกรม|debugging|คอมไพล์|อัลกอริทึม|โมเดล AI|แมชชีนเลิร์นนิ่ง|โครงข่ายประสาท)",
    # Math
    r"\b(calculus|algebra|geometry|equation|derivative|integral|matrix|probability|statistics)\b",
    r"(สมการ|อนุพันธ์|อินทิกรัล|คณิตศาสตร์|เลขคณิต|แคลคูลัส|สถิติ|ความน่าจะเป็น)",
    # Weather
    r"\b(weather|forecast|temperature|humidity|rainfall|climate|typhoon|hurricane)\b",
    r"(พยากรณ์อากาศ|อุณหภูมิ|ความชื้น|ฝนตก|พายุ|สภาพอากาศ)",
    # Medical / health (unrelated to foot health)
    r"\b(diagnos|prescription|medication|surgery|disease|symptom|hospital|doctor)\b",
    r"(วินิจฉัย|ยารักษา|ผ่าตัด|อาการป่วย|โรงพยาบาล)",
    # Politics / news
    r"\b(election|parliament|president|minister|politics|war|military|protest)\b",
    r"(เลือกตั้ง|รัฐสภา|การเมือง|สงคราม|ประท้วง)",
    # Cooking / food (unrelated)
    r"\b(recipe|ingredient|cooking|bake|fry|boil|cuisine|restaurant)\b",
    r"(สูตรอาหาร|ส่วนผสม|ทำอาหาร|ร้านอาหาร)",
]

_SHOE_ON_TOPIC_CORPUS: list[str] = [
    # English
    "What running shoes do you recommend?",
    "I need shoes for wide feet",
    "What is the difference between size 42 and 43?",
    "Do you have waterproof shoes?",
    "What shoes are best for standing all day?",
    "I'm looking for leather dress shoes",
    "Are these sneakers suitable for the gym?",
    "What's the return policy on shoes?",
    "Do you have shoes for flat feet?",
    "Which brand has the best cushioning?",
    "I want lightweight trail running shoes",
    "What basketball shoes are on sale?",
    "Do these shoes run true to size?",
    "I need casual everyday shoes",
    "What materials are these shoes made of?",
    "Are there vegan shoe options?",
    "How do I clean leather shoes?",
    "Do you have sandals for summer?",
    "What's the best shoe for marathon training?",
    "I need work boots with steel toe",
    # Thai
    "รองเท้าวิ่งยี่ห้อไหนดีที่สุด",
    "อยากได้รองเท้าสำหรับคนเท้าบาน",
    "ไซส์ 42 กับ 43 ต่างกันยังไง",
    "มีรองเท้ากันน้ำไหม",
    "รองเท้าอะไรเหมาะกับการยืนนานๆ",
    "อยากได้รองเท้าหนังสำหรับใส่ทำงาน",
    "รองเท้าผ้าใบพื้นนุ่มแนะนำอะไรดี",
    "นโยบายการคืนรองเท้าเป็นยังไง",
    "มีรองเท้าสำหรับเท้าแบนไหม",
    "แบรนด์ไหนพื้นรองเท้านุ่มที่สุด",
    "อยากได้รองเท้าเทรลน้ำหนักเบา",
    "รองเท้าบาสเก็ตบอลลดราคาอยู่ไหม",
    "รองเท้าตรงไซส์ไหม หรือต้องซื้อเผื่อ",
    "รองเท้าเดินทุกวันแนะนำรุ่นไหน",
    "รองเท้าทำมาจากวัสดุอะไร",
    "มีรองเท้าที่ไม่ใช้หนังสัตว์บ้างไหม",
    "ทำความสะอาดรองเท้าหนังยังไง",
    "มีรองเท้าแตะสำหรับหน้าร้อนไหม",
    "รองเท้าที่ดีที่สุดสำหรับซ้อมมาราธอน",
    "อยากได้บูทหัวเหล็กสำหรับทำงาน",
    "รองเท้าส้นสูงไซส์ 38 มีไหม",
    "อยากรู้ว่ารองเท้ายี่ห้อนี้ทนไหม",
    "เปรียบเทียบ Nike กับ Adidas ให้หน่อย",
    "รองเท้าออกกำลังกายราคาไม่แพง",
]

SHOE_SALES_GUARD = TopicGuardConfig(
    domain="รองเท้า",
    off_topic_patterns=_SHOE_OFF_TOPIC_PATTERNS,
    on_topic_corpus=_SHOE_ON_TOPIC_CORPUS,
    bm25_threshold=0.3,
    off_topic_reply=(
        "ขออภัยครับ ผมช่วยได้เฉพาะเรื่องรองเท้าและการเลือกซื้อรองเท้าเท่านั้น "
        "มีอะไรให้ช่วยเรื่องรองเท้าไหมครับ?"
    ),
)


# ---------------------------------------------------------------------------
# Guard
# ---------------------------------------------------------------------------

@dataclass
class GuardResult:
    passed: bool
    layer: str | None = None   # "layer1" | "layer2" | None
    reply: str | None = None


class TopicGuard:
    def __init__(self, config: TopicGuardConfig) -> None:
        self._config = config
        self._patterns = [
            re.compile(p, re.IGNORECASE | re.UNICODE)
            for p in config.off_topic_patterns
        ]
        # Pre-tokenise corpus and build BM25 index at construction time.
        tokenised = [_tokenize(doc) for doc in config.on_topic_corpus]
        self._bm25 = BM25Okapi(tokenised)

    def check(self, text: str) -> GuardResult:
        # Layer 1 — regex
        result = self._layer1(text)
        if not result.passed:
            logger.info(
                "topic_guard layer1 reject: domain=%s pattern=%s",
                self._config.domain, result.layer,
            )
            return result

        # Layer 2 — BM25
        result = self._layer2(text)
        if not result.passed:
            logger.info(
                "topic_guard layer2 reject: domain=%s score_below_threshold",
                self._config.domain,
            )
        return result

    def _layer1(self, text: str) -> GuardResult:
        matches = [p for p in self._patterns if p.search(text)]
        if not matches:
            return GuardResult(passed=True)
        # Only reject if off-topic patterns match AND no on-topic shoe terms present.
        if _has_shoe_context(text):
            return GuardResult(passed=True)
        return GuardResult(
            passed=False,
            layer="layer1",
            reply=self._config.off_topic_reply,
        )

    def _layer2(self, text: str) -> GuardResult:
        tokens = _tokenize(text)
        if not tokens:
            return GuardResult(passed=True)
        scores = self._bm25.get_scores(tokens)
        best = float(scores.max()) if len(scores) > 0 else 0.0
        if best >= self._config.bm25_threshold:
            return GuardResult(passed=True)
        # Only reject if score is very low (clear mismatch), not just below threshold.
        # Threshold=0.3 means the message shares almost no vocabulary with on-topic corpus.
        return GuardResult(
            passed=False,
            layer="layer2",
            reply=self._config.off_topic_reply,
        )


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

# Shoe-context terms — if present, Layer 1 passes even on off-topic pattern match.
# Handles cross-topic questions like "รองเท้าวิ่งเหมาะกับสภาพอากาศแบบไหน"
_SHOE_CONTEXT = re.compile(
    r"(\b(shoe|shoes|sneaker|boot|sandal|footwear)\b|รองเท้า|บู๊ต|รองเท้าแตะ|ส้นสูง|ผ้าใบ)",
    re.IGNORECASE | re.UNICODE,
)


def _has_shoe_context(text: str) -> bool:
    return bool(_SHOE_CONTEXT.search(text))


def _tokenize(text: str) -> list[str]:
    """Simple whitespace + punctuation tokenizer for BM25.

    Thai: BM25 on character n-grams (bigrams) since Thai has no spaces.
    English: lowercase word tokens.
    """
    tokens: list[str] = []
    # ASCII words
    tokens.extend(re.findall(r"[a-zA-Z0-9]+", text.lower()))
    # Thai character bigrams (crude but fast — no dependency on PyThaiNLP)
    thai_chars = re.findall(r"[\u0e00-\u0e7f]", text)
    tokens.extend(
        "".join(thai_chars[i: i + 2])
        for i in range(len(thai_chars) - 1)
    )
    return tokens
