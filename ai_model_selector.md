# AI Auto Model Selection & Fallback Flow

Reference guide extracted from this repository's `backend/` AI services (`gemini_service.ts`, `groq_service.ts`, `model_fallback.ts`) for reuse in another project (specifically **image → schedule** generation with Gemini or Groq).

---

## 1. Source Files in This Repo

- `backend/src/infrastructure/ai/services/model_fallback.ts` — Shared retry, error classification, and in-memory cooldown logic
- `backend/src/infrastructure/ai/services/gemini_service.ts` — Gemini client, model priority list, usage tracking, and prompts
- `backend/src/infrastructure/ai/services/groq_service.ts` — Groq client, preferred model list, auto-discovery, and prompts
- `backend/src/infrastructure/ai/services/tutorial_prompt.ts` — Structured Markdown/HTML prompt builder + fence cleanup
- `backend/src/infrastructure/ai/services/description_prompt.ts` — Length-controlled plain-text prompt + sentence truncation safeguard
- `backend/src/app/api/ai/generate-component/route.ts` — JSON schema prompt pattern + code-fence cleanup

---

## 2. Auto Model Selection & Fallback Flow

```mermaid
flowchart TD
    A[Incoming AI Request] --> B[Build ordered model list]
    B --> C[Filter out models currently on cooldown]
    C --> D{Any ready models?}
    D -- Yes --> E[Use ready models in order]
    D -- No --> F[Fallback: try full list anyway]
    E --> G[Try next model]
    F --> G
    G --> H{Success?}
    H -- Yes --> I[Return response]
    H -- No --> J[Classify error]
    J --> K{Failure kind}
    K -- fatal --> L[Throw immediately - do not switch]
    K -- rate_limit / daily_quota / overloaded / not_found --> M[Start in-memory cooldown]
    M --> N{More models left?}
    N -- Yes --> G
    N -- No --> O{Groq & ALL returned not_found?}
    O -- Yes --> P[Call client.models.list, filter chat models, pick first match, retry & save]
    O -- No --> Q[Throw: All models unavailable]
```

### How Cooldowns Work

- Stored in memory on `globalThis.__aiModelCooldowns` as a `Map<string, number>` keyed by `${provider}::${model}` -> expiration timestamp (`ms`).
- If **every** model is currently on cooldown, the full list is tried anyway (cooldown is treated as a hint, the API is the source of truth).
- `withModelFallback()` has **no Firebase dependency** — you can copy `model_fallback.ts` directly into another project.

### Failure Classification Table

| Failure Kind | Detection Rule | Cooldown Duration | Switch Model? |
| :--- | :--- | :--- | :--- |
| `rate_limit` | HTTP `429` or `/RESOURCE_EXHAUSTED\|quota\|rate.?limit/i` | Parsed `retry in ...` / `try again in ...` + `1s`, else **1 min** | Yes |
| `daily_quota` | Same as above + `/per ?day\|daily\|PerDay/i` | **Gemini:** until midnight Pacific (`America/Los_Angeles`)<br>**Groq:** parsed retry time, else **60 min** | Yes |
| `overloaded` | HTTP `500`, `502`, `503`, `504` or `/overloaded\|high demand\|unavailable/i` | **30 sec** | Yes |
| `not_found` | HTTP `404` or `/model_not_found\|is not found for API version\|not supported for generateContent/i` | **60 min** | Yes |
| `fatal` | Everything else (invalid API key, bad request, JSON parse error) | None | No (throw immediately) |

---

## 3. Model Priority Lists

### Gemini (`gemini_service.ts`)
1. `gemini-flash-latest` (primary)
2. `gemini-2.5-flash`
3. `gemini-flash-lite-latest`
4. `gemini-2.5-flash-lite`

### Groq (`groq_service.ts`)
1. Configured model from DB/settings (default: `llama-3.3-70b-versatile`)
2. Remaining models from `PREFERRED_MODELS`:
   - `llama-3.3-70b-versatile`
   - `openai/gpt-oss-120b`
   - `openai/gpt-oss-20b`
   - `llama-3.1-8b-instant`
   - `meta-llama/llama-4-scout-17b-16e-instruct`

**Extra Groq auto-discovery:** If **every** model returns `model_not_found`, the service calls `client.models.list()`, excludes non-chat models matching `/whisper|tts|orpheus|guard|safeguard|embed/i`, picks the first matching preferred (or available) model, retries once, and saves it as the new default.

---

## 4. Prompt & Output Reliability Patterns

1. **Strict JSON output**
   - On **Gemini**, set `generationConfig: { responseMimeType: 'application/json' }`.
   - On **Groq**, strip accidental markdown fences before `JSON.parse()`:
     ```ts
     const cleaned = raw
       .replace(/^```(?:json|text|markdown)?\s*/i, '')
       .replace(/\s*```$/i, '')
       .trim();
     ```
2. **Prevent reasoning models from consuming the token budget**
   - On **Gemini**, for short outputs pass `thinkingConfig: { thinkingBudget: 0 }`.
   - On **Groq**, for `gpt-oss` models pass `reasoning_effort: 'low'` and give extra `max_tokens` headroom.
3. **Avoid wrapping outputs in code fences**
   - Explicitly instruct: *"Return ONLY a valid JSON object ... No markdown fences, no commentary outside JSON."*

---

## 5. Ready-to-Use Prompt: Image → Schedule

Copy this prompt into your new project:

```text
You are a schedule extraction assistant.
Read the attached image carefully and extract every schedule item (events, classes, shifts, tasks, or timetable entries) shown in it.

Rules:
- Transcribe dates, days, start/end times, titles, locations, and notes accurately as shown in the image.
- Use 24-hour "HH:mm" format for times (e.g., "09:00", "14:30"). If a time is missing, use "".
- Use "YYYY-MM-DD" for dates if shown; otherwise put the day name (e.g., "Monday") in "day" and leave "date" as "".
- Do NOT invent or guess missing entries. If text is unreadable, omit it or mark it clearly in "notes".
- Sort items chronologically by date/day, then startTime.
- Return ONLY a valid JSON object matching the exact schema below. No markdown fences, no commentary outside JSON.

Schema:
{
  "title": "Schedule title from the image, or empty string",
  "timezone": "Timezone if shown, or empty string",
  "items": [
    {
      "day": "Monday",
      "date": "",
      "startTime": "09:00",
      "endTime": "10:30",
      "title": "Event or subject name",
      "location": "Room/venue if shown, else empty string",
      "notes": "Extra details (instructor, status, etc.) if shown, else empty string"
    }
  ]
}
```

---

## 6. Porting Notes for Vision (Image Input)

The current `backend/` only sends **text**. When adding pasted image support in your new project:

### Gemini (all 4 Flash models support images natively)
```ts
const model = client.getGenerativeModel({
  model: name,
  generationConfig: { responseMimeType: 'application/json' },
});

const result = await model.generateContent([
  { text: SCHEDULE_PROMPT },
  { inlineData: { mimeType: imageMimeType, data: imageBase64 } },
]);

return JSON.parse(result.response.text().trim());
```

### Groq (use vision-capable models only)
> **Important:** Text-only models (`llama-3.3-70b-versatile`, `openai/gpt-oss-*`, `llama-3.1-8b-instant`) will fail on image inputs. Keep your Groq fallback list limited to vision models (for example, `meta-llama/llama-4-scout-17b-16e-instruct`).

```ts
const completion = await client.chat.completions.create({
  model: name,
  max_tokens: 2048,
  messages: [
    {
      role: 'user',
      content: [
        { type: 'text', text: SCHEDULE_PROMPT },
        {
          type: 'image_url',
          image_url: { url: `data:${imageMimeType};base64,${imageBase64}` },
        },
      ],
    },
  ],
});

const raw = (completion.choices[0]?.message?.content ?? '')
  .trim()
  .replace(/^```(?:json)?\s*/i, '')
  .replace(/\s*```$/i, '')
  .trim();

return JSON.parse(raw);
```
