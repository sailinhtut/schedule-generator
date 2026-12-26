import { extractScheduleFromImage } from '../src/ai/aiService.js';

function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') {
    return Promise.resolve(req.body);
  }
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 15 * 1024 * 1024) {
        reject(new Error('Image payload is too large (max ~10MB).'));
      }
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('Invalid JSON request body.'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, statusCode, payload) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

function writeEvent(res, event) {
  if (res.writableEnded) return;
  res.write(`${JSON.stringify(event)}\n`);
}

export async function handleExtractScheduleRequest(req, res, env = process.env) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { ok: false, error: 'Method not allowed. Use POST.' });
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (error) {
    return sendJson(res, 400, { ok: false, error: error.message || 'Invalid request.' });
  }

  const {
    provider = 'gemini',
    imageDataUrl,
    staffName = '',
    staffColumnNumber = '',
    extraInstructions = '',
    currentMonth = '',
    currentStartDate = '',
  } = body || {};

  if (!imageDataUrl || typeof imageDataUrl !== 'string') {
    return sendJson(res, 400, { ok: false, error: 'Please paste or upload a schedule image first.' });
  }

  const geminiKey = (env.GEMINI_API_KEY || env.VITE_GEMINI_API_KEY || '').trim();
  const groqKey = (env.GROQ_API_KEY || env.VITE_GROQ_API_KEY || '').trim();

  if (!geminiKey && !groqKey) {
    return sendJson(res, 500, {
      ok: false,
      error: 'AI API key is not configured. Set GEMINI_API_KEY or GROQ_API_KEY in .env / Vercel Environment Variables.',
    });
  }

  // Stream live progress as NDJSON so the UI shows what is happening inside immediately.
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');

  const abortController = new AbortController();
  const onClose = () => {
    if (!res.writableEnded) abortController.abort(new Error('Client cancelled request'));
  };
  req.on?.('close', onClose);

  const order = provider === 'groq' ? ['groq', 'gemini'] : ['gemini', 'groq'];
  const keys = { gemini: geminiKey, groq: groqKey };
  const allAttempts = [];
  const errors = [];

  try {
    for (const currentProvider of order) {
      if (abortController.signal.aborted) break;
      const apiKey = keys[currentProvider];
      if (!apiKey) {
        writeEvent(res, {
          type: 'status',
          message: `Skipping ${currentProvider === 'gemini' ? 'Gemini' : 'Groq'} (API key not configured in env)`,
        });
        continue;
      }

      const label = currentProvider === 'gemini' ? 'Gemini' : 'Groq';
      writeEvent(res, { type: 'status', message: `Starting ${label} scan…` });

      try {
        const response = await extractScheduleFromImage({
          provider: currentProvider,
          apiKey,
          preferredModel: 'auto',
          imageDataUrl,
          staffName,
          staffColumnNumber,
          extraInstructions,
          currentMonth,
          currentStartDate,
          signal: abortController.signal,
          onStatus: (message) => writeEvent(res, { type: 'status', message }),
          onAttemptFailed: (attempt) => {
            allAttempts.push(attempt);
            writeEvent(res, { type: 'attempt', ...attempt });
          },
        });

        writeEvent(res, {
          type: 'done',
          ok: true,
          provider: currentProvider,
          usedModel: response.usedModel,
          data: response.result,
          attempts: allAttempts,
        });
        return;
      } catch (error) {
        if (abortController.signal.aborted) break;
        const msg = error?.message || 'failed';
        errors.push(`${label}: ${msg}`);
        writeEvent(res, {
          type: 'status',
          message: `${label} failed — ${msg}`,
        });
      }
    }

    if (abortController.signal.aborted) {
      return;
    }

    writeEvent(res, {
      type: 'error',
      ok: false,
      error: errors.join(' | ') || 'Failed to scan schedule image.',
      attempts: allAttempts,
    });
  } finally {
    req.off?.('close', onClose);
    if (!res.writableEnded) res.end();
  }
}

export default async function handler(req, res) {
  return handleExtractScheduleRequest(req, res, process.env);
}
