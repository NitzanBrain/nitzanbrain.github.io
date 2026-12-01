// Payslip text extraction (v0, 2026-11-24, Nitzan). Input: pdf.js-like text items [{str, x, y}] (x,y in PDF points, y up).
// Output: {fields: {base, hourly, gross, net, travel, havraa, otHours, otAmount, pensionEmp, creditsSlip, workDays, vacBal, sickBal}, rows, warnings}.
// Design (pdf-research-2026-11-24.md): strip bidi marks; un-reverse visual-order Hebrew; group by y into rows; read RTL;
// pair a label with the numbers on the same row; validate with arithmetic. Every value is shown to the user for confirmation.
const BIDI = /[‎‏‪-‮⁦-⁩]/g;
const HEB = /[֐-׿]/;
const ANCHORS = ['נטו', 'ברוטו', 'ביטוח', 'שכר', 'מס'];
const rev = (s) => [...s].reverse().join('');

export function normalize(str) { return String(str).replace(BIDI, '').replace(/\s+/g, ' ').trim(); }

// If the document's anchors appear only reversed, the text layer is in visual order: reverse Hebrew runs only.
export function detectReversed(allText) {
  const fwd = ANCHORS.filter((a) => allText.includes(a)).length;
  const bwd = ANCHORS.filter((a) => allText.includes(rev(a))).length;
  return bwd > fwd;
}
export function fixRuns(s) { return s.replace(/[֐-׿"'׳״]+(?: [֐-׿"'׳״]+)*/g, (m) => rev(m)).replace(/\s+/g, ' '); }

// Numbers: "1,234.50", "123.45-" (trailing minus), "-12", "₪ 9".
export function parseNum(t) {
  const m = String(t).replace(/[₪\s]/g, '').match(/^(-?)([\d,]*\.?\d+)(-?)$/);
  if (!m) return null;
  const v = parseFloat(m[2].replace(/,/g, ''));
  return (m[1] || m[3]) ? -v : v;
}

// "8/8" or "21/22" -> first number (worked). Dates like 10/2026 are rejected (second part > 31).
export function frac(t) { const m = String(t).trim().match(/^(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/); return m && +m[2] <= 31 ? +m[1] : null; }

export function rowsFrom(items, tol = 2.5) {
  const its = items.map((i) => ({ ...i, str: normalize(i.str) })).filter((i) => i.str);
  const reversed = detectReversed(its.map((i) => i.str).join(' '));
  if (reversed) its.forEach((i) => { if (HEB.test(i.str)) i.str = fixRuns(i.str); });
  its.sort((a, b) => b.y - a.y);
  const rows = [];
  for (const it of its) {
    const r = rows.find((r) => Math.abs(r.y - it.y) <= tol);
    if (r) r.items.push(it); else rows.push({ y: it.y, items: [it] });
  }
  for (const r of rows) r.items.sort((a, b) => b.x - a.x); // RTL: rightmost first
  return { rows, reversed };
}

// Label aliases -> field. Order matters: more specific first.
const ALIASES = [
  ['otHours', /שעות נוספות.*(כמות|שעות)|ש"נ.*כמות/], ['otAmount', /שעות נוספות|ש"נ 1[25]0%?/],
  ['base', /שכר (יסוד|בסיס)|משכורת בסיס|שכר שעות|שכר רגיל|^משכורת$/], ['hourly', /תעריף (לשעה|שעתי|שעה)/],
  ['gross', /סה"?כ (ברוטו|תשלומים)|^ברוטו$|שכר ברוטו|ברוטו שוטף/], ['healthTax', /דמי ?בריאות|מס בריאות/], ['nationalIns', /ביטוח לאומי/], ['incomeTax', /^מס הכנסה/], ['net', /נטו לתשלום|^נטו$/], ['netPay', /שכר נטו/],
  ['travel', /^(?!.*פנס)(?!.*פנסיה).*(נסיעות|החזר (הוצאות )?נסיעה)/], ['havraa', /הבראה/],
  ['pensionEmp', /(קרן )?פנסיה.*עובד|ניכוי.*פנסיה|גמל.*עובד|^(?!.*(מעסיק|נסיעות|נס-|פנס-))[^ ]+ פנסיה$/], ['creditsSlip', /נקודות זיכוי|נק' זיכוי|^נ\. זיכוי|^נ"ז|^נק\.? רגילות/],
  ['workDays', /ימי עבודה/], ['vacBal', /יתרת? (ימי )?חופשה/], ['sickBal', /יתרת? (ימי )?מחלה/],
];
export function fieldFor(label) { for (const [f, re] of ALIASES) if (re.test(label)) return f; return null; }

// Garbled text (fonts without a proper ToUnicode map) shows up as Latin-1 symbols instead of Hebrew.
export const GARBLED = (str) => { const t = str.replace(/[\s\d.,%:'"\-]/g, ''); return t.length >= 3 && !HEB.test(t) && /[\u0080-\u02ff\u2010-\u2122\u2200-\u22ff]/.test(t); };
// Some payroll PDFs (seen: ת.מ.ל., 2026-11) store Hebrew labels through a broken ToUnicode map: each Hebrew letter becomes a fixed
// Latin-1/symbol character, in visual (reversed) order. Learned from a real slip, cross-checked against OCR of the same page.
const GLYPH = { '“':'ת','º':'ו','Ã':'פ','»':'ס','«':'נ','…':'ע','¿':'י','∫':'ד','–':'ר','¬':'כ','—':'ש','ª':'ה','∑':'א','∏':'ב','æ':'ח','∆':'ן','œ':'ק','ø':'ט','≈':'מ','√':'ל' };
export function decodeGarbled(str) {
  const chars = [...str]; let known = 0, letters = 0;
  const out = chars.map((c) => { if (/[\s\d.,%:'"\-]/.test(c)) return c; letters++; if (GLYPH[c]) { known++; return GLYPH[c]; } return '?'; });
  if (!letters || known / letters < 0.8) return null;
  return out.reverse().join('').replace(/(\d+(?:[.,]\d+)*)/g, (m) => [...m].reverse().join(''));  // digits were reversed with the text; restore them
}
// Split one visual row into segments: each label (non-number) owns the numbers that follow it (RTL) until the next label.
export function segments(row) {
  const segs = []; let cur = null;
  let prev = null;
  for (const it of row.items) {
    const v = parseNum(it.str);
    // OCR items carry a width: two labels far apart (a header row of column titles) are separate labels, not one phrase.
    const far = prev && prev.w !== undefined && it.w !== undefined && prev.x - (it.x + it.w) > 12;
    if (v === null) { if (cur && cur.nums.length === 0 && !far) cur.label += ' ' + it.str; else { cur = { label: it.str, nums: [], x: it.x }; segs.push(cur); } }
    else if (cur) cur.nums.push(v);
    prev = it;
  }
  return segs;
}
// Hilan (חילן) slips: fixed column layout. Learned from 3 real slips (2026-11-26, Shalom's friend's; no personal data kept).
// Columns (pdf points): rate ~340-350, percent ~290-300, qty ~255-270, amount ~195-212; summary box values x<100.
export function hilan(rows) {
  const has = (r, re) => r.items.some((i) => re.test(i.str));
  const num = (r, lo, hi) => { const i = r.items.find((i) => i.x >= lo && i.x <= hi && parseNum(i.str) !== null); return i ? parseNum(i.str) : null; };
  const find = (re, lo = -1e9, hi = 1e9) => rows.find((r) => r.items.some((i) => re.test(i.str) && i.x >= lo && i.x <= hi));
  const f = {}; const set = (k, v) => { if (v !== null && v !== undefined && !Number.isNaN(v)) f[k] = Math.round(v * 100) / 100; };
  let r;
  if ((r = find(/סך-?\s*כל התשלומים/))) set('gross', num(r, 0, 100));
  if ((r = find(/נטו לתשלום/, 0, 250))) set('net', num(r, 0, 100));
  if ((r = find(/^שכר נטו$/, 0, 250))) set('netPay', num(r, 0, 100));
  if ((r = find(/^נקודות זיכוי$/, 0, 250))) {   // OCR may put the value a few points off the label's row
    const near = [r, ...rows.filter((x) => x !== r && Math.abs(x.y - r.y) <= 5)].map((x) => num(x, 0, 100)).find((v) => v !== null);
    set('creditsSlip', near ?? null);
  }
  const yOf = (re) => { const x = find(re); return x ? x.y : null; };
  const y1 = yOf(/^תשלומים בגין משרה$/), y2 = yOf(/סה"כ תשלומים בגין משרה/);
  if (y1 !== null && y2 !== null) {
    const job = rows.filter((x) => x.y < y1 && x.y > y2 && has(x, /^100%$/));
    if (job.length) { const b = job.reduce((a, x) => a + (num(x, 190, 215) || 0), 0); if (b > 0) set('base', b); set('hourly', num(job[0], 330, 360)); }
  }
  const y3 = yOf(/^תשלומים בגין שעות נוספות/), y4 = yOf(/סה"כ תשלומים בגין שעות נוספות/);
  if (y4 !== null) set('otAmount', num(find(/סה"כ תשלומים בגין שעות נוספות/), 190, 215));
  if (y3 !== null && y4 !== null) { const ot = rows.filter((x) => x.y < y3 && x.y > y4); if (ot.length) { const h = ot.reduce((a, x) => a + (num(x, 250, 272) || 0), 0); if (h > 0) set('otHours', h); } }
  if ((r = find(/הבראה/, 400))) set('havraa', num(r, 190, 215));
  if ((r = find(/^נסיעות$/, 400))) set('travel', num(r, 190, 215));
  const hdr = rows.find((x) => has(x, /^מס הכנסה$/) && has(x, /^ביטוח לאומי$/));
  if (hdr) {
    const below = rows.filter((x) => x.y < hdr.y && hdr.y - x.y <= 30).sort((a, b) => b.y - a.y);
    const vals = below.find((x) => x.items.some((i) => i.x > 330 && parseNum(i.str) !== null));   // the values row (skip side-panel rows)
    const under = (re) => { const h = hdr.items.find((i) => re.test(i.str)); if (!h || !vals) return null;
      const v = vals.items.filter((i) => parseNum(i.str) !== null && Math.abs(i.x - h.x) <= 25).sort((a, b) => Math.abs(a.x - h.x) - Math.abs(b.x - h.x))[0]; return v ? parseNum(v.str) : 0; };
    set('incomeTax', under(/^מס הכנסה$/)); set('nationalIns', under(/^ביטוח לאומי$/)); set('healthTax', under(/^ביטוח בריאות$/));
  } else if ((r = find(/^ניכויי חובה/, 400))) {
    // Photos/scans: OCR often loses the shaded header row, but the values row survives. Hilan's columns are fixed
    // (text layer of 3 slips: values at x≈548 income tax, ≈489 national insurance, ≈390 health; differences columns at ≈446/348).
    const vals = rows.filter((x) => x.y < r.y && r.y - x.y <= 35).sort((a, b) => b.y - a.y)
      .find((x) => x.items.filter((i) => i.x > 330 && parseNum(i.str) !== null).length >= 2);
    if (vals) { const at = (c) => { const v = vals.items.find((i) => Math.abs(i.x - c) <= 20 && parseNum(i.str) !== null); return v ? parseNum(v.str) : null; };
      set('incomeTax', at(546)); set('nationalIns', at(489)); set('healthTax', at(390)); }
  }
  const pen = rows.filter((x) => has(x, /^קצבה/) && x.items.some((i) => /^קצבה/.test(i.str) && i.x > 400));
  const penSum = pen.reduce((a, x) => a + (num(x, 190, 215) || 0), 0);
  if (penSum > 0) set('pensionEmp', penSum);   // rows found but no amounts read (bad photo) = unknown, not 0
  return f;
}
export function extract(items) {
  const { rows, reversed } = rowsFrom(items);
  const fields = {}; const warnings = []; const seen = []; let garbled = 0;
  if (reversed) warnings.push('טקסט הפוך זוהה ותוקן. כדאי לוודא את השדות.');
  // Year-to-date ("נתונים מצטברים") columns repeat field names with yearly totals: skip labels under that header.
  const cum = rows.flatMap((r) => r.items.filter((i) => /^מצטברים$|^נתונים מצטברים$/.test(i.str)).map((i) => ({ x: i.x, y: r.y })))[0];
  const inCum = (r, sg) => cum && r.y < cum.y && sg.x !== undefined && sg.x <= cum.x + 80 && sg.x >= cum.x - 110;
  for (const r of rows) for (const sg of segments(r)) {
    if (inCum(r, sg)) continue;
    if (GARBLED(sg.label)) { const d = decodeGarbled(sg.label); if (d && !d.includes('?')) sg.label = d; else { if (sg.nums.length) garbled++; continue; } }
    const f = sg.label && fieldFor(sg.label.trim());
    if (!f || !sg.nums.length) continue;
    seen.push({ field: f, label: sg.label, nums: sg.nums });
    if (fields[f] !== undefined) { if (f !== 'net' && f !== 'otAmount') warnings.push(`השדה "${sg.label}" הופיע פעמיים; נלקח הראשון.`); continue; }
    if (f === 'otHours') fields[f] = sg.nums[0]; else fields[f] = sg.nums[sg.nums.length - 1];
    if (f === 'otAmount' && sg.nums.length >= 2 && fields.otHours === undefined) fields.otHours = sg.nums[0];
    if (f === 'base' && sg.nums.length >= 3) {  // [qty, rate, amount]; if qty x rate = amount, that rate wins over a header value (OCR drops dots: 50.00 -> 5000)
      const [q, rate, amt] = sg.nums.slice(-3);
      if (Math.abs(q * rate - amt) < 1) fields.hourly = rate; else if (fields.hourly === undefined) fields.hourly = sg.nums[1];
    }
  }
  // Stacked layout: a label with no numbers next to it, and its value directly below (same column, within ~20pt).
  const flat = rows.flatMap((r) => r.items.map((it) => ({ ...it, ry: r.y })));
  for (const r of rows) for (const it of r.items) {
    if (parseNum(it.str) !== null) continue;
    const f = fieldFor(it.str.trim()); if (!f || fields[f] !== undefined) continue;
    const val = (o) => parseNum(o.str) ?? (f === 'workDays' ? frac(o.str) : null);  // work days may read "8/8" (worked/standard)
    const below = flat.filter((o) => o.ry < r.y && r.y - o.ry <= 20 && Math.abs(o.x - it.x) <= 30 && val(o) !== null)
      .sort((a, b) => (r.y - a.ry) - (r.y - b.ry) || Math.abs(a.x - it.x) - Math.abs(b.x - it.x))[0];
    if (below) { fields[f] = val(below); seen.push({ field: f, label: it.str, nums: [fields[f]], stacked: true }); }
  }
  if (fields.hourly !== undefined && (fields.hourly < 15 || fields.hourly > 600)) { warnings.push(`תעריף לשעה ${fields.hourly} לא נראה סביר, לא מילאתי אותו.`); delete fields.hourly; }
  if (rows.some((r) => r.items.some((i) => /חילן/.test(i.str)))) {   // Hilan: the fixed-layout reader wins over the generic one
    const months = rows.filter((r) => r.items.some((i) => /תלוש שכר לחודש/.test(i.str)));
    const first = months.length ? months[0].y : null;
    const page = first !== null ? rows.filter((r) => r.y <= first + 60 && r.y > first - 800) : rows;
    const h = hilan(page);
    for (const k of Object.keys(fields)) if (!(k in h) && !['vacBal', 'sickBal'].includes(k)) delete fields[k];
    Object.assign(fields, h);
    warnings.length = 0; warnings.push('זוהה תלוש של חילן. כדאי לוודא את השדות.');
    if (months.length > 1) warnings.push(`בקובץ יש ${months.length} תלושים. נבדק רק הראשון.`);
  }
  if (garbled) warnings.push(`${garbled} שורות בקובץ כתובות בגופן שלא ניתן לקרוא (כנראה שורות התשלומים). את השדות האלה צריך למלא ידנית.`);
  if (fields.gross && fields.net && fields.net > fields.gross) warnings.push('נטו גבוה מברוטו. ייתכן שהשדות התחלפו.');
  // Values no real slip has (seen from tilted/dark photos: work days 200050470, credit points 0). Leave them empty.
  const RANGE = { workDays: [1, 31], otHours: [0.25, 250], creditsSlip: [0.25, 15], havraa: [1, 6000], hourly: [15, 600] };
  for (const [k, [lo, hi]] of Object.entries(RANGE))
    if (fields[k] !== undefined && (fields[k] < lo || fields[k] > hi)) { delete fields[k]; warnings.push('שדה אחד נקרא עם ערך לא סביר ולא מולא. השלימו אותו ידנית מהתלוש.'); }
  // A deduction above half the gross is not real (OCR at phone resolution can drop a decimal point: 663.00 -> 66300). Leave it empty.
  if (fields.gross) for (const k of ['incomeTax', 'nationalIns', 'healthTax', 'pensionEmp'])
    if (fields[k] !== undefined && Math.abs(fields[k]) > fields.gross * 0.5) { delete fields[k]; warnings.push('שדה ניכוי אחד לא נראה סביר ולא מולא. השלימו אותו ידנית מהתלוש.'); }
  // Overtime pay must be about hours x hourly x 125%-150% (dark photo: 8.35 h / 438.40 read as 63 h / 12.60). Leave both empty if not.
  if (fields.hourly && fields.otHours && fields.otAmount) {
    const k = fields.otAmount / (fields.otHours * fields.hourly);
    if (k < 0.9 || k > 2.1) { delete fields.otHours; delete fields.otAmount; warnings.push('שעות נוספות והתשלום עליהן לא מתאימים זה לזה, ולכן לא מולאו. השלימו אותם ידנית מהתלוש.'); }
  }
  // Net can't exceed gross minus the deductions we read (other deductions only lower it). If it does, one of them was misread.
  if (fields.gross && fields.net) {
    const ded = ['incomeTax', 'nationalIns', 'healthTax', 'pensionEmp'].reduce((a, k) => a + (fields[k] > 0 ? fields[k] : 0), 0);
    if (fields.net > fields.gross - ded + Math.max(5, 0.01 * fields.gross)) warnings.push('הברוטו, הנטו והניכויים שנקראו לא מסתדרים יחד. כנראה אחד מהם נקרא לא נכון. בדקו אותם מול התלוש.');
  }
  return { fields, rows: seen, reversed, warnings };
}

// Screenshots/photos (2026-11-26): OCR in two passes. The Hebrew model reads labels well but mangles digits
// (seen: 2,058.00 -> "9000"); the English model reads digits well. Labels from 'heb', numbers from 'eng'.
// words: tesseract.js word objects {text, confidence, bbox:{x0,y0,x1,y1}} (pixels, y down). Output: items for extract().
export function ocrItems(hebWords, engWords, width) {
  const k = 595 / (width || 1);  // pixels -> A4 points, so extract()'s tolerances still fit
  const pos = (w) => ({ x: w.bbox.x0 * k, w: (w.bbox.x1 - w.bbox.x0) * k, y: -((w.bbox.y0 + w.bbox.y1) / 2) * k });
  const clean = (t) => String(t).replace(/^[^\d\-₪]+|[^\d.\-]+$/g, '');
  // OCR gives one item per word, the PDF text layer one per phrase ("סך-כל התשלומים"), and the readers match phrases.
  // So join Hebrew words that sit on one line with a word-sized gap (column gaps are much wider), reading right to left.
  const lw = hebWords.filter((w) => w.confidence > 30 && !/\d/.test(w.text) && /[֐-׿"'%]/.test(w.text))
    .map((w) => ({ text: w.text, bbox: { ...w.bbox } })).sort((a, b) => b.bbox.x1 - a.bbox.x1);
  const phrases = [];
  for (const w of lw) {
    const cy = (w.bbox.y0 + w.bbox.y1) / 2, h = w.bbox.y1 - w.bbox.y0;
    const p = phrases.find((p) => { const ph = p.bbox.y1 - p.bbox.y0, gap = p.bbox.x0 - w.bbox.x1;
      return Math.abs((p.bbox.y0 + p.bbox.y1) / 2 - cy) < 0.5 * Math.max(h, ph) && gap > -0.2 * h && gap < 0.9 * Math.max(h, ph); });
    if (p) { p.text += ' ' + w.text; p.bbox.x0 = w.bbox.x0; } else phrases.push(w);
  }
  const labels = phrases.map((w) => ({ str: w.text, ...pos(w) }));
  // The English pass also turns Hebrew words into fake numbers (seen: "שעות נוספות" -> "119011"). Drop a number whose centre sits inside a Hebrew word.
  const hebBoxes = hebWords.filter((w) => !/\d/.test(w.text) && /[֐-׿]/.test(w.text)).map((w) => w.bbox);
  const inHeb = (b) => { const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2; return hebBoxes.some((h) => cx >= h.x0 && cx <= h.x1 && cy >= h.y0 && cy <= h.y1); };
  // keep a trailing "%" (Hilan marks the regular-hours row with "100%", like the PDF text layer)
  const nums = engWords.filter((w) => w.confidence > 30 && !inHeb(w.bbox) && parseNum(clean(w.text)) !== null && /^[\d,.\-₪:%]+$/.test(w.text.replace(/[|\[\]]/g, '')))
    .map((w) => ({ str: clean(w.text) + (/\d%$/.test(w.text) ? '%' : ''), ...pos(w) }));
  return [...labels, ...nums];
}
