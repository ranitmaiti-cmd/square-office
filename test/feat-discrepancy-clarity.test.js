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
      renderDashboard: '6173f69dedb35653',
    };
    for (const [n, p] of Object.entries(UNCHANGED)) check(`${n}() unchanged (pinned)`, hash(n) === p);
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
})();
