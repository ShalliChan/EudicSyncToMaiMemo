import { spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { targetFromEnvironment } from './verify.mjs';

const repo = 'ShalliChan/EudicSyncToMaiMemo';
const start = Date.parse('2026-12-27T00:00:00+08:00');
const end = Date.parse('2027-01-04T00:00:00+08:00');
const day = time => Math.floor((time - start) / 86400000);

export function mode(env, now = Date.now()) {
  const manual = env.GITHUB_EVENT_NAME === 'workflow_dispatch';
  const check = manual && env.TRIAL_INPUT === 'mobile-preflight';
  if (!check && (manual || env.GITHUB_REPOSITORY !== repo || now < start || now >= end)) return 'normal';
  if (env.GITHUB_REPOSITORY !== repo || env.GITHUB_REF !== 'refs/heads/main' ||
      env.GITHUB_RUN_ATTEMPT !== '1' || now >= end) throw Error('trial_blocked');
  if (check) return 'preflight';
  if (env.GITHUB_EVENT_NAME !== 'schedule') throw Error('trial_blocked');
  return 'trial';
}

// A successful manual GET-only run on this exact revision arms scheduled writes.
// A failed scheduled run locks them again until a new successful preflight.
export async function checkHistory(env, now = Date.now(), request = fetch) {
  if (!env.TRIAL_RUNS_READ || !/^[a-f0-9]{40}$/.test(env.GITHUB_SHA)) throw Error('history_unavailable');
  const url = `https://api.github.com/repos/${repo}/actions/workflows/sync.yml/runs?branch=main&head_sha=${env.GITHUB_SHA}&per_page=100`;
  const response = await request(url, {
    method: 'GET', redirect: 'error', signal: AbortSignal.timeout(20000),
    headers: { Authorization: `Bearer ${env.TRIAL_RUNS_READ}`, Accept: 'application/vnd.github+json' }
  });
  if (!response.ok) throw Error('history_unavailable');
  const { workflow_runs: runs, total_count: total } = await response.json();
  if (!Array.isArray(runs) || runs.length !== total) throw Error('history_incomplete');
  const current = runs.find(r => String(r.id) === env.GITHUB_RUN_ID);
  if (!current || current.event !== 'schedule' || current.head_sha !== env.GITHUB_SHA ||
      current.head_branch !== 'main' || day(Date.parse(current.created_at)) !== day(now)) {
    throw Error('unexpected_run');
  }
  const prior = runs.filter(r => r.run_number < current.run_number && r.head_sha === env.GITHUB_SHA &&
    r.head_branch === 'main' && (r.event === 'schedule' ||
      (r.event === 'workflow_dispatch' && r.display_title === 'Mobile token preflight')));
  if (prior.some(r => r.event === 'schedule' && day(Date.parse(r.created_at)) === day(now))) {
    throw Error('duplicate_schedule');
  }
  const last = prior.sort((a, b) => b.run_number - a.run_number)[0];
  if (!last || last.conclusion !== 'success' || !prior.some(r => r.event === 'workflow_dispatch' &&
      r.conclusion === 'success' && r.run_attempt === 1)) throw Error('preflight_required');
}

export function launchTrial(env, now = Date.now(), launch = spawnSync) {
  if (mode(env, now) !== 'trial' || env.TRIAL_CHECK !== 'success' || env.TRIAL_DAY !== String(day(now)) ||
      !env.MaiMemo__Token || !/^[A-Za-z0-9]+$/.test(env.MaiMemo__Token) ||
      env.MAIMEMO_OIDC_CREDENTIALS || env.TRIAL_RUNS_READ ||
      env.MaiMemo__DefaultNotepadId !== targetFromEnvironment(env) ||
      !env.Eudic__Authorization || !env.Eudic__DefaultBookId) throw Error('trial_blocked');
  const child = launch('dotnet', ['run', '--no-build', '--no-launch-profile', '--project',
    'src/EudicSyncToMaiMemo/EudicSyncToMaiMemo.csproj', '--configuration', 'Release', '--', '--sync-once'], {
    env: { ...env, MaiMemo__Provider: 'OpenApi', Notification__Enabled: 'false' },
    stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8'
  });
  if (child.error || child.status !== 0) throw Error('sync_failed');
  // Never forward .NET logs, response bodies, or runtime exceptions.
  return child.stdout.includes('安全增量写后校验通过') ? 'append_verified' : 'completed';
}

async function main(env) {
  if (process.argv.length === 3 && process.argv[2] === '--sync') {
    console.log('mobile_sync=' + launchTrial(env));
  } else if (process.argv.length === 2) {
    const now = Date.now();
    const route = mode(env, now);
    if (route === 'trial') await checkHistory(env, now);
    appendFileSync(env.GITHUB_OUTPUT, `mode=${route}\nday=${day(now)}\n`);
  } else throw Error('invalid_arguments');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.env).catch(() => {
    console.error(process.argv[2] === '--sync' ? 'mobile_sync=stopped' : 'mobile_route=blocked_check_preflight');
    process.exitCode = 1;
  });
}
