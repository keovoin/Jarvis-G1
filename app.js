/* Jarvis standalone — browser Web Speech API only. No backend, no API keys. */
(function () {
  'use strict';

  var chatLog = document.getElementById('chatLog');
  var statusText = document.getElementById('statusText');
  var coreSub = document.getElementById('coreSub');
  var topStatus = document.getElementById('topStatus');
  var wakePill = document.getElementById('wakePill');
  var micNote = document.getElementById('micNote');
  var taskList = document.getElementById('taskList');
  var taskCounter = document.getElementById('taskCounter');
  var composer = document.getElementById('composer');
  var composerInput = document.getElementById('composerInput');
  var voiceMode = document.getElementById('voiceMode');

  var WAKE_WORDS = ['jarvis', 'hey jarvis'];
  var mode = 'standby'; // 'standby' | 'awake'
  var awakeTimer = null;
  var recognition = null;
  var wakeArmed = true; // ON by default; Stop sets it false, Speak sets it true again
  var recognitionRunning = false;
  var lastHeard = '';

  /* ---------- storage ---------- */
  function loadJSON(key, fallback) {
    try { var v = JSON.parse(localStorage.getItem(key) || 'null'); return v === null ? fallback : v; } catch (e) { return fallback; }
  }
  function saveJSON(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {} }

  var messages = loadJSON('jarvis_messages', []);
  var tasks = loadJSON('jarvis_tasks', []);

  /* ---------- replies: Khmer mixed with English, technical terms in English ---------- */
  function replyFor(text) {
    var t = (text || '').toLowerCase();
    if (/(task|todo|to-do)/.test(t) || /ចាំ|ត្រូវធ្វើ|task/.test(t)) {
      var list = tasks.filter(function (x) { return !x.done; });
      if (!list.length) return { km: 'Chyvoin, task របស់អ្នកឥឡូវអត់មានទេ — និយាយ “Jarvis, ចាំថា…” ដើម្បី add task ថ្មី។', en: 'You have no active tasks right now — say “Jarvis, remember…” to add one.' };
      var names = list.map(function (x) { return x.text; }).join(' • ');
      return { km: 'Chyvoin, task របស់អ្នកមាន៖ ' + names, en: 'Your active tasks: ' + names };
    }
    if (/សួស្តី|hello|hi\b|hey/.test(t)) {
      return { km: 'សួស្តី Chyvoin! ខ្ញុំ Jarvis — តើខ្ញុំអាចជួយអ្នកធ្វើអ្វីបាន? អ្នកអាចនិយាយ task, schedule, post, ឬ CV បាន។', en: 'Hello Chyvoin! I am Jarvis — what can I help you with? You can talk about tasks, schedule, posts, or CVs.' };
    }
    if (/tvercv|post|facebook/.test(t)) {
      return { km: 'បានហើយ Chyvoin, ខ្ញុំចាំ post tvercv ហើយ។ Post ថ្ងៃនេះមាន 3 posts៖ 8am, 12:30pm, និង 7pm ទៅ Facebook, LinkedIn និង Telegram។', en: 'Got it, Chyvoin — I noted the tvercv post. Today has 3 posts: 8am, 12:30pm and 7pm to Facebook, LinkedIn and Telegram.' };
    }
    if (/schedule|កាលវិភាគ/.test(t)) {
      return { km: 'Schedule របស់អ្នកគឺ 3 posts ក្នុងមួយថ្ងៃ៖ 8am, 12:30pm, 7pm។ ប្រាប់ខ្ញុំថ្ងៃ និងពេលវេលា ប្រសិនបើអ្នកចង់ add schedule ថ្មី។', en: 'Your schedule is 3 posts a day: 8am, 12:30pm, 7pm. Tell me a day and time if you want to add a new schedule.' };
    }
    return { km: 'បានហើយ Chyvoin, ខ្ញុំឮអ្នកហើយ៖ “' + text + '” — ក្នុង standalone version នេះ ខ្ញុំអាច save task, រាយ task, និងឆ្លើយសំណួរទូទៅបាន។ បើជា task ធំដូចជា post ទៅ Facebook, សូមធ្វើក្នុង Muse panel ដែលជា main។', en: 'Got it, Chyvoin — I heard: “' + text + '”. In this standalone version I can save tasks, list tasks and answer general questions. For big tasks like posting to Facebook, please use the main Muse panel.' };
  }

  function isTaskRequest(text) {
    return /^(jarvis,?\s*)?(ចាំថា|ចាំ|remember|add task|ត្រូវធ្វើ|note that)/i.test(text.trim()) ||
      /ចាំថា|remember this|add (a )?task/i.test(text);
  }
  function extractTask(text) {
    return text.replace(/^(hey\s+)?jarvis,?\s*/i, '')
      .replace(/^(ចាំថា|ចាំ|remember( this)?|add (a )?task:?|ត្រូវធ្វើ|note that)\s*/i, '').trim() || text;
  }

  /* ---------- chat + tasks UI ---------- */
  function addMessage(who, km, en) {
    messages.push({ who: who, km: km, en: en || '', at: Date.now() });
    saveJSON('jarvis_messages', messages.slice(-100));
    renderMessages();
  }
  function renderMessages() {
    chatLog.innerHTML = '';
    messages.forEach(function (m) {
      var div = document.createElement('div');
      div.className = 'msg' + (m.who === 'you' ? ' user' : '');
      var who = document.createElement('div'); who.className = 'who'; who.textContent = m.who === 'you' ? 'YOU' : 'JARVIS';
      var km = document.createElement('div'); km.className = 'km'; km.textContent = m.km;
      div.appendChild(who); div.appendChild(km);
      if (m.en) { var en = document.createElement('div'); en.className = 'en'; en.textContent = m.en; div.appendChild(en); }
      chatLog.appendChild(div);
    });
    chatLog.scrollTop = chatLog.scrollHeight;
  }
  function renderTasks() {
    taskList.innerHTML = '';
    var active = tasks.filter(function (x) { return !x.done; }).length;
    taskCounter.textContent = active + ' TASK ACTIVE';
    tasks.forEach(function (task, i) {
      var li = document.createElement('li');
      if (task.done) li.className = 'done';
      var check = document.createElement('button'); check.type = 'button'; check.textContent = task.done ? '↩' : '✓';
      check.onclick = function () { tasks[i].done = !tasks[i].done; saveJSON('jarvis_tasks', tasks); renderTasks(); };
      var span = document.createElement('span'); span.textContent = task.text;
      var del = document.createElement('button'); del.type = 'button'; del.textContent = '✕';
      del.onclick = function () { tasks.splice(i, 1); saveJSON('jarvis_tasks', tasks); renderTasks(); };
      li.appendChild(check); li.appendChild(span); li.appendChild(del);
      taskList.appendChild(li);
    });
  }
  function addTask(text) {
    tasks.push({ text: text, done: false, at: Date.now() });
    saveJSON('jarvis_tasks', tasks);
    renderTasks();
  }

  /* ---------- speech output ---------- */
  function speak(km, en) {
    if (voiceMode.value === 'off' || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      var voices = window.speechSynthesis.getVoices();
      var wantKm = voiceMode.value !== 'en';
      var voice = null;
      if (wantKm) voice = voices.find(function (v) { return /^km/i.test(v.lang); });
      if (!voice) voice = voices.find(function (v) { return /^en/i.test(v.lang); });
      var text = (wantKm && voice && /^km/i.test(voice.lang)) ? km : (en || km);
      var u = new SpeechSynthesisUtterance(text);
      if (voice) { u.voice = voice; u.lang = voice.lang; }
      window.speechSynthesis.speak(u);
    } catch (e) {}
  }

  function handleCommand(text) {
    if (!text) return;
    addMessage('you', text, '');
    if (isTaskRequest(text)) {
      var taskText = extractTask(text);
      addTask(taskText);
      var r = { km: 'បានហើយ Chyvoin, ខ្ញុំ save task ហើយ៖ ' + taskText, en: 'Done, Chyvoin — I saved the task: ' + taskText };
      addMessage('jarvis', r.km, r.en);
      speak(r.km, r.en);
    } else {
      var reply = replyFor(text);
      addMessage('jarvis', reply.km, reply.en);
      speak(reply.km, reply.en);
    }
    goStandby();
  }

  function setStatus(text, core) {
    statusText.textContent = text;
    if (core) coreSub.textContent = core;
    topStatus.textContent = text.toUpperCase();
  }
  function goStandby() {
    mode = 'standby';
    clearTimeout(awakeTimer);
    wakePill.textContent = wakeArmed ? 'WAKE WORD: ON' : 'WAKE WORD: OFF';
    setStatus(wakeArmed ? 'standby — ហៅ “Hey Jarvis”…' : 'stopped — ចុច Speak ដើម្បីចាប់ផ្តើមវិញ', wakeArmed ? 'ស្តាប់ហើយ…' : 'ឈប់ហើយ');
  }
  function wakeUp() {
    // Do not repeat the same greeting over and over: if the last Jarvis message
    // is already this greeting, just switch to listening without adding/speaking it again.
    var greetingKm = 'បាទ Chyvoin, ខ្ញុំនៅទីនេះ — អ្នកចង់ឲ្យខ្ញុំធ្វើអ្វី?';
    var last = messages.length ? messages[messages.length - 1] : null;
    mode = 'awake';
    clearTimeout(awakeTimer);
    wakePill.textContent = 'WAKE WORD: LISTENING';
    setStatus('wake ហើយ — និយាយ command របស់អ្នក…', 'ខ្ញុំស្តាប់…');
    if (!last || last.who !== 'jarvis' || last.km !== greetingKm) {
      var r = { km: greetingKm, en: 'Yes, Chyvoin — I am here. What would you like me to do?' };
      addMessage('jarvis', r.km, r.en);
      speak(r.km, r.en);
    }
    awakeTimer = setTimeout(goStandby, 15000);
  }

  /* ---------- speech input: wake word, ON by default, auto-starts ---------- */
  function startRecognition() {
    if (!wakeArmed) return; // user pressed Stop — do not restart
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      setStatus('browser នេះមិន support SpeechRecognition ទេ — សូមប្រើ Chrome / Android', 'ប្រើ typing');
      micNote.textContent = 'Browser នេះមិន support voice recognition ទេ។ សូមប្រើ Chrome / Android ឬ typing ខាងក្រោម។';
      return;
    }
    if (recognitionRunning) return;
    recognition = new SR();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = 'km-KH';
    recognition.onresult = function (event) {
      if (!wakeArmed) return; // stopped — ignore late results, do not wake up again
      var finalText = '';
      var interimText = '';
      for (var i = event.resultIndex; i < event.results.length; i++) {
        var res = event.results[i];
        if (res.isFinal) finalText += res[0].transcript;
        else interimText += res[0].transcript;
      }
      var heard = (finalText || interimText).trim();
      if (heard) lastHeard = heard;
      var lower = heard.toLowerCase();
      if (mode === 'standby') {
        if (WAKE_WORDS.some(function (w) { return lower.indexOf(w) !== -1; })) {
          var after = heard.replace(/hey\s+jarvis|jarvis/i, '').trim();
          wakeUp();
          if (after) handleCommand(after);
        }
      } else if (finalText.trim()) {
        handleCommand(finalText.trim());
      }
    };
    recognition.onerror = function (event) {
      // Stay armed only if the user has not pressed Stop. Browser may block mic until one tap.
      // After Stop, do not overwrite the "stopped" status — that made Stop look like it restarted.
      if (!wakeArmed) return;
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        setStatus('starting listener… — tap លើ panel ម្តង រួចចុច Allow mic', 'tap ម្តង');
        micNote.textContent = 'Mic ត្រូវការ permission — tap លើ panel ម្តង រួចចុច Allow mic។';
      } else if (event.error === 'no-speech' || event.error === 'aborted') {
        // ignore, restart below
      } else if (event.error === 'language-not-supported') {
        recognition.lang = 'en-US'; // fallback
      }
    };
    recognition.onend = function () {
      recognitionRunning = false;
      // Continuous listening: restart automatically while wake word is armed.
      if (wakeArmed) setTimeout(startRecognition, 300);
    };
    try {
      recognition.start();
      recognitionRunning = true;
      setStatus('starting listener…', 'ស្តាប់ហើយ…');
      // Bug found 2026-11-28: this timeout overwrote the "stopped" status 1.5s after Stop,
      // so Stop looked like it did not stop. Guard it with wakeArmed.
      setTimeout(function () { if (wakeArmed && mode === 'standby') setStatus('standby — ហៅ “Hey Jarvis”…', 'ស្តាប់ហើយ…'); }, 1500);
    } catch (e) {
      // start() can throw if called too soon; onend / tap will re-arm — only if still armed.
      recognitionRunning = false;
      if (wakeArmed) setTimeout(startRecognition, 800);
    }
  }

  // Re-arm on ANY tap anywhere if the browser blocked the mic until one interaction.
  // But never re-arm after the user pressed Stop — Stop means stopped.
  document.addEventListener('pointerdown', function () {
    if (wakeArmed && !recognitionRunning) startRecognition();
  });

  function startListening() {
    // Speak / core = Start: re-arm the wake word, then wake up.
    wakeArmed = true;
    wakePill.textContent = 'WAKE WORD: ON';
    micNote.textContent = 'Wake word auto-on ហើយ — គ្រាន់តែហៅ “Hey Jarvis”។ បើ browser សួរ mic, tap លើ panel ម្តង រួចចុច Allow mic។';
    if (mode === 'standby') wakeUp(); else startRecognition();
  }

  document.getElementById('coreBtn').addEventListener('click', function () {
    startListening();
  });
  document.getElementById('speakBtn').addEventListener('click', function () {
    startListening();
  });
  document.getElementById('stopBtn').addEventListener('click', function () {
    // Stop must actually stop: disarm the wake word FIRST, so onend does not restart it.
    wakeArmed = false;
    clearTimeout(awakeTimer);
    try { if (recognition) recognition.stop(); } catch (e) {}
    try { if ('speechSynthesis' in window) window.speechSynthesis.cancel(); } catch (e) {}
    recognitionRunning = false;
    goStandby();
  });
  document.querySelectorAll('.quick button').forEach(function (btn) {
    btn.addEventListener('click', function () { handleCommand(btn.getAttribute('data-prompt')); });
  });
  composer.addEventListener('submit', function (e) {
    e.preventDefault();
    var text = composerInput.value.trim();
    if (!text) return;
    composerInput.value = '';
    handleCommand(text);
  });
  if ('speechSynthesis' in window) window.speechSynthesis.getVoices();

  renderMessages();
  renderTasks();
  goStandby();
  setStatus('starting listener…', 'ស្តាប់ហើយ…');
  startRecognition(); // wake word ON by default, auto-starts on page open, no click needed
})();
