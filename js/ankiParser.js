/* =============================================================================
   MedicineBank Clinical Portal — Universal Anki 2.1 / 2.1.50+ Deck Parser Engine
   Supports collection.anki21b (Zstd via fzstd), .anki21, .anki2 SQLite databases,
   Multi-Cloze Sibling Generation, Protobuf / JSON Media Manifests, and Image Occlusion
   ============================================================================= */

(function (global, factory) {
  if (typeof exports === 'object' && typeof module !== 'undefined') {
    module.exports = factory();
  } else if (typeof define === 'function' && define.amd) {
    define(factory);
  } else {
    const exports = factory();
    Object.assign(global, exports);
    global.MBI_ANKI_PARSER = exports;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getFieldValue(fieldMap, key) {
    if (!key) return '';
    if (fieldMap[key] !== undefined) return fieldMap[key];
    const trimmed = key.trim();
    if (fieldMap[trimmed] !== undefined) return fieldMap[trimmed];
    const norm = trimmed.toLowerCase().replace(/[\s_\-]+/g, '');
    for (const [k, v] of Object.entries(fieldMap)) {
      if (k.toLowerCase().replace(/[\s_\-]+/g, '') === norm) return v;
    }
    return undefined;
  }

  function isFieldPopulated(val) {
    if (val === undefined || val === null) return false;
    const str = String(val).trim();
    if (!str) return false;
    if (/<img\b|<video\b|<audio\b|<iframe\b|<object\b|<svg\b/i.test(str)) return true;
    return str.replace(/<[^>]+>/g, '').trim().length > 0;
  }

  /**
   * Dedicated Anki Cloze Processor per card ordinal (clozeNum = ord + 1).
   */
  function processClozeText(text, clozeNum, isBack) {
    if (!text) return '';
    return text.replace(/{{c(\d+)::([\s\S]*?)}}/g, (match, numStr, content) => {
      const num = parseInt(numStr, 10);
      let answer = content;
      let hint = '';
      const hintIdx = content.indexOf('::');
      if (hintIdx !== -1) {
        answer = content.substring(0, hintIdx);
        hint = content.substring(hintIdx + 2);
      }
      if (num === clozeNum) {
        if (isBack) {
          return `<span class="cloze-blank">${answer}</span>`;
        } else {
          const hintLabel = hint ? `[${hint}]` : '[...]';
          return `<span class="cloze-blank">${hintLabel}</span>`;
        }
      } else {
        return answer;
      }
    });
  }

  /**
   * Universal Anki Template Compiler supporting conditionals, spaces, filters & cleanups.
   */
  function compileAnkiTemplate(templateStr, fieldMap, defaultFront = '', cardOrd = 0, isBack = false) {
    if (!templateStr) return '';
    let out = templateStr;

    // Strip embedded script tags and error blocks from Anki templates (e.g. image occlusion)
    out = out.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
    out = out.replace(/<div id="err"[^>]*>[\s\S]*?<\/div>/gi, '');

    // 1. Replace {{FrontSide}} safely via function replacer so $$ math delimiters aren't collapsed
    out = out.replace(/{{FrontSide}}/g, () => defaultFront);

    // 2. Resolve positive conditionals {{#Field}}...{{/Field}} (handles nested blocks)
    let passes = 10;
    while (passes-- > 0 && /{{#([^}]+)}}([\s\S]*?){{\/\1}}/g.test(out)) {
      out = out.replace(/{{#([^}]+)}}([\s\S]*?){{\/\1}}/g, (_, fieldName, inner) => {
        const val = getFieldValue(fieldMap, fieldName);
        return isFieldPopulated(val) ? inner : '';
      });
    }

    // 3. Resolve inverted conditionals {{^Field}}...{{/Field}}
    passes = 10;
    while (passes-- > 0 && /{{\^([^}]+)}}([\s\S]*?){{\/\1}}/g.test(out)) {
      out = out.replace(/{{\^([^}]+)}}([\s\S]*?){{\/\1}}/g, (_, fieldName, inner) => {
        const val = getFieldValue(fieldMap, fieldName);
        return isFieldPopulated(val) ? '' : inner;
      });
    }

    // 4. Resolve chained Anki filters (e.g., {{edit:cloze:Text}}, {{hint:Extra}}, {{type:Answer}})
    out = out.replace(/{{([^}]+)}}/g, (match, rawToken) => {
      const token = rawToken.trim();
      if (!token || /^c\d+::/i.test(token)) return match;

      const knownFilters = new Set(['cloze', 'cloze-only', 'edit', 'hint', 'type', 'text', 'kanji', 'kana', 'furigana', 'tts']);
      const parts = token.split(':');
      const appliedFilters = [];
      while (parts.length > 1 && knownFilters.has(parts[0].trim().toLowerCase())) {
        appliedFilters.push(parts.shift().trim().toLowerCase());
      }
      const fieldName = parts.join(':').trim();
      if (fieldName === 'FrontSide') return defaultFront;

      const val = getFieldValue(fieldMap, fieldName);
      if (val === undefined || val === null) return '';

      if (appliedFilters.includes('type') && !isBack) {
        return '<div class="anki-type-prompt" style="margin:8px 0;padding:8px 12px;border:1px dashed var(--line);border-radius:8px;color:var(--text-faint);font-size:0.85em;">[Type Answer — Flip to Reveal]</div>';
      }

      let rendered = String(val);
      const isClozeFilter = appliedFilters.includes('cloze') || appliedFilters.includes('cloze-only');
      if (isClozeFilter || /{{c\d+::/i.test(rendered)) {
        rendered = processClozeText(rendered, cardOrd + 1, isBack);
      }
      if (appliedFilters.includes('text')) {
        rendered = rendered.replace(/<[^>]+>/g, '');
      }
      if (appliedFilters.includes('hint') && !isBack && rendered.trim()) {
        return `<details class="anki-hint-details"><summary class="anki-hint-btn">Show ${escapeHtml(fieldName)}</summary><div class="anki-hint-content">${rendered}</div></details>`;
      }
      return rendered;
    });

    // 5. Image Occlusion (IO) Enhanced & Native Overlays
    if (out.includes('qshape') || out.includes('ashape') || out.includes('image-occlusion') || out.includes('io-wrapper')) {
      out = renderImageOcclusionOverlay(out, cardOrd, isBack, fieldMap);
    }

    return out;
  }

  /**
   * Universal Image Occlusion parser supporting:
   * 1. Anki 23.10+ / 24+ Native Image Occlusion notes with {{c1::image-occlusion:rect:...}} and <canvas id="image-occlusion-canvas">
   * 2. Anki 2.0 / AnKing SVG overlay notes (<svg><rect class="qshape">...</svg>)
   */
  function renderImageOcclusionOverlay(html, cardOrd, isBack, fieldMap = {}) {
    if (!html) return '';
    let res = html;

    // 1. Native Anki Image Occlusion (Anki 23.10+ / 24+)
    const occlusionField = (fieldMap && typeof getFieldValue === 'function' ? getFieldValue(fieldMap, 'Occlusion') : (fieldMap ? fieldMap['Occlusion'] : '')) || '';
    if (occlusionField && /image-occlusion:rect/i.test(occlusionField)) {
      const clozeRegex = /{{c(\d+)::(image-occlusion:[^}]+)}}/g;
      let m;
      const rects = [];
      while ((m = clozeRegex.exec(occlusionField)) !== null) {
        rects.push({ cNum: parseInt(m[1], 10), spec: m[2] });
      }

      if (rects.length > 0) {
        const targetNum = cardOrd + 1;
        const rectSvgElements = [];

        for (const { cNum, spec } of rects) {
          const parts = spec.split(':');
          const props = {};
          for (let i = 2; i < parts.length; i++) {
            const eqIdx = parts[i].indexOf('=');
            if (eqIdx !== -1) {
              const k = parts[i].substring(0, eqIdx);
              const v = parseFloat(parts[i].substring(eqIdx + 1));
              if (!isNaN(v)) props[k] = v;
            }
          }

          const x = (props.left !== undefined ? props.left : 0) * 1000;
          const y = (props.top !== undefined ? props.top : 0) * 1000;
          const w = (props.width !== undefined ? props.width : 0) * 1000;
          const h = (props.height !== undefined ? props.height : 0) * 1000;

          let transformAttr = '';
          if (props.angle !== undefined) {
            let deg = props.angle;
            if (deg > 360) deg = deg / 100;
            const cx = x + w / 2;
            const cy = y + h / 2;
            transformAttr = ` transform="rotate(${deg} ${cx.toFixed(1)} ${cy.toFixed(1)})"`;
          }

          const isTarget = cNum === targetNum;
          let cls = 'ashape';
          if (isTarget) {
            cls = isBack ? 'qshape io-box io-revealed' : 'qshape io-box';
          }
          rectSvgElements.push(
            `<rect class="${cls}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="6"${transformAttr} />`
          );
        }

        const overlaySvg = `<svg viewBox="0 0 1000 1000" preserveAspectRatio="none" style="position:absolute; top:0; left:0; width:100%; height:100%; pointer-events:none;" role="img" aria-label="Anatomical Image Occlusion Overlay">${rectSvgElements.join('')}</svg>`;

        if (res.includes('image-occlusion-wrapper') || res.includes('Anatomical Image Occlusion Overlay')) {
          // Overlay already synthesized from {{FrontSide}}
          if (isBack) {
            res = res.replace(/class=["']([^"']*\b(?:qshape|io-box)\b[^"']*)["']/gi, 'class="$1 io-revealed"');
          }
        } else if (res.includes('image-occlusion-container')) {
          res = res.replace(/<div\b[^>]*\bid=["']image-occlusion-container["'][^>]*>/i, '<div id="image-occlusion-wrapper" class="image-occlusion-wrap">');
          res = res.replace(/<canvas\b[^>]*\bid=["']image-occlusion-canvas["'][^>]*><\/canvas>/i, overlaySvg);
        } else if (res.includes('image-occlusion-canvas')) {
          res = res.replace(/<canvas\b[^>]*\bid=["']image-occlusion-canvas["'][^>]*><\/canvas>/i, overlaySvg);
        } else if (/<img\b/i.test(res)) {
          res = res.replace(/(<img\b[^>]*>)/i, `<div id="image-occlusion-wrapper" class="image-occlusion-wrap">$1${overlaySvg}</div>`);
        }

        res = res.replace(/<div id="err"[^>]*>[\s\S]*?<\/div>/gi, '');
        res = res.replace(/<canvas\b[^>]*>[\s\S]*?<\/canvas>/gi, '');

        if (res.includes('id="toggle"') || res.includes('id=\'toggle\'')) {
          res = res.replace(/<button\b[^>]*\bid=["']toggle["'][^>]*>([\s\S]*?)<\/button>/gi, '<button type="button" id="toggle" class="io-toggle-masks-btn">$1</button>');
        }

        return res;
      }
    }

    // 2. Legacy / AnKing SVG Overlay Image Occlusion
    res = res.replace(/<svg\b([^>]*?)>/gi, (match, attrs) => {
      if (!/viewBox=/i.test(attrs)) {
        const wMatch = attrs.match(/\bwidth=["']?(\d+(?:\.\d+)?)/i);
        const hMatch = attrs.match(/\bheight=["']?(\d+(?:\.\d+)?)/i);
        if (wMatch && hMatch) {
          return `<svg ${attrs} viewBox="0 0 ${wMatch[1]} ${hMatch[1]}" preserveAspectRatio="xMidYMid meet">`;
        }
      }
      return match;
    });

    // If on back face, reveal target occlusion box
    if (isBack) {
      res = res.replace(/class=["']([^"']*\b(?:qshape|io-box)\b[^"']*)["']/gi, 'class="$1 io-revealed"');
    }
    return res;
  }

  /**
   * Parses media manifest from Anki ZIP package: supports JSON and Protobuf manifests.
   */
  async function parseMediaManifest(zip) {
    const mediaMap = {};
    const jsonFile = zip.file('media');

    if (jsonFile) {
      try {
        const jsonText = await jsonFile.async('text');
        const parsed = JSON.parse(jsonText);
        for (const [numStr, originalName] of Object.entries(parsed)) {
          mediaMap[numStr] = originalName;
        }
        return mediaMap;
      } catch (e) {
        // Fallback to binary protobuf parsing
      }
    }

    // Protobuf media manifest fallback
    const pbFile = zip.file('media') || zip.file('media.proto');
    if (pbFile) {
      try {
        const buf = await pbFile.async('uint8array');
        let idx = 0;
        let entryNum = 0;
        while (idx < buf.length) {
          const tag = buf[idx++];
          const wireType = tag & 7;
          if (wireType === 2) {
            let len = 0;
            let shift = 0;
            while (idx < buf.length && shift < 35) {
              const b = buf[idx++];
              len += (b & 0x7F) * Math.pow(2, shift);
              if ((b & 0x80) === 0) break;
              shift += 7;
            }
            if (len < 0 || idx + len > buf.length) break;
            const sub = buf.subarray(idx, idx + len);
            idx += len;
            // Extract nested filename string (field 1 wireType 2) or flat string
            let str = '';
            if (sub.length > 2 && (sub[0] & 7) === 2) {
              let sLen = 0;
              let sIdx = 1;
              let sShift = 0;
              while (sIdx < sub.length && sShift < 35) {
                const sb = sub[sIdx++];
                sLen += (sb & 0x7F) * Math.pow(2, sShift);
                if ((sb & 0x80) === 0) break;
                sShift += 7;
              }
              if (sLen >= 0 && sIdx + sLen <= sub.length) {
                str = new TextDecoder('utf-8').decode(sub.subarray(sIdx, sIdx + sLen));
              }
            } else {
              str = new TextDecoder('utf-8').decode(sub);
            }
            if (str) {
              mediaMap[String(entryNum)] = str;
            }
            entryNum++;
          } else if (wireType === 0) {
            while (idx < buf.length && (buf[idx++] & 0x80) !== 0) {}
          } else {
            break;
          }
        }
      } catch (e) {}
    }

    return mediaMap;
  }

  return {
    escapeHtml,
    getFieldValue,
    isFieldPopulated,
    processClozeText,
    compileAnkiTemplate,
    renderImageOcclusionOverlay,
    parseMediaManifest
  };
});
