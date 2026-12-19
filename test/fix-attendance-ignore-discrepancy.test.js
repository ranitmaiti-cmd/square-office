// V40 fixture: a credited Discrepancy-Log entry (timeLogs doc, source:'discrepancy')
// is productive hours, NOT presence. runAttendanceAutoDeduction()'s Check 3
// ("any timeLogs activity that day") must ignore it, so a small self-reported
// claim can never clear/suppress a legitimate absence flag.
//
// Executes the REAL extracted runAttendanceAutoDeduction() against a mock db.
// Everything else about the engine is proven unchanged by the pinned hash of the
// ENTIRE function minus this one line (see the last section).
//
// Run with: node test/fix-attendance-ignore-discrepancy.test.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const assert = require('assert');

const src = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8').split('\r\n').join('\n');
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

const runScanSrc = extractFunction(fullScript, 'runAttendanceAutoDeduction');
const fmtSrc = extractFunction(fullScript, 'fmt');
const is24SatSrc = extractFunction(fullScript, 'is24Sat');
const isHolidaySrc = fullScript.match(/function isHoliday\([^)]*\)\{[^}]*\}/)[0];
const isClosedDaySrc = fullScript.match(/function isClosedDay\([^)]*\)\{[^}]*\}/)[0];
const attendanceExcluded = fullScript.match(/const ATTENDANCE_EXCLUDED = \[[^\]]*\];/)[0];

const is2nd4thSat = (d) => d.getDay() === 6 && [2, 4].includes(Math.floor((d.getDate() - 1) / 7) + 1);
const isOpenDay = (d) => d.getDay() !== 0 && !is2nd4thSat(d);
const fmtLocal = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// Runs the real scan; returns the set of "userId|date" flagged.
async function scan({ users, timeLogs, leaveRequests = [] }) {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const yesterday = new Date(today); yesterday.setDate(yesterday.getDate() - 1);
  const rangeStart = new Date(today); rangeStart.setDate(rangeStart.getDate() - 7);
  const openDays = [];
  for (const d = new Date(rangeStart); d <= yesterday; d.setDate(d.getDate() + 1)) if (isOpenDay(d)) openDays.push(fmtLocal(d));
  const target = openDays[openDays.length - 1];
  const others = openDays.slice(0, -1);
  const lastCheck = new Date(rangeStart); lastCheck.setDate(lastCheck.getDate() - 1);
  const logs = timeLogs({ target, others });
  const flagged = [];
  let n = 0;
  const sandbox = {
    console: { log() {}, warn() {}, error() {} }, Date, Math, Object,
    currentUser: { name: 'Admin', isAdmin: true },
    users, leaveRequests, timeLogs: logs, holidays: [],
    genId: () => 'id' + (++n),
    saveUser: async () => { throw new Error('saveUser must never be called'); },
    showToast() {}, renderDashboard() {}, updateApprovalBadge() {},
    db: {
      collection(name) {
        if (name === 'companyData') return { doc: () => ({ async get() { return { data: () => ({ lastAttendanceCheck: fmtLocal(lastCheck) }) }; }, async update() {} }) };
        if (name === 'leaveRequests') return { doc: () => ({ async set(data) { flagged.push(data.userId + '|' + data.startDate); } }), async get() { return { forEach() {} }; } };
        throw new Error('unexpected collection ' + name);
      },
    },
  };
  vm.createContext(sandbox);
  for (const s of [fmtSrc, is24SatSrc, isHolidaySrc, isClosedDaySrc, attendanceExcluded, runScanSrc]) vm.runInContext(s, sandbox);
  await vm.runInContext('runAttendanceAutoDeduction()', sandbox);
  return { flagged, target };
}

(async () => {
  console.log('=== A credited discrepancy is NOT presence ===');
  const U = (id) => ({ id, name: 'Person ' + id, medLeft: 5, casLeft: 3 });
  const users = [U('none'), U('onlyCredit'), U('creditAndTimer'), U('onlyTimer'), U('manualSource'), U('twoCredits')];
  const base = (ids, others) => ids.flatMap((id) => others.map((ds) => ({ userId: id, date: ds, durationMins: 60 })));
  const { flagged, target } = await scan({
    users,
    timeLogs: ({ target, others }) => [
      // every person has ordinary activity on every OTHER open day, so only `target` can flag
      ...base(users.map((u) => u.id), others),
      // target day:
      { id: 'discrepancy-d1', userId: 'onlyCredit', date: target, durationMins: 120, source: 'discrepancy', productive: true },
      { id: 'discrepancy-d2', userId: 'creditAndTimer', date: target, durationMins: 120, source: 'discrepancy', productive: true },
      { id: 'real1', userId: 'creditAndTimer', date: target, durationMins: 45 },
      { id: 'real2', userId: 'onlyTimer', date: target, durationMins: 45 },
      { id: 'man1', userId: 'manualSource', date: target, durationMins: 30, source: 'manual' },
      { id: 'discrepancy-d3', userId: 'twoCredits', date: target, durationMins: 60, source: 'discrepancy' },
      { id: 'discrepancy-d4', userId: 'twoCredits', date: target, durationMins: 60, source: 'discrepancy' },
    ],
  });
  const has = (id) => flagged.includes(id + '|' + target);
  check('no activity at all -> flagged (unchanged baseline)', has('none'));
  check('ONLY a credited discrepancy that day -> STILL flagged (the fix)', has('onlyCredit'));
  check('several credited discrepancies and nothing else -> STILL flagged', has('twoCredits'));
  check('credited discrepancy + a real timer log -> NOT flagged (real activity still counts)', !has('creditAndTimer'));
  check('only a real timer log -> NOT flagged (unchanged)', !has('onlyTimer'));
  check('a log with another source tag ("manual") still counts as presence (only "discrepancy" is excluded)', !has('manualSource'));
  check('exactly 3 flags on the target day (none, onlyCredit, twoCredits) and nothing on other days', flagged.length === 3 && flagged.every((f) => f.endsWith('|' + target)));

  console.log('\n=== Other attendance checks unchanged ===');
  {
    const leaveUsers = [U('onLeave'), U('creditOnLeave')];
    const r = await scan({
      users: leaveUsers,
      timeLogs: ({ target }) => [{ id: 'discrepancy-x', userId: 'creditOnLeave', date: target, durationMins: 60, source: 'discrepancy' }],
      leaveRequests: [
        { id: 'l1', userId: 'onLeave', status: 'approved', startDate: '2000-01-01', endDate: '2999-12-31' },
        { id: 'l2', userId: 'creditOnLeave', status: 'approved', startDate: '2000-01-01', endDate: '2999-12-31' },
      ],
    });
    check('approved leave still suppresses a flag (Check 1 untouched), with or without a credit', r.flagged.length === 0);
  }

  console.log('\n=== The change is exactly ONE condition: the rest of the function is byte-identical to the pinned pre-V40 body ===');
  {
    const ORIGINAL_LINE = "const hasAnyActivity = timeLogs.some(l => l.userId === user.id && l.date === ds);";
    const NEW_LINE = "const hasAnyActivity = timeLogs.some(l => l.userId === user.id && l.date === ds && l.source !== 'discrepancy');";
    check('the new line is present exactly once', runScanSrc.split(NEW_LINE).length === 2);
    const reverted = runScanSrc.replace(NEW_LINE, ORIGINAL_LINE).split('\n').filter((l) => !/V40: self-reported/.test(l)).join('\n');
    const h = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);
    check('with that one condition (and its one comment line) reverted, the function hashes to the pre-V40 pin 94d98ae58a6423e8', h(reverted) === '94d98ae58a6423e8');
    check('runAttendanceAutoDeduction() current hash pinned (intentional V40 change)', h(runScanSrc) === '0afdd7029d2a757d');
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
})();
