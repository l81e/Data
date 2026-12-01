/* =============================================================================
   MedicineBank Clinical Portal — Supabase Client & Database Architecture
   Centralized Client, Bucket Config, and Normalized Schema Parsers
   ============================================================================= */

(function (global, factory) {
  if (typeof exports === 'object' && typeof module !== 'undefined') {
    module.exports = factory();
  } else if (typeof define === 'function' && define.amd) {
    define(factory);
  } else {
    const exports = factory();
    Object.assign(global, exports);
    global.MBI_SUPABASE = exports;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SUPABASE_URL = 'https://vnkrrolvmcdvdmyphfxo.supabase.co';
  const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZua3Jyb2x2bWNkdmRteXBoZnhvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU4NzI5MDMsImV4cCI6MjExMTQ0ODkwM30.gq77Z-OIJOqGdNT4ncwmfJudnH3bCMjjlUGi8NslKrk';
  const MATERIALS_BUCKET = 'materials';
  const MAX_FLASH_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB standard Supabase limit

  let clientInstance = null;

  function getSupabaseClient() {
    if (clientInstance) return clientInstance;
    const globalSupabase = (typeof window !== 'undefined' && window.supabase) ? window.supabase : null;
    if (globalSupabase && typeof globalSupabase.createClient === 'function') {
      try {
        clientInstance = globalSupabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
      } catch (err) {
        console.warn('Supabase client initialization warning:', err);
      }
    }
    return clientInstance;
  }

  /**
   * Escapes HTML special characters including quotes to prevent XSS in text and attribute contexts.
   */
  function escapeHtml(str) {
    if (str == null) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /**
   * Validates and normalizes URLs, permitting only safe web schemes (http, https, relative, or optional blob).
   */
  function sanitizeUrl(url, { allowBlob = false, fallback = '#' } = {}) {
    if (!url || typeof url !== 'string') return fallback;
    const trimmed = url.trim();
    if (!trimmed) return fallback;
    if (/^(?:\.\.?\/|\/(?!\/)|#)/.test(trimmed)) return trimmed;
    try {
      const parsed = new URL(trimmed);
      const proto = parsed.protocol.toLowerCase();
      if (proto === 'http:' || proto === 'https:') return parsed.href;
      if (allowBlob && proto === 'blob:') return parsed.href;
    } catch (e) {}
    return fallback;
  }

  /**
   * Sanitizes untrusted Anki card / deck HTML by stripping executable tags, event handlers, and script URLs.
   */
  function sanitizeCardHtml(html) {
    if (!html) return '';
    const str = String(html);
    if (typeof DOMParser === 'undefined') {
      return str
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
        .replace(/<(?:iframe|object|embed|base|meta|form)\b[^>]*>[\s\S]*?<\/(?:iframe|object|embed|form)>/gi, '')
        .replace(/<(?:iframe|object|embed|base|meta|link)\b[^>]*\/?>/gi, '')
        .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
        .replace(/(href|src|xlink:href|action|formaction)\s*=\s*(["'])\s*(?:javascript|vbscript|data:text\/html)[^"']*\2/gi, '$1="#"');
    }
    try {
      const doc = new DOMParser().parseFromString(str, 'text/html');
      const blockedTags = 'script,iframe,object,embed,base,meta,link[rel="import"],form';
      doc.querySelectorAll(blockedTags).forEach((el) => el.remove());
      doc.querySelectorAll('style').forEach((styleEl) => {
        const cssText = styleEl.textContent || '';
        if (/expression\s*\(|@import|javascript:|behavior\s*:/i.test(cssText)) {
          styleEl.remove();
        }
      });
      doc.querySelectorAll('*').forEach((el) => {
        for (const attr of Array.from(el.attributes)) {
          const name = attr.name.toLowerCase();
          const val = (attr.value || '').trim();
          if (name.startsWith('on') || name === 'srcdoc') {
            el.removeAttribute(attr.name);
            continue;
          }
          if (name === 'href' || name === 'src' || name === 'xlink:href' || name === 'action' || name === 'formaction') {
            const lowerVal = val.replace(/[\u0000-\u0020]+/g, '').toLowerCase();
            if (lowerVal.startsWith('javascript:') || lowerVal.startsWith('vbscript:') || lowerVal.startsWith('data:text/html')) {
              el.removeAttribute(attr.name);
            }
          }
        }
      });
      return doc.body.innerHTML;
    } catch (e) {
      return escapeHtml(str);
    }
  }

  /**
   * Cleans technical JSON payloads and metadata tags out of captions for clinical presentation.
   */
  function extractHumanCaption(caption) {
    if (!caption) return '';
    const str = String(caption).trim();
    if (str.startsWith('{') && str.endsWith('}')) {
      try {
        const parsed = JSON.parse(str);
        return (parsed.notes || parsed.note || parsed.comment || parsed.description || parsed.humanCaption || parsed.originalCaption || '').trim();
      } catch (e) {
        return '';
      }
    }
    // Clean regex metadata tags like [module:CVS] or module: CVS
    return str
      .replace(/\[?(?:module|subject|semester|cards?|count):\s*[^\]\n\r]+\]?/gi, '')
      .trim();
  }

  /**
   * Normalizes material schema: parses dedicated columns with seamless JSON caption fallback.
   */
  function parseMaterialMeta(material) {
    if (!material) {
      return { moduleCode: '', subjectName: '', semester: 1, cardCount: 0, humanCaption: '' };
    }

    // Direct normalized database columns
    let moduleCode = material.module_code || material.moduleCode || '';
    let subjectName = material.subject_name || material.subjectName || '';
    let semester = material.semester != null ? parseInt(material.semester, 10) : null;
    let cardCount = material.card_count != null ? parseInt(material.card_count, 10) : null;

    let jsonMeta = {};
    if (material.caption && typeof material.caption === 'string' && material.caption.trim().startsWith('{')) {
      try {
        jsonMeta = JSON.parse(material.caption.trim());
      } catch (e) {
        jsonMeta = {};
      }
    }

    // Fallback to JSON caption fields if columns are unset
    if (!moduleCode && jsonMeta.module) moduleCode = jsonMeta.module;
    if (!subjectName && jsonMeta.subject) subjectName = jsonMeta.subject;
    if (semester == null && jsonMeta.semester != null) semester = parseInt(jsonMeta.semester, 10);
    if (cardCount == null && jsonMeta.cardCount != null) cardCount = parseInt(jsonMeta.cardCount, 10);
    if (cardCount == null && jsonMeta.cards != null) cardCount = parseInt(jsonMeta.cards, 10);
    if (cardCount == null && jsonMeta.card_count != null) cardCount = parseInt(jsonMeta.card_count, 10);

    // Regex fallback for inline text captions (stop cleanly before subsequent metadata keys)
    if (material.caption && typeof material.caption === 'string') {
      if (!moduleCode) {
        const m = material.caption.match(/module:\s*([^\r\n\]]+?)(?=\s+(?:subject|semester|cards?|count):|\]|\s*$)/i);
        if (m) moduleCode = m[1].trim();
      }
      if (!subjectName) {
        const m = material.caption.match(/subject:\s*([^\r\n\]]+?)(?=\s+(?:module|semester|cards?|count):|\]|\s*$)/i);
        if (m) subjectName = m[1].trim();
      }
      if (semester == null) {
        const m = material.caption.match(/semester:\s*([12])/i);
        if (m) semester = parseInt(m[1], 10);
      }
    }

    return {
      moduleCode: moduleCode || '',
      subjectName: subjectName || '',
      semester: (semester === 1 || semester === 2) ? semester : 1,
      cardCount: (typeof cardCount === 'number' && !isNaN(cardCount) && cardCount > 0) ? cardCount : 0,
      humanCaption: extractHumanCaption(material.caption)
    };
  }

  function isSchemaMismatchError(err) {
    if (!err) return false;
    const code = String(err.code || '');
    const msg = String(err.message || '');
    return code === 'PGRST204' || code === '42703' || /column.*does not exist/i.test(msg) || /schema cache/i.test(msg);
  }

  /**
   * Classifies Supabase REST / Storage errors into structured user-friendly diagnostics.
   */
  function classifySupabaseError(err, lang = 'en') {
    if (!err) return { kind: 'unknown', message: '' };
    const status = Number(err.statusCode || err.status || 0);
    const code = String(err.code || '');
    const rawMsg = String(err.message || err.error || err.msg || '');
    const isAr = lang === 'ar';

    if (status === 402 || /exceed_storage_size_quota|payment required|restricted/i.test(rawMsg)) {
      return {
        kind: 'quota_exceeded',
        status: 402,
        message: isAr
          ? 'الخادم متوقف مؤقتاً بسبب تجاوز مساحة التخزين المسموحة على Supabase (HTTP 402). يرجى ترقية الخطة أو حذف الملفات غير المستخدمة من لوحة تحكم Supabase.'
          : 'Cloud database & storage temporarily restricted by Supabase (HTTP 402: storage size quota exceeded). Project owner must upgrade plan or clear unused files in Supabase.'
      };
    }
    if (status === 413 || /payload too large|exceeds|entity too large/i.test(rawMsg)) {
      const maxMb = Math.round(MAX_FLASH_UPLOAD_BYTES / (1024 * 1024));
      return {
        kind: 'payload_too_large',
        status: 413,
        message: isAr
          ? `حجم الملف يتجاوز الحد الأقصى المسموح به للسيرفر (${maxMb} ميجابايت).`
          : `File exceeds the server upload limit (${maxMb} MB).`
      };
    }
    if (/failed to fetch|networkerror|network request failed|fetch/i.test(rawMsg) && !status) {
      return {
        kind: 'network',
        status: 0,
        message: isAr
          ? 'تعذر الاتصال بخوادم MedicineBank. تأكد من اتصالك بالإنترنت وحاول مجدداً.'
          : 'Unable to reach MedicineBank cloud servers. Please check your internet connection and retry.'
      };
    }
    return {
      kind: 'api_error',
      status,
      message: code ? `[${code}] ${rawMsg}` : (rawMsg || (isAr ? 'خطأ غير معروف في الخادم' : 'Unknown server error'))
    };
  }

  /**
   * Extracts the storage bucket object path from a Supabase public URL.
   */
  function extractStoragePathFromUrl(publicUrl, bucket = MATERIALS_BUCKET) {
    if (!publicUrl || typeof publicUrl !== 'string') return null;
    try {
      const parsed = new URL(publicUrl);
      const marker = `/storage/v1/object/public/${bucket}/`;
      const idx = parsed.pathname.indexOf(marker);
      if (idx === -1) return null;
      return decodeURIComponent(parsed.pathname.slice(idx + marker.length));
    } catch (e) {
      return null;
    }
  }

  /**
   * Best-effort cleanup of a Storage object when replacing, rolling back, or deleting a material.
   */
  async function deleteStorageObjectFromUrl(publicUrl, client) {
    const sb = client || getSupabaseClient();
    const path = extractStoragePathFromUrl(publicUrl);
    if (!sb || !path) return { ok: false, skipped: true };
    try {
      const { error } = await sb.storage.from(MATERIALS_BUCKET).remove([path]);
      if (error) {
        console.warn('Storage cleanup warning:', error);
        return { ok: false, error };
      }
      return { ok: true };
    } catch (err) {
      console.warn('Storage cleanup exception:', err);
      return { ok: false, error: err };
    }
  }

  /**
   * Splits an array into bounded chunks to avoid PostgREST URI length limits on .in() queries.
   */
  function chunkArray(arr, chunkSize = 50) {
    if (!Array.isArray(arr) || arr.length === 0) return [];
    const chunks = [];
    for (let i = 0; i < arr.length; i += chunkSize) {
      chunks.push(arr.slice(i, i + chunkSize));
    }
    return chunks;
  }

  /**
   * Paginates PostgREST queries past the default 1,000-row limit using .range().
   */
  async function fetchAllRows(queryFactory, pageSize = 1000) {
    const all = [];
    let from = 0;
    while (true) {
      const { data, error } = await queryFactory(from, from + pageSize - 1);
      if (error) return { data: null, error };
      if (!Array.isArray(data) || data.length === 0) break;
      all.push(...data);
      if (data.length < pageSize) break;
      from += pageSize;
    }
    return { data: all, error: null };
  }

  /**
   * Inserts a lecture container row with automatic fallback if created_by_name is missing in schema.
   */
  async function insertLectureRow({ base, normalized, client } = {}) {
    const sb = client || getSupabaseClient();
    if (!sb) {
      return { data: null, error: { code: 'NO_CLIENT', message: 'Supabase client is not initialized.' }, usedFallback: false };
    }
    const norm = normalized || {};
    const fullPayload = { ...base };
    if (norm.created_by_name !== undefined) fullPayload.created_by_name = norm.created_by_name;

    let res = await sb.from('lectures').insert(fullPayload).select('id').single();
    let usedFallback = false;
    if (res.error && isSchemaMismatchError(res.error)) {
      usedFallback = true;
      res = await sb.from('lectures').insert(base).select('id').single();
    }
    return { data: res.data || null, error: res.error || null, usedFallback };
  }

  /**
   * Single write path for materials metadata.
   * Writes caption JSON and normalized columns with automatic backward-compatible fallback
   * if the database schema does not have normalized columns (PGRST204 / 42703).
   */
  async function saveMaterialRow({ id, base, normalized, client } = {}) {
    const sb = client || getSupabaseClient();
    if (!sb) {
      const err = { code: 'NO_CLIENT', message: 'Supabase client is not initialized.' };
      console.error('saveMaterialRow error:', err);
      return { data: null, error: err, usedFallback: false };
    }

    const norm = normalized || {};
    const fullPayload = { ...base };
    if (norm.module_code !== undefined) fullPayload.module_code = norm.module_code;
    if (norm.subject_name !== undefined) fullPayload.subject_name = norm.subject_name;
    if (norm.semester !== undefined) fullPayload.semester = norm.semester;
    if (norm.card_count !== undefined) fullPayload.card_count = norm.card_count;
    if (norm.uploaded_by_name !== undefined) fullPayload.uploaded_by_name = norm.uploaded_by_name;

    let res;
    let fallbackUsed = false;
    if (id) {
      res = await sb.from('materials').update(fullPayload).eq('id', id).select();
      if (res.error && isSchemaMismatchError(res.error)) {
        fallbackUsed = true;
        res = await sb.from('materials').update(base).eq('id', id).select();
      }
    } else {
      res = await sb.from('materials').insert(fullPayload).select();
      if (res.error && isSchemaMismatchError(res.error)) {
        fallbackUsed = true;
        res = await sb.from('materials').insert(base).select();
      }
    }

    const firstRow = (res.data && Array.isArray(res.data) && res.data.length > 0) ? res.data[0] : res.data;
    if (res.error) {
      console.error('saveMaterialRow error:', res.error);
    }
    return { data: firstRow, error: res.error, usedFallback: fallbackUsed };
  }

  return {
    SUPABASE_URL,
    SUPABASE_ANON_KEY,
    MATERIALS_BUCKET,
    MAX_FLASH_UPLOAD_BYTES,
    getSupabaseClient,
    escapeHtml,
    sanitizeUrl,
    sanitizeCardHtml,
    extractHumanCaption,
    parseMaterialMeta,
    classifySupabaseError,
    extractStoragePathFromUrl,
    deleteStorageObjectFromUrl,
    chunkArray,
    fetchAllRows,
    insertLectureRow,
    saveMaterialRow
  };
});
