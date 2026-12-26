export const DAYS_MY = ['တနင်္လာ', 'အင်္ဂါ', 'ဗုဒ္ဓဟူး', 'ကြာသပတေး', 'သောကြာ', 'စနေ', 'တနင်္ဂနွေ'];
export const DAYS_JP = ['月', '火', '水', '木', '金', '土', '日'];
export const PERIODS = ['မနက်', 'နေ့လယ်', 'ညနေ', 'ည'];
export const HOURS_12 = Array.from({ length: 12 }, (_, i) => String(i + 1));
export const HOURS_24 = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));
export const MINUTES = ['00', '15', '30', '45'];
export const SHOPS_EN = ['Kashihara', 'Sakurai', 'Kashihara / Sakurai'];
export const SHOPS_JP = ['橿原', '桜井', '橿原／桜井'];

const MONTH_NAMES_EN = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const MONTH_TUPLES_MY = [
  ['ဇန်နဝါရီ', 31], ['ဖေဖော်ဝါရီ', 28], ['မတ်', 31], ['ဧပြီ', 30],
  ['မေ', 31], ['ဇွန်', 30], ['ဇူလိုင်', 31], ['သြဂုတ်', 31],
  ['စက်တင်ဘာ', 30], ['အောက်တိုဘာ', 31], ['နိုဝင်ဘာ', 30], ['ဒီဇင်ဘာ', 31],
];

export const MONTHS_MY = MONTH_TUPLES_MY.map(([v, days], idx) => ({
  v,
  l: `${v} (${MONTH_NAMES_EN[idx]})`,
  days,
  index: idx,
}));

export const MONTHS_JP = [
  ['1月', 31], ['2月', 28], ['3月', 31], ['4月', 30],
  ['5月', 31], ['6月', 30], ['7月', 31], ['8月', 31],
  ['9月', 30], ['10月', 31], ['11月', 30], ['12月', 31],
].map(([v, days], idx) => ({ v, l: v, days, index: idx }));

export const DEFAULT_SESSION = {
  shop: 'Kashihara',
  startH: '6',
  startP: 'ညနေ',
  endH: '3',
  endP: 'မနက်',
  startH24: '18',
  startM: '00',
  endH24: '03',
  endM: '00',
};

export const DEFAULT_SCHEDULE = [
  { off: false, sessions: [{ ...DEFAULT_SESSION, shop: 'Kashihara' }] },
  { off: true, sessions: [{ ...DEFAULT_SESSION }] },
  { off: false, sessions: [{ ...DEFAULT_SESSION, shop: 'Sakurai' }] },
  { off: false, sessions: [{ ...DEFAULT_SESSION }] },
  { off: true, sessions: [{ ...DEFAULT_SESSION }] },
  { off: false, sessions: [{ ...DEFAULT_SESSION, shop: 'Kashihara / Sakurai' }] },
  { off: false, sessions: [{ ...DEFAULT_SESSION, shop: 'Sakurai' }] },
];

export function normalizeShopIndex(rawShop) {
  const s = String(rawShop || '').trim();
  const enIdx = SHOPS_EN.indexOf(s);
  if (enIdx >= 0) return enIdx;
  const jpIdx = SHOPS_JP.indexOf(s);
  if (jpIdx >= 0) return jpIdx;

  const hasKashihara = /kashihara|橿原|自店/i.test(s);
  const hasSakurai = /sakurai|桜井/i.test(s);
  if (hasKashihara && hasSakurai) return 2;
  if (hasSakurai) return 1;
  return 0;
}

export function getShopLabel(rawShop, isJP) {
  const idx = normalizeShopIndex(rawShop);
  return isJP ? SHOPS_JP[idx] : SHOPS_EN[idx];
}

export function getMonthIndex(monthValue) {
  if (!monthValue) return -1;
  const myIdx = MONTHS_MY.findIndex((m) => m.v === monthValue);
  if (myIdx >= 0) return myIdx;
  const jpIdx = MONTHS_JP.findIndex((m) => m.v === monthValue);
  if (jpIdx >= 0) return jpIdx;
  return -1;
}

export function getMonthValueByIndex(index, isJP) {
  if (index < 0 || index > 11) return '';
  return isJP ? MONTHS_JP[index].v : MONTHS_MY[index].v;
}

/**
 * Convert a 24-hour clock value (including 24-27 overnight) to Burmese 12-hour + period.
 * Matches existing convention in App.jsx: 18:00 -> ညနေ 6:00, 03:00 -> မနက် 3:00.
 */
export function convert24ToBurmese(hour24) {
  const h = ((Number(hour24) || 0) % 24 + 24) % 24;
  if (h < 12) {
    return { hour12: String(h === 0 ? 12 : h), period: 'မနက်' };
  }
  if (h < 16) {
    return { hour12: String(h === 12 ? 12 : h - 12), period: 'နေ့လယ်' };
  }
  if (h < 19) {
    return { hour12: String(h - 12), period: 'ညနေ' };
  }
  return { hour12: String(h - 12), period: 'ည' };
}

function parseTime24(rawTime, fallbackH = '18', fallbackM = '00') {
  const str = String(rawTime || '').trim();
  const match = str.match(/(\d{1,2})\s*:\s*(\d{2})/);
  if (!match) {
    return { h24: fallbackH, min: fallbackM };
  }
  const hNum = ((Number(match[1]) % 24) + 24) % 24;
  const mNum = Number(match[2]);
  // Snap minutes to the nearest option in MINUTES (00/15/30/45) so dropdowns stay valid.
  const snappedMin = MINUTES.reduce((best, curr) =>
    Math.abs(Number(curr) - mNum) < Math.abs(Number(best) - mNum) ? curr : best,
  );
  return {
    h24: String(hNum).padStart(2, '0'),
    min: snappedMin,
  };
}

const DAY_SLOT_ORDER = [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 0, 1, 2, 3];

function splitPaintedHoursIntoRuns(paintedHours) {
  if (!Array.isArray(paintedHours) || paintedHours.length === 0) return null;
  const indices = Array.from(
    new Set(
      paintedHours
        .map((v) => {
          const n = Number(v);
          if (!Number.isFinite(n)) return -1;
          const wrapped = ((Math.trunc(n) % 24) + 24) % 24;
          return DAY_SLOT_ORDER.indexOf(wrapped);
        })
        .filter((i) => i >= 0),
    ),
  ).sort((a, b) => a - b);

  if (indices.length === 0) return null;

  // Group contiguous indices so any white gap automatically becomes a separate session!
  const runs = [];
  let startIdx = indices[0];
  let prevIdx = indices[0];
  for (let i = 1; i < indices.length; i += 1) {
    if (indices[i] === prevIdx + 1) {
      prevIdx = indices[i];
    } else {
      runs.push([startIdx, prevIdx]);
      startIdx = indices[i];
      prevIdx = indices[i];
    }
  }
  runs.push([startIdx, prevIdx]);

  return runs.map(([sIdx, eIdx]) => {
    const firstHour = DAY_SLOT_ORDER[sIdx];
    const lastHour = DAY_SLOT_ORDER[eIdx];
    // Use the exact last painted hour, with ONE exception: 2:00 -> 3:00 (store closing time).
    const endHour = lastHour === 2 ? 3 : lastHour;
    return {
      startH24: String(firstHour).padStart(2, '0'),
      startM: '00',
      endH24: String(endHour).padStart(2, '0'),
      endM: '00',
    };
  });
}

function normalizeSessions(rawSession) {
  const shopIdx = normalizeShopIndex(rawSession?.shop || rawSession?.code);
  const runs = splitPaintedHoursIntoRuns(rawSession?.paintedHours);

  const timeRanges = runs
    ? runs.map((r) => ({
        start: { h24: r.startH24, min: r.startM },
        end: { h24: r.endH24, min: r.endM },
      }))
    : [
        {
          start: parseTime24(rawSession?.start, '18', '00'),
          end: parseTime24(rawSession?.end, '03', '00'),
        },
      ];

  return timeRanges.map(({ start, end }) => {
    const startMy = convert24ToBurmese(start.h24);
    const endMy = convert24ToBurmese(end.h24);
    return {
      shop: SHOPS_EN[shopIdx],
      startH: startMy.hour12,
      startP: startMy.period,
      endH: endMy.hour12,
      endP: endMy.period,
      startH24: start.h24,
      startM: start.min,
      endH24: end.h24,
      endM: end.min,
      confidence: rawSession?.confidence || 'high',
      code: rawSession?.code || '',
    };
  });
}

const JP_DAY_TO_INDEX = {
  月: 0, 月曜: 0, 月曜日: 0, monday: 0, mon: 0,
  火: 1, 火曜: 1, 火曜日: 1, tuesday: 1, tue: 1,
  水: 2, 水曜: 2, 水曜日: 2, wednesday: 2, wed: 2,
  木: 3, 木曜: 3, 木曜日: 3, thursday: 3, thu: 3,
  金: 4, 金曜: 4, 金曜日: 4, friday: 4, fri: 4,
  土: 5, 土曜: 5, 土曜日: 5, saturday: 5, sat: 5,
  日: 6, 日曜: 6, 日曜日: 6, sunday: 6, sun: 6,
};

function parseMonthIndexFromNotes(notes) {
  const str = String(notes || '');
  // Matches "12月", "4月", "Month is 12", "month: 4", etc.
  const jpMatch = str.match(/(\d{1,2})\s*月/);
  if (jpMatch) {
    const n = Number(jpMatch[1]);
    if (n >= 1 && n <= 12) return n - 1;
  }
  const enMatch = str.match(/month(?:\s+is|\s*[:=])?\s*(\d{1,2})\b/i);
  if (enMatch) {
    const n = Number(enMatch[1]);
    if (n >= 1 && n <= 12) return n - 1;
  }
  return -1;
}

/**
 * Map extracted AI JSON into app state that populates BOTH Burmese and Japanese fields.
 */
export function mapExtractedToAppState(extracted, fallbackDays = DEFAULT_SCHEDULE, fallbackMeta = {}) {
  const monthNumber = Number(extracted?.monthNumber || 0);
  let monthIndex = monthNumber >= 1 && monthNumber <= 12 ? monthNumber - 1 : -1;

  if (monthIndex < 0) {
    monthIndex = parseMonthIndexFromNotes(fallbackMeta.extraNotes);
  }
  if (monthIndex < 0 && typeof fallbackMeta.currentMonthIndex === 'number' && fallbackMeta.currentMonthIndex >= 0) {
    monthIndex = fallbackMeta.currentMonthIndex;
  }
  if (monthIndex < 0) {
    monthIndex = new Date().getMonth();
  }

  let rawStartDate = Number(extracted?.startDate || 0);
  if (!(rawStartDate >= 1 && rawStartDate <= 31)) {
    rawStartDate = Number(extracted?.days?.[0]?.date || 0);
  }
  if (!(rawStartDate >= 1 && rawStartDate <= 31)) {
    const rangeMatch = String(extracted?.weekRange || '').match(/(\d{1,2})/);
    if (rangeMatch) rawStartDate = Number(rangeMatch[1]);
  }
  const startDate = rawStartDate >= 1 && rawStartDate <= 31 ? String(rawStartDate) : '';

  const mappedDays = Array.from({ length: 7 }, () => ({
    off: true,
    sessions: [{ ...DEFAULT_SESSION }],
  }));

  const incomingDays = Array.isArray(extracted?.days) ? extracted.days : [];
  if (incomingDays.length === 0) {
    return {
      monthIndex,
      startDate,
      days: fallbackDays,
      filledCount: 0,
    };
  }

  let filledCount = 0;
  incomingDays.forEach((entry, arrayIdx) => {
    let idx = Number.isInteger(entry?.dayIndex) ? entry.dayIndex : -1;
    if (idx < 0 || idx > 6) {
      const dayKey = String(entry?.dayJP || entry?.day || '').trim().toLowerCase();
      idx = JP_DAY_TO_INDEX[dayKey] ?? arrayIdx;
    }
    if (idx < 0 || idx > 6) return;

    const rawSessions = Array.isArray(entry?.sessions) ? entry.sessions : [];
    const expandedSessions = rawSessions.flatMap(normalizeSessions);
    const isOff = Boolean(entry?.off) || expandedSessions.length === 0;
    mappedDays[idx] = {
      off: isOff,
      sessions: isOff ? [{ ...DEFAULT_SESSION }] : expandedSessions,
    };
    filledCount += 1;
  });

  return {
    monthIndex,
    startDate,
    days: mappedDays,
    filledCount,
  };
}

/**
 * Build formatted schedule text & preview rows for either mode ('my' or 'jp').
 */
export function buildScheduleOutput(days, startDate, monthIndex, targetMode) {
  const isJP = targetMode === 'jp';
  const months = isJP ? MONTHS_JP : MONTHS_MY;
  const monthInfo = monthIndex >= 0 && monthIndex < 12 ? months[monthIndex] : null;
  const daysInMonth = monthInfo?.days || 31;
  const nextMonth = monthInfo ? months[(monthIndex + 1) % 12] : null;
  const startNum = Math.max(1, Math.min(Number(startDate) || 1, daysInMonth));

  const dateMap = Array.from({ length: 7 }, (_, i) => {
    let date = startNum + i;
    const overflow = date > daysInMonth;
    if (overflow) date -= daysInMonth;
    return { date, overflow };
  });

  const lines = [];
  const tableRows = [];

  if (monthInfo) {
    const end = dateMap[6];
    const endLabel = end.overflow ? `${nextMonth?.v || ''} ${end.date}` : `${end.date}`;
    lines.push(
      isJP
        ? `${monthInfo.v} ${startNum}日 〜 ${endLabel}日 シフト表`
        : `${monthInfo.v} ${startNum} to ${endLabel} - ${new Date().getFullYear()} အချိန်ဇယား`,
    );
  }
  lines.push('');

  dateMap.forEach(({ date, overflow }, i) => {
    const displayDate = monthInfo
      ? `${overflow ? `${nextMonth?.v || ''} ` : ''}${date}`
      : String(date);
    const day = days[i] || { off: true, sessions: [{ ...DEFAULT_SESSION }] };

    if (isJP) {
      if (day.off) {
        lines.push(`${displayDate}(${DAYS_JP[i]})- 休み`);
        tableRows.push({ date: displayDate, day: DAYS_JP[i], isOff: true, sessions: [], overflow });
      } else {
        const sessions = day.sessions.map((session) => ({
          shop: getShopLabel(session.shop, true),
          startH: session.startH24,
          startM: session.startM,
          endH: session.endH24,
          endM: session.endM,
        }));
        lines.push(
          `${displayDate}(${DAYS_JP[i]})- ${sessions
            .map((s) => `[${s.shop}] ${s.startH}:${s.startM}-${s.endH}:${s.endM}`)
            .join(' / ')}`,
        );
        tableRows.push({ date: displayDate, day: DAYS_JP[i], isOff: false, sessions, overflow });
      }
    } else if (day.off) {
      lines.push(`(${displayDate})${DAYS_MY[i]}- ပိတ်`);
      tableRows.push({ date: displayDate, day: DAYS_MY[i], isOff: true, sessions: [], overflow });
    } else {
      const sessions = day.sessions.map((session) => ({
        shop: getShopLabel(session.shop, false),
        startH: session.startH,
        startP: session.startP,
        startM: session.startM || '00',
        endH: session.endH,
        endP: session.endP,
        endM: session.endM || '00',
      }));
      lines.push(
        `(${displayDate})${DAYS_MY[i]}- ${sessions
          .map((s) => `[${s.shop}] ${s.startP} ${s.startH}:${s.startM} - ${s.endP} ${s.endH}:${s.endM}`)
          .join(' / ')}`,
      );
      tableRows.push({ date: displayDate, day: DAYS_MY[i], isOff: false, sessions, overflow });
    }
  });

  return { text: lines.join('\n'), rows: tableRows };
}
