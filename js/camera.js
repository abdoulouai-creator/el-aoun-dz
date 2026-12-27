/**
 * js/camera.js
 * وحدة الكاميرا والفحص البصري الهجين (Offline Capture + Optional Lazy-Loaded Online Vision AI)
 * - الوضع الأوفلاين: التقاط أو اختيار صورة، ضغط عبر Canvas (أقصى عرض 1024px، جودة 0.75)،
 *   ختم التاريخ والوقت، وحفظ محلي في IndexedDB مع قائمة انتظار للتحليل لاحقاً.
 * - الوضع المعزّز (أونلاين فقط عند الطلب): تحميل كسول لـ Puter.js أو نقطة نهاية مهيأة
 *   لاستخراج تاريخ الصلاحية، التحقق الأولي من الوسم العربي، ورصد العيوب الظاهرة.
 */

export const CAMERA_DISCLAIMER =
  'مؤشر استرشادي أولي — الكاميرا لا تكشف الفساد الداخلي أو البكتيري، والتكييف القانوني النهائي يخضع لمعاينة العون أو التحليل المخبري.';

const MAX_WIDTH = 1024;
const JPEG_QUALITY = 0.75;

function formatStampDate(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * ضغط الصورة محلياً عبر HTML5 Canvas مع ختم التاريخ والوقت (100% أوفلاين)
 */
export function compressAndStampImage(file) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) {
      reject(new Error('يرجى اختيار ملف صورة صالح.'));
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('تعذر قراءة ملف الصورة.'));
    reader.onload = (ev) => {
      const img = new Image();
      img.onerror = () => reject(new Error('تعذر فك تشفير الصورة.'));
      img.onload = () => {
        const ratio = img.width > MAX_WIDTH ? MAX_WIDTH / img.width : 1;
        const targetW = Math.max(1, Math.round(img.width * ratio));
        const targetH = Math.max(1, Math.round(img.height * ratio));

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, targetW, targetH);

        // ختم التاريخ والوقت أسفل الصورة
        const now = new Date();
        const stampText = `العون الذكي | ${formatStampDate(now)}`;
        const fontSize = Math.max(14, Math.round(targetW * 0.022));
        ctx.font = `700 ${fontSize}px Tahoma, Arial, sans-serif`;
        const textW = ctx.measureText(stampText).width;
        const padX = 12;
        const padY = 8;
        const boxW = textW + padX * 2;
        const boxH = fontSize + padY * 2;

        ctx.fillStyle = 'rgba(15, 81, 50, 0.86)';
        ctx.fillRect(targetW - boxW - 10, targetH - boxH - 10, boxW, boxH);

        ctx.fillStyle = '#ffffff';
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'right';
        ctx.fillText(stampText, targetW - 10 - padX, targetH - 10 - boxH / 2);

        const dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
        const sizeKb = Math.round((dataUrl.length * 3) / 4 / 1024);

        resolve({
          dataUrl,
          width: targetW,
          height: targetH,
          sizeKb,
          capturedAt: now.toISOString()
        });
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  });
}

let puterLoadPromise = null;

function loadPuterSdkLazy() {
  if (window.puter && window.puter.ai) {
    return Promise.resolve(window.puter);
  }
  if (puterLoadPromise) return puterLoadPromise;
  puterLoadPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://js.puter.com/v2/';
    script.async = true;
    script.onload = () => {
      if (window.puter && window.puter.ai) {
        resolve(window.puter);
      } else {
        reject(new Error('تعذر تهيئة محرك الذكاء البصري (Puter.js).'));
      }
    };
    script.onerror = () => {
      puterLoadPromise = null;
      reject(new Error('تعذر تحميل طبقة الذكاء البصري — تحقق من الاتصال بالإنترنت.'));
    };
    document.head.appendChild(script);
  });
  return puterLoadPromise;
}

function buildVisionPrompt(validViolationIds) {
  const today = new Date().toISOString().slice(0, 10);
  return [
    `أنت مساعد فحص بصري أولي لأعوان الرقابة وقمع الغش في الجزائر. تاريخ اليوم هو ${today}.`,
    'حلل هذه الصورة وأجب حصراً بصيغة JSON صالحة بدون أي نص إضافي أو علامات Markdown، وبالحقول التالية فقط:',
    '{',
    '  "dlc_dluo": "التاريخ المستخرج إن وجد أو غير ظاهر",',
    '  "is_expired": true/false/null,',
    '  "has_arabic_label": "yes" | "no" | "unclear",',
    '  "visible_defects": ["قائمة العيوب الظاهرة مثل: انتفاخ علبة، تمزق تغليف، تعفن ظاهر، عرض مكشوف"],',
    `  "suggested_violation_id": "أقرب معرّف من هذه القائمة فقط أو null: ${validViolationIds.join(', ')}",`,
    '  "summary": "ملخص ملاحظة بصرية موجزة بالعربية (لا تذكر أرقام مواد قانونية أو غرامات)"',
    '}'
  ].join('\n');
}

function extractJsonObject(rawText) {
  if (!rawText) return null;
  const str = typeof rawText === 'string' ? rawText : JSON.stringify(rawText);
  const start = str.indexOf('{');
  const end = str.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(str.slice(start, end + 1));
  } catch {
    return null;
  }
}

function sanitizeVisionResult(parsed, validViolationIds) {
  const safeIds = new Set(validViolationIds);
  const suggestedId =
    parsed && typeof parsed.suggested_violation_id === 'string' && safeIds.has(parsed.suggested_violation_id)
      ? parsed.suggested_violation_id
      : null;

  return {
    dlc_dluo: parsed && parsed.dlc_dluo ? String(parsed.dlc_dluo) : 'غير ظاهر بوضوح',
    is_expired: parsed && typeof parsed.is_expired === 'boolean' ? parsed.is_expired : null,
    has_arabic_label:
      parsed && ['yes', 'no', 'unclear'].includes(parsed.has_arabic_label)
        ? parsed.has_arabic_label
        : 'unclear',
    visible_defects:
      parsed && Array.isArray(parsed.visible_defects)
        ? parsed.visible_defects.map((x) => String(x)).slice(0, 6)
        : [],
    suggested_violation_id: suggestedId,
    summary:
      parsed && parsed.summary
        ? String(parsed.summary)
        : 'تم إجراء فحص بصري أولي للصورة؛ يُرجى التحقق الميداني المباشر.',
    analyzedAt: new Date().toISOString()
  };
}

/**
 * تشغيل التحليل البصري الذكي (أونلاين فقط عند الطلب)
 */
export async function runOnlineVisionAnalysis(photoDataUrl, validViolationIds, customEndpoint = '') {
  if (!navigator.onLine) {
    throw new Error('أنت حالياً في وضع أوفلاين. تم حفظ الصورة في قائمة الانتظار ويمكن تحليلها فور عودة الإنترنت.');
  }

  const prompt = buildVisionPrompt(validViolationIds);

  // 1) إذا قام العون بتهيئة نقطة نهاية مخصصة (Cloudflare Worker / Vision API)
  if (customEndpoint && /^https?:\/\//i.test(customEndpoint.trim())) {
    const res = await fetch(customEndpoint.trim(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: photoDataUrl, prompt })
    });
    if (!res.ok) {
      throw new Error(`فشل الاتصال بنقطة التحليل المخصصة (HTTP ${res.status}).`);
    }
    const data = await res.json();
    const parsed = data.result ? extractJsonObject(data.result) || data.result : data;
    return sanitizeVisionResult(parsed, validViolationIds);
  }

  // 2) التحميل الكسول لطبقة Puter.js المجانية عند الطلب فقط
  const puter = await loadPuterSdkLazy();
  const response = await puter.ai.chat(prompt, photoDataUrl);
  const textContent =
    typeof response === 'string'
      ? response
      : response?.message?.content || response?.text || JSON.stringify(response);

  const parsed = extractJsonObject(textContent);
  if (!parsed) {
    return sanitizeVisionResult(
      { summary: String(textContent || '').slice(0, 320) },
      validViolationIds
    );
  }
  return sanitizeVisionResult(parsed, validViolationIds);
}
