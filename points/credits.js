// Credit points calculator, Israeli employee, tax year 2026.
// Source table: knowledge/credit-points-2026.md (researcher 12-20, mostly kolzchut). Pure functions, no storage.
// Every line returns {key, points, label, why, confidence, ask?} so the UI can show sources and "ask payroll" items.

export const YEAR = 2026;
export const POINT_MONTH = 242;

const CHILD = [ // [minAge, maxAge, col1, col2]
  [0, 0, 2.5, 2.5], [1, 2, 4.5, 4.5], [3, 3, 3.5, 3.5], [4, 5, 2.5, 2.5], [6, 17, 2, 1], [18, 18, 0.5, 0],
];

export function childPoints(birthYear, column, year = YEAR) {
  const age = year - birthYear;
  const row = CHILD.find(([a, b]) => age >= a && age <= b);
  return row ? (column === 1 ? row[2] : row[3]) : 0;
}

// months of a 36-month window [startY/startM .. +35] that fall inside `year`
function monthsInYear(startY, startM, len, year) {
  let n = 0;
  for (let k = 0; k < len; k++) {
    const m = startM - 1 + k, y = startY + Math.floor(m / 12);
    if (y === year) n++;
  }
  return n;
}

export function soldierPoints(p, year = YEAR) {
  if (!p.dischargeDate || !(p.serviceMonths >= 12)) return null;
  const [y, m] = p.dischargeDate.split('-').map(Number);
  const full = p.serviceType === 'national' ? p.serviceMonths >= 24
             : p.gender === 'f' ? p.serviceMonths >= 22 : p.serviceMonths >= 23;
  const perYear = full ? 2 : 1;
  const startM = m + 1 > 12 ? 1 : m + 1, startY = m + 1 > 12 ? y + 1 : y;
  const months = monthsInYear(startY, startM, 36, year);
  if (!months) return null;
  const pts = Math.round(perYear * months / 12 * 100) / 100;
  const nearEdge = false; // thresholds confirmed vs gov.il 2026 PDF (12-20)
  return { key: 'soldier', points: pts,
    label: `חייל/ת משוחרר/ת: ${pts} נקודות ב-${year}`,
    why: `${perYear} נקודות לשנה, למשך 36 חודשים מהחודש שאחרי השחרור. ב-${year} נכנסים ${months} חודשים.`,
    confidence: nearEdge ? 'check' : 'two',
    ask: `השתחררתי ב-${m}/${y} אחרי ${p.serviceMonths} חודשי שירות. האם הנקודות לחייל משוחרר מופיעות בתלוש? (טופס 101, סעיף ח.14, עם תעודת הערכה או אישור על מהלך השירות)` };
}

export function reservistPoints(days) {
  if (!(days >= 30)) return 0;
  if (days >= 110) return 4;
  if (days < 40) return 0.5;
  if (days < 50) return 0.75;
  return 1 + Math.floor((days - 50) / 5) * 0.25;
}

export function degreePoints(p, year = YEAR) {
  const out = [];
  for (const d of p.degrees || []) {
    const start = d.finishYear + 1;
    if (d.finishYear >= 2023) {
      const per = d.kind === 'ba' ? 1 : 0.5;
      const maxYears = d.kind === 'ba' ? Math.min(d.studyYears || 3, 3) : d.kind === 'ma' ? Math.min(d.studyYears || 2, 2) : 2;
      if (year >= start && year < start + maxYears) out.push({ key: 'degree-' + d.kind, points: per,
        label: `${{ ba: 'תואר ראשון', ma: 'תואר שני', phd: 'דוקטורט במסלול ישיר' }[d.kind]}: ${per} נקודות`,
        why: `החל מהשנה שאחרי סיום התואר (${start}), עד ${maxYears} שנים.`, confidence: d.kind === 'phd' ? 'single' : 'two',
        ask: `סיימתי ${d.kind === 'ba' ? 'תואר ראשון' : 'תואר'} ב-${d.finishYear}. הגשתי טופס 119? האם הנקודה מופיעה?` });
    } else if (d.finishYear >= 2014 && (year === start || year === start + 1)) {
      out.push({ key: 'degree-' + d.kind, points: d.kind === 'ba' ? 1 : 0.5, label: 'תואר (סיום 2014–2022): שנה אחת', why: 'אפשר לקבל בשנה שאחרי הסיום או בשנה שאחריה, רק באחת מהן.', confidence: 'check',
        ask: `סיימתי תואר ב-${d.finishYear}. באיזו שנה אני מנצל/ת את הנקודה?` });
    }
  }
  return out;
}

export function immigrantPoints(p, year = YEAR) {
  if (!p.aliyahDate) return null;
  const [y, m] = p.aliyahDate.split('-').map(Number);
  const sched = y >= 2022 ? [[12, 1 / 12], [30, 1 / 4], [42, 1 / 6], [54, 1 / 12]] : [[18, 1 / 4], [30, 1 / 6], [42, 1 / 12]];
  let pts = 0, k = 0;
  for (let i = 0; i < sched[sched.length - 1][0]; i++) {
    const mm = m - 1 + i, yy = y + Math.floor(mm / 12);
    while (i + 1 > sched[k][0]) k++;
    if (yy === year) pts += sched[k][1];
  }
  pts = Math.round(pts * 100) / 100;
  return pts ? { key: 'immigrant', points: pts, label: `עולה חדש/ה: בערך ${pts} נקודות ב-${year}`, why: 'לפי מספר החודשים מהעלייה.', confidence: 'check',
    ask: `עליתי ב-${m}/${y}. האם נקודות העולה מחושבות בתלוש?` } : null;
}

// p: {gender:'m'|'f', children:[{birthYear, lives:'me'|'other'|'shared'}], singleParent:bool, otherParentAbsent:bool,
//     dischargeDate:'YYYY-MM', serviceMonths, serviceType:'army'|'national', reserveDaysPrevYear, degrees:[{kind,finishYear,studyYears}],
//     aliyahDate:'YYYY-MM', flags:{disabledChild, spouseNotWorking, alimony, ownDisability, settlement}}
export function computeCredits(p, year = YEAR) {
  const lines = [];
  lines.push({ key: 'resident', points: p.gender === 'f' ? 2.75 : 2.25, label: `תושב/ת ישראל: ${p.gender === 'f' ? '2.75' : '2.25'}`, why: p.gender === 'f' ? '2.25 לכל תושב, ועוד 0.5 לאישה.' : '2.25 לכל תושב.', confidence: 'two' });
  const kids = (p.children || []).filter(c => year - c.birthYear >= 0 && year - c.birthYear <= 18);
  let kp = 0;
  for (const c of kids) {
    let col = p.gender === 'f' ? 1 : 2;
    if (c.lives === 'other') col = 2;
    if (c.lives === 'me' && p.singleParent) col = 1;
    kp += childPoints(c.birthYear, col, year) + (p.otherParentAbsent ? childPoints(c.birthYear, col === 1 ? 2 : 1, year) : 0);
  }
  if (kids.length) lines.push({ key: 'children', points: kp, label: `ילדים (${kids.length}): ${kp} נקודות`, why: 'לפי גיל כל ילד בשנת המס. אצל אמא או ההורה שהילד גר אצלו יש יותר נקודות.', confidence: 'two',
    ask: 'האם כל הילדים שלי מופיעים בטופס 101, עם שנת לידה נכונה?' });
  if (p.singleParent && kids.length) lines.push({ key: 'single', points: 1, label: 'הורה יחיד/ה: +1', why: 'נקודה אחת, בלי קשר למספר הילדים.', confidence: 'single', ask: 'אני הורה יחיד/ה. האם קיבלתי את הנקודה הנוספת?' });
  if (p.gender === 'm' && kids.some(c => c.lives === 'me') && !p.singleParent && p.livesWithPartner === false) {
    lines.push({ key: 'father-custody', points: 0, label: 'אבא שהילדים גרים אצלו: לבדוק', why: 'יש כללים מיוחדים. לא מחשב כאן.', confidence: 'ask', ask: 'הילדים גרים אצלי. האם מגיעות לי נקודות של "עמודה 1"?' });
  }
  const s = soldierPoints(p, year); if (s) lines.push(s);
  const r = reservistPoints(p.reserveDaysPrevYear);
  if (r) lines.push({ key: 'reservist', points: r, label: `לוחם/ת מילואים: ${r} נקודות`, why: `${p.reserveDaysPrevYear} ימי מילואים בשנה הקודמת. צריך אישור מצה"ל.`, confidence: 'single',
    ask: `שירתתי ${p.reserveDaysPrevYear} ימי מילואים כלוחם/ת בשנה שעברה. מצרף/ת אישור. אפשר לעדכן את הנקודות?` });
  lines.push(...degreePoints(p, year));
  const im = immigrantPoints(p, year); if (im) lines.push(im);
  const F = p.flags || {};
  const flagText = { disabledChild: 'ילד/ה עם מוגבלות', spouseNotWorking: 'בן/בת זוג שלא עובד/ת', alimony: 'משלם/ת מזונות', ownDisability: 'נכות שלי', settlement: 'מגורים ביישוב מזכה', degreeNoYear: 'תואר אקדמי (שנת סיום לא צוינה)' };
  for (const k in flagText) if (F[k]) lines.push({ key: 'flag-' + k, points: 0, label: `${flagText[k]}: יכול להוסיף נקודות או הטבה`, why: 'לא מחשב את זה כאן.', confidence: 'ask', ask: `יש לי ${flagText[k]}. האם זה מזכה אותי בנקודות או בהטבה במס?` });
  const total = Math.round(lines.reduce((a, l) => a + l.points, 0) * 100) / 100;
  return { year, total, monthlyValue: Math.round(total * POINT_MONTH), lines, questions: lines.filter(l => l.ask).map(l => l.ask) };
}
