/**
 * 英文閱讀練習｜家長端 Google Apps Script
 *
 * 用法：在「英文閱讀紀錄」試算表 → 擴充功能 → Apps Script，
 * 把這整份程式碼貼上（取代原本內容），存檔後部署成「網頁應用程式」。
 * 詳細步驟請看 README.md。
 */

// 通行碼：要和網頁 config.js 裡的 PASSCODE 一模一樣
const PASSCODE = "plZOEEFdpO4xFvXr";

const LOG_SHEET = "紀錄";
const SUMMARY_SHEET = "每週摘要";
const HEADERS = [
  "時間", "暱稱", "篇號", "篇名", "類型", "第幾次",
  "用時（秒）", "答對題數", "錯題題型", "選的答案", "看懂程度", "rid"
];
const TYPES = ["主旨", "細節", "推論", "字義", "指涉", "計算", "圖表"];

/** 網頁送來的資料寫進「紀錄」工作表 */
function doPost(e) {
  let data;
  try {
    data = JSON.parse(e.postData.contents);
  } catch (err) {
    return reply("bad json");
  }
  if (!data || data.passcode !== PASSCODE) return reply("bad passcode");

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ensureLogSheet(ss);
    ensureSummarySheet(ss);

    // 同一筆紀錄（rid 相同）補傳時不重複寫入
    const rid = String(data.rid || "");
    if (rid && sheet.getLastRow() > 1) {
      const found = sheet.getRange(2, 12, sheet.getLastRow() - 1, 1)
        .createTextFinder(rid).matchEntireCell(true).findNext();
      if (found) return reply("duplicate");
    }

    let time;
    try {
      time = Utilities.parseDate(String(data.time), ss.getSpreadsheetTimeZone(), "yyyy-MM-dd HH:mm");
    } catch (err) {
      time = new Date();
    }

    sheet.appendRow([
      time,
      clean(data.nickname),
      clean(data.pid),
      clean(data.title),
      clean(data.genre),
      toNum(data.attempt),
      toNum(data.seconds),
      toNum(data.correct),
      clean(data.wrongTypes),
      clean(data.answers),
      data.understood === "" || data.understood == null ? "" : toNum(data.understood),
      rid
    ]);
    sheet.getRange(sheet.getLastRow(), 1).setNumberFormat("yyyy-mm-dd hh:mm");
    sheet.getRange(sheet.getLastRow(), 11).setNumberFormat("0%");
    return reply("ok");
  } finally {
    lock.releaseLock();
  }
}

/** 用瀏覽器打開部署網址時，看到這行就代表部署成功 */
function doGet() {
  return reply("英文閱讀紀錄：部署成功，等待網頁送資料。");
}

/** 家長可以先手動執行一次：建立工作表，並完成授權 */
function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    throw new Error("找不到試算表：這份程式要從試算表選單「擴充功能 → Apps Script」打開後貼上，不能在 script.google.com 另外新建。");
  }
  ensureLogSheet(ss);
  ensureSummarySheet(ss);
  Logger.log("完成：已建立「" + LOG_SHEET + "」和「" + SUMMARY_SHEET + "」工作表（試算表：" + ss.getName() + "）");
}

function ensureLogSheet(ss) {
  let sheet = ss.getSheetByName(LOG_SHEET);
  if (!sheet) {
    sheet = ss.insertSheet(LOG_SHEET, 0);
    sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight("bold");
    sheet.setFrozenRows(1);
    sheet.hideColumns(12);
    sheet.setColumnWidth(1, 140);
    sheet.setColumnWidth(4, 220);
    // 刪掉新試算表預設的空白「工作表1」
    ss.getSheets().forEach(function (s) {
      if (s.getName() !== LOG_SHEET && s.getName() !== SUMMARY_SHEET &&
          s.getLastRow() === 0 && ss.getSheets().length > 1) {
        ss.deleteSheet(s);
      }
    });
  }
  // 舊版欄名「看不懂的字數」改成「看懂程度」
  if (sheet.getRange(1, 11).getValue() === "看不懂的字數") {
    sheet.getRange(1, 11).setValue("看懂程度");
    sheet.getRange("K2:K").setNumberFormat("0%");
  }
  return sheet;
}

/** 每週摘要被清空或算錯時，手動執行一次：重寫公式，並刪掉「紀錄」裡清空後留下的空白列 */
function rebuildSummary() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const log = ensureLogSheet(ss);
  let removed = 0;
  for (let r = log.getLastRow(); r >= 2; r--) {
    const row = log.getRange(r, 1, 1, HEADERS.length - 1).getValues()[0];
    if (row.every(function (v) { return v === ""; })) {
      log.deleteRow(r);
      removed++;
    }
  }
  let sheet = ss.getSheetByName(SUMMARY_SHEET);
  if (!sheet) sheet = ss.insertSheet(SUMMARY_SHEET);
  writeSummaryFormulas(sheet);
  Logger.log("完成：已重寫「" + SUMMARY_SHEET + "」公式，刪掉「" + LOG_SHEET + "」空白列 " + removed + " 列");
}

function ensureSummarySheet(ss) {
  let sheet = ss.getSheetByName(SUMMARY_SHEET);
  if (sheet) {
    // 公式被清掉時自動補回
    if (sheet.getRange("A2").getFormula() === "") {
      writeSummaryFormulas(sheet);
      return sheet;
    }
    // 舊版欄名「平均看不懂字數」改成「平均看懂程度」
    if (sheet.getRange("E1").getValue() === "平均看不懂字數") {
      sheet.getRange("E1").setValue("平均看懂程度");
      sheet.getRange("E2:E").setNumberFormat("0%");
    }
    return sheet;
  }
  sheet = ss.insertSheet(SUMMARY_SHEET);
  writeSummaryFormulas(sheet);
  return sheet;
}

function writeSummaryFormulas(sheet) {
  sheet.clearContents();
  sheet.protect().setDescription("公式自動計算，請不要修改").setWarningOnly(true);
  sheet.getProtections(SpreadsheetApp.ProtectionType.SHEET).slice(1)
    .forEach(function (p) { p.remove(); });

  const L = "'" + LOG_SHEET + "'!";
  const head = ["週（從週一起）", "練習次數", "平均答對率", "平均用時", "平均看懂程度"]
    .concat(TYPES);
  sheet.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight("bold");
  sheet.getRange(1, 6).setNote("以下各欄：該週這種題型答錯的題數");
  sheet.setFrozenRows(1);

  // 用 MAP 對每一週算一次；週的列表由紀錄自動長出（新的在上）
  const inWeek = function (w) {
    return L + "$A$2:$A,\">=\"&" + w + "," + L + "$A$2:$A,\"<\"&(" + w + "+7)";
  };
  sheet.getRange("A2").setFormula(
    "=IFERROR(SORT(UNIQUE(FILTER(INT(" + L + "A2:A)-WEEKDAY(" + L + "A2:A,3)," + L + "A2:A<>\"\")),1,FALSE),\"（還沒有紀錄）\")");
  sheet.getRange("B2").setFormula(
    "=MAP(A2:A,LAMBDA(w,IF(ISNUMBER(w),COUNTIFS(" + inWeek("w") + "),\"\")))");
  sheet.getRange("C2").setFormula(
    "=MAP(A2:A,LAMBDA(w,IF(ISNUMBER(w),AVERAGEIFS(" + L + "$H$2:$H," + inWeek("w") + ")/5,\"\")))");
  sheet.getRange("D2").setFormula(
    "=MAP(A2:A,LAMBDA(w,IF(ISNUMBER(w),AVERAGEIFS(" + L + "$G$2:$G," + inWeek("w") + ")/86400,\"\")))");
  sheet.getRange("E2").setFormula(
    "=MAP(A2:A,LAMBDA(w,IF(ISNUMBER(w),IFERROR(AVERAGEIFS(" + L + "$K$2:$K," + inWeek("w") + "),\"\"),\"\")))");

  TYPES.forEach(function (t, i) {
    const col = 6 + i;
    const hdr = sheet.getRange(1, col).getA1Notation().replace(/(\D+)(\d+)/, "$$$1$$$2");
    // 計算該週「錯題題型」欄位裡這個題型出現幾次（同篇錯兩題同型算 2 次）
    const f = "=MAP($A$2:$A,LAMBDA(w,IF(ISNUMBER(w),SUMPRODUCT((" + L + "$A$2:$A>=w)*(" + L + "$A$2:$A<w+7)*" +
      "(LEN(" + L + "$I$2:$I)-LEN(SUBSTITUTE(" + L + "$I$2:$I," + hdr + ",\"\")))/LEN(" + hdr + ")),\"\")))";
    sheet.getRange(2, col).setFormula(f);
  });

  sheet.getRange("A2:A").setNumberFormat("yyyy-mm-dd");
  sheet.getRange("C2:C").setNumberFormat("0%");
  sheet.getRange("D2:D").setNumberFormat("[m]:ss");
  sheet.getRange("E2:E").setNumberFormat("0%");
  sheet.setColumnWidth(1, 130);
}

function clean(v) {
  // 避免以 = + - @ 開頭的文字被當成公式
  const s = v == null ? "" : String(v).slice(0, 200);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}
function toNum(v) {
  const n = Number(v);
  return isFinite(n) ? n : "";
}
function reply(text) {
  return ContentService.createTextOutput(text).setMimeType(ContentService.MimeType.TEXT);
}
