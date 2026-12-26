import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkHistory, launchTrial, mode } from './mobile-trial.mjs';

const start = Date.parse('2026-12-26T16:00:00Z');
const end = Date.parse('2027-01-03T16:00:00Z');
const now = Date.parse('2026-12-27T01:10:00Z');
const env = {
  GITHUB_REPOSITORY: 'ShalliChan/EudicSyncToMaiMemo', GITHUB_REF: 'refs/heads/main',
  GITHUB_RUN_ATTEMPT: '1', GITHUB_RUN_ID: '32', GITHUB_SHA: 'a'.repeat(40), GITHUB_EVENT_NAME: 'schedule',
  TRIAL_DAY: '0', TRIAL_CHECK: 'success', MaiMemo__Token: 'mockMobile',
  MAIMEMO_NOTEPAD_ID: 'np-test', MaiMemo__DefaultNotepadId: 'np-test',
  Eudic__Authorization: 'mockSource', Eudic__DefaultBookId: 'mockBook'
};
const manual = { ...env, GITHUB_EVENT_NAME: 'workflow_dispatch' };
test('trial is limited to eight Beijing dates, this repo and first attempts on main', () => {
  assert.equal(mode(env, start - 1), 'normal');
  for (let i = 0; i < 8; i++) assert.equal(mode(env, start + i * 86400000), 'trial');
  assert.equal(mode(env, end - 1), 'trial');
  assert.equal(mode(env, end), 'normal');
  assert.equal(mode({ ...env, GITHUB_REPOSITORY: 'fork/project' }, now), 'normal');
  assert.throws(() => mode({ ...env, GITHUB_RUN_ATTEMPT: '2' }, now));
  assert.throws(() => mode({ ...env, GITHUB_REF: 'refs/heads/other' }, now));
  for (const TRIAL_INPUT of ['oauth','fixed']) assert.equal(mode({ ...manual, TRIAL_INPUT }, now), 'normal');
  assert.equal(mode({ ...manual, TRIAL_INPUT: 'mobile-preflight' }, now), 'preflight');
  assert.throws(() => mode({ ...manual, TRIAL_INPUT: 'mobile-preflight' }, end));
});

const current = { id:32, run_number:32, head_sha:env.GITHUB_SHA, head_branch:'main',
  run_attempt:1, event:'schedule', created_at:'2026-12-27T01:06:00Z' };
const check = { ...current, id:30, run_number:30, event:'workflow_dispatch', conclusion:'success',
  display_title:'Mobile token preflight', created_at:'2026-12-26T16:05:00Z' };
const previous = { ...current, id:31, run_number:31, conclusion:'success', created_at:'2026-12-26T01:06:00Z' };
const history = (runs, total = runs.length) => checkHistory({ ...env, TRIAL_RUNS_READ: 'sample' }, now, async (url, options) => {
  assert.ok(url.startsWith('https://api.github.com/repos/ShalliChan/EudicSyncToMaiMemo/actions/workflows/sync.yml/runs?branch=main&head_sha='));
  assert.equal(options.method, 'GET');
  assert.equal(options.redirect, 'error');
  return Response.json({ workflow_runs:runs, total_count:total });
});
test('a manual preflight must have passed on this revision, and subsequent failures disarm it', async () => {
  await history([current, check]);
  await history([current, previous, check]);
  for (const bad of [{conclusion:'failure'}, {head_sha:'b'.repeat(40)}, {head_branch:'other'},
                     {run_attempt:2}, {display_title:'Sync Words'}]) {
    await assert.rejects(history([current, { ...check, ...bad }]));
  }
  await assert.rejects(history([current]));
  await assert.rejects(history([current, { ...previous, conclusion:'failure' }, check]));
  await assert.rejects(history([current, { ...previous, created_at:current.created_at }, check]));
  await assert.rejects(history([current, check], 101));
  await assert.rejects(history([check]));
  await assert.rejects(checkHistory({ ...env, TRIAL_RUNS_READ:'sample' },now,async () => new Response(null,{status:403})));
});

test('trial never starts the sync process on manual, stale, failed or misconfigured runs', () => {
  let launches = 0;
  const rejectLaunch = () => { launches++; };
  for (const change of [manual, {TRIAL_CHECK:'failure'}, {TRIAL_CHECK:''}, {TRIAL_DAY:'1'},
    {TRIAL_RUNS_READ:'sample'}, {MAIMEMO_OIDC_CREDENTIALS:'sample'}, {MaiMemo__Token:''},
    {MaiMemo__Token:'x\ny'}, {MaiMemo__DefaultNotepadId:'np-other'}, {Eudic__Authorization:''}]) {
    assert.throws(() => launchTrial({ ...env, ...change },now,rejectLaunch));
  }
  assert.throws(() => launchTrial(env,end,rejectLaunch));
  assert.equal(launches,0);
});
test('only the existing one-shot program runs, and raw output never escapes', () => {
  const clean = { ...env };
  let calls = 0;
  const launch = (cmd,args,opts) => {
    calls++;
    assert.equal(cmd,'dotnet');
    assert.equal(args.at(-1),'--sync-once');
    assert.ok(!args.includes(clean.MaiMemo__Token));
    assert.ok(opts.env.MaiMemo__Token === clean.MaiMemo__Token);
    assert.equal(opts.env.MaiMemo__Provider,'OpenApi');
    assert.equal(opts.env.MAIMEMO_OIDC_CREDENTIALS,undefined);
    return {status:0,stdout:'安全增量写后校验通过 PRIVATE'};
  };
  assert.equal(launchTrial(clean,now,launch),'append_verified');
  assert.equal(calls,1);
  assert.equal(launchTrial(clean,now,()=>({status:0,stdout:'PRIVATE'})),'completed');
  assert.throws(() => launchTrial(clean,now,()=>({status:1,stdout:'PRIVATE'})),/^Error: sync_failed$/);
});
test('workflow keeps trial credentials separate and preflight cannot start either write path', () => {
  const yaml = readFileSync(new URL('../../.github/workflows/sync.yml',import.meta.url),'utf8');
  const trial = yaml.slice(yaml.indexOf('name: Mobile token read-only'),yaml.indexOf('name: Install pinned OAuth'));
  assert.equal((yaml.match(/secrets\.MAIMEMO_MOBILE_TRIAL_20261227/g) ?? []).length,2);
  assert.equal((trial.match(/secrets\.MAIMEMO_MOBILE_TRIAL_20261227/g) ?? []).length,2);
  assert.doesNotMatch(trial,/OIDC_CREDENTIALS|secrets\.MAIMEMO_TOKEN|--sync-once|continue-on-error/);
  assert.match(trial, /Invoke-MaiMemoContentAudit -MobilePreflight/);
  assert.ok(trial.includes("github.event_name == 'schedule' && steps.route.outputs.mode == 'trial' && steps.mobile_check.outcome == 'success'"));
  assert.ok(yaml.includes("name: Run Sync\n        if: steps.route.outputs.mode == 'normal'") ||
    yaml.includes("name: Run Sync\r\n        if: steps.route.outputs.mode == 'normal'"));
});
