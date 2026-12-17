# Lecture quiz content contract (v1)

This folder holds the quiz content for **data.medicinebank.org/quiz.html**. One JSON file per
lecture recording, plus a generated `index.json` the page reads first.

**Two folders, one rule.** Source quiz files live in a private workspace folder outside this repository
(`private/quizzes/` in the staging workspace). They carry the transcript provenance, the source note, the
upload date, review state and every question, approved or not. This `quizzes/` folder is only the
**generated student export**: an allowlist built by `node quiz-validate.mjs --export`. Anything in a
public repo is public even if the page never renders it, so nothing private may be committed here.

`index.json` is generated too and must not be written by hand.

---

## 1. Files

```
quizzes/
  index.json                 generated manifest (do not edit)
  cardio-l1-pericardial-diseases.json one quiz per recording
  cardio-l4-hypertension.json
  _demo/                     fixtures used for staging only, never indexed in a release
```

**Never put raw source material in this folder.** No `.txt`, `.srt`, `.vtt`, audio or `.zip`.
The site ships only short excerpts (max 400 characters) and links. `quiz-validate.mjs` fails the
build if any of those file types appear here.

---

## 2. Quiz file

```json
{
  "schema": "mb-quiz/1",
  "quiz_id": "cardio-l1-pericardial-diseases",
  "status": "staged",
  "subject": "Cardiology",
  "lecture": {
    "lecture_no": 1,
    "title": "Pericardial Diseases",
    "date": "2026-09-20",
    "recording": {
      "provider": "youtube",
      "url": "https://www.youtube.com/watch?v=VIDEOID",
      "video_id": "VIDEOID"
    },
    "transcript": {
      "txt": "L01_Pericardial_diseases.txt",
      "srt": "L01_Pericardial_diseases.srt",
      "words": 8123,
      "srt_complete": false,
      "srt_last_s": 760
    }
  },
  "source_note": "One line on how the questions were written.",
  "questions": [ /* see below */ ]
}
```

| field | required | notes |
| --- | --- | --- |
| `schema` | yes | exactly `"mb-quiz/1"` |
| `quiz_id` | yes | lowercase letters, digits, hyphens; stable; used in `quiz.html?q=<quiz_id>` |
| `status` | yes | `demo` (fixture), `staged` (review), `published` (cleared for students) |
| `subject` | yes | `Neurology`, `Cardiology`, `Endocrinology` (hub tabs are built from this) |
| `lecture.lecture_no` | yes | integer, used for sorting |
| `lecture.title` | yes | the lecture name as students know it |
| `lecture.recording` | no | `null` when no recording exists; otherwise `provider` (`youtube`, `spotify`, `other`) + `url` |
| `lecture.transcript` | no | provenance only: which `.txt`/`.srt` the questions were written from, word count, and whether the `.srt` runs to the end (`srt_complete`, `srt_last_s` in seconds) |

`lecture.date` is the date the recording was uploaded, not the date the class was taught, and the site
does not display it anywhere. Do not relabel it as a class date; leave it out if it is not needed.

`srt_complete: false` tells the site that late-lecture timestamps may be missing, so the
content should fall back to `excerpt` evidence there instead of guessing a time.

---

## 3. Question

```json
{
  "id": "neuro-l1-q01",
  "origin": "lecture",
  "attribution": "Arcana Collection bank - t.me/Arcana_collection/4906",
  "stem": "Which finding does the lecturer describe as the earliest sign of ...?",
  "options": ["...", "...", "...", "..."],
  "answer": 2,
  "explanation": "One short paragraph: why the key is right and the others are wrong.",
  "evidence": {
    "kind": "recording",
    "start_s": 754,
    "end_s": 812,
    "url": "https://www.youtube.com/watch?v=VIDEOID&t=754s",
    "excerpt": "Short verbatim line from the lecture, max 400 characters.",
    "verified": true,
    "slide": 12,
    "note": "Optional caveat shown to the student."
  },
  "tags": ["stroke", "localisation"],
  "difficulty": "medium"
}
```

| field | required | notes |
| --- | --- | --- |
| `id` | yes | unique across the whole corpus; `"<quiz_id>-qNN"` |
| `origin` | yes | `lecture`, `arcana-bank`, `arcana-ai`, `past-exam`, `course-old` |
| `attribution` | when `origin` is not `lecture` | where the item comes from; shown to the student |
| `stem` | yes | max 600 chars; no "all of the above" style wording |
| `options` | yes | exactly 4, distinct, non-empty, max 240 chars each |
| `answer` | yes | integer `0`-`3`, index into `options` |
| `explanation` | yes | at least 25 chars; one paragraph |
| `evidence` | yes | see below |
| `tags` | no | strings |
| `difficulty` | no | `easy`, `medium`, `hard` |

### Evidence kinds

| kind | use it when | required fields |
| --- | --- | --- |
| `recording` | the point is in the recording and the timestamp is trustworthy | `start_s` (seconds) and either `url` or the quiz-level `lecture.recording.url`; `verified: true` |
| `excerpt` | the recording is missing, the transcript is corrupt/truncated, or no recording is published | `excerpt` (20-400 chars) + `note` saying why there is no timestamp |
| `source` | bank / past-exam items: there is no lecture moment to point at | `attribution` on the question, optional `note` |

Rules:

- Lecture-origin questions must use `recording` or `excerpt`, never `source` alone.
- `verified: false` is allowed but the site prints "Timestamp not verified against a complete
  transcript" next to the link. Use it only when the timestamp comes from a complete `.srt`.
- Timestamps are seconds into **that recording**, not into the raw audio file. If the published
  recording is a different cut, the quiz must say so and drop to `excerpt`.
- `excerpt` is a short quote only. Never paste a transcript paragraph, and never a whole
  transcript. 400 characters is a hard cap enforced by the validator.
- Transcript quotes are machine transcription output, not a checked transcript. The page labels them
  "transcript excerpt (machine transcription)" and adds a line saying the text may differ from what was
  said word for word. Never describe them as verbatim or exact, and do not add quotation marks: the
  quotes are Arabic and a decorative quote character lands on the wrong side in right-to-left text.
- The original `.txt` / `.srt` files and their file names stay private. The page shows the excerpt and
  the recording link only; the `transcript` block is provenance for us, not public copy.

### Recording links

- YouTube: `https://www.youtube.com/watch?v=<id>&t=<seconds>s` (or `https://youtu.be/<id>?t=<seconds>s`).
- Spotify: `https://open.spotify.com/episode/<id>?t=<seconds>` — Spotify reads `?t=` in seconds;
  a `#t=` fragment is ignored by the web player. The page always prints the timestamp as text
  next to the button, so a student can seek manually if the app ignores it.
- If a question's `evidence.url` already carries the timestamp, the page uses it verbatim.

---

## 4. Quality gates (enforced by `quiz-validate.mjs`)

Per quiz:

- the correct option may be the single longest option in at most 55% of questions;
- with 8+ questions, every answer letter must carry between 10% and 45% of the answers;
- no duplicate stems inside a quiz, no duplicate ids anywhere;
- every question has an explanation, an evidence block, and (when not lecture-origin) attribution;
- no U+FFFD, no control characters.

Warnings (not fatal): fewer than 8 questions, fewer than 5 lecture-sourced questions, a lecture
with a recording but no question linking into it, unverified timestamps, excerpts without a note.

---

## 5. Commands

```bash
node quiz-validate.mjs --source ../private/quizzes                 # validate the private sources
node quiz-validate.mjs --source ../private/quizzes --export --out quizzes
                                                                   # write the student export + manifest
node quiz-validate.mjs --source ../private/quizzes --release       # strict: fails unless every quiz is published
```

The export only carries quizzes with `status: "published"` and only questions with
`review: { "status": "approved" }`. For each question it keeps id, origin, stem, options, answer,
explanation, optional attribution / tags / difficulty, and an evidence block of kind, link, start_s,
end_s, slide, verified and note. It never copies the transcript block, the source note, the upload date,
the review state, or any file name. Excerpt text is dropped whenever there is a timestamp link; for
excerpt-only questions it appears only when `excerpt_approved: true`. A leak scan runs over the output and
fails the build if any private token survives.

`test-verification.mjs` (CI) also runs the validator, so a bad quiz file blocks a deploy.

**Per-question review fields (source only):** `review: { "status": "approved" | "hold" }` decides whether a
question ships, and `evidence.excerpt_approved: true` is required before any excerpt text is exported.

**What the validator is not:** it checks form and internal consistency (options, key, evidence present,
attribution, excerpt length, answer spread, encoding). It says nothing about whether a question is
clinically right, well written or faithful to the lecture. Clinical QA is a separate gate and no quiz
goes live on a green validator run alone.
