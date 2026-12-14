(function () {
  "use strict";

  var CFG = window.APP_CONFIG || {};
  var TARGET = CFG.TARGET_SECONDS || 480;
  var LETTERS = ["A", "B", "C", "D"];
  var TYPE_HINT = {
    "主旨": "問整篇文章主要在講什麼",
    "細節": "答案在文章裡直接寫出來，找到那一句就能答",
    "推論": "文章沒有直接寫，要從線索推想",
    "字義": "猜某個字或片語在文章裡的意思",
    "指涉": "問 it、they、this 這類字指的是什麼",
    "計算": "要用文章裡的數字算出答案",
    "圖表": "要看懂表格、時刻表或條列的資訊"
  };
  var KEY = { name: "er_nickname", history: "er_history", queue: "er_queue", today: "er_today" };

  var passages = [];
  var retired = {};     // 已撤下的篇號（questions.json 的 retired）
  var byId = {};
  var quiz = null;      // 目前作答狀態
  var timerId = null;
  var sending = false;

  // ---------- 小工具 ----------
  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function load(key, def) {
    try { var v = localStorage.getItem(key); return v == null ? def : JSON.parse(v); }
    catch (e) { return def; }
  }
  function save(key, val) { localStorage.setItem(key, JSON.stringify(val)); }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function localStamp(d) {
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes());
  }
  function todayKey() { return localStamp(new Date()).slice(0, 10); }
  function mmss(sec) { return pad(Math.floor(sec / 60)) + ":" + pad(sec % 60); }
  function durationText(sec) {
    var m = Math.floor(sec / 60), s = sec % 60;
    return (m ? m + " 分 " : "") + s + " 秒";
  }
  function makeId() {
    return Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
  }
  function paragraphs(text, container) {
    container.innerHTML = "";
    String(text).split(/\n\s*\n/).forEach(function (para) {
      container.appendChild(el("p", null, para));
    });
  }
  function show(viewId) {
    ["view-name", "view-home", "view-quiz", "view-result", "loading"].forEach(function (id) {
      $(id).hidden = id !== viewId;
    });
    if (viewId !== "view-result") stopSpeech();
    window.scrollTo(0, 0);
  }

  // ---------- 紀錄統計 ----------
  function history() { return load(KEY.history, []); }
  function attemptsOf(pid) { return history().filter(function (h) { return h.pid === pid; }); }
  // 做過的文章（題庫撤下的，或這支手機上做過的）不再出現、不能重做
  function isRetired(pid) { return !!retired[pid] || attemptsOf(pid).length > 0; }
  function openPassages() { return passages.filter(function (p) { return !isRetired(p.id); }); }

  function bestOf(pid) {
    var list = attemptsOf(pid);
    if (!list.length) return null;
    return Math.max.apply(null, list.map(function (h) { return h.correct; }));
  }

  var DAILY = 2;   // 每天的練習篇數

  // 從還沒做過、也沒撤下的文章隨機挑一篇；exclude 裡的不挑。都做完了就不挑
  function pickOne(exclude) {
    var pool = openPassages().filter(function (p) { return exclude.indexOf(p.id) < 0; });
    if (!pool.length) return null;
    return pool[Math.floor(Math.random() * pool.length)].id;
  }

  function pickToday() {
    var t = load(KEY.today, null);
    var pids = [];
    if (t && t.date === todayKey()) {
      pids = (t.pids || (t.pid ? [t.pid] : [])).filter(function (id) {
        return byId[id] && (!isRetired(id) || doneToday(id));
      });
    }
    while (pids.length < DAILY) {
      var id = pickOne(pids);
      if (!id) break;
      pids.push(id);
    }
    save(KEY.today, { date: todayKey(), pids: pids });
    return pids;
  }

  // ---------- 首頁 ----------
  function doneToday(pid) {
    return history().some(function (h) { return h.pid === pid && h.time.slice(0, 10) === todayKey(); });
  }

  function renderHome() {
    var name = load(KEY.name, "");
    $("hello").textContent = name + "，今天讀兩篇吧！";

    var box = $("today-list");
    box.innerHTML = "";
    var picks = pickToday();
    picks.forEach(function (pid, i) {
      var p = byId[pid];
      var done = doneToday(pid);
      var card = el("div", "card today");
      card.appendChild(el("div", "label", "今天的練習 " + (i + 1) + (done ? "（已完成 ✓）" : "")));
      card.appendChild(el("div", "today-title", p.title));
      var best = bestOf(pid);
      card.appendChild(el("div", "muted small", p.id + "｜" + p.genre + (best === null ? "｜新的一篇" : "｜答對 " + best + "/5")));
      if (!done) {
        var btn = el("button", "btn block primary", "開始練習 " + (i + 1));
        btn.type = "button";
        btn.onclick = function () { startQuiz(pid); };
        card.appendChild(btn);
      }
      box.appendChild(card);
    });
    if (!picks.length) {
      box.appendChild(el("div", "card today muted", "題庫裡的文章都做完了，新文章很快就會加進來！"));
    }

    // 個人紀錄
    var hist = history();
    var done = {};
    var totalCorrect = 0, typeCount = {};
    hist.forEach(function (h) {
      done[h.pid] = true;
      totalCorrect += h.correct;
      (h.wrongTypes || []).forEach(function (t) { typeCount[t] = (typeCount[t] || 0) + 1; });
    });
    $("st-done").textContent = Object.keys(done).length + "/" + passages.length;
    $("st-rate").textContent = hist.length ? Math.round(totalCorrect / (hist.length * 5) * 100) + "%" : "–";
    var weak = Object.keys(typeCount).sort(function (a, b) { return typeCount[b] - typeCount[a]; })[0];
    $("st-weak").textContent = weak || "–";

    // 題庫列表
    var ul = $("plist");
    ul.innerHTML = "";
    openPassages().forEach(function (p) {
      var li = el("li");
      var b = el("button");
      b.type = "button";
      b.appendChild(el("span", "pid", p.id.replace(/^r/, "")));
      var main = el("span", "pmain");
      main.appendChild(el("span", "ptl", p.title));
      main.appendChild(el("span", "pgenre", p.genre));
      b.appendChild(main);
      var best = bestOf(p.id);
      var badge = el("span", "best" + (best === null ? " none" : best === 5 ? " full" : ""), best === null ? "未做" : "最佳 " + best + "/5");
      b.appendChild(badge);
      b.onclick = function () { startQuiz(p.id); };
      li.appendChild(b);
      ul.appendChild(li);
    });

    show("view-home");
    updateSyncBar();
  }

  // ---------- 作答 ----------
  function startQuiz(pid) {
    var p = byId[pid];
    quiz = { p: p, answers: [null, null, null, null, null], start: null, submitted: false };
    $("quiz-title").textContent = p.title;
    $("quiz-genre").textContent = p.id + "｜" + p.genre;
    $("intro").hidden = false;
    $("passage-wrap").hidden = true;
    $("show-passage-btn").hidden = true;
    $("qlist").hidden = true;
    $("submit-wrap").hidden = true;
    $("timer").textContent = "00:00";
    $("timer").classList.remove("over");
    paragraphs(p.passage, $("passage"));
    renderQuestions();
    $("sync-bar").hidden = true;
    show("view-quiz");
  }

  function renderQuestions() {
    var ol = $("qlist");
    ol.innerHTML = "";
    quiz.p.questions.forEach(function (q, qi) {
      var li = el("li");
      var qt = el("div", "qtext");
      qt.appendChild(el("span", "qnum", (qi + 1) + "."));
      qt.appendChild(document.createTextNode(q.q));
      li.appendChild(qt);
      var opts = el("div", "opts");
      q.options.forEach(function (o, oi) {
        var b = el("button", "opt");
        b.type = "button";
        b.appendChild(el("span", "letter", LETTERS[oi]));
        b.appendChild(el("span", null, o));
        b.onclick = function () {
          quiz.answers[qi] = oi;
          Array.prototype.forEach.call(opts.children, function (c, ci) {
            c.classList.toggle("selected", ci === oi);
            c.setAttribute("aria-pressed", ci === oi ? "true" : "false");
          });
          updateSubmit();
        };
        opts.appendChild(b);
      });
      li.appendChild(opts);
      ol.appendChild(li);
    });
    updateSubmit();
  }

  function updateSubmit() {
    var left = quiz.answers.filter(function (a) { return a === null; }).length;
    $("submit-btn").disabled = left > 0;
    $("submit-hint").textContent = left > 0 ? "還有 " + left + " 題沒選，5 題都選完才能送出" : "都選好了，可以送出";
  }

  function tick() {
    var sec = Math.floor((Date.now() - quiz.start) / 1000);
    $("timer").textContent = mmss(sec);
    $("timer").classList.toggle("over", sec > TARGET);
  }

  $("start-btn").onclick = function () {
    quiz.start = Date.now();
    clearInterval(timerId);
    timerId = setInterval(tick, 1000);
    $("intro").hidden = true;
    $("qlist").hidden = false;
    $("show-passage-btn").hidden = false;
    $("submit-wrap").hidden = false;
    window.scrollTo(0, 0);
  };

  $("show-passage-btn").onclick = function () {
    $("passage-wrap").hidden = false;
    $("show-passage-btn").hidden = true;
    $("passage-wrap").scrollIntoView({ behavior: "smooth", block: "start" });
  };

  $("quiz-back").onclick = function () {
    if (quiz && quiz.start && !confirm("還沒送出，確定要離開嗎？這次作答不會記錄。")) return;
    clearInterval(timerId);
    renderHome();
  };

  $("submit-btn").onclick = function () {
    if (quiz.answers.indexOf(null) !== -1 || quiz.submitted) return;
    quiz.submitted = true;
    clearInterval(timerId);
    var p = quiz.p;
    var seconds = Math.max(0, Math.round((Date.now() - quiz.start) / 1000));
    var correct = 0, wrongTypes = [];
    p.questions.forEach(function (q, i) {
      if (quiz.answers[i] === q.answer) correct++;
      else wrongTypes.push(q.type);
    });
    var now = new Date();
    var attempt = attemptsOf(p.id).length + 1;
    var rec = {
      rid: makeId(), pid: p.id, attempt: attempt, seconds: seconds, correct: correct,
      answers: quiz.answers.slice(), wrongTypes: wrongTypes, time: localStamp(now)
    };
    var hist = history();
    hist.push(rec);
    save(KEY.history, hist);

    // 先放進待傳佇列（看懂程度等學生選完再一起送）
    var payload = {
      passcode: CFG.PASSCODE || "",
      rid: rec.rid,
      time: rec.time,
      nickname: load(KEY.name, ""),
      pid: p.id,
      title: p.title,
      genre: p.genre,
      attempt: attempt,
      seconds: seconds,
      correct: correct,
      wrongTypes: wrongTypes.join("、"),
      answers: rec.answers.map(function (a) { return LETTERS[a]; }).join(","),
      understood: ""
    };
    var queue = load(KEY.queue, []);
    queue.push(payload);
    save(KEY.queue, queue);

    quiz.rec = rec;
    renderResult();
  };

  // ---------- 結果 ----------
  function renderResult() {
    var p = quiz.p, rec = quiz.rec;
    $("res-title").textContent = p.title;
    $("res-score").textContent = rec.correct;
    $("res-time").textContent = "用時 " + durationText(rec.seconds) + (rec.seconds > TARGET ? "（超過目標 8 分鐘）" : "");
    $("res-attempt").textContent = "第 " + rec.attempt + " 次作答";

    $("unknown-card").hidden = false;
    selectLevel(null);
    $("send-status").hidden = true;

    var ol = $("res-list");
    ol.innerHTML = "";
    p.questions.forEach(function (q, qi) {
      var mine = rec.answers[qi], ok = mine === q.answer;
      var li = el("li");
      var qt = el("div", "qtext");
      qt.appendChild(el("span", "mark " + (ok ? "ok" : "bad"), ok ? "○" : "✕"));
      qt.appendChild(el("span", "qnum", (qi + 1) + "."));
      qt.appendChild(document.createTextNode(q.q));
      qt.appendChild(el("span", "tag", "題型：" + q.type));
      li.appendChild(qt);
      var opts = el("div", "opts");
      q.options.forEach(function (o, oi) {
        var cls = "opt";
        if (oi === q.answer) cls += " correct";
        else if (oi === mine) cls += " wrong";
        var d = el("div", cls);
        d.appendChild(el("span", "letter", LETTERS[oi]));
        var txt = o;
        if (oi === mine) txt += "（你的答案）";
        else if (oi === q.answer) txt += "（正確答案）";
        d.appendChild(el("span", null, txt));
        opts.appendChild(d);
      });
      li.appendChild(opts);
      var ex = el("div", "explain");
      ex.appendChild(el("b", null, (ok ? "答對了！" : "正確答案是 " + LETTERS[q.answer]) + "｜詳解"));
      if (TYPE_HINT[q.type]) ex.appendChild(el("span", "type-hint", q.type + "題：" + TYPE_HINT[q.type]));
      ex.appendChild(document.createTextNode(q.explain));
      li.appendChild(ex);
      ol.appendChild(li);
    });

    paragraphs(p.passage, $("res-passage"));
    paragraphs(p.translation, $("res-translation"));
    var tb = $("res-vocab");
    tb.innerHTML = "";
    (p.vocab || []).forEach(function (v) {
      var tr = el("tr");
      tr.appendChild(el("td", null, v[0]));
      tr.appendChild(el("td", null, v[1]));
      tb.appendChild(tr);
    });
    Array.prototype.forEach.call(document.querySelectorAll("#view-result details"), function (d) { d.open = false; });

    $("speak-btn").hidden = !("speechSynthesis" in window) || typeof SpeechSynthesisUtterance === "undefined";
    $("speak-btn").textContent = "🔊 朗讀文章";
    show("view-result");
  }

  var chosenLevel = null;
  function selectLevel(v) {
    chosenLevel = v;
    Array.prototype.forEach.call(document.querySelectorAll("#levels .level"), function (btn) {
      var on = v !== null && Number(btn.getAttribute("data-v")) === v;
      btn.classList.toggle("selected", on);
      btn.setAttribute("aria-checked", on ? "true" : "false");
    });
    $("unk-send").disabled = v === null;
  }
  Array.prototype.forEach.call(document.querySelectorAll("#levels .level"), function (btn) {
    btn.onclick = function () { selectLevel(Number(btn.getAttribute("data-v"))); };
  });

  function finishUnknown(value) {
    var rid = quiz.rec.rid;
    var queue = load(KEY.queue, []);
    queue.forEach(function (item) { if (item.rid === rid) item.understood = value; });
    save(KEY.queue, queue);
    $("unknown-card").hidden = true;
    var st = $("send-status");
    st.hidden = false;
    st.className = "send-status card";
    st.textContent = "記錄中…";
    flushQueue().then(function () {
      var pending = load(KEY.queue, []).some(function (i) { return i.rid === rid; });
      if (!pending) {
        st.className = "send-status card ok";
        st.textContent = "✓ 已記錄";
      } else if (!CFG.SCRIPT_URL) {
        st.className = "send-status card wait";
        st.textContent = "紀錄先存在這台手機，下次開啟會自動補上。";
      } else {
        st.className = "send-status card wait";
        st.textContent = "紀錄先存在這台手機，下次開啟會自動補上。";
      }
    });
  }
  $("unk-send").onclick = function () { if (chosenLevel !== null) finishUnknown(chosenLevel); };
  $("unk-skip").onclick = function () { finishUnknown(""); };

  function leaveResult(next) {
    // 沒選也沒略過就離開：照原樣（看懂程度留空）送出
    if (!$("unknown-card").hidden) finishUnknown("");
    next();
  }
  $("home-btn").onclick = function () { leaveResult(renderHome); };
  $("result-back").onclick = function () { leaveResult(renderHome); };

  // ---------- 朗讀 ----------
  var speaking = false;
  function stopSpeech() {
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    speaking = false;
    if ($("speak-btn")) $("speak-btn").textContent = "🔊 朗讀文章";
  }
  $("speak-btn").onclick = function () {
    if (speaking) { stopSpeech(); return; }
    var synth = window.speechSynthesis;
    synth.cancel();
    var text = quiz.p.passage.replace(/•/g, "");
    var u = new SpeechSynthesisUtterance(text);
    u.lang = "en-US";
    u.rate = 0.9;
    var voices = synth.getVoices();
    var v = voices.filter(function (x) { return x.lang === "en-US"; })[0] ||
            voices.filter(function (x) { return /^en/i.test(x.lang); })[0];
    if (v) u.voice = v;
    u.onend = u.onerror = function () { speaking = false; $("speak-btn").textContent = "🔊 朗讀文章"; };
    speaking = true;
    $("speak-btn").textContent = "⏹ 停止朗讀";
    synth.speak(u);
  };

  // ---------- 傳送 ----------
  function sendOne(item) {
    return fetch(CFG.SCRIPT_URL, {
      method: "POST",
      mode: "no-cors",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(item)
    });
  }

  function flushQueue() {
    if (sending || !CFG.SCRIPT_URL) return Promise.resolve();
    var queue = load(KEY.queue, []);
    if (!queue.length) return Promise.resolve();
    sending = true;
    var chain = Promise.resolve();
    queue.forEach(function (item) {
      chain = chain.then(function () {
        return sendOne(item).then(function () {
          // 成功：從佇列移除（重新讀取，避免蓋掉剛加入的資料）
          var q = load(KEY.queue, []).filter(function (i) { return i.rid !== item.rid; });
          save(KEY.queue, q);
        }, function () { /* 失敗就留著，下次再送 */ });
      });
    });
    return chain.then(function () { sending = false; updateSyncBar(); },
                      function () { sending = false; updateSyncBar(); });
  }

  function updateSyncBar() {
    var bar = $("sync-bar");
    var n = load(KEY.queue, []).length;
    if (!n || $("view-home").hidden) { bar.hidden = true; return; }
    bar.hidden = false;
    bar.textContent = "有 " + n + " 筆紀錄先存在這台手機，下次開啟會自動補上。";
  }

  // ---------- 啟動 ----------
  $("name-form").onsubmit = function (e) {
    e.preventDefault();
    var v = $("name-input").value.trim();
    if (!v) return;
    save(KEY.name, v);
    renderHome();
  };

  fetch("questions.json", { cache: "no-cache" })
    .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then(function (data) {
      passages = data.passages || [];
      passages.forEach(function (p) { byId[p.id] = p; });
      (data.retired || []).forEach(function (id) { retired[id] = true; });
      if (!load(KEY.name, "")) show("view-name");
      else renderHome();
      flushQueue();
    })
    .catch(function () {
      $("loading").textContent = "題庫載入失敗，請檢查網路後重新整理。";
    });
})();
