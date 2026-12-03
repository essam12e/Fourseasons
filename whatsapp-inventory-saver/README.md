# WhatsApp Inventory Saver — حافظ صور المخزون من واتساب

Chrome extension (Manifest V3) for WhatsApp Web. It detects incoming image messages in the chats you monitor, extracts the product SKU from the image's caption, and saves the original image into a folder you choose, named with the SKU only:

```
رقم الصنف 179 العدد 26   →   179.jpg
```

The dashboard's **Saved pictures** tab shows every picture in the folder. Pictures saved since your last visit are marked **NEW**, and you can search by SKU, file name or message text.

Everything runs locally. There are no servers, no AI, no analytics and no user accounts.

---

## التثبيت (بالعربية)

1. فك ضغط الملف `whatsapp-inventory-saver-v2.2.0.zip` في مجلد دائم على جهازك (لا تحذفه بعد التثبيت).
2. افتح Chrome واذهب إلى `chrome://extensions`.
3. فعّل **وضع المطوّر (Developer mode)** من أعلى اليمين.
4. اضغط **تحميل إضافة غير مضغوطة (Load unpacked)** واختر المجلد الذي فككته (المجلد الذي يحتوي `manifest.json`).
5. تفتح لوحة التحكم تلقائيًا. اضغط **اختيار المجلد** واختر مجلد حفظ الصور، ثم وافق على إذن الكتابة. يُفضّل اختيار «السماح في كل زيارة» إن ظهر.
6. افتح `https://web.whatsapp.com` وسجّل الدخول.
7. المراقبة تبدأ تلقائيًا، فلا تحتاج للضغط على **بدء**.
   - **المحادثة المفتوحة حاليًا** (الوضع الافتراضي): تُراقَب المحادثة المفتوحة في واتساب.
   - **محادثات محددة**: من تبويب الإعدادات اضغط «تحميل المحادثات» واختر المحادثات المطلوبة.
8. لحفظ الصور القديمة اضغط **بدء المسح التاريخي**، أو **المتابعة من آخر موضع** لإكمال مسح سابق.

### ملاحظات مهمة

- يجب أن يبقى تبويب واتساب ويب مفتوحًا. عند إغلاق Chrome تتوقف المراقبة، وعند فتحه مجددًا تكمل الإضافة الرسائل الفائتة من آخر نقطة محفوظة.
- إذا طلب Chrome إعادة منح إذن المجلد (يحدث أحيانًا بعد إعادة تشغيل المتصفح)، يظهر شريط أصفر فيه زر **إعادة منح إذن المجلد**. يكفي ضغطه مرة واحدة، ولا داعي لاختيار المجلد من جديد. أثناء ذلك يتوقف الحفظ مؤقتًا، ولا يُحفظ أي شيء في مجلد التنزيلات بدلًا منه.
- الصور التي لا تحتوي تعليقاتها على رقم صنف واضح تظهر في تبويب **مراجعة يدوية**، ويمكنك هناك كتابة رقم الصنف وحفظها.
- إذا وصلت صورة مختلفة لرقم صنف محفوظ مسبقًا، تظهر في تبويب **التعارضات** وتختار أنت بين الإبقاء على الصورة الحالية أو الاستبدال. لا يحدث استبدال تلقائي أبدًا.

## العدد صار اختياريًا — جديد في 2.2.0

- **يكفي رقم الصنف لحفظ الصورة.** مثلًا الرسالة `رقم الصنف 7368-70` تُحفظ صورتها باسم `7368-70.jpg` حتى لو نسي المرسل كتابة العدد.
- إذا كانت الرسالة رقمًا فقط بدون كلمة «رقم الصنف» (مثل `7368-70`)، تذهب الصورة إلى **مراجعة يدوية** والرقم مكتوب مسبقًا. تحفظها بضغطة **تعيين** واحدة.
- الصور التي ليس في رسالتها أي رقم تُتجاهل كما كانت.
- الصور العالقة في المراجعة اليدوية من الإصدارات السابقة لأنها بدون عدد تُحفظ تلقائيًا بعد التحديث.
- لإرجاع الشرط القديم (رقم الصنف + العدد معًا)، فعّل من الإعدادات خيار «لا تحفظ الصورة إلا إذا كان في الرسالة العدد أيضًا».

## الحفظ التلقائي الفوري — جديد في 2.1.0

- **لا حاجة للضغط على «بدء» ولا للمسح التاريخي.** المراقبة تعمل تلقائيًا من أول تشغيل. أي صورة تُرسل في المحادثة المفتوحة (رقم صنف + عدد) تُحفظ مباشرة في المجلد خلال ثوانٍ.
- لم تعد الإضافة تعتمد على إشعار واتساب بوصول الرسالة فقط. كل 3 ثوانٍ تقرأ آخر رسائل المحادثة المفتوحة، فتُحفظ حتى الصورة التي ظهرت بعد رسالتها بلحظات.
  - الصور التي أُرسلت قبل تشغيل المراقبة لا تُحفظ بهذه الطريقة. لحفظها استخدم المسح التاريخي.
  - لا تُحمّل أي صورة مرتين.
- إذا ضغطت «إيقاف» بنفسك، تبقى المراقبة متوقفة حتى تضغط «بدء».
- تحديث مكتبة WA-JS إلى 4.8.6 لتتوافق مع آخر تحديث لواتساب ويب.
- الأوقات في واجهة واتساب العربية (مثل «٨:٠٣ م») تُقرأ بشكل صحيح في الوضع الاحتياطي.

## الصور المحفوظة والبحث — جديد في 2.0.0

- الإصدار 2.0.0 يحفظ الصور فقط. **حُذفت كل ميزات Excel والجرد والبحث بالصورة والبحث في الإنترنت نهائيًا.**
- **يحفظ فقط الصور التي في رسالتها رقم صنف وعدد** (مثلًا `رقم الصنف 7095 -1 العدد 5` تُحفظ باسم `7095-1.jpg`). يحفظها مباشرة في المجلد الذي اخترته.
  - تُتجاهل الصور العشوائية.
  - إذا كان في الرسالة رقم الصنف بدون عدد، تظهر الصورة في **مراجعة يدوية**.
- رقم الصنف يبقى كما كُتب بالرموز والحروف، مثل `7392-205-2` و`7386-M`. الشرطة المائلة `/` تتحول إلى `-`.
- تبويب **الصور المحفوظة** هو أول تبويب في لوحة التحكم، ويعرض كل صور المجلد:
  - الأحدث أولًا.
  - **الصورة الجديدة** (المحفوظة بعد آخر مرة شاهدت فيها الصور) عليها علامة **«جديد»** وإطار برتقالي، ويظهر عددها على التبويب وفي النافذة الصغيرة للإضافة.
  - مربع **بحث** برقم الصنف أو اسم الملف أو نص الرسالة أو اسم المحادثة. يقبل الأرقام العربية (٧٠٩٥) والمسافات (`7095 -1`).
  - خيار **الجديدة فقط**، وزر **تعليم الكل كمُشاهَد**.
  - اضغط أي صورة لتكبيرها وترى رقم الصنف ووقت الحفظ ونص الرسالة. تنتقل بين الصور بالأسهم، والصورة التي فتحتها تزول عنها علامة «جديد».
- عند الترقية من إصدار سابق:
  - تُحذف بيانات الجرد من الإضافة تلقائيًا.
  - **ملف Excel الموجود في مجلدك لا يُلمس.** احذفه بنفسك إن أردت.
  - سجل الصور المحفوظة يبقى كما هو، فلا يُعاد تحميل أي صورة.

### النسخ الاحتياطي

- تُحفظ نسخة احتياطية تلقائيًا داخل مجلد الصور، في المجلد الفرعي «نسخ احتياطية - حافظ المخزون».
- إذا حذفت الإضافة وثبّتها من جديد، اختر نفس المجلد واضغط **استعادة**. تعود الإضافة من آخر عملية ولا تُحمّل الصور المحفوظة مرة ثانية.

---

## Install (English)

1. Unzip the release zip into a permanent folder.
2. Open `chrome://extensions` and enable **Developer mode**.
3. Click **Load unpacked** and select the unzipped folder (the one that contains `manifest.json`).
4. The dashboard opens. Click **Select folder** and grant write access.
5. Open WhatsApp Web and log in. Monitoring starts automatically, and pictures sent in the open chat are saved within seconds.

## Build from source

```bash
npm install
npm test            # unit + integration tests (Vitest)
npm run build       # type-check + production build into dist/
npm run test:e2e    # real-Chromium end-to-end test of the built extension
npm run package     # release/whatsapp-inventory-saver-v<version>.zip
```

## Architecture

```
web.whatsapp.com tab                                   extension
┌──────────────────────────────────────────┐   ┌──────────────────────────────────────┐
│ MAIN world                               │   │ service worker (thin, stateless)      │
│  wpp-config.js  (WA-JS privacy hardening)│   │  keeps the offscreen engine alive,    │
│  wppconnect-wa.js (WA-JS)                │   │  serves chrome.storage settings        │
│  page-bridge.js                          │   ├──────────────────────────────────────┤
│   ├ WppAdapter  (primary)                │   │ offscreen document = ENGINE           │
│   ├ DomAdapter  (fallback)               │   │  SKU parser → queue → downloader →    │
│   ├ MessageObserver (privacy filter)     │   │  duplicate detector → folder writer → │
│   └ SmartScroller (DOM history loading)  │   │  verify → commit (IndexedDB)          │
│        ⇅ window.postMessage              │   │  resume engine / checkpoints          │
│ ISOLATED world: content.js  ⇄ Port ⇄─────┼──▶│                                        │
└──────────────────────────────────────────┘   ├──────────────────────────────────────┤
                                               │ popup + dashboard (React, AR/EN)      │
                                               └──────────────────────────────────────┘
```

| Folder | Responsibility |
|---|---|
| `src/whatsapp/` | Compatibility layer. `protocol.ts` defines the wire format. `adapters/` holds everything that knows about WhatsApp Web internals: WA-JS adapter, DOM adapter, selectors, normalisation. `page/` holds the MAIN-world scripts. When WhatsApp changes, only this folder needs updating. |
| `src/engines/sku-parser` | Rule-based Arabic and English SKU extraction, with Arabic-Indic and Persian digit normalisation. Captions that are ambiguous or have no label are rejected. |
| `src/engines/media-downloader` | Downloads the original media, validates the magic bytes, checks for truncation, hashes with SHA-256, and retries with backoff. |
| `src/engines/duplicate-detector` | De-duplicates by message id, WhatsApp media hash, and SHA-256 of the content on disk. Detects conflicts. |
| `src/engines/smart-scroll` | Adaptive scrolling of the virtualised message list. Detects stalls and the start of the chat, and restores the user's scroll position. |
| `src/engines/resume-engine` | Per-chat checkpoints and reconciliation of interrupted tasks. |
| `src/engines/message-observer` | Privacy filter, burst batching, in-memory de-duplication. |
| `src/storage/database` | IndexedDB schema and transactional repository. |
| `src/storage/filesystem` | File System Access API. Writes are verified by reading back size and hash, and existing files are never overwritten. |
| `src/storage/queue` | Bounded-concurrency queue with pause reasons and delayed retries. |
| `src/utils/gallery.ts` + `src/dashboard/Gallery.tsx` | Saved-pictures gallery: joins the folder with the saved-file records, tracks "new" pictures, and handles search. |
| `src/background/engine.ts` | The orchestrator. It does not depend on `chrome.*`, so it is fully tested in Node. |

### Data integrity rules

- A message id is recorded once and never processed twice, including across restarts.
- Before marking a task `completed`, the engine writes the file, reads it back, and compares size and SHA-256. The file record and task completion are then committed in one IndexedDB transaction.
- Before writing, the intent (`writing` plus expected hash) is persisted. After a crash, reconciliation confirms the file against the disk or re-queues the task.
- Chrome's `createWritable()` writes to a swap file and replaces the target atomically on `close()`. An empty placeholder left by a failed write is removed.
- The engine never overwrites a file automatically. It never creates `179 (1).jpg` and never adds timestamps or random characters to names. The same SKU with different content becomes a **conflict** that the user resolves.
- The checkpoint never moves past a message that is still pending, downloading or writing.
- If the selected folder is not accessible, the queue pauses and shows an error. The engine never falls back to Downloads.

### Privacy

- Permissions: `storage`, `unlimitedStorage`, `offscreen`, `alarms`, plus a content script on `https://web.whatsapp.com/*`. No other sites, no remote code, no network requests of its own.
- WA-JS ships with Google Analytics and a device-name feature. `wpp-config.js` runs before WA-JS and disables both, along with link-preview servers and status sync.
- Only monitored chats are forwarded from the page to the engine.
- The extension never sends, edits or deletes WhatsApp messages.

Third-party components: WA-JS (Apache-2.0), JSZip (MIT/GPLv3 dual, used under MIT), idb (ISC), React (MIT).

## Known limitations

- **WA-JS depends on WhatsApp Web internals.** WA-JS 4.8.5 is bundled. If a WhatsApp update breaks WA-JS, the page bridge switches to the **DOM fallback** after about 45 seconds and the dashboard shows a banner. Fallback mode has these limits:
  - It only monitors and scans the chat that is open in the WhatsApp UI.
  - Missed messages after a restart can't be fetched by id. Use the historical scan with the chat open instead.
  - Timestamps are approximate.
  - It saves the full-resolution blob that WhatsApp renders. It never saves blurred thumbnails: if only a thumbnail is present, it clicks WhatsApp's own download button and waits, and otherwise retries later.
  - To fix: update `@wppconnect/wa-js` and rebuild.
- **Folder permission persistence is controlled by Chrome.** The folder handle is stored in IndexedDB, so you never need to pick the folder again. Chrome may still ask for the permission again after a browser restart. That takes one click on **Reconnect folder permission**.
- **"Open folder":** browsers cannot open OS folders. The **Saved pictures** gallery shows the selected folder instead.
- **History:** the scan reads what WhatsApp Web has locally (WA-JS) and scrolls the open chat to make WhatsApp load more from the phone. Messages that WhatsApp Web cannot load are reported as unavailable.
- **Monitoring needs Chrome and a WhatsApp Web tab to be open.** Nothing runs while Chrome is closed. Missed messages are caught up after the next start.

## Verification status

- Unit and integration tests cover the required scenarios, the gallery (new markers and search), backup and restore, and the upgrade that removes the Excel data. They use a simulated WhatsApp, an in-memory File System Access implementation and fake-indexeddb.
- The end-to-end test (`npm run test:e2e`) loads the built extension in real Chromium. It drives a local page that reproduces WhatsApp Web's DOM, then verifies:
  - `7095-1.jpg` and `7392-205-2.jpg` are written through the real File System Access API.
  - Only pictures with a SKU and a count are saved, and no Excel file is written.
  - The gallery shows the saved pictures with the NEW marker. Search, the viewer, the popup count and "mark all as seen" all work.
- **Not yet verified:** the acceptance tests against a real, authenticated WhatsApp Web session, which covers the WA-JS path. Run the acceptance checklist in a real session before relying on the extension in production.
