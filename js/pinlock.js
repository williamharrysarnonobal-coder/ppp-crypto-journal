/* ======================== PIN LOCK (2026-11-26) ========================
   A screen lock, like the MPD IT Console's: after 15 minutes with no activity
   the app is covered by a keypad until the PIN is entered. It keeps people who
   pick up the phone or laptop out of the journal and the money pages; the
   account password still guards the data itself.

   - Off until the user sets a PIN in Settings → PIN lock. Exactly 6 digits
     (owner, 2026-11-26).
   - One PIN for every device: synced through user_profile.ui_prefs.pin_lock
     (UI_PREF_LS_KEYS in dashboard.js). Only a salted PBKDF2-SHA256 hash is
     stored, never the PIN. 'off' means turned off (so it syncs off too).
   - Locks after 15 min idle, and on opening the app when the last activity
     (any tab, this browser) was more than 15 min ago.
   - "Forgot PIN?" and 5 wrong tries sign out. Logging back in with the
     password clears the PIN (_pinAfterLogin), so a new one can be set. */
const PIN_LS = 'tanaydana-pin';
const PIN_ACTIVE_LS = 'tanaydana-last-active';
const PIN_RESET_LS = 'tanaydana-pin-reset';
const PIN_IDLE_MS = 15 * 60 * 1000;
const PIN_MAX_TRIES = 5;
const PIN_ITER = 150000;
const PIN_DIGITS = 6;

function _pinRecord(){
  try{
    const raw = localStorage.getItem(PIN_LS);
    if(!raw || raw === 'off') return null;
    const r = JSON.parse(raw);
    return r && r.hash && r.salt ? r : null;
  }catch(e){ return null; }
}
const _b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const _unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function _pinHash(pin, saltBytes, iter){
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: saltBytes, iterations: iter }, key, 256);
  return _b64(bits);
}
async function _pinCheck(pin){
  const r = _pinRecord();
  if(!r) return false;
  return (await _pinHash(pin, _unb64(r.salt), r.iter || PIN_ITER)) === r.hash;
}
async function _pinSave(pin){
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const rec = { v: 1, len: pin.length, iter: PIN_ITER, salt: _b64(salt), hash: await _pinHash(pin, salt, PIN_ITER) };
  try{ localStorage.setItem(PIN_LS, JSON.stringify(rec)); }catch(e){}
  if(typeof syncUIPrefsToProfile === 'function') syncUIPrefsToProfile();
}
function _pinTurnOff(){
  try{ localStorage.setItem(PIN_LS, 'off'); }catch(e){}
  if(typeof syncUIPrefsToProfile === 'function') syncUIPrefsToProfile();
}

/* ---------- activity ---------- */
let _pinLastWrite = 0;
function _pinTouch(){
  if(_pinLocked) return;
  const now = Date.now();
  if(now - _pinLastWrite < 5000) return;      // one write every 5 s is plenty
  _pinLastWrite = now;
  try{ localStorage.setItem(PIN_ACTIVE_LS, String(now)); }catch(e){}
}
function _pinLastActive(){
  try{ return Number(localStorage.getItem(PIN_ACTIVE_LS)) || 0; }catch(e){ return 0; }
}
function _pinShouldLock(){
  if(!_pinRecord()) return false;
  const last = _pinLastActive();
  return last > 0 && Date.now() - last > PIN_IDLE_MS;
}

/* ---------- the overlay ---------- */
let _pinLocked = false, _pinEntry = '', _pinMode = 'unlock', _pinFirst = '', _pinTries = 0, _pinBusy = false, _pinDone = null;
const PIN_LOCK_SVG = '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="10.5" width="16" height="10.5" rx="2.2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/></svg>';

function _pinEnsureOverlay(){
  let el = document.getElementById('pinLockOverlay');
  if(el) return el;
  el = document.createElement('div');
  el.id = 'pinLockOverlay';
  el.className = 'pinlock';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', 'PIN lock');
  el.tabIndex = -1;
  el.innerHTML = `
    <div class="pinlock-box">
      <div class="pinlock-ring" aria-hidden="true"><span class="pinlock-ring-a"></span><span class="pinlock-ring-b"></span><span class="pinlock-icon">${PIN_LOCK_SVG}</span></div>
      <div class="pinlock-title" id="pinLockTitle">Tanaydana locked</div>
      <div class="pinlock-hint" id="pinLockHint">Enter your PIN</div>
      <div class="pinlock-dots" id="pinLockDots" aria-live="polite"></div>
      <button type="button" class="pinlock-bio" id="pinLockBio" hidden onclick="pinUnlockFaceId()">
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2"/><path d="M9 9.5v1M15 9.5v1M12 9.5v3.5h-1M9.5 16a3.5 3.5 0 0 0 5 0"/></svg>
        Unlock with Face ID</button>
      <div class="pinlock-pad">
        ${[1,2,3,4,5,6,7,8,9].map(n => `<button type="button" class="pinlock-key" data-k="${n}">${n}</button>`).join('')}
        <button type="button" class="pinlock-key pinlock-key-sm" data-k="back" aria-label="Delete">⌫</button>
        <button type="button" class="pinlock-key" data-k="0">0</button>
        <button type="button" class="pinlock-key pinlock-key-sm" data-k="enter">Enter</button>
      </div>
      <div class="pinlock-foot">
        <button type="button" class="pinlock-link" id="pinLockAlt"></button>
      </div>
    </div>`;
  el.addEventListener('click', e => {
    const k = e.target.closest('.pinlock-key');
    if(k) _pinPress(k.dataset.k);
  });
  el.querySelector('#pinLockAlt').addEventListener('click', () => {
    if(_pinMode === 'unlock') _pinForgot(); else _pinClose(false);
  });
  document.body.appendChild(el);
  return el;
}
function _pinLen(){ const r = _pinRecord(); return (r && r.len) || 6; }
function _pinRenderDots(){
  const want = _pinMode === 'unlock' || _pinMode === 'verify' ? _pinLen() : PIN_DIGITS;
  const dots = document.getElementById('pinLockDots');
  if(dots) dots.innerHTML = Array.from({ length: want }, (_, i) => `<span class="${i < _pinEntry.length ? 'on' : ''}"></span>`).join('');
}
function _pinSetText(title, hint, alt){
  document.getElementById('pinLockTitle').textContent = title;
  document.getElementById('pinLockHint').textContent = hint;
  document.getElementById('pinLockAlt').textContent = alt;
}
function _pinShake(msg){
  const box = document.querySelector('#pinLockOverlay .pinlock-box');
  if(box){ box.classList.remove('shake'); void box.offsetWidth; box.classList.add('shake'); }
  if(msg) document.getElementById('pinLockHint').textContent = msg;
  _pinEntry = ''; _pinRenderDots();
}
function _pinOpen(mode, done){
  const el = _pinEnsureOverlay();
  _pinMode = mode; _pinEntry = ''; _pinFirst = ''; _pinDone = done || null;
  if(mode === 'unlock') _pinSetText('Tanaydana locked', 'Enter your PIN', 'Forgot PIN? Log out');
  if(mode === 'verify') _pinSetText('Confirm it’s you', 'Enter your current PIN', 'Cancel');
  if(mode === 'set') _pinSetText('Create your PIN', 'Enter 6 digits', 'Cancel');
  el.classList.add('open');
  document.body.classList.add('pinlock-active');
  _pinRenderDots();
  if(typeof _pinRenderBio === 'function') _pinRenderBio();
  // Focus the screen itself (typing digits works), not the "1" key — a
  // focused key looked as if it had been pressed.
  setTimeout(() => el.focus({ preventScroll: true }), 30);
}
function _pinClose(ok){
  const el = document.getElementById('pinLockOverlay');
  if(el) el.classList.remove('open');
  document.body.classList.remove('pinlock-active');
  const done = _pinDone; _pinDone = null;
  if(done) done(ok);
}
function pinLockNow(){
  if(!_pinRecord() || _pinLocked) return;
  _pinLocked = true; _pinTries = 0;
  // Locking also hides the balances again.
  if(typeof FIN_BALANCES_HIDDEN !== 'undefined' && !FIN_BALANCES_HIDDEN){ FIN_BALANCES_HIDDEN = true; if(typeof applyFinBalanceVisibility === 'function') applyFinBalanceVisibility(); }
  _pinOpen('unlock');
}
async function _pinPress(k){
  if(_pinBusy) return;
  if(k === 'back'){ _pinEntry = _pinEntry.slice(0, -1); _pinRenderDots(); return; }
  if(k === 'enter'){ await _pinSubmit(); return; }
  if(!/^\d$/.test(k)) return;
  const max = _pinMode === 'set' || _pinMode === 'confirm' ? PIN_DIGITS : _pinLen();
  if(_pinEntry.length >= max) return;
  _pinEntry += k; _pinRenderDots();
  // Creating: the 6th digit moves on by itself, like unlocking.
  if((_pinMode === 'set' || _pinMode === 'confirm') && _pinEntry.length === PIN_DIGITS){ await _pinSubmit(); return; }
  // Unlocking needs no Enter: it checks as soon as the last digit is in.
  if((_pinMode === 'unlock' || _pinMode === 'verify') && _pinEntry.length === _pinLen()) await _pinSubmit();
}
async function _pinSubmit(){
  _pinBusy = true;
  try{
    if(_pinMode === 'unlock' || _pinMode === 'verify'){
      if(_pinEntry.length < 4) return;
      if(await _pinCheck(_pinEntry)){
        const wasUnlock = _pinMode === 'unlock';
        if(wasUnlock){ _pinLocked = false; _pinLastWrite = 0; _pinTouch(); if(_pinHardRefresh()) return; }
        _pinClose(true);
        if(wasUnlock) _bioOfferAfterPin();
        return;
      }
      _pinTries++;
      if(_pinMode === 'unlock' && _pinTries >= PIN_MAX_TRIES){ _pinShake('Too many tries. Logging out…'); setTimeout(_pinForgot, 900); return; }
      _pinShake(_pinMode === 'unlock' ? `Wrong PIN · ${PIN_MAX_TRIES - _pinTries} ${PIN_MAX_TRIES - _pinTries === 1 ? 'try' : 'tries'} left` : 'Wrong PIN');
      return;
    }
    if(_pinMode === 'set'){
      if(_pinEntry.length !== PIN_DIGITS){ _pinShake('The PIN must be 6 digits'); return; }
      _pinFirst = _pinEntry; _pinEntry = ''; _pinMode = 'confirm';
      _pinSetText('Confirm your PIN', 'Enter the same PIN again', 'Cancel'); _pinRenderDots();
      return;
    }
    if(_pinMode === 'confirm'){
      if(_pinEntry !== _pinFirst){ _pinMode = 'set'; _pinFirst = ''; _pinSetText('Create your PIN', 'Enter 6 digits', 'Cancel'); _pinShake('PINs didn’t match. Try again.'); return; }
      await _pinSave(_pinEntry);
      _pinLastWrite = 0; _pinTouch();
      _pinClose(true);
      if(typeof showToast === 'function') showToast('PIN lock is on');
    }
  }finally{ _pinBusy = false; }
}
/* Unlock = hard refresh (owner, 2026-11-30): like Ctrl+Shift+R, so the newest
   build loads after every unlock. The HTML is re-fetched past the cache, then
   the page reloads; the JS/CSS follow because their ?v= comes from that HTML.
   The unlock time is already saved, so the reload does not lock again.
   Skipped (normal unlock) when a modal is open — typed text would be lost —
   and once for the one-time Face ID offer. */
function _pinHardRefresh(){
  if(document.querySelector('.modal-overlay.open')) return false;
  if(_bioUsable() && !_bioHas()){ try{ if(!localStorage.getItem(BIO_OFFER_LS)) return false; }catch(e){} }
  const hint = document.getElementById('pinLockHint');
  if(hint) hint.textContent = 'Refreshing…';
  const go = () => location.reload();
  try{ fetch(location.href, { cache: 'reload', credentials: 'same-origin' }).then(go, go); }catch(e){ go(); }
  setTimeout(go, 4000);
  return true;
}
function _pinForgot(){
  try{ localStorage.setItem(PIN_RESET_LS, '1'); }catch(e){}
  if(typeof authSignOut === 'function') authSignOut();
}
// Called when the profile arrives after a login (applyUIPrefsFromProfile).
function _pinAfterLogin(){
  let flagged = false;
  try{ flagged = localStorage.getItem(PIN_RESET_LS) === '1'; localStorage.removeItem(PIN_RESET_LS); }catch(e){}
  if(!flagged) return;
  _pinTurnOff();
  if(typeof PROFILE_DATA !== 'undefined' && PROFILE_DATA && PROFILE_DATA.ui_prefs) PROFILE_DATA.ui_prefs.pin_lock = 'off';
  _pinLocked = false; _pinClose(false);
  if(typeof showToast === 'function') setTimeout(() => showToast('PIN removed. Set a new one in Settings → PIN lock.'), 800);
}

/* ---------- Settings → PIN lock ---------- */
function renderPinLockSettings(){
  const el = document.getElementById('pinLockSettings');
  if(!el) return;
  const on = !!_pinRecord();
  el.innerHTML = on
    ? `<div class="pinlock-status"><span class="pill pill-green">On</span><span>Locks after 15 minutes without activity.</span></div>
       <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:12px;">
         <button type="button" class="poscalc-accent-btn" onclick="pinChange()">Change PIN</button>
         <button type="button" class="drawer-secondary-btn" onclick="pinDisable()">Turn off</button>
         <button type="button" class="drawer-secondary-btn" onclick="pinLockNow()">Lock now</button>
       </div>
       ${_bioUsable() ? `<div class="pinlock-status" style="margin-top:14px;">${_bioHas()
          ? `<span class="pill pill-green">Face ID</span><span>Unlocks with Face ID on this phone; the PIN is the backup.</span>`
          : `<span class="pill pill-muted">Face ID</span><span>Unlock with Face ID on this phone instead of typing the PIN.</span>`}</div>
       <div style="margin-top:10px;">${_bioHas()
          ? `<button type="button" class="drawer-secondary-btn" onclick="pinFaceIdRemove()">Turn off Face ID</button>`
          : `<button type="button" class="poscalc-accent-btn" onclick="pinFaceIdSetup()">Set up Face ID</button>`}</div>` : ''}`
    : `<div class="pinlock-status"><span class="pill pill-muted">Off</span><span>No PIN set yet.</span></div>
       <div style="margin-top:12px;"><button type="button" class="poscalc-accent-btn btn-primary" onclick="pinSetup()">Set PIN</button></div>`;
}
function pinSetup(){ _pinOpen('set', () => renderPinLockSettings()); }
function pinChange(){ _pinOpen('verify', ok => { if(ok) setTimeout(() => _pinOpen('set', () => renderPinLockSettings()), 150); }); }
function pinDisable(){
  _pinOpen('verify', ok => {
    if(!ok) return;
    _pinTurnOff(); renderPinLockSettings();
    if(typeof showToast === 'function') showToast('PIN lock is off');
  });
}

/* ---------- Show Balances check (2026-11-26) ----------
   Finance → Show Balances asks who you are first: Face ID on a phone (a
   passkey made on this device, WebAuthn platform authenticator with user
   verification), the PIN on a laptop. Face ID failing or cancelled → PIN.
   No PIN yet → create one (that also turns PIN lock on). Hiding never asks.
   A privacy gate like the PIN lock itself, all in the browser: the passkey's
   id is kept per device (BIO_LS), nothing is sent to a server. */
const BIO_LS = 'tanaydana-faceid';
let _bioAvail = false;
try{
  if(window.PublicKeyCredential && PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable)
    PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().then(v => { _bioAvail = !!v;
      // The lock can open before this answer arrives (on app open): show the button now.
      try{ _pinRenderBio(); renderPinLockSettings(); }catch(e){} }).catch(() => {});
}catch(e){}
function _isPhoneDevice(){
  return document.body.classList.contains('mobile-mode') || (window.matchMedia && matchMedia('(pointer:coarse)').matches);
}
async function _bioVerify(noCreate){
  const challenge = crypto.getRandomValues(new Uint8Array(32));
  let id = null;
  try{ id = localStorage.getItem(BIO_LS); }catch(e){}
  if(!id && noCreate) return false;
  if(id){
    const c = await navigator.credentials.get({ publicKey: { challenge, rpId: location.hostname,
      allowCredentials: [{ type: 'public-key', id: _unb64(id) }], userVerification: 'required', timeout: 60000 } });
    return !!c;
  }
  // First time on this phone: making the passkey is itself a Face ID check.
  const c = await navigator.credentials.create({ publicKey: { challenge,
    rp: { name: 'Tanaydana', id: location.hostname },
    user: { id: crypto.getRandomValues(new Uint8Array(16)), name: 'Tanaydana balances', displayName: 'Tanaydana balances' },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
    timeout: 60000, attestation: 'none' } });
  if(!c) return false;
  try{ localStorage.setItem(BIO_LS, _b64(c.rawId)); }catch(e){}
  return true;
}
function finRevealVerify(done){
  const withPin = () => {
    if(_pinRecord()){
      _pinOpen('verify', ok => { if(ok) done(); });
      _pinSetText('Show balances', 'Enter your PIN', 'Cancel');
    }else{
      _pinOpen('set', ok => { if(ok) done(); });
      _pinSetText('Create a PIN', 'Balances need a PIN to show · 6 digits', 'Cancel');
    }
  };
  // Called straight from the tap (no await before it), so iPhone allows Face ID.
  if(_isPhoneDevice() && _bioAvail && navigator.credentials){
    _bioVerify().then(ok => ok ? done() : withPin()).catch(() => withPin());
    return;
  }
  withPin();
}

/* ---------- Face ID unlock (owner, 2026-11-29) ----------
   Phone only. The lock screen shows "Unlock with Face ID" first; the PIN pad
   stays underneath as the backup (cancelled or failed Face ID → PIN). It uses
   the same per-device passkey as Show Balances (BIO_LS). The lock screen
   itself never CREATES a passkey — otherwise anyone who knows the phone's own
   passcode could skip the PIN. A passkey is made only while unlocked: Settings
   → PIN lock (after the PIN), the one-time offer after a PIN unlock, or Show
   Balances. Tapping is required: iPhone only allows Face ID from a tap. */
const BIO_OFFER_LS = 'tanaydana-faceid-offered';
const _bioHas = () => { try{ return !!localStorage.getItem(BIO_LS); }catch(e){ return false; } };
const _bioUsable = () => _isPhoneDevice() && _bioAvail && !!navigator.credentials;
function _pinRenderBio(){
  const b = document.getElementById('pinLockBio');
  if(!b) return;
  b.hidden = !(_pinMode === 'unlock' && _bioUsable() && _bioHas());
  const h = document.getElementById('pinLockHint');
  if(h && _pinMode === 'unlock' && /^(Enter your PIN|Use Face ID or enter your PIN)$/.test(h.textContent))
    h.textContent = b.hidden ? 'Enter your PIN' : 'Use Face ID or enter your PIN';
}
function pinUnlockFaceId(){
  if(_pinBusy || _pinMode !== 'unlock') return;
  // Straight from the tap, no await before it.
  _bioVerify(true).then(ok => {
    if(ok && _pinMode === 'unlock' && _pinLocked){ _pinLocked = false; _pinLastWrite = 0; _pinTouch(); if(!_pinHardRefresh()) _pinClose(true); }
    else document.getElementById('pinLockHint').textContent = 'Face ID didn’t work. Enter your PIN.';
  }).catch(() => { document.getElementById('pinLockHint').textContent = 'Face ID cancelled. Enter your PIN.'; });
}
function _bioOfferAfterPin(){
  if(!_bioUsable() || _bioHas()) return;
  try{ if(localStorage.getItem(BIO_OFFER_LS)) return; localStorage.setItem(BIO_OFFER_LS, '1'); }catch(e){ return; }
  if(typeof customConfirm !== 'function') return;
  setTimeout(async () => {
    if(await customConfirm('Unlock with Face ID next time? The PIN stays as the backup.')) pinFaceIdSetup(true);
  }, 400);
}
// skipPin: true right after a PIN unlock (the PIN was just entered).
function pinFaceIdSetup(skipPin){
  const make = () => _bioVerify().then(ok => {
    renderPinLockSettings();
    if(typeof showToast === 'function') showToast(ok ? 'Face ID unlock is on for this phone' : 'Face ID was not set up');
  }).catch(() => { if(typeof showToast === 'function') showToast('Face ID was not set up'); });
  if(skipPin){ make(); return; }
  _pinOpen('verify', ok => { if(!ok) return;
    // iPhone needs a tap for Face ID; the PIN pad's last key press counts only
    // if nothing waits in between, so ask with one more tap.
    if(typeof customConfirm === 'function') customConfirm('PIN OK. Set up Face ID for this phone now?').then(y => { if(y) make(); });
    else make();
  });
}
function pinFaceIdRemove(){
  try{ localStorage.removeItem(BIO_LS); }catch(e){}
  renderPinLockSettings();
  if(typeof showToast === 'function') showToast('Face ID unlock is off for this phone');
}

/* ---------- wiring ---------- */
['pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll'].forEach(t =>
  window.addEventListener(t, _pinTouch, { passive: true, capture: true }));
document.addEventListener('keydown', e => {
  const el = document.getElementById('pinLockOverlay');
  if(!el || !el.classList.contains('open')) return;
  if(/^\d$/.test(e.key)){ e.preventDefault(); _pinPress(e.key); }
  else if(e.key === 'Backspace'){ e.preventDefault(); _pinPress('back'); }
  else if(e.key === 'Enter'){ e.preventDefault(); _pinPress('enter'); }
  else if(e.key === 'Escape' && _pinMode !== 'unlock'){ e.preventDefault(); _pinClose(false); }
  else if(e.key === 'Tab'){ /* stay inside the keypad */ const keys = [...el.querySelectorAll('button')]; const i = keys.indexOf(document.activeElement);
    e.preventDefault(); keys[(i + (e.shiftKey ? -1 : 1) + keys.length) % keys.length].focus(); }
}, true);
// Opening the app (or coming back to the tab) after a long gap locks first.
if(_pinShouldLock()) pinLockNow(); else _pinTouch();
document.addEventListener('visibilitychange', () => { if(!document.hidden && _pinShouldLock()) pinLockNow(); });
setInterval(() => { if(_pinShouldLock()) pinLockNow(); }, 20000);
