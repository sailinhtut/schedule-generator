# Precision Shift-Schedule OCR & Roster-Generation Prompt

Use the prompt below with a vision-capable LLM alongside your shift-grid image (such as `image_3e94ed.jpg`).

## Copy-Paste Prompt

```text
You are a precision shift-schedule OCR and roster-generation assistant. Scan the attached shift-grid image and generate a verified schedule.

### Step 1: Legend & Grid Calibration (Do not skip)
1. Identify the date blocks/rows (e.g., 28 (月) through 3 (日)), the time axis, and every staff column header (preserve Japanese names/kanji/katakana as shown; flag any unreadable or clipped column).
2. Read the bottom color legend (e.g., 自店/red, 研修/blue, 教育/yellow, 本部/cyan, 早退/pink, 鍵開け/outlined, etc.) and any numeric thresholds/notes at the bottom.
3. Treat any cell with a solid color fill or border highlight as an active/assigned/unavailable block according to the legend; mark ambiguous or low-resolution cells as `UNCERTAIN` instead of guessing.

### Step 2: Schedule Output
Produce:
1. **Per-Staff Weekly Summary Table**: Staff Name | Total Hours (compare against `週時間` if visible; flag mismatches) | Shifts Count | Active Days | Confidence Notes.
2. **Day-by-Day Schedule**: Grouped by date (`28 (月)` → `3 (日)`), listing Staff, Shift Window (start–end), Shift Type/Color Code, and Notes.
3. **Audit & Exceptions List**: Every clipped column, low-DPI cell, legend mismatch, or `UNCERTAIN` slot that needs human review.
4. **Machine-Readable JSON** (at the end, no trailing commas):
   ```json
   {
     "week_range": "",
     "legend": {},
     "days": [
       {
         "date": "",
         "shifts": [
           { "staff": "", "start": "HH:MM", "end": "HH:MM", "code": "", "confidence": "high|uncertain" }
         ]
       }
     ],
     "exceptions": []
   }
   ```

### Accuracy Rules
- Never interpolate across a gap unless the cells are visibly contiguous.
- If the image is too compressed to read hourly boundaries reliably, state which exact columns/rows fail confidence before generating downstream assignments.
```

## Practical Workflow Tips for Compressed Grid Images
- **Resolution is the bottleneck:** In dense weekly grids, vertical hourly labels and right-edge columns are easily compressed or cropped. Running a single pass often causes off-by-one hour errors.
- **Recommended workflow:** Crop the image horizontally into **2–3 bands** (e.g., days `28–30`, `31–2`, and `3 + legend/週時間`) or run a quick OpenCV/Python color-mask pass first to extract `(day, staff_col, hour, rgb)` coordinates, then feed that table to the LLM.
- **App schema alignment:** Paste a sample JSON/CSV export or field list from `https://schedule-generator-gray.vercel.app/` into the `Machine-Readable JSON` section so the output maps 1:1 with zero reformatting.