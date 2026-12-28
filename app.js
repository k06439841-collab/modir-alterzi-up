(() => {
'use strict';

/* ===== التخزين ===== */
const KEYS = { orders: 'galabeya_orders_v1', customers: 'tailor_customers_v1', expenses: 'tailor_expenses_v1', settings: 'tailor_settings_v1' };
const BACKUP_KEY = 'tailor_last_backup', SNOOZE_KEY = 'tailor_backup_snooze', SAFETY_KEY = 'tailor_before_v4';
const BASE_MEASURES = [['chest', 'الصدر'], ['neck', 'القب'], ['armhole', 'التقويرة'], ['sleeveWidth', 'وسع الكم'], ['hem', 'وسع الديل'], ['sleeve', 'طول الكم'], ['length', 'الطول صافي'], ['waist', 'البدن'], ['shoulder', 'الكتف'], ['belly', 'كرش'], ['pocket', 'الخزنة']];
const DEFAULT_SETTINGS = { shopName: '', shopPhone: '', lastNo: 0, extraMeasures: [] };

const $ = id => document.getElementById(id);
function readJson(key, fallback) { try { const v = JSON.parse(localStorage.getItem(key)); return v ?? fallback; } catch { return fallback; } }
const readList = key => { const v = readJson(key, []); return Array.isArray(v) ? v : []; };

let state = loadState();
let dateFilter = 'all', toastTimer = null, deferredInstall = null, saving = false;
let draftItems = [], draftPayments = [], customerPhoto = null, clearCustomerPhoto = false, detailsId = null, detailsUrls = [];

function loadState() {
  return { orders: readList(KEYS.orders), customers: readList(KEYS.customers), expenses: readList(KEYS.expenses), settings: { ...DEFAULT_SETTINGS, ...readJson(KEYS.settings, {}) } };
}
function save(changes) {
  const names = Object.keys(changes), old = names.map(n => localStorage.getItem(KEYS[n]));
  try {
    names.forEach(n => localStorage.setItem(KEYS[n], JSON.stringify(changes[n])));
    state = { ...state, ...changes };
    return true;
  } catch {
    names.forEach((n, i) => { try { old[i] === null ? localStorage.removeItem(KEYS[n]) : localStorage.setItem(KEYS[n], old[i]); } catch {} });
    notify('تعذر الحفظ. تأكد من وجود مساحة متاحة في المتصفح.');
    return false;
  }
}

const id = prefix => prefix + '-' + (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10));
const digits = v => String(v ?? '').replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d));
const norm = v => digits(v).toLowerCase().replace(/[ً-ٰٟـ]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/\s+/g, ' ').trim();
function phoneKey(v) {
  let p = digits(v).replace(/\D/g, '').replace(/^00/, '');
  if (/^201\d{9}$/.test(p)) p = '0' + p.slice(2);
  return p;
}
function parseNum(v) {
  let s = digits(v).replace(/[\s٬]/g, '').replace(/[٫،]/g, '.');
  if (!s) return '';
  s = /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s) ? s.replace(/,/g, '') : s.replace(/,/g, '.');
  return /^(\d+(\.\d*)?|\.\d+)$/.test(s) ? Number(s) : NaN;
}
const round = n => Math.round(n * 100) / 100;
const money = v => new Intl.NumberFormat('ar-EG', { maximumFractionDigits: 2 }).format(Number(v) || 0);
function dateKey(d = new Date()) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
function dateFmt(v) {
  if (!v) return '—';
  const d = new Date(v + 'T00:00:00');
  return Number.isNaN(+d) ? '—' : new Intl.DateTimeFormat('ar-EG', { day: 'numeric', month: 'short', year: 'numeric' }).format(d);
}
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function notify(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 3200); }
function showError(elId, msg) { const e = $(elId); e.textContent = msg; e.hidden = !msg; if (msg) e.scrollIntoView({ block: 'nearest' }); }
const closeDialog = d => { if (d.open) d.close(); };

const measures = () => BASE_MEASURES.concat(state.settings.extraMeasures.map(m => [m.key, m.label]));
const orderTotal = o => round(o.items.reduce((a, it) => a + (Number(it.qty) || 1) * (Number(it.price) || 0), 0));
const orderPaid = o => round(o.payments.reduce((a, p) => a + (Number(p.amount) || 0), 0));
const orderRemain = o => Math.max(0, round(orderTotal(o) - orderPaid(o)));
const pieces = o => o.items.reduce((a, it) => a + (Number(it.qty) || 1), 0);
const isOverdue = o => !!o.delivery && o.delivery < dateKey() && o.status !== 'تم التسليم';

function upgradeOrder(o) {
  const fixItems = list => list.map(it => { const { fabricPhotoId, pendingPhotos, ...rest } = it; return { ...rest, photoIds: itemPhotoIds(it) }; });
  if (Array.isArray(o.items) && Array.isArray(o.payments)) return { ...o, items: fixItems(o.items) };
  const { style, fabric, fabricPhotoId, price, deposit, ...rest } = o;
  return {
    ...rest,
    items: Array.isArray(o.items) ? fixItems(o.items) : [{ id: id('ITM'), qty: 1, style: style || '', fabric: fabric || '', photoIds: fabricPhotoId ? [fabricPhotoId] : [], price: Number(price) || 0 }],
    payments: Array.isArray(o.payments) ? o.payments : (Number(deposit) > 0 ? [{ id: id('PAY'), date: o.orderDate || String(o.updatedAt || '').slice(0, 10) || dateKey(), amount: Number(deposit), note: 'عربون' }] : [])
  };
}
function numberOrders(list, lastNo) {
  let last = Math.max(Number(lastNo) || 0, ...list.map(o => Number(o.no) || 0));
  const used = new Set();
  const sorted = list.slice().sort((a, b) => String(a.orderDate || a.updatedAt || '').localeCompare(String(b.orderDate || b.updatedAt || '')));
  const numbers = new Map();
  for (const o of sorted) { let n = Number(o.no) || 0; if (!n || used.has(n)) n = ++last; used.add(n); numbers.set(o.id, n); }
  return { orders: list.map(o => ({ ...o, no: numbers.get(o.id) })), lastNo: last };
}

function findCustomer(name, phone, list = state.customers) {
  const n = norm(name), p = phoneKey(phone);
  if (!n) return null;
  const sameName = list.filter(c => norm(c.name) === n);
  if (p) return sameName.find(c => phoneKey(c.phone) === p) || sameName.find(c => !phoneKey(c.phone)) || null;
  return sameName.length === 1 ? sameName[0] : null;
}
const isDuplicate = (c, list) => list.some(x => x.id !== c.id && norm(x.name) === norm(c.name) && phoneKey(x.phone) === phoneKey(c.phone));
const pickMeasures = src => Object.fromEntries(measures().map(([k]) => [k, String(src[k] ?? '')]));
const MEASURE_ALIASES = [['hem', 'x_hem']];
function migrateMeasures(rec) {
  if (!rec) return rec;
  let out = rec;
  for (const [to, from] of MEASURE_ALIASES) {
    if (!String(out[to] ?? '').trim() && String(out[from] ?? '').trim()) out = { ...out, [to]: out[from] };
  }
  return out;
}
const RETIRED_MEASURES = ['x_hem', 'sideLength', 'x_cuff'];
function migrateMeasureSettings(extra) {
  return (Array.isArray(extra) ? extra : []).filter(m => m && m.key && m.label && !RETIRED_MEASURES.includes(m.key));
}
const SLEEVE_FIX_KEY = 'tailor_sleeve_map_v18';
const BACKUP_VERSION = 5;
function moveSleeveToWidth(rec) {
  if (!rec) return rec;
  const width = String(rec.sleeveWidth ?? '').trim(), sleeve = String(rec.sleeve ?? '').trim();
  if (width || !sleeve) return rec;
  return { ...rec, sleeveWidth: rec.sleeve, sleeve: '' };
}
function newCustomer(source) {
  const now = new Date().toISOString();
  return { id: id('CUS'), name: source.name || '', phone: source.phone || '', ...pickMeasures(source), notes: '', photoId: '', createdAt: now, updatedAt: now };
}
function linkOrders(orders, customers) {
  const list = customers.slice();
  const linked = orders.map(o => {
    if (o.customerId !== undefined || !o.name) return o;
    let c = findCustomer(o.name, o.phone, list);
    if (!c) { c = newCustomer(o); list.push(c); }
    return { ...o, customerId: c.id };
  });
  return { orders: linked, customers: list };
}

function startupUpgrade() {
  const needs = state.orders.some(o => !Array.isArray(o.items) || !Array.isArray(o.payments) || !o.no || o.customerId === undefined);
  const sleeveFix = !localStorage.getItem(SLEEVE_FIX_KEY);
  const ordersFixed = state.orders.map(o => { const m = migrateMeasures(upgradeOrder(o)); return sleeveFix ? moveSleeveToWidth(m) : m; });
  const customersFixed = state.customers.map(c => sleeveFix ? moveSleeveToWidth(migrateMeasures(c)) : migrateMeasures(c));
  const extraFixed = migrateMeasureSettings(state.settings.extraMeasures);
  const changed = needs || JSON.stringify(ordersFixed) !== JSON.stringify(state.orders) || JSON.stringify(customersFixed) !== JSON.stringify(state.customers) || JSON.stringify(extraFixed) !== JSON.stringify(state.settings.extraMeasures);
  if (!changed) { if (sleeveFix) { try { localStorage.setItem(SLEEVE_FIX_KEY, '1'); } catch {} } return; }
  try { if (!localStorage.getItem(SAFETY_KEY)) localStorage.setItem(SAFETY_KEY, JSON.stringify({ orders: state.orders, customers: state.customers })); } catch {}
  const linked = linkOrders(ordersFixed, customersFixed);
  const numbered = numberOrders(linked.orders, state.settings.lastNo);
  if (save({ orders: numbered.orders, customers: linked.customers, settings: { ...state.settings, lastNo: numbered.lastNo, extraMeasures: extraFixed } })) {
    try { localStorage.setItem(SLEEVE_FIX_KEY, '1'); } catch {}
  }
}

let photoDb = null;
function db() {
  return photoDb || (photoDb = new Promise((resolve, reject) => {
    const req = indexedDB.open('tailor_manager_photos', 2);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains('photos')) d.createObjectStore('photos', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
}
function photoTx(mode, work) {
  return db().then(d => new Promise((resolve, reject) => {
    const tx = d.transaction('photos', mode), req = work(tx.objectStore('photos'));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  }));
}
const putPhoto = (blob, key = id('IMG')) => photoTx('readwrite', s => s.put({ id: key, blob, type: blob.type || 'image/jpeg' })).then(() => key);
const getPhoto = key => photoTx('readonly', s => s.get(key)).then(r => r?.blob || null);
const removePhoto = key => key ? photoTx('readwrite', s => s.delete(key)).catch(() => {}) : Promise.resolve();
function compressPhoto(file) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) return reject(new Error('not image'));
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight)), canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      canvas.toBlob(b => b ? resolve(b) : reject(new Error('compress')), 'image/jpeg', .88);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('open')); };
    img.src = url;
  });
}
function setPreview(img, blob) {
  if (img.dataset.url) URL.revokeObjectURL(img.dataset.url);
  if (!blob) { img.hidden = true; img.removeAttribute('src'); delete img.dataset.url; return; }
  img.dataset.url = img.src = URL.createObjectURL(blob);
  img.hidden = false;
}
const loadPreview = (key, img) => key ? getPhoto(key).then(b => setPreview(img, b)).catch(() => {}) : Promise.resolve();

function openView(view) {
  document.querySelectorAll('.app-view').forEach(x => x.hidden = x.id !== view);
  document.querySelectorAll('.nav-button').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  renderAll();
}
const BRAND_TAGLINE = 'الزباين وطلبات التفصيل في مكان واحد';
function renderBrand() {
  const el = $('brandSubtitle');
  if (el) el.textContent = state.settings.shopName || BRAND_TAGLINE;
}
function renderAll() { renderBrand(); renderOrders(); renderCustomers(); renderReport(); renderBackupBanner(); }

function searchTerms() {
  const quick = $('quickSearch').value;
  return { name: norm($('nameSearch').value), phone: phoneKey($('phoneSearch').value), quick: norm(quick), quickPhone: phoneKey(quick), quickNo: /^#?\d{1,5}$/.test(digits(quick).trim()) ? Number(digits(quick).replace(/\D/g, '')) : 0 };
}
function matchesDate(o) {
  if (dateFilter === 'all') return true;
  if (dateFilter === 'late') return isOverdue(o);
  if (!o.delivery || o.status === 'تم التسليم') return false;
  const today = dateKey(), end = new Date(); end.setDate(end.getDate() + 6);
  return dateFilter === 'today' ? o.delivery === today : o.delivery >= today && o.delivery <= dateKey(end);
}
function filteredOrders() {
  const t = searchTerms(), status = $('statusFilter').value;
  return state.orders.filter(o =>
    (!t.name || norm(o.name).includes(t.name) || t.name.replace('#', '') === String(o.no)) &&
    (!t.phone || phoneKey(o.phone).includes(t.phone)) &&
    (!t.quick || norm(o.name).includes(t.quick) || (t.quickPhone && phoneKey(o.phone).includes(t.quickPhone)) || (t.quickNo && o.no === t.quickNo)) &&
    (status === 'all' || o.status === status) && matchesDate(o)
  ).sort((a, b) => (a.delivery || '9999').localeCompare(b.delivery || '9999'));
}
const hasQuery = () => { const t = searchTerms(); return !!(t.name || t.phone || t.quick); };

function renderOrders() {
  const rows = filteredOrders(), query = hasQuery(), body = $('ordersBody');
  const filtered = query || dateFilter !== 'all' || $('statusFilter').value !== 'all';
  $('emptyState').hidden = rows.length > 0;
  $('emptyState').querySelector('h3').textContent = filtered && state.orders.length ? 'مفيش طلبات مطابقة' : 'لسه مفيش طلبات';
  $('emptyAddButton').hidden = filtered && state.orders.length > 0;
  $('resultCount').textContent = money(rows.length) + ' طلب';
  $('searchHint').classList.toggle('has-query', query);
  $('searchHint').textContent = query ? 'تم العثور على ' + money(rows.length) + ' طلب مطابق. النتيجة مميزة بالأصفر.' : 'ابحث بالاسم أو الموبايل أو رقم الطلب.';
  body.innerHTML = rows.map(o => {
    const first = o.items[0] || {};
    const status = o.status === 'تم التسليم' ? 'status-done' : o.status === 'جاهز' ? 'status-ready' : 'status-active';
    return '<tr class="' + (query ? 'search-match' : '') + '" data-id="' + esc(o.id) + '">' +
      '<td data-action="edit" role="button" tabindex="0" title="اضغط لتعديل الطلب"><span class="customer-name">' + esc(o.name) + '</span> <span class="order-no">#' + money(o.no) + '</span><span class="customer-phone">' + esc(o.phone || 'بدون رقم') + '</span></td>' +
      '<td class="style-cell"><span class="style-title">' + esc(first.style || 'تفصيلة جلابية') + '</span><span class="fabric-text">' + esc(first.fabric || 'القماش غير محدد') + ' · ' + money(pieces(o)) + ' قطعة</span></td>' +
      '<td><span class="delivery-date">' + dateFmt(o.delivery) + '</span>' + (isOverdue(o) ? '<span class="late-badge"><span class="late-clock" aria-hidden="true">◷</span> متأخر</span>' : '') + '</td>' +
      '<td class="amount">' + money(orderTotal(o)) + '</td><td>' + money(orderPaid(o)) + '</td><td class="amount remaining">' + money(orderRemain(o)) + '</td>' +
      '<td><span class="status-pill ' + status + '">' + esc(o.status || 'قيد التنفيذ') + '</span></td>' +
      '<td><div class="row-actions">' +
      '<button class="small-action primary" data-action="details" data-id="' + esc(o.id) + '">التفاصيل</button>' +
      '<button class="icon-btn danger" data-action="delete" data-id="' + esc(o.id) + '" aria-label="حذف الطلب" title="حذف الطلب"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6.5h16"/><path d="M9.5 6.5V4.6a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v1.9"/><path d="M6.5 6.5 7.4 19a1.4 1.4 0 0 0 1.4 1.3h6.4a1.4 1.4 0 0 0 1.4-1.3l.9-12.5"/><path d="M10.5 10v6.5M13.5 10v6.5"/></svg></button>' +
      '</div></td></tr>';
  }).join('');
  const delivered = state.orders.filter(o => o.status === 'تم التسليم').length;
  $('totalCount').textContent = money(state.orders.length);
  $('activeCount').textContent = money(state.orders.length - delivered);
  $('deliveredCount').textContent = money(delivered);
  $('balanceTotal').textContent = money(state.orders.reduce((a, o) => a + orderRemain(o), 0));
}

function filteredCustomers() {
  const n = norm($('customerNameSearch').value), p = phoneKey($('customerPhoneSearch').value);
  return state.customers.filter(c => (!n || norm(c.name).includes(n)) && (!p || phoneKey(c.phone).includes(p))).sort((a, b) => a.name.localeCompare(b.name, 'ar'));
}
function renderCustomers() {
  const list = filteredCustomers(), cb = $('customersBody'), defs = measures();
  const query = !!(norm($('customerNameSearch').value) || phoneKey($('customerPhoneSearch').value));
  cb.querySelectorAll('img[data-url]').forEach(img => URL.revokeObjectURL(img.dataset.url));
  cb.innerHTML = '';
  $('customersHead').innerHTML = ['الصورة', 'اسم الزبون', 'رقم الموبايل', ...defs.map(d => d[1]), 'آخر تحديث', 'إجراءات'].map(h => '<th>' + esc(h) + '</th>').join('');
  $('customerCount').textContent = money(list.length) + ' زبون';
  $('customersEmpty').hidden = list.length > 0;
  $('customerSearchHint').classList.toggle('has-query', query);
  $('customerSearchHint').textContent = query ? 'تم العثور على ' + money(list.length) + ' زبون. اضغط على الصورة لتكبيرها، أو الاسم لتعديل المقاسات.' : 'اضغط على الصورة لتكبيرها، أو على الاسم لتعديل الملف والمقاسات.';
  for (const c of list) {
    const row = document.createElement('tr');
    if (query) row.className = 'customer-match';
    const count = state.orders.filter(o => o.customerId === c.id).length;
    const filled = defs.filter(([k]) => c[k]);
    const mobile = filled.length ? '<details class="mobile-measurements"><summary>المقاسات (' + money(filled.length) + ')</summary><div>' + filled.map(([k, l]) => '<span>' + esc(l) + ': <b>' + esc(c[k]) + '</b></span>').join('') + '</div></details>' : '';
    const avatarHtml = c.photoId
      ? '<span class="avatar-fallback" data-customer-action="add-photo" data-id="' + esc(c.id) + '" title="إضافة صورة للزبون">' + esc((c.name || '؟').slice(0, 1)) + '<span class="avatar-cam-badge"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l1.5-2.5h7L17 8h3a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2Z"/><circle cx="12" cy="14" r="3"/></svg></span></span><img class="profile-avatar zoomable-photo" data-cname="' + esc(c.name) + '" alt="صورة ' + esc(c.name) + '" hidden>'
      : '<button type="button" class="avatar-fallback add-photo-avatar" data-customer-action="add-photo" data-id="' + esc(c.id) + '" title="إضافة صورة للزبون">' + esc((c.name || '؟').slice(0, 1)) + '<span class="avatar-cam-badge" aria-hidden="true"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l1.5-2.5h7L17 8h3a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2Z"/><circle cx="12" cy="14" r="3"/></svg></span></button>';

    row.innerHTML = '<td class="avatar-cell">' + avatarHtml + '</td>' +
      '<td class="col-name"><span class="customer-name" data-customer-action="edit" data-id="' + esc(c.id) + '" role="button" tabindex="0" title="اضغط لتعديل الملف والمقاسات">' + esc(c.name) + '</span>' + mobile + '</td>' +
      '<td class="col-phone customer-phone">' + esc(c.phone || '—') + '</td>' +
      defs.map(([k]) => '<td class="customer-measure">' + esc(c[k] || '—') + '</td>').join('') +
      '<td class="col-updated">' + dateFmt((c.updatedAt || '').slice(0, 10)) + '</td>' +
      '<td class="col-actions"><div class="profile-actions">' +
      '<button type="button" class="icon-btn add-order-btn" data-customer-action="order" data-id="' + esc(c.id) + '" aria-label="إضافة طلب جديد" title="طلب جديد"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button>' +
      (c.phone ? '<button type="button" class="icon-btn call" data-customer-action="call" data-id="' + esc(c.id) + '" aria-label="اتصال" title="اتصال"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 3.5h3l1.6 4-2 1.4a12 12 0 0 0 5.9 5.9l1.4-2 4 1.6v3a2 2 0 0 1-2.2 2A17 17 0 0 1 4.5 5.7 2 2 0 0 1 6.5 3.5Z"/></svg></button>' : '') +
      '<button type="button" class="icon-btn danger" data-customer-action="delete" data-id="' + esc(c.id) + '" aria-label="حذف" title="حذف الزبون"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6.5h16"/><path d="M9.5 6.5V4.6a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v1.9"/><path d="M6.5 6.5 7.4 19a1.4 1.4 0 0 0 1.4 1.3h6.4a1.4 1.4 0 0 0 1.4-1.3l.9-12.5"/><path d="M10.5 10v6.5M13.5 10v6.5"/></svg></button>' +
      '</div></td>';
    cb.appendChild(row);
    if (c.photoId) {
      const img = row.querySelector('.profile-avatar');
      loadPreview(c.photoId, img).then(() => {
        if (!img.hidden) {
          const fb = row.querySelector('.avatar-fallback');
          if (fb) fb.hidden = true;
        }
      });
    }
  }
}

function renderReport() {
  const month = $('reportMonth').value || dateKey().slice(0, 7);
  const inMonth = d => String(d || '').startsWith(month);
  const collected = round(state.orders.flatMap(o => o.payments).filter(p => inMonth(p.date)).reduce((a, p) => a + Number(p.amount || 0), 0));
  const monthOrders = state.orders.filter(o => inMonth(o.orderDate));
  const expenses = state.expenses.filter(e => inMonth(e.date)).sort((a, b) => b.date.localeCompare(a.date));
  const spent = round(expenses.reduce((a, e) => a + Number(e.amount || 0), 0));
  $('repCollected').textContent = money(collected);
  $('repExpenses').textContent = money(spent);
  $('repNet').textContent = money(round(collected - spent));
  $('repOrders').textContent = money(monthOrders.length);
  $('repDetails').textContent = 'طلبات الشهر: ' + money(monthOrders.reduce((a, o) => a + pieces(o), 0)) + ' قطعة بقيمة ' + money(monthOrders.reduce((a, o) => a + orderTotal(o), 0)) + '. تم تسليم ' + money(state.orders.filter(o => inMonth(o.deliveredAt)).length) + ' طلب خلال الشهر.';
  $('expensesBody').innerHTML = expenses.map(e => '<tr><td>' + dateFmt(e.date) + '</td><td>' + esc(e.title) + '</td><td class="amount">' + money(e.amount) + '</td><td><button class="small-action" data-expense="' + esc(e.id) + '">حذف</button></td></tr>').join('') || '<tr><td colspan="4" class="muted-cell">لا توجد مصروفات في هذا الشهر.</td></tr>';
}
function addExpense(e) {
  e.preventDefault();
  const title = $('expenseTitle').value.trim(), amount = parseNum($('expenseAmount').value), date = $('expenseDate').value || dateKey();
  if (!title || !(amount > 0)) return notify('اكتب بند المصروف ومبلغًا صحيحًا.');
  if (save({ expenses: state.expenses.concat({ id: id('EXP'), title, amount, date }) })) {
    $('expenseTitle').value = ''; $('expenseAmount').value = '';
    $('reportMonth').value = date.slice(0, 7);
    renderReport(); renderBackupBanner(); notify('تم تسجيل المصروف.');
  }
}

const emptyItem = () => ({ id: id('ITM'), qty: '1', price: '', style: '', fabric: '', photoIds: [], pendingPhotos: [] });
const emptyPayment = () => ({ id: id('PAY'), date: dateKey(), amount: '', note: '' });
const itemPhotoIds = it => Array.isArray(it && it.photoIds) ? it.photoIds.filter(Boolean) : (it && it.fabricPhotoId ? [it.fabricPhotoId] : []);

function measureInputs(container, prefix, values = {}) {
  container.innerHTML = measures().map(([k, l]) => '<label>' + esc(l) + '<input id="' + prefix + esc(k) + '" inputmode="decimal" autocomplete="off" value="' + esc(values[k] ?? '') + '"></label>').join('');
}
function readMeasures(prefix, errorId) {
  const out = {};
  for (const [k, label] of measures()) {
    const n = parseNum($(prefix + k).value);
    if (Number.isNaN(n)) { showError(errorId, 'مقاس «' + label + '» لازم يكون رقمًا.'); return null; }
    out[k] = String(n);
  }
  return out;
}
function itemPhotoBox(it, i) {
  const saved = itemPhotoIds(it), pending = it.pendingPhotos || [], total = saved.length + pending.length;
  const thumb = (kind, j) => '<figure class="item-thumb" hidden><img class="form-photo-preview zoomable-photo" data-photo="' + kind + ':' + j + '" alt="صورة القطعة"><button type="button" class="thumb-remove" data-item-action="remove-photo" data-photo-kind="' + kind + '" data-photo-index="' + j + '" aria-label="إزالة الصورة">×</button></figure>';
  return '<div class="item-photos"><div class="item-photos-head"><strong>صور القطعة</strong><span class="image-note">' + (total ? money(total) + ' صورة' : 'تقدر تضيف صورة أو أكتر للقطعة دي') + '</span></div>' +
    '<div class="photo-strip">' + saved.map((_, j) => thumb('saved', j)).join('') + pending.map((_, j) => thumb('pending', j)).join('') + '</div>' +
    '<div class="image-picker"><label class="button button-outline">＋ إضافة صورة<input type="file" accept="image/*" multiple data-field="photo" hidden></label></div></div>';
}
function renderItems() {
  $('itemsList').innerHTML = draftItems.map((it, i) =>
    '<div class="item-card" data-index="' + i + '"><div class="item-head"><div class="item-head-info"><strong>القطعة ' + money(i + 1) + '</strong><span class="item-subtotal">المجموع: <b data-subtotal="' + i + '">٠</b></span></div>' + (draftItems.length > 1 ? '<button type="button" class="small-action" data-item-action="remove">حذف القطعة</button>' : '') + '</div>' +
    '<div class="form-grid two"><label>العدد<input data-field="qty" inputmode="numeric" value="' + esc(it.qty) + '"></label><label>سعر القطعة الواحدة<input data-field="price" inputmode="decimal" value="' + esc(it.price) + '"></label>' +
    '<label>التفصيلة<input data-field="style" maxlength="200" placeholder="مثال: ياقة واقفة، تطريز" value="' + esc(it.style) + '"></label><label>القماش<input data-field="fabric" maxlength="120" placeholder="النوع أو اللون" value="' + esc(it.fabric) + '"></label></div>' +
    itemPhotoBox(it, i) + '</div>'
  ).join('');
  draftItems.forEach((it, i) => {
    const card = $('itemsList').children[i];
    if (!card) return;
    const saved = itemPhotoIds(it), pending = it.pendingPhotos || [];
    card.querySelectorAll('img[data-photo]').forEach(img => {
      const [kind, j] = img.dataset.photo.split(':');
      const reveal = () => { const fig = img.closest('figure'); if (fig) fig.hidden = false; };
      if (kind === 'pending') { setPreview(img, pending[Number(j)]); reveal(); }
      else loadPreview(saved[Number(j)], img).then(reveal);
    });
  });
  updateTotals();
}
function renderPayments() {
  $('paymentsList').innerHTML = draftPayments.map((p, i) =>
    '<div class="payment-row" data-index="' + i + '"><label>عربون<input data-field="amount" inputmode="decimal" value="' + esc(p.amount) + '"></label><label>التاريخ<input data-field="date" type="date" value="' + esc(p.date) + '"></label><button type="button" class="icon-button" data-payment-remove aria-label="حذف الدفعة">×</button></div>'
  ).join('');
  updateTotals();
}
function draftTotals() {
  const total = round(draftItems.reduce((a, it) => a + (parseNum(it.qty) || 0) * (parseNum(it.price) || 0), 0));
  const paid = round(draftPayments.reduce((a, p) => a + (parseNum(p.amount) || 0), 0));
  return { total, paid };
}
function updateTotals() {
  const { total, paid } = draftTotals();
  $('orderTotals').textContent = 'الإجمالي: ' + money(total) + ' · المدفوع: ' + money(paid) + ' · المتبقي: ' + money(Math.max(0, round(total - paid)));
  const cards = $('itemsList').children;
  draftItems.forEach((it, i) => {
    const cell = cards[i] && cards[i].querySelector('[data-subtotal]');
    if (cell) cell.textContent = money(round((parseNum(it.qty) || 0) * (parseNum(it.price) || 0)));
  });
  if ($('itemsTotal')) $('itemsTotal').textContent = money(total);
  if ($('itemsCount')) $('itemsCount').textContent = money(draftItems.reduce((a, it) => a + (parseNum(it.qty) || 0), 0));
  if ($('stepTotal')) $('stepTotal').textContent = 'الإجمالي: ' + money(total);
}
function fillCustomerSelect(selected = '') {
  $('customerSelect').innerHTML = '<option value="">زبون جديد أو إدخال يدوي</option>' + state.customers.slice().sort((a, b) => a.name.localeCompare(b.name, 'ar')).map(c => '<option value="' + esc(c.id) + '">' + esc(c.name) + (c.phone ? ' — ' + esc(c.phone) : '') + '</option>').join('');
  $('customerSelect').value = state.customers.some(c => c.id === selected) ? selected : '';
}
function fillFromCustomer(c) {
  $('customerSelect').value = c.id;
  $('customerName').value = c.name || '';
  $('customerPhone').value = c.phone || '';
  measures().forEach(([k]) => $(k).value = c[k] ?? '');
  $('phoneMatches').innerHTML = '';
}
function suggestByPhone() {
  const p = phoneKey($('customerPhone').value), name = norm($('customerName').value);
  const matches = p.length >= 8 ? state.customers.filter(c => phoneKey(c.phone) === p && norm(c.name) !== name) : [];
  $('phoneMatches').innerHTML = matches.length ? '<span>مسجل على هذا الرقم:</span>' + matches.map(c => '<button type="button" class="small-action" data-pick="' + esc(c.id) + '">' + esc(c.name) + '</button>').join('') : '';
}

let orderStep = 1;
const ORDER_STEPS = 4;
function updateExtraHint() {
  const el = $('extraHint');
  if (!el) return;
  const v = $('deliveryDate').value;
  el.textContent = v ? 'موعد التسليم: ' + dateFmt(v) : 'موعد التسليم غير محدد';
  el.classList.toggle('empty', !v);
}
function showOrderStep(n, focus) {
  orderStep = Math.min(ORDER_STEPS, Math.max(1, Math.round(Number(n) || 1)));
  document.querySelectorAll('#orderSteps .step').forEach(s => { s.hidden = Number(s.dataset.step) !== orderStep; });
  document.querySelectorAll('#orderStepper [data-step-tab]').forEach(b => {
    const k = Number(b.dataset.stepTab);
    b.classList.toggle('active', k === orderStep);
    b.classList.toggle('done', k < orderStep);
  });
  $('prevStep').hidden = orderStep === 1;
  $('nextStep').hidden = orderStep === ORDER_STEPS;
  $('saveOrderButton').hidden = orderStep !== ORDER_STEPS;
  const form = document.querySelector('#orderDialog form');
  if (form) form.scrollTop = 0;
  if (focus) {
    const target = orderStep === 1 ? $('customerName')
      : orderStep === 2 ? document.querySelector('#orderMeasures input')
      : orderStep === 3 ? document.querySelector('#itemsList input')
      : document.querySelector('#paymentsList input[data-field="amount"]');
    if (target && target.focus) target.focus();
  }
}
function checkOrderStep(n) {
  if (n === 1) {
    if (!$('customerName').value.trim()) { showError('formError', 'اكتب اسم الزبون أولًا.'); $('customerName').focus(); return false; }
  } else if (n === 2) {
    if (!readMeasures('', 'formError')) return false;
  } else if (n === 3) {
    for (const [i, it] of draftItems.entries()) {
      const qty = parseNum(it.qty), price = parseNum(it.price);
      if (!Number.isInteger(qty) || qty < 1) { showError('formError', 'عدد القطعة ' + money(i + 1) + ' لازم يكون رقمًا صحيحًا من 1.'); return false; }
      if (Number.isNaN(price)) { showError('formError', 'سعر القطعة ' + money(i + 1) + ' غير صحيح.'); return false; }
    }
  }
  showError('formError', '');
  return true;
}
function nextOrderStep() { if (checkOrderStep(orderStep)) showOrderStep(orderStep + 1, true); }
function openOrderForm(order = null, customer = null) {
  $('orderForm').reset();
  showError('formError', '');
  $('phoneMatches').innerHTML = '';
  $('orderId').value = order?.id || '';
  $('formTitle').textContent = order ? 'تعديل الطلب #' + money(order.no) : 'إضافة طلب جديد';
  measureInputs($('orderMeasures'), '', order || {});
  fillCustomerSelect(order?.customerId || '');
  $('orderDate').value = order ? order.orderDate || '' : dateKey();
  $('deliveryDate').value = order?.delivery || '';
  $('status').value = order?.status || 'قيد التنفيذ';
  $('notes').value = order?.notes || '';
  if (order) { $('customerName').value = order.name || ''; $('customerPhone').value = order.phone || ''; }
  draftItems = order ? order.items.map(it => ({ ...emptyItem(), ...it, qty: String(it.qty || 1), price: String(it.price || ''), photoIds: itemPhotoIds(it), pendingPhotos: [] })) : [emptyItem()];
  draftPayments = order ? order.payments.map(p => ({ ...p, amount: String(p.amount), note: p.note || '' })) : [emptyPayment()];
  renderItems(); renderPayments();
  if (customer) fillFromCustomer(customer);
  $('extraDetails').open = false;
  updateExtraHint();
  showOrderStep(1);
  $('orderDialog').showModal();
  $('customerName').focus();
}
async function submitOrder(e) {
  e.preventDefault();
  if (saving) return;
  showError('formError', '');
  const name = $('customerName').value.trim(), phone = $('customerPhone').value.trim();
  if (!name) { showOrderStep(1); showError('formError', 'اكتب اسم الزبون أولًا.'); return $('customerName').focus(); }
  const values = readMeasures('', 'formError');
  if (!values) { showOrderStep(2); return; }
  for (const [i, it] of draftItems.entries()) {
    const qty = parseNum(it.qty), price = parseNum(it.price);
    if (!Number.isInteger(qty) || qty < 1) { showOrderStep(3); return showError('formError', 'عدد القطعة ' + money(i + 1) + ' لازم يكون رقمًا صحيحًا من 1.'); }
    if (Number.isNaN(price)) { showOrderStep(3); return showError('formError', 'سعر القطعة ' + money(i + 1) + ' غير صحيح.'); }
  }
  if (draftPayments.some(p => Number.isNaN(parseNum(p.amount)))) { showOrderStep(4); return showError('formError', 'يوجد مبلغ دفعة غير صحيح.'); }
  if (draftPayments.some(p => parseNum(p.amount) > 0 && !p.date)) { showOrderStep(4); return showError('formError', 'اختر تاريخ كل دفعة.'); }
  const { total, paid } = draftTotals();
  if (paid > total) { showOrderStep(4); return showError('formError', 'المدفوع أكبر من إجمالي السعر. راجع المبالغ.'); }

  const previous = state.orders.find(o => o.id === $('orderId').value);
  const selected = state.customers.find(c => c.id === $('customerSelect').value);
  const sameAsBefore = previous && norm(previous.name) === norm(name);
  const useSelected = selected && (norm(selected.name) === norm(name) || (sameAsBefore && previous.customerId === selected.id));
  let customers = state.customers.slice(), profile = useSelected ? selected : findCustomer(name, phone);
  const keepUnlinked = !profile && sameAsBefore && previous.customerId === '' && phoneKey(previous.phone) === phoneKey(phone);
  if (profile) {
    const filled = { ...values };
    measures().forEach(([k]) => { if (String(filled[k] ?? '').trim() === '') filled[k] = profile[k] ?? ''; });
    const updated = { ...profile, name, phone, ...filled, updatedAt: new Date().toISOString() };
    if (isDuplicate(updated, customers)) return showError('formError', 'يوجد ملف زبون آخر بنفس الاسم والرقم.');
    customers = customers.map(c => c.id === profile.id ? updated : c);
  } else if (!keepUnlinked) {
    profile = newCustomer({ name, phone, ...values });
    customers.push(profile);
  }

  saving = true;
  const button = $('saveOrderButton'); button.disabled = true;
  const added = [];
  try {
    const items = [];
    for (const it of draftItems) {
      const { pendingPhotos, ...item } = it;
      const ids = itemPhotoIds(it).slice();
      for (const blob of pendingPhotos || []) { const key = await putPhoto(blob); ids.push(key); added.push(key); }
      items.push({ ...item, photoIds: ids, qty: parseNum(it.qty), price: parseNum(it.price) || 0, style: it.style.trim(), fabric: it.fabric.trim() });
    }
    const status = $('status').value;
    const no = previous?.no || state.settings.lastNo + 1;
    const value = {
      ...previous, ...values, id: previous?.id || id('ORD'), no, customerId: profile?.id || '', name, phone, items,
      payments: draftPayments.filter(p => parseNum(p.amount) > 0).map(p => ({ ...p, amount: parseNum(p.amount), note: p.note.trim() })),
      orderDate: $('orderDate').value, delivery: $('deliveryDate').value, status,
      deliveredAt: status === 'تم التسليم' ? previous?.deliveredAt || dateKey() : '',
      notes: $('notes').value.trim(), updatedAt: new Date().toISOString()
    };
    const orders = previous ? state.orders.map(o => o.id === value.id ? value : o) : state.orders.concat(value);
    if (save({ orders, customers, settings: { ...state.settings, lastNo: Math.max(state.settings.lastNo, no) } })) {
      const kept = new Set(items.flatMap(it => it.photoIds));
      previous?.items.forEach(it => itemPhotoIds(it).forEach(k => { if (!kept.has(k)) removePhoto(k); }));
      closeDialog($('orderDialog'));
      renderAll();
      if (previous) notify('تم تعديل الطلب.');
      else showSuccess(value);
    } else added.forEach(removePhoto);
  } catch {
    added.forEach(removePhoto);
    notify('تعذر حفظ الصورة. جرّب صورة أصغر أو أعد فتح التطبيق.');
  } finally {
    saving = false; button.disabled = false;
  }
}

function openCustomerForm(c = null, triggerPhotoPicker = false) {
  $('customerForm').reset();
  showError('customerFormError', '');
  $('customerFormTitle').textContent = c ? 'تعديل ملف الزبون' : 'إضافة زبون';
  $('customerId').value = c?.id || '';
  $('profileName').value = c?.name || '';
  $('profilePhone').value = c?.phone || '';
  $('profileNotes').value = c?.notes || '';
  measureInputs($('profileMeasures'), 'profile_', c || {});
  customerPhoto = null; clearCustomerPhoto = false;
  setPreview($('profilePhotoPreview'), null);
  if ($('clearPhotoRow')) $('clearPhotoRow').hidden = !c?.photoId;
  if (c?.photoId) {
    loadPreview(c.photoId, $('profilePhotoPreview'));
  }
  $('customerDialog').showModal();
  if (triggerPhotoPicker) {
    setTimeout(() => { try { $('profilePhotoInput').click(); } catch {} }, 60);
  } else {
    $('profileName').focus();
  }
}
async function submitCustomer(e) {
  e.preventDefault();
  if (saving) return;
  showError('customerFormError', '');
  const old = state.customers.find(c => c.id === $('customerId').value);
  const name = $('profileName').value.trim(), phone = $('profilePhone').value.trim();
  if (!name) return showError('customerFormError', 'اكتب اسم الزبون أولًا.');
  const values = readMeasures('profile_', 'customerFormError');
  if (!values) return;
  const c = { ...(old || newCustomer({})), name, phone, ...values, notes: $('profileNotes').value.trim(), updatedAt: new Date().toISOString() };
  if (isDuplicate(c, state.customers)) return showError('customerFormError', 'يوجد زبون مسجل بنفس الاسم ورقم الموبايل. افتح ملفه وعدّله.');
  saving = true;
  try {
    if (customerPhoto) c.photoId = await putPhoto(customerPhoto);
    else if (clearCustomerPhoto) c.photoId = '';
    const customers = old ? state.customers.map(x => x.id === c.id ? c : x) : state.customers.concat(c);
    const orders = state.orders.map(o => old && o.customerId === c.id && o.name === old.name && o.phone === old.phone ? { ...o, name, phone } : o);
    if (save({ customers, orders })) {
      if (old?.photoId && old.photoId !== c.photoId) removePhoto(old.photoId);
      closeDialog($('customerDialog'));
      renderAll();
      notify('تم حفظ ملف الزبون.');
    } else if (customerPhoto) removePhoto(c.photoId);
  } catch {
    notify('تعذر حفظ الصورة. جرّب صورة أصغر أو أعد فتح التطبيق.');
  } finally { saving = false; }
}

function renderDetails() {
  const o = state.orders.find(x => x.id === detailsId);
  if (!o) return;
  detailsUrls.forEach(URL.revokeObjectURL); detailsUrls = [];
  $('detailsTitle').textContent = 'طلب #' + money(o.no) + ' · ' + o.name;
  const fields = [['رقم الموبايل', o.phone], ['الحالة', o.status + (isOverdue(o) ? ' (متأخر)' : '')], ['تاريخ الطلب', dateFmt(o.orderDate)], ['موعد التسليم', dateFmt(o.delivery)], ...measures().map(([k, l]) => [l, o[k]]), ['ملاحظات', o.notes]];
  $('detailsContent').innerHTML = fields.map(([l, v]) => '<div class="detail-item"><span class="detail-label">' + esc(l) + '</span><span class="detail-value">' + esc(v || '—') + '</span></div>').join('');
  $('detailsItems').innerHTML = o.items.map((it, i) => {
    const ids = itemPhotoIds(it);
    return '<div class="item-card"><strong>' + money(it.qty || 1) + ' × ' + esc(it.style || 'جلابية') + '</strong><span>' + esc(it.fabric || 'القماش غير محدد') + ' — ' + money(it.price) + ' للقطعة</span>' +
      (ids.length ? '<div class="photo-strip">' + ids.map((_, j) => '<figure class="item-thumb"><img class="form-photo-preview zoomable-photo" data-item="' + i + '" data-slot="' + j + '" alt="صورة القطعة" hidden></figure>').join('') + '</div>' : '') + '</div>';
  }).join('');
  o.items.forEach((it, i) => itemPhotoIds(it).forEach((key, j) => {
    getPhoto(key).then(blob => {
      const img = $('detailsItems').querySelector('[data-item="' + i + '"][data-slot="' + j + '"]');
      if (!blob || !img || detailsId !== o.id) return;
      const u = URL.createObjectURL(blob); detailsUrls.push(u); img.src = u; img.hidden = false;
    }).catch(() => {});
  }));
  $('detailsPayments').innerHTML = o.payments.map(p => '<li><span>' + dateFmt(p.date) + (p.note ? ' · ' + esc(p.note) : '') + '</span><b>' + money(p.amount) + '</b></li>').join('') || '<li><span>لا توجد دفعات بعد.</span></li>';
  $('detailsTotals').textContent = 'الإجمالي: ' + money(orderTotal(o)) + ' · المدفوع: ' + money(orderPaid(o)) + ' · المتبقي: ' + money(orderRemain(o));
  $('quickPayment').hidden = orderRemain(o) <= 0;
}
function openDetails(o) { detailsId = o.id; $('quickAmount').value = ''; renderDetails(); $('detailsDialog').showModal(); }
function addQuickPayment() {
  const o = state.orders.find(x => x.id === detailsId), amount = parseNum($('quickAmount').value);
  if (!o || !(amount > 0)) return notify('اكتب مبلغًا صحيحًا.');
  if (amount > orderRemain(o)) return notify('المبلغ أكبر من المتبقي (' + money(orderRemain(o)) + ').');
  const next = { ...o, payments: o.payments.concat({ id: id('PAY'), date: dateKey(), amount, note: '' }), updatedAt: new Date().toISOString() };
  if (save({ orders: state.orders.map(x => x.id === o.id ? next : x) })) { $('quickAmount').value = ''; renderDetails(); renderAll(); notify('تم تسجيل الدفعة.'); }
}

function whatsappText(o) {
  const shop = state.settings.shopName, remain = orderRemain(o);
  const lines = ['السلام عليكم أ/ ' + o.name];
  if (o.status === 'جاهز') lines.push('طلبك رقم ' + o.no + ' (' + pieces(o) + ' قطعة) جاهز للاستلام.');
  else if (o.status === 'تم التسليم') lines.push('بخصوص طلبك رقم ' + o.no + ' الذي تم تسليمه.');
  else lines.push('طلبك رقم ' + o.no + ' (' + pieces(o) + ' قطعة) قيد التنفيذ' + (o.delivery ? '، وموعد التسليم ' + dateFmt(o.delivery) : '') + '.');
  lines.push(remain > 0 ? 'المتبقي: ' + money(remain) + ' ج.م' : 'الحساب خالص.');
  if (shop) lines.push(shop);
  return lines.join('\n');
}
function sendWhatsapp(o) {
  let p = phoneKey(o.phone);
  if (p.length < 8) return notify('لا يوجد رقم موبايل صحيح لهذا الطلب.');
  if (p.startsWith('0')) p = '2' + p;
  window.open('https://wa.me/' + p + '?text=' + encodeURIComponent(whatsappText(o)), '_blank', 'noopener');
}
function receiptSheetHTML(o) {
  const shop = state.settings.shopName || 'إيصال تفصيل';
  const filled = measures().filter(([k]) => String(o[k] ?? '').trim() !== '');
  const items = o.items || [];
  const payments = (o.payments || []).filter(p => Number(p.amount) > 0);
  const meta = [['الزبون', o.name], ['الموبايل', o.phone || '—'], ['عدد القطع', money(pieces(o))], ['تاريخ الطلب', dateFmt(o.orderDate)], ['موعد التسليم', dateFmt(o.delivery)], ['الحالة', o.status || 'قيد التنفيذ']];
  return '<div class="r-sheet" dir="rtl">' +
    '<div class="r-head"><div class="r-shop"><h1>' + esc(shop) + '</h1>' +
    (state.settings.shopPhone ? '<p>تليفون المحل: ' + esc(state.settings.shopPhone) + '</p>' : '') + '</div>' +
    '<div class="r-stamp"><span>إيصال طلب</span><b>' + money(o.no) + '</b></div></div>' +
    '<div class="r-meta">' + meta.map(([l, v]) => '<div><span>' + esc(l) + '</span><b>' + esc(v) + '</b></div>').join('') + '</div>' +
    (filled.length ? '<h2 class="r-title">المقاسات (سم)</h2><ul class="r-measures">' +
      filled.map(([k, l]) => '<li><span>' + esc(l) + '</span><b>' + money(o[k]) + '</b></li>').join('') + '</ul>' : '') +
    '<h2 class="r-title">القطع</h2><table class="r-table"><thead><tr><th>#</th><th>التفصيلة</th><th>العدد</th><th>سعر القطعة</th><th>الإجمالي</th></tr></thead><tbody>' +
    items.map((it, i) => '<tr><td>' + money(i + 1) + '</td><td>' + esc(it.style || 'جلابية') +
      (it.fabric ? '<span class="r-fabric">' + esc(it.fabric) + '</span>' : '') + '</td><td>' + money(it.qty || 1) + '</td><td>' +
      money(it.price) + '</td><td>' + money((Number(it.qty) || 1) * (Number(it.price) || 0)) + '</td></tr>').join('') +
    '</tbody></table>' +
    (payments.length ? '<h2 class="r-title">الدفعات</h2><ul class="r-pays">' +
      payments.map(p => '<li><span>دفعة ' + dateFmt(p.date) + '</span><b>' + money(p.amount) + ' ج.م</b></li>').join('') + '</ul>' : '') +
    '<div class="r-sum"><div><span>الإجمالي</span><b>' + money(orderTotal(o)) + ' ج.م</b></div>' +
    '<div><span>المدفوع</span><b>' + money(orderPaid(o)) + ' ج.م</b></div>' +
    '<div class="r-sum-main"><span>المتبقي</span><b>' + money(orderRemain(o)) + ' ج.م</b></div></div>' +
    (o.notes ? '<p class="r-notes"><span>ملاحظات:</span> ' + esc(o.notes) + '</p>' : '') +
    '<p class="r-foot">برجاء إحضار الإيصال عند الاستلام · شكرًا لتعاملكم معنا</p></div>';
}
function printReceipt(o) {
  $('printArea').innerHTML = receiptSheetHTML(o);
  window.print();
}

let successOrderId = '';
function showSuccess(o) {
  successOrderId = o.id;
  $('successNo').textContent = 'طلب رقم ' + money(o.no) + ' · ' + o.name;
  $('successSub').textContent = money(pieces(o)) + ' قطعة · ' + (orderRemain(o) > 0 ? 'المتبقي ' + money(orderRemain(o)) + ' ج.م' : 'الحساب خالص') +
    (o.delivery ? ' · التسليم ' + dateFmt(o.delivery) : '');
  const el = $('successOverlay');
  el.hidden = false; el.classList.remove('show');
  void el.offsetWidth;
  el.classList.add('show');
  try { $('successClose').focus({ preventScroll: true }); } catch {}
}
function closeSuccess() {
  const el = $('successOverlay');
  if (!el || el.hidden) return;
  el.classList.remove('show');
  el.hidden = true;
  const justSaved = successOrderId; successOrderId = '';
  const tr = justSaved && $('ordersBody').querySelector('tr[data-id="' + justSaved + '"]');
  if (tr) { tr.classList.add('row-flash'); setTimeout(() => tr.classList.remove('row-flash'), 1700); }
}
function successOrder() { return state.orders.find(x => x.id === successOrderId); }

const RECEIPT_W = 760, RECEIPT_PAD = 36, RECEIPT_SCALE = 2;
const RECEIPT_FONT = '"Cairo", "Segoe UI", Tahoma, Arial, sans-serif';

function fitText(ctx, text, max) {
  const v = String(text || '');
  if (ctx.measureText(v).width <= max) return v;
  let out = v;
  while (out.length > 1 && ctx.measureText(out + '…').width > max) out = out.slice(0, -1);
  return out + '…';
}
function receiptOps(o) {
  const ops = [], shop = state.settings.shopName || 'إيصال تفصيل';
  const text = (v, size, color, h, align = 'right', weight = '600') => ops.push({ t: 'text', v, f: weight + ' ' + size + 'px ' + RECEIPT_FONT, c: color, h, align });
  const pair = (r, l, size, color, h, colorL) => ops.push({ t: 'pair', r, l, fr: '700 ' + size + 'px ' + RECEIPT_FONT, fl: '700 ' + size + 'px ' + RECEIPT_FONT, c: color, cl: colorL || color, h });
  const rule = h => ops.push({ t: 'rule', h });
  const gap = h => ops.push({ t: 'gap', h });

  text(shop, 30, '#15584f', 44, 'right', '800');
  if (state.settings.shopPhone) text('تليفون المحل: ' + state.settings.shopPhone, 17, '#6b7c78', 26);
  rule(30);
  pair('إيصال طلب رقم ' + money(o.no), dateFmt(o.orderDate), 19, '#183b37', 32);
  pair('الزبون', o.name, 19, '#183b37', 32);
  if (o.phone) pair('الموبايل', o.phone, 19, '#183b37', 32);
  rule(30);
  pair('القطع', 'الإجمالي', 15, '#6b7c78', 26);
  o.items.forEach((it, i) => {
    const qty = Number(it.qty) || 1, price = Number(it.price) || 0;
    const title = 'القطعة ' + money(i + 1) + ': ' + (it.style || 'جلابية') + (it.fabric ? ' (' + it.fabric + ')' : '');
    pair(title, money(round(qty * price)), 18, '#183b37', 30);
    text('العدد ' + money(qty) + ' × سعر القطعة ' + money(price) + ' ج.م', 14, '#6b7c78', 24);
  });
  rule(30);
  pair('الإجمالي', money(orderTotal(o)) + ' ج.م', 21, '#183b37', 36);
  pair('المدفوع', money(orderPaid(o)) + ' ج.م', 19, '#4a6a62', 32);
  pair('المتبقي', money(orderRemain(o)) + ' ج.م', 24, '#15584f', 42);
  if (o.delivery) pair('موعد التسليم', dateFmt(o.delivery), 19, '#183b37', 34);
  gap(8);
  text('شكرًا لتعاملكم معنا', 17, '#6b7c78', 30, 'center');
  return ops;
}
function buildReceiptCanvas(o) {
  const ops = receiptOps(o);
  const height = ops.reduce((a, op) => a + op.h, 0) + RECEIPT_PAD * 2;
  const cv = document.createElement('canvas');
  cv.width = RECEIPT_W * RECEIPT_SCALE;
  cv.height = Math.round(height * RECEIPT_SCALE);
  const ctx = cv.getContext('2d');
  ctx.scale(RECEIPT_SCALE, RECEIPT_SCALE);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, RECEIPT_W, height);
  ctx.fillStyle = '#15584f';
  ctx.fillRect(0, 0, RECEIPT_W, 7);
  ctx.textBaseline = 'middle';
  try { ctx.direction = 'rtl'; } catch {}
  let y = RECEIPT_PAD;
  const inner = RECEIPT_W - RECEIPT_PAD * 2;
  for (const op of ops) {
    const mid = y + op.h / 2;
    if (op.t === 'text') {
      ctx.font = op.f; ctx.fillStyle = op.c;
      ctx.textAlign = op.align === 'center' ? 'center' : 'right';
      ctx.fillText(op.v, op.align === 'center' ? RECEIPT_W / 2 : RECEIPT_W - RECEIPT_PAD, mid);
    } else if (op.t === 'pair') {
      ctx.font = op.fl;
      const leftW = ctx.measureText(op.l).width;
      ctx.fillStyle = op.cl; ctx.textAlign = 'left';
      ctx.fillText(op.l, RECEIPT_PAD, mid);
      ctx.font = op.fr; ctx.fillStyle = op.c; ctx.textAlign = 'right';
      ctx.fillText(fitText(ctx, op.r, inner - leftW - 18), RECEIPT_W - RECEIPT_PAD, mid);
    } else if (op.t === 'rule') {
      ctx.strokeStyle = '#e2e9e6'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(RECEIPT_PAD, mid); ctx.lineTo(RECEIPT_W - RECEIPT_PAD, mid); ctx.stroke();
    }
    y += op.h;
  }
  return cv;
}
function dataUrlToBlob(url) {
  const parts = String(url).split(',');
  const mime = (parts[0].match(/data:([^;]+)/) || [])[1] || 'image/png';
  const bin = atob(parts[1] || '');
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}
function receiptMessage(o) {
  const lines = ['إيصال طلب رقم ' + money(o.no) + ' — ' + (state.settings.shopName || 'مدير الترزي'),
    'أ/ ' + o.name,
    'الإجمالي: ' + money(orderTotal(o)) + ' ج.م',
    'المدفوع: ' + money(orderPaid(o)) + ' ج.م',
    'المتبقي: ' + money(orderRemain(o)) + ' ج.م'];
  if (o.delivery) lines.push('موعد التسليم: ' + dateFmt(o.delivery));
  lines.push('صورة الإيصال في المرفقات.');
  return lines.join('\n');
}
function downloadFile(file) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url; a.download = file.name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
function openReceiptWhatsapp(o) {
  let p = phoneKey(o.phone);
  if (p.length < 8) return false;
  if (p.startsWith('0')) p = '2' + p;
  window.open('https://wa.me/' + p + '?text=' + encodeURIComponent(receiptMessage(o)), '_blank', 'noopener');
  return true;
}
function sendReceipt(o) {
  let file;
  try {
    file = new File([dataUrlToBlob(buildReceiptCanvas(o).toDataURL('image/png'))], 'receipt-' + o.no + '.png', { type: 'image/png' });
  } catch { return notify('تعذر تجهيز صورة الإيصال. جرّب طباعة الإيصال.'); }
  const text = receiptMessage(o);
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    navigator.share({ files: [file], text }).then(() => notify('تم تجهيز الإيصال للمشاركة.'))
      .catch(err => {
        if (err && err.name === 'AbortError') return;
        downloadFile(file);
        openReceiptWhatsapp(o);
        notify('مقدرتش أفتح المشاركة، فنزّلنا صورة الإيصال على جهازك.');
      });
    return;
  }
  downloadFile(file);
  const opened = openReceiptWhatsapp(o);
  notify(opened ? 'نزّلنا صورة الإيصال وفتحنا واتساب. ارفق الصورة في المحادثة.' : 'نزّلنا صورة الإيصال على جهازك. ابعت الصورة للعميل.');
}

function openSettings() {
  $('shopName').value = state.settings.shopName;
  $('shopPhone').value = state.settings.shopPhone;
  $('extraMeasures').value = state.settings.extraMeasures.map(m => m.label).join('\n');
  if ($('settingsCloudCode')) {
    const devId = typeof getDeviceId === 'function' ? getDeviceId() : '';
    const shopCode = subState?.sub?.leaseBundle?.lease?.shopCode || '';
    $('settingsCloudCode').textContent = shopCode ? `${devId} · ${shopCode}` : devId;
  }
  if ($('restoreCloudCodeInput')) $('restoreCloudCodeInput').value = '';
  showError('settingsError', '');
  $('settingsDialog').showModal();
}
function submitSettings(e) {
  e.preventDefault();
  const labels = [...new Set($('extraMeasures').value.split('\n').map(s => s.trim()).filter(Boolean))];
  const extraMeasures = labels.map(label => state.settings.extraMeasures.find(m => m.label === label) || { key: 'x_' + id('M'), label });
  if (!save({ settings: { ...state.settings, shopName: $('shopName').value.trim(), shopPhone: $('shopPhone').value.trim(), extraMeasures } })) return;
  closeDialog($('settingsDialog'));
  renderAll();
  notify('تم حفظ الإعدادات.');
  if (typeof syncCloudSubscription === 'function') syncCloudSubscription({ silent: true });
}
function renderBackupBanner() {
  const last = Number(localStorage.getItem(BACKUP_KEY)) || 0, snooze = Number(localStorage.getItem(SNOOZE_KEY)) || 0;
  const totalRecords = state.orders.length + state.customers.length + state.expenses.length;
  const hasEnoughData = totalRecords >= 5;
  const days = Math.floor((Date.now() - last) / 864e5);
  $('backupBanner').hidden = !hasEnoughData || (last && days < 7) || Date.now() < snooze;
  $('backupText').textContent = last ? 'آخر نسخة احتياطية من ' + money(days) + ' يوم. نزّل نسخة جديدة.' : 'سجلت شغل كويس! نزّل نسخة احتياطية عشان تحفظ بياناتك.';
  $('lastBackupLabel').textContent = last ? 'آخر نسخة: ' + dateFmt(dateKey(new Date(last))) : 'لا توجد نسخة احتياطية بعد';
}
const blobToDataUrl = blob => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = () => reject(r.error); r.readAsDataURL(blob); });
const photoKeys = (orders, customers) => [...new Set(customers.map(c => c.photoId).concat(orders.flatMap(o => o.items.flatMap(it => itemPhotoIds(it)))).filter(Boolean))];
async function exportBackup() {
  try {
    const photos = [];
    for (const key of photoKeys(state.orders, state.customers)) { const blob = await getPhoto(key); if (blob) photos.push({ id: key, type: blob.type, data: await blobToDataUrl(blob) }); }
    const data = { app: 'مدير الترزي', version: BACKUP_VERSION, exportedAt: new Date().toISOString(), ...state, photos };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
    a.download = 'نسخة-مدير-الترزي-' + dateKey() + '.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    localStorage.setItem(BACKUP_KEY, String(Date.now()));
    renderBackupBanner();
    notify('تم تنزيل النسخة. احفظها على فلاشة أو أرسلها لنفسك.');
  } catch { notify('تعذر تجهيز النسخة الاحتياطية. حاول مرة أخرى.'); }
}
const byId = (current, incoming) => [...new Map(current.concat(incoming).map(x => [x.id, x])).values()];
async function importBackup(file) {
  try {
    const data = JSON.parse(await file.text());
    const list = v => Array.isArray(v) ? v : [];
    const oldBackup = (Number(data.version) || 0) < BACKUP_VERSION;
    const fixIncoming = rec => oldBackup ? moveSleeveToWidth(rec) : rec;
    const orders = list(Array.isArray(data) ? data : data.orders).filter(o => o && o.id && o.name).map(o => fixIncoming(migrateMeasures(upgradeOrder(o))));
    const customers = list(data.customers).filter(c => c && c.id && c.name).map(c => fixIncoming(migrateMeasures(c)));
    const expenses = list(data.expenses).filter(x => x && x.id && x.date);
    if (!orders.length && !customers.length && !expenses.length) throw new Error('empty');
    if (!confirm('استيراد ' + orders.length + ' طلب و' + customers.length + ' ملف زبون؟ السجلات الموجودة بنفس المعرّف ستتحدث.')) return;
    for (const p of list(data.photos)) if (p?.id && String(p.data).startsWith('data:image/')) await putPhoto(await (await fetch(p.data)).blob(), p.id);
    const linked = linkOrders(byId(state.orders, orders), byId(state.customers, customers));
    const incoming = data.settings || {};
    const extra = migrateMeasureSettings([...new Map(list(incoming.extraMeasures).concat(state.settings.extraMeasures).filter(m => m?.key && m.label).map(m => [m.key, m])).values()]);
    const numbered = numberOrders(linked.orders, Math.max(state.settings.lastNo, Number(incoming.lastNo) || 0));
    const settings = { ...state.settings, shopName: state.settings.shopName || incoming.shopName || '', shopPhone: state.settings.shopPhone || incoming.shopPhone || '', extraMeasures: extra, lastNo: numbered.lastNo };
    if (save({ orders: numbered.orders, customers: linked.customers, expenses: byId(state.expenses, expenses), settings })) { renderAll(); notify('تم استيراد النسخة.'); }
  } catch { notify('تعذر استيراد الملف. تأكد أنه نسخة احتياطية صادرة من التطبيق.'); }
  finally { $('importFile').value = ''; }
}

const on = (elId, type, fn) => $(elId).addEventListener(type, fn);
document.querySelectorAll('.nav-button').forEach(b => b.addEventListener('click', () => openView(b.dataset.view)));
document.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => closeDialog(b.closest('dialog'))));
document.querySelectorAll('.backup-options button').forEach(b => b.addEventListener('click', () => b.closest('details').open = false));
['addButton', 'emptyAddButton'].forEach(x => on(x, 'click', () => openOrderForm()));
['addCustomerButton', 'emptyCustomerButton'].forEach(x => on(x, 'click', () => openCustomerForm()));

['nameSearch', 'phoneSearch', 'quickSearch'].forEach(x => on(x, 'input', renderOrders));
['customerNameSearch', 'customerPhoneSearch'].forEach(x => on(x, 'input', renderCustomers));
on('statusFilter', 'change', renderOrders);
on('dateFilters', 'click', e => {
  const b = e.target.closest('button[data-date]'); if (!b) return;
  dateFilter = b.dataset.date;
  $('dateFilters').querySelectorAll('button').forEach(x => x.classList.toggle('active', x === b));
  renderOrders();
});
on('clearSearch', 'click', () => {
  ['nameSearch', 'phoneSearch', 'quickSearch'].forEach(x => $(x).value = '');
  $('statusFilter').value = 'all';
  $('dateFilters').querySelector('[data-date="all"]').click();
});
on('customerClearButton', 'click', () => { $('customerNameSearch').value = ''; $('customerPhoneSearch').value = ''; renderCustomers(); });

on('ordersBody', 'click', e => {
  const b = e.target.closest('[data-action]'); if (!b) return;
  const host = b.closest('[data-id]');
  const oid = b.dataset.id || (host && host.dataset.id);
  const o = state.orders.find(x => x.id === oid); if (!o) return;
  const act = b.dataset.action;
  if (act === 'details') openDetails(o);
  if (act === 'whatsapp') sendWhatsapp(o);
  if (act === 'edit') openOrderForm(o);
  if (act === 'delete' && confirm('تحذف طلب ' + o.name + '؟ دفعاته ستخرج من التقرير الشهري.')) {
    if (save({ orders: state.orders.filter(x => x.id !== o.id) })) { o.items.forEach(it => itemPhotoIds(it).forEach(removePhoto)); renderAll(); notify('تم حذف الطلب.'); }
  }
});
on('customersBody', 'click', e => {
  const b = e.target.closest('[data-customer-action]'); if (!b) return;
  const c = state.customers.find(x => x.id === b.dataset.id); if (!c) return;
  const act = b.dataset.customerAction;
  if (act === 'edit') openCustomerForm(c, false);
  if (act === 'add-photo') openCustomerForm(c, true);
  if (act === 'order') { openView('ordersView'); openOrderForm(null, c); }
  if (act === 'call') {
    const p = phoneKey(c.phone);
    if (p.length < 8) return notify('مفيش رقم موبايل صحيح.');
    window.location.href = 'tel:' + (p.startsWith('0') ? '+2' + p : p);
  }
  if (act === 'delete' && confirm('حذف ملف ' + c.name + ' من قائمة الزباين؟ الطلبات القديمة ستبقى محفوظة.')) {
    const orders = state.orders.map(o => o.customerId === c.id ? { ...o, customerId: '' } : o);
    if (save({ orders, customers: state.customers.filter(x => x.id !== c.id) })) { removePhoto(c.photoId); renderAll(); notify('تم حذف ملف الزبون.'); }
  }
});

on('orderForm', 'submit', submitOrder);
on('nextStep', 'click', nextOrderStep);
on('prevStep', 'click', () => showOrderStep(orderStep - 1, true));
on('orderStepper', 'click', e => { const b = e.target.closest('[data-step-tab]'); if (b) showOrderStep(Number(b.dataset.stepTab), true); });
on('deliveryDate', 'change', updateExtraHint);
on('orderForm', 'keydown', e => {
  if (e.key !== 'Enter' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'BUTTON') return;
  if (orderStep >= ORDER_STEPS) return;
  e.preventDefault();
  nextOrderStep();
});
on('customerSelect', 'change', () => { const c = state.customers.find(x => x.id === $('customerSelect').value); if (c) fillFromCustomer(c); });
on('customerPhone', 'input', suggestByPhone);
on('customerName', 'input', suggestByPhone);
on('phoneMatches', 'click', e => { const c = state.customers.find(x => x.id === e.target.dataset.pick); if (c) fillFromCustomer(c); });
on('addItem', 'click', () => { draftItems.push(emptyItem()); renderItems(); });
on('addPayment', 'click', () => { draftPayments.push(emptyPayment()); renderPayments(); });
const draftField = (list, e) => { const box = e.target.closest('[data-index]'); return box ? list[box.dataset.index] : null; };
on('itemsList', 'input', e => { const it = draftField(draftItems, e), f = e.target.dataset.field; if (it && f && f !== 'photo') { it[f] = e.target.value; updateTotals(); } });
on('itemsList', 'change', async e => {
  const it = draftField(draftItems, e), files = [...(e.target.files || [])];
  if (!it || e.target.dataset.field !== 'photo' || !files.length) return;
  let failed = false;
  for (const file of files) { try { it.pendingPhotos.push(await compressPhoto(file)); } catch { failed = true; } }
  renderItems();
  if (failed) notify('تعذر فتح بعض الصور. اختر صور بصيغة JPG أو PNG.');
});
on('itemsList', 'click', e => {
  const action = e.target.dataset.itemAction, box = e.target.closest('[data-index]');
  if (!action || !box) return;
  const i = Number(box.dataset.index);
  if (action === 'remove' && confirm('تحذف القطعة ' + (i + 1) + '؟')) { draftItems.splice(i, 1); renderItems(); }
  if (action === 'remove-photo') {
    const kind = e.target.dataset.photoKind, j = Number(e.target.dataset.photoIndex);
    if (kind === 'pending') draftItems[i].pendingPhotos.splice(j, 1);
    else { if (!confirm('إزالة الصورة دي من القطعة؟')) return; draftItems[i].photoIds.splice(j, 1); }
    renderItems();
  }
});
on('paymentsList', 'input', e => { const p = draftField(draftPayments, e), f = e.target.dataset.field; if (p && f) { p[f] = e.target.value; updateTotals(); } });
on('paymentsList', 'click', e => {
  if (!e.target.closest('[data-payment-remove]')) return;
  const i = Number(e.target.closest('[data-index]').dataset.index);
  if (!parseNum(draftPayments[i].amount) || confirm('تحذف هذه الدفعة؟')) { draftPayments.splice(i, 1); renderPayments(); }
});

on('customerForm', 'submit', submitCustomer);
on('profilePhotoInput', 'change', async e => {
  const file = e.target.files?.[0]; if (!file) return;
  try {
    customerPhoto = await compressPhoto(file);
    clearCustomerPhoto = false;
    setPreview($('profilePhotoPreview'), customerPhoto);
    if ($('clearPhotoRow')) $('clearPhotoRow').hidden = false;
  } catch { notify('تعذر فتح الصورة. اختر صورة بصيغة JPG أو PNG.'); }
});
on('clearProfilePhoto', 'click', () => {
  if (!$('profilePhotoPreview').src) return notify('لا توجد صورة لإزالتها.');
  if (confirm('هل أنت متأكد من إزالة صورة الزبون؟')) {
    customerPhoto = null;
    clearCustomerPhoto = true;
    $('profilePhotoInput').value = '';
    setPreview($('profilePhotoPreview'), null);
    if ($('clearPhotoRow')) $('clearPhotoRow').hidden = true;
  }
});

const withDetails = fn => () => { const o = state.orders.find(x => x.id === detailsId); if (o) fn(o); };
on('addQuickPayment', 'click', addQuickPayment);
on('quickAmount', 'keydown', e => { if (e.key === 'Enter') addQuickPayment(); });
on('detailsWhatsapp', 'click', withDetails(sendWhatsapp));
on('detailsReceipt', 'click', withDetails(sendReceipt));
on('detailsPrint', 'click', withDetails(printReceipt));
on('successClose', 'click', closeSuccess);
on('successNew', 'click', () => { closeSuccess(); openOrderForm(); });
on('successReceipt', 'click', () => { const o = successOrder(); if (o) sendReceipt(o); });
on('successOverlay', 'click', e => { if (!e.target.closest('button')) closeSuccess(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('successOverlay').hidden) { e.preventDefault(); closeSuccess(); } });

on('reportMonth', 'change', renderReport);
on('expenseForm', 'submit', addExpense);
on('expensesBody', 'click', e => {
  const key = e.target.dataset.expense;
  if (key && confirm('تحذف هذا المصروف؟') && save({ expenses: state.expenses.filter(x => x.id !== key) })) renderReport();
});

on('settingsButton', 'click', openSettings);
on('settingsForm', 'submit', submitSettings);
on('exportButton', 'click', exportBackup);
on('bannerBackup', 'click', exportBackup);
on('bannerLater', 'click', () => { localStorage.setItem(SNOOZE_KEY, String(Date.now() + 864e5)); renderBackupBanner(); });
on('importFile', 'change', e => { const f = e.target.files?.[0]; if (f) importBackup(f); });
window.addEventListener('storage', () => { state = loadState(); renderAll(); });
if ('serviceWorker' in navigator && location.protocol !== 'file:') window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
navigator.storage?.persist?.().catch(() => {});

$('todayLabel').textContent = new Intl.DateTimeFormat('ar-EG', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date());
$('reportMonth').value = dateKey().slice(0, 7);
$('expenseDate').value = dateKey();
try { localStorage.removeItem('tailor_pin_v1'); } catch {}
startupUpgrade();
renderAll();

/* ===== نظام تثبيت التطبيق ===== */
const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);

function showInstallPromptUI() {
  if (isStandalone || sessionStorage.getItem('hide_install_banner')) return;
  $('installBanner').hidden = false;
  $('installButton').hidden = false;
}

async function triggerInstall() {
  if (deferredInstall) {
    deferredInstall.prompt();
    const { outcome } = await deferredInstall.userChoice;
    if (outcome === 'accepted') {
      $('installBanner').hidden = true;
      $('installButton').hidden = true;
    }
    deferredInstall = null;
  } else if (isIos) {
    alert('لتثبيت التطبيق على الآيفون:\n1. اضغط على زر المشاركة (⍗) أسفل الشاشة.\n2. اختر «إضافة إلى الصفحة الرئيسية» (Add to Home Screen).');
  } else {
    alert('لتثبيت التطبيق على جهازك:\nاضغط على قائمة المتصفح (⋮) بالأعلى ثم اختر «تثبيت التطبيق» أو «الإضافة إلى الشاشة الرئيسية».');
  }
}

window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  deferredInstall = e;
  showInstallPromptUI();
});

window.addEventListener('appinstalled', () => {
  $('installBanner').hidden = true;
  $('installButton').hidden = true;
  deferredInstall = null;
  notify('تم تثبيت التطبيق بنجاح');
});

on('installButton', 'click', triggerInstall);
on('bannerInstallBtn', 'click', triggerInstall);
on('dismissInstallBtn', 'click', () => {
  $('installBanner').hidden = true;
  sessionStorage.setItem('hide_install_banner', '1');
});

setTimeout(showInstallPromptUI, 600);

/* ===== نظام الاشتراك والتفعيل السحابي (Offline-First) ===== */
const SUB_API_URL = 'https://kylqswqlggzajnoyfmqh.supabase.co/functions/v1/subscription-api';
const SUB_PUBLISHABLE_KEY = 'sb_publishable_b-AspUjtuypfYZkPugCsng_IBR67gV7';
const APP_VERSION = 'v29';
let DEVELOPER_PHONE = '201003935491';
const SUB_KEY = 'tailor_subscription_v1';
const TRIAL_DAYS = 7;
const TRIAL_META_ID = 'trial_start';
const DEVICE_META_ID = 'device_id';
const LEASE_META_ID = 'signed_lease';
const MAX_TIME_META_ID = 'max_seen_time';
const ACTIVATION_PUBLIC_KEY = { kty: 'EC', crv: 'P-256', x: 'OZ_8zLqEmJlDln-eC4hAcUoVR2CK5kXLTNttgOk_Rbs', y: 'Z6HKhc63FBtEDbKvaIStxjxo0_HRguMnhCz5wdaoi20' };
const SERVER_LEASE_PUBLIC_KEY = { kty: 'EC', crv: 'P-256', x: 'vZtzZB3tfpsqRaNMsqbO10RRSGsmarKUyuKe3Uj3XcY', y: 'keyi0CRKmNbQwAuzuPxnAlNDuT70Nd1-1vlBj1vS-BQ' };
const KEY_SIG_BYTES = 64;

function getDeviceId() {
  let devId = localStorage.getItem('tailor_device_id');
  if (!devId) {
    devId = 'DEV-' + Math.random().toString(36).substring(2, 8).toUpperCase();
    try { localStorage.setItem('tailor_device_id', devId); } catch {}
  }
  return devId;
}

const subtleCrypto = globalThis.crypto && globalThis.crypto.subtle ? globalThis.crypto.subtle : null;
let activationPublicKeyPromise = null;
let serverLeasePublicKeyPromise = null;
function activationPublicKey() {
  if (!subtleCrypto) return Promise.reject(new Error('no-webcrypto'));
  return activationPublicKeyPromise || (activationPublicKeyPromise = subtleCrypto.importKey('jwk', ACTIVATION_PUBLIC_KEY, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']));
}
function serverLeasePublicKey() {
  if (!subtleCrypto) return Promise.reject(new Error('no-webcrypto'));
  return serverLeasePublicKeyPromise || (serverLeasePublicKeyPromise = subtleCrypto.importKey('jwk', SERVER_LEASE_PUBLIC_KEY, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']));
}
function b64urlBytes(v) {
  const s = String(v).replace(/-/g, '+').replace(/_/g, '/'), pad = s.length % 4 ? '='.repeat(4 - s.length % 4) : '';
  const bin = atob(s + pad), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
const cleanKey = v => String(v || '').replace(/\s+/g, '');
const isTm2 = key => /^TM2-/i.test(String(key || '').trim());
const isTm3 = key => /^TM3-/i.test(String(key || '').trim());

async function verifyActivation(deviceId, key) {
  const cleaned = cleanKey(key);
  const m3 = /^TM3-([0-9A-Z]{8,12})-(.+)$/i.exec(cleaned);
  if (m3) {
    const exp = parseInt(m3[1], 36);
    if (!Number.isFinite(exp) || exp <= 0) return null;
    let sig;
    try { sig = b64urlBytes(m3[2]); } catch { return null; }
    if (sig.length !== KEY_SIG_BYTES) return null;
    try {
      const pub = await serverLeasePublicKey();
      const ok = await subtleCrypto.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, sig, new TextEncoder().encode(`TM3|${deviceId}|${exp}`));
      return ok ? exp : null;
    } catch { return null; }
  }
  const parts = /^TM2-([0-9A-Z]{8,12})-(.+)$/i.exec(cleaned);
  if (!parts) return null;
  const exp = parseInt(parts[1], 36);
  if (!Number.isFinite(exp) || exp <= 0) return null;
  let sig;
  try { sig = b64urlBytes(parts[2]); } catch { return null; }
  if (sig.length !== KEY_SIG_BYTES) return null;
  try {
    const pub = await activationPublicKey();
    const ok = await subtleCrypto.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, sig, new TextEncoder().encode(`TM2|${deviceId}|${exp}`));
    return ok ? exp : null;
  } catch { return null; }
}

async function verifySignedLease(deviceId, bundle) {
  if (!bundle || !bundle.lease || !bundle.sig) return null;
  const l = bundle.lease;
  if (String(l.deviceId || '').toUpperCase() !== String(deviceId || '').toUpperCase()) return null;
  if (!subtleCrypto) return null;
  let sig;
  try { sig = b64urlBytes(bundle.sig); } catch { return null; }
  if (sig.length !== KEY_SIG_BYTES) return null;
  const canonical = `LEASE1|${l.deviceId}|${l.status}|${l.isLifetime ? 1 : 0}|${l.exp}|${l.serverTime}`;
  try {
    const pub = await serverLeasePublicKey();
    const ok = await subtleCrypto.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, sig, new TextEncoder().encode(canonical));
    return ok ? l : null;
  } catch { return null; }
}

function legacyKeyExpiry(key) {
  const m = /^TM-([0-9A-Z]+)-([0-9A-Z]{4,})$/i.exec(cleanKey(key));
  if (!m) return 0;
  const exp = parseInt(m[1], 36);
  return Number.isFinite(exp) && exp > 0 ? exp : 0;
}

function idbMeta(mode, work) {
  return db().then(d => new Promise((resolve, reject) => {
    if (!d.objectStoreNames.contains('meta')) return resolve(undefined);
    const tx = d.transaction('meta', mode), req = work(tx.objectStore('meta'));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  }));
}
const getMeta = k => idbMeta('readonly', s => s.get(k)).then(r => (r ? r.value : undefined)).catch(() => undefined);
const setMeta = (k, v) => idbMeta('readwrite', s => s.put({ id: k, value: v })).catch(() => {});

let subState = { sub: null, start: 0, maxSeenTime: 0, syncing: false, lastSyncOk: false, ready: null };

function persistSub(sub) {
  try { localStorage.setItem(SUB_KEY, JSON.stringify(sub)); } catch {}
  if (sub.leaseBundle) setMeta(LEASE_META_ID, sub.leaseBundle);
  if (sub.maxSeenTime) setMeta(MAX_TIME_META_ID, sub.maxSeenTime);
}

function loadSubscription() {
  if (subState.ready) return subState.ready;
  subState.ready = (async () => {
    // Restore device ID from IndexedDB if localStorage was cleared
    const dbDevId = await getMeta(DEVICE_META_ID);
    const localDevId = localStorage.getItem('tailor_device_id');
    const resolvedDevId = dbDevId || localDevId || getDeviceId();
    if (localDevId !== resolvedDevId) { try { localStorage.setItem('tailor_device_id', resolvedDevId); } catch {} }
    if (dbDevId !== resolvedDevId) setMeta(DEVICE_META_ID, resolvedDevId);

    let sub = readJson(SUB_KEY, null);
    if (!sub || typeof sub !== 'object' || Array.isArray(sub)) sub = {};

    const now = Date.now(), limit = now + 864e5;
    const fromLocal = Number(sub.trialStart) || 0;
    const fromDb = Number(await getMeta(TRIAL_META_ID)) || 0;
    const known = [fromLocal, fromDb].filter(v => v > 0 && v <= limit);
    const start = known.length ? Math.min(...known) : now;

    // Restore signed lease from IndexedDB if missing or older in localStorage
    const dbLease = await getMeta(LEASE_META_ID);
    if (dbLease?.lease?.serverTime && (!sub.leaseBundle?.lease?.serverTime || dbLease.lease.serverTime > sub.leaseBundle.lease.serverTime)) {
      sub.leaseBundle = dbLease;
    }

    // Track monotonic max seen timestamp (catches Windows clock rollback)
    const dbMaxTime = Number(await getMeta(MAX_TIME_META_ID)) || 0;
    const leaseServerTime = Number(sub.leaseBundle?.lease?.serverTime) || 0;
    const maxSeen = Math.max(now, Number(sub.maxSeenTime) || 0, dbMaxTime, leaseServerTime);
    sub.maxSeenTime = maxSeen;

    let changed = false;
    if (Number(sub.trialStart) !== start) { sub.trialStart = start; changed = true; }
    if (sub.key && !isTm2(sub.key) && !isTm3(sub.key) && !Number(sub.legacyExp)) {
      const exp = legacyKeyExpiry(sub.key);
      if (exp) { sub.legacyExp = exp; changed = true; }
    }
    if (changed || dbMaxTime !== maxSeen || !localStorage.getItem(SUB_KEY)) {
      persistSub(sub);
    }
    if (fromDb !== start) setMeta(TRIAL_META_ID, start);
    subState.sub = sub;
    subState.start = start;
    subState.maxSeenTime = maxSeen;
    return sub;
  })();
  return subState.ready;
}

async function saveServerLease(bundle) {
  const sub = await loadSubscription();
  sub.leaseBundle = bundle;
  const srvTime = Number(bundle?.lease?.serverTime) || 0;
  sub.maxSeenTime = Math.max(Date.now(), Number(sub.maxSeenTime) || 0, srvTime);
  sub.lastSyncedAt = Date.now();
  subState.maxSeenTime = sub.maxSeenTime;
  subState.lastSyncOk = true;
  persistSub(sub);
}

async function getSubscriptionState() {
  const sub = await loadSubscription();
  const devId = getDeviceId();
  const effectiveNow = Math.max(Date.now(), Number(sub.maxSeenTime) || 0, subState.maxSeenTime || 0);

  // 1. Authoritative server-signed ECDSA lease (works 100% offline once synced!)
  if (sub.leaseBundle) {
    const lease = await verifySignedLease(devId, sub.leaseBundle);
    if (lease) {
      if (lease.status === 'suspended') {
        return { valid: false, type: 'suspended', daysLeft: 0, exp: 0, shopCode: lease.shopCode, source: 'cloud', serverTime: lease.serverTime };
      }
      if (lease.isLifetime) {
        return { valid: true, type: 'paid', daysLeft: 36500, exp: lease.exp, isLifetime: true, shopCode: lease.shopCode, source: 'cloud', serverTime: lease.serverTime };
      }
      if (lease.status === 'active' && lease.exp > effectiveNow) {
        const daysLeft = Math.ceil((lease.exp - effectiveNow) / 864e5);
        return { valid: true, type: 'paid', daysLeft, exp: lease.exp, shopCode: lease.shopCode, source: 'cloud', serverTime: lease.serverTime };
      }
      if (lease.status === 'trial' && lease.exp > effectiveNow) {
        const daysLeft = Math.ceil((lease.exp - effectiveNow) / 864e5);
        return { valid: true, type: 'trial', daysLeft, exp: lease.exp, shopCode: lease.shopCode, source: 'cloud', serverTime: lease.serverTime };
      }
      // Server lease exists and is expired — only allow a newer local offline TM3/TM2 code if present
      const key = String(sub.key || '').trim();
      if (key && (isTm3(key) || isTm2(key))) {
        const keyExp = await verifyActivation(devId, key);
        if (keyExp && keyExp > effectiveNow && keyExp > (lease.exp || 0)) {
          const daysLeft = Math.ceil((keyExp - effectiveNow) / 864e5);
          return { valid: true, type: 'paid', daysLeft, exp: keyExp, shopCode: lease.shopCode, source: 'offline-key' };
        }
      }
      return { valid: false, type: 'expired', daysLeft: 0, exp: lease.exp || 0, shopCode: lease.shopCode, source: 'cloud', serverTime: lease.serverTime };
    }
  }

  // 2. Local offline activation key (TM3 / TM2 / legacy TM) before first cloud sync
  const key = String(sub.key || '').trim();
  if (key) {
    const exp = (isTm3(key) || isTm2(key)) ? await verifyActivation(devId, key) : (Number(sub.legacyExp) || 0);
    if (exp && exp > effectiveNow) {
      const daysLeft = Math.ceil((exp - effectiveNow) / 864e5);
      return { valid: true, type: 'paid', daysLeft, exp, source: 'offline-key' };
    }
  }

  // 3. Offline local trial fallback (synced with server as soon as internet is available)
  const trialEnd = (Number(sub.trialStart) || subState.start || effectiveNow) + (TRIAL_DAYS * 864e5);
  if (effectiveNow < trialEnd) {
    const daysLeft = Math.ceil((trialEnd - effectiveNow) / 864e5);
    return { valid: true, type: 'trial', daysLeft, exp: trialEnd, source: 'local' };
  }
  return { valid: false, type: 'expired', daysLeft: 0, source: 'local' };
}

async function syncCloudSubscription({ silent = true } = {}) {
  if (subState.syncing || (typeof navigator !== 'undefined' && navigator.onLine === false)) return null;
  subState.syncing = true;
  try {
    const sub = await loadSubscription();
    const devId = getDeviceId();
    const payload = {
      action: 'sync',
      device_id: devId,
      shop_name: state.settings.shopName || '',
      shop_phone: state.settings.shopPhone || '',
      app_version: APP_VERSION,
      local_trial_start: Number(sub.trialStart) || subState.start || Date.now(),
    };
    if (sub.key && isTm2(sub.key)) payload.tm2_code = sub.key;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(SUB_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SUB_PUBLISHABLE_KEY },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = await res.json();
    if (!data || !data.ok || !data.lease || !data.sig) return null;

    if (data.developer_phone) DEVELOPER_PHONE = String(data.developer_phone);
    const verified = await verifySignedLease(devId, { lease: data.lease, sig: data.sig });
    if (verified) {
      await saveServerLease({ lease: data.lease, sig: data.sig });
      const status = await getSubscriptionState();
      if (!status.valid) {
        openSubscriptionModal(true);
      } else if ($('subDialog')?.open) {
        await renderSubscriptionModalState(status);
      }
      if (!silent) notify('تم تحديث حالة الاشتراك من السحابة.');
      return status;
    }
    return null;
  } catch {
    if (!silent) notify('لا يوجد اتصال بالإنترنت حالياً. التطبيق يعمل بالنسخة المحفوظة على جهازك.');
    return null;
  } finally {
    subState.syncing = false;
  }
}

async function renderSubscriptionModalState(status) {
  const devId = getDeviceId();
  $('deviceIdDisplay').textContent = status.shopCode ? `${devId} · ${status.shopCode}` : devId;
  const box = $('subStatusBox');
  if (status.valid) {
    box.className = 'sub-status-box active';
    box.textContent = status.type === 'trial'
      ? `فترة تجريبية مجانية — متبقي ${money(status.daysLeft)} يوم`
      : ((status.isLifetime || status.daysLeft > 3000) ? 'اشتراك مفعل (مدى الحياة)' : `اشتراك مفعل — متبقي ${money(status.daysLeft)} يوم`);
    $('subCloseBtn').hidden = false;
  } else if (status.type === 'suspended') {
    box.className = 'sub-status-box expired';
    box.textContent = 'تم إيقاف الاشتراك على هذا الجهاز مؤقتاً. يرجى التواصل مع المطور.';
    $('subCloseBtn').hidden = true;
  } else {
    box.className = 'sub-status-box expired';
    box.textContent = 'انتهت الفترة التجريبية أو الاشتراك. يرجى إدخال كود التفعيل أو تحديث الحالة.';
    $('subCloseBtn').hidden = true;
  }
  const info = $('subSyncInfo');
  if (info) {
    const sub = subState.sub || {};
    if (sub.lastSyncedAt) {
      const d = new Date(sub.lastSyncedAt);
      const t = new Intl.DateTimeFormat('ar-EG', { hour: 'numeric', minute: '2-digit', day: 'numeric', month: 'short' }).format(d);
      info.textContent = `متزامن سحابياً (آخر تحديث: ${t}) · يعمل بدون إنترنت تلقائياً`;
    } else {
      info.textContent = 'يعمل بدون إنترنت — سيتم التزامن تلقائياً عند توفر الاتصال';
    }
  }
}

async function openSubscriptionModal(forceLock = false) {
  const status = await getSubscriptionState();
  showError('subError', '');
  $('activationKeyInput').value = '';
  await renderSubscriptionModalState(status);

  const dlg = $('subDialog');
  if (!dlg.open) dlg.showModal();
  if (forceLock && !dlg.dataset.lockBound) {
    dlg.dataset.lockBound = '1';
    dlg.addEventListener('cancel', async e => {
      const st = await getSubscriptionState().catch(() => ({ valid: false }));
      if (!st.valid) e.preventDefault();
    });
  }
}

on('subStatusBtn', 'click', () => {
  openSubscriptionModal(false);
  syncCloudSubscription({ silent: true });
});

if ($('syncSubBtn')) {
  on('syncSubBtn', 'click', async () => {
    const btn = $('syncSubBtn');
    btn.disabled = true;
    const oldText = btn.textContent;
    btn.textContent = 'جاري التحديث...';
    const st = await syncCloudSubscription({ silent: false });
    btn.disabled = false;
    btn.textContent = oldText;
    if (st && st.valid && $('subDialog').open) {
      await renderSubscriptionModalState(st);
    }
  });
}

on('copyDeviceIdBtn', 'click', () => {
  navigator.clipboard?.writeText(getDeviceId());
  notify('تم نسخ رقم الجهاز.');
});

on('whatsappSubBtn', 'click', () => {
  const shop = state.settings.shopName ? `\nاسم المحل: ${state.settings.shopName}` : '';
  const msg = `السلام عليكم، أرغب في تفعيل اشتراك تطبيق «مدير الترزي».\nرقم جهازي هو: ${getDeviceId()}${shop}`;
  window.open(`https://wa.me/${DEVELOPER_PHONE}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener');
});

on('pasteKeyBtn', 'click', async () => {
  try {
    const text = await navigator.clipboard.readText();
    if (!text || !text.trim()) return notify('الحافظة فاضية. انسخ الكود الأول.');
    $('activationKeyInput').value = text.trim();
    showError('subError', '');
  } catch { notify('مقدرتش أقرا الحافظة. الصق الكود في الخانة يدويًا.'); }
});

async function restoreByCloudCode(rawCode, errorElId) {
  const cloudCode = cleanKey(rawCode).toUpperCase();
  if (cloudCode.length < 3) {
    showError(errorElId, 'اكتب الكود السحابي بشكل صحيح (مثال: DEV-XXXXXX).');
    return false;
  }
  if (navigator.onLine === false) {
    showError(errorElId, 'استرجاع الاشتراك يحتاج اتصال إنترنت مرة واحدة، وبعدها يعمل التطبيق بدون نت.');
    return false;
  }
  showError(errorElId, '');
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    const res = await fetch(SUB_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SUB_PUBLISHABLE_KEY },
      body: JSON.stringify({
        action: 'restore_by_code',
        cloud_code: cloudCode,
        from_device_id: getDeviceId(),
        shop_name: state.settings.shopName || '',
        shop_phone: state.settings.shopPhone || '',
        app_version: APP_VERSION,
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    const data = await res.json().catch(() => null);
    if (!data || !data.ok || !data.device_id || !data.lease || !data.sig) {
      showError(errorElId, data?.message || 'تعذر استرجاع الاشتراك. تأكد من الكود السحابي.');
      return false;
    }
    const verified = await verifySignedLease(data.device_id, { lease: data.lease, sig: data.sig });
    if (!verified) {
      showError(errorElId, 'تعذر التحقق من توقيع السحابة.');
      return false;
    }
    try { localStorage.setItem('tailor_device_id', data.device_id); } catch {}
    setMeta(DEVICE_META_ID, data.device_id);
    await saveServerLease({ lease: data.lease, sig: data.sig });
    if ($('settingsCloudCode')) {
      $('settingsCloudCode').textContent = data.shop_code ? `${data.device_id} · ${data.shop_code}` : data.device_id;
    }
    const st = await getSubscriptionState();
    if ($('subDialog')?.open) {
      if (st.valid) closeDialog($('subDialog'));
      else await renderSubscriptionModalState(st);
    }
    notify(st.valid ? 'تم استرجاع اشتراكك السحابي بنجاح!' : 'تم ربط الكود السحابي، لكن الاشتراك منتهي حالياً.');
    return true;
  } catch {
    showError(errorElId, 'تعذر الاتصال بالسحابة. تأكد من الإنترنت وحاول مرة أخرى.');
    return false;
  }
}

if ($('copySettingsCloudCode')) {
  on('copySettingsCloudCode', 'click', () => {
    navigator.clipboard?.writeText(getDeviceId());
    notify('تم نسخ الكود السحابي. احتفظ به في مكان آمن.');
  });
}

if ($('restoreCloudCodeBtn')) {
  on('restoreCloudCodeBtn', 'click', async () => {
    const btn = $('restoreCloudCodeBtn');
    const input = $('restoreCloudCodeInput');
    if (!input) return;
    btn.disabled = true;
    const oldText = btn.textContent;
    btn.textContent = 'جاري الاسترجاع...';
    const ok = await restoreByCloudCode(input.value, 'settingsError');
    btn.disabled = false;
    btn.textContent = oldText;
    if (ok) input.value = '';
  });
}

on('subForm', 'submit', async e => {
  e.preventDefault();
  const key = cleanKey($('activationKeyInput').value);
  const devId = getDeviceId();
  if (!key) return showError('subError', 'اكتب كود التفعيل الأول.');
  if (/^TM-/i.test(key)) return showError('subError', 'الكود ده من النظام القديم. اطلب كود جديد من المطور.');

  showError('subError', '');
  const submitBtn = $('subForm').querySelector('button[type="submit"]');
  if (submitBtn) submitBtn.disabled = true;

  try {
    // Allow pasting a saved Cloud Recovery Code (DEV-... or SHP-...) directly in activation dialog too!
    if (/^(DEV|SHP)-/i.test(key)) {
      await restoreByCloudCode(key, 'subError');
      return;
    }
    // Try online cloud redemption first (handles short TRZ-XXXX-XXXX codes AND syncs TM3/TM2!)
    if (navigator.onLine !== false) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 10000);
        const res = await fetch(SUB_API_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', apikey: SUB_PUBLISHABLE_KEY },
          body: JSON.stringify({
            action: 'redeem',
            device_id: devId,
            code: key,
            shop_name: state.settings.shopName || '',
            shop_phone: state.settings.shopPhone || '',
            app_version: APP_VERSION,
          }),
          signal: controller.signal,
        });
        clearTimeout(timer);
        const data = await res.json().catch(() => null);
        if (data && data.ok && data.lease && data.sig) {
          const verified = await verifySignedLease(devId, { lease: data.lease, sig: data.sig });
          if (verified) {
            await saveServerLease({ lease: data.lease, sig: data.sig });
            const sub = await loadSubscription();
            if (isTm3(key) || isTm2(key)) sub.key = key;
            delete sub.legacyExp;
            persistSub(sub);
            closeDialog($('subDialog'));
            notify('تم تفعيل الاشتراك بنجاح ومزامنته سحابياً!');
            return;
          }
        }
        if (data && !data.ok && data.message) {
          showError('subError', data.message);
          return;
        }
      } catch {
        // Network error — fall through to offline check below
      }
    }

    // Offline fallback: TM3 and TM2 signed codes work even with ZERO internet!
    if (isTm3(key) || isTm2(key)) {
      const exp = await verifyActivation(devId, key);
      if (!exp) {
        return showError('subError', subtleCrypto ? 'كود التفعيل غير صحيح أو لا يطابق رقم هذا الجهاز.' : 'المتصفح لا يقدر يتحقق من الكود على العنوان الحالي. افتح التطبيق من localhost أو من النسخة المثبتة.');
      }
      if (exp <= Math.max(Date.now(), subState.maxSeenTime || 0)) {
        return showError('subError', 'هذا الكود منتهي الصلاحية.');
      }
      const sub = await loadSubscription();
      sub.key = key;
      delete sub.legacyExp;
      persistSub(sub);
      closeDialog($('subDialog'));
      notify('تم تفعيل الاشتراك بنجاح (بدون إنترنت)!');
      return;
    }

    showError('subError', 'تعذر الاتصال بالإنترنت للتحقق من الكود القصير. اتصل بالنت مرة واحدة لتفعيله أو استخدم كود أوفلاين (TM3).');
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
});

// Check local state immediately (instant offline startup), then sync silently in background
getSubscriptionState().then(status => {
  if (!status.valid) openSubscriptionModal(true);
  syncCloudSubscription({ silent: true });
}).catch(() => {});

window.addEventListener('online', () => {
  syncCloudSubscription({ silent: true });
});

/* ===== عارض تكبير الصور (Lightbox Dialog with Pinch-to-Zoom & Pan) ===== */
(() => {
  const overlay = $('lightboxOverlay');
  const stage = $('lbStage');
  const img = $('lbImage');
  const titleEl = $('lbTitle');
  if (!overlay || !stage || !img) return;

  let scale = 1, tx = 0, ty = 0;
  let dragging = false, startX = 0, startY = 0;
  let pinchStartDist = 0, pinchStartScale = 1;
  let lastTap = 0;

  function applyTransform(smooth = false) {
    img.style.transition = smooth ? 'transform .18s ease-out' : 'none';
    img.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${scale})`;
  }

  function resetZoom(smooth = true) {
    scale = 1; tx = 0; ty = 0;
    applyTransform(smooth);
  }

  function setZoom(nextScale, smooth = true) {
    scale = Math.min(5, Math.max(1, nextScale));
    if (scale === 1) { tx = 0; ty = 0; }
    applyTransform(smooth);
  }

  function openLightbox(src, caption = '') {
    if (!src) return;
    img.src = src;
    if (titleEl) titleEl.textContent = caption;
    resetZoom(false);
    if (!overlay.open) overlay.showModal();
  }

  function closeLightbox() {
    if (!overlay.open) return;
    overlay.close();
    img.removeAttribute('src');
    if (titleEl) titleEl.textContent = '';
    resetZoom(false);
  }

  document.addEventListener('click', e => {
    const target = e.target.closest('img.zoomable-photo, .item-thumb img');
    if (!target || target.hidden || !target.src) return;
    e.preventDefault();
    e.stopPropagation();
    openLightbox(target.src, target.dataset.cname || '');
  });

  $('lbClose').addEventListener('click', closeLightbox);
  $('lbZoomIn').addEventListener('click', () => setZoom(scale + 0.6));
  $('lbZoomOut').addEventListener('click', () => setZoom(scale - 0.6));
  $('lbReset').addEventListener('click', () => resetZoom(true));

  stage.addEventListener('click', e => {
    if (e.target === stage) closeLightbox();
  });

  overlay.addEventListener('cancel', e => {
    e.preventDefault();
    closeLightbox();
  });

  const touchDist = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);

  stage.addEventListener('touchstart', e => {
    if (e.touches.length === 2) {
      dragging = false;
      pinchStartDist = touchDist(e.touches);
      pinchStartScale = scale;
    } else if (e.touches.length === 1) {
      const now = Date.now();
      if (now - lastTap < 280) {
        e.preventDefault();
        setZoom(scale > 1.2 ? 1 : 2.5, true);
        lastTap = 0;
        return;
      }
      lastTap = now;
      if (scale > 1) {
        dragging = true;
        startX = e.touches[0].clientX - tx;
        startY = e.touches[0].clientY - ty;
      }
    }
  }, { passive: false });

  stage.addEventListener('touchmove', e => {
    if (e.touches.length === 2 && pinchStartDist > 0) {
      e.preventDefault();
      const ratio = touchDist(e.touches) / pinchStartDist;
      setZoom(pinchStartScale * ratio, false);
    } else if (e.touches.length === 1 && dragging && scale > 1) {
      e.preventDefault();
      tx = e.touches[0].clientX - startX;
      ty = e.touches[0].clientY - startY;
      applyTransform(false);
    }
  }, { passive: false });

  stage.addEventListener('touchend', e => {
    if (e.touches.length < 2) pinchStartDist = 0;
    if (e.touches.length === 0) dragging = false;
  });

  stage.addEventListener('wheel', e => {
    e.preventDefault();
    setZoom(scale + (e.deltaY < 0 ? 0.35 : -0.35), false);
  }, { passive: false });

  img.addEventListener('mousedown', e => {
    if (scale <= 1) return;
    e.preventDefault();
    dragging = true;
    startX = e.clientX - tx;
    startY = e.clientY - ty;
  });
  window.addEventListener('mousemove', e => {
    if (!dragging) return;
    tx = e.clientX - startX;
    ty = e.clientY - startY;
    applyTransform(false);
  });
  window.addEventListener('mouseup', () => { dragging = false; });
})();

})();
