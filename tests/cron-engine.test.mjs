import test from 'node:test';
import assert from 'node:assert/strict';
import { generateSystemdUnits, parseCronInput } from '../src/assets/js/cron-engine.js';

test('translates standard weekday crontab line with extracted command and 5 next runs', () => {
  const fixedNow = new Date('2026-12-07T00:00:00Z'); // Monday
  const res = generateSystemdUnits(
    {
      cron: '30 2 * * 1-5 /usr/local/bin/backup.sh',
      unitName: 'db-backup',
      persistent: true,
      randomizedDelay: '5m',
    },
    fixedNow
  );

  assert.equal(res.ok, true);
  assert.deepEqual(res.parsed.onCalendarLines, ['Mon..Fri *-*-* 02:30:00']);
  assert.equal(res.nextRuns.length, 5);
  assert.match(res.timerContent, /OnCalendar=Mon\.\.Fri \*-\*-\* 02:30:00/);
  assert.match(res.timerContent, /Persistent=true/);
  assert.match(res.timerContent, /RandomizedDelaySec=5m/);
  assert.match(res.serviceContent, /ExecStart=\/usr\/local\/bin\/backup\.sh/);
});

test('heartbeat toggle injects Better Stack ExecStartPost hook into .service', () => {
  const res = generateSystemdUnits({
    cron: '*/15 * * * *',
    unitName: 'sync',
    command: '/opt/sync.sh',
    enableHeartbeat: true,
    heartbeatUrl: 'https://uptime.betterstack.com/api/v1/heartbeat/abc123',
  });

  assert.equal(res.ok, true);
  assert.match(res.timerContent, /OnCalendar=\*-\*-\* \*:00\/15:00/);
  assert.match(res.serviceContent, /ExecStartPost=\/usr\/bin\/curl -fsS -m 10 --retry 3 https:\/\/uptime\.betterstack\.com\/api\/v1\/heartbeat\/abc123/);
});

test('preserves Vixie Cron OR semantics when both day-of-month and day-of-week are set', () => {
  const parsed = parseCronInput('0 4 15 * 1');
  assert.equal(parsed.ok, true);
  assert.equal(parsed.bothDomAndDow, true);
  assert.equal(parsed.onCalendarLines.length, 2);
});

test('handles @reboot cleanly via OnBootSec', () => {
  const res = generateSystemdUnits({ cron: '@reboot /usr/local/bin/init.sh', unitName: 'boot-init' });
  assert.equal(res.ok, true);
  assert.match(res.timerContent, /OnBootSec=1min/);
});
