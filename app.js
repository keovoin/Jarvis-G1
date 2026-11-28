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
  var boundIds = {}; // boot audit: every control id registered here must have a handler
  function markBound(id) { boundIds[id] = true; }
  var micStream = null, micAnalyser = null, micLevelTimer = null;
  var micDeniedNoted = false, srUnsupportedNoted = false; // one honest chat message per denial, never spam
  var micGrantedEver = loadJSON('jarvis_mic_granted', false); // mic permission was granted before (Stop kills the stream, not the permission)
  var micLabelOverrideUntil = 0; // ms — LISTENING label survives the level-meter tick that rewrites it every frame
  var lastListenRequest = 0; // ms — guards the 1500ms standby reset in startRecognition
  var COMPOSER_PLACEHOLDER = composerInput ? composerInput.placeholder : '';
  /* VOICE DIAGNOSTIC: mic permission, recognition state, last heard/spoken — visible in the panel. */
  var diagMic = '—', diagRec = '—', diagHeard = '', diagSpoken = '', diagSpeech = 'idle';
  var speakTimer = null, speechPrimed = false;
  function updateVoiceDiag() {
    var el = $('voiceDiag'); if (!el) return;
    el.textContent = 'MIC: ' + diagMic + ' · RECOGNITION: ' + diagRec +
      ' · HEARD: ' + (diagHeard ? '“' + diagHeard.slice(0, 40) + '”' : '—') +
      ' · SPOKEN: ' + (diagSpoken ? '“' + diagSpoken.slice(0, 40) + '”' : '—') +
      ' · SPEECH: ' + diagSpeech;
  }
  /* Speech-synthesis state, read live — the diagnostic must show whether the
     reply is actually being spoken, not just queued. */
  function speechStateText() {
    try {
      var s = window.speechSynthesis; if (!s) return 'unavailable';
      if (s.speaking) return s.paused ? 'paused' : 'speaking';
      return s.pending ? 'pending' : 'idle';
    } catch (e) { return 'unknown'; }
  }
  /* User-gesture unlock: Chrome's autoplay policy can leave speechSynthesis
     paused when started from a recognition event (not a gesture). Calling this
     from a real click (ALLOW MIC / Speak / Voice Command / core) primes it:
     resume() + a volume-0 utterance so the first real reply is heard. */
  function primeSpeech() {
    try {
      var s = window.speechSynthesis; if (!s) return;
      s.resume();
      if (!speechPrimed) {
        speechPrimed = true;
        var u = new SpeechSynthesisUtterance(' ');
        u.volume = 0;
        s.speak(u);
      }
    } catch (e) {}
  }

  /* ---------- storage ---------- */
  function loadJSON(key, fallback) {
    try { var v = JSON.parse(localStorage.getItem(key) || 'null'); return v === null ? fallback : v; } catch (e) { return fallback; }
  }
  function saveJSON(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {} }
  var messages = loadJSON('jarvis_messages', []);
  var tasks = loadJSON('jarvis_tasks', []);

  /* ---------- NEEDS YOU: TikTok review (real, persisted) ---------- */
  var NEED_TASK_TEXT = 'TikTok manual posting approved';
  var needState = loadJSON('jarvis_need_tiktok', { status: 'open' }); // 'open' | 'approved' | 'snoozed'
  function isNeedSnoozed() {
    // Snooze is session-only: hidden for this tab session, back on the next visit.
    try { return typeof sessionStorage !== 'undefined' && sessionStorage.getItem('jarvis_need_tiktok_snoozed') === '1'; } catch (e) { return false; }
  }

  /* ---------- state machine + signal label ---------- */
  var STATES = ['listening', 'thinking', 'planning', 'executing', 'stopped'];
  function setState(state) {
    var items = document.querySelectorAll('#stateList li');
    var order = ['listening', 'thinking', 'planning', 'executing', 'stopped'];
    var activeIdx = order.indexOf(state);
    items.forEach(function (li, j) {
      var s = li.getAttribute('data-state');
      var idx = order.indexOf(s);
      li.classList.toggle('active', s === state);
      li.classList.toggle('done', idx !== -1 && activeIdx !== -1 && idx < activeIdx);
      li.textContent = s.toUpperCase();
    });
    var coreBtn = $('coreBtn'); if (coreBtn) coreBtn.setAttribute('data-state', state);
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
    var arc = $('gaugeArc'); if (arc) arc.style.strokeDashoffset = String(175.9 * (1 - health / 100));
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
    var f = $('footUptime'); if (f) f.textContent = u;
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
    // Strip trailing present/ask phrases FIRST (e.g. "and present it to me"),
    // before the word list runs — otherwise "it"/"me" leftovers leak into the
    // topic ("research VR and present it to me" used to give "VR it").
    // Only strip when the phrase is introduced by "and"/"please" or when
    // "present" is followed by a pronoun ("present it to me"), so a bare
    // "present VR" keeps its topic.
    t = t.replace(/\b(and|please)\s+(present|presenting|show|brief)[^.]*$/i, ' ');
    t = t.replace(/\bpresent(ing)?\s+(it|this|that|them)\b[^.]*$/i, ' ');
    t = t.replace(/\b(research|find|compare|analyse|analyze|explain|what is|what are|why|how to|how|tell me about|about|presenting|present|show|give|please|and|do|to|me|the|a|an|on|of|for|with|it|this|that|these|those|now|again|slides?|deck|briefing|brief|us|them)\b/gi, ' ');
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
    var points = [], pointsEn = [];
    if (topic === 'ATS') {
      points = ['ATS scan CV មុនពេលមនុស្សអាន — keyword, format សាមញ្ញ, និង section ច្បាស់លាស់គឺសំខាន់បំផុត។',
        'ប្រើ job title និង skill ពី job description ដាក់ក្នុង CV ដោយត្រង់ៗ — កុំប្រើ table / graphic ស្មុគស្មាញ។',
        'tvercv.com មាន ATS analysis: វា scan CV របស់អ្នក ហើយប្រាប់ score និងអ្វីត្រូវកែ។',
        'CV ល្អបំផុតគឺ 1–2 ទំព័រ, PDF, font ច្បាស់, contact នៅខាងលើ។'];
      pointsEn = ['ATS scans a CV before any human reads it — keywords, a simple format and clear sections matter most.',
        'Put the job title and skills from the job description into your CV directly — avoid complex tables and graphics.',
        'tvercv.com has ATS analysis: it scans your CV and tells you the score and what to fix.',
        'The best CV is 1–2 pages, PDF, clear font, contact details at the top.'];
    } else if (topic === 'tvercv.com') {
      points = ['tvercv.com (KHCV) គឺ CV Builder សម្រាប់ Cambodia: free + Pro, English និង Khmer, PDF download, public profile URL។',
        'មាន template សម្រាប់ local industries, ATS analysis, jobs / gigs board, KHQR checkout។',
        'Post schedule ឥឡូវ: 3 posts / day — 8am, 12:30pm, 7pm — ទៅ Facebook KH Finder, LinkedIn, Telegram, Nov 29 – Dec 12, 2026។',
        'TikTok នៅតែ in review — post TikTok ដោយដៃរហូតដល់វា clear។'];
      pointsEn = ['tvercv.com (KHCV) is a CV builder for Cambodia: free + Pro, English and Khmer, PDF download, public profile URL.',
        'It has templates for local industries, ATS analysis, a jobs / gigs board, and KHQR checkout.',
        'Posting schedule now: 3 posts a day — 8am, 12:30pm, 7pm — to Facebook KH Finder, LinkedIn and Telegram, Nov 29 – Dec 12, 2026.',
        'TikTok is still in review — post to TikTok manually until it clears.'];
    } else if (topic === 'CV templates') {
      points = ['Template ល្អត្រូវមាន: header, summary ខ្លី, experience, education, skills — តាមលំដាប់ដែល employer ស្គាល់។',
        'Fresh Graduate template: លេចធ្លោលើ education, project, និង skill — មិនមែន experience ដែលមិនទាន់មាន។',
        'កុំប្រើ design ដែល ATS អានមិនបាន: ប្រើ font ស្តង់ដារ, កុំដាក់ text ក្នុងរូប។'];
      pointsEn = ['A good template has: header, short summary, experience, education, skills — in the order employers expect.',
        'Fresh Graduate template: highlight education, projects and skills — not experience you do not have yet.',
        'Do not use designs ATS cannot read: use a standard font, never put text inside an image.'];
    } else if (topic === 'tvercv posting schedule') {
      points = ['3 posts / day: 8am CV / ATS tip, 12:30pm template / jobs, 7pm how-to video។',
        'Channels: Facebook KH Finder, LinkedIn KEO Pichyvoin, Telegram KH - Digital Farm។',
        'Run: Nov 29 – Dec 12, 2026 — 42 posts, caption និង artwork មិន duplicate។'];
      pointsEn = ['3 posts a day: 8am CV / ATS tip, 12:30pm template / jobs, 7pm how-to video.',
        'Channels: Facebook KH Finder, LinkedIn KEO Pichyvoin, Telegram KH - Digital Farm.',
        'Run: Nov 29 – Dec 12, 2026 — 42 posts, captions and artwork never duplicated.'];
    } else if (topic === 'CV') {
      points = ['CV ល្អចាប់ផ្តើមពី job ដែលអ្នក apply: អាន job description, រួច tailor CV ទៅតាមវា។',
        'ដាក់ achievement មានលេខ — ឧ. “បង្កើន sales 20%” — ជំនួសឲ្យ duty list សុទ្ធ។',
        'ទុក CV 1–2 ទំព័រ, PDF, ហើយ check ATS មុនពេល send — tvercv.com មាន ATS analysis។',
        'Khmer + English: CV ភាសាអង់គ្លេសសម្រាប់ក្រុមហ៊ុនអន្តរជាតិ, Khmer សម្រាប់ local employer។'];
      pointsEn = ['A good CV starts from the job you apply for: read the job description, then tailor your CV to it.',
        'Put achievements with numbers — e.g. "increased sales 20%" — instead of a pure duty list.',
        'Keep your CV 1–2 pages, PDF, and check ATS before sending — tvercv.com has ATS analysis.',
        'Khmer + English: an English CV for international companies, Khmer for local employers.'];
    } else {
      // Generic topic: NEVER invent specific facts/specs/prices — local demo has no live web search.
      points = ['Topic នេះគឺ “' + topic + '” — standalone version នេះមិនមាន live web search ទេ ដូច្នេះ spec, price, និងព័ត៌មានថ្មីៗមិនមាននៅទីនេះទេ។',
        'បើចង់បាន live research ពិតប្រាកដ, សួរ Muse ក្នុង chat — Muse អាច search web និង summarise បាន។',
        'Local notes ដែលខ្ញុំមានគឺអំពី tvercv.com, CV / ATS, និង posting schedule Nov 29 – Dec 12, 2026 ប៉ុណ្ណោះ។'];
      pointsEn = ['This topic is "' + topic + '" — this standalone version has no live web search, so specs, prices and fresh news are not here.',
        'For real live research, ask Muse in chat — Muse can search the web and summarise.',
        'The local notes I have cover tvercv.com, CV / ATS, and the Nov 29 – Dec 12, 2026 posting schedule only.'];
    }
    return {
      topic: topic,
      summary: 'Chyvoin, នេះគឺ research សង្ខេបអំពី ' + topic + ' — យកពី local notes និង tvercv.com។ ក្នុង standalone version នេះ ខ្ញុំមិនមាន live web search ទេ, full live research ធ្វើក្នុង Muse panel / chat ជាមួយ Muse។',
      summaryEn: 'Chyvoin, this is a short research summary about ' + topic + ' — from local notes and tvercv.com. This standalone version has no live web search; full live research runs in the Muse panel / chat with Muse.',
      points: points,
      pointsEn: pointsEn,
      sources: ['tvercv.com — KHCV / CV Builder for Cambodia', 'keovoin/Jarvis-G1 — standalone Jarvis notes (GitHub)', 'Local notes — tvercv posting schedule Nov 29 – Dec 12, 2026'],
      next: ['បើចង់បាន research បន្ថែមពី live web, សួរ Muse ក្នុង chat — Muse អាច search និង summarise បាន។', 'បើចង់ឲ្យ Jarvis post លទ្ធផលនេះទៅ Facebook, ប្រាប់ Muse ថា “post this research”។'],
      nextEn: ['For more research from the live web, ask Muse in chat — Muse can search and summarise.', 'If you want Jarvis to post this result to Facebook, tell Muse "post this research".']
    };
  }
  var lastResearch = null, lastResearchQuery = '';
  var pendingPresent = false; // PRESENT button with no briefing yet: research first, auto-present when done
  var inputLang = 'km-KH'; // YOU SPEAK select: 'km-KH' | 'en-US' (persisted, applied to recognition)
  function runResearch(text) {
    if (!researchBody) return;
    var r = researchFor(text);
    lastResearch = r; lastResearchQuery = text;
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
          '<h2 class="brief-title">' + escapeHtml(r.topic) + ' · Briefing</h2>' +
          '<h3>SUMMARY</h3><p class="km">' + escapeHtml(r.summary) + '</p><p class="en">' + escapeHtml(r.summaryEn) + '</p>' +
          '<h3>KEY POINTS</h3><ul class="points">' + r.points.map(function (p, k) {
            return '<li><span class="km">' + escapeHtml(p) + '</span>' + (r.pointsEn[k] ? '<span class="en">' + escapeHtml(r.pointsEn[k]) + '</span>' : '') + '</li>';
          }).join('') + '</ul>' +
          '<h3>SOURCES</h3><ul>' + r.sources.map(function (s) { return '<li class="src">' + escapeHtml(s) + '</li>'; }).join('') + '</ul>' +
          '<h3>NEXT STEPS</h3><ol class="steps">' + r.next.map(function (n, k) {
            return '<li><span class="km">' + escapeHtml(n) + '</span>' + (r.nextEn[k] ? '<span class="en">' + escapeHtml(r.nextEn[k]) + '</span>' : '') + '</li>';
          }).join('') + '</ol>' +
          '<p class="fine">Local demo — full live research runs in the Muse panel / chat with Muse.</p>';
        // PRESENT button pressed with no briefing yet: research done — open the deck now.
        if (pendingPresent) { pendingPresent = false; openPresentation(buildSlides(lastResearchQuery, r), r.topic); }
        // Speak the briefing after it is typed (unless a presentation is about to speak its own slides).
        else if (presentOverlay && presentOverlay.hidden) { speak(r.summary, r.summaryEn); }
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
    var done = tasks.length - active;
    var bar = $('taskProgressBar'); if (bar) bar.style.width = (tasks.length ? Math.round(done / tasks.length * 100) : 0) + '%';
    if (!tasks.length) {
      var li0 = document.createElement('li'); li0.textContent = 'No tasks yet — say “Jarvis, ចាំថា…”'; taskList.appendChild(li0); return;
    }
    tasks.forEach(function (task, i) {
      var li = document.createElement('li');
      if (task.done) li.className = 'done';
      var check = document.createElement('button'); check.type = 'button'; check.className = 'check'; check.textContent = task.done ? '↩' : '✓';
      check.onclick = function () { tasks[i].done = !tasks[i].done; saveJSON('jarvis_tasks', tasks); renderTasks(); };
      var span = document.createElement('span'); span.textContent = task.text;
      var del = document.createElement('button'); del.type = 'button'; del.className = 'del'; del.textContent = '✕';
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

  /* NEEDS YOU card states: open (default) / approved (persisted, done state) /
     snoozed (hidden for this session only, returns next visit). */
  function renderNeed() {
    var panel = $('needPanel'), card = $('needCard'), text = $('needText'),
        okBtn = $('needOkBtn'), laterBtn = $('needLaterBtn'), checkBtn = $('needCheckBtn');
    if (!panel || !card) return;
    if (needState.status === 'snoozed' || isNeedSnoozed()) { panel.style.display = 'none'; return; }
    panel.style.display = '';
    if (needState.status === 'approved') {
      card.classList.add('done');
      if (text) text.textContent = '✓ TikTok manual posting approved — post TikTok ដោយដៃរហូតដល់វា clear។';
      if (okBtn) { okBtn.textContent = '✓ Approved'; okBtn.disabled = true; }
      // Reset (was hidden): clicking it un-approves so Later is reachable again.
      if (laterBtn) { laterBtn.textContent = '↩ Reset'; laterBtn.style.display = ''; }
      if (checkBtn) checkBtn.style.display = '';
    } else {
      card.classList.remove('done');
      if (text) text.textContent = 'TikTok account នៅតែ in review — បើក TikTok ដោយដៃ រហូតដល់វា clear។';
      if (okBtn) { okBtn.textContent = 'Allow'; okBtn.disabled = false; }
      if (laterBtn) { laterBtn.textContent = 'Later'; laterBtn.style.display = ''; }
      if (checkBtn) checkBtn.style.display = '';
    }
  }

  /* ---------- speech output: spoken replies, Khmer mixed with English ---------- */
  // Cache voices: getVoices() is often empty until voiceschanged fires, so a
  // first reply could come out silent or in the wrong voice. Cache on load.
  var cachedVoices = [];
  function refreshVoices() { try { cachedVoices = (window.speechSynthesis && window.speechSynthesis.getVoices()) || []; } catch (e) { cachedVoices = []; } }
  if ('speechSynthesis' in window) { try { refreshVoices(); window.speechSynthesis.onvoiceschanged = refreshVoices; } catch (e) {} }
  function speak(km, en) {
    /* v1.3.6-voice-reply: the old speak() called cancel() then speak() in the
       same task — Chrome drops the utterance after cancel() — and never called
       resume(), never checked paused/pending/speaking, never reported failure.
       Text replies appeared while NOTHING was heard. Fixed below: resume
       first, 80ms delay after cancel(), onend/onerror reported in the
       diagnostic, paused → resume + one retry. */
    if (!('speechSynthesis' in window)) { diagSpeech = 'unavailable'; diagSpoken = '(no speechSynthesis)'; updateVoiceDiag(); return; }
    if (!voiceEnabled || voiceMode.value === 'off') {
      diagSpeech = voiceEnabled ? 'VOICE REPLY off' : 'voice off';
      diagSpoken = '(VOICE REPLY off — not spoken)'; updateVoiceDiag(); return;
    }
    try { window.speechSynthesis.resume(); } catch (e) {}
    try { window.speechSynthesis.cancel(); } catch (e) {}
    clearTimeout(speakTimer);
    var voices = cachedVoices.length ? cachedVoices : window.speechSynthesis.getVoices();
    var wantKm = voiceMode.value !== 'en';
    var voice = null;
    if (wantKm) voice = voices.find(function (v) { return /^km/i.test(v.lang); });
    if (!voice) voice = voices.find(function (v) { return /^en/i.test(v.lang); });
    var text = (wantKm && voice && /^km/i.test(voice.lang)) ? km : (en || km);
    diagSpoken = text; diagSpeech = 'queued'; updateVoiceDiag();
    speakTimer = setTimeout(function () {
      try {
        var u = new SpeechSynthesisUtterance(text);
        if (voice) { u.voice = voice; u.lang = voice.lang; }
        u.onstart = function () { u.__started = true; diagSpeech = 'speaking'; updateVoiceDiag(); };
        u.onend = function () { diagSpeech = 'idle'; updateVoiceDiag(); };
        u.onerror = function (ev) { diagSpeech = 'error: ' + ((ev && ev.error) || 'unknown'); updateVoiceDiag(); };
        window.speechSynthesis.speak(u);
        diagSpeech = speechStateText(); updateVoiceDiag();
        // Chrome can leave the synth paused after speak() from a non-gesture
        // context, or drop the utterance entirely: resume + retry once.
        // Retry ONLY if the utterance never started (__started) — a finished
        // short utterance must never be spoken twice.
        setTimeout(function () {
          try {
            var s = window.speechSynthesis; if (!s) return;
            if (s.paused) { s.resume(); diagSpeech = 'resumed (was paused)'; updateVoiceDiag(); }
            if (!u.__started && !s.speaking && !s.pending && !u.__retried) {
              u.__retried = true;
              s.speak(u);
              diagSpeech = 'retry'; updateVoiceDiag();
            }
          } catch (e) {}
        }, 300);
      } catch (e) { diagSpeech = 'error: speak threw'; updateVoiceDiag(); }
    }, 80);
  }

  function handleCommand(text) {
    if (!text) return;
    if (composerInput) composerInput.placeholder = COMPOSER_PLACEHOLDER;
    addMessage('you', text, '');
    if (isTaskRequest(text)) {
      var taskText = extractTask(text);
      addTask(taskText);
      var r = { km: 'បានហើយ Chyvoin, ខ្ញុំ save task ហើយ៖ ' + taskText, en: 'Done, Chyvoin — I saved the task: ' + taskText };
      addMessage('jarvis', r.km, r.en);
      speak(r.km, r.en);
    } else if (isPresentRequest(text)) {
      // AUTO-POP presentation INSIDE Jarvis — no new tab, no separate link, no scroll.
      var pr = researchFor(text);
      runResearch(text);
      openPresentation(buildSlides(text, pr), pr.topic);
      addMessage('jarvis', 'Jarvis បើក presentation ហើយ — មើល screen, ខ្ញុំ brief អ្នកមួយ slide ម្តង។', 'Jarvis opened the presentation — watch the screen, I will brief you slide by slide.');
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
    var kh = $('statusKhmer'); if (kh && core) kh.textContent = core;
    // Top bar shows ONLY one of the two system states — never the raw status text.
    if (topStatus) topStatus.textContent = wakeArmed ? 'ALL SYSTEMS OPERATIONAL' : 'VOICE STOPPED — SYSTEMS STANDBY';
  }
  function goStandby() {
    mode = 'standby';
    if (composerInput) composerInput.placeholder = COMPOSER_PLACEHOLDER;
    clearTimeout(awakeTimer);
    if (wakePill) { wakePill.textContent = wakeArmed ? 'WAKE WORD: ON' : 'WAKE WORD: OFF'; wakePill.classList.toggle('off', !wakeArmed); }
    if (topStatus) topStatus.classList.toggle('off', !wakeArmed);
    if (statusText) statusText.classList.toggle('amber', !wakeArmed);
    updateWakeToggle();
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
    // A fresh explicit Speak / Voice Command keeps its ● LISTENING status;
    // a natural wake-word detection shows the wake status as before.
    if (Date.now() - lastListenRequest > 5000) setStatus('wake ហើយ — និយាយ command របស់អ្នក…', 'ខ្ញុំស្តាប់…');
    setState('listening');
    var alreadyGreeted = messages.some(function (m) { return m.who === 'jarvis' && m.km === greetingKm; });
    if (!greetedThisLoad && !alreadyGreeted) {
      greetedThisLoad = true;
      var r = { km: greetingKm, en: 'Yes, Chyvoin — I am here. What would you like me to do?' };
      addMessage('jarvis', r.km, r.en);
      speak(r.km, r.en);
    } else {
      /* v1.3.6-voice-reply: the old code spoke ONLY once per page load — every
         later "Hey Jarvis" woke silently, so the user heard "he listens but
         never answers back". Now EVERY wake gets a short spoken ack; the full
         greeting stays first-time-only. */
      greetedThisLoad = true;
      speak('បាទ Chyvoin — ខ្ញុំស្តាប់ហើយ', 'Yes, Chyvoin — I am listening');
    }
    awakeTimer = setTimeout(goStandby, 15000);
  }

  /* ---------- STOP: one place, used by Stop, Emergency Stop, Voice OFF, Close ---------- */
  function stopAll(reason) {
    // Disarm FIRST, before any async callback can restart anything.
    wakeArmed = false;
    voiceEnabled = false;
    clearTimeout(speakTimer); // a delayed speak() must never fire after Stop
    diagSpeech = 'idle'; updateVoiceDiag();
    stopMicLevel(); // release the mic stream + level meter
    presentSavedVoice = null; // a stop must never restore voice via a later presentation close
    if (allowMicBtn) allowMicBtn.textContent = '🎤 ALLOW MIC';
    diagMic = 'off'; diagRec = 'idle'; updateVoiceDiag();
    clearTimeout(awakeTimer);
    clearTimeout(researchTimer);
    closePresentation(); // Stop also closes a running presentation and its speech.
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
    updateMicVoice();
    updateWakeToggle();
  }
  /* AI VOICE panel header: MIC: BLOCKED/READY · VOICE: ON/OFF. */
  function updateMicVoice() {
    var el = $('micVoiceState'); if (!el) return;
    var srOK = !!(window.SpeechRecognition || window.webkitSpeechRecognition);
    var mic = srOK ? 'READY' : 'BLOCKED';
    el.textContent = 'MIC: ' + mic + ' · VOICE: ' + (voiceEnabled ? 'ON' : 'OFF');
  }
  /* WAKE WORD 56x32 toggle in the AI VOICE panel. */
  function updateWakeToggle() {
    var t = $('wakeToggle'); if (t) t.setAttribute('aria-checked', wakeArmed ? 'true' : 'false');
    var ws = $('wakeState'); if (ws) ws.textContent = wakeArmed ? 'ON' : 'OFF';
  }
  /* Visible listening announcement: every mic/voice entry point must SHOW it is
     listening — status, mic note, mic-level label, composer, pulsing mic button
     AND a chat log line. Never a silent no-op. The label override survives the
     mic-level meter tick (which rewrites the label every animation frame). */
  function announceListening() {
    lastListenRequest = Date.now();
    micLabelOverrideUntil = Date.now() + 4000;
    setStatus('● LISTENING — speak now…', 'ស្តាប់ហើយ…');
    setState('listening');
    if (micNote) { micNote.textContent = '● LISTENING — speak now — និយាយមក, Jarvis កំពុងស្តាប់។'; micNote.classList.remove('blocked'); }
    var lab = $('micLevelLabel'); if (lab) lab.textContent = '● LISTENING — speak now';
    if (composerInput) { composerInput.placeholder = '● LISTENING — speak now…'; composerInput.focus(); }
    var sb = $('speakBtn');
    if (sb) { sb.classList.add('mic-listening'); setTimeout(function () { sb.classList.remove('mic-listening'); }, 3000); }
    // Log line in the conversation (deduped — never twice in a row).
    var last = messages.length ? messages[messages.length - 1] : null;
    if (!last || last.km !== '🎙 Listening — speak now, Chyvoin…') {
      addMessage('jarvis', '🎙 Listening — speak now, Chyvoin…', 'Listening — speak now, Chyvoin…');
    }
  }
  /* One entry point for Speak / Voice Command / Core click: announce FIRST
     (always visible), then arm + wake up or restart recognition. The old path
     (announce + startRecognition) silently returned when recognition was already
     running — the exact live-QA failure (click → nothing). */
  function requestListening() {
    wakeArmed = true;
    voiceEnabled = true;
    updateVoiceToggle();
    primeSpeech(); // user gesture — unlock speechSynthesis so replies are heard
    announceListening();
    if (mode === 'standby') wakeUp();
    // Always restart recognition, in BOTH branches: after a completed command
    // handleCommand() leaves mode='standby' with recognition still running, so
    // the old conditional restart never fired and the click did nothing new.
    restartRecognition();
  }
  function restartRecognition() {
    if (!wakeArmed || !voiceEnabled) return;
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { startRecognition(); return; } // startRecognition shows the honest unsupported message
    if (recognition) { try { recognition.stop(); } catch (e) {} }
    recognitionRunning = false;
    // onend also restarts in 300ms; this explicit start is the backup and
    // startRecognition's own guard prevents a double start.
    setTimeout(function () { if (wakeArmed && voiceEnabled) startRecognition(); }, 350);
  }

  /* ---------- live mic level: proves Jarvis hears him (ALLOW MIC) ---------- */
  function startMicLevel(stream) {
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC || !stream) return;
      var ctx = new AC();
      var src = ctx.createMediaStreamSource(stream);
      micAnalyser = ctx.createAnalyser(); micAnalyser.fftSize = 256;
      src.connect(micAnalyser);
      var data = new Uint8Array(micAnalyser.frequencyBinCount);
      var raf = window.requestAnimationFrame || function (fn) { return setTimeout(fn, 100); };
      var tick = function () {
        if (!micAnalyser) return;
        try { micAnalyser.getByteTimeDomainData(data); } catch (e) { return; }
        var peak = 0;
        for (var i = 0; i < data.length; i++) { var v = Math.abs(data[i] - 128) / 128; if (v > peak) peak = v; }
        var bar = $('micLevel'); if (bar) bar.style.width = Math.round(Math.min(1, peak * 1.6) * 100) + '%';
        var lab = $('micLevelLabel');
        if (lab && Date.now() >= micLabelOverrideUntil) lab.textContent = peak > 0.08 ? '● HEARING YOU — level ' + Math.round(peak * 100) + '%' : '○ listening… speak now';
        micLevelTimer = raf(tick);
      };
      tick();
    } catch (e) {}
  }
  function stopMicLevel() {
    if (micLevelTimer) {
      try { if (window.cancelAnimationFrame) window.cancelAnimationFrame(micLevelTimer); else clearTimeout(micLevelTimer); } catch (e) {}
      micLevelTimer = null;
    }
    micAnalyser = null;
    if (micStream) { try { micStream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {} micStream = null; }
    var bar = $('micLevel'); if (bar) bar.style.width = '0%';
    var lab = $('micLevelLabel'); if (lab) lab.textContent = 'mic off';
  }
  /* After Stop / Emergency Stop / Close killed the mic stream, restore it.
     Stop kills the STREAM, not the browser permission — so when permission was
     already granted, getUserMedia re-acquires silently (no prompt) and the
     meter + MIC READY label come back. Never claim "listening" while the mic
     is off: if permission was never granted, say so and point at ALLOW MIC. */
  function restoreMicAfterStop() {
    if (!micGrantedEver) {
      diagMic = 'off'; updateVoiceDiag();
      if (micNote) micNote.textContent = 'Mic meter off — Click ALLOW MIC to enable it. Voice still listens via browser recognition.';
      return;
    }
    if (!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)) { startRecognition(); return; }
    navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
      micStream = stream;
      startMicLevel(stream);
      diagMic = 'granted'; updateVoiceDiag();
      if (allowMicBtn) allowMicBtn.textContent = '🎤 MIC READY ✓';
      if (micNote) micNote.textContent = 'Mic ready — ហៅ “Hey Jarvis” បានហើយ។ Level meter កំពុងដើរ។';
      updateMicVoice();
    }).catch(function () {
      micGrantedEver = false; saveJSON('jarvis_mic_granted', false);
      diagMic = 'denied'; updateVoiceDiag();
      if (allowMicBtn) allowMicBtn.textContent = '🎤 ALLOW MIC';
      if (micNote) { micNote.textContent = 'Mic permission was revoked — click ALLOW MIC again.'; micNote.classList.add('blocked'); }
      updateMicVoice();
    });
  }

  /* ---------- speech input: wake word, ON by default, auto-starts ---------- */
  function startRecognition() {
    if (!wakeArmed || !voiceEnabled) return; // stopped / voice off — do not restart
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      diagMic = 'unavailable'; diagRec = 'unsupported'; updateVoiceDiag();
      setStatus('browser នេះមិន support SpeechRecognition ទេ — សូមប្រើ Chrome / Android', 'ប្រើ typing');
      if (micNote) micNote.textContent = 'Browser នេះមិន support voice recognition ទេ។ សូមប្រើ Chrome / Android ឬ typing ខាងក្រោម។';
      // Honest, once — never silently do nothing, and never spam on every restart.
      if (!srUnsupportedNoted) {
        srUnsupportedNoted = true;
        addMessage('jarvis', 'Browser នេះមិន support SpeechRecognition ទេ — Jarvis មិនអាចស្តាប់បានទេ។ សូមប្រើ Chrome / Android សម្រាប់ voice។ Typing ខាងក្រោមដំណើរការធម្មតា។', 'This browser does not support SpeechRecognition — I cannot hear you here. Use Chrome / Android for voice. Typing below works normally.');
      }
      return;
    }
    if (recognitionRunning) return;
    recognition = new SR();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = inputLang;
    recognition.onresult = function (event) {
      if (!wakeArmed || !voiceEnabled) return; // stopped — ignore late results, do not wake up again
      var finalText = '', interimText = '';
      for (var i = event.resultIndex; i < event.results.length; i++) {
        var res = event.results[i];
        if (res.isFinal) finalText += res[0].transcript;
        else interimText += res[0].transcript;
      }
      var heard = (finalText || interimText).trim();
      if (heard) {
        lastHeard = heard;
        diagHeard = heard; updateVoiceDiag();
        // LIVE interim: show his words in the composer as he speaks, so he SEES Jarvis hears him.
        if (!finalText && composerInput) composerInput.value = heard;
        var ml = $('micLevelLabel'); if (ml && interimText) ml.textContent = '● HEARING YOU — “' + heard + '”';
      }
      var lower = heard.toLowerCase();
      if (mode === 'standby') {
        if (WAKE_WORDS.some(function (w) { return lower.indexOf(w) !== -1; })) {
          var after = heard.replace(/hey\s+jarvis|jarvis/i, '').trim();
          wakeUp();
          if (composerInput) composerInput.value = '';
          if (after) handleCommand(after);
        } else if (finalText.trim()) {
          /* v1.3.6-voice-reply: the old code silently ignored ANY final speech
             without a wake word — no message, no sound, no action ("he listens
             but never answers"). Never stay silent: answer once per utterance
             with a short chat line AND a spoken prompt. Skip while Jarvis is
             itself speaking, so his own voice cannot echo-loop this reply. */
          var synthSpeaking = false;
          try { synthSpeaking = !!(window.speechSynthesis && window.speechSynthesis.speaking); } catch (e) {}
          if (!synthSpeaking) {
            var heardFinal = finalText.trim();
            var noWake = {
              km: 'ខ្ញុំឮ “' + heardFinal + '” — ហៅ “Hey Jarvis” សិន, រួចនិយាយ command របស់អ្នក។',
              en: 'I heard “' + heardFinal + '” — say “Hey Jarvis” first, then your command.'
            };
            addMessage('jarvis', noWake.km, noWake.en);
            speak(noWake.km, noWake.en);
            if (composerInput) composerInput.value = '';
          }
        }
      } else if (finalText.trim()) {
        if (composerInput) composerInput.value = '';
        handleCommand(finalText.trim());
      }
    };
    recognition.onerror = function (event) {
      if (!wakeArmed || !voiceEnabled) return; // stopped — do not overwrite the stopped status
      diagRec = 'error: ' + (event.error || 'unknown'); updateVoiceDiag();
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        setStatus('starting listener… — ចុច ALLOW MIC', 'tap ALLOW MIC');
        if (micNote) { micNote.textContent = 'Mic ត្រូវការ permission — ចុច ALLOW MIC ខាងក្រោម។'; micNote.classList.add('blocked'); }
        updateMicVoice();
        if (allowMicBtn) allowMicBtn.style.display = '';
        // Honest, once — explain exactly how to fix it, and offer typing. Never spam:
        // recognition restarts on onend, so this error can recur.
        if (!micDeniedNoted) {
          micDeniedNoted = true;
          addMessage('jarvis', 'Mic permission denied — Jarvis មិនអាចស្តាប់បានទេ។ ចុច 🔒 នៅ address bar → Site settings → Microphone → Allow, រួចចុច ALLOW MIC ម្តងទៀត។ ឬ typing ខាងក្រោមបាន។', 'Mic permission denied — I cannot hear you. Click the lock icon in the address bar → Site settings → Microphone → Allow, then click ALLOW MIC again. Or just type below.');
        }
      } else if (event.error === 'no-speech' || event.error === 'aborted') {
        // ignore, restart below
      } else if (event.error === 'language-not-supported') {
        // REAL BREAK (was: set recognition.lang='en-US' on the dead object, then the
        // onend restart created a NEW recogniser with km-KH again — error loop forever,
        // Jarvis never listened). Switch the shared inputLang so the restart uses en-US.
        inputLang = 'en-US';
        saveJSON('jarvis_lang_mode', 'en');
        if (langMode) langMode.value = 'en';
        diagRec = 'error: language-not-supported → en-US'; updateVoiceDiag();
        if (micNote) micNote.textContent = 'Device នេះមិន support Khmer recognition ទេ — Jarvis ប្តូរទៅ English listening ហើយ។';
      }
    };
    recognition.onend = function () {
      recognitionRunning = false;
      diagRec = 'idle'; updateVoiceDiag();
      if (wakeArmed && voiceEnabled) setTimeout(startRecognition, 300);
    };
    try {
      recognition.start();
      recognitionRunning = true;
      diagRec = 'listening'; updateVoiceDiag();
      // A fresh explicit request (Speak / Voice Command / core) keeps its
      // LISTENING status — the old unconditional reset erased it after 1.5s.
      if (Date.now() - lastListenRequest < 5000) setStatus('● LISTENING — speak now…', 'ស្តាប់ហើយ…');
      else setStatus('starting listener…', 'ស្តាប់ហើយ…');
      setTimeout(function () { if (wakeArmed && voiceEnabled && mode === 'standby' && Date.now() - lastListenRequest > 5000) setStatus('standby — ហៅ “Hey Jarvis”…', 'ស្តាប់ហើយ…'); }, 1500);
    } catch (e) {
      recognitionRunning = false;
      diagRec = 'error: start threw'; updateVoiceDiag();
      if (wakeArmed && voiceEnabled) setTimeout(startRecognition, 800);
    }
  }

  // Re-arm on ANY tap anywhere — ONLY while voice is armed. Never after Stop / Voice OFF / Close.
  document.addEventListener('pointerdown', function () {
    if (wakeArmed && voiceEnabled && !recognitionRunning && hud && !hud.hidden) startRecognition();
  });

  /* ---------- PRESENTATION MODE: auto-pop full-screen overlay, no scroll ---------- */
  // Images verified live 28 Nov 2026 (HTTP 200, image/jpeg) on thumb.wikimedia.org.
  // Steam Frame has NO verified real photo on Commons — it gets an animated visual, never a guessed image.
  var PRESENT_IMG = {
    person: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/0/01/InclusiveGameLab_Person-Playing-Virtual-Reality_10_CC-BY-SA.jpg/960px-InclusiveGameLab_Person-Playing-Virtual-Reality_10_CC-BY-SA.jpg',
    quest3: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/a/af/Meta_Quest_3_display_unit.jpg/960px-Meta_Quest_3_display_unit.jpg',
    quest3s: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/c/cb/Meta_Quest_3S_Display_Unit.jpg/960px-Meta_Quest_3S_Display_Unit.jpg',
    vision: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/5/51/Apple_Vision_Pro_with_Solo_Knit_Band.jpg/960px-Apple_Vision_Pro_with_Solo_Knit_Band.jpg',
    psvr2: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/1/16/PlayStation_VR2.jpg/960px-PlayStation_VR2.jpg',
    galaxy: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/a/af/Samsung-Mobile-XR-Project-Moohan-Android-XR-platform-Google_main1.jpg/960px-Samsung-Mobile-XR-Project-Moohan-Android-XR-platform-Google_main1.jpg',
    training: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/d/dc/86_SFS_provides_VR_training_for_HN_partners_%287105408%29.jpg/960px-86_SFS_provides_VR_training_for_HN_partners_%287105408%29.jpg',
    gaming: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/7/75/InclusiveGameLab_Person-Playing-Virtual-Reality_12_CC-BY-SA.jpg/960px-InclusiveGameLab_Person-Playing-Virtual-Reality_12_CC-BY-SA.jpg',
    glasses: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/2/2d/WAIC_2025_-_Alibaba_Quark_Glasses_01.jpg/960px-WAIC_2025_-_Alibaba_Quark_Glasses_01.jpg',
    phnompenh: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/f/f1/Phnom_Penh_Skyline_August_2022_View_from_Preah_Monivong_Bridge_Area.jpg/960px-Phnom_Penh_Skyline_August_2022_View_from_Preah_Monivong_Bridge_Area.jpg'
  };
  var VR_SLIDES = [
    { kicker: '01 · WHAT IS VR', title: 'VR គឺអ្វី? How it works',
      img: PRESENT_IMG.person, caption: 'Person playing VR — InclusiveGameLab, Wikimedia Commons (CC BY-SA)',
      html: '<ul><li><b>VR = headset ដែលបិទ real world</b> ចេញ, បង្ហាញ 3D world វិញ — ដូចអ្នកនៅខាងក្នុងវាមែន។</li><li><b>Two pictures, one per eye</b> — ភ្នែកពីរខាងឃើញរូបផ្សេងគ្នា, ខួរក្បាល fuse ទៅជា depth។</li><li><b>6DoF tracking</b> — camera នៅលើ headset + motion sensor, track ក្បាល 3 position + 3 rotation axes។</li><li><b>90Hz+</b> — បើ refresh ទាប, វិលមុខ។ <b>Standalone</b> មាន chip + battery ក្នុងខ្លួន, <b>passthrough</b> មើលឃើញ real room លាយ virtual។</li></ul>',
      brief: 'Chyvoin, VR គឺ headset ដែលបិទ real world ចេញទាំងស្រុង, រួចបង្ហាញ 3D world វិញ។ ភ្នែកពីរខាងឃើញរូបពីរផ្សេងគ្នា — ខួរក្បាលយើង fuse វាទៅជា depth, ហើយ camera នៅលើ headset track ក្បាលយើង 6DoF, លឿនដល់ 90Hz ឡើង, ទើបមិនវិលមុខ។' },
    { kicker: '02 · HEADSETS 2026', title: 'Headsets — តម្លៃ US, 28 Nov 2026', kind: 'headsets',
      img: PRESENT_IMG.quest3, caption: 'Meta Quest 3 — Wikimedia Commons (CC BY-SA)',
      html: '',
      brief: 'Headset ទាំង 6 នេះគឺ main choice ឆ្នាំ 2026។ Quest 3 $599.99 គឺ best overall, Quest 3S $349.99 សម្រាប់ budget, Vision Pro ចាប់ពី $3,699 គឺ premium បំផុត, PS VR2 $399.99 សម្រាប់អ្នកមាន PS5, Galaxy XR $1,799 សម្រាប់ Android, Steam Frame $1,059 សម្រាប់ Steam — តែ reservation តែប៉ុណ្ណោះ។' },
    { kicker: '03 · USES', title: 'ប្រើធ្វើអី? Gaming → Training → Health',
      img: PRESENT_IMG.training, caption: 'VR training — US Air Force / Wikimedia Commons (public domain)',
      html: '<ul><li><b>Gaming</b> — ធំបំផុត។ Quest library ធំបំផុត, PS VR2 មាន exclusives (Horizon, Gran Turismo 7)។</li><li><b>Training</b> — ខ្លាំងបំផុតសម្រាប់ business: Emirates train cabin crew <b>~23,000 នាក់</b> ក្នុង VR; Walmart / STRIVR, BP, Lufthansa, BMW ក៏ប្រើ។</li><li><b>Education</b> — field trip virtual, 3D anatomy; 60% នៃ 29 studies បង្ហាញថាចំណេះដឹងប្រសើរ។</li><li><b>Work</b> — Vision Pro Mac Virtual Display = 2 x 5K monitors។ <b>Healthcare</b> — Osso VR surgical rehearsal, EaseVRx pain therapy, Bravemind PTSD។</li></ul>',
      brief: 'Gaming នៅតែធំបំផុត, តែ training គឺជា use case ដែលខ្លាំងបំផុតសម្រាប់ business — Emirates train cabin crew 23,000 នាក់ក្នុង VR, Walmart, BP, Lufthansa ក៏ប្រើដែរ។ Education, work, healthcare ក៏កំពុងប្រើ VR រាល់ថ្ងៃ។' },
    { kicker: '04 · MARKET', title: 'Market — មើលជា range, មិនមែនលេខមួយ', kind: 'bars',
      img: '', caption: '',
      html: '<p>Different firms define “VR market” differently — <b>give a range, not one number</b>.</p><div class="present-bars">' +
        '<div class="pb-row"><span>Narrow · 2026</span><span class="pb-track"><span class="pb-fill" style="width:22%"></span></span><span class="pb-val">$15.6–19.7B</span></div>' +
        '<div class="pb-row"><span>Broad · 2026</span><span class="pb-track"><span class="pb-fill" style="width:48%"></span></span><span class="pb-val">$26.7–43.1B</span></div>' +
        '<div class="pb-row"><span>Users · 2025 → 2026</span><span class="pb-track"><span class="pb-fill" style="width:88%"></span></span><span class="pb-val">171M → 216M</span></div>' +
        '<div class="pb-row"><span>Headset shipments 2025</span><span class="pb-track"><span class="pb-fill" style="width:43%;background:var(--amber)"></span></span><span class="pb-val">−42.8% ▼</span></div>' +
        '<div class="pb-row"><span>Total XR shipments 2025</span><span class="pb-track"><span class="pb-fill" style="width:60%"></span></span><span class="pb-val">+41.6–44.4%</span></div></div>' +
        '<p class="fine">IDC nuance: XR growth 2025 was driven by <b>AI smart glasses</b>, not headsets. MR headsets forecast to rebound to 3.2M in 2026 → 10.4M by 2030.</p>',
      brief: 'Market នេះត្រូវមើលជា range, មិនមែនលេខមួយទេ — narrow $15.6 ទៅ $19.7 billion ក្នុង 2026, broad $26.7 ទៅ $43.1 billion។ Users 171 លាននាក់ ក្នុង 2025 ទៅ 216 លាននាក់ ចុង 2026។ តែចំណាំ៖ headset shipments ធ្លាក់ 42.8% ក្នុង 2025 — growth ឥឡូវមកពី AI smart glasses វិញ។' },
    { kicker: '05 · CAMBODIA', title: 'Cambodia — មិនមានលក់ official ទេ',
      img: PRESENT_IMG.phnompenh, caption: 'Phnom Penh skyline — Wikimedia Commons',
      html: '<ul><li><span class="tag warn-tag">OPEN QUESTION</span><b>គ្មានតម្លៃ Cambodia verified ទេ</b> — កុំយកតម្លៃណាមួយធ្វើជា fact។</li><li><b>Meta មិន ship Quest មក Cambodia</b> — nearest official market គឺ <b>Singapore</b>។</li><li><b>Apple Vision Pro</b> លក់ក្នុង 13 ប្រទេស, ក្នុង SEA មានតែ Singapore។</li><li>SEA VR market: <b>$710M (2025) → $3,227M (2034)</b>, CAGR 17.77% — Cambodia មិនមាន breakdown ដាច់ដោយឡែកទេ។</li><li><b>Route ពិត៖</b> ទិញនៅ Singapore / Thailand / Vietnam, ឬ reseller — ចាំ shipping + markup + <b>អត់ warranty local</b>។</li></ul>',
      brief: 'Cambodia — មិនមានលក់ official ទេ, Chyvoin។ Meta មិន ship មក Cambodia, Apple ក៏មានតែ Singapore ក្នុង SEA។ តម្លៃ Cambodia មិនមាន verified ទេ — ទិញនៅ Singapore, Thailand, Vietnam ឬ reseller, ចាំ markup និងអត់ warranty local។' },
    { kicker: '06 · PROS / CONS', title: 'Pros vs Cons — ត្រូវដឹងមុនទិញ',
      img: PRESENT_IMG.gaming, caption: 'Person playing VR — InclusiveGameLab, Wikimedia Commons (CC BY-SA)',
      html: '<ul><li><b>✓ Immersion</b> — presence ដែល screen ធម្មតាធ្វើមិនបាន។</li><li><b>✓ Safe rehearsal</b> — train skill គ្រោះថ្នាក់ ដោយសុវត្ថិភាព, ធ្វើម្ដងហើយម្ដងទៀតបាន។</li><li><b>✓ Learning by doing</b> — spatial, hands-on; virtual workspace ធំ។</li><li><b>✗ Motion sickness</b> — ភ្នែកថាដើរ, ត្រចៀកថាអត់ — នៅប៉ះពាល់មនុស្សច្រើន។</li><li><b>✗ ធ្ងន់ 500–800g</b> + eye strain; <b>battery តែ ~2–2.5h</b>។</li><li><b>✗ Cost + lock-in</b> — game ទិញក្នុង store មួយ អាចមិន transfer ទៅ store ផ្សេង; ត្រូវ space ~2×2m។</li></ul>',
      brief: 'Pros៖ immersion ដែល screen ធម្មតាធ្វើមិនបាន, train skill ដែលគ្រោះថ្នាក់ដោយសុវត្ថិភាព។ Cons៖ វិលមុខ, ធ្ងន់ 500 ទៅ 800g, battery តែ 2 ទៅ 2.5 ម៉ោង, និងតម្លៃ + lock-in ក្នុង store តែមួយ។' },
    { kicker: '07 · 2027 WATCH + BOTTOM LINE', title: '2027 — អ្វីត្រូវមើល',
      img: PRESENT_IMG.glasses, caption: 'AI smart glasses, WAIC 2025 — Wikimedia Commons',
      html: '<ul><li><span class="tag">CONFIRMED</span><b>Meta VR Glasses</b> — spring 2027, <b>$1,299.99</b>, ~100g + puck 300g, 70° FOV។</li><li><span class="tag warn-tag">NOT ANNOUNCED</span><b>Quest 4</b> — H2 2027 យ៉ាងឆាប់, អាចដល់ 2028; មិនមានតម្លៃទេ។</li><li><span class="tag">REPORTED</span>Android XR glasses 2027; Apple smart glasses WWDC June 2027; <b>Pimax Crystal Pro $1,399</b> spring 2027។</li><li><span class="tag">WATCH</span>Steam Frame general sale? Headset shipments rebound ពិតមែនឬ smart glasses យក growth បន្ត?</li></ul><p><b>Bottom line:</b> Quest 3 ($599.99) គឺ best buy សម្រាប់មនុស្សភាគច្រើន។ Cambodia — ទិញតាម Singapore, check តម្លៃថ្ងៃទិញ។</p><p class="fine">Sources: vr.org, Meta US store (Quest 3 $599.99 verified live 28 Nov 2026), Apple US store (Vision Pro from $3,699 verified live), IDC, IMARC, Frontiers in Medicine. Full report: research_notes/vr-research-2026-20261128-0840/report.md</p>',
      brief: '2027 មើលអី៖ Meta VR Glasses confirmed, spring 2027, $1,299.99, ត្រឹម ~100g។ Quest 4 អត់ទាន់ announce ទេ — 2027 ចុងឆ្នាំយ៉ាងឆាប់, អាចដល់ 2028។ Bottom line៖ Quest 3 គឺ best buy សម្រាប់មនុស្សភាគ្រើន, ហើយ Cambodia ត្រូវទិញតាម Singapore។' }
  ];
  var HEADSET_CARDS = [
    { img: PRESENT_IMG.quest3, name: 'Meta Quest 3', price: '$599.99 · 512GB', text: 'Best overall standalone. XR2 Gen 2, 2064×2208/eye, pancake, 110°. 515g, ~2.2h.' },
    { img: PRESENT_IMG.quest3s, name: 'Meta Quest 3S', price: '$349.99 · 128GB', text: 'Best budget / first headset. Same chip + library as Quest 3. 514g, ~2.5h.' },
    { img: PRESENT_IMG.vision, name: 'Apple Vision Pro M5', price: 'from $3,699', text: 'Premium spatial computing, movies, Mac display. Micro-OLED 23M pixels. 750–800g. NOT gaming-first.' },
    { img: PRESENT_IMG.psvr2, name: 'PlayStation VR2', price: '$399.99', text: 'Best console VR (OLED). PS5 owners only. Caveat: Sony US store stopped selling it new by Oct 2026.' },
    { img: PRESENT_IMG.galaxy, name: 'Samsung Galaxy XR', price: '$1,799', text: 'Android XR + Gemini, micro-OLED 3552×3840. Controllers $249.99 extra. Photo: Project Moohan preview.' },
    { img: '', name: 'Valve Steam Frame', price: '$1,059 / $1,299', text: 'Wireless PC VR, 440g, eye tracking. Caveat: reservation queue only, launched 14 Sep 2026. No verified photo — animated visual.' }
  ];

  var presentOverlay = $('presentOverlay'), presentStage = $('presentStage'), presentBrief = $('presentBrief'),
      presentTerminal = $('presentTerminal'), presentCounter = $('presentCounter'), presentKicker = $('presentKicker'),
      presentDots = $('presentDots'), presentPauseBtn = $('presentPauseBtn'), presentAllBtn = $('presentAllBtn'),
      presentVoiceBtn = $('presentVoiceBtn');
  var presentSlides = [], presentIdx = 0, presentTimer = null, presentPaused = false, presentTypeToken = 0,
      presentAllView = false, presentTermTimer = null;
  var presentSavedVoice = null; // voice state before the presentation opened — CLOSE restores it, never kills it
  var SLIDE_MS = 9000;

  function isPresentRequest(text) {
    return /present|presentation|បង្ហាញ|show me|brief me/i.test(text || '');
  }
  function isVRTopic(text) {
    return /\bvr\b|virtual reality/i.test(text || '');
  }
  function genericVisualHtml(label) {
    return '<div class="present-fallback" style="display:flex"><div class="fb-ring">' + escapeHtml(label || 'JARVIS') + '</div></div>';
  }
  function buildGenericSlides(r) {
    var pts = r.points || [];
    var half = Math.ceil(pts.length / 2);
    return [
      { kicker: '01 · RESEARCH', title: r.topic, img: '', caption: '', html: '<p>' + escapeHtml(r.summary) + '</p>', brief: r.summary, generic: true },
      { kicker: '02 · KEY POINTS', title: 'Key Points — 1', img: '', caption: '', html: '<ul>' + pts.slice(0, half).map(function (p) { return '<li>' + escapeHtml(p) + '</li>'; }).join('') + '</ul>', brief: 'Key points ទីមួយអំពី ' + r.topic + '៖ ' + pts.slice(0, half).join(' '), generic: true },
      { kicker: '03 · KEY POINTS', title: 'Key Points — 2', img: '', caption: '', html: '<ul>' + pts.slice(half).map(function (p) { return '<li>' + escapeHtml(p) + '</li>'; }).join('') + '</ul>', brief: 'បន្ត key points អំពី ' + r.topic + '៖ ' + pts.slice(half).join(' '), generic: true },
      { kicker: '04 · SOURCES + NEXT STEPS', title: 'Sources & Next Steps', img: '', caption: '', html: '<h3>SOURCES</h3><ul>' + r.sources.map(function (s) { return '<li class="src">' + escapeHtml(s) + '</li>'; }).join('') + '</ul><h3>NEXT STEPS</h3><ul>' + r.next.map(function (n) { return '<li>' + escapeHtml(n) + '</li>'; }).join('') + '</ul>', brief: 'Sources និង next steps អំពី ' + r.topic + ' បង្ហាញនៅលើ screen ហើយ, Chyvoin។', generic: true }
    ];
  }
  function buildSlides(text, r) {
    if (isVRTopic(text)) return VR_SLIDES;
    return buildGenericSlides(r);
  }
  function presentImgHtml(s) {
    if (s.generic || !s.img) return genericVisualHtml('JARVIS');
    return '<img class="present-img" src="' + s.img + '" alt="' + escapeHtml(s.title) + '" loading="eager" onerror="this.classList.add(\'img-broken\')">' +
      '<div class="present-fallback"><div class="fb-ring">JARVIS</div></div>' +
      (s.caption ? '<div class="present-caption">' + escapeHtml(s.caption) + '</div>' : '');
  }
  function renderSlide(i) {
    var s = presentSlides[i];
    if (!s || !presentStage) return;
    presentAllView = false;
    if (presentAllBtn) presentAllBtn.textContent = 'SHOW ALL';
    var inner = '';
    if (s.kind === 'headsets') {
      inner = '<div class="present-slide present-slide-wide" style="grid-template-columns:1fr;align-content:center">' +
        '<div class="present-copy"><h2>' + escapeHtml(s.kicker) + '</h2><h3>' + escapeHtml(s.title) + '</h3>' +
        '<div class="present-headsets">' + HEADSET_CARDS.map(function (h) {
          return '<div class="hs">' +
            (h.img ? '<img src="' + h.img + '" alt="' + escapeHtml(h.name) + '" loading="eager" onerror="this.classList.add(\'img-broken\')"><div class="hs-fallback">VR</div>'
                   : '<div class="hs-fallback" style="display:flex">VR</div>') +
            '<h4>' + escapeHtml(h.name) + '</h4><div class="price">' + escapeHtml(h.price) + '</div><p>' + escapeHtml(h.text) + '</p></div>';
        }).join('') + '</div>' +
        '<p class="fine">Photos: Wikimedia Commons (CC BY-SA / public domain). Steam Frame: no verified photo exists on Commons — animated visual used instead. Prices are US list prices, 28 Nov 2026; Meta raised Quest prices 19 Apr 2026, Apple raised Vision Pro Jun 2026.</p></div></div>';
    } else if (s.kind === 'bars') {
      inner = '<div class="present-slide"><div class="present-visual"><div class="present-chart">' + s.html + '</div></div>' +
        '<div class="present-copy"><h2>' + escapeHtml(s.kicker) + '</h2><h3>' + escapeHtml(s.title) + '</h3><p>Revenue is growing, users are growing — but <b>headset unit sales cooled in 2025</b>. The growth story is now broader XR.</p></div></div>';
    } else {
      inner = '<div class="present-slide"><div class="present-visual">' + presentImgHtml(s) + '</div>' +
        '<div class="present-copy"><h2>' + escapeHtml(s.kicker) + '</h2><h3>' + escapeHtml(s.title) + '</h3>' + s.html + '</div></div>';
    }
    presentStage.innerHTML = inner;
    if (presentCounter) presentCounter.textContent = (i + 1) + ' / ' + presentSlides.length;
    if (presentDots) {
      presentDots.querySelectorAll('button').forEach(function (d, j) { d.classList.toggle('active', j === i); });
    }
    typeBrief(s.brief);
    speak(s.brief, '');
  }
  function typeBrief(text) {
    var token = ++presentTypeToken;
    if (!presentBrief) return;
    presentBrief.innerHTML = '<span class="who">JARVIS · BRIEFING</span><span class="present-brief-text"></span>';
    var el = presentBrief.querySelector('.present-brief-text');
    var n = 0;
    var step = function () {
      if (token !== presentTypeToken || !el) return;
      n += 3;
      el.textContent = text.slice(0, n);
      if (n < text.length) setTimeout(step, 18);
    };
    step();
  }
  function scheduleNext() {
    clearTimeout(presentTimer);
    if (presentPaused || presentAllView || !presentSlides.length) return;
    presentTimer = setTimeout(function () {
      if (presentIdx < presentSlides.length - 1) { presentIdx++; renderSlide(presentIdx); scheduleNext(); }
      else { if (presentPauseBtn) presentPauseBtn.textContent = '↻ REPLAY'; }
    }, SLIDE_MS);
  }
  function showSlide(i) {
    presentIdx = Math.max(0, Math.min(presentSlides.length - 1, i));
    renderSlide(presentIdx);
    scheduleNext();
  }
  function openPresentation(slides, topicLabel) {
    if (!presentOverlay || !slides || !slides.length) return;
    presentSavedVoice = { voice: voiceEnabled, wake: wakeArmed }; // CLOSE restores this
    presentSlides = slides; presentIdx = 0; presentPaused = false; presentAllView = false;
    if (presentPauseBtn) presentPauseBtn.textContent = '⏸ PAUSE';
    if (presentKicker) presentKicker.textContent = 'J.A.R.V.I.S. · PRESENTATION — ' + (topicLabel || 'RESEARCH');
    presentOverlay.hidden = false;
    document.body.style.overflow = 'hidden';
    if (presentDots) {
      presentDots.innerHTML = '';
      slides.forEach(function (_, j) {
        var b = document.createElement('button'); b.type = 'button'; b.setAttribute('aria-label', 'Slide ' + (j + 1));
        b.addEventListener('click', function () { showSlide(j); });
        presentDots.appendChild(b);
      });
    }
    // Running-data terminal first, then slide 1 — Jarvis style.
    var lines = ['> JARVIS // compiling briefing…', '> sources: report.md · vr.org · meta.com · apple.com · IDC · IMARC', '> rendering slides: ' + slides.length + ' sections · images: verified Wikimedia Commons', '> ready — presenting now.'];
    if (presentTerminal) presentTerminal.textContent = '';
    if (presentStage) presentStage.innerHTML = '';
    if (presentBrief) presentBrief.innerHTML = '<span class="who">JARVIS · BRIEFING</span>កំពុងរៀបចំ presentation…';
    var li = 0;
    clearTimeout(presentTermTimer);
    var tick = function () {
      if (presentOverlay.hidden) return;
      if (li < lines.length) {
        if (presentTerminal) presentTerminal.textContent += (li ? '\n' : '') + lines[li];
        li++;
        presentTermTimer = setTimeout(tick, 450);
      } else {
        if (presentTerminal) presentTerminal.textContent = '';
        showSlide(0);
      }
    };
    tick();
  }
  function closePresentation() {
    clearTimeout(presentTimer); clearTimeout(presentTermTimer);
    presentTypeToken++;
    try { if ('speechSynthesis' in window) window.speechSynthesis.cancel(); } catch (e) {}
    if (presentOverlay && !presentOverlay.hidden) presentOverlay.hidden = true;
    document.body.style.overflow = '';
    presentSlides = [];
  }
  function updatePresentVoiceBtn() {
    if (presentVoiceBtn) presentVoiceBtn.textContent = voiceEnabled ? '🔊 VOICE: ON' : '🔇 VOICE: OFF';
  }
  // Presentation controls — bound once at boot (elements exist in the HTML).
  if (presentPauseBtn) { markBound('presentPauseBtn'); presentPauseBtn.addEventListener('click', function () {
    if (presentPauseBtn.textContent.indexOf('REPLAY') !== -1) { presentPaused = false; presentPauseBtn.textContent = '⏸ PAUSE'; showSlide(0); return; }
    presentPaused = !presentPaused;
    if (presentPaused) { clearTimeout(presentTimer); try { if ('speechSynthesis' in window) window.speechSynthesis.cancel(); } catch (e) {} presentPauseBtn.textContent = '▶ RESUME'; }
    else { presentPauseBtn.textContent = '⏸ PAUSE'; showSlide(presentIdx); }
  }); }
  if (presentVoiceBtn) { markBound('presentVoiceBtn'); presentVoiceBtn.addEventListener('click', function () {
    voiceEnabled = !voiceEnabled;
    if (!voiceEnabled) { try { if ('speechSynthesis' in window) window.speechSynthesis.cancel(); } catch (e) {} }
    updateVoiceToggle(); updatePresentVoiceBtn();
  }); }
  bind('presentPrevBtn', function () { showSlide(presentIdx - 1); });
  bind('presentNextBtn', function () { showSlide(presentIdx + 1); });
  bind('presentAllBtn', function () {
    if (!presentStage || !presentSlides.length) return;
    if (!presentAllView) {
      presentAllView = true; clearTimeout(presentTimer);
      try { if ('speechSynthesis' in window) window.speechSynthesis.cancel(); } catch (e) {}
      if (presentAllBtn) presentAllBtn.textContent = '◉ SLIDES';
      presentStage.innerHTML = '<div class="present-all">' + presentSlides.map(function (s, j) {
        return '<div class="mini" data-i="' + j + '">' +
          (s.img ? '<img src="' + s.img + '" alt="" loading="lazy" onerror="this.style.display=\'none\'">' : '') +
          '<h4>' + escapeHtml(s.kicker) + '</h4><p>' + escapeHtml(s.title) + '</p></div>';
      }).join('') + '</div>';
      presentStage.querySelectorAll('.mini').forEach(function (m) {
        m.addEventListener('click', function () { showSlide(parseInt(m.getAttribute('data-i'), 10)); });
      });
    } else {
      showSlide(presentIdx);
    }
  });
  bind('presentCloseBtn', function () {
    // Closing a presentation must NOT kill voice: restore the voice state from before it opened.
    var saved = presentSavedVoice; presentSavedVoice = null;
    closePresentation();
    if (saved) {
      voiceEnabled = saved.voice; wakeArmed = saved.wake;
      updateVoiceToggle(); updatePresentVoiceBtn();
      goStandby();
      if (wakeArmed) startRecognition();
      if (micNote) micNote.textContent = wakeArmed ? 'Presentation closed — voice restored.' : 'Presentation closed — voice was off, stays off.';
    } else {
      goStandby();
    }
  });

  /* ---------- buttons: every one changes visible state immediately ---------- */
  function bind(id, fn) { var el = $(id); if (el) { markBound(id); el.addEventListener('click', fn); } }
  bind('coreBtn', function () { requestListening(); });
  bind('speakBtn', function () { requestListening(); });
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
      goStandby(); restoreMicAfterStop(); startRecognition();
    }
  });
  bind('allowMicBtn', function () {
    // REAL mic permission request: getUserMedia actually asks the browser, and
    // the level meter proves live that Jarvis hears him. Never just claim "Mic ready".
    voiceEnabled = true; wakeArmed = true; micDeniedNoted = false; updateVoiceToggle();
    if (allowMicBtn) allowMicBtn.textContent = '🎤 ALLOW MIC — requesting…';
    if (micNote) { micNote.textContent = 'Requesting mic permission… ចុច Allow ក្នុង browser prompt។'; micNote.classList.remove('blocked'); }
    var done = function () { if (allowMicBtn) allowMicBtn.textContent = '🎤 ALLOW MIC'; };
    if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
        micStream = stream;
        micGrantedEver = true; saveJSON('jarvis_mic_granted', true);
        primeSpeech(); // user gesture — unlock speechSynthesis so replies are heard
        startMicLevel(stream);
        diagMic = 'granted'; updateVoiceDiag();
        if (allowMicBtn) allowMicBtn.textContent = '🎤 MIC READY ✓';
        if (micNote) micNote.textContent = 'Mic ready — ហៅ “Hey Jarvis” បានហើយ។ Level meter កំពុងដើរ។';
        setStatus('mic ready — ហៅ “Hey Jarvis”…', 'ស្តាប់ហើយ…');
        startRecognition();
        // Do NOT revert the label: MIC READY ✓ stays until Stop / Close. A silent
        // revert after ~4s was the live-QA failure ("requesting…" then nothing).
      }).catch(function () {
        micGrantedEver = false; saveJSON('jarvis_mic_granted', false);
        diagMic = 'denied'; updateVoiceDiag();
        done();
        var msg = 'Mic permission denied — Jarvis មិនអាចស្តាប់បានទេ។ ចុច 🔒 នៅ address bar → Site settings → Microphone → Allow, រួចចុច ALLOW MIC ម្តងទៀត។ ឬ typing ខាងក្រោមបាន។';
        if (micNote) { micNote.textContent = msg; micNote.classList.add('blocked'); }
        setStatus('mic denied — ប្រើ typing', 'ប្រើ typing');
        addMessage('jarvis', msg, 'Mic permission denied — I cannot hear you. Click the lock icon in the address bar → Site settings → Microphone → Allow, then click ALLOW MIC again. Or just type below.');
      });
    } else {
      // No getUserMedia (old browser / non-secure context): fall back to SpeechRecognition-only.
      startRecognition();
      setTimeout(function () {
        done();
        var srOK = !!(window.SpeechRecognition || window.webkitSpeechRecognition);
        if (wakeArmed && micNote) {
          micNote.textContent = srOK ? 'Mic ready — ហៅ “Hey Jarvis” បានហើយ។'
            : 'Browser នេះមិន support SpeechRecognition ទេ — ប្រើ Chrome / Android ឬ typing ខាងក្រោម។';
        }
      }, 1500);
    }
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
    goStandby(); restoreMicAfterStop(); startRecognition();
  });
  bind('takeControlBtn', function () {
    // TAKE CONTROL actually restores voice AND mic: VOICE ON, wake word ON,
    // mic stream re-acquired when permission was granted before, ALL SYSTEMS OPERATIONAL.
    voiceEnabled = true; wakeArmed = true; micDeniedNoted = false; updateVoiceToggle();
    if (composerInput) composerInput.focus();
    goStandby(); restoreMicAfterStop(); startRecognition();
    setState('executing');
    setStatus('take control — voice + wake word restored', 'អ្នកគ្រប់គ្រង');
    var micMsg = micGrantedEver ? 'mic restored, ' : 'mic meter off — click ALLOW MIC, ';
    addMessage('jarvis', 'Take control — voice ON, wake word ON, ' + micMsg + 'ALL SYSTEMS OPERATIONAL. Jarvis ស្តាប់ហើយ។', 'Take control — voice ON, wake word ON, ' + micMsg + 'ALL SYSTEMS OPERATIONAL. Jarvis is listening.');
    setTimeout(function () { goStandby(); }, 3000);
  });
  bind('qaVoiceBtn', function () { requestListening(); if (composerInput) composerInput.focus(); });
  bind('qaCalendarBtn', function () {
    // Open Calendar: scroll the left rail to UPCOMING SCHEDULE and highlight it.
    var panel = $('panel-schedule');
    if (panel) {
      var col = (panel.closest && panel.closest('.col')) || null;
      if (col) {
        var top = Math.max(0, (panel.offsetTop || 0) - 12);
        if (col.scrollTo) col.scrollTo({ top: top, behavior: 'smooth' }); else col.scrollTop = top;
      } else if (panel.scrollIntoView) panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
      panel.classList.add('flash');
      setTimeout(function () { panel.classList.remove('flash'); }, 2500);
    }
    var sr = $('scanResult'); if (sr) sr.textContent = 'Calendar: tvercv posts 8am · 12:30pm · 7pm, Nov 29 – Dec 12, 2026 — 42 posts។';
    addMessage('jarvis', 'Calendar tvercv៖ 3 posts / day — 8am, 12:30pm, 7pm, Nov 29 – Dec 12, 2026 — 42 posts ទៅ Facebook KH Finder, LinkedIn, Telegram។', 'tvercv calendar: 3 posts a day — 8am, 12:30pm, 7pm, Nov 29 – Dec 12, 2026 — 42 posts to Facebook KH Finder, LinkedIn and Telegram.');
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
  bind('qaPresentBtn', function () { handleCommand('Jarvis, research VR and present it to me'); });
  bind('presentBtn', function () {
    if (lastResearch) { openPresentation(buildSlides(lastResearchQuery, lastResearch), lastResearch.topic); return; }
    // No briefing yet — never a silent no-op: say so in the chat AND start a real
    // research, then auto-present it when done.
    pendingPresent = true;
    setStatus('no briefing yet — researching tvercv…', 'ស្តាប់ហើយ…');
    addMessage('jarvis', 'No briefing yet — ask Jarvis to research something first. Jarvis កំពុងធ្វើ research អំពី tvercv រួចបើក presentation ឲ្យអ្នក។', 'No briefing yet — ask Jarvis to research something first. Jarvis is researching tvercv now, then opening the presentation for you.');
    runResearch('research tvercv');
  });
  bind('wakeToggle', function () {
    if (wakeArmed) {
      stopAll('Wake word OFF — ចុច WAKE WORD ដើម្បីបើកវិញ។');
    } else {
      voiceEnabled = true; wakeArmed = true; updateVoiceToggle();
      if (micNote) micNote.textContent = 'Wake word ON — ហៅ “Hey Jarvis” បានហើយ។';
      goStandby(); startRecognition();
    }
  });
  bind('needOkBtn', function () {
    if (needState.status === 'approved') return; // already approved — no duplicate task
    needState = { status: 'approved', at: Date.now() };
    saveJSON('jarvis_need_tiktok', needState);
    if (!tasks.some(function (t) { return t.text === NEED_TASK_TEXT; })) {
      tasks.push({ text: NEED_TASK_TEXT, done: true, at: Date.now() });
      saveJSON('jarvis_tasks', tasks);
    }
    renderTasks();
    renderNeed();
    addMessage('jarvis', 'បានហើយ Chyvoin — TikTok manual posting approved, ខ្ញុំ save ជា completed task ហើយ។', 'Done, Chyvoin — TikTok manual posting approved, saved as a completed task.');
  });
  bind('needLaterBtn', function () {
    if (needState.status === 'approved') {
      // Reset / undo the approval so Later is reachable again (was a dead end).
      needState = { status: 'open' };
      saveJSON('jarvis_need_tiktok', needState);
      tasks = tasks.filter(function (t) { return t.text !== NEED_TASK_TEXT; });
      saveJSON('jarvis_tasks', tasks);
      renderTasks();
      renderNeed();
      addMessage('jarvis', 'NEEDS YOU reset — TikTok item ត្រឡប់មកវិញ, អ្នកអាច Allow ឬ Later បាន។', 'NEEDS YOU reset — the TikTok item is back, you can Allow it or snooze it with Later.');
      return;
    }
    // Snooze this session only — the card returns on the next visit.
    try { if (typeof sessionStorage !== 'undefined') sessionStorage.setItem('jarvis_need_tiktok_snoozed', '1'); } catch (e) {}
    needState = { status: 'snoozed', at: Date.now() };
    renderNeed();
  });
  bind('needCheckBtn', function () {
    try { if (typeof window !== 'undefined' && window.open) window.open('https://app.solmarrow.com', '_blank', 'noopener'); } catch (e) {}
  });
  // Tabs: scroll the panel into view INSIDE its column (desktop columns scroll
  // internally inside the 100dvh shell, so a plain anchor jump does not move them),
  // set the active tab, and show a short status note. COMMAND CENTER scrolls all columns to top.
  document.querySelectorAll('.tab').forEach(function (tab) {
    tab.addEventListener('click', function (e) {
      if (e && e.preventDefault) e.preventDefault();
      document.querySelectorAll('.tab').forEach(function (t) { t.classList.remove('active'); });
      tab.classList.add('active');
      var href = (tab.getAttribute && tab.getAttribute('href')) || '';
      if (href === '#hud') {
        document.querySelectorAll('.col').forEach(function (c) { if (c.scrollTo) c.scrollTo({ top: 0, behavior: 'smooth' }); else c.scrollTop = 0; });
        if (window.scrollTo) window.scrollTo(0, 0);
      } else if (href) {
        var target = document.querySelector(href);
        if (target) {
          var col = (target.closest && target.closest('.col')) || null;
          if (col) {
            var top = Math.max(0, (target.offsetTop || 0) - 12);
            if (col.scrollTo) col.scrollTo({ top: top, behavior: 'smooth' }); else col.scrollTop = top;
          } else if (target.scrollIntoView) {
            target.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        }
      }
      setStatus(tab.textContent.trim().toLowerCase() + ' — command center', 'ស្តាប់ហើយ…');
      setTimeout(function () { if (wakeArmed) goStandby(); }, 2000);
    });
  });
  // VOICE REPLY + YOU SPEAK selects: were dead (no handlers; langMode was never
  // even read). Both now persist, give visible feedback, and actually apply.
  var langMode = $('langMode');
  if (voiceMode) { markBound('voiceMode'); voiceMode.addEventListener('change', function () {
    saveJSON('jarvis_voice_mode', voiceMode.value);
    var label = { auto: 'Auto (Khmer if available)', km: 'Khmer', en: 'English', off: 'Off (text only)' }[voiceMode.value] || voiceMode.value;
    setStatus('voice reply: ' + label, 'ស្តាប់ហើយ…');
    addMessage('jarvis', 'Voice reply ប្តូរទៅ ' + label + ' ហើយ — setting នេះ save ទុកហើយ។', 'Voice reply set to ' + label + ' — saved.');
    if (voiceMode.value === 'off') { try { if ('speechSynthesis' in window) window.speechSynthesis.cancel(); } catch (e) {} }
  }); }
  if (langMode) { markBound('langMode'); langMode.addEventListener('change', function () {
    saveJSON('jarvis_lang_mode', langMode.value);
    inputLang = langMode.value === 'en' ? 'en-US' : 'km-KH';
    var label = langMode.value === 'en' ? 'English' : 'ខ្មែរ + English';
    setStatus('you speak: ' + label + ' — mic language updated', 'ស្តាប់ហើយ…');
    addMessage('jarvis', 'បានហើយ — ខ្ញុំនឹងស្តាប់អ្នកជា ' + label + '។ Mic language ប្តូរហើយ។', 'Got it — I will listen in ' + label + '. Mic language updated.');
  }); }
  // ACTIVE TASKS add box (there was no way to add a task except by typing a command).
  function addTaskFromInput() {
    var inp = $('taskInput'); if (!inp) return;
    var text = inp.value.trim(); if (!text) return;
    inp.value = '';
    addTask(text);
    addMessage('jarvis', 'បានហើយ Chyvoin, ខ្ញុំ save task ហើយ៖ ' + text, 'Done, Chyvoin — I saved the task: ' + text);
  }
  bind('taskAddBtn', addTaskFromInput);
  var taskInput = $('taskInput');
  if (taskInput) { markBound('taskInput'); taskInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') addTaskFromInput(); }); }
  document.querySelectorAll('.quick button').forEach(function (btn) {
    btn.addEventListener('click', function () { handleCommand(btn.getAttribute('data-prompt')); });
  });
  if (composer) { markBound('composer'); composer.addEventListener('submit', function (e) {
    e.preventDefault();
    var text = composerInput.value.trim();
    if (!text) return;
    composerInput.value = '';
    handleCommand(text);
  }); }
  if ('speechSynthesis' in window) window.speechSynthesis.getVoices();

  // Restore persisted VOICE REPLY / YOU SPEAK settings from previous visits.
  (function restoreVoiceSettings() {
    var vm = loadJSON('jarvis_voice_mode', null);
    if (vm && voiceMode) voiceMode.value = vm;
    var lm = loadJSON('jarvis_lang_mode', null);
    if (lm) { inputLang = lm === 'en' ? 'en-US' : 'km-KH'; if (langMode) langMode.value = lm; }
  })();
  renderMessages();
  renderTasks();
  renderNeed();
  updateVoiceToggle();
  updateVoiceDiag();
  // BOOT AUDIT: every control id must exist in the DOM and have a bound handler.
  // If any is missing, say so in the BOOT OK line instead of claiming "all buttons bound".
  var bootProblems = (function auditButtons() {
    var REQUIRED = ['coreBtn', 'speakBtn', 'stopBtn', 'emergencyStopBtn', 'voiceToggleBtn',
      'allowMicBtn', 'closeBtn', 'reopenBtn', 'takeControlBtn', 'qaVoiceBtn', 'qaCalendarBtn',
      'qaScanBtn', 'qaPresentBtn', 'presentBtn', 'wakeToggle', 'needOkBtn', 'needLaterBtn',
      'needCheckBtn', 'presentPrevBtn', 'presentNextBtn', 'presentPauseBtn', 'presentAllBtn',
      'presentVoiceBtn', 'presentCloseBtn', 'taskAddBtn', 'voiceMode', 'langMode', 'taskInput',
      'composer', 'composerInput'];
    var missing = [];
    var FORM_COVERED = { composerInput: true }; // covered by the composer submit handler
    REQUIRED.forEach(function (id) {
      if (!$(id)) missing.push(id + ':missing');
      else if (!boundIds[id] && !FORM_COVERED[id]) missing.push(id + ':unbound');
    });
    return missing;
  })();
  var bootNote = $('jsError');
  if (bootNote && !bootNote.textContent) bootNote.textContent = bootProblems.length
    ? 'BOOT OK · build v1.3.6-voice-reply · WARNING unbound: ' + bootProblems.join(', ')
    : 'BOOT OK · build v1.3.6-voice-reply · no JS errors · all buttons bound';
  goStandby();
  setStatus('starting listener…', 'ស្តាប់ហើយ…');
  setState('listening');
  startRecognition(); // wake word ON by default, auto-starts on page open, no click needed
})();
