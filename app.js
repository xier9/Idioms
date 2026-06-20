const TOTAL_WEEKS = 16;
const GROUPS_PER_WEEK = 6;
const STORAGE_KEY = "idiom-progress-v1";
const CUSTOM_CONTENT_KEY = "idiom-custom-content-v1";

const defaultState = {
  current: { week: 1, group: 1, view: "learn" },
  settings: {
    startDate: toISODate(new Date()),
    notificationsEnabled: false,
    sentNotifications: {}
  },
  progress: {},
  logs: []
};

let state = loadState();
let customContent = loadCustomContent();
let curriculum = buildCurriculum();
let expandedMeanings = new Set();
let quizSession = null;
let quizResult = null;
let readSession = null;
let toastTimer = 0;

const main = document.querySelector("#main");
const weekPicker = document.querySelector("#weekPicker");
const groupPicker = document.querySelector("#groupPicker");
const scheduleSummary = document.querySelector("#scheduleSummary");

document.addEventListener("DOMContentLoaded", () => {
  registerServiceWorker();
  hydrateSelectors();
  attachEvents();
  render();
  setInterval(tickReadingTime, 1000);
  setInterval(runNotificationScheduler, 30000);
  runNotificationScheduler();
});

window.addEventListener("beforeunload", () => {
  stopReadSession();
  saveState();
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    stopReadSession();
    saveState();
  } else {
    maybeStartReadSession();
  }
});

function attachEvents() {
  document.querySelector(".selectors").addEventListener("click", (event) => {
    const weekButton = event.target.closest("[data-week-select]");
    const groupButton = event.target.closest("[data-group-select]");

    if (weekButton) {
      state.current.week = Number(weekButton.dataset.weekSelect);
      state.current.group = 1;
      quizSession = null;
      quizResult = null;
      render();
    }

    if (groupButton) {
      state.current.group = Number(groupButton.dataset.groupSelect);
      quizSession = null;
      quizResult = null;
      render();
    }
  });

  document.querySelector(".bottom-nav").addEventListener("click", (event) => {
    const button = event.target.closest("[data-view]");
    if (!button) return;
    state.current.view = button.dataset.view;
    quizSession = null;
    quizResult = null;
    render();
  });

  main.addEventListener("click", (event) => {
    const target = event.target;
    const speakButton = target.closest("[data-speak]");
    const toggleButton = target.closest("[data-toggle-meaning]");
    const startQuizButton = target.closest("[data-start-quiz]");
    const answerButton = target.closest("[data-answer]");
    const goLearnButton = target.closest("[data-go-learn]");
    const goQuizButton = target.closest("[data-go-quiz]");
    const dashboardRow = target.closest("[data-open-group]");
    const exportButton = target.closest("[data-export]");
    const notifyButton = target.closest("[data-enable-notifications]");
    const checkStageButton = target.closest("[data-check-stage]");
    const checkWeekButton = target.closest("[data-check-week]");
    const resetButton = target.closest("[data-reset-progress]");

    if (speakButton) speak(speakButton.dataset.speak);
    if (toggleButton) toggleMeaning(toggleButton.dataset.toggleMeaning);
    if (startQuizButton) startQuiz(currentGroup().id);
    if (answerButton) answerQuestion(answerButton.dataset.answer);
    if (goLearnButton) goToCurrentGroup("learn");
    if (goQuizButton) goToCurrentGroup("quiz");
    if (dashboardRow) openGroup(dashboardRow.dataset.openGroup);
    if (exportButton) exportData();
    if (notifyButton) enableNotifications();
    if (checkStageButton) runManualStageCheck();
    if (checkWeekButton) runManualWeekCheck();
    if (resetButton) resetLearningData();
  });

  main.addEventListener("change", (event) => {
    const familiarInput = event.target.closest("[data-familiar]");
    const startDateInput = event.target.closest("[data-start-date]");
    const importInput = event.target.closest("[data-import]");

    if (familiarInput) {
      setFamiliar(familiarInput.dataset.familiar, familiarInput.checked);
    }

    if (startDateInput) {
      state.settings.startDate = startDateInput.value || toISODate(new Date());
      state.settings.sentNotifications = {};
      saveState();
      render();
    }

    if (importInput && importInput.files[0]) {
      importData(importInput.files[0]);
      importInput.value = "";
    }
  });
}

function hydrateSelectors() {
  weekPicker.innerHTML = Array.from({ length: TOTAL_WEEKS }, (_, index) => {
    const week = index + 1;
    return `<button class="picker-btn" type="button" data-week-select="${week}">${week}</button>`;
  }).join("");

  groupPicker.innerHTML = Array.from({ length: GROUPS_PER_WEEK }, (_, index) => {
    const group = index + 1;
    return `<button class="picker-btn" type="button" data-group-select="${group}">${group}</button>`;
  }).join("");
}

function render() {
  document.querySelectorAll("[data-week-select]").forEach((button) => {
    const active = Number(button.dataset.weekSelect) === state.current.week;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  document.querySelectorAll("[data-group-select]").forEach((button) => {
    const active = Number(button.dataset.groupSelect) === state.current.group;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  document.querySelectorAll(".nav-item").forEach((button) => {
    button.classList.toggle("active", button.dataset.view === state.current.view);
  });

  scheduleSummary.textContent = scheduleLabel();
  stopReadSession();

  const view = state.current.view;
  if (view === "learn") renderLearn();
  if (view === "quiz") renderQuiz();
  if (view === "dashboard") renderDashboard();
  if (view === "data") renderData();

  maybeStartReadSession();
  saveState();
}

function renderLearn() {
  const group = currentGroup();
  const progress = progressFor(group.id);

  if (!group.available) {
    main.innerHTML = emptyPanel(group, "這組資料尚未新增", "後續 14 週資料可用資料匯入功能加入，或直接補進 data.js。");
    return;
  }

  const learnedCount = group.idioms.filter((idiom) => progress.familiarity[idiom.text]).length;
  main.innerHTML = `
    <section class="panel">
      <div class="panel-head">
        <div>
          <h2>${escapeHTML(group.title)}</h2>
          <p class="subtle">點成語可朗讀，右側按鈕可展開解釋。</p>
        </div>
        <div class="toolbar">
          <button class="btn primary" type="button" data-go-quiz>開始測驗</button>
        </div>
      </div>
      <div class="content">
        <div class="stats-row">
          ${statCard("閱讀時間", formatDuration(progress.readingSeconds))}
          ${statCard("熟悉成語", `${learnedCount} / ${group.idioms.length}`)}
          ${statCard("測驗次數", String(progress.quizAttempts.length))}
          ${statCard("最佳分數", `${progress.bestScore || 0}`)}
        </div>
        <div class="idiom-list">
          ${group.idioms.map((idiom) => idiomCard(idiom, progress)).join("")}
        </div>
      </div>
    </section>
  `;
}

function renderQuiz() {
  const group = currentGroup();
  const progress = progressFor(group.id);

  if (!group.available) {
    main.innerHTML = emptyPanel(group, "這組資料尚未新增", "匯入題庫後即可啟用測驗。");
    return;
  }

  if (quizResult && quizResult.groupId === group.id) {
    renderQuizResult(group, quizResult);
    return;
  }

  if (!quizSession || quizSession.groupId !== group.id) {
    main.innerHTML = `
      <section class="panel">
        <div class="panel-head">
          <div>
            <h2>${escapeHTML(group.title)}測驗</h2>
            <p class="subtle">題目每次隨機出現，需 100 分才通過本組。</p>
          </div>
        </div>
        <div class="content empty">
          <div>
            <h3>準備好了嗎？</h3>
            <p class="subtle">上方出現題目，下方列出本組 10 個成語。</p>
          </div>
          <button class="btn primary" type="button" data-start-quiz>開始測驗</button>
          <p class="subtle">目前最佳分數：${progress.bestScore || 0}</p>
        </div>
      </section>
    `;
    return;
  }

  const current = quizSession.questions[quizSession.index];
  main.innerHTML = `
    <section class="panel">
      <div class="panel-head">
        <div>
          <h2>${escapeHTML(group.title)}測驗</h2>
          <p class="subtle">${quizSession.index + 1} / ${quizSession.questions.length}</p>
        </div>
      </div>
      <div class="content">
        <div class="question-box">
          <p class="question-index">請點選下方正確成語</p>
          <p class="question-text">${escapeHTML(current.prompt)}</p>
        </div>
        <div class="quiz-options">
          ${Object.entries(group.quiz.options).map(([letter, idiom]) => `
            <button class="option" type="button" data-answer="${letter}">
              ${letter}. ${escapeHTML(idiom)}
            </button>
          `).join("")}
        </div>
      </div>
    </section>
  `;
}

function renderQuizResult(group, result) {
  const passed = result.score === 100;
  main.innerHTML = `
    <section class="panel">
      <div class="panel-head">
        <div>
          <h2>${passed ? "本組通過" : "再練一次"}</h2>
          <p class="subtle">${escapeHTML(group.title)}測驗結果</p>
        </div>
        <div class="toolbar">
          <button class="btn primary" type="button" data-start-quiz>再次測驗</button>
          <button class="btn" type="button" data-go-learn>回成語學習</button>
        </div>
      </div>
      <div class="content">
        <div class="result-grid">
          ${statCard("分數", `${result.score}`)}
          ${statCard("答對題數", `${result.correctCount} / ${result.total}`)}
        </div>
        ${passed ? `
          <div class="notice-item">
            <strong>這階段很棒，完成學習</strong>
            <p class="subtle">本組 10 題全部答對。</p>
          </div>
        ` : `
          <div class="wrong-list">
            ${result.wrongs.map((wrong) => wrongItem(group, wrong)).join("")}
          </div>
        `}
      </div>
    </section>
  `;
}

function renderDashboard() {
  const rows = curriculum.map((group) => {
    const progress = progressFor(group.id);
    const wrongs = sortedWrongList(progress).slice(0, 5);
    const status = !group.available ? ["未建資料", "locked"] : progress.passed ? ["已通過", "done"] : ["未完成", "todo"];
    return `
      <tr data-open-group="${group.id}">
        <td>第 ${group.week} 週</td>
        <td>第 ${group.group} 組</td>
        <td><span class="status ${status[1]}">${status[0]}</span></td>
        <td>${formatDuration(progress.readingSeconds)}</td>
        <td>${progress.readingSessions.length}</td>
        <td>${progress.quizAttempts.length}</td>
        <td>${progress.lastQuizAt ? formatDateTime(progress.lastQuizAt) : "尚無"}</td>
        <td>${progress.bestScore || 0}</td>
        <td>${wrongs.length ? wrongs.map(([idiom, count]) => `${escapeHTML(idiom)} ${count}`).join("、") : "尚無"}</td>
      </tr>
    `;
  }).join("");

  const totals = curriculum.reduce((acc, group) => {
    const progress = progressFor(group.id);
    if (group.available) acc.available += 1;
    if (progress.passed) acc.passed += 1;
    acc.readingSeconds += progress.readingSeconds;
    acc.attempts += progress.quizAttempts.length;
    return acc;
  }, { available: 0, passed: 0, readingSeconds: 0, attempts: 0 });

  main.innerHTML = `
    <section class="panel">
      <div class="panel-head">
        <div>
          <h2>Dashboard</h2>
          <p class="subtle">點選任一列可進入該組繼續學習。</p>
        </div>
      </div>
      <div class="content">
        <div class="stats-row">
          ${statCard("已建資料", `${totals.available} / 96`)}
          ${statCard("已通過", `${totals.passed} / 96`)}
          ${statCard("總閱讀", formatDuration(totals.readingSeconds))}
          ${statCard("測驗總次數", String(totals.attempts))}
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>週</th>
                <th>組</th>
                <th>狀態</th>
                <th>閱讀學習時間</th>
                <th>學習長度</th>
                <th>測驗次數</th>
                <th>測驗時間</th>
                <th>分數</th>
                <th>錯誤次數列表</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>
    </section>
  `;
}

function renderData() {
  const activation = getActivationDate(state.settings.startDate);
  const upcoming = nextScheduleEvents(new Date(), 8);
  main.innerHTML = `
    <section class="panel">
      <div class="panel-head">
        <div>
          <h2>資料與通知</h2>
          <p class="subtle">設定開始日期、通知權限，並管理學習紀錄。</p>
        </div>
      </div>
      <div class="content">
        <div class="settings-grid">
          <div class="notice-item">
            <label class="field">
              <span>開始學習日期</span>
              <input type="date" data-start-date value="${escapeHTML(state.settings.startDate)}">
            </label>
            <p class="subtle">通知啟動日：${formatDate(activation)}。週一到週六開始會從下個星期二啟動，週日開始則從當週星期二啟動。</p>
          </div>
          <div class="notice-item">
            <strong>推播提醒</strong>
            <p class="subtle">瀏覽器通知需學生允許。純 GitHub Pages 無後端時，排程會在 App 開啟或 PWA 背景支援時檢查。</p>
            <div class="toolbar">
              <button class="btn primary" type="button" data-enable-notifications>${state.settings.notificationsEnabled ? "通知已啟用" : "啟用通知"}</button>
              <button class="btn" type="button" data-check-stage>立即檢查本階段</button>
              <button class="btn" type="button" data-check-week>立即檢查本週</button>
            </div>
          </div>
        </div>

        <div class="notification-list">
          ${upcoming.map((item) => `
            <div class="notice-item">
              <strong>${formatDateTime(item.date)}</strong>
              <p>${escapeHTML(item.label)}</p>
            </div>
          `).join("")}
        </div>

        <div class="settings-grid" style="margin-top: 16px;">
          <div class="notice-item">
            <strong>學習紀錄</strong>
            <p class="subtle">匯出包含閱讀時間、熟悉度、測驗紀錄、錯題統計與設定。</p>
            <div class="toolbar">
              <button class="btn primary" type="button" data-export>匯出 JSON</button>
              <button class="btn danger" type="button" data-reset-progress>清空紀錄重新開始</button>
            </div>
          </div>
          <div class="notice-item">
            <strong>匯入資料</strong>
            <p class="subtle">可匯入先前備份，也可匯入含 content 陣列的新增題庫。</p>
            <input type="file" accept="application/json,.json" data-import>
          </div>
        </div>
      </div>
    </section>
  `;
}

function idiomCard(idiom, progress) {
  const key = `${currentGroup().id}:${idiom.id}`;
  const open = expandedMeanings.has(key);
  const checked = progress.familiarity[idiom.text] ? "checked" : "";
  return `
    <article class="idiom-card ${open ? "open" : ""}">
      <div class="idiom-row">
        <button class="idiom-word" type="button" data-speak="${escapeAttr(idiom.text)}">${escapeHTML(idiom.text)}</button>
        <button class="icon-btn" type="button" data-toggle-meaning="${escapeAttr(key)}" aria-label="展開或收合解釋">?</button>
        <label class="familiar" aria-label="標記熟悉">
          <input type="checkbox" data-familiar="${escapeAttr(idiom.text)}" ${checked}>
        </label>
      </div>
      <p class="meaning">${escapeHTML(idiom.meaning)}</p>
    </article>
  `;
}

function statCard(label, value) {
  return `<div class="stat"><span class="subtle">${escapeHTML(label)}</span><strong>${escapeHTML(value)}</strong></div>`;
}

function wrongItem(group, wrong) {
  const idiom = group.quiz.options[wrong.answer] || wrong.answer;
  const idiomInfo = group.idioms.find((item) => item.text === idiom);
  return `
    <div class="wrong-item">
      <strong>${escapeHTML(idiom)}</strong>
      <p>${escapeHTML(wrong.prompt)}</p>
      <p class="subtle">正確答案：${escapeHTML(wrong.answer)}。${escapeHTML(idiomInfo?.meaning || "可回到本組成語複習。")}</p>
    </div>
  `;
}

function emptyPanel(group, title, body) {
  return `
    <section class="panel">
      <div class="panel-head">
        <div>
          <h2>${escapeHTML(group.title)}</h2>
          <p class="subtle">16 週 x 6 組課程框架已建立。</p>
        </div>
      </div>
      <div class="empty">
        <div>
          <h3>${escapeHTML(title)}</h3>
          <p class="subtle">${escapeHTML(body)}</p>
        </div>
      </div>
    </section>
  `;
}

function startQuiz(groupId) {
  const group = curriculum.find((item) => item.id === groupId);
  if (!group?.available) return;
  quizResult = null;
  quizSession = {
    groupId,
    startedAt: new Date().toISOString(),
    index: 0,
    questions: shuffle(group.quiz.questions).map((question) => ({ ...question }))
  };
  logEvent("quiz_start", groupId);
  render();
}

function answerQuestion(letter) {
  if (!quizSession) return;
  const group = currentGroup();
  const question = quizSession.questions[quizSession.index];
  const correct = question.answer === letter;
  question.selected = letter;
  question.correct = correct;
  showFeedback(correct);

  window.setTimeout(() => {
    if (quizSession.index < quizSession.questions.length - 1) {
      quizSession.index += 1;
      render();
    } else {
      finishQuiz(group);
    }
  }, 620);
}

function finishQuiz(group) {
  const progress = progressFor(group.id);
  const answers = quizSession.questions.map((question) => ({
    questionId: question.id,
    prompt: question.prompt,
    selected: question.selected,
    answer: question.answer,
    correct: question.correct,
    idiom: group.quiz.options[question.answer] || question.answer
  }));
  const correctCount = answers.filter((answer) => answer.correct).length;
  const score = correctCount * 10;
  const finishedAt = new Date().toISOString();
  const attempt = {
    startedAt: quizSession.startedAt,
    finishedAt,
    durationSeconds: secondsBetween(quizSession.startedAt, finishedAt),
    score,
    answers
  };

  progress.quizAttempts.push(attempt);
  progress.lastQuizAt = finishedAt;
  progress.bestScore = Math.max(progress.bestScore || 0, score);
  progress.passed = progress.passed || score === 100;

  answers.filter((answer) => !answer.correct).forEach((answer) => {
    progress.errorCounts[answer.idiom] = (progress.errorCounts[answer.idiom] || 0) + 1;
  });

  quizResult = {
    groupId: group.id,
    score,
    total: answers.length,
    correctCount,
    wrongs: answers.filter((answer) => !answer.correct)
  };
  quizSession = null;
  logEvent("quiz_finish", group.id, { score });
  saveState();
  render();
}

function toggleMeaning(key) {
  if (expandedMeanings.has(key)) {
    expandedMeanings.delete(key);
  } else {
    expandedMeanings.add(key);
  }
  render();
}

function setFamiliar(idiom, familiar) {
  const group = currentGroup();
  const progress = progressFor(group.id);
  progress.familiarity[idiom] = familiar;
  logEvent("familiarity", group.id, { idiom, familiar });
  saveState();
  render();
}

function speak(text) {
  if (!("speechSynthesis" in window)) {
    toast("這個瀏覽器不支援語音朗讀。");
    return;
  }
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = "zh-TW";
  utterance.rate = 0.86;
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(utterance);
  logEvent("speak", currentGroup().id, { text });
}

function showFeedback(correct) {
  const feedback = document.querySelector("#feedback");
  feedback.className = `feedback show ${correct ? "ok" : "bad"}`;
  feedback.textContent = correct ? "○" : "×";
  window.setTimeout(() => {
    feedback.className = "feedback";
    feedback.textContent = "";
  }, 680);
}

function openGroup(groupId) {
  const group = curriculum.find((item) => item.id === groupId);
  if (!group) return;
  state.current.week = group.week;
  state.current.group = group.group;
  state.current.view = "learn";
  quizSession = null;
  quizResult = null;
  render();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function goToCurrentGroup(view) {
  state.current.view = view;
  quizSession = null;
  quizResult = null;
  render();
}

function maybeStartReadSession() {
  const group = currentGroup();
  if (state.current.view !== "learn" || !group.available || document.hidden) return;
  readSession = {
    groupId: group.id,
    startedAt: new Date().toISOString(),
    seconds: 0
  };
}

function stopReadSession() {
  if (!readSession) return;
  const progress = progressFor(readSession.groupId);
  if (readSession.seconds >= 3) {
    progress.readingSessions.push({
      startedAt: readSession.startedAt,
      endedAt: new Date().toISOString(),
      seconds: readSession.seconds
    });
    logEvent("read_session", readSession.groupId, { seconds: readSession.seconds });
  }
  readSession = null;
}

function tickReadingTime() {
  if (!readSession || document.hidden) return;
  const progress = progressFor(readSession.groupId);
  readSession.seconds += 1;
  progress.readingSeconds += 1;
  if (readSession.seconds % 10 === 0) saveState();
}

function runNotificationScheduler() {
  if (!state.settings.notificationsEnabled) return;
  const event = scheduledEventFor(new Date());
  if (!event) return;
  const key = `${event.type}:${event.week}:${event.stage || "all"}:${toISODate(event.date)}:${event.date.getHours()}:${event.date.getMinutes()}`;
  if (state.settings.sentNotifications[key]) return;
  state.settings.sentNotifications[key] = new Date().toISOString();
  dispatchScheduledNotification(event);
  saveState();
}

function dispatchScheduledNotification(event) {
  if (event.type === "learn") {
    showNotification("成語學習提醒", `第 ${event.week} 週第 ${event.groups.join("、")} 組成語學習時間到了`);
    return;
  }

  if (event.type === "stage") {
    const complete = event.groups.every((groupNumber) => progressFor(groupId(event.week, groupNumber)).passed);
    showNotification("成語測驗檢查", complete ? "這階段很棒，完成學習" : "本階段成語學習尚未完成");
    return;
  }

  if (event.type === "week") {
    const incomplete = Array.from({ length: GROUPS_PER_WEEK }, (_, index) => index + 1)
      .filter((groupNumber) => !progressFor(groupId(event.week, groupNumber)).passed);
    if (incomplete.length === 0) {
      showNotification("成語週進度", "這週的你好棒棒");
    } else {
      showNotification("成語週進度", `本階段第${incomplete.join("、")}組成語學習尚未完成唷，繼續加油還有機會完成唷`);
    }
  }
}

function runManualStageCheck() {
  const event = stageEventForNow();
  dispatchScheduledNotification(event);
}

function runManualWeekCheck() {
  const week = currentProgramWeek(new Date());
  dispatchScheduledNotification({ type: "week", week, date: new Date() });
}

async function enableNotifications() {
  if (!("Notification" in window)) {
    toast("這個瀏覽器不支援通知。");
    return;
  }
  const permission = await Notification.requestPermission();
  state.settings.notificationsEnabled = permission === "granted";
  saveState();
  toast(permission === "granted" ? "通知已啟用。" : "通知未允許。");
  render();
}

function showNotification(title, body) {
  toast(`${title}：${body}`);
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  if (navigator.serviceWorker?.controller) {
    navigator.serviceWorker.controller.postMessage({ type: "SHOW_NOTIFICATION", title, body, tag: title });
  } else {
    new Notification(title, { body, icon: "./icon.svg" });
  }
}

function stageEventForNow() {
  const now = new Date();
  const day = now.getDay();
  const groups = day <= 2 ? [1, 2] : day <= 4 ? [3, 4] : [5, 6];
  return { type: "stage", week: currentProgramWeek(now), stage: groups.join("-"), groups, date: now };
}

function scheduledEventFor(date) {
  if (date < getActivationDate(state.settings.startDate)) return null;
  const day = date.getDay();
  const hour = date.getHours();
  const minute = date.getMinutes();
  const week = currentProgramWeek(date);
  if (week < 1 || week > TOTAL_WEEKS) return null;

  if ([1, 3, 5].includes(day) && hour === 7 && minute === 0) {
    const groups = day === 1 ? [1, 2] : day === 3 ? [3, 4] : [5, 6];
    return { type: "learn", week, stage: groups.join("-"), groups, date };
  }

  if ([2, 4, 6].includes(day) && hour === 20 && minute === 0) {
    const groups = day === 2 ? [1, 2] : day === 4 ? [3, 4] : [5, 6];
    return { type: "stage", week, stage: groups.join("-"), groups, date };
  }

  if (day === 6 && hour === 20 && minute === 10) {
    return { type: "week", week, date };
  }

  return null;
}

function nextScheduleEvents(from, limit) {
  const events = [];
  const start = new Date(from);
  start.setHours(0, 0, 0, 0);

  for (let dayOffset = 0; dayOffset < 42; dayOffset += 1) {
    for (const [hour, minute] of [[7, 0], [20, 0], [20, 10]]) {
      const candidate = new Date(start);
      candidate.setDate(start.getDate() + dayOffset);
      candidate.setHours(hour, minute, 0, 0);
      const event = scheduledEventFor(candidate);
      if (event && candidate >= from) {
        events.push({ date: new Date(candidate), label: eventLabel(event) });
      }
    }
  }

  return events
    .sort((a, b) => a.date - b.date)
    .slice(0, limit);
}

function eventLabel(event) {
  if (event.type === "learn") return `第 ${event.week} 週第 ${event.groups.join("、")} 組學習提醒`;
  if (event.type === "stage") return `第 ${event.week} 週第 ${event.groups.join("、")} 組測驗完成檢查`;
  return `第 ${event.week} 週全部 6 組完成檢查`;
}

function currentProgramWeek(date) {
  const activation = getActivationDate(state.settings.startDate);
  const activationMonday = startOfWeekMonday(activation);
  const dateMonday = startOfWeekMonday(date);
  return Math.floor((dateMonday - activationMonday) / (7 * 24 * 60 * 60 * 1000)) + 1;
}

function getActivationDate(startISO) {
  const start = fromISODate(startISO);
  const day = start.getDay();
  const offset = day === 0 ? 2 : 9 - day;
  start.setDate(start.getDate() + offset);
  start.setHours(0, 0, 0, 0);
  return start;
}

function scheduleLabel() {
  const activation = getActivationDate(state.settings.startDate);
  return `通知自 ${formatDate(activation)} 啟動`;
}

function exportData() {
  const payload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    settings: state.settings,
    progress: state.progress,
    logs: state.logs,
    content: customContent
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `idiom-progress-${toISODate(new Date())}.json`;
  link.click();
  URL.revokeObjectURL(url);
  toast("已匯出學習紀錄。");
}

function importData(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const payload = JSON.parse(String(reader.result));
      if (payload.progress) state.progress = { ...state.progress, ...payload.progress };
      if (payload.settings) state.settings = { ...state.settings, ...payload.settings };
      if (Array.isArray(payload.logs)) state.logs = [...state.logs, ...payload.logs].slice(-3000);
      const importedContent = Array.isArray(payload) ? payload : payload.content;
      if (Array.isArray(importedContent)) {
        customContent = mergeGroups(customContent, importedContent);
        localStorage.setItem(CUSTOM_CONTENT_KEY, JSON.stringify(customContent));
        curriculum = buildCurriculum();
      }
      saveState();
      toast("匯入完成。");
      render();
    } catch (error) {
      toast("匯入失敗，請確認 JSON 格式。");
    }
  };
  reader.readAsText(file);
}

function resetLearningData() {
  const confirmed = window.confirm("確定要清空所有學習紀錄、測驗紀錄、熟悉度與 log，重新開始嗎？題庫資料會保留。");
  if (!confirmed) return;

  stopReadSession();
  state.progress = {};
  state.logs = [];
  state.current = { week: 1, group: 1, view: "learn" };
  state.settings.startDate = toISODate(new Date());
  state.settings.sentNotifications = {};
  expandedMeanings = new Set();
  quizSession = null;
  quizResult = null;
  saveState();
  toast("已清空紀錄，從第 1 週第 1 組重新開始。");
  render();
}

function buildCurriculum() {
  const base = Array.isArray(window.IDIOM_CONTENT) ? window.IDIOM_CONTENT : [];
  const merged = mergeGroups(base, customContent);
  return Array.from({ length: TOTAL_WEEKS * GROUPS_PER_WEEK }, (_, index) => {
    const week = Math.floor(index / GROUPS_PER_WEEK) + 1;
    const group = (index % GROUPS_PER_WEEK) + 1;
    const id = groupId(week, group);
    const item = merged.find((candidate) => candidate.id === id);
    if (item) return normalizeGroup(item);
    return {
      id,
      week,
      group,
      title: `第${week}週 第${group}組`,
      available: false,
      idioms: [],
      quiz: { instruction: "請選出用法正確的成語", options: {}, questions: [] }
    };
  });
}

function normalizeGroup(group) {
  return {
    ...group,
    available: group.available !== false && group.idioms?.length === 10 && group.quiz?.questions?.length === 10,
    title: group.title || `第${group.week}週 第${group.group}組`
  };
}

function mergeGroups(primary, additions) {
  const map = new Map();
  primary.forEach((group) => map.set(group.id, group));
  additions.forEach((group) => map.set(group.id, group));
  return [...map.values()];
}

function currentGroup() {
  return curriculum.find((group) => group.week === state.current.week && group.group === state.current.group);
}

function progressFor(groupIdValue) {
  if (!state.progress[groupIdValue]) {
    state.progress[groupIdValue] = {
      readingSeconds: 0,
      readingSessions: [],
      familiarity: {},
      quizAttempts: [],
      passed: false,
      bestScore: 0,
      lastQuizAt: "",
      errorCounts: {}
    };
  }
  return state.progress[groupIdValue];
}

function sortedWrongList(progress) {
  return Object.entries(progress.errorCounts || {}).sort((a, b) => b[1] - a[1]);
}

function logEvent(type, groupIdValue, detail = {}) {
  state.logs.push({
    type,
    groupId: groupIdValue,
    at: new Date().toISOString(),
    detail
  });
  if (state.logs.length > 3000) state.logs = state.logs.slice(-3000);
}

function loadState() {
  try {
    return { ...structuredClone(defaultState), ...JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}") };
  } catch {
    return structuredClone(defaultState);
  }
}

function loadCustomContent() {
  try {
    const parsed = JSON.parse(localStorage.getItem(CUSTOM_CONTENT_KEY) || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function registerServiceWorker() {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./service-worker.js").catch(() => {});
  }
}

function shuffle(items) {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [copy[index], copy[swapIndex]] = [copy[swapIndex], copy[index]];
  }
  return copy;
}

function groupId(week, group) {
  return `w${week}g${group}`;
}

function toISODate(date) {
  const local = new Date(date);
  local.setMinutes(local.getMinutes() - local.getTimezoneOffset());
  return local.toISOString().slice(0, 10);
}

function fromISODate(iso) {
  const [year, month, day] = String(iso).split("-").map(Number);
  return new Date(year, month - 1, day);
}

function startOfWeekMonday(date) {
  const copy = new Date(date);
  const day = copy.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  copy.setDate(copy.getDate() + diff);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

function secondsBetween(start, end) {
  return Math.max(0, Math.round((new Date(end) - new Date(start)) / 1000));
}

function formatDuration(seconds) {
  const safe = Math.max(0, Number(seconds) || 0);
  const minutes = Math.floor(safe / 60);
  const rest = safe % 60;
  if (minutes < 60) return `${minutes}分${rest}秒`;
  return `${Math.floor(minutes / 60)}時${minutes % 60}分`;
}

function formatDate(date) {
  return new Intl.DateTimeFormat("zh-TW", { month: "2-digit", day: "2-digit", weekday: "short" }).format(date);
}

function formatDateTime(dateInput) {
  return new Intl.DateTimeFormat("zh-TW", {
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit"
  }).format(new Date(dateInput));
}

function escapeHTML(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function escapeAttr(value) {
  return escapeHTML(value);
}

function toast(message) {
  const toastNode = document.querySelector("#toast");
  toastNode.textContent = message;
  toastNode.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastNode.classList.remove("show"), 2800);
}
