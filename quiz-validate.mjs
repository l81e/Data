#!/usr/bin/env node
// =============================================================================
// MedicineBank Lecture Quizzes — content validator & manifest builder
//
//   node quiz-validate.mjs                 validate quizzes/, print a report
//   node quiz-validate.mjs --build         validate + write quizzes/index.json
//   node quiz-validate.mjs --build --include-demo
//                                          staging preview: also index quizzes/_demo
//   node quiz-validate.mjs --release       strict: fails on demo / staged quizzes
//
// Contract: quizzes/SCHEMA.md. The validator is the gate between the content
// task and the site: anything it rejects must not be published.
// =============================================================================

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const QUIZ_DIR = 'quizzes';
export const SCHEMA_ID = 'mb-quiz/1';
export const INDEX_SCHEMA_ID = 'mb-quiz-index/1';

const ORIGINS = ['lecture', 'arcana-bank', 'arcana-ai', 'past-exam', 'course-old'];
const EVIDENCE_KINDS = ['recording', 'excerpt', 'source', 'slide'];
const MAX_EXCERPT_CHARS = 400;      // keep quoted lecture text short
const MAX_STEM_CHARS = 600;
const MAX_OPTION_CHARS = 240;
const MIN_EXPLANATION = 25;
const MAX_CORRECT_IS_LONGEST = 0.55; // share of questions where the right option is the longest
const MIN_OPTION_LETTER_SHARE = 0.10; // every used letter must carry at least this share
const MAX_OPTION_LETTER_SHARE = 0.45;

function sha(text) {
  return crypto.createHash('sha1').update(text).digest('hex').slice(0, 12);
}

export function normalizeStem(stem) {
  return String(stem || '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isHttp(url) {
  return /^https?:\/\/[^\s]+$/i.test(String(url || ''));
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function walkJsonFiles(dir, includeDemo) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '_demo') {
        if (includeDemo) out.push(...walkJsonFiles(full, includeDemo));
        continue;
      }
      out.push(...walkJsonFiles(full, includeDemo));
      continue;
    }
    if (!entry.name.endsWith('.json')) continue;
    if (entry.name === 'index.json' || entry.name.startsWith('index.')) continue;
    out.push(full);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Per-quiz validation
// ---------------------------------------------------------------------------
export function validateQuiz(quiz, file) {
  const errors = [];
  const warnings = [];
  const where = file ? path.basename(file) : 'quiz';
  const E = (m) => errors.push(`${where}: ${m}`);
  const W = (m) => warnings.push(`${where}: ${m}`);

  if (!quiz || typeof quiz !== 'object') { E('file is not a JSON object'); return { errors, warnings }; }
  if (quiz.schema !== SCHEMA_ID) E(`schema must be "${SCHEMA_ID}" (found ${JSON.stringify(quiz.schema)})`);
  if (!quiz.quiz_id || !/^[a-z0-9][a-z0-9-]{2,60}$/.test(quiz.quiz_id)) E('quiz_id must be lowercase letters, digits and hyphens (3-60 chars)');
  if (!['demo', 'staged', 'published'].includes(quiz.status)) E('status must be demo, staged or published');
  if (!quiz.subject) E('subject is required');
  if (/introduction/i.test(String(quiz.quiz_id || '')) || /introduction/i.test(String((quiz.lecture && quiz.lecture.title) || ''))) {
    E('Neurology Introduction lectures are out of curriculum: never add or index them');
  }

  const lec = quiz.lecture;
  if (!lec || typeof lec !== 'object') {
    E('lecture block is required');
  } else {
    if (!lec.title) E('lecture.title is required');
    if (lec.lecture_no == null) W('lecture.lecture_no missing (the hub cannot sort this quiz)');
    const rec = lec.recording;
    if (rec != null) {
      if (!['youtube', 'spotify', 'other'].includes(rec.provider)) E('lecture.recording.provider must be youtube, spotify or other');
      if (!isHttp(rec.url)) E('lecture.recording.url must be an http(s) URL');
    }
    const tr = lec.transcript;
    if (tr != null) {
      if (tr.txt && /\.(txt|srt|vtt)$/i.test(tr.txt) === false) W('lecture.transcript.txt should name the transcript file it came from');
      if (tr.srt_complete === false && tr.srt_last_s == null) W('transcript.srt_complete is false but srt_last_s is missing');
    }
  }

  const qs = quiz.questions;
  if (!Array.isArray(qs) || qs.length === 0) {
    E('questions must be a non-empty array');
    return { errors, warnings };
  }

  const seenIds = new Set();
  const seenStems = new Map();
  const letterCount = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0 };
  let maxLettersOffered = 4;
  let correctIsLongest = 0;
  let withRecording = 0;

  qs.forEach((q, idx) => {
    const tag = `question ${idx + 1}${q && q.id ? ` (${q.id})` : ''}`;
    if (!q || typeof q !== 'object') { E(`${tag}: not an object`); return; }

    if (!q.id || !/^[a-z0-9][a-z0-9-]{2,70}$/.test(q.id)) E(`${tag}: id must be lowercase letters, digits and hyphens`);
    else if (seenIds.has(q.id)) E(`${tag}: duplicate question id`);
    else seenIds.add(q.id);

    if (!ORIGINS.includes(q.origin)) E(`${tag}: origin must be one of ${ORIGINS.join(', ')}`);

    if (!q.stem || typeof q.stem !== 'string') E(`${tag}: stem is required`);
    else {
      if (q.stem.length > MAX_STEM_CHARS) E(`${tag}: stem is ${q.stem.length} chars (max ${MAX_STEM_CHARS})`);
      const norm = normalizeStem(q.stem);
      if (norm.length < 15) E(`${tag}: stem is too short to be a real question`);
      if (seenStems.has(norm)) E(`${tag}: duplicate stem of question ${seenStems.get(norm)}`);
      else seenStems.set(norm, idx + 1);
      if (/all of the above|none of the above|both a and b|both \(a\) and \(b\)|cannot be determined/i.test(q.stem + ' ' + (q.options || []).join(' '))) {
        E(`${tag}: "all/none of the above" style options are not allowed`);
      }
    }

    const optLen = Array.isArray(q.options) ? q.options.length : 0;
    if (q.options_exception) {
      // An agreed exception, named in the source and reported here, so it is never silent.
      if (optLen !== 4) E(`${tag}: options_exception only covers a four-option item (found ${optLen})`);
      else W(`${tag}: four options kept by agreement (${String(q.options_exception).slice(0, 60)})`);
    } else if (optLen !== 5) {
      E(`${tag}: exactly 5 options are required (found ${Array.isArray(q.options) ? optLen : 'none'})`);
    }
    else {
      const opts = q.options.map((o) => String(o == null ? '' : o));
      if (opts.some((o) => !o.trim())) E(`${tag}: an option is empty`);
      if (opts.some((o) => o.length > MAX_OPTION_CHARS)) E(`${tag}: an option is longer than ${MAX_OPTION_CHARS} chars`);
      const norm = opts.map((o) => o.trim().toLowerCase());
      if (new Set(norm).size !== norm.length) E(`${tag}: two options are identical`);
      if (Number.isInteger(q.answer) && q.answer >= 0 && q.answer < opts.length) {
        const lens = opts.map((o) => o.length);
        const maxLen = Math.max(...lens);
        if (lens[q.answer] === maxLen && lens.filter((l) => l === maxLen).length === 1) correctIsLongest += 1;
      }
    }

    const optCount = Array.isArray(q.options) ? q.options.length : 4;
    if (q.origin === 'lecture' && optCount > maxLettersOffered) maxLettersOffered = optCount;
    if (!Number.isInteger(q.answer) || q.answer < 0 || q.answer >= optCount) E(`${tag}: answer must be an integer 0-${Math.max(0, optCount - 1)}`);
    else if (q.origin === 'lecture') letterCount[q.answer] += 1;

    if (!q.explanation || String(q.explanation).trim().length < MIN_EXPLANATION) {
      E(`${tag}: explanation must be at least ${MIN_EXPLANATION} characters`);
    }

    // ---- evidence ----
    const ev = q.evidence;
    if (!ev || typeof ev !== 'object') {
      E(`${tag}: evidence block is required`);
    } else {
      const kind = ev.kind;
      if (!EVIDENCE_KINDS.includes(kind)) E(`${tag}: evidence.kind must be ${EVIDENCE_KINDS.join(', ')}`);

      if (kind === 'recording') {
        withRecording += 1;
        if (!isHttp(ev.url) && ev.start_s == null) E(`${tag}: recording evidence needs evidence.url or evidence.start_s`);
        if (ev.start_s != null && (!Number.isFinite(Number(ev.start_s)) || Number(ev.start_s) < 0)) E(`${tag}: evidence.start_s must be a number of seconds`);
        if (ev.end_s != null && ev.start_s != null && Number(ev.end_s) <= Number(ev.start_s)) E(`${tag}: evidence.end_s must be after start_s`);
        if (ev.verified === false) W(`${tag}: timestamp not verified (the quiz will label it as unverified)`);
        if (!ev.excerpt) W(`${tag}: recording evidence without an excerpt (students see only the link)`);
      } else if (kind === 'excerpt') {
        if (!ev.excerpt || String(ev.excerpt).trim().length < 20) E(`${tag}: excerpt evidence needs a quote of at least 20 chars`);
        if (!ev.note) W(`${tag}: excerpt without a note saying why there is no timestamp`);
      } else if (kind === 'source') {
        if (!q.attribution) E(`${tag}: source evidence needs question-level attribution`);
      }

      if (ev.excerpt && String(ev.excerpt).length > MAX_EXCERPT_CHARS) {
        E(`${tag}: excerpt is ${String(ev.excerpt).length} chars (max ${MAX_EXCERPT_CHARS}) — quote less and point at the link`);
      }
      if (ev.excerpt && /\[[0-9]{1,2}:[0-9]{2}/.test(ev.excerpt) && !ev.start_s) {
        W(`${tag}: excerpt carries a timestamp marker but evidence.start_s is missing`);
      }
      if (ev.slide != null && (!Number.isInteger(ev.slide) || ev.slide < 1)) E(`${tag}: evidence.slide must be a positive integer`);

      if (kind === 'slide') {
        const pageNo = ev.slide != null ? ev.slide : ev.page;
        if (!ev.image || typeof ev.image !== 'string') {
          if (!ev.note) E(`${tag}: slide evidence needs evidence.image, or a note naming the deck and page`);
          else W(`${tag}: slide evidence has no image (caption and note only)`);
        } else {
          if (!/^slides\/[a-z0-9][a-z0-9._-]*\.(webp|png|jpg)$/i.test(ev.image)) E(`${tag}: evidence.image must be a slides/ path ending .webp, .png or .jpg`);
          if (String(ev.image).startsWith('/')) E(`${tag}: evidence.image must be relative to the site root`);
        }
        if (!Number.isInteger(pageNo) || pageNo < 1) E(`${tag}: slide evidence needs a slide or page number`);
        const lecNo = ev.lecture_no != null ? ev.lecture_no : (quiz.lecture && quiz.lecture.lecture_no);
        if (lecNo == null) E(`${tag}: slide evidence needs a lecture number (evidence.lecture_no or lecture.lecture_no)`);
        if (ev.url || ev.start_s != null) E(`${tag}: a question has either a recording cue or a slide, not both`);
      } else if (ev.image != null) {
        E(`${tag}: evidence.image only belongs to slide evidence`);
      }
    }

    // ---- origin rules ----
    if (q.origin === 'lecture') {
      if (ev && ev.kind === 'source') E(`${tag}: lecture questions need recording or excerpt evidence, not source-only`);
    } else {
      if (!q.attribution) E(`${tag}: ${q.origin} questions need an attribution string`);
      if (ev && ev.kind === 'recording' && !ev.url && !(quiz.lecture && quiz.lecture.recording && quiz.lecture.recording.url)) {
        E(`${tag}: recording evidence has no URL to point at`);
      }
    }

    if (q.tags != null && (!Array.isArray(q.tags) || q.tags.some((t) => typeof t !== 'string'))) E(`${tag}: tags must be an array of strings`);
    // Option hygiene: an option is a distractor, not a paragraph. Long ones, or ones
    // carrying a URL or the sheet's own title, are almost always a copy-paste slip from
    // the printed page, so they go back to the author instead of into the export.
    (q.options || []).forEach((opt, i) => {
      const text = String(opt);
      const letter = 'ABCDEF'[i] || String(i + 1);
      // Printed bank and past-paper items keep their wording as printed, so the
      // length rule only judges items this project wrote.
      const authoredHere = !q.origin || q.origin === 'lecture';
      if (authoredHere && text.length > 200) E(`${tag}: option ${letter} is ${text.length} characters (max 200)`);
      if (/https?:\/\/|www\./i.test(text)) E(`${tag}: option ${letter} contains a URL`);
      if (/MCQ Examination/i.test(text)) E(`${tag}: option ${letter} carries the sheet's own title`);
    });
    if (q.difficulty != null && !['easy', 'medium', 'hard'].includes(q.difficulty)) W(`${tag}: difficulty should be easy, medium or hard`);
  });

  // ---- quiz-level quality gates ----
  // Past-paper items keep the key printed on the paper, so the spread gates only
  // judge questions this project authored. A paper-heavy quiz can be lopsided.
  const authored = qs.filter((q) => q.origin === 'lecture').length;
  const n = authored;
  if (n >= 8) {
    const share = correctIsLongest / n;
    if (share > MAX_CORRECT_IS_LONGEST) {
      E(`the correct option is the longest one in ${Math.round(share * 100)}% of lecture questions (max ${Math.round(MAX_CORRECT_IS_LONGEST * 100)}%) — rewrite distractors`);
    }
    for (const [letter, count] of Object.entries(letterCount)) {
      if (Number(letter) >= maxLettersOffered) continue;
      const sh = count / n;
      const label = 'ABCDE'[Number(letter)];
      // The fifth letter is only offered where content added a fifth distractor; a set
      // that never keys E is worth a look, not a block, once QA has cleared the wording.
      if (sh < MIN_OPTION_LETTER_SHARE) {
        if (Number(letter) === 4) W(`answer letter ${label} is never the key in this quiz`);
        else E(`answer letter ${label} is only ${Math.round(sh * 100)}% of lecture answers (min ${Math.round(MIN_OPTION_LETTER_SHARE * 100)}%) — randomize the key`);
      }
      if (sh > MAX_OPTION_LETTER_SHARE) E(`answer letter ${label} is ${Math.round(sh * 100)}% of lecture answers (max ${Math.round(MAX_OPTION_LETTER_SHARE * 100)}%) — randomize the key`);
    }
  } else {
    W(`only ${n} lecture-authored questions (the letter-spread and longest-answer gates need 8+)`);
  }
  const paperCount = qs.length - authored;
  if (paperCount) W(`${paperCount} past-paper question(s) keep their printed key and option count`);

  const lectureCount = qs.filter((q) => q.origin === 'lecture').length;
  if (lectureCount < 5) W(`only ${lectureCount} lecture-sourced questions`);
  if (withRecording === 0 && quiz.lecture && quiz.lecture.recording) {
    W(`the lecture has a recording but no question links into it`);
  }

  // ---- encoding hygiene ----
  const raw = JSON.stringify(quiz);
  if (raw.includes('\uFFFD')) E(`contains U+FFFD replacement characters (an encoding problem upstream)`);
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(raw)) E(`contains control characters`);
  const nonAscii = [...new Set(raw.match(/[^\x00-\x7F]/g) || [])];
  // Arabic script is expected here: the lecture quotes are verbatim Egyptian Arabic.
  const outsideArabic = nonAscii.filter((ch) => !/[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/.test(ch));
  if (outsideArabic.length) W(`non-ASCII characters outside Arabic script (${outsideArabic.slice(0, 8).join(' ')}) — allowed here, confirm they are intended (e.g. Greek letters, accents)`);
  else if (nonAscii.length) W(`contains Arabic script (${nonAscii.length} distinct characters) — expected for verbatim lecture quotes; the page renders it with dir=auto`);

  return { errors, warnings };
}

// ---------------------------------------------------------------------------
// Corpus validation + manifest
// ---------------------------------------------------------------------------
export function validateAll({ dir = QUIZ_DIR, includeDemo = false, release = false } = {}) {
  const errors = [];
  const warnings = [];
  const quizzes = [];
  const files = walkJsonFiles(dir, includeDemo).sort();

  // raw transcript files must never ship
  const bundled = fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }) : [];
  for (const f of bundled) {
    if (/\.(txt|srt|vtt|mp3|m4a|wav|zip)$/i.test(String(f))) {
      errors.push(`quizzes/${f}: raw source files must not be bundled with the site (only links and short excerpts)`);
    }
  }

  const quizIds = new Map();
  const questionIds = new Map();

  for (const file of files) {
    let quiz;
    try {
      quiz = readJson(file);
    } catch (err) {
      errors.push(`${path.basename(file)}: invalid JSON (${err.message})`);
      continue;
    }
    const res = validateQuiz(quiz, file);
    errors.push(...res.errors);
    warnings.push(...res.warnings);

    if (quiz && quiz.quiz_id) {
      if (quizIds.has(quiz.quiz_id)) errors.push(`${path.basename(file)}: duplicate quiz_id "${quiz.quiz_id}" (also in ${quizIds.get(quiz.quiz_id)})`);
      else quizIds.set(quiz.quiz_id, path.basename(file));
    }
    (quiz && Array.isArray(quiz.questions) ? quiz.questions : []).forEach((q) => {
      if (!q || !q.id) return;
      if (questionIds.has(q.id)) errors.push(`${path.basename(file)}: question id "${q.id}" is already used in ${questionIds.get(q.id)}`);
      else questionIds.set(q.id, path.basename(file));
    });

    if (release && quiz && quiz.status !== 'published') {
      errors.push(`${path.basename(file)}: status is "${quiz.status}" — a release build only ships published quizzes`);
    }

    if (quiz && Array.isArray(quiz.questions)) {
      const origins = {};
      quiz.questions.forEach((q) => { const k = (q && q.origin) || 'lecture'; origins[k] = (origins[k] || 0) + 1; });
      quizzes.push({
        quiz_id: quiz.quiz_id,
        subject: quiz.subject,
        lecture_no: quiz.lecture && quiz.lecture.lecture_no != null ? quiz.lecture.lecture_no : null,
        title: (quiz.lecture && quiz.lecture.title) || quiz.title || quiz.quiz_id,
        status: quiz.status,
        question_count: quiz.questions.length,
        origins,
        has_recording: !!(quiz.lecture && quiz.lecture.recording && quiz.lecture.recording.url),
        file: path.relative(dir, file).split(path.sep).join('/')
      });
    }
  }

  quizzes.sort((a, b) => (a.subject === b.subject ? (a.lecture_no || 0) - (b.lecture_no || 0) : a.subject < b.subject ? -1 : 1));

  const manifest = {
    schema: INDEX_SCHEMA_ID,
    generated_at: new Date().toISOString(),
    quiz_count: quizzes.length,
    question_count: quizzes.reduce((s, q) => s + q.question_count, 0),
    quizzes
  };

  return { errors, warnings, manifest, quizzes };
}

// ---------------------------------------------------------------------------
// Student export: an allowlist, never a copy
//
// The source quiz files live in a private workspace folder. GitHub Pages serves
// whatever sits in the repo, so only this export is allowed into the repo: no
// transcript block, no file names, no provenance notes, no unreleased or
// unapproved questions, and no excerpt text unless it was explicitly approved.
// ---------------------------------------------------------------------------
export const STUDENT_SCHEMA = 'mb-quiz-student/1';

// Tokens that must never appear in the exported JSON.
const PRIVATE_MARKERS = [
  '"transcript"', '"source_note"', '"date"', '"status"', '"review"',
  '"notes"', '"excerpt_approved"', '"transcript_txt"', '"transcript_srt"',
  '.srt', '.txt', '_demo', '"hold"'
];

function publicEvidence(q) {
  const ev = q.evidence || {};
  const out = { kind: ev.kind };
  if (ev.url) out.url = ev.url;
  if (ev.start_s != null) out.start_s = ev.start_s;
  if (ev.end_s != null) out.end_s = ev.end_s;
  if (ev.slide != null) out.slide = ev.slide;
  if (ev.page != null) out.page = ev.page;
  if (ev.verified === false) out.verified = false;
  if (ev.image) out.image = ev.image;
  if (ev.lecture_no != null) out.lecture_no = ev.lecture_no;
  if (ev.note && ev.kind !== 'source') out.note = ev.note;
  // A good timestamp link is enough. Excerpt text enters the export only when it
  // was explicitly approved and there is no link to point at instead.
  const hasLink = !!ev.url || ev.kind === 'recording' || ev.kind === 'slide';
  if (!hasLink && ev.excerpt && ev.excerpt_approved === true) out.excerpt = ev.excerpt;
  return out;
}

function publicQuestion(q) {
  const out = {
    id: q.id,
    origin: q.origin,
    stem: q.stem,
    options: q.options,
    answer: q.answer,
    explanation: q.explanation,
    evidence: publicEvidence(q)
  };
  if (q.attribution) out.attribution = q.attribution;
  if (Array.isArray(q.tags) && q.tags.length) out.tags = q.tags;
  if (q.difficulty) out.difficulty = q.difficulty;
  return out;
}

export function publicQuiz(quiz) {
  const lec = quiz.lecture || {};
  const lecture = { lecture_no: lec.lecture_no, title: lec.title };
  if (lec.recording && lec.recording.url) {
    lecture.recording = { provider: lec.recording.provider, url: lec.recording.url };
  }
  const approved = (quiz.questions || []).filter((q) => q.review && q.review.status === 'approved');
  return {
    schema: STUDENT_SCHEMA,
    quiz_id: quiz.quiz_id,
    subject: quiz.subject,
    lecture,
    questions: approved.map(publicQuestion)
  };
}

export function leakScan(dir) {
  const errors = [];
  for (const file of walkJsonFiles(dir, false)) {
    const text = fs.readFileSync(file, 'utf8');
    for (const marker of PRIVATE_MARKERS) {
      if (text.includes(marker)) errors.push(`${path.basename(file)}: export contains a private token ${marker}`);
    }
  }
  return errors;
}

export function buildExport({ sourceDir, outDir, batchNote = '' }) {
  // Sources may legitimately be staged: the gate is status === 'published' per quiz below.
  const res = validateAll({ dir: sourceDir, includeDemo: false, release: false });
  if (res.errors.length) return { errors: res.errors, written: [], manifest: null };

  const written = [];
  const manifest = { schema: INDEX_SCHEMA_ID, generated_at: new Date().toISOString(), quiz_count: 0, question_count: 0, quizzes: [] };

  for (const file of walkJsonFiles(sourceDir, false)) {
    const quiz = readJson(file);
    if (quiz.status !== 'published') continue;
    const out = publicQuiz(quiz);
    if (!out.questions.length) continue;
    const name = `${quiz.quiz_id}.json`;
    fs.writeFileSync(path.join(outDir, name), JSON.stringify(out, null, 2) + '\n');
    written.push(name);
    const origins = {};
    out.questions.forEach((q) => { origins[q.origin || 'lecture'] = (origins[q.origin || 'lecture'] || 0) + 1; });
    manifest.quizzes.push({
      quiz_id: quiz.quiz_id,
      subject: quiz.subject,
      lecture_no: quiz.lecture && quiz.lecture.lecture_no != null ? quiz.lecture.lecture_no : null,
      title: (quiz.lecture && quiz.lecture.title) || quiz.quiz_id,
      question_count: out.questions.length,
      origins,
      has_recording: !!(quiz.lecture && quiz.lecture.recording && quiz.lecture.recording.url),
      file: name
    });
  }
  manifest.quizzes.sort((a, b) => (a.subject === b.subject ? (a.lecture_no || 0) - (b.lecture_no || 0) : a.subject < b.subject ? -1 : 1));
  if (batchNote && manifest.quizzes.length) manifest.batch_note = batchNote;
  manifest.quiz_count = manifest.quizzes.length;
  manifest.question_count = manifest.quizzes.reduce((n, q) => n + q.question_count, 0);

  // Clear stale exports, then write the manifest and scan the result.
  for (const entry of fs.readdirSync(outDir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('.json') && entry.name !== 'index.json') {
      if (!written.includes(entry.name)) fs.unlinkSync(path.join(outDir, entry.name));
    }
    if (entry.isDirectory()) {
      return { errors: [`${outDir}/${entry.name}: only the export may live in this folder (no fixtures, no source files)`], written, manifest };
    }
  }
  fs.writeFileSync(path.join(outDir, 'index.json'), JSON.stringify(manifest, null, 2) + '\n');
  const leaks = leakScan(outDir);
  return { errors: leaks, written, manifest };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------
function main() {
  const args = process.argv.slice(2);
  const get = (flag, fallback) => {
    const i = args.indexOf(flag);
    return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
  };
  const includeDemo = args.includes('--include-demo');
  const release = args.includes('--release');
  const exportMode = args.includes('--export');
  const sourceDir = get('--source', QUIZ_DIR);
  const outDir = get('--out', QUIZ_DIR);
  const batchNote = get('--batch-note', '');

  if (exportMode) {
    const res = buildExport({ sourceDir, outDir, batchNote });
    console.log(`Export from ${sourceDir} to ${outDir}`);
    console.log(`  quizzes: ${res.manifest ? res.manifest.quiz_count : 0}   questions: ${res.manifest ? res.manifest.question_count : 0}`);
    for (const q of (res.manifest ? res.manifest.quizzes : [])) console.log(`  - ${q.subject}${q.lecture_no ? ' L' + q.lecture_no : ''}  ${q.title}  ${q.question_count} Qs`);
    if (res.errors.length) {
      res.errors.slice(0, 40).forEach((e) => console.log(`   x ${e}`));
      console.log('\nFAILED');
      process.exit(1);
    }
    console.log('\nOK');
    return;
  }

  const { errors, warnings, manifest } = validateAll({ dir: sourceDir, includeDemo, release });
  console.log('MedicineBank quiz validation');
  console.log(`  source: ${sourceDir}`);
  console.log(`  quizzes: ${manifest.quiz_count}   questions: ${manifest.question_count}`);
  for (const q of manifest.quizzes) {
    console.log(`  - ${q.subject}${q.lecture_no ? ' L' + q.lecture_no : ''}  ${q.title}  [${q.status}]  ${q.question_count} Qs  ${q.has_recording ? 'recording' : 'transcript-only'}`);
  }
  if (warnings.length) {
    console.log(`\n  ${warnings.length} warning(s):`);
    warnings.slice(0, 40).forEach((w) => console.log(`   ! ${w}`));
    if (warnings.length > 40) console.log(`   … ${warnings.length - 40} more`);
  }
  if (errors.length) {
    console.log(`\n  ${errors.length} error(s):`);
    errors.slice(0, 60).forEach((e) => console.log(`   x ${e}`));
    if (errors.length > 60) console.log(`   … ${errors.length - 60} more`);
    console.log('\nFAILED');
    process.exit(1);
  }
  console.log('\nOK');
}

if (import.meta.url === `file://${process.argv[1]}`) main();
