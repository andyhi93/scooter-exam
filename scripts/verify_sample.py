"""隨機抽題，跟原始 PDF 比對（用另一套 PDF 文字擷取工具 pypdf，獨立於 convert.py 的 pdfplumber）。

用法：
    python3 scripts/verify_sample.py          # 隨機抽 30 題
    python3 scripts/verify_sample.py 100      # 抽 100 題
    python3 scripts/verify_sample.py all      # 全部比對

比對方式：去掉所有空白、統一全形／半形括號後，檢查
「題號 + 答案 + 題目 + (1)選項1(2)選項2…」是否原樣出現在 PDF 文字裡。
另外印出幾題的原文與轉換結果，方便人工目視確認。
"""
from __future__ import annotations

import json
import random
import re
import sys
from pathlib import Path

from pypdf import PdfReader

ROOT = Path(__file__).resolve().parent.parent


def norm(s: str) -> str:
    s = s.replace('（', '(').replace('）', ')')
    return re.sub(r'\s+', '', s)


def pdf_text(pdf_path: Path) -> str:
    pages = []
    for page in PdfReader(pdf_path).pages:
        lines = []
        for line in page.extract_text().splitlines():
            t = line.strip()
            # 頁首、頁碼、表頭不是題目內容
            if t.startswith('機車駕照筆試題庫') or re.fullmatch(r'—\s*\d+\s*—', t) or t.startswith('題號 答案'):
                continue
            lines.append(t)
        pages.append('\n'.join(lines))
    return norm('\n'.join(pages))


def expected(q: dict) -> str:
    opts = ''.join(f'({i}){o}' for i, o in enumerate(q['options'], start=1))
    return norm(f'{q["id"]}{q["answer"]}{q["question"]}{opts}')


def main() -> None:
    data = json.loads((ROOT / 'data' / 'questions.json').read_text(encoding='utf-8'))
    qs = data['questions']
    pdf_path = ROOT / 'source' / data['source']
    text = pdf_text(pdf_path)

    arg = sys.argv[1] if len(sys.argv) > 1 else '30'
    sample = qs if arg == 'all' else random.sample(qs, min(int(arg), len(qs)))

    bad = [q for q in sample if expected(q) not in text]
    img_missing = [q for q in sample if q['image'] and not (ROOT / 'data' / q['image']).is_file()]

    for q in random.sample(sample, min(3, len(sample))):
        print(f'--- 第 {q["id"]} 題（{q["category"]}）答案 {q["answer"]}' + (f'，附圖 {q["image"]}' if q['image'] else ''))
        print(f'題目：{q["question"] or "（見附圖）"}')
        for i, o in enumerate(q['options'], start=1):
            print(f'  ({i}) {o}')
    print()
    print(f'比對 {len(sample)} 題：{len(sample) - len(bad)} 題與原始 PDF 一致')
    for q in bad:
        i = text.find(norm(f'{q["id"]}{q["answer"]}'))
        print(f'✗ 第 {q["id"]} 題不一致')
        print(f'    轉換：{expected(q)}')
        print(f'    原文：{text[i:i + len(expected(q)) + 10] if i >= 0 else "（找不到題號）"}')
    for q in img_missing:
        print(f'✗ 第 {q["id"]} 題的附圖檔案不存在：{q["image"]}')
    if bad or img_missing:
        raise SystemExit(1)


if __name__ == '__main__':
    main()
