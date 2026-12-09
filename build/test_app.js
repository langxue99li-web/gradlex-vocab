// 行为测试：自动发音 / 先问认不认识 / 滚动计数（认识1次、不认识3次）/ 复习入队 / XSS 防护
const fs = require('fs');
const vm = require('vm');

const FILE = process.argv[2] || (require('path').join(__dirname, '..', 'web', 'index.html'));
const html = fs.readFileSync(FILE, 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]));

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  PASS ' + name + (extra !== undefined ? '  -> ' + extra : '')); }
  else { fail++; console.log('  FAIL ' + name + (extra !== undefined ? '  -> ' + extra : '')); }
}

/* ---------------- DOM 模拟 ---------------- */
class CL {
  constructor() { this.s = new Set(); }
  add(...c) { c.forEach(x => x && this.s.add(x)); }
  remove(...c) { c.forEach(x => this.s.delete(x)); }
  contains(c) { return this.s.has(c); }
  toggle(c, on) { if (on === undefined) on = !this.s.has(c); on ? this.s.add(c) : this.s.delete(c); return on; }
}
class El {
  constructor(id) {
    this.id = id; this._html = ''; this._text = ''; this.style = {}; this.classList = new CL();
    this.dataset = {}; this.attrs = {}; this.children = []; this.value = '';
    this.onclick = null; this.oninput = null; this.scrollHeight = 0;
    this.parentNode = null;
  }
  set innerHTML(v) { this._html = String(v); if (v === '') this.children = []; }
  get innerHTML() { return this._html; }
  set textContent(v) { this._text = String(v); }
  get textContent() { return this._text; }
  getAttribute(k) { return this.attrs[k] !== undefined ? this.attrs[k] : null; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getBoundingClientRect() { return { top: 0, bottom: 300, left: 0, right: 400, height: 300 }; }
  querySelectorAll(sel) {
    // 仅支持 .opt / [data-detail] / .unit 三种，用于测试
    const store = this._q || (this._q = {});
    return store[sel] || [];
  }
  addEventListener() {}
  appendChild(c) { this.children.push(c); c.parentNode = this; }
  removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); }
  pause() {}
  play() { return Promise.resolve(); }
}
const els = new Map();
for (const id of ids) els.set(id, new El(id));

const docEls = {};
const document = {
  readyState: 'complete',
  getElementById(id) { if (!els.has(id)) els.set(id, new El(id)); return els.get(id); },
  querySelectorAll(sel) {
    if (sel === 'nav button') {
      if (!docEls.nav) docEls.nav = ['home', 'study', 'quiz', 'browse'].map(t => {
        const e = new El('nav_' + t); e.attrs['data-tab'] = t; return e;
      });
      return docEls.nav;
    }
    return [];
  },
  addEventListener(ev, fn) { (this._h = this._h || {})[ev] = fn; },
  createElement(tag) { return new El('created_' + tag); },
  body: new El('body'),
  documentElement: { scrollHeight: 300, clientHeight: 800 },
};

const store = new Map();
const spoken = [];       // 记录所有发音调用
const alerts = [];
let scrollHandlers = [];
const sandbox = {
  document, console,
  localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) },
  window: {
    scrollTo() {}, pageYOffset: 0, innerHeight: 800,
    addEventListener(ev, fn) { if (ev === 'scroll') scrollHandlers.push(fn); },
    speechSynthesis: null,          // 下面补上，保持与浏览器一致
    SpeechSynthesisUtterance: null,
  },
  SpeechSynthesisUtterance: class { constructor(t) { this.text = t; } },
  speechSynthesis: { cancel() {}, speak(u) { spoken.push(u.text); }, getVoices() { return [{ name: 'Google US English', lang: 'en-US', localService: true }]; } },
  alert: m => alerts.push(m),
  setTimeout: (fn, ms) => { fn(); return 0; },     // 同步执行便于测试
  clearTimeout() {},
  Date, Math, JSON, Set, Map, Array, Object, String, Number, RegExp, Error, isFinite, parseInt, parseFloat,
  encodeURIComponent,
};
sandbox.globalThis = sandbox;
// 浏览器里 speechSynthesis 同时挂在 window 上，这里保持一致
sandbox.window.speechSynthesis = sandbox.speechSynthesis;
sandbox.window.SpeechSynthesisUtterance = sandbox.SpeechSynthesisUtterance;
sandbox.window.__WORDS__ = undefined;
const ctx = vm.createContext(sandbox);

/* ---------------- 执行 ---------------- */
let scriptErr = null;
for (let i = 0; i < scripts.length; i++) {
  try { vm.runInContext(scripts[i], ctx, { filename: 's' + i + '.js' }); }
  catch (e) { scriptErr = e; }
}
ok('脚本无语法/运行错误', !scriptErr, scriptErr ? scriptErr.message : 'ok');
if (scriptErr) { console.log(scriptErr.stack.split('\n').slice(0, 4).join('\n')); process.exit(1); }

const App = vm.runInContext('App', ctx);
const WORDS = vm.runInContext('WORDS', ctx);
const escFn = vm.runInContext('esc', ctx);
const sayFn = vm.runInContext('say', ctx);
const DBget = () => vm.runInContext('DB', ctx);
const isDue = vm.runInContext('isDue', ctx);
const shortMean = vm.runInContext('shortMean', ctx);

console.log('\n=== 1. 安全：转义 ===');
ok('esc 转义尖括号', escFn('<img src=x onerror=alert(1)>') === '&lt;img src=x onerror=alert(1)&gt;');
ok('esc 转义引号', escFn('a"b\'c') === 'a&quot;b&#39;c');
ok('esc 转义 &', escFn('a&b') === 'a&amp;b');
ok('esc 反斜杠不残留', !escFn('</script>').includes('</script>'));

console.log('\n=== 2. 安全：XSS 注入不可执行 ===');
const evil = { w: 'evil', sec: '必考词', unit: 1, page: 1, uk: 'x"><img src=x onerror=alert(1)>', us: '',
  pos: [['n.', '<script>alert("xss")</script>']],
  sent: [['He said "hi" <b>bold</b>', '<img src=x onerror=alert(2)>']],
  phr: [['a" onmouseover="alert(3)', '<svg/onload=alert(4)>']],
  form: [['p', '"><script>']], syn: [], rel: [], etym: '<script>alert(5)</script>', col: [] };
const evilHTML = App.bodyHTML(evil, false);
ok('释义区不含可执行 script 标签', !/<script/i.test(evilHTML));
ok('释义区不含可执行 onerror 属性', !/<[a-z]+[^>]*\sonerror\s*=/i.test(evilHTML));
ok('释义区不含裸 <img', !/<img/i.test(evilHTML));
ok('释义区不含裸 <svg', !/<svg\/onload/i.test(evilHTML));
const detailEvil = (() => { App.openDetail('__nope__'); return null; })();
ok('highlight 转义例句', !/<img/i.test(App.highlight('<img src=x onerror=alert(1)>', 'img')));

console.log('\n=== 3. 词卡出现即发音 ===');
spoken.length = 0;
App.startStudy('new');
ok('进入学习页', App.view === 'study', App.view);
ok('队列已建', App.queue.length > 0, App.queue.length + ' 张');
ok('出现即朗读（无需点击）', spoken.length > 0, JSON.stringify(spoken.slice(0, 2)));
ok('朗读的是当前单词', spoken[0] === App.queue[0].w || spoken[0].indexOf(App.queue[0].w) >= 0, spoken[0]);

console.log('\n=== 4. 先问"认不认识"，释义默认隐藏 ===');
ok('显示问答区', !els.get('sAsk').classList.contains('hide'));
ok('释义区初始隐藏', els.get('sBody').classList.contains('hide'));
ok('滚动条初始隐藏', els.get('rollBox').classList.contains('hide'));
ok('问题文案正确', els.get('askQ').textContent.includes('认识'), els.get('askQ').textContent);
if (scriptErr) process.exit(1);

console.log('\n=== 4b. 提示按钮：只出例句、挖空该词、不剧透释义 ===');
App.qi = 0; App.renderCard();
const hintWord = App.card.w.w;
ok('未收录例句时隐藏提示按钮', Boolean(App.card.w.sent?.length) || els.get('btnHint').classList.contains('hide'));
const originalExamples = App.card.w.sent;
App.card.w.sent = [[`The word is ${hintWord}.`, '示例']];
ok('提示区默认隐藏', els.get('sHint').classList.contains('hide'));
App.toggleHint();
ok('点提示后显示', !els.get('sHint').classList.contains('hide'));
ok('提示里有例句', els.get('sHint').innerHTML.includes('例句'));
ok('提示里挖空目标词', els.get('sHint').innerHTML.includes('______'), 'masked');
ok('提示里不出现释义区标题', !els.get('sHint').innerHTML.includes('senses'));
ok('提示 HTML 无裸标签注入', !/<img|<script/i.test(els.get('sHint').innerHTML));
App.toggleHint();
ok('再点一次收起', els.get('sHint').classList.contains('hide'));
ok('回答后提示自动收起', (function(){ App.toggleHint(); App.answerKnow(true); return els.get('sHint').classList.contains('hide'); })());

// 复位到未回答状态继续后续用例
App.qi = 0; App.renderCard();

console.log('\n=== 5. 认识 → 只滚 1 次 ===');
App.card.scrollable = false;   // 模拟短内容
App.answerKnow(true);
ok('回答后释义展开', !els.get('sBody').classList.contains('hide'));
ok('释义含"释义"标题', els.get('sBody').innerHTML.includes('释义'));
ok('释义含例句', els.get('sBody').innerHTML.includes('例句'));
App.card.w.sent = originalExamples;
ok('需要滚 1 次', App.card.need === 1, App.card.need);
ok('初始 0 次', App.card.rolls === 0, App.card.rolls);
App.addRoll();
ok('第 1 次后完成', App.card.rolls === 1, App.card.rolls);
const knownWord = App.card.w.w;
App.nextCard();
ok('认识的词进入复习计划', !!DBget().srs[knownWord], JSON.stringify(DBget().srs[knownWord] || null));
ok('认识的词排到未来（非立即）', DBget().srs[knownWord].due > Date.now(), 'due in ' + Math.round((DBget().srs[knownWord].due - Date.now()) / 1000) + 's');

console.log('\n=== 6. 不认识 → 滚 3 次 + 立刻进复习 ===');
App.card.scrollable = false;
App.answerKnow(false);
ok('需要滚 3 次', App.card.need === 3, App.card.need);
const unknownWord = App.card.w.w;
App.addRoll(); ok('1/3 未完成', App.card.rolls === 1);
App.addRoll(); ok('2/3 未完成', App.card.rolls === 2);
ok('未满 3 次不应入队', !DBget().srs[unknownWord]);
App.addRoll(); ok('3/3 完成', App.card.rolls === 3);
App.nextCard();
ok('不认识的词进入复习计划', !!DBget().srs[unknownWord]);
ok('不认识 → lvl=0（回炉）', DBget().srs[unknownWord].lvl === 0, DBget().srs[unknownWord].lvl);
ok('不认识 → 立即可复习', isDue({ w: unknownWord }), 'due=' + DBget().srs[unknownWord].due);

console.log('\n=== 7. 滚动计数（长内容走滚动路径）===');
App.qi = 0; App.renderCard(); App.answerKnow(false);   // 构造一张已展开、需 3 次的卡
App.card.scrollable = true;
App.card.phase = 'top';
App.card.rolls = 0;
App.card.need = 3;
App.card.movedDown = false;
const bodyEl = els.get('sBody');
sandbox.window.innerHeight = 800;
bodyEl.getBoundingClientRect = () => ({ top: 100, bottom: 600, left: 0, right: 400, height: 500 });
sandbox.window.pageYOffset = 900;                 // 往下滚到底
App.onScroll();
ok('未滚动前不误计', App.card.rolls === 0, App.card.rolls);
ok('滚到底 → 记录到底状态', App.card.phase === 'bottom', App.card.phase);
sandbox.window.pageYOffset = 0;                   // 回到顶部
App.onScroll();
ok('回到顶部 → 计 1 次', App.card.rolls === 1, App.card.rolls);
ok('相位复位到 top', App.card.phase === 'top', App.card.phase);

console.log('\n=== 8. 跳过不计分 ===');
const before = Object.keys(DBget().srs).length;
App.qi = App.queue.length - 1;
App.renderCard();
App.nextCard();                                    // 未回答直接下一个
ok('跳过不写入复习计划', Object.keys(DBget().srs).length === before);

console.log('\n=== 9. 复习队列 ===');
const srsObj = vm.runInContext('DB.srs', ctx);
const keys = Object.keys(srsObj);
for (let i = 0; i < Math.min(3, keys.length); i++) srsObj[keys[i]].due = Date.now() - 1000;
const dueNow = WORDS.filter(w => isDue(w)).length;
ok('存在到期复习词', dueNow > 0, dueNow);
App.startStudy('review');
ok('复习队列数量正确', App.queue.length === dueNow, App.queue.length + ' vs ' + dueNow);

console.log('\n=== 10. 发音兜底 ===');
spoken.length = 0;
sayFn('hello');
ok('say() 有输出', spoken.length > 0, JSON.stringify(spoken));
spoken.length = 0;
sayFn('<script>bad</script>');
ok('非法单词不朗读', spoken.length === 0, JSON.stringify(spoken));

console.log('\n=== 11. 测验 ===');
App.startQuiz();
ok('测验有题目', App.quizList.length > 0, App.quizList.length);
ok('选项 4 个', (els.get('qOpts').innerHTML.match(/class="opt"/g) || []).length === 4);

console.log('\n=== 12. 词库/搜索/详情 ===');
App.go('browse');
ok('词库渲染', els.get('browseBody').innerHTML.includes(WORDS[0].sec));
App.search('abandon');
ok('搜索命中', els.get('searchResult').innerHTML.includes('abandon'));
App.search('');
App.openDetail('abandon');
ok('详情渲染', els.get('detailBody').innerHTML.includes('abandon'));
ok('详情含音标', els.get('detailBody').innerHTML.includes('phon'));

console.log('\n=== 13. 全部词条可渲染 ===');
let bad = [];
for (const w of WORDS) {
  try {
    const h = App.bodyHTML(w, false);
    if (!h || !h.includes('释义')) bad.push(w.w);
  } catch (e) { bad.push(w.w + ':' + e.message); }
}
ok('全部词条可渲染释义', bad.length === 0, bad.length ? bad.slice(0, 5).join(',') : 'all ' + WORDS.length);

console.log('\n=== 14. 持久化 ===');
ok('已写入 localStorage', store.has('hongbaoshu.v2'));

console.log('\n=== 15. 新练习与本机隐私 ===');
App.quizMode = 'spell';
App.quizScope = 'current';
App.startQuiz();
const spellingWord = App.quizList[0].w;
const previousSeen = DBget().srs[spellingWord]?.seen || 0;
els.get('qAnswer').value = spellingWord.toUpperCase();
App.checkSpelling();
App.checkSpelling();
ok('拼写检查只计一次', App.quizScore.right === 1 && DBget().srs[spellingWord].seen === previousSeen + 1);
App.quizMode = 'dictation';
App.startQuiz();
ok('听写不展示答案', els.get('qWord').textContent === '听写练习' && !els.get('qPhon').innerHTML);
App.openDetail('abandon');
els.get('toggleFavorite').onclick();
App.quizScope = 'favorites';
ok('收藏筛选', App.quizPool().length === 1 && App.quizPool()[0].w === 'abandon');
spoken.length = 0;
sandbox.speechSynthesis.getVoices = () => [{ name: 'Remote', lang: 'en-US', localService: false }];
ok('拒绝远程语音', !sayFn('hello') && spoken.length === 0);
ok('CSP 禁止脚本联网', html.includes("connect-src 'none'") && html.includes("script-src 'sha256-") && !html.includes('dict.youdao.com'));

console.log('\n=== 16. 例句填空和自定义词表 ===');
ok('例句只挖空整词', App.sentencePrompt({w:'he', sent:[['She said he can help.', '']]}) === 'She said ________ can help.');
const imported = vm.runInContext(String.raw`readCustom("  ABANDON  \nnewword\t<script>bad</script>\nnewword\t本地释义\n123bad\nunknownword", [])`, ctx);
ok('导入验证词形、释义、去重', imported.entries.length === 2 && imported.skipped === 2 && imported.entries[1][1] === '本地释义');
els.get('customText').value = 'abandon\nnewword\t<span>测试</span>';
els.get('customAdd').onsubmit({preventDefault() {}});
App.quizScope = 'custom';
ok('自定义词供学习和测验使用', App.quizPool().length === 2 && App.quizPool()[1].pos[0][1] === '<span>测试</span>');
App.openDetail('newword');
ok('自定义释义按文本显示', els.get('detailBody').innerHTML.includes('&lt;span&gt;') && !els.get('detailBody').innerHTML.includes('<span>测试</span>'));
App.quizScope = 'current';
App.quizMode = 'cloze';
App.startQuiz();
ok('例句填空显示空格后可输入', App.quizList.length > 0 && els.get('qWord').textContent.includes('________') && !els.get('qAnswer').disabled);

console.log('\n----------------------------');
console.log('PASS ' + pass + ' / FAIL ' + fail);
process.exit(fail ? 1 : 0);
