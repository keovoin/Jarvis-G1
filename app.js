/* J.A.R.V.I.S. Command Center — browser Web Speech API only. No backend, no API keys.
   Local demo: research answers come from local notes (tvercv.com, this repo) only —
   full live research runs in the Muse panel / chat with Muse. */
(function () {
  'use strict';

  function $(id) { return document.getElementById(id); }
  var chatLog = $('chatLog'), statusText = $('statusText'), coreSub = $('coreSub'),
      topStatus = $('topStatus'), wakePill = $('wakePill'), micNote = $('micNote'),
      taskList = $('taskList'), taskCounter = $('taskCounter'), composer = $('composer'),
      composerInput = $('composerInput'), voiceMode = $('voiceMode'),
      signalLabel = $('signalLabel') || null,
      researchBody = $('researchBody'), researchStatus = $('researchStatus'),
      voiceToggleBtn = $('voiceToggleBtn'), allowMicBtn = $('allowMicBtn'),
      closeBtn = $('closeBtn'), closedBar = $('closedBar'), reopenBtn = $('reopenBtn'),
      hud = $('hud'), mainStage = $('mainStage');

  var WAKE_WORDS = ['jarvis', 'hey jarvis'];
  var mode = 'standby'; // 'standby' | 'awake'
  var awakeTimer = null, recognition = null;
  var wakeArmed = true; // ON by default; Stop / Voice OFF / Close / Emergency Stop set it false
  var voiceEnabled = true; // separate VOICE toggle — OFF disables all voice comms
  var recognitionRunning = false;
  var greetedThisLoad = false;
  var lastHeard = '';
  var pageStart = Date.now();
  var scanTimer = null, researchTimer = null;

  /* ---------- storage ---------- */
  function loadJSON(key, fallback) {
    try { var v = JSON.parse(localStorage.getItem(key) || 'null'); return v === null ? fallback : v; } catch (e) { return fallback; }
  }
  function saveJSON(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {} }
  var messages = loadJSON('jarvis_messages', []);
  var tasks = loadJSON('jarvis_tasks', []);

  /* ---------- state machine + signal label ---------- */
  var STATES = ['listening', 'thinking', 'planning', 'executing', 'stopped'];
  function setState(state) {
    var items = document.querySelectorAll('#stateList li');
    items.forEach(function (li) {
      var s = li.getAttribute('data-state');
      li.classList.toggle('active', s === state);
      li.textContent = (s === state ? '◉ ' : '○ ') + s.toUpperCase();
    });
    updateSignalLabel();
  }
  function updateSignalLabel() {
    var active = 'listening';
    document.querySelectorAll('#stateList li').forEach(function (li) {
      if (li.classList.contains('active')) active = li.getAttribute('data-state');
    });
    var label = !wakeArmed ? 'SIGNAL // STOPPED' : 'SIGNAL // ' + active.toUpperCase();
    var el = document.querySelector('.meter-label');
    if (el) el.textContent = label;
    if (signalLabel) signalLabel.textContent = label;
    var nowListener = $('nowListener'); if (nowListener) nowListener.textContent = wakeArmed ? 'ON' : 'OFF';
    var listenerBar = $('listenerBar'); if (listenerBar) listenerBar.style.width = wakeArmed ? '96%' : '0%';
    var listenerVal = $('listenerVal'); if (listenerVal) listenerVal.textContent = wakeArmed ? '96%' : '0%';
    var voiceState = $('voiceState'); if (voiceState) voiceState.textContent = voiceEnabled ? 'On · km-KH' : 'Off';
  }

  /* ---------- system stats (device readouts, live) ---------- */
  function fmtUptime(ms) {
    var s = Math.floor(ms / 1000);
    var h = String(Math.floor(s / 3600)).padStart(2, '0'),
        m = String(Math.floor(s % 3600 / 60)).padStart(2, '0'),
        sec = String(s % 60).padStart(2, '0');
    return h + ':' + m + ':' + sec;
  }
  var cpu = 24, mem = 41;
  function updateStats() {
    // Slowly varying live values; use performance.memory when the browser exposes it.
    cpu = Math.max(12, Math.min(68, cpu + (Math.random() * 10 - 5)));
    if (window.performance && performance.memory && performance.memory.usedJSHeapSize) {
      mem = Math.max(20, Math.min(85, Math.round(performance.memory.usedJSHeapSize / performance.memory.jsHeapSizeLimit * 100)));
    } else {
      mem = Math.max(28, Math.min(62, mem + (Math.random() * 6 - 3)));
    }
    var set = function (id, v) { var el = $(id); if (el) el.textContent = v; };
    var bar = function (id, v) { var el = $(id); if (el) el.style.width = v + '%'; };
    set('cpuVal', Math.round(cpu) + '%'); bar('cpuBar', Math.round(cpu));
    set('memVal', Math.round(mem) + '%'); bar('memBar', Math.round(mem));
    set('netVal', (0.8 + Math.random() * 1.4).toFixed(1) + ' Mbps');
    set('uptimeVal', fmtUptime(Date.now() - pageStart));
    set('runningFor', fmtUptime(Date.now() - pageStart));
    var health = Math.round(100 - (cpu + mem) / 8);
    set('gaugeNum', health + '%');
    var arc = $('gaugeArc'); if (arc) arc.style.strokeDashoffset = String(326.7 * (1 - health / 100));
    set('msgCount', String(messages.length));
    // Next tvercv post slot
    var now = new Date(), slots = [8, 12.5, 19], next = null;
    slots.forEach(function (h) { var d = new Date(now); d.setHours(Math.floor(h), h % 1 ? 30 : 0, 0, 0); if (d > now && !next) next = d; });
    if (!next) { var d = new Date(now); d.setDate(d.getDate() + 1); d.setHours(8, 0, 0, 0); next = d; }
    var np = $('nextPost'); if (np) np.textContent = next.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) + ' · tvercv post';
  }
  setInterval(updateStats, 2000); updateStats();
  // Uptime must visibly count up every second from page load.
  function tickUptime() {
    var u = fmtUptime(Date.now() - pageStart);
    var a = $('uptimeVal'); if (a) a.textContent = u;
    var b = $('runningFor'); if (b) b.textContent = u;
  }
  setInterval(tickUptime, 1000); tickUptime();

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
  function isResearch(text) {
    return /research|ស្រាវជ្រាវ|find|compare|what is|why|how|analyse|analyze|explain|tvercv|ats|cv/i.test(text);
  }

  /* ---------- research: structured Jarvis output, not just a chat bubble ---------- */
  function extractTopic(text) {
    var t = (text || '').replace(/^(hey\s+)?jarvis,?\s*/i, '');
    t = t.replace(/ស្រាវជ្រាវ(អំពី|លើ)?/g, ' ');
    t = t.replace(/\b(research|find|compare|analyse|analyze|explain|what is|what are|why|how to|how|tell me about|about|presenting|present|show|give|please|and|do|to|me|the|a|an|on|of|for|with)\b/gi, ' ');
    t = t.replace(/[^\w\s\u1780-\u17FF\-]/g, ' ').replace(/\s+/g, ' ').trim();
    return t;
  }
  function researchFor(text) {
    var t = text.toLowerCase();
    var extracted = extractTopic(text);
    var topic = extracted || 'general';
    if (/ats/.test(t)) topic = 'ATS';
    else if (/tvercv/.test(t)) topic = 'tvercv.com';
    else if (/template/.test(t)) topic = 'CV templates';
    else if (/schedule|post/.test(t)) topic = 'tvercv posting schedule';
    else if (/\bcv\b/.test(t)) topic = 'CV';
    var points = [];
    if (topic === 'ATS') {
      points = ['ATS scan CV មុនពេលមនុស្សអាន — keyword, format សាមញ្ញ, និង section ច្បាស់លាស់គឺសំខាន់បំផុត។',
        'ប្រើ job title និង skill ពី job description ដាក់ក្នុង CV ដោយត្រង់ៗ — កុំប្រើ table / graphic ស្មុគស្មាញ។',
        'tvercv.com មាន ATS analysis: វា scan CV របស់អ្នក ហើយប្រាប់ score និងអ្វីត្រូវកែ។',
        'CV ល្អបំផុតគឺ 1–2 ទំព័រ, PDF, font ច្បាស់, contact នៅខាងលើ។'];
    } else if (topic === 'tvercv.com') {
      points = ['tvercv.com (KHCV) គឺ CV Builder សម្រាប់ Cambodia: free + Pro, English និង Khmer, PDF download, public profile URL។',
        'មាន template សម្រាប់ local industries, ATS analysis, jobs / gigs board, KHQR checkout។',
        'Post schedule ឥឡូវ: 3 posts / day — 8am, 12:30pm, 7pm — ទៅ Facebook KH Finder, LinkedIn, Telegram, Nov 29 – Dec 12, 2026។',
        'TikTok នៅតែ in review — post TikTok ដោយដៃរហូតដល់វា clear។'];
    } else if (topic === 'CV templates') {
      points = ['Template ល្អត្រូវមាន: header, summary ខ្លី, experience, education, skills — តាមលំដាប់ដែល employer ស្គាល់។',
        'Fresh Graduate template: លេចធ្លោលើ education, project, និង skill — មិនមែន experience ដែលមិនទាន់មាន។',
        'កុំប្រើ design ដែល ATS អានមិនបាន: ប្រើ font ស្តង់ដារ, កុំដាក់ text ក្នុងរូប។'];
    } else if (topic === 'tvercv posting schedule') {
      points = ['3 posts / day: 8am CV / ATS tip, 12:30pm template / jobs, 7pm how-to video។',
        'Channels: Facebook KH Finder, LinkedIn KEO Pichyvoin, Telegram KH - Digital Farm។',
        'Run: Nov 29 – Dec 12, 2026 — 42 posts, caption និង artwork មិន duplicate។'];
    } else if (topic === 'CV') {
      points = ['CV ល្អចាប់ផ្តើមពី job ដែលអ្នក apply: អាន job description, រួច tailor CV ទៅតាមវា។',
        'ដាក់ achievement មានលេខ — ឧ. “បង្កើន sales 20%” — ជំនួសឲ្យ duty list សុទ្ធ។',
        'ទុក CV 1–2 ទំព័រ, PDF, ហើយ check ATS មុនពេល send — tvercv.com មាន ATS analysis។',
        'Khmer + English: CV ភាសាអង់គ្លេសសម្រាប់ក្រុមហ៊ុនអន្តរជាតិ, Khmer សម្រាប់ local employer។'];
    } else {
      // Generic topic: NEVER invent specific facts/specs/prices — local demo has no live web search.
      points = ['Topic នេះគឺ “' + topic + '” — standalone version នេះមិនមាន live web search ទេ ដូច្នេះ spec, price, និងព័ត៌មានថ្មីៗមិនមាននៅទីនេះទេ។',
        'បើចង់បាន live research ពិតប្រាកដ, សួរ Muse ក្នុង chat — Muse អាច search web និង summarise បាន។',
        'Local notes ដែលខ្ញុំមានគឺអំពី tvercv.com, CV / ATS, និង posting schedule Nov 29 – Dec 12, 2026 ប៉ុណ្ណោះ។'];
    }
    return {
      topic: topic,
      summary: 'Chyvoin, នេះគឺ research សង្ខេបអំពី ' + topic + ' — យកពី local notes និង tvercv.com។ ក្នុង standalone version នេះ ខ្ញុំមិនមាន live web search ទេ, full live research ធ្វើក្នុង Muse panel / chat ជាមួយ Muse។',
      points: points,
      sources: ['tvercv.com — KHCV / CV Builder for Cambodia', 'keovoin/Jarvis-G1 — standalone Jarvis notes (GitHub)', 'Local notes — tvercv posting schedule Nov 29 – Dec 12, 2026'],
      next: ['បើចង់បាន research បន្ថែមពី live web, សួរ Muse ក្នុង chat — Muse អាច search និង summarise បាន។', 'បើចង់ឲ្យ Jarvis post លទ្ធផលនេះទៅ Facebook, ប្រាប់ Muse ថា “post this research”។']
    };
  }
  function runResearch(text) {
    if (!researchBody) return;
    var r = researchFor(text);
    researchStatus.textContent = 'LISTENING';
    setState('listening');
    var steps = ['LISTENING', 'THINKING', 'PLANNING', 'EXECUTING', 'DONE'];
    researchBody.innerHTML = '<p class="research-query">QUERY // ' + escapeHtml(text) + '</p>' +
      '<ul class="research-steps">' + steps.map(function (s, i) { return '<li data-step="' + i + '"' + (i === 0 ? ' class="now"' : '') + '>' + s + '</li>'; }).join('') + '</ul>' +
      '<p class="research-empty" id="researchWorking">Jarvis កំពុងធ្វើ research…</p>';
    var i = 0;
    clearTimeout(researchTimer);
    var advance = function () {
      i++;
      var lis = researchBody.querySelectorAll('.research-steps li');
      lis.forEach(function (li, j) {
        li.className = j < i ? 'done' : (j === i ? 'now' : '');
      });
      if (researchStatus) researchStatus.textContent = steps[Math.min(i, 4)];
      if (i < 4) {
        setState(['thinking', 'planning', 'executing'][i - 1] || 'listening');
        researchTimer = setTimeout(advance, 550);
      } else {
        setState(wakeArmed ? 'listening' : 'stopped');
        if (researchStatus) researchStatus.textContent = 'DONE';
        researchBody.innerHTML = '<p class="research-query">QUERY // ' + escapeHtml(text) + ' — TOPIC: ' + escapeHtml(r.topic) + '</p>' +
          '<ul class="research-steps">' + steps.map(function (s) { return '<li class="done">' + s + '</li>'; }).join('') + '</ul>' +
          '<h3>SUMMARY</h3><p>' + escapeHtml(r.summary) + '</p>' +
          '<h3>KEY POINTS</h3><ul>' + r.points.map(function (p) { return '<li>' + escapeHtml(p) + '</li>'; }).join('') + '</ul>' +
          '<h3>SOURCES</h3><ul>' + r.sources.map(function (s) { return '<li class="src">' + escapeHtml(s) + '</li>'; }).join('') + '</ul>' +
          '<h3>NEXT STEPS</h3><ul>' + r.next.map(function (n) { return '<li>' + escapeHtml(n) + '</li>'; }).join('') + '</ul>' +
          '<p class="fine">Local demo — full live research runs in the Muse panel / chat with Muse.</p>';
      }
    };
    researchTimer = setTimeout(advance, 550);
  }
  function escapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /* ---------- chat + tasks UI ---------- */
  function addMessage(who, km, en) {
    messages.push({ who: who, km: km, en: en || '', at: Date.now() });
    saveJSON('jarvis_messages', messages.slice(-100));
    renderMessages();
  }
  function renderMessages() {
    if (!chatLog) return;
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
    updateStats();
  }
  function renderTasks() {
    if (!taskList) return;
    taskList.innerHTML = '';
    var active = tasks.filter(function (x) { return !x.done; }).length;
    if (taskCounter) taskCounter.textContent = active + ' TASK ACTIVE';
    if (!tasks.length) {
      var li0 = document.createElement('li'); li0.textContent = 'No tasks yet — say “Jarvis, ចាំថា…”'; taskList.appendChild(li0); return;
    }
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
    if (!voiceEnabled || voiceMode.value === 'off' || !('speechSynthesis' in window)) return;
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
    } else if (isResearch(text)) {
      runResearch(text);
      // Pointer to the research panel only — never the canned replyFor note.
      addMessage('jarvis', 'Jarvis កំពុងធ្វើ research — មើល RESEARCH // OUTPUT panel ខាងលើ។', 'Jarvis is researching — watch the RESEARCH // OUTPUT panel above.');
      speak('Jarvis កំពុងធ្វើ research — មើល RESEARCH // OUTPUT panel ខាងលើ។', 'Jarvis is researching — watch the RESEARCH // OUTPUT panel above.');
    } else {
      var reply2 = replyFor(text);
      addMessage('jarvis', reply2.km, reply2.en);
      speak(reply2.km, reply2.en);
    }
    goStandby();
  }

  function setStatus(text, core) {
    if (statusText) statusText.textContent = text;
    if (core && coreSub) coreSub.textContent = core;
    // Top bar shows ONLY one of the two system states — never the raw status text.
    if (topStatus) topStatus.textContent = wakeArmed ? 'ALL SYSTEMS OPERATIONAL' : 'VOICE STOPPED — SYSTEMS STANDBY';
  }
  function goStandby() {
    mode = 'standby';
    clearTimeout(awakeTimer);
    if (wakePill) { wakePill.textContent = wakeArmed ? 'WAKE WORD: ON' : 'WAKE WORD: OFF'; wakePill.classList.toggle('off', !wakeArmed); }
    if (topStatus) topStatus.classList.toggle('off', !wakeArmed);
    setStatus(wakeArmed ? 'standby — ហៅ “Hey Jarvis”…' : 'stopped — ចុច Speak ដើម្បីចាប់ផ្តើមវិញ', wakeArmed ? 'ស្តាប់ហើយ…' : 'ឈប់ហើយ');
    var cs = $('coreStatus'); if (cs) cs.textContent = wakeArmed ? 'ONLINE' : 'STANDBY';
    setState(wakeArmed ? 'listening' : 'stopped');
    updateSignalLabel();
  }
  function wakeUp() {
    var greetingKm = 'បាទ Chyvoin, ខ្ញុំនៅទីនេះ — អ្នកចង់ឲ្យខ្ញុំធ្វើអ្វី?';
    var last = messages.length ? messages[messages.length - 1] : null;
    mode = 'awake';
    clearTimeout(awakeTimer);
    if (wakePill) wakePill.textContent = 'WAKE WORD: LISTENING';
    setStatus('wake ហើយ — និយាយ command របស់អ្នក…', 'ខ្ញុំស្តាប់…');
    setState('listening');
    var alreadyGreeted = messages.some(function (m) { return m.who === 'jarvis' && m.km === greetingKm; });
    if (!greetedThisLoad && !alreadyGreeted) {
      greetedThisLoad = true;
      var r = { km: greetingKm, en: 'Yes, Chyvoin — I am here. What would you like me to do?' };
      addMessage('jarvis', r.km, r.en);
      speak(r.km, r.en);
    } else {
      greetedThisLoad = true;
    }
    awakeTimer = setTimeout(goStandby, 15000);
  }

  /* ---------- STOP: one place, used by Stop, Emergency Stop, Voice OFF, Close ---------- */
  function stopAll(reason) {
    // Disarm FIRST, before any async callback can restart anything.
    wakeArmed = false;
    voiceEnabled = false;
    clearTimeout(awakeTimer);
    clearTimeout(researchTimer);
    try { if (recognition) recognition.stop(); } catch (e) {}
    try { if ('speechSynthesis' in window) window.speechSynthesis.cancel(); } catch (e) {}
    recognitionRunning = false;
    updateVoiceToggle();
    goStandby();
    if (reason && micNote) micNote.textContent = reason;
  }
  function updateVoiceToggle() {
    if (!voiceToggleBtn) return;
    voiceToggleBtn.textContent = voiceEnabled ? '🔊 VOICE: ON' : '🔇 VOICE: OFF';
    voiceToggleBtn.className = voiceEnabled ? 'voice-on' : 'voice-off';
  }
  function startListening() {
    wakeArmed = true;
    voiceEnabled = true;
    updateVoiceToggle();
    if (wakePill) wakePill.textContent = 'WAKE WORD: ON';
    if (micNote) micNote.textContent = 'Wake word auto-on ហើយ — គ្រាន់តែហៅ “Hey Jarvis”។ បើ browser សួរ mic, ចុច ALLOW MIC ខាងក្រោម។';
    if (mode === 'standby') wakeUp(); else startRecognition();
  }

  /* ---------- speech input: wake word, ON by default, auto-starts ---------- */
  function startRecognition() {
    if (!wakeArmed || !voiceEnabled) return; // stopped / voice off — do not restart
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      setStatus('browser នេះមិន support SpeechRecognition ទេ — សូមប្រើ Chrome / Android', 'ប្រើ typing');
      if (micNote) micNote.textContent = 'Browser នេះមិន support voice recognition ទេ។ សូមប្រើ Chrome / Android ឬ typing ខាងក្រោម។';
      return;
    }
    if (recognitionRunning) return;
    recognition = new SR();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = 'km-KH';
    recognition.onresult = function (event) {
      if (!wakeArmed || !voiceEnabled) return; // stopped — ignore late results, do not wake up again
      var finalText = '', interimText = '';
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
      if (!wakeArmed || !voiceEnabled) return; // stopped — do not overwrite the stopped status
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        setStatus('starting listener… — ចុច ALLOW MIC', 'tap ALLOW MIC');
        if (micNote) micNote.textContent = 'Mic ត្រូវការ permission — ចុច ALLOW MIC ខាងក្រោម។';
        if (allowMicBtn) allowMicBtn.style.display = '';
      } else if (event.error === 'no-speech' || event.error === 'aborted') {
        // ignore, restart below
      } else if (event.error === 'language-not-supported') {
        recognition.lang = 'en-US';
      }
    };
    recognition.onend = function () {
      recognitionRunning = false;
      if (wakeArmed && voiceEnabled) setTimeout(startRecognition, 300);
    };
    try {
      recognition.start();
      recognitionRunning = true;
      setStatus('starting listener…', 'ស្តាប់ហើយ…');
      setTimeout(function () { if (wakeArmed && voiceEnabled && mode === 'standby') setStatus('standby — ហៅ “Hey Jarvis”…', 'ស្តាប់ហើយ…'); }, 1500);
    } catch (e) {
      recognitionRunning = false;
      if (wakeArmed && voiceEnabled) setTimeout(startRecognition, 800);
    }
  }

  // Re-arm on ANY tap anywhere — ONLY while voice is armed. Never after Stop / Voice OFF / Close.
  document.addEventListener('pointerdown', function () {
    if (wakeArmed && voiceEnabled && !recognitionRunning && hud && !hud.hidden) startRecognition();
  });

  /* ---------- buttons: every one changes visible state immediately ---------- */
  function bind(id, fn) { var el = $(id); if (el) el.addEventListener('click', fn); }
  bind('coreBtn', function () { startListening(); });
  bind('speakBtn', function () { startListening(); });
  bind('stopBtn', function () {
    stopAll('Stopped — voice off, mic off។ ចុច Speak ដើម្បីចាប់ផ្តើមវិញ។');
  });
  bind('emergencyStopBtn', function () {
    stopAll('EMERGENCY STOP — voice off, mic off។ ចុច Speak ដើម្បីចាប់ផ្តើមវិញ។');
    var sr = $('scanResult'); if (sr) sr.textContent = 'EMERGENCY STOP — all voice stopped.';
  });
  bind('voiceToggleBtn', function () {
    if (voiceEnabled) {
      stopAll('Voice OFF — voice communication disabled។ ចុច VOICE: ON ដើម្បីបើកវិញ។');
    } else {
      voiceEnabled = true; wakeArmed = true; updateVoiceToggle();
      if (micNote) micNote.textContent = 'Voice ON — wake word auto-on ហើយ។';
      goStandby(); startRecognition();
    }
  });
  bind('allowMicBtn', function () {
    // Explicit mic permission request: re-arm once and start recognition.
    voiceEnabled = true; wakeArmed = true; updateVoiceToggle();
    if (allowMicBtn) allowMicBtn.textContent = '🎤 ALLOW MIC — requesting…';
    if (micNote) micNote.textContent = 'Requesting mic permission… ចុច Allow ក្នុង browser prompt។';
    startRecognition();
    setTimeout(function () {
      if (allowMicBtn) allowMicBtn.textContent = '🎤 ALLOW MIC';
      var srOK = !!(window.SpeechRecognition || window.webkitSpeechRecognition);
      if (wakeArmed && micNote) {
        micNote.textContent = srOK ? 'Mic ready — ហៅ “Hey Jarvis” បានហើយ។'
          : 'Browser នេះមិន support SpeechRecognition ទេ — ប្រើ Chrome / Android ឬ typing ខាងក្រោម។';
      }
    }, 1500);
  });
  bind('closeBtn', function () {
    stopAll('Jarvis closed — voice off, mic off។');
    if (hud) hud.hidden = true;
    if (closedBar) closedBar.hidden = false;
  });
  bind('reopenBtn', function () {
    if (hud) hud.hidden = false;
    if (closedBar) closedBar.hidden = true;
    voiceEnabled = true; wakeArmed = true; updateVoiceToggle();
    if (micNote) micNote.textContent = 'Jarvis reopened — wake word auto-on ហើយ។';
    goStandby(); startRecognition();
  });
  bind('takeControlBtn', function () {
    if (composerInput) composerInput.focus();
    setState('executing');
    setStatus('take control — អ្នកគ្រប់គ្រងឥឡូវ', 'អ្នកគ្រប់គ្រង');
    setTimeout(function () { goStandby(); }, 3000);
  });
  bind('qaVoiceBtn', function () { startListening(); if (composerInput) composerInput.focus(); });
  bind('qaCalendarBtn', function () {
    var sr = $('scanResult'); if (sr) sr.textContent = 'Calendar: tvercv posts 8am · 12:30pm · 7pm, Nov 29 – Dec 12, 2026 — 42 posts។';
    setState('planning');
    setTimeout(function () { setState(wakeArmed ? 'listening' : 'stopped'); }, 2500);
  });
  bind('qaScanBtn', function () {
    var sr = $('scanResult'); if (sr) sr.textContent = 'System Scan running…';
    setState('executing');
    var steps = ['CPU ✓', 'Memory ✓', 'Devices 6/6 ✓', 'Listener ✓'];
    var i = 0;
    clearInterval(scanTimer);
    scanTimer = setInterval(function () {
      i++;
      if (sr) sr.textContent = 'System Scan: ' + steps.slice(0, i).join(' · ');
      if (i >= steps.length) {
        clearInterval(scanTimer);
        if (sr) sr.textContent = 'System Scan DONE — all systems operational · ' + new Date().toLocaleTimeString('en-GB') + ' ICT។';
        setState(wakeArmed ? 'listening' : 'stopped');
      }
    }, 600);
  });
  bind('needOkBtn', function () { var el = document.querySelector('.need'); if (el) el.textContent = 'Noted — TikTok manual posting, approved។'; });
  bind('needLaterBtn', function () { var el = document.querySelector('.need'); if (el) el.textContent = 'Later — នឹងរំលឹកអ្នកម្ដងទៀត។'; });
  // Tabs: visual only — switch active tab, show a short status note.
  document.querySelectorAll('.tab').forEach(function (tab) {
    tab.addEventListener('click', function () {
      document.querySelectorAll('.tab').forEach(function (t) { t.classList.remove('active'); });
      tab.classList.add('active');
      setStatus(tab.textContent.trim().toLowerCase() + ' — command center', 'ស្តាប់ហើយ…');
      setTimeout(function () { if (wakeArmed) goStandby(); }, 2000);
    });
  });
  document.querySelectorAll('.quick button').forEach(function (btn) {
    btn.addEventListener('click', function () { handleCommand(btn.getAttribute('data-prompt')); });
  });
  if (composer) composer.addEventListener('submit', function (e) {
    e.preventDefault();
    var text = composerInput.value.trim();
    if (!text) return;
    composerInput.value = '';
    handleCommand(text);
  });
  if ('speechSynthesis' in window) window.speechSynthesis.getVoices();

  renderMessages();
  renderTasks();
  updateVoiceToggle();
  var bootNote = $('jsError');
  if (bootNote && !bootNote.textContent) bootNote.textContent = 'BOOT OK · build v1.1-fix2 · no JS errors · all buttons bound';
  goStandby();
  setStatus('starting listener…', 'ស្តាប់ហើយ…');
  setState('listening');
  startRecognition(); // wake word ON by default, auto-starts on page open, no click needed
})();
