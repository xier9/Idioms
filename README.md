# 國中成語練習 Web App

這是一個可部署到 GitHub Pages 的靜態 PWA。附件 `國中成語練習.docx` 的前兩週資料已轉成 `data.js`，App 介面支援完整 16 週、每週 6 組、每組 10 個成語與 10 題測驗。

## 本機預覽

```bash
python3 -m http.server 4173
```

開啟 `http://localhost:4173/index.html`。

## GitHub Pages 部署

1. 將本資料夾內容推到 GitHub repository。
2. 到 repository 的 `Settings` → `Pages`。
3. Source 選擇要部署的 branch，例如 `main`，資料夾選 `/root`。
4. 發佈後，學生用 GitHub Pages 網址開啟即可。

## 新增後續題庫

最直接的方式是在 `data.js` 補入新組別，格式如下：

```js
{
  id: "w3g1",
  week: 3,
  group: 1,
  title: "第3週 第1組",
  available: true,
  idioms: [
    { id: 1, text: "成語一", meaning: "解釋文字" }
  ],
  quiz: {
    instruction: "請選出用法正確的成語",
    options: { A: "成語一" },
    questions: [
      { id: 1, prompt: "題目文字（）。", answer: "A" }
    ]
  }
}
```

也可以在 App 的「資料」頁匯入 JSON。若匯入檔本身是 group 陣列，或包含 `{ "content": [...] }`，都會被當作新增題庫合併。

## 通知限制

App 已實作開始日期、週一三五 07:00 學習提醒、週二四六 20:00 階段檢查，以及週六 20:10 週完成檢查。純 GitHub Pages 沒有後端推播服務，因此瀏覽器通知會在 App 開啟或裝置支援 PWA 背景檢查時運作；若要保證 App 關閉時仍能推播，需要再接 Web Push 後端或平台推播服務。
