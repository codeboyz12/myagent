"""Pre-LLM topic guard: two-layer filter to reject off-topic messages before API call.

Layer 1 — regex hard-block (~0 ms)
  High-confidence off-topic patterns. Limited to domains where BM25 can't
  distinguish from on-topic vocabulary (finance/crypto vs shoe brand names)
  and prompt-injection patterns that must always be blocked.

Layer 2 — BM25 relevance score (~5 ms)
  Tokenises with PyThaiNLP newmm (word-level) + ASCII words, then scores
  against on-topic examples. Rejects when score < bm25_threshold (default 4.0).
  Word-level Thai tokenization prevents false overlap between unrelated words
  that share character bigrams (e.g. "วัสดุ" vs "สวัสดี").

Both layers are configurable per domain via TopicGuardConfig. The guard is
disabled by default and must be explicitly passed to SessionManager.
"""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass, field

from pythainlp.tokenize import word_tokenize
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
    # Finance / crypto — never shoe-related, BM25 can't distinguish from brand queries
    r"\b(bitcoin|ethereum|crypto|forex|stock|gold|silver|commodity|inflation|dividend)\b",
    r"(ทองคำ|ราคาทอง|หุ้น|บิตคอยน์|คริปโต|อัตราแลกเปลี่ยน|ตลาดหลักทรัพย์|ราคาน้ำมัน|เงินเฟ้อ)",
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
    # Brand-name queries without explicit "รองเท้า"
    "Nike Air Max ราคาเท่าไหร่",
    "Adidas Ultraboost ดีไหม",
    "New Balance 574 มีขนาดไหนบ้าง",
    "Asics Gel ใส่วิ่งดีไหม",
    "Converse All Star สีขาวราคาเท่าไหร่",
    "Vans Old Skool มีไซส์ 44 ไหม",
    "Hoka One One เหมาะกับคนน้ำหนักเยอะไหม",
    "Brooks Ghost ดีกว่า Saucony ไหม",
    "On Cloud เหมาะกับการวิ่งไหม",
    "Puma Suede คลาสสิกราคาเท่าไหร่",
    # Short / conversational shoe queries
    "แนะนำรองเท้าหน่อย",
    "ช่วยแนะนำรองเท้าหน่อย",
    "อยากได้รองเท้าสักคู่",
    "แนะนำรองเท้าให้หน่อย",
    "มีรองเท้าอะไรแนะนำไหม",
    "Recommend me some shoes",
    "What shoes do you have?",
    "Show me some shoes",
    # Budget / general-use follow-up replies (answers to AI clarifying questions)
    "ใส่ทั่วไป งบไม่มาก",
    "ใส่เที่ยว งบประมาณ 1000",
    "ใส่ทำงาน งบ 2000",
    "งบไม่เกิน 1500",
    "งบประมาณไม่มาก แนะนำได้เลย",
    "ใส่ทั่วไปครับ ไม่ได้วิ่ง",
    "ใส่เดินเล่น ราคาไม่แพง",
    "general use, budget friendly",
    "casual wear, low budget",
    "everyday use, affordable",
    # Catalog / inventory discovery — "what do you sell / have"
    "ขายไรบ้าง",
    "มีอะไรขายบ้าง",
    "ขายรองเท้าอะไรบ้าง",
    "สินค้ามีอะไรบ้าง",
    "มีสินค้าอะไรบ้าง",
    "รองเท้ามีรุ่นอะไรบ้าง",
    "แนะนำสินค้าให้หน่อย",
    "What do you sell?",
    "What products do you have?",
    "Show me what you have",
]

SHOE_SALES_GUARD = TopicGuardConfig(
    domain="รองเท้า",
    off_topic_patterns=_SHOE_OFF_TOPIC_PATTERNS,
    on_topic_corpus=_SHOE_ON_TOPIC_CORPUS,
    bm25_threshold=3.5,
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

    def check(self, text: str, *, last_turn_passed: bool = False) -> GuardResult:
        # Layer 1 — regex (always runs)
        result = self._layer1(text)
        if not result.passed:
            logger.info(
                "topic_guard layer1 reject: domain=%s pattern=%s",
                self._config.domain, result.layer,
            )
            return result

        # Greetings / small-talk openers — always pass so the AI can guide toward the domain.
        if _is_greeting(text):
            logger.info("topic_guard greeting pass: domain=%s", self._config.domain)
            return GuardResult(passed=True)

        # Topic momentum: short follow-up replies in an ongoing on-topic conversation
        # skip Layer 2. Layer 1 still runs above to catch injection attempts.
        if last_turn_passed and len(_tokenize(text)) < 5:
            logger.info(
                "topic_guard momentum pass: domain=%s short_followup",
                self._config.domain,
            )
            return GuardResult(passed=True)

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
        # Explicit shoe vocabulary is sufficient evidence — skip BM25.
        if _has_shoe_context(text):
            return GuardResult(passed=True)
        tokens = _tokenize(text)
        if not tokens:
            return GuardResult(
                passed=False,
                layer="layer2",
                reply=self._config.off_topic_reply,
            )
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

# Greeting / small-talk patterns — pass through so the AI can open the conversation.
_GREETING = re.compile(
    r"^\s*("
    r"สวัสดี|หวัดดี|ดีครับ|ดีค่ะ|ดีคะ|อรุณสวัสดิ์|สายัณห์สวัสดิ์|ราตรีสวัสดิ์"
    r"|hi\b|hello\b|hey\b|howdy\b|good\s*(morning|afternoon|evening|day)"
    r")(ครับ|ค่ะ|คะ|นะ|จ้า|จ๊ะ|นะครับ|นะคะ|\W)*\s*$",
    re.IGNORECASE | re.UNICODE,
)


def _is_greeting(text: str) -> bool:
    return bool(_GREETING.match(text))


# Shoe-context terms — if present, Layer 1 passes even on off-topic pattern match.
# Handles cross-topic questions like "รองเท้าวิ่งเหมาะกับสภาพอากาศแบบไหน"
_SHOE_CONTEXT = re.compile(
    r"(\b(shoe|shoes|sneaker|boot|sandal|footwear)\b|รองเท้า|บู๊ต|รองเท้าแตะ|ส้นสูง|ผ้าใบ)",
    re.IGNORECASE | re.UNICODE,
)


def _has_shoe_context(text: str) -> bool:
    return bool(_SHOE_CONTEXT.search(text))


# Common Thai particles/function words that carry no domain signal.
# Filtering these prevents generic question words (ไหม, ครับ) from
# inflating BM25 scores for off-topic messages.
_THAI_STOPWORDS = frozenset([
    # Question / sentence-final particles
    "ไหม", "ครับ", "ค่ะ", "คะ", "นะ", "หน่อย", "เลย", "ด้วย",
    # Conjunctions / prepositions
    "แล้ว", "ก็", "แต่", "และ", "หรือ", "ที่", "ใน", "ของ", "กัน", "จาก",
    # Generic verbs / pronouns that add no domain signal
    "ช่วย", "ทำ", "คุณ", "เป็น", "ใคร", "อะไร", "บ้าง", "ได้", "มา", "ไป",
    # Common auxiliary verbs / prepositions with no domain signal
    "ให้", "ต้อง", "จะ", "ว่า", "คือ", "ตาม", "เพื่อ",
])


def _tokenize(text: str) -> list[str]:
    """Word-level tokenizer for BM25.

    Thai: PyThaiNLP newmm segmenter + stopword filter for question particles.
    English/numbers: lowercase ASCII tokens extracted separately.
    """
    tokens: list[str] = []
    tokens.extend(re.findall(r"[a-zA-Z0-9]+", text.lower()))
    thai_words = word_tokenize(text, engine="newmm", keep_whitespace=False)
    tokens.extend(
        w.lower() for w in thai_words
        if re.search(r"[\u0e00-\u0e7f]", w) and w not in _THAI_STOPWORDS
    )
    return tokens
