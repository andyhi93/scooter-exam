# 機車筆試紙本模擬考產生器

從交通部公路局公告的**新制機車筆試題庫**（2026/1/30 起適用）隨機抽題，產生可以列印的 A4 模擬試卷與答案卷，也可以存成 PDF。適合不想在手機上寫題目、想印在紙上練習的考生。

## 功能

- **仿正式考試**：預設 35 題，依正式考試題數抽題（正確觀念與態度 12、主動停讓文化 12、安全駕駛能力 11 題）。正式考試另有危險感知能力 15 題，見下方說明。
- **單一分類練習**：只從某一類出題。
- **一次產生多份**：同一批試卷之間題目不重複（題庫不夠時才會重複，並在畫面上提示）。
- **選項打亂**：可選，預設不打亂（與官方一致），打亂時答案會自動對應。
- **答案卷**：另起一頁，表格列出「題號 → 答案」，並附官方題庫題號方便回查。
- **可重現**：每份試卷右上角有代碼（例如 `F35N-7KQ2MX-1`），之後輸入同一個代碼，或開啟 `網址?code=代碼`，就會產生一模一樣的試卷。
- **不收錄危險感知能力題**：這類題目要看影片或圖片，考場本來就是上機作答，檔案也大，所以紙本不出這一類。網頁上方與試卷頁尾改放官方練習連結：
  - [監理服務網｜駕照線上模擬測驗](https://www.mvdis.gov.tw/m3-simulator-drv/index)
  - [監理服務網｜機車危險感知影片專區](https://www.mvdis.gov.tw/m3-emv-trn/exm/hazardPerception/goInfo)
  - [公路局｜機車危險感知教育平台](https://hpt.thb.gov.tw/reserve/index)

## 怎麼印／存 PDF

1. 按「產生試卷」。
2. 按「列印／另存 PDF」。
3. 在瀏覽器列印視窗選 **A4、直式、縮放 100%**，取消「頁首及頁尾」。
4. 要存檔就把印表機選成「另存為 PDF」。

## 檔案結構

```
index.html              網站首頁
css/style.css           畫面與列印樣式（@media print）
js/app.js               抽題、亂數種子、版面產生
data/questions.json     轉換後的題庫（網站讀這個）
data/images/            題目附圖
source/                 官方原始題庫 PDF（不會部署到網站）
scripts/convert.py      轉換腳本：source/ 的 PDF → data/
scripts/verify_sample.py  隨機抽題與原始檔比對
.github/workflows/pages.yml  自動部署到 GitHub Pages
```

`data/questions.json` 每一題的欄位：

| 欄位 | 說明 |
|---|---|
| `id` | 官方題號 |
| `category` | 分類（照官方檔案標示） |
| `question` | 題目（題目就是附圖的標誌題為空字串，看 `image`） |
| `options` | 選項陣列 |
| `answer` | 正確答案（1 起算，對應 `options` 的位置） |
| `image` | 附圖路徑（相對於 `data/`），沒有圖為 `null` |
| `video` | 是否為影片題（`true` 的題目不會出現在試卷上；目前題庫不含影片題） |

## 怎麼更新題庫

公路局更新題庫時：

1. 從[公路局機車題庫（新版）頁面](https://www.thb.gov.tw/News_Download.aspx?n=319&sms=12823)下載中文版「機車駕照筆試題庫」PDF，放進 `source/`（取代舊檔）。只需要這一份（正確觀念與態度、主動停讓文化、安全駕駛能力三類），危險感知題不用下載。該頁有防爬蟲機制，請用瀏覽器手動下載。
2. 安裝相依套件並重跑轉換腳本：

   ```bash
   pip install -r scripts/requirements.txt
   ```

   ```bash
   python3 scripts/convert.py
   ```

   腳本會重新產生 `data/questions.json` 與 `data/images/`，並印出驗證統計：總題數、各分類題數、有沒有缺號或重複、答案是否都在選項範圍內。請跟公路局公告的題數核對。如果公路局改了 PDF 版面（欄寬、表格格線），腳本會停下來並指出是哪一頁，需要調整 `convert.py` 開頭的欄位座標。

   目前的 PDF（`機車駕照筆試題庫(全部804題)-1150218.pdf`）檔名寫 804 題，但實際題號是 1～808、共 808 題，沒有缺號也沒有重複；網站以檔案內容為準。
3. 抽樣比對原始檔（用另一套 PDF 工具獨立擷取文字比對；加 `all` 會比對全部題目）：

   ```bash
   python3 scripts/verify_sample.py
   ```

4. 本機預覽（`fetch` 需要伺服器，不能直接雙擊 `index.html`）：

   ```bash
   python3 -m http.server 8000
   ```

   然後打開 <http://localhost:8000>。
5. commit 並推上 `main`，網站會自動重新部署。

題目與答案一律照官方檔案原文，轉換腳本不會修改任何文字。

## 怎麼部署到 GitHub Pages

1. 到 GitHub repo 的 **Settings → Pages**，把 **Source** 設成 **GitHub Actions**。
2. 把程式推上 `main` 分支，`.github/workflows/pages.yml` 會自動部署（也可以在 Actions 頁面手動執行）。
3. 部署完成後網址為 `https://<帳號>.github.io/<repo 名稱>/`。

部署時只會上傳 `index.html`、`css/`、`js/`、`data/`，不包含 `source/` 與 `scripts/`。

## 聲明

題目來源為交通部公路局公告之機車筆試題庫，本網站僅供練習使用，一切以官方公告為準。危險感知能力題請另外到[監理服務網駕照線上模擬測驗](https://www.mvdis.gov.tw/m3-simulator-drv/index)練習。
