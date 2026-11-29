"""把 source/ 的官方機車筆試題庫 PDF 轉成網站用的 data/questions.json 與 data/images/。

用法（在專案根目錄）：
    python3 scripts/convert.py [PDF 路徑]
不給路徑時，取 source/ 裡唯一的 .pdf 檔。

做法：
  PDF 每頁是一張「題號｜答案｜題目內容」表格，以題號欄的水平格線切出每一列；
  第 1 欄是題號、第 2 欄是答案、第 3 欄是題目與選項（可能跨列、跨頁接續）。
  表格之間的「━━ 分類 ━━」與小標（例如「貨物裝載」）用來標記分類。
  附圖依所在的表格列對應到題目，從 PDF 原樣裁切輸出成 PNG。
題目與選項文字照原文，只把 PDF 的換行接回去、合併連續空白。
"""
from __future__ import annotations

import json
import re
import shutil
import sys
from collections import Counter
from pathlib import Path

import pdfplumber

ROOT = Path(__file__).resolve().parent.parent
SOURCE_DIR = ROOT / 'source'
DATA_DIR = ROOT / 'data'
IMAGE_DIR = DATA_DIR / 'images'

CATEGORIES = ['正確觀念與態度', '主動停讓文化', '安全駕駛能力']

# 表格欄位邊界（PDF 座標，單位 pt），由格線位置量得：36 | 71 | 101 | 561
COL_ID = (30, 71)
COL_ANS = (71, 101)
COL_TEXT = (101, 565)
PAGE_TOP, PAGE_BOTTOM = 45, 790  # 頁首（題庫名稱）與頁尾（頁碼）之外
IMAGE_SCALE = 3  # 圖片以 3 倍（216 dpi）輸出，原圖約 150 px，足夠列印

OPTION_RE = re.compile(r'[(（]\s*([1-9])\s*[)）]')  # 半形或全形括號


def clean(text: str) -> str:
    """接回換行、合併空白。"""
    text = text.replace('\n', '')
    text = re.sub(r'[ 　\t]+', ' ', text)
    return text.strip()


def split_options(text: str) -> tuple[str, list[str]] | None:
    """「題幹(1)甲(2)乙(3)丙」→ (題幹, [甲, 乙, 丙])。選項編號必須從 1 連續。"""
    marks = list(OPTION_RE.finditer(text))
    # 找出 (1)(2)(3)… 連續遞增的那一組（題幹裡可能也有括號數字，取最後一組完整序列）
    best = None
    for start in range(len(marks)):
        if marks[start].group(1) != '1':
            continue
        seq = [marks[start]]
        for m in marks[start + 1:]:
            if int(m.group(1)) == len(seq) + 1:
                seq.append(m)
        if len(seq) >= 2:
            best = seq
    if not best:
        return None
    stem = text[:best[0].start()].strip()
    opts = []
    for i, m in enumerate(best):
        end = best[i + 1].start() if i + 1 < len(best) else len(text)
        opts.append(text[m.end():end].strip())
    return stem, opts


def row_bounds(page) -> list[float]:
    """題號欄的水平格線 y 座標（相近的合併）。

    只看題號欄：有些頁面在題目內容欄每一行都畫線，題號欄的線才是題與題的分界。
    有些頁面的題號格只有一行高、下面接幾列空白題號格，那些空白列由呼叫端併回上一題。
    """
    ys = sorted(e['top'] for e in page.edges
                if e['orientation'] == 'h' and e['x0'] <= COL_ID[0] + 10 and e['x1'] >= COL_ID[1] - 3)
    merged: list[float] = []
    for y in ys:
        if not merged or y - merged[-1] > 2:
            merged.append(y)
    return merged


def in_col(w, col) -> bool:
    cx = (w['x0'] + w['x1']) / 2
    return col[0] <= cx < col[1]


def convert(pdf_path: Path) -> list[dict]:
    if IMAGE_DIR.exists():
        shutil.rmtree(IMAGE_DIR)
    IMAGE_DIR.mkdir(parents=True)

    questions: list[dict] = []
    category = None
    pending_images: list = []  # (page, bbox) 待寫出的圖，屬於 questions[-1]

    with pdfplumber.open(pdf_path) as pdf:
        for pno, page in enumerate(pdf.pages, start=1):
            words = [w for w in page.extract_words(keep_blank_chars=True)
                     if PAGE_TOP < w['top'] < PAGE_BOTTOM]
            bounds = row_bounds(page)

            # 分類標題：上方 30pt 內有 ━ 分隔線的分類名稱（第 1 頁索引表裡的分類名稱沒有）
            rules = [w['top'] for w in words if w['text'].strip().startswith('━')]
            headings = []
            for w in words:
                t = w['text'].strip()
                if t in CATEGORIES and any(0 < w['top'] - y < 30 for y in rules):
                    headings.append((w['top'], t))
            headings.sort()
            # 去掉分隔線、分類標題、小標（題號欄位置的非數字文字，例如「貨物裝載」）、表頭
            words = [w for w in words
                     if w['text'].strip()
                     and not w['text'].strip().startswith('━')
                     and not any(abs(w['top'] - y) < 1 for y, _ in headings)
                     and not (w['x0'] < 40 and not w['text'].strip().isdigit())
                     and not w['text'].strip().startswith(('題號', '答案', '題目內容'))]

            for a, b in zip(bounds, bounds[1:]):
                for y, t in headings:
                    if y < b:
                        category = t
                cell = [w for w in words if a < (w['top'] + w['bottom']) / 2 < b]
                ids = [w for w in cell if in_col(w, COL_ID) and w['text'].strip().isdigit()]
                ans = [w for w in cell if in_col(w, COL_ANS) and w['text'].strip().isdigit()]
                body = [w for w in cell if in_col(w, COL_TEXT)]
                if any(w['text'].strip() == '題目內容' for w in body):
                    continue  # 表頭
                imgs = [im for im in page.images
                        if a < (im['top'] + im['bottom']) / 2 < b and im['x0'] >= COL_TEXT[0] - 2]
                text = page.crop((COL_TEXT[0], a, COL_TEXT[1] - 4, b)).extract_text(x_tolerance=1.5) if body else ''

                if ids:
                    if len(ids) != 1 or len(ans) != 1:
                        raise SystemExit(f'第 {pno} 頁 y={a:.0f}：一列有 {len(ids)} 個題號、{len(ans)} 個答案')
                    if category is None:
                        raise SystemExit(f'第 {pno} 頁：第一題之前找不到分類標題')
                    questions.append({
                        'id': int(ids[0]['text']),
                        'category': category,
                        '_raw': text,
                        '_answer': int(ans[0]['text']),
                        '_images': [(page, im) for im in imgs],
                        '_page': pno,
                    })
                elif questions and (body or imgs):
                    # 沒有題號的列 = 上一題的延續（跨頁接續，或題號格下方的空白題號格）
                    questions[-1]['_raw'] += '\n' + text
                    questions[-1]['_images'] += [(page, im) for im in imgs]

        # 解析文字、輸出圖片（要在 PDF 還開著時做）
        out = []
        for q in questions:
            parsed = split_options(clean(q['_raw']))
            if not parsed:
                raise SystemExit(f'第 {q["id"]} 題（第 {q["_page"]} 頁）找不到選項：{clean(q["_raw"])!r}')
            stem, options = parsed
            image = None
            if len(q['_images']) > 1:
                raise SystemExit(f'第 {q["id"]} 題有 {len(q["_images"])} 張圖，資料格式只支援 1 張')
            if q['_images']:
                page, im = q['_images'][0]
                bbox = (im['x0'], im['top'], im['x1'], im['bottom'])
                name = f'{q["id"]:04d}.png'
                page.crop(bbox).to_image(resolution=72 * IMAGE_SCALE).save(IMAGE_DIR / name)
                image = f'images/{name}'
            out.append({
                'id': q['id'],
                'category': q['category'],
                'question': stem,
                'options': options,
                'answer': q['_answer'],
                'image': image,
                'video': False,
            })
    return out


def report(qs: list[dict]) -> bool:
    ok = True
    print(f'總題數：{len(qs)}')
    for c, n in Counter(q['category'] for q in qs).items():
        print(f'  {c}：{n} 題')
    ids = [q['id'] for q in qs]
    dup = [i for i, n in Counter(ids).items() if n > 1]
    if dup:
        ok = False
        print(f'✗ 重複題號：{dup}')
    missing = sorted(set(range(1, max(ids) + 1)) - set(ids))
    print(f'題號範圍 1～{max(ids)}' + (f'，缺號 {missing}' if missing else '，無缺號'))
    bad = [q['id'] for q in qs if not 1 <= q['answer'] <= len(q['options'])]
    print('答案都在選項範圍內' if not bad else f'✗ 答案超出選項範圍：{bad}')
    ok &= not bad
    no_stem = [q['id'] for q in qs if not q['question'] and not q['image']]
    if no_stem:
        ok = False
        print(f'✗ 沒有題目文字也沒有圖：{no_stem}')
    empty_opt = [q['id'] for q in qs if any(not o for o in q['options'])]
    if empty_opt:
        ok = False
        print(f'✗ 有空白選項：{empty_opt}')
    print(f'附圖題：{sum(1 for q in qs if q["image"])} 題；'
          f'選項數分布：{dict(sorted(Counter(len(q["options"]) for q in qs).items()))}')
    return ok


def main() -> None:
    if len(sys.argv) > 1:
        pdf_path = Path(sys.argv[1])
    else:
        pdfs = sorted(SOURCE_DIR.glob('*.pdf'))
        if len(pdfs) != 1:
            raise SystemExit(f'source/ 裡應該剛好有 1 個 PDF，目前有 {len(pdfs)} 個；請指定路徑。')
        pdf_path = pdfs[0]
    print(f'來源：{pdf_path.name}')
    qs = convert(pdf_path)
    qs.sort(key=lambda q: q['id'])
    DATA_DIR.mkdir(exist_ok=True)
    payload = {'source': pdf_path.name, 'questions': qs}
    (DATA_DIR / 'questions.json').write_text(
        json.dumps(payload, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    ok = report(qs)
    print(f'已寫入 data/questions.json 與 data/images/（{len(list(IMAGE_DIR.iterdir()))} 張圖）')
    if not ok:
        raise SystemExit('驗證有問題，請檢查上面標 ✗ 的項目。')


if __name__ == '__main__':
    main()
