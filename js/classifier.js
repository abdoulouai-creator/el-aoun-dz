/**
 * js/classifier.js
 * محرك التكييف القانوني الذكي، البحث الموحّد بالعربية، وحاسبة حالة العود وغرامة الصلح والآجال.
 * يعتمد حصراً على قاعدة البيانات المحلية الموثّقة data/laws.json دون أي توليد عشوائي للمواد أو الغرامات.
 */

export function normalizeArabic(text) {
  if (!text) return '';
  return String(text)
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '') // إزالة التشكيل والتطويل
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[^\u0621-\u064A0-9a-z\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function getViolationById(lawData, id) {
  if (!lawData || !Array.isArray(lawData.violations)) return null;
  return lawData.violations.find((v) => v.id === id) || null;
}

export function getDeadlinesForViolation(lawData, violation) {
  if (!lawData || !Array.isArray(lawData.deadlines)) return [];
  const ids = Array.isArray(violation?.deadlines) ? violation.deadlines : [];
  return lawData.deadlines.filter((d) => ids.includes(d.id));
}

export function searchLegalData(lawData, rawQuery) {
  const q = normalizeArabic(rawQuery);
  if (!q) {
    return {
      violations: lawData.violations || [],
      articles: lawData.articles || []
    };
  }

  const tokens = q.split(' ').filter((t) => t.length >= 2);
  if (tokens.length === 0) {
    return {
      violations: lawData.violations || [],
      articles: lawData.articles || []
    };
  }

  const scoreText = (haystack, weight = 1) => {
    const norm = normalizeArabic(haystack);
    if (!norm) return 0;
    let score = 0;
    if (norm.includes(q)) score += 10 * weight;
    for (const tk of tokens) {
      if (norm.includes(tk)) score += 3 * weight;
    }
    return score;
  };

  const violations = (lawData.violations || [])
    .map((v) => {
      const score =
        scoreText(v.title, 3) +
        scoreText((v.tags || []).join(' '), 3.5) +
        scoreText(v.officialWording, 2) +
        scoreText((v.obligationArticles || []).join(' '), 2) +
        scoreText(v.penaltyArticle, 2) +
        scoreText(v.precautionaryMeasure, 1);
      return { item: v, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.item);

  const articles = (lawData.articles || [])
    .map((a) => {
      const score =
        scoreText(a.number, 4) +
        scoreText(a.title, 3) +
        scoreText((a.keywords || []).join(' '), 3) +
        scoreText(a.chapter, 1.5) +
        scoreText(a.text, 1);
      return { item: a, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.item);

  return { violations, articles };
}

/**
 * حاسبة حالة العود وغرامة الصلح والآجال القانونية
 * تستند إلى المادة 85 (المعدّلة 2018)، المادتين 86-88، والمادة 75 من الأمر 15-01 (2015).
 */
export function evaluateRecidivism(violation, flags, lawData) {
  const isRecidivist = Boolean(flags?.isRecidivist);
  const hasMultipleOffenses = Boolean(flags?.hasMultipleOffenses);
  const hasHarm = Boolean(flags?.hasHarm);

  const reasons = [];
  if (isRecidivist) {
    reasons.push('توفر حالة العود (ارتكاب مخالفة أخرى مرتبطة بالنشاط خلال 5 سنوات تلي انقضاء العقوبة السابقة — المادة 85 المعدّلة بالقانون 18-09).');
  }
  if (hasMultipleOffenses) {
    reasons.push('تعدد المخالفات المعايَنة في نفس المحضر (مانع قانوني لغرامة الصلح — المادة 86).');
  }
  if (hasHarm) {
    reasons.push('وجود ضرر لحق بالأشخاص أو الأملاك (مانع قطعي لغرامة الصلح ويستوجب المتابعة القضائية — المادة 86).');
  }

  const hasStatutoryBar = reasons.length > 0;
  const baseEligible = Boolean(violation?.settlementEligible);
  const settlementAllowed = !hasStatutoryBar && baseEligible;

  let summaryBadge = 'مؤهلة لغرامة الصلح مبدئياً';
  let summaryTone = 'success';
  let actionGuidance = violation
    ? violation.settlementAmount
    : 'في غياب موانع المادة 86، يمكن تطبيق غرامة الصلح للمخالفات غير المقرونة بعقوبة الحبس (500.000 دج لانعدام السلامة وفق المادة 70، و300.000 دج لانعدام النظافة — الأمر 15-01).';

  if (hasStatutoryBar) {
    summaryBadge = 'تُستبعد غرامة الصلح وجوباً — متابعة قضائية وتشديد العقوبة';
    summaryTone = 'danger';
    actionGuidance = isRecidivist
      ? 'تُضاعف العقوبات القانونية وجوباً لثبوت حالة العود (المادة 85)، ويُحال الملف مباشرة إلى الجهات القضائية المختصة دون اقتراح غرامة الصلح.'
      : 'يُمنع تطبيق غرامة الصلح لقيام مانع من موانع المادة 86، ويتعين تحرير محضر رسمي وإحالة الملف للمتابعة القضائية.';
  } else if (violation && !baseEligible) {
    summaryBadge = 'غير مؤهلة لغرامة الصلح بطبيعة المخالفة';
    summaryTone = 'warning';
  }

  const allDeadlines = Array.isArray(lawData?.deadlines) ? lawData.deadlines : [];

  return {
    hasStatutoryBar,
    settlementAllowed,
    summaryBadge,
    summaryTone,
    actionGuidance,
    reasons,
    deadlines: allDeadlines
  };
}

export function filterArticlesByStatus(lawData, statusFilter) {
  const list = Array.isArray(lawData?.articles) ? lawData.articles : [];
  if (!statusFilter || statusFilter === 'all') return list;
  return list.filter((a) => a.status === statusFilter);
}
