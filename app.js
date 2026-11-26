let db = null;
let currentUser = null; // { phone, name }
let gameSettings = {
  activeDays: [0, 2, 4], // א', ג', ה'
  startDate: "2026-11-29", // תאריך התחלה לייחוס ספירת סיבובים
  challenges: INITIAL_CHALLENGES
};
let currentRoundState = null;
let compressedPhotoDataUrl = null;
let recordedAudioDataUrl = null;
let mediaRecorder = null;
let audioChunks = [];
let boardMode = 'total';

// --- 1. Initialization ---
window.addEventListener('DOMContentLoaded', () => {
  updateClock();
  setInterval(updateClock, 15000);

  const savedConfig = FIREBASE_CONFIG || JSON.parse(localStorage.getItem('fg_firebase_config') || 'null');
  if (!savedConfig || !savedConfig.projectId) {
    document.getElementById('setup-screen').classList.remove('hidden');
    return;
  }

  initFirebase(savedConfig);
});

function saveLocalConfig() {
  try {
    const raw = document.getElementById('firebase-config-input').value.trim();
    const parsed = JSON.parse(raw);
    if (!parsed.projectId) throw new Error("חסר projectId");
    localStorage.setItem('fg_firebase_config', JSON.stringify(parsed));
    document.getElementById('setup-screen').classList.add('hidden');
    initFirebase(parsed);
  } catch (e) {
    alert("הפורמט לא תקין. ודאו שהעתקתם את כל הסוגריים המסולסלים { ... } עם מרכאות כפולות.");
  }
}

async function initFirebase(config) {
  firebase.initializeApp(config);
  db = firebase.firestore();

  await ensureGameSettings();

  const savedPhone = localStorage.getItem('fg_user_phone');
  if (savedPhone && /^\d{10}$/.test(savedPhone)) {
    const userDoc = await db.collection('users').doc(savedPhone).get();
    if (userDoc.exists) {
      currentUser = { phone: savedPhone, name: userDoc.data().name };
      enterGame();
      return;
    }
  }
  document.getElementById('login-screen').classList.remove('hidden');
}

async function ensureGameSettings() {
  const settingsRef = db.collection('meta').doc('settings');
  const snap = await settingsRef.get();
  if (!snap.exists) {
    const todayStr = getIsraelDateParts(new Date()).dateStr;
    gameSettings.startDate = todayStr;
    await settingsRef.set(gameSettings);
  } else {
    gameSettings = { ...gameSettings, ...snap.data() };
    if (!gameSettings.challenges || gameSettings.challenges.length === 0) {
      gameSettings.challenges = INITIAL_CHALLENGES;
      await settingsRef.update({ challenges: INITIAL_CHALLENGES });
    }
  }
}

// --- 2. Login & Phone Identity (10 digits, no spaces) ---
let lookupTimeout = null;
function checkExistingUser(val) {
  const clean = val.replace(/\D/g, '');
  document.getElementById('phone-input').value = clean;
  const hint = document.getElementById('phone-hint');
  const nameInput = document.getElementById('name-input');

  if (clean.length === 10 && db) {
    clearTimeout(lookupTimeout);
    lookupTimeout = setTimeout(async () => {
      const doc = await db.collection('users').doc(clean).get();
      if (doc.exists) {
        nameInput.value = doc.data().name;
        hint.textContent = `שלום ${doc.data().name}! המספר זוהה במערכת.`;
        hint.className = "text-xs text-emerald-600 font-bold mt-1 text-center";
      } else {
        hint.textContent = "מספר חדש! הקלידו שם תצוגה שיישמר למספר הזה.";
        hint.className = "text-xs text-indigo-600 mt-1 text-center";
      }
    }, 250);
  } else {
    hint.textContent = `${clean.length}/10 ספרות`;
    hint.className = "text-xs text-slate-400 mt-1 text-center";
  }
}

async function handleLogin(e) {
  e.preventDefault();
  const phone = document.getElementById('phone-input').value.trim();
  const name = document.getElementById('name-input').value.trim();

  if (!/^\d{10}$/.test(phone)) {
    alert("נא להזין בדיוק 10 ספרות ללא רווחים.");
    return;
  }
  if (!name) {
    alert("נא להזין שם תצוגה.");
    return;
  }

  const btn = document.getElementById('login-btn');
  btn.disabled = true;
  btn.textContent = "מתחבר...";

  const userRef = db.collection('users').doc(phone);
  const snap = await userRef.get();
  if (!snap.exists) {
    await userRef.set({
      name: name,
      createdAt: firebase.firestore.FieldValue.serverTimestamp()
    });
  } else if (snap.data().name !== name) {
    await userRef.update({ name: name });
  }

  currentUser = { phone, name };
  localStorage.setItem('fg_user_phone', phone);
  document.getElementById('login-screen').classList.add('hidden');
  enterGame();
}

function logoutUser() {
  localStorage.removeItem('fg_user_phone');
  location.reload();
}

// --- 3. Israel Time & Deterministic Schedule Engine ---
function getIsraelDateParts(dateObj) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jerusalem',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hour12: false, weekday: 'short'
  });
  const parts = {};
  fmt.formatToParts(dateObj).forEach(p => parts[p.type] = p.value);
  const dayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    dateStr: `${parts.year}-${parts.month}-${parts.day}`,
    hour: parseInt(parts.hour, 10),
    minute: parseInt(parts.minute, 10),
    weekday: dayMap[parts.weekday]
  };
}

function updateClock() {
  const now = getIsraelDateParts(new Date());
  const daysHe = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
  const el = document.getElementById('header-clock');
  if (el) el.textContent = `יום ${daysHe[now.weekday]} • ${String(now.hour).padStart(2,'0')}:${String(now.minute).padStart(2,'0')} (שעון ישראל)`;
}

function computeRoundState() {
  const now = getIsraelDateParts(new Date());
  const activeDays = (gameSettings.activeDays || [0, 2, 4]).map(Number).sort((a,b) => a-b);

  // Determine effective game date (00:00 - 05:59 belongs to previous day's reveal phase)
  let effectiveDate = new Date();
  if (now.hour < 6) {
    effectiveDate = new Date(effectiveDate.getTime() - 6 * 3600 * 1000);
  }
  const effParts = getIsraelDateParts(effectiveDate);
  const isPlayDay = activeDays.includes(effParts.weekday);

  // Count how many active play days occurred since startDate up to effParts.dateStr
  const start = new Date(gameSettings.startDate + "T12:00:00Z");
  const curr = new Date(effParts.dateStr + "T12:00:00Z");
  let roundIndex = 0;
  if (curr >= start) {
    let cursor = new Date(start);
    while (cursor <= curr) {
      if (activeDays.includes(cursor.getUTCDay())) {
        roundIndex++;
      }
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
  }
  if (roundIndex < 1) roundIndex = 1;

  let phase = 'rest'; // 'submit' | 'vote' | 'reveal' | 'rest'
  if (isPlayDay) {
    if (now.hour >= 6 && now.hour < 17) phase = 'submit';
    else if (now.hour >= 17 && now.hour < 20) phase = 'vote';
    else phase = 'reveal'; // 20:00 - 05:59
  }

  const bank = gameSettings.challenges || INITIAL_CHALLENGES;
  const challenge = bank[(roundIndex - 1) % bank.length];

  return {
    roundId: `round_${effParts.dateStr}`,
    roundNumber: roundIndex,
    dateStr: effParts.dateStr,
    phase,
    challenge,
    activeDays
  };
}

// --- 4. Enter Game & Render ---
async function enterGame() {
  document.getElementById('user-badge').classList.remove('hidden');
  document.getElementById('user-name-display').textContent = currentUser.name;
  document.getElementById('settings-phone-label').textContent = currentUser.phone;
  document.getElementById('game-screen').classList.remove('hidden');
  document.getElementById('bottom-nav').classList.remove('hidden');

  await refreshRoundView();
  setInterval(async () => {
    const nextState = computeRoundState();
    if (!currentRoundState || nextState.phase !== currentRoundState.phase || nextState.roundId !== currentRoundState.roundId) {
      await refreshRoundView();
    }
  }, 30000);
}

async function refreshRoundView() {
  currentRoundState = computeRoundState();
  const { roundNumber, phase, challenge, activeDays } = currentRoundState;

  document.getElementById('round-badge').textContent = `סיבוב #${roundNumber}`;
  document.getElementById('challenge-title').textContent = challenge.title;
  document.getElementById('challenge-desc').textContent = challenge.desc;

  const typeLabels = { text: '✍️ אתגר טקסט', photo: '📸 אתגר צילום', audio: '🎙️ אתגר הקלטה' };
  document.getElementById('challenge-type-badge').textContent = typeLabels[challenge.type] || '';

  // Hide all phase boxes first
  ['submission-box', 'voting-box', 'reveal-box', 'rest-box'].forEach(id => document.getElementById(id).classList.add('hidden'));

  const phaseBadge = document.getElementById('phase-badge');
  const timerText = document.getElementById('phase-timer-text');

  if (phase === 'submit') {
    phaseBadge.textContent = 'שלב הגשות';
    phaseBadge.className = 'text-xs font-bold px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-700';
    timerText.textContent = 'ההצבעה נפתחת אוטומטית ב-17:00';
    await renderSubmissionPhase();
  } else if (phase === 'vote') {
    phaseBadge.textContent = 'שלב הצבעה חסויה';
    phaseBadge.className = 'text-xs font-bold px-2.5 py-1 rounded-full bg-amber-100 text-amber-800';
    timerText.textContent = 'חשיפת התוצאות והניקוד ב-20:00';
    await renderVotingPhase();
  } else if (phase === 'reveal') {
    phaseBadge.textContent = 'תוצאות הסיבוב';
    phaseBadge.className = 'text-xs font-bold px-2.5 py-1 rounded-full bg-indigo-100 text-indigo-700';
    timerText.textContent = 'האתגר הבא יתפרסם ב-06:00 ביום המשחק הבא';
    await renderRevealPhase();
  } else {
    phaseBadge.textContent = 'יום מנוחה';
    phaseBadge.className = 'text-xs font-bold px-2.5 py-1 rounded-full bg-slate-200 text-slate-700';
    timerText.textContent = 'האתגר הבא ב-06:00';
    const daysHe = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
    document.getElementById('next-round-info').textContent = `ימי המשחק הקבועים כרגע: ${activeDays.map(d => "יום " + daysHe[d]).join(', ')}.`;
    document.getElementById('rest-box').classList.remove('hidden');
  }
}

// --- 5. Submission Logic ---
async function renderSubmissionPhase() {
  const box = document.getElementById('submission-box');
  box.classList.remove('hidden');

  const type = currentRoundState.challenge.type;
  document.getElementById('input-photo-group').classList.toggle('hidden', type !== 'photo');
  document.getElementById('input-audio-group').classList.toggle('hidden', type !== 'audio');

  const subsSnap = await db.collection('rounds').doc(currentRoundState.roundId).collection('submissions').get();
  document.getElementById('submissions-counter').textContent = `עד כה הוגשו ${subsSnap.size} תשובות מבני המשפחה`;

  const mySub = subsSnap.docs.find(d => d.id === currentUser.phone);
  const notice = document.getElementById('already-submitted-notice');
  if (mySub) {
    const data = mySub.data();
    notice.classList.remove('hidden');
    document.getElementById('entry-text').value = data.text || '';
    document.getElementById('my-submission-preview').innerHTML = renderMediaHtml(data);
  } else {
    notice.classList.add('hidden');
  }
}

function handlePhotoSelect(e) {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = function(ev) {
    const img = new Image();
    img.onload = function() {
      const canvas = document.createElement('canvas');
      const MAX_W = 800;
      let w = img.width, h = img.height;
      if (w > MAX_W) { h = Math.round(h * (MAX_W / w)); w = MAX_W; }
      canvas.width = w; canvas.height = h;
      canvas.getContext('2d').drawImage(img, 0, 0, w, h);
      compressedPhotoDataUrl = canvas.toDataURL('image/jpeg', 0.72);
      const prev = document.getElementById('photo-preview');
      prev.src = compressedPhotoDataUrl;
      prev.classList.remove('hidden');
    };
    img.src = ev.target.result;
  };
  reader.readAsDataURL(file);
}

async function toggleRecording() {
  const btnText = document.getElementById('record-btn-text');
  if (mediaRecorder && mediaRecorder.state === 'recording') {
    mediaRecorder.stop();
    btnText.textContent = 'הקלט מחדש (עד 15 שניות)';
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    audioChunks = [];
    mediaRecorder = new MediaRecorder(stream);
    mediaRecorder.ondataavailable = e => { if (e.data.size > 0) audioChunks.push(e.data); };
    mediaRecorder.onstop = () => {
      stream.getTracks().forEach(t => t.stop());
      const blob = new Blob(audioChunks, { type: 'audio/webm' });
      const reader = new FileReader();
      reader.onloadend = () => {
        recordedAudioDataUrl = reader.result;
        const audioEl = document.getElementById('audio-preview');
        audioEl.src = recordedAudioDataUrl;
        audioEl.classList.remove('hidden');
      };
      reader.readAsDataURL(blob);
    };
    mediaRecorder.start();
    btnText.textContent = '⏹️ עצור הקלטה (מקליט...)';
    setTimeout(() => {
      if (mediaRecorder && mediaRecorder.state === 'recording') {
        mediaRecorder.stop();
        btnText.textContent = 'הקלט מחדש (עד 15 שניות)';
      }
    }, 15000);
  } catch (err) {
    alert("לא התקבלה גישה למיקרופון בדפדפן.");
  }
}

async function submitEntry(e) {
  e.preventDefault();
  const state = computeRoundState();
  if (state.phase !== 'submit') {
    alert("שלב ההגשות הסתיים! עוברים לשלב ההצבעה.");
    await refreshRoundView();
    return;
  }

  const type = state.challenge.type;
  const text = document.getElementById('entry-text').value.trim();
  if (type === 'text' && !text) return alert("נא לכתוב תשובה לפני השליחה.");
  if (type === 'photo' && !compressedPhotoDataUrl) return alert("נא לבחור או לצלם תמונה.");
  if (type === 'audio' && !recordedAudioDataUrl) return alert("נא להקליט קטע קול.");

  const btn = document.getElementById('submit-entry-btn');
  btn.disabled = true;
  btn.textContent = "שולח...";

  const roundRef = db.collection('rounds').doc(state.roundId);
  await roundRef.set({
    roundNumber: state.roundNumber,
    dateStr: state.dateStr,
    challenge: state.challenge
  }, { merge: true });

  await roundRef.collection('submissions').doc(currentUser.phone).set({
    authorPhone: currentUser.phone,
    authorName: currentUser.name,
    text: text,
    photoData: type === 'photo' ? compressedPhotoDataUrl : null,
    audioData: type === 'audio' ? recordedAudioDataUrl : null,
    updatedAt: firebase.firestore.FieldValue.serverTimestamp()
  });

  btn.disabled = false;
  btn.textContent = "שליחת הגשה 📤";
  await renderSubmissionPhase();
}

// --- 6. Anonymous Voting Logic (17:00 - 20:00) ---
async function renderVotingPhase() {
  document.getElementById('voting-box').classList.remove('hidden');
  const roundRef = db.collection('rounds').doc(currentRoundState.roundId);

  const [subsSnap, myVoteSnap] = await Promise.all([
    roundRef.collection('submissions').get(),
    roundRef.collection('votes').doc(currentUser.phone).get()
  ]);

  const myVotes = myVoteSnap.exists ? (myVoteSnap.data().targets || []) : [];
  document.getElementById('votes-left-badge').textContent = `נבחרו ${myVotes.length} מתוך 2`;

  const listEl = document.getElementById('voting-list');
  if (subsSnap.empty) {
    listEl.innerHTML = `<div class="bg-white p-5 rounded-2xl text-center text-sm text-slate-500">לא הוגשו תשובות בסיבוב זה.</div>`;
    return;
  }

  // Deterministic shuffle per user so order is unbiased
  const docs = subsSnap.docs.map(d => ({ id: d.id, ...d.data() }));
  docs.sort((a, b) => a.id.localeCompare(b.id));

  listEl.innerHTML = docs.map((sub, idx) => {
    const isMine = sub.id === currentUser.phone;
    const isSelected = myVotes.includes(sub.id);
    return `
      <div class="bg-white rounded-2xl p-4 card-shadow border ${isSelected ? 'border-amber-400 ring-2 ring-amber-200' : 'border-slate-100'}">
        <div class="flex items-center justify-between mb-2">
          <span class="text-xs font-bold text-slate-400">הגשה #${idx + 1} ${isMine ? '(שלך)' : ''}</span>
          ${isMine
            ? `<span class="text-xs text-slate-400 bg-slate-100 px-2.5 py-1 rounded-full">לא ניתן להצביע לעצמך</span>`
            : `<button onclick="toggleVote('${sub.id}')" class="px-3.5 py-1.5 rounded-full text-xs font-bold transition ${isSelected ? 'bg-amber-500 text-white' : 'bg-slate-100 hover:bg-amber-100 text-slate-700'}">
                ${isSelected ? '★ נבחר' : '☆ בחר בהגשה זו'}
              </button>`
          }
        </div>
        ${renderMediaHtml(sub)}
      </div>
    `;
  }).join('');
}

async function toggleVote(targetPhone) {
  const state = computeRoundState();
  if (state.phase !== 'vote') {
    alert("שלב ההצבעה הסתיים ב-20:00!");
    await refreshRoundView();
    return;
  }
  if (targetPhone === currentUser.phone) return;

  const voteRef = db.collection('rounds').doc(state.roundId).collection('votes').doc(currentUser.phone);
  const snap = await voteRef.get();
  let targets = snap.exists ? (snap.data().targets || []) : [];

  if (targets.includes(targetPhone)) {
    targets = targets.filter(p => p !== targetPhone);
  } else {
    if (targets.length >= 2) {
      alert("אפשר לבחור עד 2 הגשות בלבד. בטלו בחירה קודמת כדי להחליף.");
      return;
    }
    targets.push(targetPhone);
  }

  await voteRef.set({
    voterPhone: currentUser.phone,
    targets: targets,
    updatedAt: firebase.firestore.FieldValue.serverTimestamp()
  });
  await renderVotingPhase();
}

// --- 7. Reveal Logic (20:00+) ---
async function renderRevealPhase() {
  document.getElementById('reveal-box').classList.remove('hidden');
  const roundRef = db.collection('rounds').doc(currentRoundState.roundId);

  const [subsSnap, votesSnap] = await Promise.all([
    roundRef.collection('submissions').get(),
    roundRef.collection('votes').get()
  ]);

  const voteCounts = {};
  votesSnap.forEach(doc => {
    (doc.data().targets || []).forEach(target => {
      voteCounts[target] = (voteCounts[target] || 0) + 1;
    });
  });

  const entries = subsSnap.docs.map(d => {
    const data = d.data();
    const votes = voteCounts[d.id] || 0;
    return { id: d.id, ...data, votes, roundPoints: 1 + votes };
  });

  entries.sort((a, b) => b.roundPoints - a.roundPoints);

  const listEl = document.getElementById('reveal-list');
  if (entries.length === 0) {
    listEl.innerHTML = `<div class="bg-white p-5 rounded-2xl text-center text-sm text-slate-500">לא היו הגשות בסיבוב זה.</div>`;
    return;
  }

  listEl.innerHTML = entries.map((item, idx) => `
    <div class="bg-white rounded-2xl p-4 card-shadow border border-slate-100">
      <div class="flex items-center justify-between mb-2">
        <div class="flex items-center gap-2">
          <span class="text-base font-extrabold ${idx === 0 ? 'text-amber-500' : 'text-slate-400'}">#${idx + 1}</span>
          <span class="font-bold text-slate-900">${escapeHtml(item.authorName)}</span>
        </div>
        <span class="text-xs font-bold bg-indigo-50 text-indigo-700 px-3 py-1 rounded-full">
          +${item.roundPoints} נק' (${item.votes} קולות)
        </span>
      </div>
      ${renderMediaHtml(item)}
    </div>
  `).join('');
}

// --- 8. Leaderboard & Gallery ---
function setBoardMode(mode) {
  boardMode = mode;
  document.getElementById('btn-board-total').className = mode === 'total' ? 'px-3 py-1 rounded-md bg-white shadow-sm text-indigo-700' : 'px-3 py-1 rounded-md text-slate-600';
  document.getElementById('btn-board-weekly').className = mode === 'weekly' ? 'px-3 py-1 rounded-md bg-white shadow-sm text-indigo-700' : 'px-3 py-1 rounded-md text-slate-600';
  loadLeaderboard();
}

async function loadLeaderboard() {
  const listEl = document.getElementById('leaderboard-list');
  listEl.innerHTML = `<p class="text-sm text-slate-400 py-4 text-center">מחשב ניקוד...</p>`;

  const [usersSnap, roundsSnap] = await Promise.all([
    db.collection('users').get(),
    db.collection('rounds').get()
  ]);

  const scores = {};
  usersSnap.forEach(u => {
    scores[u.id] = { name: u.data().name, points: 0, roundsPlayed: 0 };
  });

  const nowState = computeRoundState();
  const weekCutoff = new Date();
  weekCutoff.setDate(weekCutoff.getDate() - 7);
  const weekCutoffStr = getIsraelDateParts(weekCutoff).dateStr;

  for (const rDoc of roundsSnap.docs) {
    const rData = rDoc.data();
    // Only count rounds whose reveal time (20:00) has already arrived
    if (rDoc.id === nowState.roundId && nowState.phase !== 'reveal') continue;
    if (boardMode === 'weekly' && rData.dateStr < weekCutoffStr) continue;

    const [subsSnap, votesSnap] = await Promise.all([
      rDoc.ref.collection('submissions').get(),
      rDoc.ref.collection('votes').get()
    ]);

    const voteCounts = {};
    votesSnap.forEach(v => {
      (v.data().targets || []).forEach(t => { voteCounts[t] = (voteCounts[t] || 0) + 1; });
    });

    subsSnap.forEach(s => {
      if (!scores[s.id]) scores[s.id] = { name: s.data().authorName, points: 0, roundsPlayed: 0 };
      scores[s.id].points += 1 + (voteCounts[s.id] || 0);
      scores[s.id].roundsPlayed += 1;
    });
  }

  const ranked = Object.values(scores).sort((a, b) => b.points - a.points);
  const medals = ['🥇', '🥈', '🥉'];

  listEl.innerHTML = ranked.map((p, idx) => `
    <div class="py-3 flex items-center justify-between">
      <div class="flex items-center gap-3">
        <span class="w-7 text-center font-bold text-base">${medals[idx] || (idx + 1)}</span>
        <div>
          <div class="font-bold text-slate-900 text-sm">${escapeHtml(p.name)}</div>
          <div class="text-xs text-slate-400">${p.roundsPlayed} סיבובים</div>
        </div>
      </div>
      <div class="font-extrabold text-indigo-600 text-base">${p.points} נק'</div>
    </div>
  `).join('');
}

async function loadGallery() {
  const listEl = document.getElementById('gallery-list');
  listEl.innerHTML = `<p class="text-sm text-slate-400 py-4 text-center">טוען גלריה...</p>`;

  const nowState = computeRoundState();
  const roundsSnap = await db.collection('rounds').orderBy('roundNumber', 'desc').limit(15).get();

  let html = '';
  for (const rDoc of roundsSnap.docs) {
    if (rDoc.id === nowState.roundId && nowState.phase !== 'reveal') continue;
    const rData = rDoc.data();
    const subsSnap = await rDoc.ref.collection('submissions').get();
    if (subsSnap.empty) continue;

    html += `
      <div class="border border-slate-200 rounded-2xl p-4 bg-slate-50/60 space-y-3">
        <div>
          <span class="text-xs font-bold text-indigo-600">סיבוב #${rData.roundNumber} (${rData.dateStr})</span>
          <h4 class="font-bold text-slate-900 text-sm">${escapeHtml(rData.challenge?.title || '')}</h4>
        </div>
        <div class="space-y-2">
          ${subsSnap.docs.map(s => {
            const d = s.data();
            return `<div class="bg-white p-3 rounded-xl border border-slate-100">
              <div class="text-xs font-bold text-slate-700 mb-1">${escapeHtml(d.authorName)}</div>
              ${renderMediaHtml(d)}
            </div>`;
          }).join('')}
        </div>
      </div>
    `;
  }

  listEl.innerHTML = html || `<p class="text-sm text-slate-400 text-center py-6">עדיין אין סיבובים קודמים שהסתיימו.</p>`;
}

// --- 9. Settings & Bank Management ---
function openSettings() {
  document.getElementById('settings-modal').classList.remove('hidden');
  document.getElementById('bank-count-label').textContent = `${gameSettings.challenges.length} אתגרים בבנק`;
  const checkboxes = document.querySelectorAll('#days-selector input[type="checkbox"]');
  checkboxes.forEach(cb => {
    cb.checked = gameSettings.activeDays.includes(Number(cb.value));
  });
}

function closeSettings() {
  document.getElementById('settings-modal').classList.add('hidden');
}

async function saveScheduleSettings() {
  const selected = Array.from(document.querySelectorAll('#days-selector input[type="checkbox"]:checked')).map(cb => Number(cb.value));
  if (selected.length === 0) return alert("חייבים לבחור לפחות יום אחד בשבוע.");
  gameSettings.activeDays = selected;
  await db.collection('meta').doc('settings').update({ activeDays: selected });
  closeSettings();
  await refreshRoundView();
  alert("ימי הפעילות עודכנו! כל ההיסטוריה והניקוד נשמרו.");
}

async function addNewChallenge() {
  const type = document.getElementById('new-ch-type').value;
  const title = document.getElementById('new-ch-title').value.trim();
  const desc = document.getElementById('new-ch-desc').value.trim();
  if (!title || !desc) return alert("נא למלא כותרת ותיאור לאתגר.");

  const nextId = gameSettings.challenges.length + 1;
  const updated = [...gameSettings.challenges, { id: nextId, type, title, desc }];
  gameSettings.challenges = updated;
  await db.collection('meta').doc('settings').update({ challenges: updated });

  document.getElementById('new-ch-title').value = '';
  document.getElementById('new-ch-desc').value = '';
  document.getElementById('bank-count-label').textContent = `${updated.length} אתגרים בבנק`;
  alert(`האתגר "${title}" נוסף לבנק! סך הכל ${updated.length} אתגרים.`);
}

// --- 10. Helpers ---
function switchTab(tab) {
  ['round', 'leaderboard', 'gallery'].forEach(t => {
    document.getElementById(`tab-${t}`).classList.toggle('hidden', t !== tab);
    const nav = document.getElementById(`nav-${t}`);
    nav.className = t === tab
      ? 'flex flex-col items-center text-indigo-600 font-bold text-xs'
      : 'flex flex-col items-center text-slate-500 font-medium text-xs';
  });
  if (tab === 'leaderboard') loadLeaderboard();
  if (tab === 'gallery') loadGallery();
}

function renderMediaHtml(item) {
  let out = '';
  if (item.photoData) {
    out += `<img src="${item.photoData}" class="w-full max-h-72 object-contain rounded-xl bg-slate-50 mb-2" />`;
  }
  if (item.audioData) {
    out += `<audio src="${item.audioData}" controls class="w-full mb-2"></audio>`;
  }
  if (item.text) {
    out += `<p class="text-sm text-slate-800 whitespace-pre-line leading-relaxed">${escapeHtml(item.text)}</p>`;
  }
  return out;
}

function escapeHtml(str) {
  if (!str) return '';
  return str.replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}
