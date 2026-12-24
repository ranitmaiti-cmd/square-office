// V39 fixture: timeLogs size guardrail uses ONE REST aggregate count instead of
// a 5,001-doc read, with the warn threshold raised to 15,000.
//
// Runs the REAL countTimeLogsAggregate() / checkTimeLogsCollectionSize() against
// a mock fetch + mock Firestore that records every read, so "never reads
// documents" is observed rather than assumed. Isolation uses pinned source
// hashes (durable after merge), computed from main at 2026-11-25.1.
//
// Run with: node test/fix-timelogs-size-check.test.js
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

const threshold = Number((fullScript.match(/const TIMELOGS_WARN_THRESHOLD = (\d+);/) || [])[1]);

function makeSandbox({ user = { isAdmin: true, name: 'Admin' }, response, throwFetch = false, prior = 'PRIOR' } = {}) {
  const log = { fetches: [], docReads: [], renders: 0, errors: 0 };
  const sb = {
    currentUser: user,
    firebaseConfig: { apiKey: 'KEY123', projectId: 'proj-x' },
    window: { _timeLogsBloatWarning: prior },
    TIMELOGS_WARN_THRESHOLD: threshold,
    console: { log() {}, error() { log.errors++; } },
    renderDashboard() { log.renders++; },
    fetch: async (url, opts) => {
      log.fetches.push({ url, opts });
      if (throwFetch) throw new Error('network down');
      return response;
    },
    // Any document read through the SDK is recorded -- there must be none.
    db: { collection(c) { return { limit() { log.docReads.push(c + '.limit'); return { get: async () => { log.docReads.push(c + '.get'); return { size: 0 }; } }; }, get: async () => { log.docReads.push(c + '.get'); return { size: 0 }; }, where() { log.docReads.push(c + '.where'); return { get: async () => ({ size: 0 }) }; } }; } },
  };
  vm.createContext(sb);
  sb.window = sb.window; // keep reference
  vm.runInContext(extractFunction(fullScript, 'countTimeLogsAggregate') + '\n' + extractFunction(fullScript, 'checkTimeLogsCollectionSize'), sb);
  return { sb, log };
}
const okResp = (n) => ({ ok: true, status: 200, json: async () => [{ result: { aggregateFields: { n: { integerValue: String(n) } } }, readTime: 'x' }] });
const run = (sb, expr) => vm.runInContext(expr, sb);

(async () => {
  console.log('=== 1. Threshold ===');
  check('threshold raised to 15,000', threshold === 15000);
  check('no 5,000 / 5,001 bounded-read logic left in the size check', !/limit\(TIMELOGS_WARN_THRESHOLD/.test(extractFunction(fullScript, 'checkTimeLogsCollectionSize')) && !/= 5000;/.test(fullScript.match(/const TIMELOGS_WARN_THRESHOLD[^\n]*/)[0]));

  console.log('\n=== 2. The request: one POST aggregation, COUNT over timeLogs only ===');
  {
    const { sb, log } = makeSandbox({ response: okResp(5005) });
    const n = await run(sb, 'countTimeLogsAggregate()');
    check('returns the exact count as a number (REST sends int64 as a string)', n === 5005);
    check('exactly one request made', log.fetches.length === 1);
    const f = log.fetches[0];
    check('POST to the Firestore REST runAggregationQuery endpoint of the configured project', f.opts.method === 'POST' && f.url.startsWith('https://firestore.googleapis.com/v1/projects/proj-x/databases/(default)/documents:runAggregationQuery?key=KEY123'));
    const body = JSON.parse(f.opts.body);
    check('body: collection timeLogs, a single count aggregation, no filters/limits',
      JSON.stringify(body.structuredAggregationQuery.structuredQuery) === JSON.stringify({ from: [{ collectionId: 'timeLogs' }] }) &&
      body.structuredAggregationQuery.aggregations.length === 1 && 'count' in body.structuredAggregationQuery.aggregations[0]);
    check('reads NO documents through the SDK', log.docReads.length === 0);
  }

  console.log('\n=== 3. Warn / no-warn around the 15,000 threshold ===');
  for (const [n, warn] of [[5005, false], [14999, false], [15000, false], [15001, true], [319000, true]]) {
    const { sb, log } = makeSandbox({ response: okResp(n) });
    await run(sb, 'checkTimeLogsCollectionSize()');
    const w = sb.window._timeLogsBloatWarning;
    check(`count ${n}: ${warn ? 'warning set with the exact count + dashboard refreshed' : 'no warning (state cleared)'}`,
      warn ? (w && w.count === n && w.atLeastThreshold === false && log.renders === 1) : (w === null && log.renders === 0));
    check(`count ${n}: zero document reads`, log.docReads.length === 0);
  }

  console.log('\n=== 4. Failure modes never cost document reads and never change the banner state ===');
  {
    const cases = [
      ['network error', { throwFetch: true }],
      ['HTTP 403', { response: { ok: false, status: 403, json: async () => ({}) } }],
      ['HTTP 500', { response: { ok: false, status: 500, json: async () => ({}) } }],
      ['empty array response', { response: { ok: true, status: 200, json: async () => [] } }],
      ['non-numeric count', { response: { ok: true, status: 200, json: async () => [{ result: { aggregateFields: { n: { integerValue: 'abc' } } } }] } }],
      ['malformed JSON body', { response: { ok: true, status: 200, json: async () => { throw new Error('bad json'); } } }],
    ];
    for (const [label, opts] of cases) {
      const { sb, log } = makeSandbox(opts);
      await run(sb, 'checkTimeLogsCollectionSize()');
      check(`${label}: no throw, error logged, previous warning state untouched, no doc reads, no fallback re-fetch`,
        sb.window._timeLogsBloatWarning === 'PRIOR' && log.errors === 1 && log.docReads.length === 0 && log.fetches.length <= 1 && log.renders === 0);
    }
  }

  console.log('\n=== 5. Admin-only ===');
  {
    const { sb, log } = makeSandbox({ user: { isAdmin: false, name: 'Member' }, response: okResp(99999) });
    await run(sb, 'checkTimeLogsCollectionSize()');
    check('non-admin: no request at all, state untouched', log.fetches.length === 0 && sb.window._timeLogsBloatWarning === 'PRIOR');
    const { sb: sb2, log: log2 } = makeSandbox({ user: null, response: okResp(99999) });
    await run(sb2, 'checkTimeLogsCollectionSize()');
    check('signed-out: no request', log2.fetches.length === 0);
  }

  console.log('\n=== 6. Wiring ===');
  {
    check('both login paths still call checkTimeLogsCollectionSize() for admins', (fullScript.match(/if \(user\.isAdmin\) setTimeout\(\(\) => checkTimeLogsCollectionSize\(\), 3000\);/g) || []).length === 2);
    check('banner renders an exact count when atLeastThreshold is false (existing renderDashboard branch)', /atLeastThreshold\s*\n?\s*\? `more than/.test(fullScript) && /window\._timeLogsBloatWarning\.count\.toLocaleString\(\)/.test(fullScript));
    check('firebaseConfig carries apiKey + projectId used by the request', /const firebaseConfig = \{[\s\S]*?apiKey:[\s\S]*?projectId:/.test(fullScript));
  }

  console.log('\n=== 7. Isolation (pinned hashes): pay / leave / attendance / time-log write + report code untouched ===');
  {
    const PINS = {
      runAttendanceAutoDeduction: '0afdd7029d2a757d', leaveBankStatus: '315d9aa70b61c63e', saveLeaveRequest: 'a247cf0906837b36',
      saveUser: '350bf8a456eba738', loadData: 'c6d2d9b007e1bcf3', renderApprovals: '93c19c8dc923005f', renderLeaves: '790b107ca86b7e6c',
      renderTeamLeaveBank: 'ad6068dfd80dd23f', saveTimeLog: 'ba7c5aa53a2cacab', upsertTimeLog: '102da40ec007d818', saveLog: '463b27f61aa2dd8c',
      saveData: 'f73f8f42dead231c', approveWfhRequest: '44df6c6f41a82c38', rejectWfhRequest: '7f05f828308654fb', cancelWfhRequest: 'a60a8ca0e4664672',
      saveWfhDoc: '7279e927735af728', requestWfh: '08d40a1709483ae4',
      // V40: renderStudioHealth deliberately changed (self-reported label); pin updated to the V40 hash.
      // V41: renderDashboard deliberately changed (self-reported note); pin updated.
      renderDashboard: '5d751e5818ecf948', renderStudioHealth: 'd8567a26d86aca70', renderIndividualInsight: '2da9c2b42b9243a4',
      loadAllTimeBudgetLogs: '7b634db9e19b9c28', dedupeSessionLogs: '0d6be086e0616b7e', runTimeReport: 'c63dff5849ff3c58',
    };
    for (const [n, h] of Object.entries(PINS)) check(`${n}() unchanged (pinned)`, crypto.createHash('sha256').update(extractFunction(fullScript, n)).digest('hex').slice(0, 16) === h);
  }

  console.log('\n=== 8. Version + parse ===');
  {
    const v = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'version.json'), 'utf8')).version;
    const av = (fullScript.match(/const APP_VERSION = '([^']+)'/) || [])[1];
    check('version.json matches APP_VERSION and is well-formed', v === av && /^\d{4}-\d{2}-\d{2}\.\d+$/.test(v));
    check('inline script parses', (() => { try { new Function(fullScript); return true; } catch (e) { return false; } })());
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
})();
