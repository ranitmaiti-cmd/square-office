// V41 fixture: Discrepancy Log type-clarity + member-visibility (labels / guidance / display only).
//
// Section 1 pins the pay-critical crediting + control code BYTE-FOR-BYTE at the hashes it had on main
// (2026-12-23, V40 shipped) -- committed BEFORE any display function was touched. Nothing in this build may
// change which types credit, the 6h cap, the same/next-day window, the overlap / 12h block, reversal,
// deterministic ids or the attendance-presence exclusion.
//
// Run with: node test/feat-discrepancy-clarity.test.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const assert = require('assert');

const REPO_ROOT = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(REPO_ROOT, 'index.html'), 'utf8').split('\r\n').join('\n');
const fullScript = src.match(/<script>([\s\S]*?)<\/script>/)[1];

let pass = 0, fail = 0;
function check(label, cond) { if (cond) { console.log('  PASS: ' + label); pass++; } else { console.log('  FAIL: ' + label); fail++; } }

function extractFunction(source, name) {
  let st = source.indexOf('async function ' + name + '(');
  if (st < 0) st = source.indexOf('function ' + name + '(');
  assert.ok(st >= 0, 'missing function ' + name);
  const ps = source.indexOf('(', st);
  let pd = 0, j = ps;
  for (; j < source.length; j++) { if (source[j] === '(') pd++; else if (source[j] === ')') { pd--; if (!pd) break; } }
  const bs = source.indexOf('{', j);
  let d = 0, i = bs;
  for (; i < source.length; i++) { if (source[i] === '{') d++; else if (source[i] === '}') { d--; if (!d) break; } }
  return source.slice(st, i + 1);
}
const h16 = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);
const hash = (n) => h16(extractFunction(fullScript, n));
const constLine = (n) => fullScript.match(new RegExp('^const ' + n + ' = [^\\n]*;', 'm'))[0];

(async () => {
  console.log('=== 1. Pay-critical crediting + control code: byte-for-byte unchanged (pinned) ===');
  {
    const FN_PINS = {
      discCreditLogId: 'f9af7440224f2409',
      discParseHoursToMins: 'ca3bab1b556207d2',
      discMinsToHHMM: '1631b46f4530e49a',
      discFmtMins: '8c0d703095361f20',
      discNextWorkingDay: 'ad7b02396919517e',
      discWithinWindow: 'be199adc3ecbea5f',
      discEvaluateCredit: '4199ffb57f909f78',
      discFetchDayLogs: '4e8b06a9d96c0499',
      discFetchMonthCredits: '22c92787ac3763cf',
      discBuildCreditLog: '6d632989457f0407',
      discCommit: '6efa784c7af295bf',
      discSyncMemory: '2233ac85d16dfd6e',
      raiseDiscrepancy: 'e2ff37410db2ba27',
      cancelDiscrepancy: '9a738c01290aa79e',
      reviewDiscrepancy: 'f5feaec86c0e1bb4',
      reverseDiscrepancy: '64637f0a27a2b80c',
      saveDiscrepancyDoc: '36f2e4f44acf0aa2',
      fetchDiscrepancyFresh: '04a51a961a033951'
};
    for (const [n, p] of Object.entries(FN_PINS)) check(`${n}() unchanged (pinned)`, hash(n) === p);
    const CONST_PINS = {
      DISC_TYPES: '4c7390fa3126a1f5',
      DISC_CREDIT_TYPES: '148476e34dbc380f',
      DISC_MAX_DAY_MINS: 'e547e4aff8f0ee33',
      DISC_MONTHLY_CAP_MINS: '11413b86962dbeb9'
};
    for (const [n, p] of Object.entries(CONST_PINS)) check(`${n} constant unchanged (pinned)`, h16(constLine(n)) === p);
    const UNCHANGED = {
      runAttendanceAutoDeduction: '0afdd7029d2a757d', leaveBankStatus: '315d9aa70b61c63e', saveLeaveRequest: 'a247cf0906837b36', saveUser: '350bf8a456eba738',
      loadData: 'c6d2d9b007e1bcf3', renderApprovals: '93c19c8dc923005f', renderLeaves: '790b107ca86b7e6c', renderTeamLeaveBank: 'ad6068dfd80dd23f',
      saveTimeLog: 'ba7c5aa53a2cacab', upsertTimeLog: '102da40ec007d818', saveLog: '463b27f61aa2dd8c', saveData: 'f73f8f42dead231c',
      approveWfhRequest: '44df6c6f41a82c38', rejectWfhRequest: '7f05f828308654fb', cancelWfhRequest: 'a60a8ca0e4664672', saveWfhDoc: '7279e927735af728', requestWfh: '08d40a1709483ae4',
    };
    for (const [n, p] of Object.entries(UNCHANGED)) check(`${n}() unchanged (pinned)`, hash(n) === p);
  }

  const J = JSON.stringify;
  const runIn = (ctx, code) => vm.runInContext(code, ctx);
  const baseCtx = (extra) => {
    const ctx = vm.createContext({ console: { log() {}, error() {} }, ...extra });
    for (const n of ['DISC_TYPES', 'DISC_CREDIT_TYPES', 'DISC_MAX_DAY_MINS', 'DISC_MONTHLY_CAP_MINS']) vm.runInContext(constLine(n), ctx);
    return ctx;
  };

  console.log('\n=== 2. A: type picker is grouped and the 4 option VALUES are unchanged ===');
  {
    const m = src.match(/<select class="form-control" id="discTypeInput"[\s\S]*?<\/select>/)[0];
    const groups = [...m.matchAll(/<optgroup label="([^"]*)">([\s\S]*?)<\/optgroup>/g)].map((g) => ({ label: g[1], values: [...g[2].matchAll(/<option value="([^"]*)">([^<]*)</g)].map((o) => [o[1], o[2]]) }));
    check('exactly two groups', groups.length === 2);
    check('group 1 says it ADDS hours and holds only Missed log + Extra time', /ADDS hours/.test(groups[0].label) && groups[0].values.map((v) => v[0]).join() === 'Missed log,Extra time');
    check('group 2 says NOTE ONLY / no hours added and holds only Correction + Other', /NOTE ONLY/.test(groups[1].label) && /no hours/i.test(groups[1].label) && groups[1].values.map((v) => v[0]).join() === 'Correction,Other');
    check('option values are exactly the original four strings (stored doc types do not change)', groups.flatMap((g) => g.values.map((v) => v[0])).join() === 'Missed log,Extra time,Correction,Other');
    check('grouping matches the code: credit group == DISC_CREDIT_TYPES', J(groups[0].values.map((v) => v[0])) === J(runIn(baseCtx({}), 'DISC_CREDIT_TYPES')));
    check('each label tells you what it is (Missed log = nothing logged; Extra time = logged but longer)', /nothing was logged/.test(groups[0].values[0][1]) && /logged, but I worked longer/.test(groups[0].values[1][1]));
    check('live helper element + hours placeholder that names the two types', /id="discTypeHelp"/.test(src) && /id="discHoursInput"[^>]*placeholder="Hours \(Missed log \/ Extra time only\)"/.test(src));
  }

  console.log('\n=== 3. A: live helper line ===');
  {
    const ctx = baseCtx({});
    vm.runInContext(extractFunction(fullScript, 'discTypeHelpHtml'), ctx);
    const H = (ty) => runIn(ctx, `discTypeHelpHtml(${J(ty)})`);
    const ml = H('Missed log'), ex = H('Extra time'), co = H('Correction'), ot = H('Other');
    check('credit types: says approval ADDS hours and lists the requirements (project, start time, window, 6h cap)', [ml, ex].every((h) => /ADDS the hours/.test(h) && /project, start time and hours/.test(h) && /next working day/.test(h) && /6h a month/.test(h)));
    check('Missed log vs Extra time are BOTH defined in either helper', [ml, ex].every((h) => /Missed log = nothing was logged/.test(h) && /Extra time = you did log it, but the real working time was longer/.test(h)));
    check('Missed log selected -> only its definition is bold', /<b>Missed log = nothing was logged[^<]*<\/b>/.test(ml) && !/<b>Extra time = /.test(ml));
    check('Extra time selected -> only its definition is bold', /<b>Extra time = you did log it[^<]*<\/b>/.test(ex) && !/<b>Missed log = /.test(ex));
    check('note-only types: "no hours will be added" and steer to Missed log / Extra time; no "ADDS" claim', [co, ot].every((h) => /no hours will be added/.test(h) && /Missed log<\/b> or <b>Extra time/.test(h) && !/ADDS/.test(h)));
    const els = { discTypeInput: { value: 'Extra time' }, discTypeHelp: { innerHTML: '' } };
    const c2 = baseCtx({ document: { getElementById: (id) => els[id] } });
    vm.runInContext(extractFunction(fullScript, 'discTypeHelpHtml') + '\n' + extractFunction(fullScript, 'discUpdateTypeHelp'), c2);
    runIn(c2, 'discUpdateTypeHelp()');
    check('discUpdateTypeHelp() renders the helper for the selected type', /<b>Extra time = /.test(els.discTypeHelp.innerHTML));
    els.discTypeInput.value = 'Correction'; runIn(c2, 'discUpdateTypeHelp()');
    check('...and updates when the type changes', /Note only/.test(els.discTypeHelp.innerHTML));
    check('change listener + render both call it', /getElementById\('discTypeInput'\)\?\.addEventListener\('change', discUpdateTypeHelp\)/.test(fullScript) && /discUpdateRaiseBtn\(\);\n  discUpdateTypeHelp\(\);/.test(extractFunction(fullScript, 'renderDiscrepancies')));
  }

  console.log('\n=== 4. B: submit guard ===');
  {
    const ctx = baseCtx({});
    vm.runInContext(extractFunction(fullScript, 'discGuardDecision'), ctx);
    const D = (type, hours, answers) => { const asked = []; ctx.__c = (m) => { asked.push(m); return answers.shift(); }; return { r: runIn(ctx, `discGuardDecision(${J(type)}, ${J(hours)}, __c)`), asked }; };
    for (const ty of ['Missed log', 'Extra time']) { const x = D(ty, '2h', []); check(`${ty} + hours -> proceed, never prompts`, x.r === 'proceed' && x.asked.length === 0); }
    for (const ty of ['Correction', 'Other']) for (const hrs of ['', '   ', null, undefined]) { const x = D(ty, hrs, []); check(`${ty} with no hours (${J(hrs)}) -> proceed, never prompts`, x.r === 'proceed' && x.asked.length === 0); }
    let x = D('Correction', '2hr. 30min', [true]);
    check('note-only + hours, OK -> "switch" after exactly ONE prompt', x.r === 'switch' && x.asked.length === 1);
    check('prompt names the type, repeats the hours, says they will NOT be added, offers Missed log / Extra time, covers note/deduction', /"Correction"/.test(x.asked[0]) && /2hr\. 30min/.test(x.asked[0]) && /NOT be added/.test(x.asked[0]) && /Missed log/.test(x.asked[0]) && /Extra time/.test(x.asked[0]) && /note or a deduction/.test(x.asked[0]));
    x = D('Other', '1h', [false, true]);
    check('Cancel then "submit as note-only anyway" -> proceed (deductions/notes stay possible)', x.r === 'proceed' && x.asked.length === 2 && /No hours will be added/.test(x.asked[1]));
    x = D('Other', '1h', [false, false]);
    check('Cancel then decline -> abort (nothing saved)', x.r === 'abort' && x.asked.length === 2);

    // the REAL click handler, run against a fake DOM + a recording raiseDiscrepancy
    const a = fullScript.indexOf("document.getElementById('discTypeInput')?.addEventListener('change', discUpdateTypeHelp);");
    const endTok = 'renderDiscrepancies({ skipRefresh: true });\n});';
    const b = fullScript.indexOf(endTok, fullScript.indexOf("addEventListener('click', async () => {", a)) + endTok.length;
    const handlerSrc = fullScript.slice(a, b);
    const scenario = async (type, hours, answers) => {
      const els = {}; const handlers = {}; const raised = []; const asked = [];
      const mk = (id) => (els[id] = { id, value: '', selectedOptions: [{ dataset: { pid: 'p1' } }], innerHTML: '', focus() { els[id].focused = true; }, addEventListener(ev, fn) { handlers[id + ':' + ev] = fn; } });
      ['discTypeInput', 'discHoursInput', 'discDateInput', 'discProjectInput', 'discPhaseInput', 'discStartInput', 'discDescInput', 'discRaiseBtn', 'discTypeHelp'].forEach(mk);
      els.discTypeInput.value = type; els.discHoursInput.value = hours; els.discDescInput.value = 'x'; els.discDateInput.value = '2026-12-01';
      const c = baseCtx({
        document: { getElementById: (id) => els[id] || mk(id) },
        confirm: (m) => { asked.push(m); return answers.shift(); },
        raiseDiscrepancy: async (o) => { raised.push(o); return { ok: true }; },
        renderDiscrepancies() {}, discUpdateRaiseBtn() {}, alert() {},
      });
      vm.runInContext(extractFunction(fullScript, 'discTypeHelpHtml') + '\n' + extractFunction(fullScript, 'discUpdateTypeHelp') + '\n' + extractFunction(fullScript, 'discGuardDecision'), c);
      vm.runInContext(handlerSrc, c);
      await handlers['discRaiseBtn:click']();
      return { raised, asked, els };
    };
    let s = await scenario('Correction', '2.5', [true]);
    check('handler: note-only + hours + OK -> NOTHING raised, select flips to "Missed log", helper refreshed with both definitions, focus set', s.raised.length === 0 && s.els.discTypeInput.value === 'Missed log' && /<b>Missed log = /.test(s.els.discTypeHelp.innerHTML) && /Extra time = /.test(s.els.discTypeHelp.innerHTML) && s.els.discTypeInput.focused === true);
    check('handler: form fields are NOT cleared on switch (hours + description kept)', s.els.discHoursInput.value === '2.5' && s.els.discDescInput.value === 'x');
    s = await scenario('Correction', '2.5', [false, true]);
    check('handler: decline switch, confirm note-only -> raised ONCE as Correction, hours text unchanged', s.raised.length === 1 && s.raised[0].type === 'Correction' && s.raised[0].hours === '2.5');
    s = await scenario('Correction', '2.5', [false, false]);
    check('handler: decline both -> nothing raised', s.raised.length === 0);
    s = await scenario('Extra time', '2.5', []);
    check('handler: credit type -> raised straight away, no prompt', s.raised.length === 1 && s.asked.length === 0 && s.raised[0].type === 'Extra time');
    s = await scenario('Other', '', []);
    check('handler: note-only without hours -> raised straight away, no prompt', s.raised.length === 1 && s.asked.length === 0);
    check('the guard sits BEFORE the raiseDiscrepancy call; raiseDiscrepancy itself is untouched (pinned in section 1)', handlerSrc.indexOf('discGuardDecision') < handlerSrc.indexOf('raiseDiscrepancy('));
  }

  console.log('\n=== 5. C3: "My discrepancies" says plainly when no hours were added ===');
  {
    const ctx = baseCtx({ currentUser: { id: 'a1', isAdmin: false } });
    vm.runInContext(extractFunction(fullScript, 'discEsc') + '\n' + extractFunction(fullScript, 'discFmtMins') + '\n' + extractFunction(fullScript, 'discCard'), ctx);
    const base = { id: 'q1', userId: 'a1', userName: 'A', date: '2026-12-07', type: 'Correction', project: 'N/A', hours: '2hr. 30min', description: 'x', reviewedBy: 'HR' };
    const card = (o) => runIn(ctx, `discCard(${J({ ...base, ...o })}, {showReview:false, showCancel:true, showReverse:false})`);
    const REC = /Record only — no hours were added to your time log/;
    check('approved Correction (notes-only) -> "Record only — no hours were added"', REC.test(card({ status: 'approved', creditStatus: 'notes-only' })));
    check('approved Version A item (no creditStatus at all) -> same plain message', REC.test(card({ status: 'approved', type: 'Missed log' })));
    const cr = card({ status: 'approved', creditStatus: 'credited', creditedMins: 120 });
    check('approved + credited -> shows the credit, NOT the no-hours message', /2h credited to the time log \(self-reported\)/.test(cr) && !REC.test(cr));
    const nc = card({ status: 'approved', creditStatus: 'not-credited' });
    check('approved without hours (admin chose record-only) keeps its own wording, not duplicated', /Approved as a record only/.test(nc) && !REC.test(nc));
    check('pending / rejected / cancelled cards show no such message', ['pending', 'rejected', 'cancelled'].every((st) => !REC.test(card({ status: st }))));
  }

  console.log('\n=== 6. C1: Time Log page tags credited entries and totals them separately ===');
  {
    const els = { tlMonth: { value: '11' }, tlProject: { value: '', innerHTML: '' }, tlType: { value: '' }, tlTotal: { innerHTML: '' }, timeLogList: { innerHTML: '', kids: [], appendChild(n) { this.kids.push(n.innerHTML); } } };
    const mkLog = (o) => ({ id: 'x' + Math.random(), userId: 'a1', date: '2026-12-10', durationMins: 120, productive: true, projectId: 'p1', projectName: 'Villa', phase: 'Final Design', desc: 'd', ts: 1, ...o });
    const render = (logs) => {
      els.timeLogList.kids = []; els.timeLogList.innerHTML = '';
      const c = vm.createContext({ document: { getElementById: (id) => els[id], createElement: () => ({}) },
        currentUser: { id: 'a1', isAdmin: false }, timeLogs: logs, users: [{ id: 'a1', name: 'A' }], projectsData: [], minsToHM: (m) => Math.floor(m / 60) + 'h ' + String(m % 60).padStart(2, '0') + 'm', fmtD: (x) => x });
      els.tlMonth.value = '11';
      for (const n of ['selfReportedMins', 'renderTimeLog']) vm.runInContext(extractFunction(fullScript, n), c);
      vm.runInContext('renderTimeLog()', c);
      return els.timeLogList.kids;
    };
    let kids = render([mkLog({ id: 'timer' }), mkLog({ id: 'discrepancy-q1', source: 'discrepancy', desc: 'Self-reported (discrepancy): x' })]);
    check('credited entry carries the SELF-REPORTED (discrepancy) badge; the timer entry does not', kids.length === 2 && kids.filter((h) => /SELF-REPORTED \(discrepancy\)/.test(h)).length === 1 && /Self-reported \(discrepancy\): x/.test(kids.find((h) => /SELF-REPORTED/.test(h))));
    check('total line: 4h 00m total, "of which 2h 00m self-reported"', /4h 00m total/.test(els.tlTotal.innerHTML) && /of which 2h 00m self-reported/.test(els.tlTotal.innerHTML));
    kids = render([mkLog({ id: 'timer' })]);
    check('no self-reported entries -> no badge and no "of which" text', !/SELF-REPORTED/.test(kids[0]) && !/self-reported/.test(els.tlTotal.innerHTML));
  }

  console.log('\n=== 7. C2: dashboard total-hours stat labels self-reported hours ===');
  {
    const rd = extractFunction(fullScript, 'renderDashboard');
    check('Total Hours stat appends selfReportedNote(selfReportedMins(monthLogs))', /Total Hours \(\$\{monthLabel\}\)<\/div>\$\{selfReportedNote\(selfReportedMins\(monthLogs\)\)\}<\/div>/.test(rd));
    const ctx = vm.createContext({});
    for (const n of ['selfReportedMins', 'selfReportedNote']) vm.runInContext(extractFunction(fullScript, n), ctx);
    const logs = [{ durationMins: 300 }, { durationMins: 90, source: 'discrepancy' }];
    check('the note shows 1.5h for that month and is empty when there is none', /incl\. 1\.5h self-reported/.test(vm.runInContext(`selfReportedNote(selfReportedMins(${J(logs)}))`, ctx)) && vm.runInContext(`selfReportedNote(selfReportedMins(${J([logs[0]])}))`, ctx) === '');
  }

  console.log('\n=== 8. C4: "days present" ignores days whose ONLY log is a discrepancy credit ===');
  {
    const rows = (...r) => r.map(([date, source], i) => ({ id: 'l' + i, userId: 'a1', durationMins: 60, date, ...(source ? { source } : {}) }));
    const ctxFor = (logs) => { const c = vm.createContext({ currentUser: { id: 'a1' }, timeLogs: logs, firstOfMonth: '2026-12-01' }); vm.runInContext(extractFunction(fullScript, 'countDistinctDates'), c); return c; };
    const stmt = (fnName) => { const body = extractFunction(fullScript, fnName); const i = body.indexOf('const myLogsThisMonth'); const end = 'countDistinctDates(myLogsThisMonth);'; return body.slice(i, body.indexOf(end, i) + end.length); };
    const data = rows(['2026-12-02'], ['2026-12-03', 'discrepancy'], ['2026-12-04', 'discrepancy'], ['2026-12-04'], ['2026-12-05', 'discrepancy'], ['2026-12-05', 'discrepancy']);
    for (const [label, fnName] of [['renderHrInfo', 'renderHrInfo'], ['Quick-ask "attendance" answer', 'buildQuickAskAnswer']]) {
      const c = ctxFor(data);
      vm.runInContext(stmt(fnName) + '\nglobalThis.__days = daysPresent;', c);
      check(label + ': counts 2 days (02 real, 04 credit+real); credit-only days 03 and 05 are NOT presence', c.__days === 2);
    }
    const c = ctxFor(rows(['2026-12-03', 'discrepancy']));
    vm.runInContext(stmt('renderHrInfo') + '\nglobalThis.__days = daysPresent;', c);
    check('a month whose only logs are credits shows 0 days present', c.__days === 0);
    const c3 = ctxFor(rows(['2026-12-03']));
    vm.runInContext(stmt('renderHrInfo') + '\nglobalThis.__days = daysPresent;', c3);
    check('a normal timer day still counts (1)', c3.__days === 1);
    check('exactly one exclusion in each display site', (extractFunction(fullScript, 'renderHrInfo').match(/l\.date >= firstOfMonth && l\.source !== 'discrepancy'\)/g) || []).length === 1 && (extractFunction(fullScript, 'buildQuickAskAnswer').match(/l\.date >= firstOfMonth && l\.source !== 'discrepancy'\)/g) || []).length === 1);
    check('the attendance ENGINE is untouched (still 0afdd7029d2a757d)', hash('runAttendanceAutoDeduction') === '0afdd7029d2a757d');
  }

  console.log('\n=== 9. Display functions changed on purpose (pinned at their V41 hashes) ===');
  {
    const CHANGED = {discCard: 'f293a04933de8b2d', renderTimeLog: 'c17fa738027708db', renderDashboard: '5d751e5818ecf948', renderHrInfo: 'af30bb17212c8adf', buildQuickAskAnswer: 'a994c393ea5f5a93', discTypeHelpHtml: 'cf95da2326cf52c6', discUpdateTypeHelp: '96f7a54e309f827f', discGuardDecision: '3c8754e811bc18f4', renderDiscrepancies: '2cebc3a3ba279b6d'};
    for (const [n, p] of Object.entries(CHANGED)) check(n + '() = V41 display version (pinned, intentional)', hash(n) === p);
    check('guard/help code never touches crediting: no discCommit / saveDiscrepancyDoc / batch / timeLogs collection',
      !/discCommit|saveDiscrepancyDoc|\.batch\(|collection\('timeLogs'\)/.test(['discGuardDecision', 'discTypeHelpHtml', 'discUpdateTypeHelp'].map((n) => extractFunction(fullScript, n)).join('\n')));
  }

  console.log('\n=== 10. Version + parse ===');
  {
    const v = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'version.json'), 'utf8')).version;
    const av = (fullScript.match(/const APP_VERSION = '([^']+)'/) || [])[1];
    check('version.json matches APP_VERSION', v === av && /^\d{4}-\d{2}-\d{2}\.\d+$/.test(v));
    check('inline script parses', (() => { try { new Function(fullScript); return true; } catch (e) { return false; } })());
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
})();
