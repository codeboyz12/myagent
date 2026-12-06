"""Compare product-level retrieval on a dedicated Qdrant instance."""

import argparse
from math import log2
from statistics import mean, median, quantiles
from time import perf_counter
from uuid import uuid4

import httpx

from app.chunking import CHUNK_SIZE, split_text
from app.embedding import embed_documents, embed_query
from app.seed import load_documents

CUTOFFS = (1, 3, 5)
SCORE_THRESHOLDS = (0.82, 0.85, 0.88, 0.90)
CANDIDATE_LIMIT = 20
CASES = [
    ("มีรองเท้าสำหรับวิ่งบนทางธรรมชาติรุ่นไหนบ้าง", "ridge-e mud-l crest-m"),
    ("มีรองเท้าวิ่งทางเรียบรุ่นไหนให้เลือกบ้าง", "runner-a road-d tempo-g"),
    ("มีรองเท้าสำหรับใส่ทำงานในอาคารรุ่นไหนบ้าง", "office-b lobby-h shift-i"),
    ("กำลังดูรองเท้าไว้เดินป่า มีรุ่นอะไรให้เลือกบ้าง", "trail-c summit-j brook-k"),
    ("ขอดูรองเท้าสำหรับเดินทั่วไปในเมืองหรือทำธุระ", "walk-f city-n easy-o"),
    ("เพิ่งเริ่มวิ่ง อยากได้คู่เบาไว้จ็อกสลับเดินในสวน", "runner-a"),
    ("ซ้อมวิ่งเหยาะทั้งกลางแจ้งและบนสายพาน", "road-d"),
    ("อยากซ้อมอินเทอร์วัล สลับเร่งความเร็วกับพัก", "tempo-g"),
    ("รองเท้าหนังสีดำสำหรับใส่สูทไปสัมภาษณ์", "office-b"),
    ("ใส่ไปออฟฟิศกับกางเกงชิโน อยากถอดและใส่ง่าย", "lobby-h"),
    ("ยืนเฝ้าเคาน์เตอร์ทั้งกะ อยากได้รองเท้าหน้าเท้ากว้าง", "shift-i"),
    ("เดินขึ้นจุดชมวิวบนทางดินแบบไปเช้าเย็นกลับ", "trail-c"),
    ("เดินป่าค้างคืน แบกสัมภาระบนทางหิน ขอรองเท้าหุ้มข้อ", "summit-j"),
    ("เดินป่าหน้าฝน ผ่านหญ้าเปียก อยากได้แบบช่วยกันน้ำซึม", "brook-k"),
    ("วิ่งบนกรวดแห้ง อยากลดการกระแทกเมื่อเตะโดนรากไม้", "ridge-e"),
    ("วิ่งบนทางโคลน อยากได้พื้นดอกลึกที่สะบัดโคลนง่าย", "mud-l"),
    ("วิ่งไกลบนทางหินเหลี่ยม อยากได้แผ่นกันหินใต้ฝ่าเท้า", "crest-m"),
    ("เดินไปเรียนต่อรถไฟฟ้า ขอถอดแผ่นรองมาผึ่งได้", "walk-f"),
    ("เดินเที่ยวในเมืองทั้งวัน อยากได้พื้นที่ขยับนิ้วเท้า", "city-n"),
    ("รองเท้าแบบสวมไว้เดินออกไปรับพัสดุหน้าบ้าน", "easy-o"),
]

EXTENDED_CASES = [
    ("หารองเท้าวิ่งเทรลงบไม่เกิน 2500 บาท", "ridge-e mud-l"),
    ("มีรองเท้าทำงานสีดำสำหรับแต่งตัวสุภาพรุ่นไหนบ้าง", "office-b lobby-h"),
    ("รองเท้าแบบไม่ต้องผูกเชือกสำหรับเดินทำงานหรือทำธุระ", "lobby-h easy-o"),
    ("เดินไปทำธุระในเมืองทุกวัน อยากได้รองเท้างบไม่เกิน 1300", "walk-f easy-o"),
]
NO_MATCH = [
    ("มีรองเท้าวิ่งเทรลราคาไม่เกิน 1500 บาทไหม", ""),
    ("มีรองเท้าสตั๊ดสำหรับเตะฟุตบอลไหม", ""),
    ("มีรองเท้าสเก็ตน้ำแข็งรุ่นไหนบ้าง", ""),
    ("ช่วยเช็กพยากรณ์อากาศพรุ่งนี้ให้หน่อย", ""),
]


def index_catalog(client, collection, documents, chunked):
    passages = []
    product_ids = []
    for document in documents:
        metadata = document["metadata"]
        text = document["text"]
        chunks = split_text(text) if chunked else [text]
        for index, chunk in enumerate(chunks):
            passages.append(f"{metadata['name']} {chunk}" if index else chunk)
            product_ids.append(metadata["product_id"])

    vectors = embed_documents(passages)
    response = client.put(f"/collections/{collection}", json={
        "vectors": {"size": len(vectors[0]), "distance": "Cosine"},
    })
    response.raise_for_status()
    points = [
        {"id": index, "vector": vector, "payload": {"product_id": product_id}}
        for index, (vector, product_id) in enumerate(zip(vectors, product_ids), start=1)
    ]
    response = client.put(f"/collections/{collection}/points", params={"wait": "true"},
                          json={"points": points})
    response.raise_for_status()
    return len(points)


def rank_products(client, collection, vector):
    started = perf_counter()
    response = client.post(f"/collections/{collection}/points/query", json={
        "query": vector, "limit": CANDIDATE_LIMIT, "with_payload": True,
        "params": {"exact": True},
    })
    response.raise_for_status()
    elapsed_ms = (perf_counter() - started) * 1000
    points = response.json()["result"]["points"]
    ranked = list(dict.fromkeys(point["payload"]["product_id"] for point in points))
    duplicate_fraction = 1 - len(ranked) / len(points)
    return ranked, points[0]["score"], elapsed_ms, duplicate_fraction


def ranking_metrics(ranked, relevant, k):
    ranks = [rank for rank, product in enumerate(ranked[:k], start=1)
             if product in relevant]
    hits = len(ranks)
    precision = hits / k
    recall = hits / len(relevant)
    dcg = sum(1 / log2(rank + 1) for rank in ranks)
    ideal_dcg = sum(1 / log2(rank + 1)
                    for rank in range(1, min(k, len(relevant)) + 1))
    return {
        "Precision": precision,
        "Recall": recall,
        "F1": 2 * precision * recall / (precision + recall) if hits else 0.0,
        "Hit": float(bool(hits)),
        "MRR": 1 / ranks[0] if hits else 0.0,
        "MAP": sum(count / rank for count, rank in enumerate(ranks, start=1))
        / min(k, len(relevant)),
        "nDCG": dcg / ideal_dcg,
    }


def report_ranking(label, rows, cutoffs):
    print(f"\n{label} ({len(rows)} queries)")
    print(" K  Precision   Recall       F1      Hit      MRR      MAP     nDCG")
    for k in cutoffs:
        scores = [ranking_metrics(ranked, relevant, k)
                  for ranked, relevant, _ in rows]
        averages = [mean(score[metric] for score in scores) for metric in scores[0]]
        print(f"{k:2} " + " ".join(f"{value:8.4f}" for value in averages))


def report_thresholds(positive, negative):
    print("\nTop-score threshold sweep (accept = at least one result above threshold)")
    print("Threshold  AcceptPrecision  MatchedRecall  NoMatchReject  FalseAccept")
    for threshold in SCORE_THRESHOLDS:
        true_accepts = sum(score >= threshold for _, _, score in positive)
        false_accepts = sum(score >= threshold for _, _, score in negative)
        accepts = true_accepts + false_accepts
        precision = f"{true_accepts / accepts:15.4f}" if accepts else f"{'n/a':>15}"
        false_accept_rate = false_accepts / len(negative)
        print(f"{threshold:9.2f} {precision} {true_accepts / len(positive):14.4f}"
              f" {1 - false_accept_rate:14.4f} {false_accept_rate:12.4f}")


def evaluate(client, collection, cases, product_count):
    rows, latencies, duplicates = [], [], []
    for number, (vector, relevant) in enumerate(cases, start=1):
        ranked, score, elapsed_ms, duplicate_fraction = rank_products(client, collection, vector)
        rows.append((ranked, relevant, score))
        latencies.append(elapsed_ms)
        duplicates.append(duplicate_fraction)
        top = ranked[:3]
        missing = sorted(relevant.difference(top))
        print(f"{number:02} expected={','.join(sorted(relevant)) or '-':<27} "
              f"top3={','.join(top):<28} missing={','.join(missing) or '-':<20} "
              f"top_score={score:.4f}")

    original = rows[:len(CASES)]
    extended = rows[len(CASES):len(CASES) + len(EXTENDED_CASES)]
    negative = rows[len(CASES) + len(EXTENDED_CASES):]
    positive = original + extended
    report_ranking("All matched cases", positive, CUTOFFS)
    report_ranking("Original cases", original, (3,))
    report_ranking("Single-answer cases", [row for row in positive if len(row[1]) == 1], (3,))
    report_ranking("Multiple-answer cases", [row for row in positive if len(row[1]) > 1], (3,))
    report_ranking("Extended attribute and budget cases", extended, (3,))
    report_thresholds(positive, negative)
    coverage = len({product for ranked, _, _ in positive for product in ranked[:3]})
    p95 = quantiles(latencies, n=100, method="inclusive")[94]
    print(f"\nCatalog coverage@3: {coverage}/{product_count} distinct products")
    print(f"Mean duplicate chunk fraction in raw top {CANDIDATE_LIMIT}: {mean(duplicates):.2%}")
    print(f"Qdrant request latency (one local run): p50={median(latencies):.2f} ms p95={p95:.2f} ms")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--qdrant-url", required=True)
    args = parser.parse_args()
    documents = load_documents()
    known = {document["metadata"]["product_id"] for document in documents}
    cases = []
    for query, expected in CASES + EXTENDED_CASES + NO_MATCH:
        relevant = set(expected.split())
        if not relevant <= known:
            raise ValueError(f"Unknown ground-truth product: {relevant - known}")
        cases.append((embed_query(query), relevant))

    run_id = uuid4().hex[:12]
    with httpx.Client(base_url=args.qdrant_url, timeout=60) as client:
        for mode, chunked in (("whole_product", False), (f"chunk_{CHUNK_SIZE}", True)):
            collection = f"eval_{mode}_{run_id}"
            started = perf_counter()
            count = index_catalog(client, collection, documents, chunked)
            index_seconds = perf_counter() - started
            print(f"\n{mode} | {count} points | {collection} | index={index_seconds:.2f}s")
            evaluate(client, collection, cases, len(known))


if __name__ == "__main__":
    main()
