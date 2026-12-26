import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildDirectMyJpPrompt,
  buildScheduleExtractionPrompt,
} from './ai/aiService.js';
import { parseJsonResponse } from './ai/modelFallback.js';
import { cropImageStrip } from './utils/imageCrop.js';
import {
  clearPersistedImage,
  loadPersistedImage,
  savePersistedImage,
} from './utils/imageStore.js';
import {
  DAYS_JP,
  DAYS_MY,
  DEFAULT_SCHEDULE,
  DEFAULT_SESSION,
  HOURS_12,
  HOURS_24,
  MINUTES,
  MONTHS_JP,
  MONTHS_MY,
  PERIODS,
  SHOPS_EN,
  SHOPS_JP,
  buildScheduleOutput,
  convert24ToBurmese,
  getMonthIndex,
  getShopLabel,
  mapExtractedToAppState,
  normalizeShopIndex,
} from './utils/scheduleMapper.js';

const LS_KEY = 'shift_schedule_v4';
const AI_INPUTS_LS_KEY = 'shift_schedule_ai_inputs_v1';
const DEFAULT_STAFF_NAME = 'テッ';
// Counts ALL table columns from left edge: Col 1 = Date/Time axis, Col 2 = 佐竹, Col 3 = テッ
const DEFAULT_STAFF_COL_NUMBER = '3';
const DEFAULT_EXTRA_NOTES = `Month is ${new Date().getMonth() + 1}月, red=Kashihara, pink=Sakurai`;

function readSavedState() {
  try {
    const value = localStorage.getItem(LS_KEY);
    return value ? JSON.parse(value) : null;
  } catch {
    return null;
  }
}

function readSavedAiInputs() {
  try {
    const value = localStorage.getItem(AI_INPUTS_LS_KEY);
    return value ? JSON.parse(value) : {};
  } catch {
    return {};
  }
}

function makeDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export default function App() {
  const initial = useMemo(readSavedState, []);
  const savedAiInputs = useMemo(readSavedAiInputs, []);

  const [mode, setMode] = useState(initial?.meta?.mode === 'jp' ? 'jp' : 'my');
  const [monthIndex, setMonthIndex] = useState(() => {
    if (typeof initial?.meta?.monthIndex === 'number') return initial.meta.monthIndex;
    return getMonthIndex(initial?.meta?.month || '');
  });
  const [startDate, setStartDate] = useState(initial?.meta?.startDate || '9');
  const [days, setDays] = useState(() => {
    if (!initial?.days?.length) return DEFAULT_SCHEDULE;
    return initial.days.map((d) => ({
      off: Boolean(d.off),
      sessions: (d.sessions?.length ? d.sessions : [DEFAULT_SESSION]).map((s) => ({
        ...DEFAULT_SESSION,
        ...s,
        shop: SHOPS_EN[normalizeShopIndex(s.shop)],
      })),
    }));
  });

  const [hasOutput, setHasOutput] = useState(false);
  const [outputView, setOutputView] = useState('both'); // 'active' | 'both'
  const [toast, setToast] = useState({ message: '', type: 'success' });

  // Image scan state (server handles API keys, model fallback, and built-in system prompt)
  const [image, setImage] = useState(null);
  const [imageName, setImageName] = useState('');
  const [croppedPreview, setCroppedPreview] = useState(null); // { dataUrl, width, height, originalWidth, originalHeight, leftPct, widthPct }
  const [cropEnabled, setCropEnabled] = useState(
    savedAiInputs.cropEnabled !== false,
  );
  const [cropLeftPct, setCropLeftPct] = useState(
    typeof savedAiInputs.cropLeftPct === 'number' ? savedAiInputs.cropLeftPct : 0,
  );
  const [cropWidthPct, setCropWidthPct] = useState(
    typeof savedAiInputs.cropWidthPct === 'number' ? savedAiInputs.cropWidthPct : 24,
  );
  const [imageFullscreen, setImageFullscreen] = useState(false);
  const [fullscreenSrc, setFullscreenSrc] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const [provider, setProvider] = useState(
    savedAiInputs.provider === 'groq' ? 'groq' : 'gemini',
  );
  const [staffName, setStaffName] = useState(
    savedAiInputs.staffName?.trim() || DEFAULT_STAFF_NAME,
  );
  const [staffColumnNumber, setStaffColumnNumber] = useState(
    String(savedAiInputs.staffColumnNumber ?? '').trim() || DEFAULT_STAFF_COL_NUMBER,
  );
  const [extraNotes, setExtraNotes] = useState(
    savedAiInputs.extraNotes?.trim() || DEFAULT_EXTRA_NOTES,
  );
  const [aiLoading, setAiLoading] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [scanLogs, setScanLogs] = useState([]);
  const [scanNotice, setScanNotice] = useState(null); // { type: 'success' | 'error' | 'info', message: string, detail?: string }
  const [showImportBox, setShowImportBox] = useState(false);
  const [importText, setImportText] = useState('');

  const fileInputRef = useRef(null);
  const toastTimerRef = useRef(null);
  const abortControllerRef = useRef(null);
  const scanTimerRef = useRef(null);

  const isJP = mode === 'jp';
  const months = isJP ? MONTHS_JP : MONTHS_MY;
  const monthInfo = monthIndex >= 0 && monthIndex < 12 ? months[monthIndex] : null;
  const daysInMonth = monthInfo?.days || 31;

  const myOutput = useMemo(
    () => buildScheduleOutput(days, startDate, monthIndex, 'my'),
    [days, startDate, monthIndex],
  );
  const jpOutput = useMemo(
    () => buildScheduleOutput(days, startDate, monthIndex, 'jp'),
    [days, startDate, monthIndex],
  );

  const activeOutput = isJP ? jpOutput : myOutput;

  useEffect(() => {
    document.body.classList.toggle('jp-mode', isJP);
  }, [isJP]);

  useEffect(() => {
    const numericStart = Math.min(Number(startDate) || 1, daysInMonth);
    if (String(numericStart) !== String(startDate)) setStartDate(String(numericStart));
  }, [daysInMonth, startDate]);

  useEffect(() => {
    try {
      localStorage.setItem(
        LS_KEY,
        JSON.stringify({
          meta: {
            month: monthInfo?.v || '',
            monthIndex,
            startDate,
            mode,
          },
          days,
        }),
      );
    } catch {
      // Storage may be unavailable in restricted browser contexts.
    }
  }, [monthInfo, monthIndex, startDate, mode, days]);

  useEffect(() => {
    try {
      localStorage.setItem(
        AI_INPUTS_LS_KEY,
        JSON.stringify({
          provider,
          staffName,
          staffColumnNumber,
          extraNotes,
          cropEnabled,
          cropLeftPct,
          cropWidthPct,
        }),
      );
    } catch {
      // Ignore storage errors.
    }
  }, [provider, staffName, staffColumnNumber, extraNotes, cropEnabled, cropLeftPct, cropWidthPct]);

  // Restore persisted schedule image from IndexedDB on page load.
  useEffect(() => {
    let active = true;
    loadPersistedImage().then((record) => {
      if (!active || !record?.dataUrl) return;
      setImage(record.dataUrl);
      setImageName(record.name || 'saved-schedule.png');
    });
    return () => {
      active = false;
    };
  }, []);

  // Regenerate live cropped strip preview whenever image or crop settings change.
  useEffect(() => {
    if (!image || !cropEnabled) {
      setCroppedPreview(null);
      return;
    }
    let cancelled = false;
    cropImageStrip(image, { leftPct: cropLeftPct, widthPct: cropWidthPct })
      .then((result) => {
        if (!cancelled) setCroppedPreview(result);
      })
      .catch(() => {
        if (!cancelled) setCroppedPreview(null);
      });
    return () => {
      cancelled = true;
    };
  }, [image, cropEnabled, cropLeftPct, cropWidthPct]);

  const showToast = useCallback((message, type = 'success') => {
    setToast({ message, type });
    window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToast({ message: '', type: 'success' });
    }, type === 'error' ? 4000 : 2200);
  }, []);

  const handleImageFile = useCallback(
    async (file) => {
      if (!file) return;
      if (!file.type.startsWith('image/')) {
        const msg = isJP ? '画像ファイルを選択してください。' : 'Please select or paste an image file.';
        setScanNotice({ type: 'error', message: msg });
        showToast(msg, 'error');
        return;
      }
      const dataUrl = await makeDataUrl(file);
      const nextName = file.name || 'pasted-schedule.png';
      setImage(dataUrl);
      setImageName(nextName);
      savePersistedImage(dataUrl, nextName);
      setScanNotice(null);
      showToast(isJP ? '画像を読み込みました' : 'Image ready');
    },
    [isJP, showToast],
  );

  // Close fullscreen image viewer with Escape key.
  useEffect(() => {
    if (!imageFullscreen) return;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setImageFullscreen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [imageFullscreen]);

  // Global paste listener so Ctrl+V works anywhere on the page.
  useEffect(() => {
    const onWindowPaste = (event) => {
      const items = Array.from(event.clipboardData?.items || []);
      const imgItem = items.find((entry) => entry.type.startsWith('image/'));
      if (!imgItem) return;
      event.preventDefault();
      handleImageFile(imgItem.getAsFile());
    };
    window.addEventListener('paste', onWindowPaste);
    return () => window.removeEventListener('paste', onWindowPaste);
  }, [handleImageFile]);

  function updateDay(index, patch) {
    setDays((current) => current.map((day, i) => (i === index ? { ...day, ...patch } : day)));
  }

  function updateSession(dayIndex, sessionIndex, patch) {
    setDays((current) =>
      current.map((day, i) => {
        if (i !== dayIndex) return day;
        return {
          ...day,
          sessions: day.sessions.map((session, si) => {
            if (si !== sessionIndex) return session;
            const next = { ...session, ...patch };
            // Keep JP 24h changes mirrored to Burmese 12h+period fields when editing JP side.
            if ('startH24' in patch) {
              const converted = convert24ToBurmese(patch.startH24);
              next.startH = converted.hour12;
              next.startP = converted.period;
            }
            if ('endH24' in patch) {
              const converted = convert24ToBurmese(patch.endH24);
              next.endH = converted.hour12;
              next.endP = converted.period;
            }
            return next;
          }),
        };
      }),
    );
  }

  function addSession(dayIndex) {
    setDays((current) =>
      current.map((day, i) =>
        i === dayIndex ? { ...day, sessions: [...day.sessions, { ...DEFAULT_SESSION }] } : day,
      ),
    );
  }

  function removeSession(dayIndex, sessionIndex) {
    setDays((current) =>
      current.map((day, i) => {
        if (i !== dayIndex || day.sessions.length <= 1) return day;
        return { ...day, sessions: day.sessions.filter((_, si) => si !== sessionIndex) };
      }),
    );
  }

  function generateSchedule() {
    setHasOutput(true);
    window.setTimeout(
      () => document.getElementById('outputCard')?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
      0,
    );
  }

  async function copyText(text, label = 'Copied') {
    await navigator.clipboard.writeText(text);
    showToast(label);
  }

  async function sendToTelegram(textOverride) {
    const token = import.meta.env.VITE_TELEGRAM_BOT_TOKEN;
    const chatId = import.meta.env.VITE_TELEGRAM_CHAT_ID;
    const text = (textOverride ?? activeOutput.text).trim();
    if (!text) {
      window.alert(isJP ? 'まずスケジュールを生成してください。' : 'Generate a schedule first.');
      return;
    }
    if (!token || !chatId) {
      window.alert('Telegram is not configured. Set VITE_TELEGRAM_BOT_TOKEN and VITE_TELEGRAM_CHAT_ID.');
      return;
    }
    const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text }),
    });
    const data = await response.json();
    if (!data.ok) throw new Error(data.description || 'Telegram request failed');
  }

  function downloadCroppedImage() {
    const src = cropEnabled && croppedPreview ? croppedPreview.dataUrl : image;
    if (!src) return;
    const link = document.createElement('a');
    link.href = src;
    const suffix =
      cropEnabled && croppedPreview
        ? `crop-${croppedPreview.leftPct}-${croppedPreview.leftPct + croppedPreview.widthPct}.png`
        : 'schedule.png';
    link.download = `shift-${suffix}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    showToast(isJP ? '画像を保存しました' : 'Cropped image downloaded');
  }

  async function copyPromptInstruction() {
    const cropNote =
      cropEnabled && croppedPreview
        ? `Cropped strip ${croppedPreview.leftPct}%–${croppedPreview.leftPct + croppedPreview.widthPct}% (${croppedPreview.width}×${croppedPreview.height}px)`
        : 'Full image';
    const targetLines = [
      '### TARGET VALUES (from app inputs)',
      `- Image: ${cropNote}`,
      `- Staff column name: ${staffName.trim() || '(auto)'}`,
      `- Table column #: ${String(staffColumnNumber || '').trim() || '(auto)'} (Col 1 = Date/Time, Col 2 = 1st staff, Col 3 = 2nd staff)`,
      `- Extra notes: ${extraNotes.trim() || '(none)'}`,
      `- Month: ${monthInfo?.v || '(auto)'}`,
      `- Start date: ${startDate || '(auto)'}`,
    ].join('\n');

    const prompt = `${targetLines}\n\n${buildScheduleExtractionPrompt({
      staffName,
      staffColumnNumber,
      extraInstructions: extraNotes,
      currentMonth: monthInfo?.v || '',
      currentStartDate: startDate,
    })}`;
    await navigator.clipboard.writeText(prompt);
    showToast(isJP ? 'JSONプロンプトをコピーしました' : 'JSON prompt copied with target values');
  }

  async function copyDirectMyJpPrompt() {
    const cropInfo =
      cropEnabled && croppedPreview
        ? `cropped strip ${croppedPreview.leftPct}%–${croppedPreview.leftPct + croppedPreview.widthPct}%`
        : '';
    const prompt = buildDirectMyJpPrompt({
      staffName,
      staffColumnNumber,
      extraInstructions: extraNotes,
      currentMonth: monthInfo?.v || '',
      currentStartDate: startDate,
      cropInfo,
    });
    await navigator.clipboard.writeText(prompt);
    showToast(isJP ? 'MY+JP直接プロンプトをコピーしました' : 'Direct MY+JP prompt copied');
  }

  function applyImportedText() {
    if (!importText.trim()) {
      const msg = isJP ? 'AIの出力テキストを貼り付けてください。' : 'Paste the AI JSON response first.';
      setScanNotice({ type: 'error', message: msg });
      showToast(msg, 'error');
      return;
    }
    try {
      const parsed = parseJsonResponse(importText);
      const mapped = mapExtractedToAppState(parsed, days, {
        extraNotes,
        currentMonthIndex: monthIndex,
      });
      if (mapped.filledCount === 0) {
        throw new Error(
          isJP
            ? '有効なシフト日が見つかりませんでした。'
            : 'No shift days found in the pasted JSON.',
        );
      }
      if (mapped.monthIndex >= 0) setMonthIndex(mapped.monthIndex);
      if (mapped.startDate) setStartDate(mapped.startDate);
      setDays(mapped.days);
      setHasOutput(false);
      setShowImportBox(false);
      setImportText('');

      const colNote = parsed?.columnJustification ? ` · ${parsed.columnJustification}` : '';
      const doneMsg = isJP
        ? `取り込み完了${colNote}！内容を確認して「保存して生成する」を押してください。`
        : `Imported${colNote}! Month, start date & all 7 days filled and saved. Review and click "Save and Generate".`;
      setScanLogs((logs) => [...logs, { kind: 'success', text: doneMsg }]);
      setScanNotice({ type: 'success', message: doneMsg });
      showToast(isJP ? '取り込み完了' : 'Imported — Review & Save');
      window.setTimeout(
        () => document.getElementById('scheduleRows')?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
        60,
      );
    } catch (error) {
      const errMsg = error?.message || 'Could not parse pasted text as JSON.';
      setScanNotice({ type: 'error', message: errMsg });
      showToast(errMsg, 'error');
    }
  }

  function cancelScan() {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    window.clearInterval(scanTimerRef.current);
    setAiLoading(false);
    setScanLogs((logs) => [...logs, { kind: 'info', text: 'Cancelled by user.' }]);
    setScanNotice({
      type: 'error',
      message: isJP ? 'スキャンをキャンセルしました。' : 'Scan cancelled. You can adjust settings and retry.',
    });
    showToast(isJP ? 'キャンセルしました' : 'Scan cancelled', 'error');
  }

  async function scanAndAutoFill() {
    if (!image) {
      const msg = isJP
        ? '先に画像を貼り付けるか選択してください。'
        : 'Please paste or upload a schedule image first.';
      setScanNotice({ type: 'error', message: msg });
      showToast(msg, 'error');
      return;
    }

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    const startedAt = Date.now();
    setElapsedSec(0);
    setAiLoading(true);
    setScanNotice(null);

    let imageToSend = image;
    let initialLog = `Sending full image to ${provider === 'gemini' ? 'Gemini' : 'Groq'} (Col #${staffColumnNumber || '?'} / ${staffName || 'auto'})…`;
    if (cropEnabled) {
      try {
        const strip =
          croppedPreview ||
          (await cropImageStrip(image, { leftPct: cropLeftPct, widthPct: cropWidthPct }));
        imageToSend = strip.dataUrl;
        initialLog = `Sending cropped strip ${strip.leftPct}%–${strip.leftPct + strip.widthPct}% (${strip.width}×${strip.height}px) to ${provider === 'gemini' ? 'Gemini' : 'Groq'} (Col #${staffColumnNumber || '?'} / ${staffName || 'auto'})…`;
      } catch {
        // Fallback to original image if canvas crop fails.
      }
    }
    setScanLogs([{ kind: 'info', text: initialLog }]);

    window.clearInterval(scanTimerRef.current);
    scanTimerRef.current = window.setInterval(() => {
      setElapsedSec(((Date.now() - startedAt) / 1000).toFixed(1));
    }, 100);

    try {
      const response = await fetch('/api/extract-schedule', {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider,
          imageDataUrl: imageToSend,
          staffName,
          staffColumnNumber,
          extraInstructions: extraNotes,
          currentMonth: monthInfo?.v || '',
          currentStartDate: startDate,
        }),
      });

      const contentType = response.headers.get('content-type') || '';
      if (!contentType.includes('ndjson')) {
        let payload = null;
        try {
          payload = await response.json();
        } catch {
          payload = null;
        }
        if (!response.ok || !payload?.ok) {
          throw new Error(payload?.error || `Failed to scan image (HTTP ${response.status}).`);
        }
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let finalEvent = null;

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          let event;
          try {
            event = JSON.parse(trimmed);
          } catch {
            continue;
          }

          if (event.type === 'status') {
            setScanLogs((logs) => [...logs, { kind: 'info', text: event.message }]);
          } else if (event.type === 'attempt') {
            setScanLogs((logs) => [
              ...logs,
              {
                kind: 'error',
                text: `[${event.provider} · ${event.model}] ${event.kind}: ${event.message}`,
              },
            ]);
          } else if (event.type === 'done' || event.type === 'error') {
            finalEvent = event;
          }
        }
      }

      if (!finalEvent) {
        throw new Error('Server closed the stream unexpectedly before finishing.');
      }
      if (finalEvent.type === 'error' || !finalEvent.ok) {
        throw new Error(finalEvent.error || 'Failed to scan schedule image.');
      }

      const mapped = mapExtractedToAppState(finalEvent.data, days, {
        extraNotes,
        currentMonthIndex: monthIndex,
      });
      if (mapped.filledCount === 0) {
        throw new Error(
          isJP
            ? '画像からスケジュールを読み取れませんでした。鮮明な画像をお試しください。'
            : 'Could not find any schedule days in the image. Please try a clearer image.',
        );
      }

      if (mapped.monthIndex >= 0) setMonthIndex(mapped.monthIndex);
      if (mapped.startDate) setStartDate(mapped.startDate);
      setDays(mapped.days);
      setHasOutput(false);

      const took = ((Date.now() - startedAt) / 1000).toFixed(1);
      const colNote = finalEvent.data?.columnJustification
        ? ` · ${finalEvent.data.columnJustification}`
        : '';
      setScanLogs((logs) => [
        ...logs,
        {
          kind: 'success',
          text: `Done in ${took}s using ${finalEvent.provider} (${finalEvent.usedModel})${colNote}`,
        },
      ]);

      const doneMsg = isJP
        ? `完了 (${took}秒 · ${finalEvent.usedModel})！内容を確認して「保存して生成する」を押してください。`
        : `Done in ${took}s (${finalEvent.usedModel})! Month, start date & all 7 days filled and saved. Review and click "Save and Generate".`;
      setScanNotice({ type: 'success', message: doneMsg });
      showToast(isJP ? '入力完了 — 内容を確認してください' : 'Done — Review & click Save and Generate');

      window.setTimeout(
        () => document.getElementById('scheduleRows')?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
        60,
      );
    } catch (error) {
      if (controller.signal.aborted) return;
      const errMsg = error?.message || (isJP ? '画像の読み取りに失敗しました。' : 'Failed to scan schedule image.');
      setScanLogs((logs) => [...logs, { kind: 'error', text: errMsg }]);
      setScanNotice({ type: 'error', message: errMsg });
      showToast(errMsg, 'error');
    } finally {
      window.clearInterval(scanTimerRef.current);
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setAiLoading(false);
    }
  }

  function handleDrop(event) {
    event.preventDefault();
    setDragOver(false);
    handleImageFile(event.dataTransfer?.files?.[0]);
  }

  function clearSavedData() {
    if (!window.confirm('Clear all saved data and reset to defaults?')) return;
    localStorage.removeItem(LS_KEY);
    window.location.reload();
  }

  return (
    <>
      <div className="gh-topbar">
        <div className="gh-topbar-inner">
          <div className="gh-brand">
            <div className="gh-brand-icon">🥕</div>
            <div className="gh-brand-text">
              <span className="gh-brand-name">Carrot Schedule Generator</span>
              {/* <span className="gh-brand-repo">For H❤️</span> */}
            </div>
          </div>
          <div className="mode-switcher">
            <button
              className={`mode-btn ${mode === 'my' ? 'active-my' : ''}`}
              onClick={() => setMode('my')}
            >
              🇲🇲 Myanmar
            </button>
            <button
              className={`mode-btn ${mode === 'jp' ? 'active-jp' : ''}`}
              onClick={() => setMode('jp')}
            >
              🇯🇵 日本語
            </button>
          </div>
        </div>
      </div>

      <div className="container">
        <div className="page-header">
          <h1>Shift Schedule Generator</h1>
          <p>
            <span className="sub-my">အလုပ်ချိန်ဇယားပြုလုပ်ရာနေရာ</span>
            <span className="sub-jp">シフトスケジュール作成ツール</span>
          </p>
        </div>

        {/* Simple Image Input & Generate Box */}
        <div className="gh-box ai-box">
          <div className="gh-box-header">
            <span className="gh-box-title">
              <span className="lbl-my">✦ Image Auto-Fill</span>
              <span className="lbl-jp">✦ 画像自動入力</span>
            </span>
            <div className="provider-switcher" role="group" aria-label="AI provider">
              <button
                type="button"
                className={provider === 'gemini' ? 'active' : ''}
                onClick={() => setProvider('gemini')}
              >
                Gemini
              </button>
              <button
                type="button"
                className={provider === 'groq' ? 'active' : ''}
                onClick={() => setProvider('groq')}
              >
                Groq
              </button>
            </div>
          </div>

          <div className="gh-box-body">
            <div
              className={`image-drop ${dragOver ? 'drag-over' : ''} ${image ? 'has-image' : ''}`}
              onClick={() => {
                if (image) {
                  setFullscreenSrc(cropEnabled && croppedPreview ? croppedPreview.dataUrl : image);
                  setImageFullscreen(true);
                } else {
                  fileInputRef.current?.click();
                }
              }}
              onDragOver={(event) => {
                event.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={handleDrop}
            >
              {image ? (
                <div className="image-preview-wrap">
                  <img
                    src={cropEnabled && croppedPreview ? croppedPreview.dataUrl : image}
                    alt="Schedule input preview"
                  />
                  {cropEnabled && croppedPreview && (
                    <span className="crop-preview-tag">
                      Strip {croppedPreview.leftPct}%–{croppedPreview.leftPct + croppedPreview.widthPct}% · {croppedPreview.width}×{croppedPreview.height}px
                    </span>
                  )}
                </div>
              ) : (
                <div>
                  <strong>
                    <span className="lbl-my">Paste schedule image (Ctrl+V)</span>
                    <span className="lbl-jp">シフト画像を貼り付け (Ctrl+V)</span>
                  </strong>
                  <span>
                    <span className="lbl-my">or drag & drop / click to choose a file</span>
                    <span className="lbl-jp">またはドラッグ＆ドロップ／クリックして選択</span>
                  </span>
                </div>
              )}
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={(event) => handleImageFile(event.target.files?.[0])}
              />
            </div>

            {imageName && (
              <div className="image-name">
                <span>{imageName}</span>
                <div style={{ display: 'flex', gap: 10 }}>
                  <button
                    type="button"
                    className="image-action-link"
                    onClick={downloadCroppedImage}
                  >
                    ⬇ {isJP ? '保存' : 'Download'}
                  </button>
                  <button
                    type="button"
                    className="image-action-link"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    {isJP ? '変更' : 'Replace'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      abortControllerRef.current?.abort();
                      setImage(null);
                      setImageName('');
                      setCroppedPreview(null);
                      clearPersistedImage();
                      setImageFullscreen(false);
                      setFullscreenSrc('');
                      setScanNotice(null);
                      setScanLogs([]);
                    }}
                  >
                    {isJP ? '削除' : 'Remove'}
                  </button>
                </div>
              </div>
            )}

            {image && (
              <div className="crop-panel">
                <div className="crop-panel-head">
                  <label className="crop-toggle">
                    <input
                      type="checkbox"
                      checked={cropEnabled}
                      onChange={(event) => setCropEnabled(event.target.checked)}
                    />
                    <span>{isJP ? 'AIに送る範囲を切り抜く（精度UP・高速）' : 'Crop strip for AI (sharper & faster)'}</span>
                  </label>
                  <div className="crop-presets">
                    <button
                      type="button"
                      className={cropEnabled && cropLeftPct === 0 && cropWidthPct === 24 ? 'active' : ''}
                      onClick={() => {
                        setCropEnabled(true);
                        setCropLeftPct(0);
                        setCropWidthPct(24);
                      }}
                    >
                      Left 24%
                    </button>
                    <button
                      type="button"
                      className={cropEnabled && cropLeftPct === 0 && cropWidthPct === 35 ? 'active' : ''}
                      onClick={() => {
                        setCropEnabled(true);
                        setCropLeftPct(0);
                        setCropWidthPct(35);
                      }}
                    >
                      Left 35%
                    </button>
                    <button
                      type="button"
                      className={!cropEnabled ? 'active' : ''}
                      onClick={() => setCropEnabled(false)}
                    >
                      Full
                    </button>
                  </div>
                </div>
                {cropEnabled && (
                  <div className="crop-sliders">
                    <label>
                      <span>Start: {cropLeftPct}%</span>
                      <input
                        type="range"
                        min="0"
                        max="80"
                        step="1"
                        value={cropLeftPct}
                        onChange={(event) => {
                          const nextLeft = Number(event.target.value);
                          setCropLeftPct(nextLeft);
                          if (nextLeft + cropWidthPct > 100) {
                            setCropWidthPct(Math.max(8, 100 - nextLeft));
                          }
                        }}
                      />
                    </label>
                    <label>
                      <span>Width: {cropWidthPct}%</span>
                      <input
                        type="range"
                        min="10"
                        max={100 - cropLeftPct}
                        step="1"
                        value={cropWidthPct}
                        onChange={(event) => setCropWidthPct(Number(event.target.value))}
                      />
                    </label>
                  </div>
                )}
              </div>
            )}

            <div className="ai-grid" style={{ marginTop: 8 }}>
              <label>
                Staff column name &amp; table col #
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 84px', gap: 6 }}>
                  <input
                    value={staffName}
                    onChange={(event) => setStaffName(event.target.value)}
                    placeholder="e.g. テッ"
                  />
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={staffColumnNumber}
                    onChange={(event) => setStaffColumnNumber(event.target.value)}
                    placeholder="Col #"
                    title="Count all columns from left edge: Col 1 = Date/Time, Col 2 = 佐竹, Col 3 = テッ"
                  />
                </div>
                <span className="ai-hint">Col 1 = Date/Time · Col 2 = 佐竹 · Col 3 = テッ</span>
              </label>
              <label>
                Extra notes (optional)
                <input
                  value={extraNotes}
                  onChange={(event) => setExtraNotes(event.target.value)}
                  placeholder="e.g. Month is 4月, red=Kashihara, pink=Sakurai"
                />
                <span className="ai-hint">Used to fill Month &amp; color legend</span>
              </label>
            </div>

            <div className="ai-action-row">
              <button
                className="generate-btn ai-generate"
                onClick={scanAndAutoFill}
                disabled={aiLoading || !image}
              >
                {aiLoading
                  ? isJP
                    ? `読み取り中… (${elapsedSec}s)`
                    : `Scanning… (${elapsedSec}s)`
                  : isJP
                    ? `✦ 生成して自動入力する (${provider === 'gemini' ? 'Gemini' : 'Groq'})`
                    : `✦ Generate & Auto-Fill (${provider === 'gemini' ? 'Gemini' : 'Groq'})`}
              </button>
              {aiLoading && (
                <button type="button" className="cancel-scan-btn" onClick={cancelScan}>
                  {isJP ? 'キャンセル' : 'Cancel'}
                </button>
              )}
              {!aiLoading && scanNotice?.type === 'error' && image && (
                <button type="button" className="retry-scan-btn" onClick={scanAndAutoFill}>
                  {isJP ? '再試行' : 'Retry'}
                </button>
              )}
            </div>

            <div className="ai-tools-row">
              <button type="button" className="ai-tool-btn" onClick={copyPromptInstruction}>
                ⧉ {isJP ? 'JSONプロンプト' : 'Copy JSON Prompt'}
              </button>
              <button type="button" className="ai-tool-btn" onClick={copyDirectMyJpPrompt}>
                ⧉ {isJP ? 'MY+JP直接出力' : 'Copy MY+JP Prompt'}
              </button>
              <button
                type="button"
                className={`ai-tool-btn ${showImportBox ? 'active' : ''}`}
                onClick={() => setShowImportBox((v) => !v)}
              >
                ⤓ {isJP ? 'AI出力を取込' : 'Import AI Result'}
              </button>
            </div>

            {showImportBox && (
              <div className="ai-import-box">
                <textarea
                  value={importText}
                  onChange={(event) => setImportText(event.target.value)}
                  placeholder='Paste the JSON output from another AI chat here (markdown ```json fences are OK)…'
                />
                <div className="ai-import-actions">
                  <button type="button" className="copy-btn" onClick={() => setShowImportBox(false)}>
                    {isJP ? '閉じる' : 'Cancel'}
                  </button>
                  <button type="button" className="retry-scan-btn" onClick={applyImportedText}>
                    ✓ {isJP ? '読み込んで自動入力' : 'Apply & Fill Fields'}
                  </button>
                </div>
              </div>
            )}

            {scanLogs.length > 0 && (
              <div className="scan-log" role="log" aria-live="polite">
                {scanLogs.map((entry, idx) => (
                  <div key={idx} className={`scan-log-line scan-log-${entry.kind}`}>
                    {entry.kind === 'success' ? '✓ ' : entry.kind === 'error' ? '✕ ' : '› '}
                    {entry.text}
                  </div>
                ))}
              </div>
            )}

            {scanNotice && (
              <div
                className={`ai-alert ${
                  scanNotice.type === 'success' ? 'ai-alert-success' : 'ai-alert-error'
                }`}
              >
                {scanNotice.type === 'success' ? '✓ ' : '⚠ Failed: '}
                {scanNotice.message}
              </div>
            )}
          </div>
        </div>

        {/* Basic Info */}
        <div className="gh-box">
          <div className="gh-box-header">
            <span className="gh-box-title">
              <span className="lbl-my">Basic Info</span>
              <span className="lbl-jp">基本情報</span>
            </span>
          </div>
          <div className="gh-box-body">
            <div className="grid-2" style={{ marginBottom: 0 }}>
              <div className="field">
                <label>
                  <span className="lbl-my">Month · လ</span>
                  <span className="lbl-jp">月</span>
                </label>
                <select
                  id="monthSelect"
                  value={monthIndex >= 0 ? String(monthIndex) : ''}
                  onChange={(event) =>
                    setMonthIndex(event.target.value === '' ? -1 : Number(event.target.value))
                  }
                >
                  <option value="">
                    — {isJP ? '選択してください' : 'မရွေးချယ်ရသေးပါ'} —
                  </option>
                  {months.map((item) => (
                    <option key={item.index} value={String(item.index)}>
                      {item.l}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>
                  <span className="lbl-my">Start Date · စတင်သည့်ရက်</span>
                  <span className="lbl-jp">開始日</span>
                </label>
                <select
                  id="startDateInput"
                  value={startDate}
                  onChange={(event) => setStartDate(event.target.value)}
                >
                  {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((day) => (
                    <option key={day} value={String(day)}>
                      {day}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
        </div>

        {/* Weekly Schedule Editor */}
        <div className="gh-box">
          <div className="gh-box-header">
            <span className="gh-box-title">
              <span className="lbl-my">Weekly Schedule · အပတ်စဉ်အချိန်ဇယား</span>
              <span className="lbl-jp">週間スケジュール</span>
            </span>
          </div>
          <div className="gh-box-body">
            <div id="scheduleRows">
              {days.map((day, dayIndex) => {
                const rowDate = activeOutput.rows[dayIndex]?.date || String(startDate);
                const isOverflow = Boolean(activeOutput.rows[dayIndex]?.overflow);
                return (
                <div className={`day-block ${day.off ? 'is-off' : ''}`} key={dayIndex}>
                  <div className="day-header">
                    <div className="day-header-left">
                      <span
                        className={`day-date-badge ${isOverflow ? 'is-overflow' : ''}`}
                      >
                        <span className="lbl-my">{rowDate}</span>
                        <span className="lbl-jp">{rowDate}日</span>
                      </span>
                      <div className="day-badge">
                        <span className="badge-my">{DAYS_MY[dayIndex]}</span>
                        <span className="badge-jp">{DAYS_JP[dayIndex]}曜日</span>
                      </div>
                      <label className="off-toggle">
                        <input
                          type="checkbox"
                          checked={day.off}
                          onChange={(event) => updateDay(dayIndex, { off: event.target.checked })}
                        />
                        <div className="toggle-btn"></div>
                        <span className="off-label">
                          <span className="lbl-my">ပိတ်</span>
                          <span className="lbl-jp">休み</span>
                        </span>
                      </label>
                    </div>
                    <button className="add-session-btn" onClick={() => addSession(dayIndex)}>
                      <span className="lbl-my">+ Add Session</span>
                      <span className="lbl-jp">+ シフト追加</span>
                    </button>
                  </div>
                  <div className="sessions-wrapper">
                    {day.sessions.map((session, sessionIndex) => {
                      const shopIndex = normalizeShopIndex(session.shop);
                      const shopList = isJP ? SHOPS_JP : SHOPS_EN;
                      return (
                        <div className="session-row" key={sessionIndex}>
                          <span className="session-num">Session {sessionIndex + 1}</span>
                          <select
                            className="shop-select"
                            value={String(shopIndex)}
                            onChange={(event) =>
                              updateSession(dayIndex, sessionIndex, {
                                shop: SHOPS_EN[Number(event.target.value)],
                              })
                            }
                          >
                            {shopList.map((shopLabel, idx) => (
                              <option key={shopLabel} value={String(idx)}>
                                {shopLabel}
                              </option>
                            ))}
                          </select>
                          <div className="time-group">
                            <div className="wrap-my time-select-wrap">
                              <select
                                className="mini-select"
                                value={session.startH}
                                onChange={(event) =>
                                  updateSession(dayIndex, sessionIndex, {
                                    startH: event.target.value,
                                  })
                                }
                              >
                                {HOURS_12.map((hour) => (
                                  <option key={hour}>{hour}</option>
                                ))}
                              </select>
                              <span className="time-sep">:</span>
                              <select
                                className="period-select"
                                value={session.startP}
                                onChange={(event) =>
                                  updateSession(dayIndex, sessionIndex, {
                                    startP: event.target.value,
                                  })
                                }
                              >
                                {PERIODS.map((period) => (
                                  <option key={period}>{period}</option>
                                ))}
                              </select>
                            </div>
                            <div className="wrap-jp time-select-wrap">
                              <select
                                className="mini-select"
                                value={session.startH24}
                                onChange={(event) =>
                                  updateSession(dayIndex, sessionIndex, {
                                    startH24: event.target.value,
                                  })
                                }
                              >
                                {HOURS_24.map((hour) => (
                                  <option key={hour}>{hour}</option>
                                ))}
                              </select>
                              <span className="time-sep">:</span>
                              <select
                                className="jp-min-select"
                                value={session.startM}
                                onChange={(event) =>
                                  updateSession(dayIndex, sessionIndex, {
                                    startM: event.target.value,
                                  })
                                }
                              >
                                {MINUTES.map((minute) => (
                                  <option key={minute}>{minute}</option>
                                ))}
                              </select>
                            </div>
                          </div>
                          <div className="time-group">
                            <span className="arrow-sep">→</span>
                            <div className="wrap-my time-select-wrap">
                              <select
                                className="mini-select"
                                value={session.endH}
                                onChange={(event) =>
                                  updateSession(dayIndex, sessionIndex, {
                                    endH: event.target.value,
                                  })
                                }
                              >
                                {HOURS_12.map((hour) => (
                                  <option key={hour}>{hour}</option>
                                ))}
                              </select>
                              <span className="time-sep">:</span>
                              <select
                                className="period-select"
                                value={session.endP}
                                onChange={(event) =>
                                  updateSession(dayIndex, sessionIndex, {
                                    endP: event.target.value,
                                  })
                                }
                              >
                                {PERIODS.map((period) => (
                                  <option key={period}>{period}</option>
                                ))}
                              </select>
                            </div>
                            <div className="wrap-jp time-select-wrap">
                              <select
                                className="mini-select"
                                value={session.endH24}
                                onChange={(event) =>
                                  updateSession(dayIndex, sessionIndex, {
                                    endH24: event.target.value,
                                  })
                                }
                              >
                                {HOURS_24.map((hour) => (
                                  <option key={hour}>{hour}</option>
                                ))}
                              </select>
                              <span className="time-sep">:</span>
                              <select
                                className="jp-min-select"
                                value={session.endM}
                                onChange={(event) =>
                                  updateSession(dayIndex, sessionIndex, {
                                    endM: event.target.value,
                                  })
                                }
                              >
                                {MINUTES.map((minute) => (
                                  <option key={minute}>{minute}</option>
                                ))}
                              </select>
                            </div>
                          </div>
                          <button
                            className="remove-session-btn"
                            style={{ visibility: day.sessions.length > 1 ? 'visible' : 'hidden' }}
                            onClick={() => removeSession(dayIndex, sessionIndex)}
                          >
                            −
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
                );
              })}
            </div>

            <div className="btn-actions">
              <button className="generate-btn" onClick={generateSchedule}>
                <span className="lbl-my">✦ Save and Generate · သိမ်းပြီး ဇယားပြုလုပ်ပါ</span>
                <span className="lbl-jp">✦ 保存して生成する</span>
              </button>
              <button className="reset-btn" onClick={clearSavedData}>
                <span className="lbl-my">↺ Reset to Defaults</span>
                <span className="lbl-jp">↺ リセット</span>
              </button>
            </div>
          </div>
        </div>

        {/* Output Card */}
        {hasOutput && (
          <div className="output-card visible" id="outputCard">
            <div className="output-header" style={{ flexWrap: 'wrap', gap: 10 }}>
              <div className="output-title">
                <span className="lbl-my">Generated Schedule</span>
                <span className="lbl-jp">生成されたスケジュール</span>
              </div>
              <div className="output-btn-group">
                <button
                  className="copy-btn"
                  onClick={() => setOutputView((v) => (v === 'both' ? 'active' : 'both'))}
                >
                  {outputView === 'both' ? 'Single View' : 'Show Both MY + JP'}
                </button>
                <button
                  className="copy-btn"
                  onClick={() => copyText(activeOutput.text, isJP ? 'JP Copied' : 'MY Copied')}
                >
                  Copy {isJP ? 'JP' : 'MY'}
                </button>
                <button
                  className="tg-btn"
                  onClick={() =>
                    sendToTelegram()
                      .then(() => showToast('Sent'))
                      .catch((error) => showToast(error.message, 'error'))
                  }
                >
                  Send to Telegram
                </button>
                <a
                  className="tg-btn tg-btn-outline"
                  href={import.meta.env.VITE_TELEGRAM_CHANNEL_URL || '#'}
                  target="_blank"
                  rel="noreferrer"
                  style={{ textDecoration: 'none' }}
                >
                  Visit Channel
                </a>
              </div>
            </div>

            <div className="output-content">
              {outputView === 'both' ? (
                <div className="dual-output-grid">
                  <div className="dual-output-col">
                    <div className="dual-output-head">
                      <span>🇲🇲 Burmese</span>
                      <button
                        className="copy-btn"
                        onClick={() => copyText(myOutput.text, 'MY Copied')}
                      >
                        Copy MY
                      </button>
                    </div>
                    <div className="output-text output-text-my">{myOutput.text}</div>
                  </div>
                  <div className="dual-output-col">
                    <div className="dual-output-head">
                      <span>🇯🇵 日本語</span>
                      <button
                        className="copy-btn"
                        onClick={() => copyText(jpOutput.text, 'JP Copied')}
                      >
                        Copy JP
                      </button>
                    </div>
                    <div className="output-text output-text-jp">{jpOutput.text}</div>
                  </div>
                </div>
              ) : (
                <div className="output-text">{activeOutput.text}</div>
              )}

              {activeOutput.rows.length > 0 && (
                <div className="preview-table-wrap">
                  <table className="preview-table">
                    <thead>
                      <tr>
                        <th>
                          <span className="lbl-my">Date</span>
                          <span className="lbl-jp">日</span>
                        </th>
                        <th>
                          <span className="lbl-my">Day</span>
                          <span className="lbl-jp">曜日</span>
                        </th>
                        <th>
                          <span className="lbl-my">Sessions</span>
                          <span className="lbl-jp">シフト</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {activeOutput.rows.map((row, index) => (
                        <tr key={index}>
                          <td className="date-cell" style={{ opacity: row.overflow ? 0.65 : 1 }}>
                            {row.date}
                          </td>
                          <td className="day-cell">{row.day}</td>
                          <td>
                            {row.isOff ? (
                              <span className="status-off">{isJP ? '休み' : 'ပိတ်'}</span>
                            ) : (
                              <div className="status-session">
                                {row.sessions.map((session, sessionIndex) => {
                                  const time = isJP
                                    ? `${session.startH}:${session.startM} → ${session.endH}:${session.endM}`
                                    : `${session.startP} ${session.startH}:${session.startM} → ${session.endP} ${session.endH}:${session.endM}`;
                                  return (
                                    <span className="session-chip" key={sessionIndex}>
                                      <span className="session-shop-tag">
                                        {getShopLabel(session.shop, isJP)}
                                      </span>
                                      <span className="session-time">{time}</span>
                                    </span>
                                  );
                                })}
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {image && !imageFullscreen && (
        <button
          type="button"
          className="image-fab-global"
          onClick={() => {
            setFullscreenSrc(image);
            setImageFullscreen(true);
          }}
          title={isJP ? '画像を全画面で表示' : 'View schedule image full screen'}
          aria-label="View schedule image full screen"
        >
          <span aria-hidden="true">⤢</span>
          <span>{isJP ? '画像' : 'Image'}</span>
        </button>
      )}

      {imageFullscreen && image && (
        <div
          className="image-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label="Full screen schedule image"
          onClick={() => setImageFullscreen(false)}
        >
          <button
            type="button"
            className="image-lightbox-close"
            onClick={() => setImageFullscreen(false)}
            aria-label="Close full screen image"
          >
            ✕ {isJP ? '閉じる (Esc)' : 'Close (Esc)'}
          </button>
          <img
            src={fullscreenSrc || image}
            alt="Full screen schedule preview"
            onClick={(event) => event.stopPropagation()}
          />
        </div>
      )}

      {toast.message && (
        <div
          id="saveToast"
          className={`show ${toast.type === 'error' ? 'toast-error' : ''} ${image && !imageFullscreen ? 'above-fab' : ''}`}
        >
          {toast.type === 'error' ? '⚠ ' : '✓ '}
          {toast.message}
        </div>
      )}
    </>
  );
}
