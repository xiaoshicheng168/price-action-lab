import { loadQuestions } from './questions.js';
import { renderChart } from './chart.js';
import { validate, judge, feedback } from './engine.js';
import * as store from './storage.js';
import { downloadReport } from './reports.js';

const app = document.querySelector('#app');
const nav = document.querySelector('#nav');
const progress = document.querySelector('#progress');
const roundInfo = document.querySelector('#roundInfo');
const unitList = document.querySelector('#unitList');

let data, records = [];
let session = null, current = null, selected = null, startedAt = 0, reviewEntry = null;

const esc = s => String(s ?? '').replace(/[&<>]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
const find = id => [...data.cards, ...data.items].find(x => x.itemId === id);
const allItems = () => [...data.cards, ...data.items];
const typeLabel = t => t === 'knowledge' ? '知识卡' : t === 'decision' ? '情景决策' : '合成读图';
const secs = ms => (Math.max(0, ms) / 1000).toFixed(1);
const optionText = (item, i) => item.decisionOptions?.[i] ?? '—';
const acceptText = item => item.acceptable && item.acceptable.bars.length ? `第 ${item.acceptable.bars.join('、')} 根` : '—';

function shuffle(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

function newSession() {
  return { queue: shuffle(allItems().map(x => x.itemId)), pos: 0, hits: 0, streak: 0, maxStreak: 0, log: [], byId: {}, finished: false };
}

function startRound() {
  session = newSession();
  reviewEntry = null;
  unitList.open = false;
  openCurrent();
}

function openCurrent() {
  reviewEntry = null;
  if (session.pos >= session.queue.length) { session.finished = true; current = null; render(); return; }
  current = find(session.queue[session.pos]);
  selected = null;
  startedAt = performance.now();
  render();
}

function renderNav() {
  nav.innerHTML = allItems().map(x => {
    const cls = ['nav-item', session.byId[x.itemId] ? 'answered' : '', current && x.itemId === current.itemId ? 'active' : ''].filter(Boolean).join(' ');
    const mark = session.byId[x.itemId] ? ' · 已答' : '';
    return `<button class="${cls}" data-id="${x.itemId}"><span>${x.itemId}${mark}</span><small>${typeLabel(x.type)}</small></button>`;
  }).join('');
  nav.querySelectorAll('button').forEach(b => b.onclick = () => {
    const id = b.dataset.id;
    const done = session.byId[id];
    if (done) { reviewEntry = done; render(); return; }
    session.pos = Math.max(0, session.queue.indexOf(id));
    unitList.open = false;
    openCurrent();
  });
  const total = session.queue.length;
  roundInfo.textContent = session.finished
    ? `本轮结束 · ${session.log.length}/${total} 个单元`
    : `本轮 ${session.log.length}/${total} · 连击 ${session.streak}`;
}

function render() {
  renderNav();
  if (reviewEntry) return renderReview();
  if (session.finished) return renderSettlement();
  if (session.byId[current.itemId]) return renderAnswerView(session.byId[current.itemId]);
  renderItem();
}

function renderItem() {
  const item = current;
  const isCard = item.type === 'knowledge';
  const head = `<p class="eyebrow">${item.itemId} · ${typeLabel(item.type)} · 第 ${session.pos + 1}/${session.queue.length} 张</p><h2>${esc(item.title || item.topic || '训练单元')}</h2>`;
  if (isCard) {
    app.innerHTML = `<article class="panel">${head}<p class="prompt">${esc(item.prompt)}</p><div class="card-points">${esc(item.points)}</div><p class="meta">常见误用：${esc(item.misuse)}</p><p class="meta">来源定位：${esc(item.sourceRef)}</p><fieldset class="selfcheck"><legend>你的自评（只记录完成，不推断掌握度）</legend><label><input type="radio" name="self" value="已知"> 已知</label> <label><input type="radio" name="self" value="似懂"> 似懂</label> <label><input type="radio" name="self" value="新学"> 新学</label></fieldset><div class="actions"><button class="primary" id="submit">保存自评</button><button class="secondary" id="exportJson">导出 JSON</button><button class="secondary" id="exportMd">导出 Markdown</button></div><div id="feedback"></div></article>`;
    document.querySelector('#submit').onclick = () => saveCard(item);
  } else {
    const options = item.type === 'decision' ? `<fieldset class="options"><legend>选择处理方式</legend>${item.decisionOptions.map((o, i) => `<label><input type="radio" name="option" value="${i}">${esc(o)}</label>`).join('')}</fieldset>` : '';
    app.innerHTML = `<article class="panel">${head}<span class="badge">合成数据</span>${item.itemId === 'PA-S05' ? '<p class="meta">真实数据缺口：本单元使用合成结构，不代表真实行情。</p>' : ''}<p class="prompt">${esc(item.prompt)}</p><div class="chart-wrap" id="chartWrap">${renderChart(item, null, selected, [])}</div><p id="selection" class="meta">${selected === null ? '尚未选择K线' : `已选择第 ${selected} 根K线（索引从0起）`}</p>${options}<div class="form-grid"><label>理由（至少10个字）<textarea id="reason" class="reason"></textarea></label><label>信心（1–5）<select id="confidence" class="confidence"><option value="">请选择</option>${[1,2,3,4,5].map(i => `<option>${i}</option>`).join('')}</select></label>${item.type === 'recognition' ? '<label>错题自释（选错时必填）<textarea id="selfExplain" class="reason"></textarea></label><fieldset class="options"><legend>错误归因（选错时至少一项）</legend>' + ['结构识别','趋势判断','入场时机','风险位置','结果偏差','情绪'].map(x => `<label><input type="checkbox" name="tag" value="${x}">${x}</label>`).join('') + '</fieldset>' : ''}</div><div class="actions"><button class="primary" id="submit">提交作答</button><button class="secondary" id="exportJson">导出 JSON</button><button class="secondary" id="exportMd">导出 Markdown</button></div><div id="feedback"></div></article>`;
    bindBarHits();
    document.querySelector('#submit').onclick = () => submitQuestion(item);
  }
  document.querySelector('#exportJson').onclick = () => downloadReport(records, 'json');
  document.querySelector('#exportMd').onclick = () => downloadReport(records, 'md');
}

function bindBarHits() {
  document.querySelectorAll('.bar-hit').forEach(el => el.onclick = () => selectBar(Number(el.dataset.index)));
}

function selectBar(i) {
  selected = i;
  const wrap = document.querySelector('#chartWrap');
  if (wrap) wrap.innerHTML = renderChart(current, null, selected, []);
  document.querySelector('#selection').textContent = `已选择第 ${selected} 根K线（索引从0起）`;
  bindBarHits();
}

function reject(msg) {
  const box = document.querySelector('#feedback');
  if (box) box.innerHTML = `<section class="feedback error" role="alert">提交被拒：${esc(msg)}</section>`;
  alert(msg);
}

async function submitQuestion(item) {
  const option = document.querySelector('[name=option]:checked')?.value;
  const reason = document.querySelector('#reason')?.value ?? '';
  const confidence = Number(document.querySelector('#confidence')?.value || 0);
  const error = validate(item, { selected, reason, confidence, option });
  if (error) return reject(error);
  const result = judge(item, { selected, option });
  const selfExplain = document.querySelector('#selfExplain')?.value ?? '';
  const tags = [...document.querySelectorAll('[name=tag]:checked')].map(x => x.value);
  if (result.ok === false && (selfExplain.trim().length < 10 || tags.length === 0)) return reject('选错时必须先写至少10字自释，并选择一个错误归因');
  const fb = feedback(item, result);
  const ms = performance.now() - startedAt;
  const entry = { itemId: item.itemId, kind: item.type, ok: result.ok, selected, option, reason, confidence, selfExplain, tags, fb, ms, streakAfter: session.streak };
  if (item.type === 'recognition') {
    if (result.ok) { session.hits++; session.streak++; } else { session.streak = 0; }
    entry.streakAfter = session.streak;
    session.maxStreak = Math.max(session.maxStreak, session.streak);
  }
  session.byId[item.itemId] = entry;
  session.log.push(entry);
  const record = { key: `attempt-${Date.now()}`, itemId: item.itemId, itemVersion: 1, itemSnapshotHash: 'content-v1', selected, option, reason, confidence, selfExplain, tags, result: result.result, feedback: fb, elapsedMs: Math.round(ms), streak: entry.streakAfter, createdAt: new Date().toISOString() };
  records.push(record); await store.save(record);
  await updateProgress();
  render();
}

async function saveCard(item) {
  const self = document.querySelector('[name=self]:checked')?.value;
  if (!self) { alert('请选择自评'); return; }
  const record = { key: `card-${item.itemId}`, itemId: item.itemId, selfCheck: self, createdAt: new Date().toISOString() };
  records.push(record); await store.save(record);
  const entry = { itemId: item.itemId, kind: 'knowledge', selfCheck: self, ms: performance.now() - startedAt, streakAfter: session.streak };
  session.byId[item.itemId] = entry;
  session.log.push(entry);
  await updateProgress();
  render();
}

function renderAnswerView(entry) {
  const item = find(entry.itemId);
  const isCard = entry.kind === 'knowledge';
  const isDecision = entry.kind === 'decision';
  const verdict = isCard ? '自评已记录' : isDecision ? '已记录 · 决策题不作对错判定' : entry.ok ? '命中' : '未命中';
  const cls = entry.ok === false ? 'miss' : isDecision || isCard ? 'neutral' : 'hit';
  const nextLabel = session.pos + 1 >= session.queue.length ? '看本轮结算' : '下一张';
  app.innerHTML = `<article class="panel"><p class="eyebrow">${item.itemId} · ${typeLabel(item.type)} · 第 ${session.pos + 1}/${session.queue.length} 张</p><h2>${esc(item.title || item.topic || '训练单元')}</h2>
    <div class="settle-strip ${cls}"><strong>${verdict}</strong><span>连击 ${entry.streakAfter}</span><span>本题用时 ${secs(entry.ms)}s</span>${entry.ok === false ? `<span>可接受：${acceptText(item)}</span>` : ''}<span>你选：${isCard ? esc(entry.selfCheck) : isDecision ? esc(optionText(item, Number(entry.option))) : `第 ${entry.selected} 根`}</span></div>
    ${item.chart ? `<div class="chart-wrap">${renderChart(item, null, entry.selected ?? null, item.acceptable ? item.acceptable.bars : [])}</div>` : ''}
    ${entry.fb ? `<section class="feedback"><h3>结果：${esc(entry.fb.level1)}</h3><p><strong>关键原则：</strong>${esc(entry.fb.level2)}</p><p><strong>如果重来：</strong>${esc(entry.fb.level3)}</p></section>` : ''}
    <div class="actions"><button class="primary" id="next">${nextLabel}</button><button class="secondary" id="exportJson">导出 JSON</button><button class="secondary" id="exportMd">导出 Markdown</button></div></article>`;
  document.querySelector('#next').onclick = () => { session.pos++; openCurrent(); };
  document.querySelector('#exportJson').onclick = () => downloadReport(records, 'json');
  document.querySelector('#exportMd').onclick = () => downloadReport(records, 'md');
}

function renderSettlement() {
  const recognition = session.queue.filter(id => find(id).type === 'recognition');
  const cards = session.queue.filter(id => find(id).type === 'knowledge');
  const decisions = session.queue.filter(id => find(id).type === 'decision');
  const wrongs = session.log.filter(e => e.ok === false);
  const selfCount = { 已知: 0, 似懂: 0, 新学: 0 };
  session.log.filter(e => e.kind === 'knowledge').forEach(e => { if (selfCount[e.selfCheck] !== undefined) selfCount[e.selfCheck]++; });
  const decisionEntry = session.log.find(e => e.kind === 'decision');
  const wrongHtml = wrongs.length
    ? `<div class="wrong-list">${wrongs.map(e => `<button class="wrong-item" data-id="${e.itemId}"><span>${e.itemId} · 你选第 ${e.selected} 根，可接受 ${acceptText(find(e.itemId))}</span><small>用时 ${secs(e.ms)}s · 信心 ${e.confidence} · 点击回看</small></button>`).join('')}</div>`
    : '<p class="meta">本轮识别题零错题。</p>';
  app.innerHTML = `<article class="panel settle">
    <p class="eyebrow">本轮结算</p><h2>10 个单元走完</h2>
    <div class="settle-grid">
      <div><span class="settle-num">${session.hits}/${recognition.length}</span><small>识别命中</small></div>
      <div><span class="settle-num">${session.maxStreak}</span><small>最高连击</small></div>
      <div><span class="settle-num">${session.log.length}/${session.queue.length}</span><small>单元完成</small></div>
    </div>
    <p class="meta">命中口径：${recognition.length} 道识别题按集合判定；PA-D01 为概率决策题，只记录处理方式，不计对错。任务书写的「命中 X/6」按此拆开：6 道题 = ${recognition.length} 道识别 + ${decisions.length} 道决策。</p>
    <p class="meta">决策题已记录：${decisionEntry ? esc(optionText(find(decisionEntry.itemId), Number(decisionEntry.option))) : '未作答'}。</p>
    <p class="meta">知识卡自评：${cards.length} 张 — 已知 ${selfCount.已知} / 似懂 ${selfCount.似懂} / 新学 ${selfCount.新学}。自评与命中都不等于掌握度。</p>
    <h3>错题清单</h3>${wrongHtml}
    <div class="actions"><button class="primary" id="again">再开一轮</button><button class="secondary" id="exportJson">导出 JSON</button><button class="secondary" id="exportMd">导出 Markdown</button></div>
    <p class="meta">完成度只记录走过与作答，不推断掌握度。</p></article>`;
  document.querySelectorAll('.wrong-item').forEach(b => b.onclick = () => { reviewEntry = session.byId[b.dataset.id]; render(); });
  document.querySelector('#again').onclick = () => startRound();
  document.querySelector('#exportJson').onclick = () => downloadReport(records, 'json');
  document.querySelector('#exportMd').onclick = () => downloadReport(records, 'md');
}

function renderReview() {
  const entry = reviewEntry;
  const item = find(entry.itemId);
  const isCard = entry.kind === 'knowledge';
  const isDecision = entry.kind === 'decision';
  const verdict = isCard ? '自评已记录' : isDecision ? '决策题 · 不作对错判定' : entry.ok ? '当时命中' : '当时未命中';
  const back = session.finished ? '返回结算' : '返回当前题';
  app.innerHTML = `<article class="panel review"><p class="eyebrow">回看 · ${item.itemId} · ${typeLabel(item.type)}</p><h2>${esc(item.title || item.topic || '训练单元')}</h2>
    <div class="settle-strip ${entry.ok === false ? 'miss' : 'neutral'}"><strong>${verdict}</strong><span>本题用时 ${secs(entry.ms)}s</span>${entry.ok === false ? `<span>可接受：${acceptText(item)}</span>` : ''}</div>
    ${item.chart ? `<div class="chart-wrap">${renderChart(item, null, entry.selected ?? null, item.acceptable ? item.acceptable.bars : [])}</div><p class="meta">图上虚线框为可接受集合；橙色描边为你当时的选择。</p>` : ''}
    <p class="meta">你的回答：${isCard ? esc(entry.selfCheck) : isDecision ? esc(optionText(item, Number(entry.option))) + '（倾向：' + esc(item.trendTilt?.lean ?? '—') + '）' : `第 ${entry.selected} 根`}</p>
    ${entry.reason ? `<p class="meta">理由：${esc(entry.reason)}（信心 ${entry.confidence}）</p>` : ''}
    ${entry.selfExplain ? `<p class="meta">错题自释：${esc(entry.selfExplain)}　归因：${esc((entry.tags || []).join('、'))}</p>` : ''}
    ${item.points ? `<div class="card-points">${esc(item.points)}</div><p class="meta">常见误用：${esc(item.misuse)}</p>` : ''}
    ${entry.fb ? `<section class="feedback"><h3>结果：${esc(entry.fb.level1)}</h3><p><strong>关键原则：</strong>${esc(entry.fb.level2)}</p><p><strong>如果重来：</strong>${esc(entry.fb.level3)}</p></section>` : ''}
    <div class="actions"><button class="primary" id="back">${back}</button></div></article>`;
  document.querySelector('#back').onclick = () => { reviewEntry = null; render(); };
}

async function updateProgress() {
  records = await store.all();
  const done = new Set(records.filter(r => r.selfCheck || r.result).map(r => r.itemId));
  progress.textContent = `完成度 ${done.size}/10（仅记录完成，不推断掌握度）`;
}

document.querySelector('#resetProgress').onclick = async () => {
  if (confirm('确定清除本地记录？本轮进度也会重新开始。')) {
    await store.clear(); records = []; await updateProgress(); startRound();
  }
};
document.querySelector('#drawCard').onclick = () => {
  if (!session || session.finished || session.log.length === 0 || confirm('重新开始一轮？本轮未完成的进度不保留。')) startRound();
};

loadQuestions().then(async d => {
  data = d;
  records = await store.all();
  await updateProgress();
  startRound();
}).catch(e => { app.innerHTML = `<p class="error">内容载入失败：${esc(e.message)}</p>`; });
