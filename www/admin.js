import { auth, db } from './firebase-config.js';
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  GoogleAuthProvider,
  signInWithCredential,
  signInWithPopup,
  signOut
} from 'https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js';
import {
  collection,
  doc,
  getDoc,
  setDoc,
  addDoc,
  deleteDoc,
  onSnapshot,
  query,
  orderBy,
  runTransaction,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js';

let lang = localStorage.getItem('bs_admin_lang') || 'hi';
let darkMode = localStorage.getItem('bs_admin_theme') === 'dark';

const I18N = {
  hi: {
    gateTitle: 'ओनर एडमिन लॉगिन',
    gateSub: 'केवल ogami1201@gmail.com (अधिकृत एडमिन) ही लॉगिन कर सकते हैं।',
    googleLoginBtn: 'Google से डायरेक्ट लॉगिन करें',
    orEmail: '— या ईमेल और पासवर्ड से —',
    loginBtn: '🔐 एडमिन पैनल खोलें',
    kpiUsers: 'कुल ग्राहक',
    kpiPending: 'पेंडिंग ऑर्डर्स',
    kpiWallets: 'वॉलेट रिक्वेस्ट',
    kpiVisits: 'कुल चाय विज़िट्स',
    shopCtrlHead: '🏪 दुकान और समय कंट्रोल',
    recentActHead: '⚡ ताज़ा यूज़र एक्टिविटी',
    segWalletReq: '💳 वॉलेट रिक्वेस्ट',
    segOrders: '📦 ऑर्डर्स',
    segTokens: '🎫 टोकन',
    segProd: '🛍️ प्रोडक्ट्स',
    segNews: '📢 बछरावाँ बातें',
    broadcastHead: '🔔 लाइव ऐप ब्रॉडकास्ट / अलर्ट',
    secCardHead: '🔒 एडमिन सुरक्षा',
    navOver: 'ओवरव्यू',
    navOrd: 'ऑर्डर्स',
    navUsers: 'ग्राहक',
    navMenu: 'शॉप/मेनू',
    navSet: 'सेटिंग्स'
  },
  en: {
    gateTitle: 'Owner Admin Login',
    gateSub: 'Only ogami1201@gmail.com (authorized admin) can access this panel.',
    googleLoginBtn: 'Sign in directly with Google',
    orEmail: '— or with email & password —',
    loginBtn: '🔐 Unlock Admin Panel',
    kpiUsers: 'Total Customers',
    kpiPending: 'Pending Orders',
    kpiWallets: 'Wallet Requests',
    kpiVisits: 'Total Chai Visits',
    shopCtrlHead: '🏪 Shop Status & Timings',
    recentActHead: '⚡ Recent User Activity',
    segWalletReq: '💳 Wallet Requests',
    segOrders: '📦 Orders',
    segTokens: '🎫 Tokens',
    segProd: '🛍️ Products',
    segNews: '📢 Local News',
    broadcastHead: '🔔 Live App Broadcast / Alert',
    secCardHead: '🔒 Admin Security',
    navOver: 'Overview',
    navOrd: 'Orders',
    navUsers: 'Users',
    navMenu: 'Shop/Menu',
    navSet: 'Settings'
  }
};

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function showToast(msg) {
  const el = document.getElementById('appToast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(window.__admToast);
  window.__admToast = setTimeout(() => el.classList.remove('show'), 2400);
}
function haptic(style = 'LIGHT') {
  try { window.Capacitor?.Plugins?.Haptics?.impact?.({ style }); } catch {}
}

window.toggleTheme = function() {
  darkMode = !darkMode;
  localStorage.setItem('bs_admin_theme', darkMode ? 'dark' : 'light');
  document.body.classList.toggle('dark-mode', darkMode);
  const btn = document.getElementById('themeBtn');
  if (btn) btn.textContent = darkMode ? '☀️' : '🌙';
  haptic('LIGHT');
};

window.toggleLang = function() {
  lang = lang === 'hi' ? 'en' : 'hi';
  localStorage.setItem('bs_admin_lang', lang);
  applyLang();
  haptic('LIGHT');
};

function applyLang() {
  document.getElementById('langHi')?.classList.toggle('active', lang === 'hi');
  document.getElementById('langEn')?.classList.toggle('active', lang === 'en');
  document.querySelectorAll('[data-i18n]').forEach(el => {
    const k = el.getAttribute('data-i18n');
    if (k && I18N[lang][k]) el.textContent = I18N[lang][k];
  });
  renderAllTabs();
}

// ---------- Navigation & Bottom Sheet ----------
let currentTab = 'overview';
let navStack = ['overview'];

window.switchTab = function(tab, record = true) {
  if (record && tab !== currentTab) navStack.push(tab);
  currentTab = tab;
  document.querySelectorAll('.tab-pane').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.dock-item').forEach(b => b.classList.remove('active'));
  document.getElementById('tab-' + tab)?.classList.add('active');
  document.querySelector(`.dock-item[data-tab="${tab}"]`)?.classList.add('active');
  haptic('LIGHT');
  renderAllTabs();
};

window.openSheet = function(html) {
  document.getElementById('sheetContent').innerHTML = html;
  document.getElementById('sheetBackdrop').classList.add('open');
};
window.closeSheet = function() {
  document.getElementById('sheetBackdrop').classList.remove('open');
};

// ---------- Live Firestore State ----------
let usersList = [];
let walletsMap = {};
let passesMap = {};
let walletReqs = [];
let ordersList = [];
let tokensList = [];
let productsList = [];
let newsList = [];
let shopOpenFlag = true;
let ordTab = 'requests';
let contentTab = 'products';
let unsubs = [];

// ---------- Admin Auth ----------
const ALLOWED_ADMIN_EMAIL = 'ogami1201@gmail.com';

window.adminGoogleLogin = async function() {
  const errBox = document.getElementById('gateErrBox');
  if (errBox) errBox.style.display = 'none';
  const isNative = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
  if (isNative && window.Capacitor?.Plugins?.FirebaseAuthentication) {
    try {
      showToast(lang === 'hi' ? 'Google लॉगिन खुल रहा है...' : 'Opening Google Sign-In...');
      const res = await window.Capacitor.Plugins.FirebaseAuthentication.signInWithGoogle();
      const idToken = res?.credential?.idToken;
      if (!idToken) throw new Error(lang === 'hi' ? 'Google टोकन नहीं मिला' : 'No Google ID token returned');
      const cred = GoogleAuthProvider.credential(idToken);
      await signInWithCredential(auth, cred);
    } catch (e) {
      if (errBox) {
        errBox.textContent = (e && e.message) || (lang === 'hi' ? 'Google लॉगिन रद्द या त्रुटि' : 'Google login cancelled/error');
        errBox.style.display = 'block';
      }
    }
    return;
  }
  try {
    showToast(lang === 'hi' ? 'Google लॉगिन खुल रहा है...' : 'Opening Google Sign-In...');
    await signInWithPopup(auth, new GoogleAuthProvider());
  } catch (e) {
    if (errBox) {
      errBox.textContent = (e && e.message) || 'Google login failed';
      errBox.style.display = 'block';
    }
  }
};

window.adminLogin = async function() {
  const email = (document.getElementById('admEmail')?.value || '').trim();
  const pass = document.getElementById('admPass')?.value || '';
  const errBox = document.getElementById('gateErrBox');
  if (errBox) errBox.style.display = 'none';
  if (!email || !pass) { showToast('Email & Password भरें'); return; }
  if (email.toLowerCase() !== ALLOWED_ADMIN_EMAIL) {
    if (errBox) {
      errBox.innerHTML = lang === 'hi'
        ? `Access Denied! केवल <b>${ALLOWED_ADMIN_EMAIL}</b> से ही लॉगिन की अनुमति है।`
        : `Access Denied! Only <b>${ALLOWED_ADMIN_EMAIL}</b> is allowed.`;
      errBox.style.display = 'block';
    }
    return;
  }
  try {
    showToast('सत्यापन हो रहा है...');
    await signInWithEmailAndPassword(auth, email, pass);
  } catch (e) {
    if (errBox) {
      errBox.textContent = e?.message || 'Login failed';
      errBox.style.display = 'block';
    }
  }
};

window.adminLogout = async function() {
  try { await window.Capacitor?.Plugins?.FirebaseAuthentication?.signOut?.(); } catch {}
  await signOut(auth);
  showToast('लॉगआउट हो गया');
};

onAuthStateChanged(auth, async (user) => {
  unsubs.forEach(fn => { try { fn(); } catch {} });
  unsubs = [];
  const gate = document.getElementById('authGateView');
  const main = document.getElementById('adminMainView');
  const dock = document.getElementById('adminBottomDock');
  const badge = document.getElementById('adminStatusBadge');
  const errBox = document.getElementById('gateErrBox');

  if (!user) {
    gate.style.display = 'block';
    main.style.display = 'none';
    dock.style.display = 'none';
    if (badge) { badge.textContent = '🔒 Locked'; badge.style.background = '#e74c3c'; }
    return;
  }

  const userEmail = (user.email || '').trim().toLowerCase();
  if (userEmail !== ALLOWED_ADMIN_EMAIL) {
    try { await window.Capacitor?.Plugins?.FirebaseAuthentication?.signOut?.(); } catch {}
    await signOut(auth);
    if (errBox) {
      errBox.innerHTML = lang === 'hi'
        ? `Access Denied! केवल <b>${ALLOWED_ADMIN_EMAIL}</b> से ही एडमिन लॉगिन की अनुमति है। (${esc(user.email || 'Unknown')})`
        : `Access Denied! Only <b>${ALLOWED_ADMIN_EMAIL}</b> is allowed. (${esc(user.email || 'Unknown')})`;
      errBox.style.display = 'block';
    }
    return;
  }

  try {
    const admSnap = await getDoc(doc(db, 'admins', user.uid));
    if (!admSnap.exists()) {
      try { await window.Capacitor?.Plugins?.FirebaseAuthentication?.signOut?.(); } catch {}
      await signOut(auth);
      if (errBox) {
        errBox.innerHTML = `Access Denied! UID <b>${esc(user.uid)}</b> को Firestore के <code>admins</code> कलेक्शन में जोड़ें।`;
        errBox.style.display = 'block';
      }
      return;
    }
  } catch (e) {
    if (errBox) { errBox.textContent = 'Admin check failed: ' + e.message; errBox.style.display = 'block'; }
    return;
  }

  gate.style.display = 'none';
  main.style.display = 'block';
  dock.style.display = 'grid';
  if (badge) { badge.textContent = '✅ Admin Verified'; badge.style.background = '#27ae60'; }
  const infoEl = document.getElementById('adminInfoText');
  if (infoEl) infoEl.innerHTML = `Email: <b>${esc(user.email)}</b><br/>UID: <code>${esc(user.uid)}</code>`;

  // Sound chime helper for incoming orders & wallet requests
  function playAdminAlertChime() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      const now = ctx.currentTime;
      [[880, 0, 0.16], [1174.66, 0.18, 0.24]].forEach(([freq, start, dur]) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + start);
        gain.gain.setValueAtTime(0.22, now + start);
        gain.gain.exponentialRampToValueAtTime(0.001, now + start + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + start);
        osc.stop(now + start + dur);
      });
    } catch {}
  }
  window.testAdminAlert = function() {
    playAdminAlertChime();
    haptic('HEAVY');
    showToast(lang === 'hi' ? '🔔 ऑर्डर अलर्ट साउंड चालू है!' : '🔔 Order alert sound active!');
  };

  let walletInit = false;
  const knownWalletIds = new Set();
  let ordersInit = false;
  const knownOrderIds = new Set();

  // Attach real-time listeners
  unsubs.push(onSnapshot(collection(db, 'users'), s => { usersList = s.docs.map(d => ({ id: d.id, ...d.data() })); renderAllTabs(); }, () => {}));
  unsubs.push(onSnapshot(collection(db, 'swad_wallets'), s => { walletsMap = {}; s.docs.forEach(d => { walletsMap[d.id] = d.data(); }); renderAllTabs(); }, () => {}));
  unsubs.push(onSnapshot(collection(db, 'chai_passes'), s => { passesMap = {}; s.docs.forEach(d => { passesMap[d.id] = d.data(); }); renderAllTabs(); }, () => {}));
  unsubs.push(onSnapshot(query(collection(db, 'wallet_requests'), orderBy('timestamp', 'desc')), s => {
    const docs = s.docs.map(d => ({ id: d.id, ...d.data() }));
    if (walletInit) {
      const hasNew = docs.some(d => !knownWalletIds.has(d.id) && (d.status || 'Pending') === 'Pending');
      if (hasNew) {
        playAdminAlertChime();
        haptic('HEAVY');
        showToast(lang === 'hi' ? '💳 नई वॉलेट रिक्वेस्ट आई है!' : '💳 New Wallet Request received!');
      }
    }
    docs.forEach(d => knownWalletIds.add(d.id));
    walletInit = true;
    walletReqs = docs;
    renderAllTabs();
  }, () => {}));
  unsubs.push(onSnapshot(query(collection(db, 'orders'), orderBy('timestamp', 'desc')), s => {
    const docs = s.docs.map(d => ({ id: d.id, ...d.data() }));
    if (ordersInit) {
      const hasNew = docs.some(d => !knownOrderIds.has(d.id));
      if (hasNew) {
        playAdminAlertChime();
        haptic('HEAVY');
        showToast(lang === 'hi' ? '🔔 नया ऑर्डर आया है!' : '🔔 New Order received!');
      }
    }
    docs.forEach(d => knownOrderIds.add(d.id));
    ordersInit = true;
    ordersList = docs;
    renderAllTabs();
  }, () => {}));
  unsubs.push(onSnapshot(query(collection(db, 'tokens'), orderBy('timestamp', 'desc')), s => { tokensList = s.docs.map(d => ({ id: d.id, ...d.data() })); renderAllTabs(); }, () => {}));
  unsubs.push(onSnapshot(collection(db, 'app_products'), s => { productsList = s.docs.map(d => ({ id: d.id, ...d.data() })); renderAllTabs(); }, () => {}));
  unsubs.push(onSnapshot(query(collection(db, 'app_announcements'), orderBy('createdAt', 'desc')), s => { newsList = s.docs.map(d => ({ id: d.id, ...d.data() })); renderAllTabs(); }, () => {}));
  unsubs.push(onSnapshot(doc(db, 'app_config', 'shop_status'), s => {
    if (s.exists()) {
      const d = s.data();
      shopOpenFlag = d.isOpen !== false;
      document.getElementById('shopOpenBtn')?.classList.toggle('active', shopOpenFlag);
      document.getElementById('shopClosedBtn')?.classList.toggle('active', !shopOpenFlag);
      if (d.openTime) document.getElementById('cfgOpenTime').value = d.openTime;
      if (d.closeTime) document.getElementById('cfgCloseTime').value = d.closeTime;
      if (d.note) document.getElementById('cfgNote').value = d.note;
    }
  }, () => {}));
});

// ---------- Overview & Shop Config ----------
window.setShopOpenFlag = function(val) {
  shopOpenFlag = val;
  document.getElementById('shopOpenBtn')?.classList.toggle('active', val);
  document.getElementById('shopClosedBtn')?.classList.toggle('active', !val);
};

window.saveShopConfig = async function() {
  try {
    await setDoc(doc(db, 'app_config', 'shop_status'), {
      isOpen: shopOpenFlag,
      openTime: document.getElementById('cfgOpenTime')?.value.trim() || '05:00',
      closeTime: document.getElementById('cfgCloseTime')?.value.trim() || '20:30',
      note: document.getElementById('cfgNote')?.value.trim() || '',
      updatedAt: serverTimestamp()
    }, { merge: true });
    haptic('MEDIUM');
    showToast('दुकान सेटिंग सेव हो गई ✅');
  } catch (e) {
    showToast('Error: ' + e.message);
  }
};

function renderOverview() {
  document.getElementById('kpiUsersVal').textContent = usersList.length;
  document.getElementById('kpiOrdersVal').textContent = ordersList.filter(o => String(o.status || '').toLowerCase() === 'pending').length;
  document.getElementById('kpiWalletReqVal').textContent = walletReqs.filter(w => w.status === 'pending').length;
  const totalVisits = Object.values(passesMap).reduce((sum, p) => sum + (Number(p.totalVisits) || 0), 0);
  document.getElementById('kpiVisitsVal').textContent = totalVisits;

  const feed = document.getElementById('activityFeedBox');
  if (!feed) return;
  const combined = [
    ...walletReqs.slice(0, 4).map(w => ({ kind: '💳 Wallet', title: `${w.name || 'Customer'} • ₹${w.amount}`, sub: `${w.type} (${w.status})` })),
    ...ordersList.slice(0, 4).map(o => ({ kind: '📦 Order', title: `#${o.orderId || o.id.slice(0, 6)} • ₹${o.total || o.amount || 0}`, sub: `${o.status || 'Pending'}` }))
  ].slice(0, 6);
  feed.innerHTML = combined.length
    ? combined.map(x => `
        <div class="card" style="display:flex;justify-content:space-between;align-items:center;padding:11px 13px;">
          <div>
            <div style="font-size:11px;font-weight:800;color:#d35400;">${esc(x.kind)}</div>
            <div style="font-size:13px;font-weight:700;">${esc(x.title)}</div>
          </div>
          <span class="pill-badge pending">${esc(x.sub)}</span>
        </div>`).join('')
    : '<div class="card" style="text-align:center;color:var(--text-muted);">कोई ताज़ा एक्टिविटी नहीं।</div>';
}

// ---------- Orders & Wallet Requests ----------
window.setOrdTab = function(t) {
  ordTab = t;
  document.getElementById('ordSegReq').classList.toggle('active', t === 'requests');
  document.getElementById('ordSegOrders').classList.toggle('active', t === 'orders');
  document.getElementById('ordSegTokens').classList.toggle('active', t === 'tokens');
  renderOrdersTab();
};

window.handleWalletReq = async function(reqId, action) {
  const req = walletReqs.find(r => r.id === reqId);
  if (!req) return;
  try {
    await runTransaction(db, async (tx) => {
      const wRef = doc(db, 'swad_wallets', req.userId);
      const rRef = doc(db, 'wallet_requests', reqId);
      const wSnap = await tx.get(wRef);
      const curBal = wSnap.exists() ? (Number(wSnap.data().balance) || 0) : 0;
      if (action === 'approved') {
        const delta = req.type === 'redeem' ? -Number(req.amount) : Number(req.amount);
        tx.set(wRef, { balance: Math.max(0, curBal + delta), updatedAt: serverTimestamp() }, { merge: true });
      }
      tx.update(rRef, { status: action });
    });
    haptic('MEDIUM');
    showToast(action === 'approved' ? 'वॉलेट अपडेट और अप्रूव ✅' : 'रिक्वेस्ट रिजेक्ट ❌');
  } catch (e) {
    showToast('Error: ' + e.message);
  }
};

window.updateOrderStatus = async function(orderId, newStatus) {
  try {
    await setDoc(doc(db, 'orders', orderId), { status: newStatus, updatedAt: serverTimestamp() }, { merge: true });
    haptic('LIGHT');
    showToast(`ऑर्डर स्टेटस: ${newStatus} ✅`);
  } catch (e) {
    showToast('Error: ' + e.message);
  }
};

function renderOrdersTab() {
  const el = document.getElementById('ordersAdminContainer');
  if (!el) return;
  if (ordTab === 'requests') {
    el.innerHTML = walletReqs.length ? walletReqs.map(w => `
      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
          <strong>${esc(w.name || 'Customer')} • ₹${esc(w.amount)}</strong>
          <span class="pill-badge ${w.status === 'pending' ? 'pending' : (w.status === 'approved' ? '' : 'red')}">${esc(w.status)}</span>
        </div>
        <div style="font-size:12px;color:var(--text-muted);margin-bottom:8px;">Type: ${esc(w.type)} • UTR: ${esc(w.utrLast4 || 'N/A')}</div>
        ${w.status === 'pending' ? `
          <div class="btn-row">
            <button class="btn btn-green" onclick="window.handleWalletReq('${esc(w.id)}', 'approved')">✅ Approve</button>
            <button class="btn btn-red" onclick="window.handleWalletReq('${esc(w.id)}', 'rejected')">❌ Reject</button>
          </div>` : ''}
      </div>`).join('') : '<div class="card" style="text-align:center;color:var(--text-muted);">कोई वॉलेट रिक्वेस्ट नहीं।</div>';
  } else if (ordTab === 'orders') {
    el.innerHTML = ordersList.length ? ordersList.map(o => `
      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
          <strong style="color:#d35400;">#${esc(o.orderId || o.id.slice(0, 8))}</strong>
          <span class="pill-badge ${String(o.status || '').toLowerCase() === 'pending' ? 'pending' : ''}">${esc(o.status || 'Pending')}</span>
        </div>
        <div style="font-size:13px;font-weight:700;margin-bottom:4px;">${esc(o.itemSummary || o.itemsText || 'Order Items')}</div>
        <div style="font-size:12px;color:var(--text-muted);margin-bottom:8px;">₹${esc(o.total || o.amount || 0)} • ${esc(o.userName || o.userId?.slice(0, 8) || '')}</div>
        <div class="btn-row">
          <button class="btn btn-ghost" style="padding:7px;font-size:11px;" onclick="window.updateOrderStatus('${esc(o.id)}', 'Confirmed')">Confirm</button>
          <button class="btn btn-green" style="padding:7px;font-size:11px;" onclick="window.updateOrderStatus('${esc(o.id)}', 'Completed')">Complete ✅</button>
          <button class="btn btn-red" style="padding:7px;font-size:11px;" onclick="window.updateOrderStatus('${esc(o.id)}', 'Cancelled')">Cancel</button>
        </div>
      </div>`).join('') : '<div class="card" style="text-align:center;color:var(--text-muted);">कोई ऑर्डर नहीं मिला।</div>';
  } else {
    el.innerHTML = tokensList.length ? tokensList.map(t => `
      <div class="card" style="display:flex;justify-content:space-between;align-items:center;">
        <div><strong>#${esc(t.token || t.id.slice(0, 6))}</strong><div style="font-size:11px;color:var(--text-muted);">${esc(t.userId?.slice(0, 10) || '')}</div></div>
        <div style="text-align:right;"><strong style="color:#27ae60;">₹${esc(t.amount || 0)}</strong><div style="font-size:11px;">${esc(t.status || 'Active')}</div></div>
      </div>`).join('') : '<div class="card" style="text-align:center;color:var(--text-muted);">कोई टोकन नहीं।</div>';
  }
}

// ---------- Users, Activity, Chai Pass (+1 Stamp) & Wallet ----------
window.renderUsersTab = function() {
  const el = document.getElementById('usersAdminContainer');
  if (!el) return;
  const q = (document.getElementById('userSearchInput')?.value || '').trim().toLowerCase();
  const list = usersList.filter(u =>
    !q || (u.name || '').toLowerCase().includes(q) || (u.email || '').toLowerCase().includes(q) || (u.phone || '').includes(q) || u.id.toLowerCase().includes(q)
  );
  el.innerHTML = list.length ? list.map(u => {
    const w = walletsMap[u.id]?.balance || 0;
    const p = passesMap[u.id] || { stamps: 0, totalVisits: 0 };
    return `
      <div class="card" style="cursor:pointer;" onclick="window.openUserSheet('${esc(u.id)}')">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <div>
            <div style="font-weight:800;font-size:14.5px;">${esc(u.name || 'Customer')}</div>
            <div style="font-size:11.5px;color:var(--text-muted);">${esc(u.phone || u.email || u.id.slice(0, 10))}</div>
          </div>
          <div style="text-align:right;">
            <div style="font-weight:800;color:#27ae60;">₹${Number(w).toFixed(2)}</div>
            <div style="font-size:11px;color:#d35400;font-weight:700;">☕ ${p.stamps || 0}/7 (${p.totalVisits || 0})</div>
          </div>
        </div>
      </div>`;
  }).join('') : '<div class="card" style="text-align:center;color:var(--text-muted);">कोई ग्राहक नहीं मिला।</div>';
};

window.addChaiStamp = async function(uid, delta) {
  const cur = passesMap[uid] || { stamps: 0, totalVisits: 0 };
  const nextStamps = delta === 0 ? 0 : Math.min(7, (Number(cur.stamps) || 0) + delta);
  const nextVisits = delta > 0 ? (Number(cur.totalVisits) || 0) + 1 : (Number(cur.totalVisits) || 0);
  await setDoc(doc(db, 'chai_passes', uid), { stamps: nextStamps, totalVisits: nextVisits, updatedAt: serverTimestamp() }, { merge: true });
  haptic('MEDIUM');
  showToast(`Chai Pass: ${nextStamps}/7 ☕`);
  window.openUserSheet(uid);
};

window.adjustUserWallet = async function(uid, delta) {
  const cur = Number(walletsMap[uid]?.balance || 0);
  const next = Math.max(0, cur + delta);
  await setDoc(doc(db, 'swad_wallets', uid), { balance: next, updatedAt: serverTimestamp() }, { merge: true });
  haptic('MEDIUM');
  showToast(`Wallet: ₹${next.toFixed(2)} 💳`);
  window.openUserSheet(uid);
};

window.openUserSheet = function(uid) {
  const u = usersList.find(x => x.id === uid) || { id: uid };
  const w = Number(walletsMap[uid]?.balance || 0);
  const p = passesMap[uid] || { stamps: 0, totalVisits: 0 };
  const uOrders = ordersList.filter(o => o.userId === uid);
  window.openSheet(`
    <div style="font-size:19px;font-weight:800;margin-bottom:4px;">${esc(u.name || 'Customer')}</div>
    <div style="font-size:12px;color:var(--text-muted);margin-bottom:12px;">${esc(u.email || '')} • ${esc(u.phone || 'No phone')}</div>
    <div class="kpi-grid">
      <div class="kpi-card"><div class="kpi-lbl">Swad Wallet</div><div class="kpi-val" style="color:#27ae60;">₹${w.toFixed(2)}</div></div>
      <div class="kpi-card"><div class="kpi-lbl">Chai Pass</div><div class="kpi-val">${p.stamps || 0}/7 ☕</div></div>
    </div>
    <div style="font-weight:800;font-size:13px;margin:8px 0 6px;">☕ चाय पास कंट्रोल (Visits: ${p.totalVisits || 0})</div>
    <div class="btn-row" style="margin-bottom:12px;">
      <button class="btn btn-orange" onclick="window.addChaiStamp('${esc(uid)}', 1)">+1 ☕ Stamp</button>
      <button class="btn btn-ghost" onclick="window.addChaiStamp('${esc(uid)}', 0)">Reset 0/7</button>
    </div>
    <div style="font-weight:800;font-size:13px;margin-bottom:6px;">💳 वॉलेट बैलेंस बदलें</div>
    <div class="btn-row" style="margin-bottom:12px;">
      <button class="btn btn-green" onclick="window.adjustUserWallet('${esc(uid)}', 20)">+₹20</button>
      <button class="btn btn-green" onclick="window.adjustUserWallet('${esc(uid)}', 50)">+₹50</button>
      <button class="btn btn-red" onclick="window.adjustUserWallet('${esc(uid)}', -20)">-₹20</button>
    </div>
    <div style="font-weight:800;font-size:13px;margin-bottom:6px;">📦 ग्राहक के ऑर्डर्स (${uOrders.length})</div>
    ${uOrders.slice(0, 3).map(o => `<div style="font-size:12px;padding:6px 0;border-bottom:1px solid var(--border-soft);">#${esc(o.orderId || o.id.slice(0, 6))} — ${esc(o.status || 'Pending')} (₹${esc(o.total || o.amount || 0)})</div>`).join('') || '<div style="font-size:12px;color:var(--text-muted);">कोई ऑर्डर नहीं।</div>'}
  `);
};

// ---------- Content Manager (Products & Announcements) ----------
window.setContentTab = function(t) {
  contentTab = t;
  document.getElementById('cntSegProd').classList.toggle('active', t === 'products');
  document.getElementById('cntSegNews').classList.toggle('active', t === 'news');
  renderContentTab();
};

window.addAdminProduct = async function() {
  const name = document.getElementById('npName')?.value.trim();
  const price = Number(document.getElementById('npPrice')?.value || 0);
  const unit = document.getElementById('npUnit')?.value.trim() || 'Per Plate';
  const category = document.getElementById('npCat')?.value || 'Snacks';
  if (!name || price <= 0) { showToast('नाम और सही कीमत लिखें'); return; }
  await addDoc(collection(db, 'app_products'), { name, price, unit, category, inStock: true, createdAt: serverTimestamp() });
  haptic('MEDIUM');
  showToast('नया प्रोडक्ट जुड़ गया ✅');
};

window.toggleProdStock = async function(id, cur) {
  await setDoc(doc(db, 'app_products', id), { inStock: !cur }, { merge: true });
  haptic('LIGHT');
};

window.addAdminNews = async function() {
  const title = document.getElementById('nnTitle')?.value.trim();
  const body = document.getElementById('nnBody')?.value.trim();
  if (!title || !body) { showToast('शीर्षक और संदेश लिखें'); return; }
  await addDoc(collection(db, 'app_announcements'), { title, body, createdAt: serverTimestamp() });
  haptic('MEDIUM');
  showToast('नई बात प्रकाशित हो गई 📢');
};

window.deleteDocByCol = async function(col, id) {
  await deleteDoc(doc(db, col, id));
  showToast('हटाया गया 🗑️');
};

function renderContentTab() {
  const el = document.getElementById('contentAdminContainer');
  if (!el) return;
  if (contentTab === 'products') {
    el.innerHTML = `
      <div class="card">
        <div style="font-weight:800;margin-bottom:8px;">➕ नया प्रोडक्ट जोड़ें</div>
        <input id="npName" class="app-input" placeholder="प्रोडक्ट नाम (जैसे गेंद पकौड़ा)" />
        <div style="display:flex;gap:8px;">
          <input id="npPrice" class="app-input" type="number" placeholder="कीमत ₹" style="flex:1;" />
          <input id="npUnit" class="app-input" placeholder="यूनिट (Per Plate)" style="flex:1;" />
        </div>
        <select id="npCat" class="app-input"><option>Snacks</option><option>Sweets</option><option>Fast Food</option><option>Gift Boxes</option></select>
        <button class="btn btn-orange" style="width:100%;" onclick="window.addAdminProduct()">प्रोडक्ट सेव करें</button>
      </div>
      ${productsList.map(p => `
        <div class="card" style="display:flex;justify-content:space-between;align-items:center;">
          <div><strong>${esc(p.name)}</strong><div style="font-size:12px;color:var(--text-muted);">₹${esc(p.price)} • ${esc(p.unit)}</div></div>
          <div style="display:flex;gap:6px;">
            <button class="chip-btn" style="background:${p.inStock !== false ? '#27ae60' : '#e74c3c'};" onclick="window.toggleProdStock('${esc(p.id)}', ${p.inStock !== false})">${p.inStock !== false ? 'In Stock' : 'Out'}</button>
            <button class="chip-btn" style="background:#555;" onclick="window.deleteDocByCol('app_products', '${esc(p.id)}')">🗑️</button>
          </div>
        </div>`).join('')}`;
  } else {
    el.innerHTML = `
      <div class="card">
        <div style="font-weight:800;margin-bottom:8px;">📢 बछरावाँ की नई बात लिखें</div>
        <input id="nnTitle" class="app-input" placeholder="शीर्षक (Title)" />
        <input id="nnBody" class="app-input" placeholder="2 लाइन का संदेश..." />
        <button class="btn btn-orange" style="width:100%;" onclick="window.addAdminNews()">प्रकाशित करें</button>
      </div>
      ${newsList.map(n => `
        <div class="card" style="display:flex;justify-content:space-between;align-items:center;">
          <div><strong>${esc(n.title)}</strong><div style="font-size:12px;color:var(--text-muted);">${esc(n.body)}</div></div>
          <button class="chip-btn" style="background:#555;" onclick="window.deleteDocByCol('app_announcements', '${esc(n.id)}')">🗑️</button>
        </div>`).join('')}`;
  }
}

window.sendBroadcast = async function() {
  const title = document.getElementById('bcTitle')?.value.trim();
  const msg = document.getElementById('bcMsg')?.value.trim();
  if (!title || !msg) { showToast('शीर्षक और संदेश दोनों भरें'); return; }
  await setDoc(doc(db, 'app_config', 'broadcast'), { title, message: msg, updatedAt: serverTimestamp() });
  haptic('MEDIUM');
  showToast('लाइव ब्रॉडकास्ट भेज दिया गया 🔔');
};

function renderAllTabs() {
  renderOverview();
  renderOrdersTab();
  window.renderUsersTab();
  renderContentTab();
}

// ---------- Boot & Back ----------
window.addEventListener('DOMContentLoaded', () => {
  if (darkMode) {
    document.body.classList.add('dark-mode');
    const btn = document.getElementById('themeBtn');
    if (btn) btn.textContent = '☀️';
  }
  setTimeout(() => document.getElementById('splashScreen')?.classList.add('hide'), 800);
  applyLang();
  window.Capacitor?.Plugins?.App?.addListener?.('backButton', () => {
    const sh = document.getElementById('sheetBackdrop');
    if (sh && sh.classList.contains('open')) { window.closeSheet(); return; }
    if (navStack.length > 1) { navStack.pop(); window.switchTab(navStack[navStack.length - 1], false); return; }
    if (currentTab !== 'overview') { navStack = ['overview']; window.switchTab('overview', false); return; }
    window.Capacitor?.Plugins?.App?.exitApp?.();
  });
});
