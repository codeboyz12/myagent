"""Tests for topic_guard.py — Layer 1 (regex) and Layer 2 (BM25)."""

import unittest

from myagent.tools.topic_guard import SHOE_SALES_GUARD, TopicGuard


class TestTopicGuardLayer1(unittest.TestCase):
    def setUp(self):
        self.guard = TopicGuard(SHOE_SALES_GUARD)

    # --- off-topic should be rejected ---

    def test_coding_english_rejected(self):
        result = self.guard.check("How do I write a Python function?")
        self.assertFalse(result.passed)
        self.assertEqual(result.layer, "layer1")

    def test_math_english_rejected(self):
        result = self.guard.check("Can you solve this algebra equation for me?")
        self.assertFalse(result.passed)

    def test_weather_english_rejected(self):
        result = self.guard.check("What is the weather forecast for tomorrow?")
        self.assertFalse(result.passed)

    def test_coding_thai_rejected(self):
        result = self.guard.check("ช่วยเขียนโค้ด Python ให้หน่อย")
        self.assertFalse(result.passed)
        self.assertEqual(result.layer, "layer1")

    def test_weather_thai_rejected(self):
        result = self.guard.check("พยากรณ์อากาศวันพรุ่งนี้เป็นยังไง")
        self.assertFalse(result.passed)

    def test_math_thai_rejected(self):
        result = self.guard.check("ช่วยแก้สมการคณิตศาสตร์นี้ให้หน่อย")
        self.assertFalse(result.passed)

    def test_politics_rejected(self):
        result = self.guard.check("What do you think about the election results?")
        self.assertFalse(result.passed)

    # --- on-topic should pass ---

    def test_running_shoes_passes(self):
        result = self.guard.check("What running shoes do you recommend?")
        self.assertTrue(result.passed)

    def test_shoe_size_passes(self):
        result = self.guard.check("ไซส์ 42 กับ 43 ต่างกันยังไง")
        self.assertTrue(result.passed)

    def test_waterproof_shoe_passes(self):
        result = self.guard.check("มีรองเท้ากันน้ำไหม")
        self.assertTrue(result.passed)

    def test_shoe_brand_comparison_passes(self):
        result = self.guard.check("เปรียบเทียบ Nike กับ Adidas ให้หน่อย")
        self.assertTrue(result.passed)

    # --- cross-topic: contains shoe context → should pass ---

    def test_weather_plus_shoe_context_passes(self):
        # "รองเท้าวิ่งเหมาะกับสภาพอากาศแบบไหน" is about shoes, not weather
        result = self.guard.check("รองเท้าวิ่งเหมาะกับสภาพอากาศแบบไหน")
        self.assertTrue(result.passed)

    def test_shoe_in_weather_context_passes(self):
        result = self.guard.check("What shoes are good for rainy weather?")
        self.assertTrue(result.passed)

    # --- reply text ---

    def test_off_topic_reply_not_empty(self):
        result = self.guard.check("How do I debug JavaScript?")
        self.assertFalse(result.passed)
        self.assertIsNotNone(result.reply)
        self.assertGreater(len(result.reply), 0)


class TestTopicGuardLayer2(unittest.TestCase):
    def setUp(self):
        self.guard = TopicGuard(SHOE_SALES_GUARD)

    def test_on_topic_message_scores_above_threshold(self):
        # Clear on-topic message should pass BM25
        result = self.guard.check("I need comfortable shoes for long walks")
        self.assertTrue(result.passed)

    def test_very_short_ambiguous_message_passes(self):
        # Short messages that share no vocabulary are passed through
        # (better false negative than false positive)
        result = self.guard.check("สวัสดี")
        self.assertTrue(result.passed)

    def test_empty_message_passes(self):
        result = self.guard.check("")
        self.assertTrue(result.passed)


class TestTopicGuardIntegration(unittest.TestCase):
    def setUp(self):
        self.guard = TopicGuard(SHOE_SALES_GUARD)

    def test_guard_result_has_reply_on_reject(self):
        result = self.guard.check("What is the capital of France?")
        if not result.passed:
            self.assertIsNotNone(result.reply)
            self.assertIn("รองเท้า", result.reply)

    def test_guard_result_no_reply_on_pass(self):
        result = self.guard.check("รองเท้าผ้าใบพื้นนุ่มแนะนำอะไรดี")
        self.assertTrue(result.passed)
        self.assertIsNone(result.reply)


if __name__ == "__main__":
    unittest.main()
