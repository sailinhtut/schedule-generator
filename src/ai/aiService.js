import { parseJsonResponse, withModelFallback } from './modelFallback.js';

export const GEMINI_MODELS = [
  'gemini-flash-latest',
  'gemini-2.5-flash',
  'gemini-flash-lite-latest',
  'gemini-2.5-flash-lite',
];

// Vision-capable Groq models only (text-only models fail on image inputs).
export const GROQ_VISION_MODELS = [
  'meta-llama/llama-4-scout-17b-16e-instruct',
  'meta-llama/llama-4-maverick-17b-128e-instruct',
];

export const GROQ_DISCOVERED_LS_KEY = 'shift_schedule_groq_discovered_model';

const PER_MODEL_TIMEOUT_MS = 45_000;

function makeApiError(message, status) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function createTimedSignal(parentSignal, timeoutMs = PER_MODEL_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error(`Timed out after ${Math.round(timeoutMs / 1000)}s`));
  }, timeoutMs);

  const onParentAbort = () => {
    controller.abort(parentSignal?.reason || new Error('Cancelled by user'));
  };
  if (parentSignal) {
    if (parentSignal.aborted) {
      onParentAbort();
    } else {
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    cleanup() {
      clearTimeout(timer);
      if (parentSignal) parentSignal.removeEventListener('abort', onParentAbort);
    },
  };
}

export function buildScheduleExtractionPrompt({
  staffName = '',
  staffColumnNumber = '',
  extraInstructions = '',
  currentMonth = '',
  currentStartDate = '',
}) {
  const hasName = staffName.trim().length > 0;
  const colNum = Number(String(staffColumnNumber || '').trim());
  const hasCol = Number.isInteger(colNum) && colNum >= 1;
  const staffOffset = hasCol && colNum >= 2 ? colNum - 1 : null;

  const targetInstruction =
    hasName && hasCol
      ? `TARGET STAFF: Extract ONLY **Table Column #${colNum}** counting ALL columns from the left edge of the grid (Column 1 = Date/Time axis, Column 2 = 1st staff column, Column 3 = 2nd staff column, etc.). So Table Column #${colNum}${staffOffset ? ` is staff member #${staffOffset}` : ''}, and its header MUST match "${staffName.trim()}". Use BOTH Column #${colNum} and header name "${staffName.trim()}" to lock alignment in every day block! In JSON "columnJustification", explicitly list Columns 1..${Math.max(colNum + 1, 4)} to prove alignment (e.g., "Col 1=Date/Time, Col 2=佐竹, Col 3=テッ, Col 4=アウン").`
      : hasCol
        ? `TARGET STAFF: Extract ONLY **Table Column #${colNum}** counting ALL columns from the left edge of the grid (Column 1 = Date/Time axis, Column 2 = 1st staff column, Column 3 = 2nd staff column, etc.). Re-verify the column index in every day block and document it in "columnJustification".`
        : hasName
          ? `TARGET STAFF: Extract ONLY the column whose header matches "${staffName.trim()}" (exact kanji/katakana or closest spelling). Document its table column # (where Col 1 = Date/Time axis) in "columnJustification".`
          : `TARGET STAFF: If this is a multi-staff grid, list ALL staff header names in "detectedStaff". If there is only one person/schedule, extract that person. Otherwise extract the first readable non-empty staff column.`;

  const metaHint = [
    currentMonth ? `Current selected month in app: ${currentMonth}` : '',
    currentStartDate ? `Current selected start date in app: ${currentStartDate}` : '',
    extraInstructions.trim() ? `User notes: ${extraInstructions.trim()}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  return `You are a precision shift-schedule OCR assistant reading a Japanese Excel shift grid.
Read the attached image VERY CAREFULLY and extract the exact colored shift rows for the target staff across all 7 days (Monday through Sunday).

### CRITICAL GRID STRUCTURE (Read before counting!)
1. Each day block has its OWN repeated staff header row (e.g., 佐竹 | テッ | アウン | トゥエ | ...). Re-verify the target staff's column index inside EVERY day block so you never drift one column left or right.
2. Each day block has EXACTLY 19 hourly rows from top to bottom in this exact order:
   \`9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 0, 1, 2, 3\`
   (where \`9\` = 09:00 AM, \`12\` = 12:00 PM noon, \`23\` = 23:00 / 11 PM, \`0\` = 00:00 midnight, \`1\` = 01:00 AM next day, \`2\` = 02:00 AM next day, \`3\` = 03:00 AM next day).
3. Inside each cell, the hour number itself is printed (e.g., \`11\`, \`12\`, ..., \`23\`, \`0\`, \`1\`, \`2\`, \`3\`).
4. **START & END HOUR RULE (DO NOT ADD +1, WITH ONE EXCEPTION):**
   - **start = FIRST colored cell's exact hour label.**
   - **end = LAST colored cell's exact hour label** (do **NOT** add +1!).
   - **ONLY EXCEPTION:** If the last colored cell is \`2\` (02:00), set **end = \`03:00\`** because the store closes at 3:00 AM.
   - **Worked Example 1:** Red cells \`[11, 12, 13, 14, 15, 16]\` → \`start: "11:00"\`, \`end: "16:00"\` (NOT 17:00!).
   - **Worked Example 2:** Red cells \`[17, 18]\` → \`start: "17:00"\`, \`end: "18:00"\` (NOT 19:00!).
   - **Worked Example 3:** Red cells \`[17, 18, 19, 20, 21, 22, 23, 0, 1, 2]\` → \`start: "17:00"\`, \`end: "03:00"\` (exception: last cell \`2\` → \`03:00\`).
   - **Worked Example 4:** Red cells \`[11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 0]\` → \`start: "11:00"\`, \`end: "00:00"\` (NOT 01:00!).
5. Color legend:
   - Solid RED fill (自店) = Kashihara (\`"Kashihara"\`)
   - Solid PINK / MAGENTA fill (桜井) = Sakurai (\`"Sakurai"\`)
   - Do NOT confuse white/uncolored cells with colored cells. Ignore black border outlines unless filled.
   - Ignore yellow/blue/cyan/light-pink cells for regular shift hours unless explicitly requested in user notes; note them in \`exceptions\`.
6. **MANDATORY AUDIT:** Count the total number of colored cells across all 7 days and compare against the \`週時間\` (weekly hours) row at the bottom of that staff's column if visible. If your total does not match, re-scan each day block carefully!

${targetInstruction}
${metaHint ? `\n${metaHint}` : ''}

### STRICT JSON OUTPUT
Return ONLY a valid JSON object matching the exact schema below. No markdown fences, no commentary outside JSON.

Schema:
{
  "monthNumber": 0,
  "startDate": 28,
  "weekRange": "28 (月) - 3 (日)",
  "columnJustification": "Col 1=28(月)/time, Col 2=佐竹, Col 3=テッ, Col 4=アウン",
  "staffName": "Exact staff header name extracted",
  "detectedStaff": ["佐竹", "テッ", "アウン"],
  "weeklyHours": 56,
  "legend": {
    "red": "自店",
    "pink": "桜井"
  },
  "days": [
    {
      "dayIndex": 0,
      "dayJP": "月",
      "date": 28,
      "off": false,
      "sessions": [
        {
          "shop": "Kashihara",
          "paintedHours": [17, 18, 19, 20, 21, 22, 23, 0, 1, 2],
          "start": "17:00",
          "end": "03:00",
          "code": "自店",
          "confidence": "high"
        }
      ]
    }
  ],
  "exceptions": []
}

Rules:
- ALWAYS include all 7 days ordered Monday (dayIndex 0, "月") through Sunday (dayIndex 6, "日"). Never omit an off day.
- For EVERY session, ALWAYS populate "paintedHours" with the EXACT integer hour labels of the contiguous colored cells in top-to-bottom order (values from 9..23 and 0..3).
- **SPLIT / 2-SHIFT DAYS (VERY IMPORTANT):** If there is ANY uncolored white gap between two colored blocks on the same day, you MUST create **2 separate objects** in "sessions" (NEVER merge them across a white gap!).
  Example split shift (e.g. red \`9..14\`, white gap \`15..17\`, red \`18..2\`):
  \`"sessions": [{ "shop": "Kashihara", "paintedHours": [9,10,11,12,13,14], "start": "09:00", "end": "14:00", "code": "自店", "confidence": "high" }, { "shop": "Kashihara", "paintedHours": [18,19,20,21,22,23,0,1,2], "start": "18:00", "end": "03:00", "code": "自店", "confidence": "high" }]\`
- **CLOSED / OFF DAYS:** If a day has NO solid colored shift cells for the target staff (all cells are white/blank, or marked \`休\` / \`休み\` / \`OFF\` / \`定休\`), set \`"off": true\` and \`"sessions": []\`.
  Example off day: \`{ "dayIndex": 2, "dayJP": "水", "date": 30, "off": true, "sessions": [] }\`.
- "start" and "end": 24-hour "HH:MM" format. Wrap past midnight to "00:00", "01:00", "02:00", "03:00".
- "shop": "Kashihara" (red/自店), "Sakurai" (pink/桜井), or "Kashihara / Sakurai".`;
}

export function buildDirectMyJpPrompt({
  staffName = '',
  staffColumnNumber = '',
  extraInstructions = '',
  currentMonth = '',
  currentStartDate = '',
  cropInfo = '',
}) {
  const colText = String(staffColumnNumber || '').trim() || '3';
  const nameText = staffName.trim() || 'アウン';
  const monthText = currentMonth || `${new Date().getMonth() + 1}月`;
  const startText = currentStartDate || '(read from Monday row)';

  return `You are a precision shift-schedule OCR assistant. Read the attached shift-grid image${cropInfo ? ` (${cropInfo})` : ''} and output the FINAL schedule directly in BOTH Burmese and Japanese format.

### TARGET VALUES
- Staff column name: ${nameText}
- Table column #: ${colText} (Col 1 = Date/Time axis, Col 2 = 1st staff column, Col 3 = 2nd staff column)
- Month hint: ${monthText}
- Start date hint: ${startText}
${extraInstructions.trim() ? `- Extra notes: ${extraInstructions.trim()}` : ''}

### CRITICAL READING RULES
1. Re-verify the repeated header row inside EVERY day block so you never drift left or right.
2. Each day block has EXACTLY 19 hourly rows top-to-bottom: \`9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 0, 1, 2, 3\`.
3. **START & END HOUR RULE (NO +1, EXCEPT 2:00 → 3:00):**
   - start = FIRST colored cell's exact hour label
   - end = LAST colored cell's exact hour label (do NOT add +1!)
   - **ONLY EXCEPTION:** if the last colored cell is \`2\` (02:00), set **end = \`03:00\`** (store closing time).
   - Example: red \`11..16\` → \`11:00-16:00\` (NOT 17:00!)
   - Example: red \`17..18\` → \`17:00-18:00\` (NOT 19:00!)
   - Example: red \`17..2\` → \`17:00-03:00\` (exception: \`2\` → \`03:00\`)
4. Color legend: solid RED (自店) = Kashihara / 橿原, solid PINK/MAGENTA (桜井) = Sakurai / 桜井. Ignore white/blank cells.
5. **SPLIT / 2-SHIFT DAYS (VERY IMPORTANT):** If there is ANY uncolored white gap between two colored blocks on the same day, output them as **2 separate shifts** joined with \` / \` (NEVER merge across a white gap!).
   - Example: red \`9..14\`, white gap \`15..17\`, red \`18..2\`
   - Burmese: \`(<date>)သောကြာ- [Kashihara] မနက် 9:00 - နေ့လယ် 2:00 / [Kashihara] ညနေ 6:00 - မနက် 3:00\`
   - Japanese: \`<date>(金)- [橿原] 09:00-14:00 / [橿原] 18:00-03:00\`
6. **CLOSED / OFF DAYS:** If a day has NO solid colored shift cells for the target staff (white/blank, or 休/休み/OFF), write \`ပိတ်\` (Burmese) and \`休み\` (Japanese). Never skip a day — always output all 7 days (Mon → Sun).
7. Burmese time period mapping (12-hour format):
   - \`00:00–11:59\` → \`မနက်\` (00 = 12)
   - \`12:00–15:59\` → \`နေ့လယ်\` (12 = 12, 13 = 1, 14 = 2, 15 = 3)
   - \`16:00–18:59\` → \`ညနေ\` (16 = 4, 17 = 5, 18 = 6)
   - \`19:00–23:59\` → \`ည\` (19 = 7, 20 = 8, 21 = 9, 22 = 10, 23 = 11)

### EXACT OUTPUT FORMAT (Return ONLY these two formatted blocks)

🇲🇲 Burmese:
<Burmese Month> <start> to <end> - <year> အချိန်ဇယား

(<date>)တနင်္လာ- [Kashihara] <period> <h>:00 - <period> <h>:00
(<date>)အင်္ဂါ- ပိတ်
(<date>)ဗုဒ္ဓဟူး- ...
(<date>)ကြာသပတေး- ...
(<date>)သောကြာ- ...
(<date>)စနေ- ...
(<date>)တနင်္ဂနွေ- ...

🇯🇵 日本語:
<Month> <start>日 〜 <end>日 シフト表

<date>(月)- [橿原] HH:00-HH:00
<date>(火)- 休み
<date>(水)- ...
<date>(木)- ...
<date>(金)- ...
<date>(土)- ...
<date>(日)- ...`;
}

function getOrderedGeminiModels(preferredModel) {
  if (!preferredModel || preferredModel === 'auto') return GEMINI_MODELS;
  return [preferredModel, ...GEMINI_MODELS.filter((m) => m !== preferredModel)];
}

function getOrderedGroqModels(preferredModel) {
  let saved = '';
  try {
    saved = localStorage.getItem(GROQ_DISCOVERED_LS_KEY) || '';
  } catch {
    saved = '';
  }
  const base =
    preferredModel && preferredModel !== 'auto'
      ? [preferredModel, saved, ...GROQ_VISION_MODELS]
      : [saved, ...GROQ_VISION_MODELS];
  return Array.from(new Set(base.filter(Boolean)));
}

async function callGemini({ apiKey, model, prompt, imageDataUrl, signal }) {
  const parts = [{ text: prompt }];
  if (imageDataUrl) {
    const [header, data] = imageDataUrl.split(',');
    const mimeType = header?.match(/data:(.*);base64/)?.[1] || 'image/jpeg';
    parts.push({ inline_data: { mime_type: mimeType, data } });
  }

  const timed = createTimedSignal(signal);
  try {
    const generationConfig = {
      responseMimeType: 'application/json',
      temperature: 0,
    };
    // Cap thinking tokens on Flash models so dense grid OCR stays fast instead of timing out.
    if (!model.includes('lite')) {
      generationConfig.thinkingConfig = { thinkingBudget: 512 };
    }

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        signal: timed.signal,
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          contents: [{ role: 'user', parts }],
          generationConfig,
        }),
      },
    );

    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }

    if (!response.ok) {
      throw makeApiError(
        data?.error?.message || `Gemini request failed (HTTP ${response.status})`,
        response.status,
      );
    }

    const text =
      data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
    if (!text) {
      throw new Error('Gemini returned an empty response.');
    }

    return parseJsonResponse(text);
  } finally {
    timed.cleanup();
  }
}

async function callGroq({ apiKey, model, prompt, imageDataUrl, signal }) {
  const content = [{ type: 'text', text: prompt }];
  if (imageDataUrl) {
    content.push({ type: 'image_url', image_url: { url: imageDataUrl } });
  }

  const timed = createTimedSignal(signal);
  try {
    const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      signal: timed.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        max_tokens: 4096,
        temperature: 0,
        messages: [{ role: 'user', content }],
      }),
    });

    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }

    if (!response.ok) {
      throw makeApiError(
        data?.error?.message || `Groq request failed (HTTP ${response.status})`,
        response.status,
      );
    }

    const raw = data?.choices?.[0]?.message?.content || '';
    if (!raw) {
      throw new Error('Groq returned an empty response.');
    }

    return parseJsonResponse(raw);
  } finally {
    timed.cleanup();
  }
}

async function discoverGroqVisionModel(apiKey, signal) {
  const timed = createTimedSignal(signal, 15_000);
  try {
    const response = await fetch('https://api.groq.com/openai/v1/models', {
      signal: timed.signal,
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (!response.ok) return null;
    const data = await response.json();
    const ids = (data?.data || [])
      .map((m) => m.id)
      .filter((id) => id && !/whisper|tts|orpheus|guard|safeguard|embed/i.test(id));

    const preferredMatch = GROQ_VISION_MODELS.find((m) => ids.includes(m));
    if (preferredMatch) return preferredMatch;
    const visionMatch = ids.find((id) => /vision|scout|maverick|llama-4|vl/i.test(id));
    return visionMatch || ids[0] || null;
  } finally {
    timed.cleanup();
  }
}

export async function extractScheduleFromImage({
  provider,
  apiKey,
  preferredModel = 'auto',
  imageDataUrl,
  staffName = '',
  staffColumnNumber = '',
  extraInstructions = '',
  currentMonth = '',
  currentStartDate = '',
  signal,
  onStatus,
  onAttemptFailed,
}) {
  if (!apiKey?.trim()) {
    throw new Error(`Enter a ${provider === 'gemini' ? 'Gemini' : 'Groq'} API key first.`);
  }
  if (!imageDataUrl) {
    throw new Error('Paste or upload a schedule image first.');
  }

  const prompt = buildScheduleExtractionPrompt({
    staffName,
    staffColumnNumber,
    extraInstructions,
    currentMonth,
    currentStartDate,
  });

  if (provider === 'gemini') {
    const models = getOrderedGeminiModels(preferredModel);
    return withModelFallback({
      provider: 'gemini',
      models,
      run: (model) => {
        if (signal?.aborted) throw new Error('Cancelled by user');
        return callGemini({ apiKey: apiKey.trim(), model, prompt, imageDataUrl, signal });
      },
      onAttempt: (model, idx, total) => onStatus?.(`Trying Gemini (${idx}/${total}): ${model}…`),
      onFailure: (model, kind, err) => {
        onAttemptFailed?.({ provider: 'gemini', model, kind, message: err?.message || String(err) });
        onStatus?.(`Skipped ${model} (${kind}): ${err?.message || 'failed'}`);
      },
    });
  }

  const models = getOrderedGroqModels(preferredModel);
  try {
    return await withModelFallback({
      provider: 'groq',
      models,
      run: (model) => {
        if (signal?.aborted) throw new Error('Cancelled by user');
        return callGroq({ apiKey: apiKey.trim(), model, prompt, imageDataUrl, signal });
      },
      onAttempt: (model, idx, total) => onStatus?.(`Trying Groq (${idx}/${total}): ${model}…`),
      onFailure: (model, kind, err) => {
        onAttemptFailed?.({ provider: 'groq', model, kind, message: err?.message || String(err) });
        onStatus?.(`Skipped ${model} (${kind}): ${err?.message || 'failed'}`);
      },
    });
  } catch (error) {
    if (!error.allNotFound || signal?.aborted) throw error;
    onStatus?.('All Groq models not found — auto-discovering vision model…');
    const discovered = await discoverGroqVisionModel(apiKey.trim(), signal);
    if (!discovered || models.includes(discovered)) throw error;

    const result = await callGroq({
      apiKey: apiKey.trim(),
      model: discovered,
      prompt,
      imageDataUrl,
      signal,
    });
    try {
      localStorage.setItem(GROQ_DISCOVERED_LS_KEY, discovered);
    } catch {
      // Ignore storage errors.
    }
    return {
      result,
      usedModel: discovered,
      attempts: [...(error.attempts || []), { model: discovered, status: 'ok', discovered: true }],
    };
  }
}
