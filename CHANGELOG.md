# Changelog

All notable changes to the MedicineBank Data platform will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## Policy

- **Neurology Introduction lectures are out of curriculum.** Introduction 1 and Introduction 2 must never be
  added to `quizzes/`, listed in the index, or shipped in any batch. The validator rejects them by name.

## [3.4.0] - 2026-12-17

### Added
- **Lecture quizzes (`quiz.html`)**: an MCQ hub and runner for the Medicine 2 recordings. One quiz per
  lecture, a practice mode with instant feedback and an exam mode with feedback at the end, per-question
  evidence (timestamped recording link, short transcript excerpt, or source attribution for bank and
  past-exam items), per-question review, missed-only retry, keyboard 1-4 / Enter, and a deep link
  (`quiz.html?q=<quiz_id>`). Progress is stored in `localStorage` only.
- **Quiz content contract (`quizzes/SCHEMA.md`) and validator (`quiz-validate.mjs`)**: one JSON file per
  lecture plus a generated `quizzes/index.json` manifest. The validator enforces four distinct options,
  a valid answer key, no "all of the above", answer-letter spread, the correct option not being the
  longest more than 55% of the time, evidence on every question, attribution on bank / past-exam items,
  excerpt length limits, and no raw transcript files in the bundle. `--release` refuses to build while
  any quiz is still `demo` or `staged`.
- **Header entry point**: a Quizzes link in the curriculum header.
- **Clean URL**: `/quiz` routes to `/quiz.html` via 404.html.

### Changed
- **Service worker** (`medicinebank-v3.5`): `quiz.html` is precached, and `/quizzes/*` uses
  network-first with a cache fallback so corrected questions are never served stale.
- **CI**: `test-verification.mjs` gains Suite 49, which runs the quiz validator and checks the page
  contract, so a malformed quiz file blocks a deploy.

## [3.3.0] - 2026-10-23

### Fixed
- **Move Deck Flow**: Resolved `PGRST204 Could not find the 'academic_year' column of 'materials'` by finding/auto-creating the `lectures` container for the target academic year (`year_of_view`) and updating `lecture_id` along with caption JSON metadata and normalized columns.
- **Swipe Touch Handlers**: Resolved `TypeError: null is not an object (evaluating 'dayViewport.clientWidth')` by guarding `mainEl` touch listeners and validating `dayViewport` and `dateBig` before animating.
- **Deck & Card Inspector**: Fixed `ReferenceError: zip is not defined` by loading archive blob asynchronously (`const zip = await JSZip.loadAsync(blob)`) before querying `collection.anki21b` / `collection.anki2` databases.
- **Default Year Bug**: Corrected `adminUploadYearSelect` defaulting to `'second year'`; now dynamically defaults to `currentYear || 'first year'`.
- **Database Schema Mismatch**: Fixed repo `schema.sql` to match production reality (text display-name uploaders, anon-compatible RLS policies, nullable semester without default, and ON DELETE CASCADE on foreign keys).
- **Client Syntax**: Fixed missing listener closure brace in `flash.html` `cramLapsedBtn`.

### Added
- **Single Write Path (`saveMaterialRow`)**: Unified helper in `js/supabaseClient.js` used by Publish, Edit Material, Move Deck, Inspector, and flashmake uploads with automated fallback retry when normalized columns are absent (`PGRST204` / `42703`).
- **File Size Gate**: Single source of truth `MAX_FLASH_UPLOAD_BYTES = 50 * 1024 * 1024` (50 MB standard Supabase limit) enforcing client-side validation before network transmission in `index.html` and `flashmake.html`.
- **Enhanced Error Surfacing**: Standardized console logging and user toasts surfacing `error.code` and `error.message`, with HTTP 413 / payload-too-large mapping to clear human-readable limit notices.
- **Curriculum Cache Invalidation**: Explicit cache invalidation (`delete curriculumHierarchyData[oldYear]`, `delete curriculumHierarchyData[newYear]`) on deck move.
- **Automated Verification Suite 43**: Added 31 test checks covering `saveMaterialRow` fallback execution, size gate constraints, full 5-year coverage, and DOM null guards (suite now passes 726/726 checks).

### Security
- **Security Hardening Proposal**: Formulated comprehensive architectural migration plan (`security_hardening_proposal.md`) for Supabase Auth, `profiles.role` RBAC, and `public.is_admin_or_editor()` RLS policy enforcement.
