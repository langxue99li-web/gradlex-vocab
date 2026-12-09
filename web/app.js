'use strict';
/* =======================================================================
   研词阶 · 背单词
   -----------------------------------------------------------------------
   安全设计（对应"避免信息泄露"）：
   1) 所有数据文本一律先 esc() 转义再拼 HTML；配合 CSP，词条内即使含有
      < > " ' 也无法注入标签或执行脚本（XSS 已封堵）。
   2) 不使用内联 onclick / eval / innerHTML 直接拼接未转义内容。
   3) 不加载任何远程脚本、样式、字体、图片。
   4) 发音优先走本机 TTS（Android 原生桥 / 系统语音），全程不联网。
   5) 学习记录只存本机 localStorage，不上报任何服务器。
   ======================================================================= */

var DATA = window.__WORDS__ || { words: [] };
var WORDS = (DATA.words || []).slice();
var BY_KEY = new Map(WORDS.map(function (word) { return [word.w, word]; }));

var SPK = '<svg viewBox="0 0 24 24"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>';

/* ---------------- 转义（安全核心） ---------------- */
var ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' };
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"'`]/g, function (c) { return ESC_MAP[c]; });
}
function safeWord(w) {
  return typeof w === 'string' && /^[A-Za-z][A-Za-z'\- ]{0,40}$/.test(w);
}
function $(id) { return document.getElementById(id); }
function show(id, on) { var el = $(id); if (el) el.classList[on ? 'remove' : 'add']('hide'); }
function posLabel(p) { return String(p || '').replace(/\.$/, '').trim() || '—'; }
function shortMean(w) {
  if (!w.pos || !w.pos.length) return '';
  var out = [];
  for (var i = 0; i < w.pos.length; i++) out.push((w.pos[i][0] ? w.pos[i][0] + ' ' : '') + w.pos[i][1]);
  return out.join('；');
}

/* ---------------- 存储 ---------------- */
var CUSTOM_POOL = '自定义 Unit 1';
function normalizeWord(value) {
  return String(value || '').trim().toLowerCase().replace(/’/g, "'").replace(/\s+/g, ' ');
}
function customEntry(word, meaning) {
  return { w: word, sec: '自定义', unit: 1, pos: [['', meaning]] };
}
function readCustom(input, previous) {
  var records = new Map(previous);
  var skipped = 0;
  input.split(/\r?\n/).forEach(function (line) {
    if (!line.trim()) return;
    var fields = line.split('\t');
    var key = normalizeWord(fields[0]);
    var meaning = fields.slice(1).join(' ').trim();
    if (!safeWord(key) || /^(constructor|prototype)$/.test(key) || meaning.length > 300 ||
        (!BY_KEY.has(key) && !meaning) ||
        (records.size >= 500 && !records.has(key))) { skipped++; return; }
    records.set(key, meaning || records.get(key) || '');
  });
  return { entries: Array.from(records.entries()), skipped: skipped };
}
function rebuildCustom() {
  WORDS = (DATA.words || []).slice();
  BY_KEY = new Map(WORDS.map(function (word) { return [word.w, word]; }));
  var selected = [];
  DB.custom.forEach(function (entry) {
    var word = BY_KEY.get(entry[0]);
    if (!word && entry[1]) {
      word = customEntry(entry[0], entry[1]);
      WORDS.push(word);
      BY_KEY.set(word.w, word);
    }
    if (word) selected.push(word);
  });
  if (selected.length) LIBS[CUSTOM_POOL] = selected;
  else delete LIBS[CUSTOM_POOL];
}

var KEY = 'hongbaoshu.v2';
function clampInt(v, lo, hi, dflt) {
  v = parseInt(v, 10);
  if (!isFinite(v)) return dflt;
  return Math.min(hi, Math.max(lo, v));
}
var DB = (function () {
  var base = { srs: Object.create(null), limit: 30, lib: 'all', daily: { date: '', n: 0 }, streak: { last: '', days: 0 }, favorites: [], examFont: false, custom: [] };
  try {
    var raw = localStorage.getItem(KEY);
    if (raw) {
      var o = JSON.parse(raw);
      if (o && typeof o === 'object') {
        if (o.srs && typeof o.srs === 'object') Object.keys(o.srs).forEach(function (key) {
          var state = o.srs[key];
          if (state && typeof state === 'object') base.srs[key] = state;
        });
        base.limit = clampInt(o.limit, 5, 150, 30);
        base.lib = (typeof o.lib === 'string' && o.lib) ? o.lib : 'all';
        base.daily = (o.daily && typeof o.daily === 'object') ? o.daily : base.daily;
        base.streak = (o.streak && typeof o.streak === 'object') ? o.streak : base.streak;
        var saved = Array.isArray(o.custom) ? o.custom.slice(0, 500) : [];
        var known = new Set();
        base.custom = saved.filter(function (entry) {
          if (!Array.isArray(entry) || !safeWord(entry[0]) || typeof entry[1] !== 'string' ||
              entry[1].length > 300 || known.has(entry[0])) return false;
          known.add(entry[0]);
          return BY_KEY.has(entry[0]) || Boolean(entry[1]);
        });
        if (Array.isArray(o.favorites)) base.favorites = o.favorites.filter(function (word) {
          return BY_KEY.has(word) || known.has(word);
        });
        base.examFont = o.examFont === true;
      }
    }
  } catch (e) { /* 存储损坏时用默认值，保证可用 */ }
  return base;
})();
function saveDB() { try { localStorage.setItem(KEY, JSON.stringify(DB)); } catch (e) {} }

/* ---------------- 间隔重复 ---------------- */
var STEPS = [10 / 1440, 1, 2, 4, 7, 15, 30, 60, 120];
function schedule(word, quality) {
  var now = Date.now();
  var s = DB.srs[word] || { lvl: 0, due: 0, wrong: 0, seen: 0 };
  s.seen = (s.seen || 0) + 1;
  if (quality === 0) {
    s.lvl = 0;
    s.wrong = (s.wrong || 0) + 1;
    s.due = now;              // 不认识的词立刻进入复习队列
  } else if (quality === 1) {
    s.lvl = Math.max(0, (s.lvl || 0) - 1);
    s.due = now + STEPS[Math.min(s.lvl, STEPS.length - 1)] * 86400000 * 0.7;
  } else {
    s.lvl = Math.min(STEPS.length - 1, (s.lvl || 0) + 1);
    s.due = now + STEPS[s.lvl] * 86400000;
  }
  s.last = now;
  DB.srs[word] = s;
  saveDB();
}
function isDue(w) { var s = DB.srs[w.w]; return !!s && s.due <= Date.now(); }
function isLearned(w) { return !!DB.srs[w.w]; }
function isMastered(w) { var s = DB.srs[w.w]; return !!s && s.lvl >= 5; }
function pad2(n) { return n < 10 ? '0' + n : '' + n; }
function dayStr(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
function todayStr() { return dayStr(new Date()); }

/* ---------------- 发音（三级兜底） ---------------- */
var TTS = {
  pickVoice: function () {
    if (!window.speechSynthesis) return null;
    var vs = (window.speechSynthesis.getVoices() || []).filter(function (voice) {
      return voice.localService === true && /^en(?:-|$)/i.test(voice.lang);
    });
    if (!vs.length) return null;
    var pref = ['Microsoft Zira', 'Microsoft David', 'Samantha', 'Google US English', 'Google UK English Female'];
    for (var i = 0; i < pref.length; i++)
      for (var j = 0; j < vs.length; j++)
        if (vs[j].name && vs[j].name.indexOf(pref[i]) >= 0) return vs[j];
    for (var k = 0; k < vs.length; k++)
      if (String(vs[k].lang || '').toLowerCase().indexOf('en') === 0) return vs[k];
    return vs[0];
  },
  speak: function (text) {
    if (!window.speechSynthesis || !safeWord(text)) return false;
    try {
      var v = this.pickVoice();
      if (!v) return false;
      window.speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(text);
      u.voice = v;
      u.lang = v.lang;
      u.rate = 0.88;
      u.volume = 1;
      window.speechSynthesis.speak(u);
      return true;
    } catch (e) { return false; }
  }
};
function androidSpeak(text) {
  try {
    if (window.AndroidTTS && typeof window.AndroidTTS.speak === 'function') {
      window.AndroidTTS.speak(String(text));
      return true;
    }
  } catch (e) {}
  return false;
}
function say(word) {
  return safeWord(word) && (androidSpeak(word) || TTS.speak(word));
}

/* ---------------- 词库分桶 ---------------- */
var LIBS = {};
(function () {
  for (var i = 0; i < WORDS.length; i++) {
    var w = WORDS[i], k = w.sec + ' Unit ' + w.unit;
    if (!LIBS[k]) LIBS[k] = [];
    LIBS[k].push(w);
  }
})();
rebuildCustom();

/* ---------------- 主应用 ---------------- */
var App = {
  booted: false,
  view: 'home',
  queue: [], qi: 0,
  session: { mode: 'new', total: 0, done: 0 },
  card: null,
  quizMode: 'choice', quizScope: 'current', quizList: [], quizIdx: 0, quizScore: { right: 0, wrong: 0 },
  browseBuilt: false,

  boot: function () {
    if (App.booted) return;
    App.booted = true;

    try {
      $('limitRange').value = String(DB.limit);
      $('limitLabel').textContent = String(DB.limit);

      $('limitRange').oninput = function () {
        DB.limit = clampInt(this.value, 5, 150, 30);
        $('limitLabel').textContent = String(DB.limit);
        saveDB();
        App.renderHome();
      };

      $('btnNew').onclick = function () { App.startStudy('new'); };
      $('btnReview').onclick = function () { App.startStudy('review'); };
      $('btnQuiz').onclick = function () { App.go('quiz'); if (!App.quizList.length) App.startQuiz(); };
      $('btnBrowse').onclick = function () { App.go('browse'); };
      $('navHome').onclick = function () { App.go('home'); };
      $('navStudy').onclick = function () { App.go('study'); };
      $('navQuiz').onclick = function () { App.go('quiz'); if (!App.quizList.length) App.startQuiz(); };
      $('navBrowse').onclick = function () { App.go('browse'); };

      $('btnNo').onclick = function () { App.answerKnow(false); };
      $('btnYes').onclick = function () { App.answerKnow(true); };
      $('btnHint').onclick = function () { App.toggleHint(); };
      $('btnReplay').onclick = function () { if (App.card) say(App.card.w.w); };
      $('btnSkip').onclick = function () { App.nextCard(); };
      $('btnNext').onclick = function () { App.nextCard(); };
      $('btnQuizNext').onclick = function () {
        if (App.quizIdx >= App.quizList.length) App.startQuiz();
        else { App.quizIdx++; App.renderQuiz(); }
      };
      $('qMode').onchange = function () { App.quizMode = this.value; App.startQuiz(); };
      $('qScope').onchange = function () { App.quizScope = this.value; App.startQuiz(); };
      $('qSpell').onsubmit = function (event) { event.preventDefault(); App.checkSpelling(); };
      $('qReplay').onclick = function () {
        var w = App.quizList[App.quizIdx];
        if (w && !say(w.w)) App.toast('请先在系统中安装英语离线语音');
      };
      show('qPrint', !window.AndroidTTS);
      $('qPrint').onclick = App.printWorksheet;
      $('btnFavorites').onclick = function () { App.openWordList('收藏', DB.favorites.map(function (w) { return BY_KEY.get(w); })); };
      $('btnMistakes').onclick = function () { App.openWordList('错词', App.mistakeWords(WORDS)); };
      $('customAdd').onsubmit = function (event) {
        event.preventDefault();
        var result = readCustom($('customText').value.slice(0, 50000), DB.custom);
        var difference = result.entries.length - DB.custom.length;
        DB.custom = result.entries;
        rebuildCustom();
        saveDB();
        App.browseBuilt = false;
        App.renderBrowse();
        $('customStatus').textContent = '新增 ' + difference + ' 词，自定义词表共 ' + DB.custom.length +
          ' 词' + (result.skipped ? '，' + result.skipped + ' 行未导入' : '');
      };

      $('ttsOffline').onclick = function () {
        if (!say(App.card ? App.card.w.w : 'hello')) App.toast('请先在系统中安装英语离线语音');
      };
      $('examFont').checked = DB.examFont;
      if (DB.examFont) document.body.classList.add('exam-font');
      $('examFont').onchange = function () {
        DB.examFont = this.checked;
        document.body.classList[DB.examFont ? 'add' : 'remove']('exam-font');
        saveDB();
      };

      $('searchBox').oninput = function () { App.search(this.value); };

      window.addEventListener('scroll', App.onScroll, { passive: true });
      window.addEventListener('resize', App.onScroll, { passive: true });
      document.addEventListener('keydown', App.onKey);
      document.addEventListener('click', App.onTapBody, false);

      App.touchStreak();
      App.go('home');
    } catch (e) {
      if (window.console) console.error('boot error', e);
    }
  },

  touchStreak: function () {
    var d = todayStr();
    if (DB.streak.last !== d) {
      var ys = dayStr(new Date(Date.now() - 86400000));
      DB.streak.days = (DB.streak.last === ys) ? (DB.streak.days || 0) + 1 : 1;
      DB.streak.last = d;
      saveDB();
    }
    if (DB.daily.date !== d) { DB.daily = { date: d, n: 0 }; saveDB(); }
  },

  go: function (view) {
    App.view = view;
    var vs = ['home', 'study', 'quiz', 'browse', 'detail'];
    for (var i = 0; i < vs.length; i++) show('view-' + vs[i], vs[i] === view);
    var tabs = document.querySelectorAll('nav button');
    for (var j = 0; j < tabs.length; j++) {
      if (tabs[j].getAttribute('data-tab') === view) tabs[j].classList.add('on');
      else tabs[j].classList.remove('on');
    }
    if (view === 'home') App.renderHome();
    if (view === 'browse') App.renderBrowse();
    if (view === 'quiz' && !App.quizList.length) App.startQuiz();
    window.scrollTo(0, 0);
  },

  pool: function () { return (DB.lib === 'all') ? WORDS : (LIBS[DB.lib] || WORDS); },

  renderHome: function () {
    $('totalWords').textContent = String(WORDS.length);
    var learned = 0, mastered = 0, due = 0;
    for (var i = 0; i < WORDS.length; i++) {
      if (isLearned(WORDS[i])) learned++;
      if (isMastered(WORDS[i])) mastered++;
      if (isDue(WORDS[i])) due++;
    }
    var p = App.pool(), pl = 0, fresh = 0;
    for (var k = 0; k < p.length; k++) {
      if (isLearned(p[k])) pl++; else fresh++;
    }
    $('statLearned').textContent = String(learned);
    $('statMastered').textContent = String(mastered);
    $('statStreak').textContent = String(DB.streak.days || 0);
    $('hToday').textContent = String(DB.daily.n || 0);
    $('hDue').textContent = String(due);
    $('subReview').textContent = due + ' 个待复习';
    var left = Math.max(0, DB.limit - (DB.daily.n || 0));
    $('subNew').textContent = '可学 ' + Math.min(left, fresh) + ' 词';
    $('curLib').textContent = DB.lib === 'all' ? '全部单元' : DB.lib;
    show('resetLibrary', DB.lib !== 'all');
    $('resetLibrary').onclick = function () { DB.lib = 'all'; saveDB(); App.renderHome(); };
    var pct = p.length ? (pl / p.length * 100) : 0;
    $('planBar').style.width = pct.toFixed(1) + '%';
    $('planText').textContent = '当前词库已学 ' + pl + ' / ' + p.length + '（' + pct.toFixed(0) + '%）';
  },

  buildQueue: function (mode) {
    var p = App.pool(), out = [], i;
    if (mode === 'review') {
      for (i = 0; i < p.length; i++) if (isDue(p[i])) out.push(p[i]);
      out.sort(function (a, b) { return (DB.srs[a.w].due || 0) - (DB.srs[b.w].due || 0); });
      return out;
    }
    var left = Math.max(0, DB.limit - (DB.daily.n || 0));
    var cap = Math.min(left, 60);
    for (i = 0; i < p.length && out.length < cap; i++) if (!isLearned(p[i])) out.push(p[i]);
    return out;
  },

  startStudy: function (mode) {
    var q = App.buildQueue(mode);
    if (!q.length) {
      App.toast(mode === 'review' ? '暂时没有到期的复习词' : '今日新词额度已用完，或该词库已学完');
      return;
    }
    App.queue = q;
    App.qi = 0;
    App.session = { mode: mode, total: q.length, done: 0 };
    App.go('study');
    App.renderCard();
  },

  /* ---------- 卡片：先发音 + 先问认不认识 ---------- */
  renderCard: function () {
    var w = App.queue[App.qi];
    if (!w) { App.finishSession(); return; }

    App.card = {
      w: w, answered: false, known: false,
      rolls: 0, need: 0,
      phase: 'top',            // top → bottom → top 计一次
      scrollable: false
    };

    $('sUnit').textContent = w.sec + ' U' + w.unit;
    $('sMode').textContent = App.session.mode === 'review' ? '复习' : '新学';
    $('sCount').textContent = (App.qi + 1) + ' / ' + App.queue.length;
    $('sBar').style.width = (App.qi / App.queue.length * 100).toFixed(1) + '%';

    $('sWord').textContent = w.w;
    $('sPhon').innerHTML = App.phonHTML(w);
    $('sBody').innerHTML = '';
    $('sBody').classList.add('hide');
    $('sBody').style.cursor = '';

    show('sAsk', true);
    show('btnHint', Boolean(w.sent && w.sent.length));
    show('sActions', false);
    show('rollBox', false);
    show('rollHint', false);
    $('sHint').innerHTML = '';
    $('sHint').classList.add('hide');
    $('btnHint').textContent = '💡 提示：看例句';
    $('askQ').textContent = '这个词你认识吗？';
    $('wcHead').style.minHeight = '';
    $('btnNext').style.boxShadow = 'none';

    window.scrollTo(0, 0);
    setTimeout(function () { say(w.w); }, 60);   // 出现即发音
  },

  phonHTML: function (w) {
    var h = '';
    if (w.ipa) h += '<button class="phon" data-say="' + esc(w.w) + '">/' + esc(w.ipa) + '/' + SPK + '</button>';
    if (w.uk) h += '<button class="phon" data-say="' + esc(w.w) + '" data-acc="1"><span class="flag">英</span>/' + esc(w.uk) + '/' + SPK + '</button>';
    if (w.us) h += '<button class="phon" data-say="' + esc(w.w) + '" data-acc="2"><span class="flag">美</span>/' + esc(w.us) + '/' + SPK + '</button>';
    return h;
  },

  /* 提示：只给例句，不剧透释义 */
  toggleHint: function () {
    var c = App.card;
    if (!c || c.answered) return;
    var box = $('sHint');
    if (!box.classList.contains('hide')) {
      box.classList.add('hide');
      $('btnHint').textContent = '💡 提示：看例句';
      return;
    }
    var w = c.w;
    if (!w.sent || !w.sent.length) {
      App.toast('这个词没有收录例句');
      return;
    }
    var html = '<div class="sechead" style="margin-top:0">例句（已隐去该词）</div>';
    var n = Math.min(2, w.sent.length);
    for (var i = 0; i < n; i++) {
      html += '<div class="ex"><en>' + App.maskWord(w.sent[i][0], w.w) + '</en></div>';
    }
    html += '<div class="sub" style="margin-top:6px">再点一次可收起</div>';
    box.innerHTML = html;
    box.classList.remove('hide');
    $('btnHint').textContent = '💡 收起例句';
  },

  /* 把例句里的目标词挖空，避免直接暴露答案 */
  maskWord: function (sentence, word) {
    var s = String(sentence == null ? '' : sentence);
    if (!word || word.length < 2) return esc(s);
    var safePat = String(word).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    var parts;
    try { parts = s.split(new RegExp('(' + safePat + '\\w*)', 'gi')); }
    catch (e) { return esc(s); }
    var out = '';
    for (var i = 0; i < parts.length; i++) {
      if (/^[A-Za-z]/.test(parts[i]) && parts[i].toLowerCase().indexOf(word.toLowerCase()) === 0) {
        out += '<span style="color:var(--brand);font-weight:700">______</span>';
      } else {
        out += esc(parts[i]);
      }
    }
    return out;
  },

  /* 回答：认识 → 滚 1 次；不认识 → 滚 3 次并进复习 */
  answerKnow: function (known) {
    var c = App.card;
    if (!c || c.answered) return;
    c.answered = true;
    c.known = !!known;
    c.need = known ? 1 : 3;
    c.rolls = 0;
    c.phase = 'top';

    show('sAsk', false);
    show('sActions', true);
    $('sHint').classList.add('hide');
    $('sHint').innerHTML = '';
    $('sBody').innerHTML = App.bodyHTML(c.w, c.known);
    $('sBody').classList.remove('hide');
    $('wcHead').style.minHeight = '150px';
    show('rollBox', true);

    say(c.w.w);

    // 内容不足一屏时无法靠滚动计数，改为点击卡片记一次（400ms 后才开启，避免与展开点击叠加）
    setTimeout(function () {
      if (App.card !== c) return;
      c.scrollable = $('sBody').getBoundingClientRect().bottom > window.innerHeight - 70;
      if (!c.scrollable) {
        $('sBody').style.cursor = 'pointer';
        $('rollHint').textContent = '内容已全部展示，点击释义区域记一次';
        setTimeout(function () { if (App.card === c) c.tapReady = true; }, 400);
      } else {
        $('rollHint').textContent = '向下划到底、再划回顶部，才算记一次';
      }
      App.renderRoll();
      App.onScroll();
    }, 80);
  },

  bodyHTML: function (w, known) {
    var h = '', i;
    if (w.pos && w.pos.length) {
      h += '<div class="sechead">释义</div><ul class="senses">';
      for (i = 0; i < w.pos.length; i++) {
        h += '<li><span class="pos">' + esc(posLabel(w.pos[i][0])) + '</span><span>' + esc(w.pos[i][1]) + '</span></li>';
      }
      h += '</ul>';
    }
    if (w.mne) h += '<div class="sechead">助记</div><div>' + esc(w.mne) + '</div>';
    if (w.sent && w.sent.length) {
      h += '<div class="sechead">例句</div>';
      var n = known ? 1 : Math.min(2, w.sent.length);
      for (i = 0; i < n; i++) {
        h += '<div class="ex"><en>' + App.highlight(w.sent[i][0], w.w) + '</en>' +
             '<span class="zh">' + esc(w.sent[i][1]) + '</span></div>';
      }
    }
    if (w.phr && w.phr.length) {
      h += '<div class="sechead">常用词组</div>';
      for (i = 0; i < w.phr.length && i < 5; i++) {
        h += '<div class="phr-line"><b>' + esc(w.phr[i][0]) + '</b> ' + esc(w.phr[i][1]) + '</div>';
      }
    }
    if (w.form && w.form.length) {
      h += '<div class="sechead">词形变化</div><div class="tags">';
      for (i = 0; i < w.form.length; i++) h += '<span class="tag">' + esc(w.form[i][0]) + '：' + esc(w.form[i][1]) + '</span>';
      h += '</div>';
    }
    if (!w.pos || !w.pos.length) h += '<div class="empty">暂无释义</div>';
    return h;
  },

  highlight: function (sentence, word) {
    var s = String(sentence == null ? '' : sentence);
    if (!word || word.length < 2) return esc(s);
    var safePat = String(word).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    var parts;
    try { parts = s.split(new RegExp('(' + safePat + ')', 'gi')); }
    catch (e) { return esc(s); }
    var out = '';
    for (var i = 0; i < parts.length; i++) {
      if (parts[i].toLowerCase() === word.toLowerCase()) out += '<b style="color:var(--brand)">' + esc(parts[i]) + '</b>';
      else out += esc(parts[i]);
    }
    return out;
  },

  /* 滚动状态机：到底 → 回顶 = 1 次 */
  onScroll: function () {
    var c = App.card;
    if (!c || !c.answered) return;

    if (c.scrollable) {
      var vh = window.innerHeight || document.documentElement.clientHeight;
      var body = $('sBody');
      var rect = body.getBoundingClientRect();
      var y = window.pageYOffset || document.documentElement.scrollTop || 0;

      if (y > 4) c.movedDown = true;

      if (c.phase === 'top' && c.movedDown && rect.bottom <= vh - 63) c.phase = 'bottom';
      if (c.phase === 'bottom' && y <= 4) {
        c.phase = 'top';
        App.addRoll();
      }
    }
  },

  /* 内容不足一屏时，点击释义区记一次 */
  onTapBody: function (e) {
    var c = App.card;
    if (!c || !c.answered || c.scrollable || !c.tapReady) return;
    var t = e.target;
    var inBody = false;
    while (t && t !== document) {
      if (t.id === 'sBody') { inBody = true; break; }
      t = t.parentNode;
    }
    if (!inBody) return;
    // 点到发声按钮时不计数
    t = e.target;
    while (t && t !== document) {
      if (t.getAttribute && t.getAttribute('data-say')) return;
      t = t.parentNode;
    }
    App.addRoll();
  },

  addRoll: function () {
    var c = App.card;
    if (!c || c.rolls >= c.need) return;
    c.rolls++;
    App.renderRoll();
    if (c.rolls >= c.need) {
      $('btnNext').style.boxShadow = '0 0 0 3px rgba(31,143,95,.35)';
      show('rollHint', false);
    }
  },

  renderRoll: function () {
    var c = App.card;
    if (!c) return;
    var dots = '';
    for (var i = 0; i < c.need; i++) dots += '<span class="dot' + (i < c.rolls ? ' on' : '') + '"></span>';
    $('rollDots').innerHTML = dots;
    $('rollTxt').innerHTML = '已记 <b>' + c.rolls + '</b> / ' + c.need + ' 次';
    show('rollHint', c.rolls < c.need);
  },

  nextCard: function () {
    var c = App.card;
    if (!c) return;
    // 只有完整走完规定次数才写入复习计划
    if (c.answered && c.rolls >= c.need) {
      schedule(c.w.w, c.known ? 2 : 0);        // 不认识 → 第 0 档，立刻进复习
      if (App.session.mode === 'new' && c.known) {
        DB.daily.n = (DB.daily.n || 0) + 1;
        saveDB();
      }
      App.session.done = (App.session.done || 0) + 1;
    }
    App.qi++;
    App.renderCard();
  },

  finishSession: function () {
    App.card = null;
    App.renderHome();
    $('sBar').style.width = '100%';
    $('sWord').textContent = '本组完成';
    $('sPhon').innerHTML = '';
    $('sBody').innerHTML = '<div class="empty">这组词已全部过完，继续加油</div>';
    $('sBody').classList.remove('hide');
    $('sBody').style.cursor = '';
    show('sAsk', false);
    show('sActions', false);
    show('rollBox', false);
    show('rollHint', false);
    $('sCount').textContent = '';
  },

  /* ---------- 测验 ---------- */
  mistakeWords: function (words) {
    return words.filter(function (w) { return DB.srs[w.w] && DB.srs[w.w].wrong > 0; })
      .sort(function (a, b) { return DB.srs[b.w].wrong - DB.srs[a.w].wrong; });
  },

  quizPool: function () {
    if (App.quizScope === 'mistakes') return App.mistakeWords(WORDS);
    if (App.quizScope === 'favorites') return DB.favorites.map(function (word) { return BY_KEY.get(word); });
    if (App.quizScope === 'learned') return App.pool().filter(isLearned);
    if (App.quizScope === 'due') return App.pool().filter(isDue);
    if (App.quizScope === 'custom') return LIBS[CUSTOM_POOL] || [];
    return App.pool();
  },

  sentencePrompt: function (word) {
    var pattern = word.w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    var expression = new RegExp("(^|[^a-z'])" + pattern + "(?![a-z'])", 'gi');
    var examples = word.sent || [];
    for (var i = 0; i < examples.length; i++) {
      var sentence = examples[i][0];
      var masked = sentence.replace(expression, '$1________');
      if (masked !== sentence) return masked;
    }
    return '';
  },

  printWorksheet: function () {
    var cloze = App.quizMode === 'cloze';
    var words = App.quizPool().filter(function (w) { return !cloze || App.sentencePrompt(w); }).slice(0, 30);
    if (!words.length) { App.toast('当前范围没有词条'); return; }
    var questions = words.map(function (w) {
      return '<li>' + (cloze ? esc(App.sentencePrompt(w)) : esc(shortMean(w)) + '　' + esc(w.w.charAt(0)) + '________') + '</li>';
    }).join('');
    var answers = words.map(function (w) { return '<li>' + esc(w.w) + '</li>'; }).join('');
    $('worksheet').innerHTML = '<h1>研词阶 · ' + (cloze ? '例句填空' : '首字母词汇练习') + '</h1><ol>' + questions +
      '</ol><h2>参考答案</h2><ol>' + answers + '</ol>';
    window.print();
  },

  checkSpelling: function () {
    var w = App.quizList[App.quizIdx];
    if (!w || $('qAnswer').disabled) return;
    var answer = normalizeWord($('qAnswer').value);
    if (!answer) return;
    var correct = answer === w.w.toLowerCase();
    $('qAnswer').disabled = true;
    $('qSubmit').disabled = true;
    $('qRes').textContent = correct ? '✓ 正确' : '✗ 正确拼写：' + w.w;
    $('qRes').style.color = correct ? 'var(--ok)' : 'var(--brand)';
    if (correct) App.quizScore.right++; else App.quizScore.wrong++;
    schedule(w.w, correct ? 2 : 0);
  },

  startQuiz: function () {
    var isCloze = App.quizMode === 'cloze';
    var p = App.quizPool().filter(function (w) { return !isCloze || App.sentencePrompt(w); });
    for (var i = App.quizScope === 'mistakes' ? 0 : p.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = p[i]; p[i] = p[j]; p[j] = t;
    }
    App.quizList = p.slice(0, Math.min(60, p.length));
    App.quizIdx = 0;
    App.quizScore = { right: 0, wrong: 0 };
    App.renderQuiz();
  },

  renderQuiz: function () {
    var w = App.quizList[App.quizIdx];
    var cloze = App.quizMode === 'cloze';
    var typing = cloze || App.quizMode === 'spell' || App.quizMode === 'dictation';
    show('qSpell', Boolean(w && typing));
    show('qReplay', Boolean(w && App.quizMode === 'dictation'));
    $('btnQuizNext').textContent = w ? '下一题' : '重新开始';
    if (!w) {
      $('qWord').textContent = App.quizList.length ? '测验完成' : cloze ? '当前范围暂无可填空的例句' : '当前范围暂无词条';
      $('qHint').textContent = '';
      $('qPhon').innerHTML = '';
      $('qOpts').innerHTML = '';
      $('qRes').textContent = '正确 ' + App.quizScore.right + ' ／ 错误 ' + App.quizScore.wrong;
      $('qUnit').textContent = '';
      $('qCount').textContent = '';
      return;
    }
    $('qUnit').textContent = w.sec + ' U' + w.unit;
    $('qCount').textContent = (App.quizIdx + 1) + ' / ' + App.quizList.length;
    $('qWord').textContent = cloze ? App.sentencePrompt(w) : typing ? (App.quizMode === 'spell' ? shortMean(w) : '听写练习') : w.w;
    $('qPhon').innerHTML = typing ? '' : App.phonHTML(w);
    $('qHint').textContent = cloze ? '根据例句和释义填入单词 · ' + shortMean(w) : typing ? '输入英文拼写' : '选择正确的释义';
    $('qRes').textContent = '';
    $('qOpts').setAttribute('data-done', '0');
    if (!typing || App.quizMode === 'dictation') say(w.w);
    if (typing) {
      $('qOpts').innerHTML = '';
      $('qAnswer').value = '';
      $('qAnswer').disabled = false;
      $('qSubmit').disabled = false;
      return;
    }

    var right = shortMean(w) || '（暂无释义）';
    var opts = [right], guard = 0;
    while (opts.length < 4 && guard++ < 500) {
      var cand = WORDS[Math.floor(Math.random() * WORDS.length)];
      var t = shortMean(cand);
      if (t && t !== right && opts.indexOf(t) < 0) opts.push(t);
    }
    for (var i = opts.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var tt = opts[i]; opts[i] = opts[j]; opts[j] = tt;
    }
    var html = '';
    for (var k = 0; k < opts.length; k++) html += '<button class="opt">' + esc(opts[k]) + '</button>';
    $('qOpts').innerHTML = html;

    var btns = $('qOpts').querySelectorAll('.opt');
    for (var b = 0; b < btns.length; b++) {
      btns[b].onclick = App.makeOptHandler(btns, right, w);
    }
  },

  makeOptHandler: function (btns, right, w) {
    return function () {
      if ($('qOpts').getAttribute('data-done') === '1') return;
      $('qOpts').setAttribute('data-done', '1');
      var btn = this;
      var ok = btn.textContent === right;
      btn.classList.add(ok ? 'right' : 'wrong');
      if (!ok) {
        for (var x = 0; x < btns.length; x++) if (btns[x].textContent === right) btns[x].classList.add('right');
      }
      if (ok) { App.quizScore.right++; schedule(w.w, 2); }
      else { App.quizScore.wrong++; schedule(w.w, 0); }
      $('qRes').textContent = ok ? '✓ 正确' : '✗ 答错了';
      $('qRes').style.color = ok ? 'var(--ok)' : 'var(--brand)';
      var current = App.quizList;
      var question = App.quizIdx;
      setTimeout(function () {
        if (App.view === 'quiz' && App.quizList === current && App.quizIdx === question) { App.quizIdx++; App.renderQuiz(); }
      }, ok ? 520 : 1200);
    };
  },

  /* ---------- 词库 ---------- */
  renderBrowse: function () {
    if (App.browseBuilt) return;
    var order = { '考研词汇': 0, '常用补充': 1, '必考词': 0, '基础词': 1, '超纲词': 2, '自定义': 3 };
    var keys = Object.keys(LIBS).sort(function (a, b) {
      var sa = a.split(' ')[0], sb = b.split(' ')[0];
      if (order[sa] !== order[sb]) return (order[sa] || 0) - (order[sb] || 0);
      return parseInt(a.split(' ')[2], 10) - parseInt(b.split(' ')[2], 10);
    });
    var secs = Array.from(new Set(keys.map(function (key) { return key.split(' Unit ')[0]; }))), h = '';
    for (var i = 0; i < secs.length; i++) {
      var sec = secs[i];
      var sub = [];
      for (var q = 0; q < keys.length; q++) if (keys[q].indexOf(sec + ' Unit ') === 0) sub.push(keys[q]);
      if (!sub.length) continue;
      var total = 0, learned = 0, u = '';
      for (var j = 0; j < sub.length; j++) {
        var arr = LIBS[sub[j]], l = 0;
        for (var x = 0; x < arr.length; x++) if (isLearned(arr[x])) l++;
        total += arr.length; learned += l;
        u += '<button class="unit' + (l === arr.length ? ' done' : '') + '" data-lib="' + esc(sub[j]) + '">' +
             '<b>U' + esc(sub[j].split(' ')[2]) + '</b><small>' + l + '/' + arr.length + '</small></button>';
      }
      h += '<div class="card" style="margin-bottom:10px"><h2 style="display:flex">' + esc(sec) +
           '<span class="sub" style="margin-left:auto;font-weight:400">' + learned + '/' + total + '</span></h2>' +
           '<div class="units">' + u + '</div></div>';
    }
    $('browseBody').innerHTML = h;

    var ubs = $('browseBody').querySelectorAll('.unit');
    for (var n = 0; n < ubs.length; n++) {
      ubs[n].onclick = (function (el) {
        return function () { App.openUnit(el.getAttribute('data-lib')); };
      })(ubs[n]);
    }
    App.browseBuilt = true;
  },

  openUnit: function (key) {
    App.openWordList(key, LIBS[key] || []);
  },

  openWordList: function (key, arr) {
    App.browseBuilt = false;
    var h = '';
    h += '<div class="card"><button class="back" id="backFromUnit">‹ 返回词库</button>';
    h += '<button class="tag hide" id="customStudy">学习自定义词表</button>';
    h += '<h2>' + esc(key) + ' <span class="sub">' + arr.length + ' 词</span></h2><div class="list">';
    if (!arr.length) h += '<p class="sub">暂无词条</p>';
    for (var i = 0; i < arr.length; i++) {
      var w = arr[i];
      var st = isLearned(w) ? (isMastered(w) ? '✔' : (isDue(w) ? '⟳' : '')) : '';
      h += '<button class="row" data-detail="' + esc(w.w) + '"><span class="w">' + esc(w.w) + '</span>' +
           '<span class="m">' + esc(shortMean(w).slice(0, 36)) + '</span>' +
           '<span class="tg">' + esc(st) + '</span></button>';
    }
    h += '</div></div>';
    $('browseBody').innerHTML = h;
    show('searchResult', false);
    $('searchBox').value = '';
    $('backFromUnit').onclick = function () { App.go('browse'); };
    show('customStudy', key === CUSTOM_POOL && arr.length > 0);
    if (key === CUSTOM_POOL && arr.length) $('customStudy').onclick = function () {
      DB.lib = CUSTOM_POOL;
      saveDB();
      App.startStudy('new');
    };
    App.bindDetail($('browseBody'));
    window.scrollTo(0, 0);
  },

  bindDetail: function (root) {
    var bs = root.querySelectorAll('[data-detail]');
    for (var i = 0; i < bs.length; i++) {
      bs[i].onclick = (function (el) {
        return function () { App.openDetail(el.getAttribute('data-detail')); };
      })(bs[i]);
    }
  },

  search: function (q) {
    q = String(q || '').trim().toLowerCase();
    var box = $('searchResult');
    if (!q) {
      show('searchResult', false);
      box.innerHTML = '';
      $('browseBody').classList.remove('hide');
      return;
    }
    $('browseBody').classList.add('hide');
    show('searchResult', true);
    var hits = [], i;
    for (i = 0; i < WORDS.length && hits.length < 150; i++) if (WORDS[i].w.indexOf(q) === 0) hits.push(WORDS[i]);
    if (hits.length < 60) {
      for (i = 0; i < WORDS.length && hits.length < 150; i++) {
        if (WORDS[i].w.indexOf(q) < 0 && shortMean(WORDS[i]).indexOf(q) >= 0) hits.push(WORDS[i]);
      }
    }
    if (!hits.length) {
      box.innerHTML = '<div class="card"><div class="empty">没有找到匹配的单词</div></div>';
      return;
    }
    var h = '<div class="card"><div class="list">';
    for (var k = 0; k < hits.length; k++) {
      h += '<button class="row" data-detail="' + esc(hits[k].w) + '"><span class="w">' + esc(hits[k].w) + '</span>' +
           '<span class="m">' + esc(shortMean(hits[k]).slice(0, 34)) + '</span>' +
           '<span class="tg">' + esc(String(hits[k].sec).slice(0, 2)) + hits[k].unit + '</span></button>';
    }
    h += '</div></div>';
    box.innerHTML = h;
    App.bindDetail(box);
  },

  openDetail: function (word) {
    var w = BY_KEY.get(word);
    if (!w) return;
    var h = '<button class="back" id="backFromDetail">‹ 返回</button>' +
            '<div class="dw">' + esc(w.w) + '</div>' +
            '<button class="tag" id="toggleFavorite" aria-pressed="' + (DB.favorites.indexOf(w.w) >= 0) + '">' + (DB.favorites.indexOf(w.w) >= 0 ? '取消收藏' : '收藏单词') + '</button>' +
            '<div class="dmeta">' + esc(w.sec) + ' · Unit ' + w.unit + (w.page ? ' · 第 ' + w.page + ' 页' : '') + '</div>' +
            '<div class="phonrow" style="justify-content:flex-start;margin-top:10px">' + App.phonHTML(w) + '</div>';

    h += '<div class="field"><div class="k">释义</div><div class="v">';
    if (w.pos && w.pos.length) {
      for (var i = 0; i < w.pos.length; i++) {
        h += '<div style="display:flex;gap:8px;margin:4px 0"><span class="pos">' +
             esc(posLabel(w.pos[i][0])) + '</span><span>' + esc(w.pos[i][1]) + '</span></div>';
      }
    } else h += '暂无';
    h += '</div></div>';

    if (w.en && w.en.length) {
      h += '<div class="field"><div class="k">英文释义</div><ul class="v">' + w.en.map(function (sense) {
        return '<li>' + esc(sense) + '</li>';
      }).join('') + '</ul></div>';
    }
    if (w.mne) h += '<div class="field"><div class="k">助记</div><div class="v">' + esc(w.mne) + '</div></div>';
    if (w.sent && w.sent.length) {
      h += '<div class="field"><div class="k">例句</div><div class="v">';
      for (var s = 0; s < w.sent.length; s++) {
        h += '<div class="ex"><en>' + App.highlight(w.sent[s][0], w.w) + '</en>' +
             '<span class="zh">' + esc(w.sent[s][1]) + '</span></div>';
      }
      h += '</div></div>';
    }
    if (w.phr && w.phr.length) {
      h += '<div class="field"><div class="k">常用词组</div><div class="v">';
      for (var p = 0; p < w.phr.length; p++) h += '<div class="phr-line"><b>' + esc(w.phr[p][0]) + '</b> ' + esc(w.phr[p][1]) + '</div>';
      h += '</div></div>';
    }
    ['family', 'opposites'].forEach(function (field) {
      if (!w[field] || !w[field].length) return;
      h += '<div class="field"><div class="k">' + (field === 'family' ? '词族 · 派生词' : '反义词') + '</div><div class="tags">' +
        w[field].map(function (word) { return '<button class="tag" data-detail="' + esc(word) + '">' + esc(word) + '</button>'; }).join('') + '</div></div>';
    });
    if (w.form && w.form.length) {
      h += '<div class="field"><div class="k">词形变化</div><div class="v">';
      for (var f = 0; f < w.form.length; f++) h += '<div>' + esc(w.form[f][0]) + '：' + esc(w.form[f][1]) + '</div>';
      h += '</div></div>';
    }
    if (w.syn && w.syn.length) {
      h += '<div class="field"><div class="k">同义词</div><div class="v">';
      for (var y = 0; y < w.syn.length; y++) h += '<div>' + esc(w.syn[y][0]) + ' ' + esc(w.syn[y][1]) + '：' + esc(w.syn[y][2]) + '</div>';
      h += '</div></div>';
    }
    if (w.rel && w.rel.length) {
      h += '<div class="field"><div class="k">派生 / 相关</div><div class="v">';
      for (var r = 0; r < w.rel.length; r++) {
        h += '<div><b>' + esc(w.rel[r][1]) + '</b> <span class="sub">' + esc(w.rel[r][2]) + '</span></div>';
      }
      h += '</div></div>';
    }
    if (w.etym) h += '<div class="field"><div class="k">词源</div><div class="v">' + esc(w.etym) + '</div></div>';
    if (w.col && w.col.length) {
      h += '<div class="field"><div class="k">柯林斯释义</div><div class="v">';
      for (var c = 0; c < w.col.length; c++) {
        h += '<div style="margin:4px 0"><span class="pos">' + esc(w.col[c][0]) + '</span> ' + esc(w.col[c][1]) + '</div>';
      }
      h += '</div></div>';
    }
    $('detailBody').innerHTML = h;
    App.bindDetail($('detailBody'));
    $('backFromDetail').onclick = function () { App.go('browse'); };
    $('toggleFavorite').onclick = function () {
      var i = DB.favorites.indexOf(w.w);
      if (i < 0) DB.favorites.push(w.w); else DB.favorites.splice(i, 1);
      this.textContent = i < 0 ? '取消收藏' : '收藏单词';
      this.setAttribute('aria-pressed', String(i < 0));
      saveDB();
    };
    App.go('detail');
    say(w.w);
  },

  toast: function (msg) {
    var d = document.createElement('div');
    d.textContent = msg;
    d.style.cssText = 'position:fixed;left:50%;bottom:96px;transform:translateX(-50%);z-index:99;' +
      'background:rgba(20,24,31,.92);color:#fff;padding:11px 18px;border-radius:12px;' +
      'font-size:13.5px;max-width:80vw;text-align:center';
    document.body.appendChild(d);
    setTimeout(function () { if (d.parentNode) d.parentNode.removeChild(d); }, 2000);
  },

  onKey: function (e) {
    if (App.view !== 'study' || !App.card || e.altKey || e.ctrlKey || e.metaKey || e.repeat) return;
    if (e.key === '3') { e.preventDefault(); say(App.card.w.w); return; }
    if (e.target && /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(e.target.tagName) && /^( |Enter)$/.test(e.key)) return;
    var c = App.card;
    if (!c.answered) {
      if (e.key === '1') { e.preventDefault(); App.answerKnow(false); }
      if (e.key === '2' || e.key === ' ' || e.key === 'Enter') { e.preventDefault(); App.answerKnow(true); }
      return;
    }
    if (e.key === '1') App.nextCard();
  }
};

/* 音标点击发声（事件委托，替代内联 onclick） */
document.addEventListener('click', function (e) {
  var t = e.target;
  while (t && t !== document) {
    if (t.getAttribute && t.getAttribute('data-say')) {
      say(t.getAttribute('data-say'));
      return;
    }
    t = t.parentNode;
  }
}, false);

/* 启动 */
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', function () { App.boot(); });
} else {
  App.boot();
}
window.addEventListener('load', function () { App.boot(); });
