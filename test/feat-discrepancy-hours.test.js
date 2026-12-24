// V40 fixture: Discrepancy Log Version B -- approved Missed-log / Extra-time
// discrepancies credit hours into timeLogs.
//
// Runs the REAL functions (brace-extracted from index.html) in a vm against a
// mock Firestore that records every write/batch op and applies batches
// atomically. Claims proven:
//   * exactly-once credit with the deterministic id discrepancy-{id}
//     (re-approve, stale tab, concurrent approve, retry after failed commit => never a 2nd doc)
//   * reversal / reject / cancel remove exactly that doc
//   * gates: overlap, 12h day, window (weekend/holiday edge), 6h monthly cap
//   * Correction / Other write no hours; no auto-backfill of Version A approvals
//   * discrepancy hours are labeled in the reports
//   * leave / attendance / pay code is byte-for-byte unchanged (pinned hashes)
//
// Run with: node test/feat-discrepancy-hours.test.js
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
const hash = (n) => crypto.createHash('sha256').update(extractFunction(fullScript, n)).digest('hex').slice(0, 16);

const PURE = ['hhmm', 'toLocalDateStr', 'addDaysToDateStr', 'isClosedDayStr'];
const FUNCS = ['discTypeHelpHtml', 'discUpdateTypeHelp', 'discGuardDecision', 'discCreditLogId', 'discParseHoursToMins', 'discMinsToHHMM', 'discFmtMins', 'discNextWorkingDay', 'discWithinWindow', 'discEvaluateCredit',
  'discFetchDayLogs', 'discFetchMonthCredits', 'discBuildCreditLog', 'discCommit', 'discSyncMemory', 'saveDiscrepancyDoc', 'fetchDiscrepancyFresh',
  'raiseDiscrepancy', 'cancelDiscrepancy', 'reviewDiscrepancy', 'reverseDiscrepancy', 'discEsc', 'discCard', 'discFillApprovalInfo', 'refreshDiscrepanciesFromServer', 'discFillProjects', 'discUpdateRaiseBtn', 'renderDiscrepancies'];

function makeSandbox({ user, server = {}, tl = {}, memory = [], dom = null, failReads = false, failCommit = false, holidays = [], projects = [{ id: 'p1', name: 'Villa' }], docRef = null }) {
  const writes = [];
  const stores = { discrepancies: server, timeLogs: tl };
  const apply = (c, id, op, data) => { const st = stores[c]; if (!st) return; if (op === 'set') st[id] = { ...(st[id] || {}), ...data }; else delete st[id]; };
  const sb = {
    currentUser: user, discrepancies: memory, projectsData: projects, holidays, PHASES: ['Schematic Design', 'Final Design'],
    console: { log() {}, error() {} }, alert: () => {}, confirm: () => true, prompt: () => '',
    genId: () => 'g' + Math.random().toString(36).slice(2, 8),
    db: {
      batch() {
        const ops = [];
        return {
          set(ref, data) { ops.push({ c: ref.c, id: ref.id, op: 'set', data }); },
          delete(ref) { ops.push({ c: ref.c, id: ref.id, op: 'delete' }); },
          async commit() { await Promise.resolve(); if (failCommit) throw new Error('commit failed'); ops.forEach((o) => { writes.push({ c: o.c, id: o.id, op: o.op, batch: true }); apply(o.c, o.id, o.op, o.data); }); },
        };
      },
      collection(c) {
        const q = (filters) => ({
          where(f, op, v) { return q(filters.concat([[f, v]])); },
          async get() { if (failReads) throw new Error('offline'); const ids = Object.keys(stores[c] || {}).filter((k) => filters.every(([f, v]) => stores[c][k][f] === v)); return { forEach(cb) { ids.forEach((k) => cb({ id: k, data: () => stores[c][k] })); } }; },
        });
        return {
          c,
          doc(id) {
            if (id === undefined || id === null) throw new Error('doc(undefined)');
            return { c, id,
              async set(data) { writes.push({ c, id, op: 'set' }); apply(c, id, 'set', data); },
              async delete() { writes.push({ c, id, op: 'delete' }); apply(c, id, 'delete'); },
              async get() { if (failReads) throw new Error('offline'); await Promise.resolve(); const v = (stores[c] || {})[id]; return { exists: !!v, id, data: () => v }; } };
          },
          where(f, op, v) { return q([[f, v]]); },
          async get() { if (failReads) throw new Error('offline'); return { forEach(cb) { Object.keys(stores[c] || {}).forEach((k) => cb({ id: k, data: () => stores[c][k] })); } }; },
        };
      },
    },
    document: dom,
  };
  vm.createContext(sb);
  for (const n of ['DISC_TYPES', 'DISC_CREDIT_TYPES', 'DISC_MAX_DAY_MINS', 'DISC_MONTHLY_CAP_MINS']) vm.runInContext(fullScript.match(new RegExp('^const ' + n + ' = [^\\n]*;', 'm'))[0], sb);
  vm.runInContext('let discrepancies = globalThis.discrepancies; let currentUser = globalThis.currentUser; let projectsData = globalThis.projectsData; let holidays = globalThis.holidays;', sb);
  for (const n of PURE) vm.runInContext(extractFunction(fullScript, n), sb);
  for (const n of FUNCS) vm.runInContext(extractFunction(fullScript, n), sb);
  return { sb, writes, server, tl };
}
const run = (sb, expr) => vm.runInContext(expr, sb);
const J = JSON.stringify;

const ALICE = { id: 'a1', name: 'Alice', isAdmin: false };
const HR = { id: 'hr', name: 'HR Admin', isAdmin: true };
// Thu 2026-11-12, raised the same day (local time).
const raisedLocal = (y, m, d, h = 10) => new Date(y, m - 1, d, h, 0).toISOString();
const disc = (o) => ({ id: 'q1', userId: 'a1', userName: 'Alice', date: '2026-11-12', type: 'Missed log', project: 'Villa', projectId: 'p1', phase: 'Schematic Design', startTime: '09:00', hours: '2h',
  description: 'Site visit not logged', status: 'pending', raisedAt: raisedLocal(2026, 11, 12), reviewedBy: null, reviewedAt: null, reviewNote: '', ...o });
const log = (o) => ({ id: 'L' + Math.random().toString(36).slice(2, 7), userId: 'a1', date: '2026-11-12', startTime: '10:00', endTime: '12:00', durationMins: 120, projectId: 'p1', projectName: 'Villa', phase: 'Final Design', productive: true, ...o });
const credits = (tl) => Object.values(tl).filter((l) => l.source === 'discrepancy');
const sumMins = (tl) => Object.values(tl).reduce((s, l) => s + (l.durationMins || 0), 0);
const approve = (sb, id, opts) => run(sb, `reviewDiscrepancy(${J(id)}, 'approved', '', ${J(opts || {})})`);

(async () => {
  console.log('=== 1. Hours parsing + deterministic id helper ===');
  {
    const t = makeSandbox({ user: HR });
    const P = (x) => run(t.sb, `discParseHoursToMins(${J(x)})`);
    check('"2"=120  "2h"=120  "1.5"=90  "90m"=90  "1h30"=90  "1h 30m"=90  "1:30"=90  "0.5h"=30',
      [P('2'), P('2h'), P('1.5'), P('90m'), P('1h30'), P('1h 30m'), P('1:30'), P('0.5h')].join() === '120,120,90,90,90,90,90,30');
    check('"", "abc", "0", "-2", "2 hours maybe", "1:75", null are unreadable (null, never guessed)', ['', 'abc', '0', '-2', '2 hours maybe', '1:75', null].every((x) => P(x) === null));
    check('discCreditLogId("q1") === "discrepancy-q1"', run(t.sb, `discCreditLogId('q1')`) === 'discrepancy-q1');
    check('discCreditLogId throws for undefined / null / "" / "undefined" / "null" / number (the doc(undefined) footgun)',
      ['undefined', 'null', '""', '"undefined"', '"null"', '5'].every((a) => { try { run(t.sb, `discCreditLogId(${a})`); return false; } catch (e) { return /invalid/.test(e.message); } }));
  }

  console.log('\n=== 2. Raise: credit types need hours / start time / project; notes-only types do not ===');
  {
    const base = { date: '2026-11-12', type: 'Missed log', project: 'Villa', projectId: 'p1', phase: 'Final Design', startTime: '09:00', hours: '2h', description: 'x' };
    const tryRaise = async (o) => { const t = makeSandbox({ user: ALICE }); const r = await run(t.sb, `raiseDiscrepancy(${J({ ...base, ...o })})`); return { r, t }; };
    let x = await tryRaise({});
    check('valid Missed log -> ok; stores projectId, phase, startTime, hours', x.r.ok && x.r.doc.projectId === 'p1' && x.r.doc.phase === 'Final Design' && x.r.doc.startTime === '09:00' && x.r.doc.hours === '2h');
    check('raise writes exactly one doc to discrepancies and nothing to timeLogs', x.t.writes.length === 1 && x.t.writes[0].c === 'discrepancies' && Object.keys(x.t.tl).length === 0);
    for (const [label, o] of [['unreadable hours', { hours: 'a lot' }], ['hours over 12h', { hours: '13' }], ['no start time', { startTime: '' }], ['project N/A', { project: 'N/A', projectId: '' }], ['runs past midnight', { startTime: '23:00', hours: '2h' }]]) {
      for (const ty of ['Missed log', 'Extra time']) {
        x = await tryRaise({ ...o, type: ty });
        check(`${ty}: ${label} -> refused, nothing written`, !x.r.ok && x.t.writes.length === 0);
      }
    }
    for (const ty of ['Correction', 'Other']) {
      x = await tryRaise({ type: ty, hours: '', startTime: '', project: 'N/A', projectId: '' });
      check(`${ty}: no hours / start / project needed -> accepted`, x.r.ok);
    }
  }

  console.log('\n=== 3. Approve credits EXACTLY the claimed hours ONCE, with the deterministic id ===');
  for (const ty of ['Missed log', 'Extra time']) {
    const existing = log({ id: 'E1', startTime: '11:00', endTime: '19:00', durationMins: 480 });
    const t = makeSandbox({ user: HR, server: { q1: disc({ type: ty }) }, tl: { E1: existing }, memory: [disc({ type: ty })] });
    const beforeMins = sumMins(t.tl);
    const r = await approve(t.sb, 'q1');
    const c = t.tl['discrepancy-q1'];
    check(`${ty}: approve ok -> status approved, creditStatus credited, creditLogId set`, r.ok && t.server.q1.status === 'approved' && t.server.q1.creditStatus === 'credited' && t.server.q1.creditLogId === 'discrepancy-q1' && t.server.q1.creditedMins === 120);
    check(`${ty}: ONE new timeLogs doc, id "discrepancy-q1", source "discrepancy"`, !!c && c.id === 'discrepancy-q1' && c.source === 'discrepancy' && c.discrepancyId === 'q1' && Object.keys(t.tl).length === 2 && credits(t.tl).length === 1);
    check(`${ty}: adds exactly 120 minutes (8h -> 10h) and no other doc changed`, sumMins(t.tl) === beforeMins + 120 && t.tl.E1.durationMins === 480 && J(t.tl.E1) === J(existing));
    check(`${ty}: log shape: user, date, 09:00-11:00, project, phase, productive:true, self-reported desc`, c.userId === 'a1' && c.date === '2026-11-12' && c.startTime === '09:00' && c.endTime === '11:00' && c.durationMins === 120 && c.projectId === 'p1' && c.projectName === 'Villa' && c.phase === 'Schematic Design' && c.productive === true && /^Self-reported \(discrepancy\)/.test(c.desc) && c.creditedBy === 'HR Admin');
    check(`${ty}: ONE atomic batch (status + log together), nothing else written`, t.writes.length === 2 && t.writes.every((w) => w.batch) && t.writes.some((w) => w.c === 'discrepancies' && w.id === 'q1') && t.writes.some((w) => w.c === 'timeLogs' && w.id === 'discrepancy-q1' && w.op === 'set'));
  }

  console.log('\n=== 4. Re-approve / stale tab / concurrent / retry never create a second doc ===');
  {
    let t = makeSandbox({ user: HR, server: { q1: disc() }, memory: [disc()] });
    await approve(t.sb, 'q1');
    const r2 = await approve(t.sb, 'q1');
    check('re-approve of an approved item is refused and writes nothing more', !r2.ok && t.writes.length === 2 && credits(t.tl).length === 1);

    // Stale tab: tab B still shows it pending; A approved first. B's click re-reads the server.
    const server = { q1: disc() }, tl = {};
    const A = makeSandbox({ user: HR, server, tl, memory: [disc()] });
    const B = makeSandbox({ user: HR, server, tl, memory: [disc()] });
    await approve(A.sb, 'q1');
    const rb = await approve(B.sb, 'q1');
    check('stale tab: second tab refused (server says approved); exactly one credit', !rb.ok && B.writes.length === 0 && credits(tl).length === 1 && Object.keys(tl).length === 1);

    // True race: both tabs read "pending" before either commits.
    const server2 = { q1: disc() }, tl2 = {};
    const C = makeSandbox({ user: HR, server: server2, tl: tl2, memory: [disc()] });
    const D = makeSandbox({ user: HR, server: server2, tl: tl2, memory: [disc()] });
    await Promise.all([approve(C.sb, 'q1'), approve(D.sb, 'q1')]);
    check('simultaneous approve from two tabs -> still exactly ONE timeLogs doc, id discrepancy-q1, 120 min', Object.keys(tl2).length === 1 && tl2['discrepancy-q1'] && tl2['discrepancy-q1'].durationMins === 120);

    // Retry after a failed commit.
    const server3 = { q1: disc() }, tl3 = {};
    const F = makeSandbox({ user: HR, server: server3, tl: tl3, memory: [disc()], failCommit: true });
    const rf = await approve(F.sb, 'q1');
    check('failed commit -> not ok, status still pending, NO half-written credit (atomic)', !rf.ok && server3.q1.status === 'pending' && Object.keys(tl3).length === 0);
    const G = makeSandbox({ user: HR, server: server3, tl: tl3, memory: [disc()] });
    await approve(G.sb, 'q1');
    await approve(G.sb, 'q1');
    check('retry succeeds -> exactly one credit, and a further retry adds nothing', credits(tl3).length === 1 && Object.keys(tl3).length === 1);

    // Re-running the same commit directly is update-in-place.
    const H = makeSandbox({ user: HR, server: { q1: disc() }, tl: {}, memory: [] });
    const ev = run(H.sb, `discEvaluateCredit(${J(disc())}, [], [], [], ${J([{ id: 'p1', name: 'Villa' }])})`);
    await run(H.sb, `(async()=>{ const d=${J(disc())}; const l=discBuildCreditLog(d, ${J(ev)}, 'HR', []); await discCommit(d, l, false); await discCommit(d, l, false); })()`);
    check('discCommit twice with the same log -> the same single doc', Object.keys(H.tl).length === 1 && H.writes.filter((w) => w.c === 'timeLogs').every((w) => w.id === 'discrepancy-q1'));

    // A missing id must never reach a write (doc(undefined) footgun).
    const I = makeSandbox({ user: HR, server: {}, tl: {}, memory: [] });
    const ri = await run(I.sb, `discCommit({ status: 'approved' }, { durationMins: 5 }, false)`);
    check('commit with no discrepancy id -> refused, zero writes', !ri.ok && I.writes.length === 0 && Object.keys(I.tl).length === 0);
    const codeAll = FUNCS.map((n) => extractFunction(fullScript, n)).join('\n').replace(/\/\/.*$/gm, '');
    check('every timeLogs .doc( in discrepancy code takes discCreditLogId(...)  (no raw/undefined ids possible)', [...codeAll.matchAll(/collection\('timeLogs'\)\.doc\(([^)]*\)?)\)/g)].every((m) => /discCreditLogId\(/.test(m[1])) && /collection\('timeLogs'\)\.doc\(/.test(codeAll));
  }

  console.log('\n=== 5. Reversal / reject / cancel remove exactly that doc ===');
  {
    const existing = log({ id: 'E1', startTime: '12:00', endTime: '14:00' });
    const t = makeSandbox({ user: HR, server: { q1: disc() }, tl: { E1: existing }, memory: [disc()] });
    const base = sumMins(t.tl);
    await approve(t.sb, 'q1');
    check('precondition: credited (+120)', sumMins(t.tl) === base + 120);
    t.writes.length = 0;
    const r = await run(t.sb, `reverseDiscrepancy('q1', 'entered twice')`);
    check('reverse ok -> status rejected, creditStatus reversed, reason recorded', r.ok && t.server.q1.status === 'rejected' && t.server.q1.creditStatus === 'reversed' && /Reversed: entered twice/.test(t.server.q1.reviewNote));
    check('reversal removed exactly the credited hours (back to baseline), other logs untouched', sumMins(t.tl) === base && !t.tl['discrepancy-q1'] && J(t.tl.E1) === J(existing) && credits(t.tl).length === 0);
    check('reversal = one atomic batch: set discrepancy + delete ONLY discrepancy-q1', t.writes.length === 2 && t.writes.every((w) => w.batch) && t.writes.filter((w) => w.op === 'delete').length === 1 && t.writes.find((w) => w.op === 'delete').id === 'discrepancy-q1');
    const r2 = await run(t.sb, `reverseDiscrepancy('q1', 'again')`);
    check('reversing twice is refused (no longer approved)', !r2.ok);

    const na = makeSandbox({ user: ALICE, server: { q1: disc({ status: 'approved', creditStatus: 'credited' }) }, tl: { 'discrepancy-q1': { id: 'discrepancy-q1', source: 'discrepancy', durationMins: 120 } }, memory: [] });
    const rn = await run(na.sb, `reverseDiscrepancy('q1', 'x')`);
    check('a non-admin cannot reverse (and the credit stays)', !rn.ok && !!na.tl['discrepancy-q1'] && na.writes.length === 0);

    const pend = makeSandbox({ user: HR, server: { q1: disc() }, tl: {}, memory: [] });
    check('a pending item cannot be "reversed"', !(await run(pend.sb, `reverseDiscrepancy('q1','x')`)).ok);

    const va = makeSandbox({ user: HR, server: { q1: disc({ status: 'approved' }) }, tl: {}, memory: [] });
    const rv = await run(va.sb, `reverseDiscrepancy('q1','x')`);
    check('a Version A approval (no credit) is not reversible and nothing is written', !rv.ok && va.writes.length === 0 && va.server.q1.status === 'approved');

    // Stale-tab race: credit exists although this tab still reads "pending" -> reject must clear it.
    const rj = makeSandbox({ user: HR, server: { q1: disc() }, tl: { 'discrepancy-q1': { id: 'discrepancy-q1', source: 'discrepancy', durationMins: 120 }, E1: existing }, memory: [] });
    await run(rj.sb, `reviewDiscrepancy('q1','rejected','no')`);
    check('reject deletes the credit id in the same commit (no phantom hours if an approval raced it)', !rj.tl['discrepancy-q1'] && !!rj.tl.E1 && rj.server.q1.status === 'rejected');
    const cn = makeSandbox({ user: ALICE, server: { q1: disc() }, tl: { 'discrepancy-q1': { id: 'discrepancy-q1', source: 'discrepancy', durationMins: 120 } }, memory: [] });
    await run(cn.sb, `cancelDiscrepancy('q1')`);
    check('cancel deletes the credit id likewise', !cn.tl['discrepancy-q1'] && cn.server.q1.status === 'cancelled');
  }

  console.log('\n=== 6. Gate 1: overlap and the 12h day (hard block, no override) ===');
  {
    const cases = [
      ['overlapping an existing 10:00-12:00 entry (09:00 +2h reaches 11:00)', [log({ id: 'E', startTime: '10:00', endTime: '12:00', durationMins: 120 })], disc(), true],
      ['inside an existing entry', [log({ id: 'E', startTime: '08:00', endTime: '13:00', durationMins: 300 })], disc(), true],
      ['covering an existing entry', [log({ id: 'E', startTime: '09:30', endTime: '10:00', durationMins: 30 })], disc(), true],
      ['starts exactly when another ends (09:00-... after 07:00-09:00) -> adjacent, allowed', [log({ id: 'E', startTime: '07:00', endTime: '09:00', durationMins: 120 })], disc(), false],
      ['ends exactly when another starts (09:00-11:00 before 11:00-12:00) -> allowed', [log({ id: 'E', startTime: '11:00', endTime: '12:00', durationMins: 60 })], disc(), false],
      ['another day\'s entry at the same clock time is irrelevant', [log({ id: 'E', date: '2026-11-11', startTime: '09:00', endTime: '11:00', durationMins: 120 })], disc(), false],
      ['another person\'s entry at the same clock time is irrelevant', [log({ id: 'E', userId: 'zz', startTime: '09:00', endTime: '11:00', durationMins: 120 })], disc(), false],
    ];
    for (const [label, logs, d, blocked] of cases) {
      const tl = Object.fromEntries(logs.map((l) => [l.id, l]));
      const t = makeSandbox({ user: HR, server: { q1: d }, tl, memory: [] });
      const r = await approve(t.sb, 'q1');
      if (blocked) check(`overlap: ${label} -> BLOCKED, nothing written`, !r.ok && r.blocked === true && t.writes.length === 0 && t.server.q1.status === 'pending' && credits(t.tl).length === 0);
      else check(`overlap: ${label} -> credited`, r.ok && credits(t.tl).length === 1);
    }
    // Override can NOT lift a hard block.
    let t = makeSandbox({ user: HR, server: { q1: disc() }, tl: { E: log({ id: 'E', startTime: '10:00', endTime: '12:00' }) }, memory: [] });
    let r = await approve(t.sb, 'q1', { override: true });
    check('override flag does NOT bypass an overlap block', !r.ok && r.blocked && t.writes.length === 0);
    // ...but the admin can approve the record without hours (explicit, labelled).
    r = await approve(t.sb, 'q1', { withoutHours: true });
    check('"approve without hours" -> approved, creditStatus not-credited, NO timeLogs write', r.ok && t.server.q1.status === 'approved' && t.server.q1.creditStatus === 'not-credited' && t.writes.every((w) => w.c === 'discrepancies') && credits(t.tl).length === 0);

    // 12h day: existing 10h on the clock (07:00-17:00) + 3h at 18:00 = 13h.
    const ten = log({ id: 'T', startTime: '07:00', endTime: '17:00', durationMins: 600 });
    t = makeSandbox({ user: HR, server: { q1: disc({ startTime: '18:00', hours: '3h' }) }, tl: { T: ten }, memory: [] });
    r = await approve(t.sb, 'q1');
    check('10h logged + 3h = 13h -> BLOCKED (>12h), nothing written', !r.ok && r.blocked && /12h/.test(r.reasons.join(' ')) && t.writes.length === 0);
    t = makeSandbox({ user: HR, server: { q1: disc({ startTime: '18:00', hours: '2h' }) }, tl: { T: ten }, memory: [] });
    r = await approve(t.sb, 'q1');
    check('10h logged + 2h = exactly 12h -> allowed', r.ok && credits(t.tl).length === 1);
    // entries with NO clock times still count toward the day total.
    const blank = log({ id: 'B', startTime: '', endTime: '', durationMins: 660 });
    t = makeSandbox({ user: HR, server: { q1: disc({ hours: '2h' }) }, tl: { B: blank }, memory: [] });
    r = await approve(t.sb, 'q1');
    check('11h logged without clock times + 2h -> BLOCKED (still counts toward the day)', !r.ok && r.blocked && t.writes.length === 0);
    t = makeSandbox({ user: HR, server: { q1: disc({ hours: '1h' }) }, tl: { B: blank }, memory: [] });
    check('11h (no clock times) + 1h = 12h -> allowed', (await approve(t.sb, 'q1')).ok);
    // the day total reads the SERVER, not memory: a log that only exists on the server still counts.
    t = makeSandbox({ user: HR, server: { q1: disc({ hours: '2h' }) }, tl: { B: blank }, memory: [] });
    t.sb.timeLogs = [];
    check('server-only logs are counted even when the in-memory timeLogs array is empty/stale', !(await approve(t.sb, 'q1')).ok);
    // Own credit never counts against itself.
    const own = { id: 'discrepancy-q1', source: 'discrepancy', userId: 'a1', date: '2026-11-12', startTime: '09:00', endTime: '11:00', durationMins: 120 };
    const ev = run(makeSandbox({ user: HR }).sb, `discEvaluateCredit(${J(disc())}, ${J([own])}, ${J([own])}, [], ${J([{ id: 'p1', name: 'Villa' }])})`);
    check('re-evaluating with its own credit present: no overlap, no double-counted day or month', ev.hardBlocks.length === 0 && ev.escalations.length === 0 && ev.existingMins === 0 && ev.monthMins === 0);
    // unreadable server -> never a silent approve.
    t = makeSandbox({ user: HR, server: { q1: disc() }, tl: {}, memory: [], failReads: true });
    r = await approve(t.sb, 'q1');
    check('server unreachable -> refused, nothing written', !r.ok && t.writes.length === 0);
    // Old (Version A) pending docs lack startTime/projectId.
    t = makeSandbox({ user: HR, server: { q1: disc({ startTime: undefined, projectId: undefined }) }, tl: {}, memory: [] });
    r = await approve(t.sb, 'q1');
    check('a legacy pending doc with no start time -> cannot be credited (blocked), admin can still approve without hours', !r.ok && r.blocked && (await approve(t.sb, 'q1', { withoutHours: true })).ok && credits(t.tl).length === 0);
    t = makeSandbox({ user: HR, server: { q1: disc({ hours: 'about 2' }) }, tl: {}, memory: [] });
    check('unreadable hours text -> blocked', (await approve(t.sb, 'q1')).blocked === true);
    t = makeSandbox({ user: HR, server: { q1: disc({ projectId: '', project: 'Gone' }) }, tl: {}, memory: [] });
    check('project that cannot be identified -> blocked', (await approve(t.sb, 'q1')).blocked === true);
    t = makeSandbox({ user: HR, server: { q1: disc({ projectId: '', project: 'Dup' }) }, tl: {}, memory: [], projects: [{ id: 'a', name: 'Dup' }, { id: 'b', name: 'Dup' }] });
    check('ambiguous project name (two matches) -> blocked, never guessed', (await approve(t.sb, 'q1')).blocked === true);
    t = makeSandbox({ user: HR, server: { q1: disc({ projectId: '', project: 'Villa' }) }, tl: {}, memory: [] });
    check('legacy doc with a unique project NAME resolves to its id and credits', (await approve(t.sb, 'q1')).ok && credits(t.tl)[0].projectId === 'p1');
  }

  console.log('\n=== 7. Gate 2: the window (same day or next working day; weekends / holidays skipped) ===');
  {
    const W = (date, y, m, dd, holidays) => {
      const t = makeSandbox({ user: HR, holidays: holidays || [] });
      return run(t.sb, `discWithinWindow(${J({ date, raisedAt: raisedLocal(y, m, dd) })}, ${J(holidays || [])})`);
    };
    check('raised the same day (Thu 12 Nov) -> inside', W('2026-11-12', 2026, 11, 12));
    check('raised the next working day (Fri 13 Nov) -> inside', W('2026-11-12', 2026, 11, 13));
    check('raised two working days later (Mon 16 Nov for Thu 12) -> outside', !W('2026-11-12', 2026, 11, 16));
    check('Fri 13 Nov (2nd Saturday 14th and Sunday 15th are closed) raised Mon 16 -> inside (weekend skipped)', W('2026-11-13', 2026, 11, 16));
    check('...raised Tue 17 -> outside', !W('2026-11-13', 2026, 11, 17));
    check('Fri 13 raised on the closed Saturday 14 -> inside (<= the next working day)', W('2026-11-13', 2026, 11, 14));
    check('Fri 20 Nov (3rd Saturday 21st is a WORKING Saturday) raised Sat 21 -> inside; Mon 23 -> outside', W('2026-11-20', 2026, 11, 21) && !W('2026-11-20', 2026, 11, 23));
    check('Fri 27 Nov (4th Saturday 28th + Sunday closed) raised Mon 30 -> inside', W('2026-11-27', 2026, 11, 30));
    const hol = [{ date: '2026-11-12' }];
    check('holiday skipped: Wed 11 Nov, holiday Thu 12 -> next working day is Fri 13: raised Fri 13 inside', W('2026-11-11', 2026, 11, 13, hol));
    check('...raised Mon 16 (after Fri 13) -> outside', !W('2026-11-11', 2026, 11, 16, hol));
    check('without that holiday, Thu 12 would be the next working day and Fri 13 is outside', !W('2026-11-11', 2026, 11, 13, []));
    check('raised BEFORE the date it claims -> outside', !W('2026-11-12', 2026, 11, 10));
    check('missing/invalid raisedAt -> outside (never auto-credited)', !run(makeSandbox({ user: HR }).sb, `discWithinWindow({date:'2026-11-12', raisedAt:'nope'}, [])`) && !run(makeSandbox({ user: HR }).sb, `discWithinWindow({date:'2026-11-12'}, [])`));

    // Approval behaviour: outside window -> NOT auto-credited; needs explicit override.
    const late = disc({ raisedAt: raisedLocal(2026, 11, 17) });
    let t = makeSandbox({ user: HR, server: { q1: late }, tl: {}, memory: [] });
    let r = await approve(t.sb, 'q1');
    check('outside window -> needsOverride, NOTHING written, still pending', !r.ok && r.needsOverride === true && t.writes.length === 0 && t.server.q1.status === 'pending' && /window/i.test(r.reasons[0]));
    r = await approve(t.sb, 'q1', { override: true });
    check('explicit override -> credited once, override reason recorded on both docs', r.ok && credits(t.tl).length === 1 && t.server.q1.overrideReasons.length === 1 && t.tl['discrepancy-q1'].overrideReasons.length === 1);
  }

  console.log('\n=== 8. Gate 3: 6h monthly cap on credited discrepancy hours ===');
  {
    const prior = (id, date, mins, userId) => ({ id, source: 'discrepancy', userId: userId || 'a1', date, durationMins: mins, startTime: '', endTime: '' });
    const base = { P1: prior('P1', '2026-11-03', 180), P2: prior('P2', '2026-11-05', 120) }; // 5h in November
    let t = makeSandbox({ user: HR, server: { q1: disc({ hours: '1h', startTime: '09:00' }) }, tl: { ...base }, memory: [] });
    let r = await approve(t.sb, 'q1');
    check('5h already credited + 1h = exactly 6h -> allowed', r.ok && credits(t.tl).length === 3);
    t = makeSandbox({ user: HR, server: { q1: disc({ hours: '1h30' }) }, tl: { ...base }, memory: [] });
    r = await approve(t.sb, 'q1');
    check('5h + 1.5h = 6.5h -> NOT auto-credited, needsOverride, nothing written', !r.ok && r.needsOverride && /cap/i.test(r.reasons[0]) && t.writes.length === 0 && credits(t.tl).length === 2);
    r = await approve(t.sb, 'q1', { override: true });
    check('override credits it and records the reason', r.ok && credits(t.tl).length === 3 && t.server.q1.overrideReasons.length === 1);
    t = makeSandbox({ user: HR, server: { q1: disc({ hours: '1h30' }) }, tl: { O: prior('O', '2026-10-30', 300), X: prior('X', '2026-11-04', 300, 'other') }, memory: [] });
    check("other months' and other people's credited hours are NOT counted", (await approve(t.sb, 'q1')).ok);
    t = makeSandbox({ user: HR, server: { q1: disc({ hours: '2h' }) }, tl: { N: { id: 'N', userId: 'a1', date: '2026-11-06', durationMins: 600, startTime: '', endTime: '' } }, memory: [] });
    check('ordinary timer-logged hours do NOT count toward the cap (only source:discrepancy)', (await approve(t.sb, 'q1')).needsOverride !== true);
    t = makeSandbox({ user: HR, server: { q1: disc({ hours: '7h' }) }, tl: {}, memory: [] });
    r = await approve(t.sb, 'q1');
    check('a single 7h claim exceeds the monthly cap on its own -> needs override', !r.ok && r.needsOverride);
    // Reversal frees the cap again.
    t = makeSandbox({ user: HR, server: { q1: disc({ hours: '1h' }), q2: disc({ id: 'q2', hours: '1h', startTime: '14:00' }) }, tl: { ...base }, memory: [] });
    await approve(t.sb, 'q1');
    check('after q1 (6h total) q2 needs an override', (await approve(t.sb, 'q2')).needsOverride === true);
    await run(t.sb, `reverseDiscrepancy('q1','undo')`);
    check('after reversing q1 the cap is free again and q2 credits without override', (await approve(t.sb, 'q2')).ok);
    // Both an escalation and a hard block -> hard block wins (no override path).
    t = makeSandbox({ user: HR, server: { q1: disc({ raisedAt: raisedLocal(2026, 11, 20) }) }, tl: { E: log({ id: 'E', startTime: '10:00', endTime: '12:00' }) }, memory: [] });
    r = await approve(t.sb, 'q1', { override: true });
    check('late AND overlapping -> hard block still wins over override', !r.ok && r.blocked && t.writes.length === 0);
  }

  console.log('\n=== 9. Correction / Other write no hours; Version A approvals are not back-filled ===');
  for (const ty of ['Correction', 'Other']) {
    const t = makeSandbox({ user: HR, server: { q1: disc({ type: ty }) }, tl: {}, memory: [] });
    const r = await approve(t.sb, 'q1');
    check(`${ty}: approve ok, creditStatus notes-only, ZERO timeLogs writes, no timeLogs doc`, r.ok && t.server.q1.creditStatus === 'notes-only' && t.writes.every((w) => w.c === 'discrepancies') && Object.keys(t.tl).length === 0);
  }
  {
    const old = { v1: disc({ id: 'v1', status: 'approved', reviewedBy: 'HR', reviewedAt: '2026-11-13T00:00:00Z' }), v2: disc({ id: 'v2', type: 'Extra time', status: 'approved' }), v3: disc({ id: 'v3', status: 'rejected' }) };
    const dom = { getElementById: (id) => ({ id, style: {}, innerHTML: '', value: '', disabled: false, querySelectorAll: () => [] }) };
    const t = makeSandbox({ user: HR, server: old, tl: {}, memory: [], dom });
    await run(t.sb, 'renderDiscrepancies()');
    check('loading the page with Version A approvals writes nothing and credits nothing (no backfill)', t.writes.length === 0 && Object.keys(t.tl).length === 0);
    const codeAll = [...FUNCS, 'discHandleReview', 'discHandleCancel', 'discHandleReverse'].map((n) => extractFunction(fullScript, n)).join('\n').replace(/\/\/.*$/gm, '');
    check('no code path scans/loops existing discrepancies to credit them (credit happens only inside reviewDiscrepancy)', (codeAll.match(/discBuildCreditLog\(/g) || []).length === 2 /* definition + the one call */ && /discBuildCreditLog\([^)]*\)/.test(extractFunction(fullScript, 'reviewDiscrepancy')));
  }

  console.log('\n=== 10. Informed approval card ===');
  {
    const els = {};
    const dom = { getElementById: (id) => els[id] || (els[id] = { id, style: {}, innerHTML: '', textContent: '', value: '', disabled: false, querySelectorAll: () => [] }) };
    const existing = log({ id: 'E1', startTime: '11:00', endTime: '19:00', durationMins: 480 });
    const t = makeSandbox({ user: HR, server: { q1: disc({ startTime: '18:00', hours: '2h' }) }, tl: { E1: existing }, memory: [disc({ startTime: '18:00', hours: '2h' })], dom });
    const card = run(t.sb, `discCard(${J(disc())}, {showReview:true, showCancel:false, showReverse:false})`);
    check('pending credit-type card has the info slot + Approve/Reject', /id="discInfo-q1"/.test(card) && /disc-approve/.test(card) && /disc-reject/.test(card));
    check('Correction card has no info slot', !/discInfo-/.test(run(t.sb, `discCard(${J(disc({ type: 'Correction' }))}, {showReview:true, showCancel:false, showReverse:false})`)));
    els['discInfo-q1'] = { id: 'discInfo-q1', innerHTML: '', textContent: '' };
    await run(t.sb, `discFillApprovalInfo(${J(disc({ startTime: '20:00', hours: '2h' }))})`);
    const info = els['discInfo-q1'].innerHTML;
    check('shows "2026-11-12: 8h already logged — this adds 2h → 10h"', /2026-11-12:<\/b> 8h already logged/.test(info) && /this adds 2h → 10h/.test(info));
    check('all-clear line when every gate passes', /All checks pass/.test(info));
    await run(t.sb, `discFillApprovalInfo(${J(disc({ startTime: '12:00', hours: '2h', raisedAt: raisedLocal(2026, 11, 20) }))})`);
    const info2 = els['discInfo-q1'].innerHTML;
    check('overlap shown as a block (⛔) and late as an override warning (⚠) before the approver clicks', /⛔/.test(info2) && /Overlaps/.test(info2) && /⚠/.test(info2) && !/All checks pass/.test(info2));
    const res = run(t.sb, `discCard(${J(disc({ status: 'approved', creditStatus: 'credited', creditedMins: 120, reviewedBy: 'HR Admin' }))}, {showReview:false, showCancel:false, showReverse:true})`);
    check('resolved credited card says hours were credited as self-reported and offers Reverse', /2h credited to the time log \(self-reported\)/.test(res) && /disc-reverse/.test(res));
    check('Version A approved card (no credit) offers no Reverse', !/disc-reverse/.test(run(t.sb, `discCard(${J(disc({ status: 'approved' }))}, {showReview:false, showCancel:false, showReverse:true})`)));
    check('a member never gets Approve/Reverse controls', !/disc-approve|disc-reverse/.test(run(t.sb, `discCard(${J(disc())}, {showReview:false, showCancel:true, showReverse:false})`)));
  }

  console.log('\n=== 11. Visibility: self-reported hours are labeled where hours are counted ===');
  {
    const ctx = { allTimeBudgetLogs: null, timeLogs: [], users: [{ id: 'a1', name: 'Alice' }], minsToHM: null };
    vm.createContext(ctx);
    for (const n of ['selfReportedMins', 'selfReportedNote', 'sumHoursByProjectPhase', 'projectSelfReportedMinsAllTime', 'phaseSelfReportedMinsAllTime', 'projectLoggedMinsAllTime', 'phaseLoggedMinsAllTime', 'gradeTimeLogConfidence', 'computeConfidenceBreakdown']) vm.runInContext(extractFunction(fullScript, n), ctx);
    const timer = { id: 't', userId: 'a1', projectId: 'p1', phase: 'Final Design', durationMins: 300, productive: true, date: '2026-11-12' };
    const credit = { id: 'discrepancy-q1', source: 'discrepancy', userId: 'a1', projectId: 'p1', phase: 'Final Design', durationMins: 120, productive: true, date: '2026-11-12', desc: 'Self-reported (discrepancy): x' };
    ctx.timeLogs = [timer, credit];
    check('selfReportedMins counts ONLY source:discrepancy', vm.runInContext(`selfReportedMins(timeLogs)`, ctx) === 120);
    check('selfReportedMins honours its filter', vm.runInContext(`selfReportedMins(timeLogs, l => l.userId === 'nobody')`, ctx) === 0);
    check('Studio Health phase sums count the credited hours (300+120)', vm.runInContext(`sumHoursByProjectPhase(timeLogs).p1['Final Design']`, ctx) === 420);
    check('...and the label figure for that same phase is the self-reported 120', vm.runInContext(`selfReportedMins(timeLogs, l => l.projectId === 'p1' && l.phase === 'Final Design')`, ctx) === 120);
    check('note renders "incl. 2.0h self-reported" and is empty when there is none', /incl\. 2\.0h self-reported/.test(vm.runInContext(`selfReportedNote(120)`, ctx)) && vm.runInContext(`selfReportedNote(0)`, ctx) === '');
    check('project totals: project and phase totals include it; their self-reported figures label it', vm.runInContext(`projectLoggedMinsAllTime('p1')`, ctx) === 420 && vm.runInContext(`projectSelfReportedMinsAllTime('p1')`, ctx) === 120 && vm.runInContext(`phaseSelfReportedMinsAllTime('p1','Final Design')`, ctx) === 120 && vm.runInContext(`phaseSelfReportedMinsAllTime('p1','Schematic Design')`, ctx) === 0);
    ctx.allTimeBudgetLogs = [credit];
    check('project-total labels read the all-time cache when loaded', vm.runInContext(`projectSelfReportedMinsAllTime('p1')`, ctx) === 120 && vm.runInContext(`projectLoggedMinsAllTime('p1')`, ctx) === 120);
    check('confidence grade: discrepancy log = "D" (never "A" = clean timer evidence); timer log stays "A"', vm.runInContext(`gradeTimeLogConfidence(${J(credit)})`, ctx) === 'D' && vm.runInContext(`gradeTimeLogConfidence(${J(timer)})`, ctx) === 'A');

    // Time Report detail: real buildTrDetail.
    const tbl = { innerHTML: '' };
    const c2 = { document: { getElementById: () => tbl }, users: [{ id: 'a1', name: 'Alice' }], fmtD: (x) => x, minsToHM: (m) => `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`, liveStatusFromHeartbeat: () => null, extractLastSeenMs: () => 0, selfReportedMins: null };
    vm.createContext(c2);
    vm.runInContext(extractFunction(fullScript, 'selfReportedMins'), c2);
    vm.runInContext(extractFunction(fullScript, 'buildTrDetail'), c2);
    vm.runInContext(`buildTrDetail(${J([{ ...timer, projectName: 'Villa', startTime: '', endTime: '' }, { ...credit, projectName: 'Villa', startTime: '09:00', endTime: '11:00' }])})`, c2);
    const rows = tbl.innerHTML.split('<tr').filter((r) => /Villa/.test(r));
    check('Time Report detail: ONLY the discrepancy row carries the SELF-REPORTED tag', rows.length === 2 && rows.filter((r) => /SELF-REPORTED/.test(r)).length === 1 && /SELF-REPORTED/.test(rows.find((r) => /09:00/.test(r))));
    check('Time Report: grand total includes it (7h 00m) and a separate "of which self-reported" 2h 00m line', /Grand Total[\s\S]*?7h 00m/.test(tbl.innerHTML) && /of which self-reported[\s\S]*?2h 00m/.test(tbl.innerHTML));
    vm.runInContext(`buildTrDetail(${J([{ ...timer, projectName: 'Villa' }])})`, c2);
    check('...and no such line/tag when nothing is self-reported', !/SELF-REPORTED|of which self-reported/.test(tbl.innerHTML));

    // The page renderers call the helpers with the right windows (source-level; they need live Firestore to run).
    const sh = extractFunction(fullScript, 'renderStudioHealth'), ii = extractFunction(fullScript, 'renderIndividualInsightBody'), er = extractFunction(fullScript, 'renderEmployeeReviewBody');
    check('Studio Health table row labels per project+phase', /selfReportedNote\(selfReportedMins\(logs, l => l\.projectId === proj\.id && l\.phase === phaseName\)\)/.test(sh));
    check('Individual Insight labels the SAME window as its workload figure', /selfReportedMins\(logs, l => l\.userId === shSelectedPersonId && l\.productive && l\.date >= wl\.currentWindow\.start && l\.date < wl\.currentWindow\.end\)/.test(ii) && /self-reported/.test(ii));
    check('Employee Review labels the SAME window as its workload figure (both branches)', /selfReportedMins\(logs, l => l\.userId === u\.id && l\.productive && l\.date >= facts\.workload\.currentWindow\.start/.test(er) && (er.match(/\$\{selfNote\}/g) || []).length === 2);
    check('Projects & Budget card + phase rows label project totals', /projectSelfReportedMinsAllTime\(proj\.id\)/.test(fullScript) && /phaseSelfReportedMinsAllTime\(proj\.id,ph\)/.test(fullScript));
  }

  console.log('\n=== 12. Isolation (pinned hashes): leave / attendance / pay code is byte-for-byte unchanged ===');
  {
    const UNCHANGED = {
      // runAttendanceAutoDeduction: INTENTIONAL V40 change (Check 3 ignores source:'discrepancy'); see fix-attendance-ignore-discrepancy.test.js.
      runAttendanceAutoDeduction: '0afdd7029d2a757d', leaveBankStatus: '315d9aa70b61c63e', saveLeaveRequest: 'a247cf0906837b36', saveUser: '350bf8a456eba738',
      loadData: 'c6d2d9b007e1bcf3', renderApprovals: '93c19c8dc923005f', renderLeaves: '790b107ca86b7e6c', renderTeamLeaveBank: 'ad6068dfd80dd23f',
      saveTimeLog: 'ba7c5aa53a2cacab', upsertTimeLog: '102da40ec007d818', saveLog: '463b27f61aa2dd8c', saveData: 'f73f8f42dead231c',
      approveWfhRequest: '44df6c6f41a82c38', rejectWfhRequest: '7f05f828308654fb', cancelWfhRequest: 'a60a8ca0e4664672', saveWfhDoc: '7279e927735af728', requestWfh: '08d40a1709483ae4',
      renderDashboard: '5d751e5818ecf948' /* V41 intentional */, renderIndividualInsight: '2da9c2b42b9243a4', renderEmployeeReview: 'c4b41735ae171800', computeProjectStats: '3361c55e5281e52b', computeWorkloadPattern: '07a870caba8a1990', loadAllTimeBudgetLogs: '7b634db9e19b9c28', dedupeSessionLogs: '0d6be086e0616b7e', runTimeReport: 'c63dff5849ff3c58',
    };
    for (const [n, h] of Object.entries(UNCHANGED)) check(`${n}() unchanged (pinned)`, hash(n) === h);
    // Deliberately changed by V40 (labels only) -- pinned at their NEW hashes so any further drift is caught.
    const CHANGED = { renderStudioHealth: 'd8567a26d86aca70', renderIndividualInsightBody: '3227f596daf176dc', renderEmployeeReviewBody: '068691411f3d639b', buildTrDetail: '79e36b96e9dadb8f', renderProjectsBudget: '959fb01842790c84', gradeTimeLogConfidence: 'afa47c2e2ae2bf1e' };
    for (const [n, h] of Object.entries(CHANGED)) check(`${n}() = V40 labeled version (pinned, intentional change)`, hash(n) === h);
    check('no timer / saveLog / leave / attendance / deduction identifier in any V40 discrepancy-credit function',
      !/saveLeaveRequest|leaveRequests|medLeft|casLeft|runAttendanceAutoDeduction|leaveBank|saveUser|saveData|autoSave|upsertTimeLog|saveTimeLog/.test(FUNCS.map((n) => extractFunction(fullScript, n)).join('\n').replace(/\/\/.*$/gm, '')));
  }

  console.log('\n=== 13. Version + parse ===');
  {
    const v = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'version.json'), 'utf8')).version;
    const av = (fullScript.match(/const APP_VERSION = '([^']+)'/) || [])[1];
    check('version.json matches APP_VERSION', v === av && /^\d{4}-\d{2}-\d{2}\.\d+$/.test(v));
    check('inline script parses', (() => { try { new Function(fullScript); return true; } catch (e) { return false; } })());
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
})();
