/**
 * Cron to Systemd Timer Converter — Pure-Frontend Engine
 * Translates 5-field Crontab expressions & macros to systemd OnCalendar= syntax,
 * calculates the next 5 execution timestamps, and generates .timer + .service units.
 */

export const CRON_PRESETS = {
  'weekday-backup': {
    id: 'weekday-backup',
    label: 'Weekdays 02:30 AM',
    description: 'Nightly database backup Mon–Fri',
    cron: '30 2 * * 1-5 /usr/local/bin/backup.sh',
    unitName: 'db-backup',
    descriptionText: 'Nightly Database Backup',
  },
  'every-15m': {
    id: 'every-15m',
    label: 'Every 15 Minutes',
    description: 'Frequent sync or metrics collector',
    cron: '*/15 * * * * /usr/local/bin/sync-metrics.sh',
    unitName: 'sync-metrics',
    descriptionText: 'Sync Application Metrics',
  },
  'sunday-cleanup': {
    id: 'sunday-cleanup',
    label: 'Sundays 03:00 AM',
    description: 'Weekly log / temp cleanup job',
    cron: '0 3 * * 0 /usr/local/bin/cleanup.sh',
    unitName: 'weekly-cleanup',
    descriptionText: 'Weekly Disk Cleanup',
  },
  'monthly-report': {
    id: 'monthly-report',
    label: '1st of Month 00:05',
    description: 'Monthly billing & invoice export',
    cron: '5 0 1 * * /usr/local/bin/monthly-billing.sh',
    unitName: 'monthly-billing',
    descriptionText: 'Monthly Billing Export',
  },
};

const DOW_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DOW_MAP = {
  sun: 0,
  mon: 1,
  tue: 2,
  wed: 3,
  thu: 4,
  fri: 5,
  sat: 6,
};
const MONTH_MAP = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

const MACRO_EXPANSIONS = {
  '@yearly': { fields: ['0', '0', '1', '1', '*'], calendar: 'yearly' },
  '@annually': { fields: ['0', '0', '1', '1', '*'], calendar: 'yearly' },
  '@monthly': { fields: ['0', '0', '1', '*', '*'], calendar: 'monthly' },
  '@weekly': { fields: ['0', '0', '*', '*', '0'], calendar: 'weekly' },
  '@daily': { fields: ['0', '0', '*', '*', '*'], calendar: 'daily' },
  '@midnight': { fields: ['0', '0', '*', '*', '*'], calendar: 'daily' },
  '@hourly': { fields: ['0', '*', '*', '*', '*'], calendar: 'hourly' },
};

function sanitizeUnitName(name) {
  return (
    String(name || 'my-job')
      .toLowerCase()
      .replace(/\.(service|timer)$/i, '')
      .replace(/[^a-z0-9._@-]/g, '-')
      .replace(/^-+|-+$/g, '') || 'my-job'
  );
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function parseTokenValue(token, min, max, nameMap, isDow) {
  const lower = token.toLowerCase();
  if (nameMap && lower in nameMap) return nameMap[lower];
  if (!/^\d+$/.test(token)) {
    throw new Error(`Invalid token "${token}"`);
  }
  let num = Number(token);
  if (isDow && num === 7) num = 0;
  if (num < min || num > max) {
    throw new Error(`Value ${num} out of allowed range ${min}..${max}`);
  }
  return num;
}

function parseCronField(fieldStr, min, max, nameMap = null, isDow = false) {
  const values = new Set();
  const parts = fieldStr.split(',');

  for (const part of parts) {
    if (!part) throw new Error(`Empty list element in "${fieldStr}"`);

    const [rangePart, stepStr] = part.split('/');
    if (part.split('/').length > 2) throw new Error(`Invalid step syntax "${part}"`);

    const step = stepStr != null ? Number(stepStr) : 1;
    if (!Number.isInteger(step) || step <= 0) {
      throw new Error(`Invalid step value "${stepStr}" in "${part}"`);
    }

    let start;
    let end;

    if (rangePart === '*') {
      start = min;
      end = max;
    } else if (rangePart.includes('-')) {
      const [sRaw, eRaw] = rangePart.split('-');
      start = parseTokenValue(sRaw, min, max, nameMap, isDow);
      // Allow 5-7 for Fri..Sun
      if (isDow && eRaw === '7') {
        end = 7;
      } else {
        end = parseTokenValue(eRaw, min, max, nameMap, isDow);
      }
      if (end < start) {
        throw new Error(`Range start ${start} exceeds end ${end} in "${part}"`);
      }
    } else {
      start = parseTokenValue(rangePart, min, max, nameMap, isDow);
      end = stepStr != null ? max : start;
    }

    for (let v = start; v <= end; v += step) {
      values.add(isDow && v === 7 ? 0 : v);
    }
  }

  return values;
}

function convertFieldToSystemd(fieldStr, pad, isDow = false) {
  if (fieldStr === '*') return '*';

  const formatAtom = (tok) => {
    const lower = tok.toLowerCase();
    if (isDow) {
      if (lower in DOW_MAP) return DOW_NAMES[DOW_MAP[lower]];
      const n = Number(tok);
      return DOW_NAMES[n === 7 ? 0 : n];
    }
    if (lower in MONTH_MAP) {
      const n = MONTH_MAP[lower];
      return pad ? pad2(n) : String(n);
    }
    const n = Number(tok);
    return pad ? pad2(n) : String(n);
  };

  return fieldStr
    .split(',')
    .map((part) => {
      const [rangePart, stepStr] = part.split('/');
      let base;
      if (rangePart === '*') {
        base = stepStr ? (pad ? '00' : isDow ? 'Sun' : '1') : '*';
      } else if (rangePart.includes('-')) {
        const [a, b] = rangePart.split('-');
        base = `${formatAtom(a)}..${formatAtom(b)}`;
      } else {
        base = formatAtom(rangePart);
      }
      return stepStr ? `${base}/${stepStr}` : base;
    })
    .join(',');
}

/**
 * Compute next `count` Date objects matching parsed 5-field cron sets.
 */
export function computeNextRuns(parsedSets, count = 5, fromDate = new Date()) {
  const results = [];
  const cursor = new Date(fromDate.getTime());
  cursor.setSeconds(0, 0);
  cursor.setMinutes(cursor.getMinutes() + 1);

  const maxDate = new Date(fromDate.getTime() + 1000 * 60 * 60 * 24 * 366 * 4);
  let iterations = 0;

  while (results.length < count && cursor <= maxDate && iterations < 500000) {
    iterations++;
    const month = cursor.getMonth() + 1;
    if (!parsedSets.months.has(month)) {
      cursor.setMonth(cursor.getMonth() + 1, 1);
      cursor.setHours(0, 0, 0, 0);
      continue;
    }

    const dom = cursor.getDate();
    const dow = cursor.getDay();
    const domMatch = parsedSets.daysOfMonth.has(dom);
    const dowMatch = parsedSets.daysOfWeek.has(dow);

    const dayMatches =
      parsedSets.domIsWild && parsedSets.dowIsWild
        ? true
        : parsedSets.domIsWild
          ? dowMatch
          : parsedSets.dowIsWild
            ? domMatch
            : domMatch || dowMatch; // Standard Vixie Cron OR semantics

    if (!dayMatches) {
      cursor.setDate(cursor.getDate() + 1);
      cursor.setHours(0, 0, 0, 0);
      continue;
    }

    if (!parsedSets.hours.has(cursor.getHours())) {
      cursor.setHours(cursor.getHours() + 1, 0, 0, 0);
      continue;
    }

    if (!parsedSets.minutes.has(cursor.getMinutes())) {
      cursor.setMinutes(cursor.getMinutes() + 1, 0, 0);
      continue;
    }

    results.push(new Date(cursor.getTime()));
    cursor.setMinutes(cursor.getMinutes() + 1, 0, 0);
  }

  return results;
}

export function parseCronInput(rawLine) {
  const trimmed = String(rawLine || '').trim();
  if (!trimmed) {
    return { ok: false, error: 'Enter a 5-field Cron expression (e.g. "30 2 * * 1-5") or macro (e.g. "@daily").' };
  }

  const tokens = trimmed.split(/\s+/);
  const firstLower = tokens[0].toLowerCase();

  if (firstLower === '@reboot') {
    return {
      ok: true,
      isReboot: true,
      expression: '@reboot',
      extractedCommand: tokens.slice(1).join(' ') || null,
      fields: null,
      onCalendarLines: [],
      nextRuns: [],
    };
  }

  if (firstLower in MACRO_EXPANSIONS) {
    const macro = MACRO_EXPANSIONS[firstLower];
    const [min, hour, dom, mon, dow] = macro.fields;
    const parsedSets = {
      minutes: parseCronField(min, 0, 59),
      hours: parseCronField(hour, 0, 23),
      daysOfMonth: parseCronField(dom, 1, 31),
      months: parseCronField(mon, 1, 12, MONTH_MAP),
      daysOfWeek: parseCronField(dow, 0, 6, DOW_MAP, true),
      domIsWild: dom === '*',
      dowIsWild: dow === '*',
    };
    return {
      ok: true,
      isReboot: false,
      expression: firstLower,
      extractedCommand: tokens.slice(1).join(' ') || null,
      fields: { min, hour, dom, mon, dow },
      onCalendarLines: [macro.calendar],
      bothDomAndDow: false,
      parsedSets,
    };
  }

  if (tokens.length < 5) {
    return {
      ok: false,
      error: `Expected 5 cron fields (minute hour day month weekday), found ${tokens.length}.`,
    };
  }

  const [min, hour, dom, mon, dow] = tokens.slice(0, 5);
  const extractedCommand = tokens.slice(5).join(' ') || null;

  try {
    const parsedSets = {
      minutes: parseCronField(min, 0, 59),
      hours: parseCronField(hour, 0, 23),
      daysOfMonth: parseCronField(dom, 1, 31),
      months: parseCronField(mon, 1, 12, MONTH_MAP),
      daysOfWeek: parseCronField(dow, 0, 6, DOW_MAP, true),
      domIsWild: dom === '*',
      dowIsWild: dow === '*',
    };

    const sdMin = convertFieldToSystemd(min, true, false);
    const sdHour = convertFieldToSystemd(hour, true, false);
    const sdDom = convertFieldToSystemd(dom, true, false);
    const sdMon = convertFieldToSystemd(mon, true, false);
    const sdDow = convertFieldToSystemd(dow, false, true);

    const bothDomAndDow = dom !== '*' && dow !== '*';
    const onCalendarLines = [];

    if (bothDomAndDow) {
      // Preserve Vixie Cron OR semantics by emitting two OnCalendar= lines
      onCalendarLines.push(`*-${sdMon}-${sdDom} ${sdHour}:${sdMin}:00`);
      onCalendarLines.push(`${sdDow} *-${sdMon}-* ${sdHour}:${sdMin}:00`);
    } else {
      const dowPrefix = dow !== '*' ? `${sdDow} ` : '';
      onCalendarLines.push(`${dowPrefix}*-${sdMon}-${sdDom} ${sdHour}:${sdMin}:00`);
    }

    return {
      ok: true,
      isReboot: false,
      expression: `${min} ${hour} ${dom} ${mon} ${dow}`,
      extractedCommand,
      fields: { min, hour, dom, mon, dow },
      onCalendarLines,
      bothDomAndDow,
      parsedSets,
    };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

export function generateSystemdUnits(options = {}, nowDate = new Date()) {
  const parsed = parseCronInput(options.cron || '30 2 * * 1-5');
  if (!parsed.ok) {
    return { ok: false, error: parsed.error };
  }

  const unitName = sanitizeUnitName(options.unitName || 'scheduled-job');
  const description = (options.description || `${unitName} scheduled task`).trim();
  const execStart = (options.command || parsed.extractedCommand || '/usr/local/bin/job.sh').trim();
  const scope = options.scope === 'user' ? 'user' : 'system';
  const user = (options.user || '').trim();
  const workingDir = (options.workingDir || '').trim();
  const persistent = options.persistent !== false;
  const randomizedDelay = (options.randomizedDelay || '0').trim();
  const accuracySec = (options.accuracySec || '1m').trim();
  const enableHeartbeat = Boolean(options.enableHeartbeat);
  const heartbeatUrl = (
    options.heartbeatUrl || 'https://uptime.betterstack.com/api/v1/heartbeat/YOUR_HEARTBEAT_KEY'
  ).trim();

  const warnings = [];
  if (parsed.isReboot) {
    warnings.push({
      level: 'info',
      title: '@reboot Translated to OnBootSec=1min',
      message:
        'Systemd timers use OnBootSec= instead of OnCalendar= for boot triggers. Adjust OnBootSec= if your script depends on network-online.target.',
    });
  }
  if (parsed.bothDomAndDow) {
    warnings.push({
      level: 'info',
      title: 'Cron Day-of-Month + Day-of-Week OR Semantics Preserved',
      message:
        'Vixie Cron triggers when EITHER day-of-month OR day-of-week matches, whereas a single systemd OnCalendar= uses AND. Two OnCalendar= lines were generated to match Cron behavior.',
    });
  }
  if (execStart.includes('&&') || execStart.includes('|') || execStart.includes('>')) {
    warnings.push({
      level: 'info',
      title: 'Shell Operators Detected in ExecStart',
      message:
        'Systemd ExecStart does not invoke a shell by default. Wrapped command in /bin/sh -c "..." so pipes/redirects execute cleanly.',
    });
  }

  const finalExecStart =
    execStart.includes('&&') || execStart.includes('|') || execStart.includes('>')
      ? `/bin/sh -c '${execStart.replace(/'/g, "'\\''")}'`
      : execStart;

  // Build .timer file
  const timerLines = [
    '[Unit]',
    `Description=Timer for ${description}`,
    '',
    '[Timer]',
  ];

  if (parsed.isReboot) {
    timerLines.push('OnBootSec=1min');
  } else {
    for (const cal of parsed.onCalendarLines) {
      timerLines.push(`OnCalendar=${cal}`);
    }
  }

  if (persistent && !parsed.isReboot) {
    timerLines.push('Persistent=true');
  }
  if (randomizedDelay && randomizedDelay !== '0') {
    timerLines.push(`RandomizedDelaySec=${randomizedDelay}`);
  }
  if (accuracySec && accuracySec !== '1m') {
    timerLines.push(`AccuracySec=${accuracySec}`);
  }
  timerLines.push(`Unit=${unitName}.service`);
  timerLines.push('');
  timerLines.push('[Install]');
  timerLines.push('WantedBy=timers.target');
  timerLines.push('');

  // Build .service file
  const serviceLines = [
    '[Unit]',
    `Description=${description}`,
    'Wants=network-online.target',
    'After=network-online.target',
    '',
    '[Service]',
    'Type=oneshot',
  ];

  if (scope === 'system' && user) {
    serviceLines.push(`User=${user}`);
  }
  if (workingDir) {
    serviceLines.push(`WorkingDirectory=${workingDir}`);
  }
  serviceLines.push(`ExecStart=${finalExecStart}`);

  if (enableHeartbeat) {
    serviceLines.push('# Better Stack Heartbeat — pings only when ExecStart succeeds (exit 0)');
    serviceLines.push(`ExecStartPost=/usr/bin/curl -fsS -m 10 --retry 3 ${heartbeatUrl}`);
  }

  serviceLines.push('');

  // Install & Verify Commands
  const targetDir = scope === 'user' ? '~/.config/systemd/user' : '/etc/systemd/system';
  const ctl = scope === 'user' ? 'systemctl --user' : 'sudo systemctl';
  const cmdLines = [];

  if (!parsed.isReboot) {
    cmdLines.push('# 1. Validate schedule syntax and preview upcoming runs on your Linux host');
    cmdLines.push(`systemd-analyze calendar --iterations=5 "${parsed.onCalendarLines[0]}"`);
    cmdLines.push('');
  }

  cmdLines.push(`# 2. Install ${unitName}.service and ${unitName}.timer into ${targetDir}`);
  cmdLines.push(scope === 'user' ? `mkdir -p ${targetDir}` : `sudo mkdir -p ${targetDir}`);
  cmdLines.push(
    scope === 'user'
      ? `cp ${unitName}.service ${unitName}.timer ${targetDir}/`
      : `sudo cp ${unitName}.service ${unitName}.timer ${targetDir}/`
  );
  cmdLines.push('');
  cmdLines.push('# 3. Reload systemd and enable the timer immediately');
  cmdLines.push(`${ctl} daemon-reload`);
  cmdLines.push(`${ctl} enable --now ${unitName}.timer`);
  cmdLines.push('');
  cmdLines.push('# 4. Check next scheduled trigger & logs');
  cmdLines.push(`${ctl} list-timers ${unitName}.timer`);
  cmdLines.push(`${scope === 'user' ? 'journalctl --user' : 'sudo journalctl'} -u ${unitName}.service -n 20`);

  const nextRuns = parsed.isReboot ? [] : computeNextRuns(parsed.parsedSets, 5, nowDate);

  return {
    ok: true,
    error: null,
    unitName,
    parsed,
    warnings,
    nextRuns,
    files: [
      { name: `${unitName}.timer`, content: timerLines.join('\n') },
      { name: `${unitName}.service`, content: serviceLines.join('\n') },
    ],
    timerContent: timerLines.join('\n'),
    serviceContent: serviceLines.join('\n'),
    commands: cmdLines.join('\n'),
  };
}
