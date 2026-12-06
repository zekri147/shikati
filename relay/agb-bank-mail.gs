/**
 * إشعارات بنك AGB بالبريد إلى تطبيق «ميداني» (بطلب ZEKRI وموافقته يوم 6/12/2026)
 *
 * ما يفعله فقط: يقرأ رسائل AGB في بريدك، ويرسل الملف النصي المرفق بكل رسالة إلى التطبيق.
 * التطبيق يحصّل آلياً الشيك المودع الذي يطابق الرقم والمبلغ معاً، والباقي يعرضه للمدير.
 * لا يكتب في زوهو، ولا يحذف رسالة، ولا يغيّر شيئاً في بريدك.
 *
 * التكرار: يرسل رسائل اليومين الأخيرين في كل تشغيل، والتطبيق يتجاهل ما وصله من قبل
 * (كل عملية تُعرف برقم الإشعار ورقم السطر). فلا يضيع إشعار إن تعطّل تشغيل أو جمع بريدك رسائل في محادثة واحدة.
 *
 * الإعداد: خصائص السكربت (Project Settings → Script Properties):
 *   APP_URL        عنوان التطبيق، مثل https://shikati.zekri3047.workers.dev
 *   BANK_MAIL_KEY  مفتاح طويل، 32 حرفاً على الأقل (نفسه في كلاود فلير بالنوع Secret)
 *
 * ثم شغّل الدالة install مرة واحدة: تشغيل كل 15 دقيقة. والدالة backfill ترسل رسائل الستين يوماً الأخيرة مرة واحدة.
 */

var AGB_QUERY = 'from:agb@agb.dz has:attachment';
var BATCH = 40;          // التطبيق يقبل 60 إشعاراً في الطلب الواحد
var MAX_TEXT = 50000;    // وأكبر نص يقبله للإشعار الواحد

// كل 15 دقيقة: رسائل اليومين الأخيرين
function sendRecent() {
  return send_('newer_than:2d');
}

// مرة واحدة بعد التثبيت: رسائل الستين يوماً الأخيرة (التطبيق لا يفحص ما هو أقدم)
function backfill() {
  return send_('newer_than:60d');
}

function install() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'sendRecent') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('sendRecent').timeBased().everyMinutes(15).create();
  Logger.log('تم: يعمل sendRecent كل 15 دقيقة. شغّل backfill مرة واحدة لإرسال الرسائل السابقة.');
}

function send_(window) {
  var props = PropertiesService.getScriptProperties();
  var url = String(props.getProperty('APP_URL') || '').trim().replace(/\/+$/, '');
  var key = String(props.getProperty('BANK_MAIL_KEY') || '').trim();
  if (!/^https:\/\//.test(url) || key.length < 32) throw new Error('أكمل الخاصيتين APP_URL و BANK_MAIL_KEY أولاً');

  var notices = [];
  var start = 0;
  while (true) {
    var threads = GmailApp.search(AGB_QUERY + ' ' + window, start, 100);
    if (!threads.length) break;
    threads.forEach(function (th) {
      th.getMessages().forEach(function (m) {
        m.getAttachments({ includeInlineImages: false }).forEach(function (a, i) {
          var name = String(a.getName() || '').toLowerCase();
          if (!/\.txt$/.test(name) && a.getContentType() !== 'text/plain') return;
          var text = a.getDataAsString('UTF-8');
          if (!text || text.length > MAX_TEXT) return;
          notices.push({ message_id: (m.getId() + ':' + i).slice(0, 64), text: text });
        });
      });
    });
    if (threads.length < 100) break;
    start += 100;
  }

  var total = { notices: 0, added: 0, unparsed: 0 };
  for (var i = 0; i < notices.length; i += BATCH) {
    var res = UrlFetchApp.fetch(url + '/api/bank/agb', {
      method: 'post',
      contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + key },
      payload: JSON.stringify({ notices: notices.slice(i, i + BATCH) }),
      muteHttpExceptions: true
    });
    var code = res.getResponseCode();
    // رمز الخطأ فقط، دون محتوى الرد
    if (code !== 200) throw new Error('رفض التطبيق الإرسال: ' + code + (code === 401 ? ' (المفتاح لا يطابق BANK_MAIL_KEY في كلاود فلير)' : ''));
    var d = {};
    try { d = JSON.parse(res.getContentText()); } catch (err) { d = {}; }
    total.notices += Number(d.notices || 0);
    total.added += Number(d.added || 0);
    total.unparsed += Number(d.unparsed || 0);
  }
  Logger.log('أُرسل ' + total.notices + ' إشعاراً، والجديد منها ' + total.added + ' عملية، وما لم يُقرأ ' + total.unparsed + '.');
  return total;
}
