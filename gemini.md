# GEMINI.md — God Eyes Project Instructions

## Project Overview

This repository contains the **God Eyes** white-label tutorial platform:

- **`app/`** — Flutter mobile app (`god_eyes`, package name `com.god_eyes`, Flutter **3.50.3** / Dart **3.14.3**).
- **`backend/`** — Next.js **16** admin dashboard (React 19, Tailwind CSS v4, DaisyUI, shadcn/ui, Firebase Admin).
- **`old_app/`** — Legacy reference only; do not edit unless asked.

---

## Claude Code–Style UI & Working Flow

Follow a disciplined, concise, terminal-native agent workflow on every task:

1. **Explore First**
   - Read the target files and existing components before proposing or making edits.
   - Search narrowly; never guess paths, imports, theme tokens, or APIs.

2. **Think & Plan (for non-trivial tasks)**
   - Briefly state the plan before multi-file changes or UI redesigns.
   - For simple 1–2 file fixes, go straight to the edit.

3. **Keep Edits Minimal & Consistent**
   - Make the smallest clean change that solves the task.
   - Do not refactor unrelated code, reformat untouched lines, or overwrite secrets/URLs without confirmation.
   - Preserve the existing visual language:
     - **`app/`**: Reuse `AppTheme`, `AppColors`, `AppAppearance`, and `Motion` (`lib/shared/animation/motion.dart`).
     - **`backend/`**: Reuse existing Tailwind, DaisyUI, and `src/infrastructure/shadcn/components/ui/*` primitives.

4. **UI Verification Loop**
   - Build clear visual hierarchy: consistent spacing, alignment, contrast (light & dark themes), empty/loading/error states, and mobile/desktop responsiveness.
   - Keep interactive feedback crisp (press scale, transitions, disabled/loading states on buttons, clear toast/inline errors).
   - After editing UI, check analyzer/type errors and confirm no broken imports or layout overflows.

5. **Verify Before Reporting Done**
   - Run targeted checks (`dart analyze <files>` or `npm run lint` / typecheck) after code changes.
   - Report exact results—never claim a fix works without checking.

6. **Concise Output Format**
   - Lead with what changed or what was found.
   - Use clickable file links and short bullet points or tables.
   - Flag any untouched items, warnings, or follow-ups clearly at the end.

---

## Claude Frontend & Mobile UI Skills

Apply the following Claude Code UI skills and checklists whenever building or modifying screens in **`backend/`** (web) or **`app/`** (Flutter mobile).

### 1. Official & Local Claude UI Plugins / Skills

| Skill / Plugin | Source | Purpose |
| :--- | :--- | :--- |
| **`frontend-design`** | `claude-plugins-official` (`anthropics/skills@frontend-design`) | Production-grade, intentional UI direction—avoids generic AI templates, weak hierarchy, and bland defaults. |
| **`theme-examples`** | `claude-plugins-official` | Reference patterns for cohesive color tokens, surface contrast, and light/dark theme switching. |
| **`playground`** | `claude-plugins-official` | Interactive visual prototyping and rapid UI layout checks before committing changes. |
| **`project-artifact`** | `claude-plugins-official` | Packaging rich visual demos, walkthroughs, and interactive UI previews. |
| **`code-simplifier`** | `claude-plugins-official` | Keeping UI components readable, small, and free of redundant wrappers. |
| **`android-widget-builder`** | Local Claude skill (`.claude/skills/.trash`) | Android home-screen widget layout and platform constraints. |
| **`iphone-widget-builder`** | Local Claude skill (`.claude/skills/.trash`) | iOS WidgetKit layout and safe-area constraints. |

### 2. Frontend UI Skills (`backend/` — Next.js, React, Tailwind v4, DaisyUI, shadcn/ui)

- **`frontend-design` (Aesthetic Direction)**
  - Commit to a clear visual direction before coding (typography pairing, surface palette, spacing scale, border radius).
  - Avoid generic boilerplate layouts; match existing **God Eyes** admin aesthetics.
- **`senior-frontend` (Component Engineering & State)**
  - Handle all UI states explicitly: loading, empty, error, disabled, and success.
  - Reuse shared components (`src/infrastructure/shadcn/components/ui/*`, `src/infrastructure/app/components/*`) before creating new ones.
  - Keep client/server boundaries clean in Next.js App Router.
- **`ui-ux-pro-max` (Accessibility & Responsiveness)**
  - Ensure strong WCAG contrast in both light and dark themes.
  - Support keyboard navigation, visible focus states, semantic labels, and `aria-*` attributes.
  - Verify layouts cleanly across desktop and narrow viewports with no horizontal overflow.
- **`design-system` / `impeccable` (Visual Audit & Polish)**
  - Keep spacing rhythm, typography hierarchy, icon sizes, and radii consistent across cards, tables, modals, and forms.
  - Check long text truncation, badge alignment, and button hierarchy (primary vs secondary vs destructive).

### 3. Mobile UI Skills (`app/` — Flutter, Android & iOS)

- **`mobile-ui-design` (Mobile-First Layout & Ergonomics)**
  - Design for thumb zones, notches, status bars, and bottom navigation bars (`SafeArea`).
  - Keep touch targets at least **48×48 dp** with clear visual tap feedback (`PressScale`, ink ripples, `tapHaptic()`).
  - Handle small screens and large system font scales (`textScaler`) without `RenderFlex overflow` errors.
- **Platform Conventions & Navigation**
  - Respect Android Material 3 and iOS Cupertino behaviors (`appPageTransitions`, back gestures, system nav bar brightness).
  - Use existing motion constants (`Motion.fast`, `Motion.normal`, `Motion.curve`) so transitions stay smooth on GPU.
- **Mobile State Completeness & Theme Parity**
  - Handle offline/no-connection states, loading spinners/shimmers, empty lists, error messages, and pull-to-refresh gracefully.
  - Always test readability and contrast in both **light** and **dark** modes via `AppTheme`, `AppColors`, and `AppAppearance`.
- **Execution Checklist for Every Mobile Screen**
  1. Confirm screen flow and state list (loading, empty, error, loaded).
  2. Reuse `AppTheme` / `AppColors` / `AppAppearance` tokens—avoid hardcoded hex colors.
  3. Build responsive scroll/flex layouts with safe overflow handling.
  4. Verify with `dart analyze <changed files>`.

---

## Common Commands

### Flutter App (`app/`)
```powershell
# Analyze specific changed files
dart analyze lib/path/to/file.dart

# Regenerate launcher icon & native splash screen
dart run flutter_launcher_icons
dart run flutter_native_splash:create

# Run app on connected device / emulator
flutter run
```

### Admin Backend (`backend/`)
```powershell
# Start dev server
npm run dev

# Lint / production build
npm run lint
npm run build
```

---

## Repo Conventions & Gotchas

- **White-label sync:** Keep default appearance/text values in `backend/src/modules/appearance/types/appearance_types.ts` aligned with `app/lib/shared/appearance/app_appearance.dart`.
- **Flutter 3.50.3 / Dart 3.14.3:**
  - `package:firebase_core/firebase_core.dart` exports `FirebaseService`; use `hide FirebaseService` where importing the local `FirebaseService`.
  - Import `CupertinoPageTransitionsBuilder` explicitly from `package:flutter/cupertino.dart`.
  - Android builds use `Gradle 9.3.1`, `AGP 9.1.1`, `Kotlin 2.4.10`, and Kotlin's `compilerOptions { jvmTarget.set(JvmTarget.JVM_17) }` DSL (not `kotlinOptions`).
- **Secrets:** Never commit `.env*`, `*-adminsdk-*.json`, `key.properties`, or `*.jks` files.
- **Emulator performance:** On low-core machines, keep AVD RAM at `2–3 GB`, CPU cores at `2`, and GPU acceleration on `Hardware` (or use a physical Android device over USB).
