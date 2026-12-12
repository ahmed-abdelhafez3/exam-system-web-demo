'use strict';

/* ------------------------------------------------------------------
   Exam System: static web demo of the desktop app.
   Same screens, same validation messages, same flow. State lives in
   localStorage, so there is no server and nothing leaves the browser.
------------------------------------------------------------------ */

const STORE_KEY = 'exam-system-demo-v1';
const THEME_KEY = 'exam-system-demo-theme';
const PASS_PERCENT = 60;
const MAX_FAILED = 3;
const LOCK_SECONDS = 300;
const MIN_PASSWORD = 8;
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const SAVE_DELAY = 400;

let state;
let ui = {
  view: 'login',
  attemptId: null,
  examIndex: 0,
  builderExamId: null,
  builderQuestionId: null,
  attemptFilter: 'all',
  selectedAttempt: null,
  timerId: null,
  saveTimer: null,
  submitting: false,
};

/* ---------------- tiny DOM helper ---------------- */

function $(id) { return document.getElementById(id); }

function el(tag, props, ...kids) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (value === true) node.setAttribute(key, '');
    else if (value === false || value == null) continue;
    else node.setAttribute(key, value);
  }
  for (const kid of kids.flat(3)) {
    if (kid == null || kid === false) continue;
    node.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return node;
}

function uid(prefix) {
  return prefix + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

function fmtDuration(totalSeconds) {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const pad = n => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function fmtTime(ms) {
  if (!ms) return '-';
  const d = new Date(ms);
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function percentOf(score, max) {
  return max ? Math.round((100 * score) / max) : 0;
}

/* ---------------- demo data ---------------- */

function seedState() {
  const q = (id, text, options, correct, points = 2) => ({
    id,
    text,
    points,
    options: options.map((t, i) => ({ text: t, isCorrect: i === correct })),
  });

  const questions = [
    q('q1', 'Which data structure returns items in first-in, first-out order?',
      ['Stack', 'Queue', 'Binary search tree', 'Hash table'], 1),
    q('q2', 'What is the average-case time to search a balanced binary search tree with n nodes?',
      ['O(1)', 'O(log n)', 'O(n)', 'O(n log n)'], 1),
    q('q3', 'In a hash table, what is a collision?',
      ['Two different keys map to the same slot', 'A key is removed from the table', 'The table is resized', 'A value is stored twice under one key'], 0),
    q('q4', 'Which traversal of a binary search tree visits the keys in ascending order?',
      ['Pre-order', 'Post-order', 'In-order', 'Level-order'], 2),
    q('q5', 'A stack is best described by which rule?',
      ['First in, first out', 'Last in, first out', 'Random access', 'Ordered by key'], 1),
  ];

  const examId = 'ex_ds_midterm';
  const twoDaysAgo = Date.now() - 2 * 24 * 60 * 60 * 1000;

  return {
    version: 1,
    users: [
      { email: 'student@exam.demo', name: 'Demo Student', role: 'student', password: 'Student1234', failed: 0, lockedUntil: 0 },
      { email: 'sara@exam.demo', name: 'Sara Ibrahim', role: 'student', password: 'Sara12345', failed: 0, lockedUntil: 0 },
      { email: 'admin@exam.demo', name: 'Course Admin', role: 'admin', password: 'Admin1234', failed: 0, lockedUntil: 0 },
    ],
    exams: [
      {
        id: examId,
        title: 'Data Structures · Midterm',
        description: 'Computer Science · stacks, queues, trees and hash tables',
        durationMinutes: 15,
        isPublished: true,
        questions,
      },
    ],
    attempts: [
      {
        id: 'at_seed_1',
        examId,
        studentId: 'sara@exam.demo',
        studentName: 'Sara Ibrahim',
        status: 'submitted',
        startedAt: twoDaysAgo,
        submittedAt: twoDaysAgo + 11 * 60 * 1000 + 4000,
        score: 6,
        maxScore: 10,
        autoSubmitted: false,
        answers: { q1: 1, q2: 0, q3: 0, q4: 2, q5: 0 },
      },
    ],
    session: null,
  };
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.users && parsed.exams && parsed.attempts) return parsed;
    }
  } catch (err) {
    console.warn('Could not read saved demo state, starting fresh.', err);
  }
  return seedState();
}

function saveState() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
  } catch (err) {
    console.warn('Could not save demo state.', err);
  }
}

function currentUser() {
  if (!state.session) return null;
  return state.users.find(u => u.email === state.session.email) || null;
}

function totalPoints(exam) {
  return exam.questions.reduce((sum, q) => sum + q.points, 0);
}

/* ---------------- auth ---------------- */

// Mirrors AuthService.login in the desktop app: same checks, same wording.
function loginWithPassword(email, password) {
  const clean = String(email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(clean)) throw new Error('Invalid email');

  const user = state.users.find(u => u.email === clean);
  const now = Date.now();
  if (!user) throw new Error('Wrong email or password');

  if (user.lockedUntil && user.lockedUntil > now) {
    const minutes = Math.ceil((user.lockedUntil - now) / 60000);
    throw new Error(`Too many failed attempts. Try again in ${minutes} minute(s)`);
  }
  if (user.lockedUntil && user.lockedUntil <= now) {
    user.failed = 0;
    user.lockedUntil = 0;
  }

  if (user.password !== password) {
    user.failed += 1;
    if (user.failed >= MAX_FAILED) user.lockedUntil = now + LOCK_SECONDS * 1000;
    saveState();
    throw new Error('Wrong email or password');
  }

  user.failed = 0;
  user.lockedUntil = 0;
  saveState();
  return user;
}

/* ---------------- modal dialogs ---------------- */

let modalResolve = null;

function openModal({ title, body, okText = 'OK', cancelText = 'Cancel', danger = false, withCancel = true }) {
  const wrap = $('modalWrap');
  const box = wrap.querySelector('.modal');
  $('modalTitle').textContent = title;
  $('modalBody').textContent = body || '';
  const ok = $('modalOk');
  const cancel = $('modalCancel');
  ok.textContent = okText;
  cancel.textContent = cancelText;
  cancel.hidden = !withCancel;
  box.classList.toggle('danger', !!danger);
  wrap.hidden = false;
  ok.focus();
  return new Promise(resolve => { modalResolve = resolve; });
}

function closeModal(value) {
  if (!modalResolve) return;
  $('modalWrap').hidden = true;
  const resolve = modalResolve;
  modalResolve = null;
  resolve(value);
}

function confirmDialog(title, body, okText = 'Confirm', danger = false) {
  return openModal({ title, body, okText, danger });
}

function alertDialog(title, body) {
  return openModal({ title, body, okText: 'OK', withCancel: false });
}

/* ---------------- navigation ---------------- */

const VIEWS = ['login', 'password-reset', 'admin-login', 'dashboard', 'exam', 'result', 'admin-dashboard', 'admin-builder', 'admin-students', 'admin-attempts'];

function show(view) {
  ui.view = view;
  VIEWS.forEach(name => { $('view-' + name).hidden = name !== view; });
  renderTopbar();
  window.scrollTo(0, 0);
}

function renderTopbar() {
  const user = currentUser();
  const chip = $('roleChip');
  const logout = $('logoutBtn');
  if (user) {
    chip.hidden = false;
    chip.textContent = `${user.role === 'admin' ? 'Admin' : 'Student'} · ${user.email}`;
    logout.hidden = false;
  } else {
    chip.hidden = true;
    logout.hidden = true;
  }
}

function logout() {
  stopTimer();
  flushPendingSave();
  state.session = null;
  saveState();
  $('loginUser').value = '';
  $('loginPass').value = '';
  $('loginError').textContent = '';
  $('adminUser').value = '';
  $('adminPass').value = '';
  $('adminLoginError').textContent = '';
  show('login');
}

/* ---------------- student: dashboard ---------------- */

function openDashboard() {
  const user = currentUser();
  if (!user) { show('login'); return; }
  stopTimer();
  $('dashGreeting').textContent = `Hi, ${user.name}`;
  $('dashSub').textContent = 'Pick an exam to start or resume.';
  renderExamList();
  show('dashboard');
}

function statusFor(examId, email) {
  const mine = state.attempts.filter(a => a.examId === examId && a.studentId === email);
  const submitted = mine.filter(a => a.status === 'submitted');
  if (submitted.length) return { status: 'done', attempt: submitted[submitted.length - 1] };
  const open = mine.find(a => a.status === 'in_progress');
  if (open) return { status: 'in_progress', attempt: open };
  return { status: 'available', attempt: null };
}

function renderExamList() {
  const user = currentUser();
  const list = $('examList');
  list.replaceChildren();

  const exams = state.exams.filter(e => e.isPublished);
  if (!exams.length) {
    list.append(el('div', { class: 'card' }, el('p', { class: 'empty', text: 'No exams available yet.' })));
    return;
  }

  exams.forEach(exam => {
    const info = statusFor(exam.id, user.email);
    const meta = el('div', { class: 'exam-meta' },
      el('span', { class: 'chip', text: `${exam.durationMinutes} min` }),
      el('span', { class: 'chip', text: `${exam.questions.length} questions` }),
    );

    if (info.status === 'available') meta.append(el('span', { class: 'chip chip-accent', text: 'Available' }));
    if (info.status === 'in_progress') meta.append(el('span', { class: 'chip chip-warning', text: 'In progress' }));
    if (info.status === 'done') {
      meta.append(el('span', { class: 'chip chip-success', text: 'Completed' }));
      const pct = percentOf(info.attempt.score, info.attempt.maxScore);
      meta.append(el('span', { class: 'chip ' + (pct >= PASS_PERCENT ? 'chip-success' : 'chip-danger'), text: `Score: ${pct}%` }));
    }

    let action;
    if (info.status === 'available') {
      action = el('button', { class: 'btn btn-primary', type: 'button', onclick: () => startExam(exam.id) }, 'Start exam');
    } else if (info.status === 'in_progress') {
      action = el('button', { class: 'btn btn-primary', type: 'button', onclick: () => startExam(exam.id) }, 'Resume');
    } else {
      action = el('button', { class: 'btn btn-secondary', type: 'button', onclick: () => openResult(exam.id) }, 'View result');
    }

    list.append(el('div', { class: 'card exam-card' },
      el('div', { class: 'exam-card-main' },
        el('h2', { text: exam.title, dir: 'auto' }),
        el('p', { class: 'subject', text: exam.description || '', dir: 'auto' }),
        meta),
      action));
  });
}

/* ---------------- student: exam runner ---------------- */

function currentAttempt() {
  return state.attempts.find(a => a.id === ui.attemptId) || null;
}

function currentExam() {
  const attempt = currentAttempt();
  return attempt ? state.exams.find(e => e.id === attempt.examId) : null;
}

function startExam(examId) {
  const user = currentUser();
  const exam = state.exams.find(e => e.id === examId);
  if (!user || !exam) return;

  if (!exam.isPublished) { alertDialog('Could not start exam', 'This exam is not published yet.'); return; }
  if (!exam.questions.length) { alertDialog('Could not start exam', 'This exam has no questions.'); return; }

  let attempt = state.attempts.find(a => a.examId === examId && a.studentId === user.email && a.status === 'in_progress');
  if (!attempt) {
    const done = state.attempts.some(a => a.examId === examId && a.studentId === user.email && a.status === 'submitted');
    if (done) {
      alertDialog('Could not start exam', 'You have already completed this exam.');
      openResult(examId);
      return;
    }
    attempt = {
      id: uid('at'),
      examId,
      studentId: user.email,
      studentName: user.name,
      status: 'in_progress',
      startedAt: Date.now(),
      submittedAt: null,
      score: null,
      maxScore: totalPoints(exam),
      autoSubmitted: false,
      answers: {},
    };
    state.attempts.push(attempt);
    saveState();
  }

  ui.attemptId = attempt.id;
  ui.examIndex = 0;
  ui.submitting = false;
  openExam();
}

function openExam() {
  const exam = currentExam();
  const attempt = currentAttempt();
  if (!exam || !attempt) { openDashboard(); return; }

  $('examTitle').textContent = exam.title;
  setBadge('', '');
  renderQuestion();
  renderSwitcher();
  startTimer();
  show('exam');
}

function secondsLeft(attempt, exam) {
  const endsAt = attempt.startedAt + exam.durationMinutes * 60000;
  return Math.max(0, Math.floor((endsAt - Date.now()) / 1000));
}

function startTimer() {
  stopTimer();
  tick();
  ui.timerId = setInterval(tick, 1000);
}

function stopTimer() {
  if (ui.timerId) clearInterval(ui.timerId);
  ui.timerId = null;
}

function tick() {
  const exam = currentExam();
  const attempt = currentAttempt();
  if (!exam || !attempt || attempt.status !== 'in_progress') return;

  const left = secondsLeft(attempt, exam);
  const timer = $('timer');
  timer.textContent = fmtDuration(left);
  timer.className = 'timer' + (left <= 30 ? ' danger' : left <= 120 ? ' warning' : '');

  if (left <= 0) {
    stopTimer();
    setBadge("Time's up - auto submitting", 'failed');
    submitExam(true);
  }
}

function setBadge(text, kind) {
  const badge = $('saveBadge');
  badge.textContent = text;
  badge.className = 'save-badge' + (kind ? ' ' + kind : '');
}

function renderQuestion() {
  const exam = currentExam();
  const attempt = currentAttempt();
  if (!exam || !attempt) return;
  const q = exam.questions[ui.examIndex];
  if (!q) return;

  $('qProgress').textContent = `Question ${ui.examIndex + 1} of ${exam.questions.length}  ·  ${q.points} pt`;
  $('bQText').textContent = q.text;

  const box = $('qOptions');
  box.replaceChildren();
  q.options.forEach((option, index) => {
    const input = el('input', { type: 'radio', name: 'answer', value: String(index) });
    input.checked = attempt.answers[q.id] === index;
    const label = el('label', { class: 'option' + (input.checked ? ' selected' : '') },
      input,
      el('span', { text: option.text, dir: 'auto' }));
    input.addEventListener('change', () => {
      attempt.answers[q.id] = index;
      box.querySelectorAll('.option').forEach(node => node.classList.remove('selected'));
      label.classList.add('selected');
      renderSwitcher();
      queueSave();
    });
    box.append(label);
  });

  $('prevBtn').disabled = ui.examIndex === 0;
  $('nextBtn').disabled = ui.examIndex === exam.questions.length - 1;
}

function renderSwitcher() {
  const exam = currentExam();
  const attempt = currentAttempt();
  if (!exam || !attempt) return;
  const grid = $('qGrid');
  grid.replaceChildren();
  exam.questions.forEach((q, index) => {
    const answered = attempt.answers[q.id] != null;
    const cell = el('button', {
      type: 'button',
      class: 'q-cell' + (index === ui.examIndex ? ' current' : answered ? ' answered' : ''),
      'aria-label': `Question ${index + 1}${answered ? ', answered' : ''}`,
      onclick: () => jumpTo(index),
    }, String(index + 1));
    grid.append(cell);
  });
}

function jumpTo(index) {
  const attempt = currentAttempt();
  if (!attempt || attempt.status !== 'in_progress') return;
  flushPendingSave();
  ui.examIndex = index;
  renderQuestion();
  renderSwitcher();
}

function queueSave() {
  setBadge('Saving...', 'saving');
  if (ui.saveTimer) clearTimeout(ui.saveTimer);
  ui.saveTimer = setTimeout(() => {
    ui.saveTimer = null;
    saveState();
    setBadge('Saved ✓', 'saved');
  }, SAVE_DELAY);
}

function flushPendingSave() {
  if (ui.saveTimer) {
    clearTimeout(ui.saveTimer);
    ui.saveTimer = null;
    saveState();
    setBadge('Saved ✓', 'saved');
  }
}

async function askSubmit() {
  const attempt = currentAttempt();
  if (!attempt || attempt.status !== 'in_progress' || ui.submitting) return;
  const ok = await confirmDialog(
    'Submit exam?',
    'Once you submit, you can no longer change your answers.\nAre you sure you want to finish?',
    'Submit', true);
  if (ok) submitExam(false);
}

function submitExam(auto) {
  const attempt = currentAttempt();
  const exam = currentExam();
  if (!attempt || !exam || attempt.status !== 'in_progress') return;
  if (ui.submitting) return;
  ui.submitting = true;

  stopTimer();
  if (ui.saveTimer) { clearTimeout(ui.saveTimer); ui.saveTimer = null; }
  setBadge(auto ? "Time's up - auto submitting" : 'Submitting...', auto ? 'failed' : 'saving');

  let score = 0;
  let total = 0;
  for (const q of exam.questions) {
    total += q.points;
    const picked = attempt.answers[q.id];
    const option = picked != null ? q.options[picked] : null;
    if (option && option.isCorrect) score += q.points;
  }

  attempt.status = 'submitted';
  attempt.submittedAt = Date.now();
  attempt.score = score;
  attempt.maxScore = total;
  attempt.autoSubmitted = !!auto;
  saveState();

  ui.submitting = false;
  openResult(exam.id);
}

/* ---------------- student: result ---------------- */

function buildResult(attempt, exam) {
  const review = exam.questions.map(q => {
    const picked = attempt.answers[q.id];
    const chosen = picked != null && q.options[picked] ? q.options[picked] : null;
    const correct = q.options.find(o => o.isCorrect);
    const isCorrect = !!(chosen && chosen.isCorrect);
    return {
      question: q.text,
      yourAnswer: chosen ? chosen.text : '-',
      correctAnswer: correct ? correct.text : null,
      isCorrect,
      earned: isCorrect ? q.points : 0,
      points: q.points,
    };
  });
  const total = attempt.maxScore || totalPoints(exam);
  const score = attempt.score || 0;
  const percent = percentOf(score, total);
  const used = Math.min(exam.durationMinutes * 60, Math.max(0, Math.round((attempt.submittedAt - attempt.startedAt) / 1000)));
  return { review, total, score, percent, used, passed: percent >= PASS_PERCENT, auto: !!attempt.autoSubmitted };
}

function openResult(examId) {
  const user = currentUser();
  if (!user) { show('login'); return; }
  stopTimer();

  const exam = state.exams.find(e => e.id === examId);
  const submitted = state.attempts
    .filter(a => a.examId === examId && a.studentId === user.email && a.status === 'submitted')
    .sort((a, b) => a.submittedAt - b.submittedAt);
  const attempt = submitted[submitted.length - 1];
  if (!exam || !attempt) {
    alertDialog('No result yet', 'This exam has no submitted result.');
    openDashboard();
    return;
  }

  const res = buildResult(attempt, exam);
  $('resultSub').textContent = exam.title;

  const summary = $('summaryCard');
  summary.replaceChildren(
    el('div', { class: 'summary-top' },
      el('div', {},
        el('p', { class: 'summary-exam', text: exam.title, dir: 'auto' }),
        el('p', { class: 'summary-score', text: `${res.score} / ${res.total}` })),
      el('p', { class: 'summary-percent ' + (res.passed ? 'v-ok' : 'v-bad'), text: `${res.percent}%` })),
    el('div', { class: 'summary-meta' },
      el('span', { class: 'chip ' + (res.passed ? 'chip-success' : 'chip-danger'), text: res.passed ? 'PASSED' : 'FAILED' }),
      el('span', { class: 'chip', text: `Time used: ${fmtDuration(res.used)}` }),
      res.auto ? el('span', { class: 'chip chip-warning', text: 'Auto-submitted (time up)' }) : null,
      el('span', { class: 'chip', text: `${res.review.filter(r => r.isCorrect).length} of ${res.review.length} correct` })),
  );

  const list = $('reviewList');
  list.replaceChildren();
  res.review.forEach((item, index) => {
    list.append(el('div', { class: 'card review-card' },
      el('h3', { text: `Q${index + 1}. ${item.question}`, dir: 'auto' }),
      el('div', { class: 'answer-line' },
        el('span', { class: 'k', text: 'Your answer:' }),
        el('span', { class: 'v ' + (item.isCorrect ? 'v-ok' : 'v-bad'), text: item.yourAnswer, dir: 'auto' })),
      item.correctAnswer != null ? el('div', { class: 'answer-line' },
        el('span', { class: 'k', text: 'Correct answer:' }),
        el('span', { class: 'v v-ok', text: item.correctAnswer, dir: 'auto' })) : null,
      el('span', { class: 'chip ' + (item.isCorrect ? 'chip-success' : 'chip-danger'), text: `${item.earned} / ${item.points} pts` })));
  });

  show('result');
}

/* ---------------- admin: login ---------------- */

async function doAdminLogin(event) {
  event.preventDefault();
  const email = $('adminUser').value.trim();
  const password = $('adminPass').value;
  const err = $('adminLoginError');
  err.textContent = '';
  const btn = $('adminLoginBtn');
  btn.disabled = true;
  btn.textContent = 'Signing in...';
  try {
    const user = loginWithPassword(email, password);
    if (user.role !== 'admin') throw new Error('Not an admin account.');
    state.session = { role: 'admin', email: user.email };
    saveState();
    $('adminPass').value = '';
    openAdminDashboard();
  } catch (ex) {
    err.textContent = ex.message;
  } finally {
    btn.disabled = false;
    btn.textContent = 'Sign in';
  }
}

/* ---------------- admin: dashboard ---------------- */

function openAdminDashboard() {
  const user = currentUser();
  if (!user || user.role !== 'admin') { show('admin-login'); return; }
  stopTimer();
  renderAdminExams();
  show('admin-dashboard');
}

function renderAdminExams() {
  const list = $('adminExamList');
  list.replaceChildren();
  const exams = state.exams.slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

  if (!exams.length) {
    list.append(el('div', { class: 'card' }, el('p', { class: 'empty', text: 'No exams yet. Create your first one.' })));
    return;
  }

  exams.forEach(exam => {
    const attempts = state.attempts.filter(a => a.examId === exam.id);
    const summary = `${exam.isPublished ? 'Published' : 'Draft'}  ·  ${exam.questions.length} questions  ·  ${totalPoints(exam)} points  ·  ${exam.durationMinutes} min  ·  ${attempts.length} attempts`;
    list.append(el('div', { class: 'card admin-exam-card' },
      el('div', { class: 'admin-exam-main' },
        el('h2', { text: exam.title, dir: 'auto' }),
        el('p', { text: summary })),
      el('div', { class: 'actions' },
        el('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => openBuilder(exam.id) }, 'Open'),
        el('button', { class: 'btn btn-danger btn-sm', type: 'button', onclick: () => deleteExam(exam.id) }, 'Delete'))));
  });
}

async function deleteExam(examId) {
  const exam = state.exams.find(e => e.id === examId);
  if (!exam) return;
  const hasAttempts = state.attempts.some(a => a.examId === examId);
  const body = hasAttempts
    ? 'This exam has attempts. Deleting it will also remove all student attempts and answers.\n\nDelete anyway?'
    : 'Delete this exam and its questions?';
  const ok = await confirmDialog('Delete exam', body, 'Delete', true);
  if (!ok) return;
  state.attempts = state.attempts.filter(a => a.examId !== examId);
  state.exams = state.exams.filter(e => e.id !== examId);
  saveState();
  renderAdminExams();
}

/* ---------------- admin: exam builder ---------------- */

const MAX_OPTIONS = 4;

function builderExam() {
  return ui.builderExamId ? state.exams.find(e => e.id === ui.builderExamId) || null : null;
}

function openBuilder(examId) {
  const user = currentUser();
  if (!user || user.role !== 'admin') { show('admin-login'); return; }

  ui.builderExamId = examId || null;
  ui.builderQuestionId = null;
  const exam = builderExam();

  $('bTitle').value = exam ? exam.title : '';
  $('bDesc').value = exam ? exam.description : '';
  $('bDuration').value = exam ? String(exam.durationMinutes) : '30';
  $('builderMessage').textContent = '';
  $('builderMessage').className = 'message';

  buildOptionRows();
  clearQuestionForm();
  renderBuilder();
  show('admin-builder');
}

function buildOptionRows() {
  const wrap = $('optionRows');
  wrap.replaceChildren();
  for (let i = 0; i < MAX_OPTIONS; i += 1) {
    wrap.append(el('div', { class: 'option-row' },
      el('input', { type: 'radio', name: 'correctOption', value: String(i), 'aria-label': `Mark option ${i + 1} correct` }),
      el('input', { type: 'text', class: 'opt-input', placeholder: `Option ${i + 1}`, dir: 'auto' })));
  }
}

function readOptions() {
  return Array.from(document.querySelectorAll('.opt-input')).map(input => input.value);
}

function readCorrectIndex() {
  const checked = document.querySelector('input[name="correctOption"]:checked');
  return checked ? Number(checked.value) : -1;
}

function clearQuestionForm() {
  ui.builderQuestionId = null;
  $('questionFormTitle').textContent = 'New question';
  $('bQText').value = '';
  $('qPoints').value = '1';
  document.querySelectorAll('.opt-input').forEach(input => { input.value = ''; });
  document.querySelectorAll('input[name="correctOption"]').forEach(input => { input.checked = false; });
}

function builderMessage(text, isError) {
  const node = $('builderMessage');
  node.textContent = text;
  node.className = 'message' + (isError ? ' is-error' : '');
}

function parsePositiveInt(raw, name) {
  const value = String(raw == null ? '' : raw).trim();
  if (!/^[+-]?\d+$/.test(value)) throw new Error(`${name} must be a whole number.`);
  const number = Number(value);
  if (number <= 0) throw new Error(`${name} must be greater than zero.`);
  return number;
}

function formDetails() {
  return {
    title: $('bTitle').value.trim(),
    description: $('bDesc').value.trim(),
    duration: $('bDuration').value.trim(),
  };
}

function detailsDirty(exam) {
  if (!exam) return true;
  const form = formDetails();
  return form.title !== exam.title || form.description !== exam.description || form.duration !== String(exam.durationMinutes);
}

function saveExamDetails() {
  const form = formDetails();
  try {
    if (!form.title) throw new Error('Title is required.');
    const duration = parsePositiveInt(form.duration, 'Duration');
    const exam = builderExam();
    if (!exam) {
      const created = {
        id: uid('ex'),
        title: form.title,
        description: form.description,
        durationMinutes: duration,
        isPublished: false,
        createdAt: Date.now(),
        questions: [],
      };
      state.exams.push(created);
      ui.builderExamId = created.id;
    } else {
      if (exam.isPublished) throw new Error('Unpublish the exam before editing it.');
      exam.title = form.title;
      exam.description = form.description;
      exam.durationMinutes = duration;
    }
    saveState();
    builderMessage('Exam details saved.');
  } catch (err) {
    builderMessage(err.message, true);
  }
  renderBuilder();
}

function saveQuestion() {
  if (!ui.builderExamId) { builderMessage('Save the exam details before adding questions.', true); return; }
  const exam = builderExam();
  if (!exam) return;

  try {
    if (exam.isPublished) throw new Error('Unpublish the exam before editing it.');
    if (state.attempts.some(a => a.examId === exam.id)) {
      throw new Error('Questions are locked because students have attempted this exam.');
    }

    const text = $('bQText').value.trim();
    if (!text) throw new Error('Question text is required.');
    const points = parsePositiveInt($('qPoints').value, 'Points');

    const options = readOptions();
    const cleaned = options
      .map((value, index) => ({ index, text: value.trim() }))
      .filter(entry => entry.text);
    if (cleaned.length < 2) throw new Error('Enter at least two answer options.');

    const correctIndex = readCorrectIndex();
    if (!cleaned.some(entry => entry.index === correctIndex)) {
      throw new Error('Mark a non-empty option as the correct answer.');
    }

    const seen = new Set(cleaned.map(entry => entry.text.toLowerCase()));
    if (seen.size !== cleaned.length) throw new Error('Answer options must be different from each other.');

    const storedOptions = cleaned.map(entry => ({ text: entry.text, isCorrect: entry.index === correctIndex }));

    if (ui.builderQuestionId) {
      const question = exam.questions.find(q => q.id === ui.builderQuestionId);
      if (!question) throw new Error('Question not found.');
      question.text = text;
      question.points = points;
      question.options = storedOptions;
    } else {
      exam.questions.push({ id: uid('q'), text, points, options: storedOptions });
    }

    saveState();
    builderMessage('Question saved.');
    clearQuestionForm();
  } catch (err) {
    builderMessage(err.message, true);
  }
  renderBuilder();
}

async function deleteQuestion(questionId) {
  const exam = builderExam();
  if (!exam) return;
  if (exam.isPublished) { builderMessage('Unpublish the exam before editing it.', true); return; }
  if (state.attempts.some(a => a.examId === exam.id)) {
    builderMessage('Questions are locked because students have attempted this exam.', true);
    return;
  }
  const ok = await confirmDialog('Delete question', 'Delete this question?', 'Delete', true);
  if (!ok) return;
  exam.questions = exam.questions.filter(q => q.id !== questionId);
  if (ui.builderQuestionId === questionId) clearQuestionForm();
  saveState();
  renderBuilder();
}

function editQuestion(questionId) {
  const exam = builderExam();
  if (!exam) return;
  const question = exam.questions.find(q => q.id === questionId);
  if (!question) return;
  const locked = exam.isPublished || state.attempts.some(a => a.examId === exam.id);

  ui.builderQuestionId = locked ? null : question.id;
  $('questionFormTitle').textContent = locked ? 'View question' : 'Edit question';
  $('bQText').value = question.text;
  $('qPoints').value = String(question.points);
  const inputs = document.querySelectorAll('.opt-input');
  const radios = document.querySelectorAll('input[name="correctOption"]');
  inputs.forEach((input, index) => {
    const option = question.options[index];
    input.value = option ? option.text : '';
  });
  radios.forEach((radio, index) => {
    const option = question.options[index];
    radio.checked = !!(option && option.isCorrect);
  });
  renderBuilder();
}

function togglePublish() {
  const exam = builderExam();
  if (!exam) { builderMessage('Save the exam details before publishing.', true); return; }

  if (exam.isPublished) {
    exam.isPublished = false;
    saveState();
    builderMessage('Exam unpublished.');
  } else {
    if (!exam.questions.length) { builderMessage('Add at least one question before publishing.', true); return; }
    if (detailsDirty(exam)) { builderMessage('Save or discard your changes before publishing.', true); return; }
    exam.isPublished = true;
    saveState();
    builderMessage('Exam published.');
  }
  renderBuilder();
}

function renderBuilder() {
  const exam = builderExam();
  const published = !!(exam && exam.isPublished);
  const hasAttempts = !!(exam && state.attempts.some(a => a.examId === exam.id));
  const locked = published || hasAttempts;

  $('builderState').textContent = !exam ? 'Not saved' : published ? 'Published' : hasAttempts ? 'Draft (questions locked: has attempts)' : 'Draft';
  $('builderState').className = 'chip ' + (published ? 'chip-success' : 'chip-warning');
  $('publishBtn').textContent = published ? 'Unpublish' : 'Publish';

  ['bTitle', 'bDesc', 'bDuration', 'saveExamBtn'].forEach(id => { $(id).disabled = published; });
  ['bQText', 'qPoints', 'saveQuestionBtn', 'newQuestionBtn'].forEach(id => { $(id).disabled = locked; });
  document.querySelectorAll('.opt-input, input[name="correctOption"]').forEach(input => { input.disabled = locked; });

  const list = $('questionList');
  list.replaceChildren();
  const questions = exam ? exam.questions : [];
  $('questionListTitle').textContent = `Questions (${questions.length}, ${questions.reduce((sum, q) => sum + q.points, 0)} points)`;

  if (!questions.length) {
    list.append(el('p', { class: 'empty tiny', text: exam ? 'No questions yet.' : 'Save the exam details first.' }));
    return;
  }

  questions.forEach((question, index) => {
    const preview = question.text.length > 42 ? question.text.slice(0, 41) + '…' : question.text;
    list.append(el('div', { class: 'q-item' + (question.id === ui.builderQuestionId ? ' is-editing' : '') },
      el('span', { class: 'q-label', text: `${index + 1}. ${preview}`, dir: 'auto' }),
      el('span', { class: 'q-pts', text: `${question.points} pt` }),
      el('button', {
        class: 'btn btn-secondary btn-sm', type: 'button',
        onclick: () => editQuestion(question.id),
      }, locked ? 'View' : 'Edit'),
      el('button', {
        class: 'btn btn-ghost btn-sm', type: 'button', disabled: locked,
        'aria-label': 'Delete question',
        onclick: () => deleteQuestion(question.id),
      }, '✕')));
  });
}

/* ---------------- admin: students ---------------- */

function openStudents() {
  const user = currentUser();
  if (!user || user.role !== 'admin') { show('admin-login'); return; }
  $('newEmail').value = '';
  $('newPass').value = '';
  studentsMessage('');
  renderUsers();
  show('admin-students');
}

function studentsMessage(text, isError) {
  const node = $('studentsMessage');
  node.textContent = text;
  node.className = 'message' + (isError ? ' is-error' : '');
}

function renderUsers() {
  const list = $('userList');
  list.replaceChildren();
  state.users.forEach(user => {
    list.append(el('div', { class: 'user-row' },
      el('span', { class: 'email', text: user.email, dir: 'auto' }),
      el('span', { class: 'chip' + (user.role === 'admin' ? ' chip-accent' : ''), text: user.role }),
      el('button', {
        class: 'btn btn-danger btn-sm', type: 'button',
        onclick: () => deleteUser(user.email),
      }, 'Delete')));
  });
}

async function deleteUser(email) {
  const target = state.users.find(u => u.email === email);
  if (!target) return;
  const ok = await confirmDialog('Delete user', `Delete ${email}?`, 'Delete', true);
  if (!ok) return;
  if (target.role === 'admin' && state.users.filter(u => u.role === 'admin').length <= 1) {
    studentsMessage('Cannot delete the last admin account.', true);
    return;
  }
  state.users = state.users.filter(u => u.email !== email);
  saveState();
  studentsMessage(`Deleted: ${email}`);
  renderUsers();
}

function createStudent() {
  const email = $('newEmail').value.trim();
  const password = $('newPass').value;
  try {
    if (!email || !password) throw new Error('Email and password required.');
    const clean = email.toLowerCase();
    if (!EMAIL_RE.test(clean)) throw new Error('Invalid email');
    if (password.length < MIN_PASSWORD) throw new Error(`Password must be at least ${MIN_PASSWORD} characters`);
    if (state.users.some(u => u.email === clean)) throw new Error('Email already registered');
    state.users.push({ email: clean, name: clean, role: 'student', password, failed: 0, lockedUntil: 0 });
    saveState();
    $('newEmail').value = '';
    $('newPass').value = '';
    studentsMessage(`Created student: ${clean}`);
    renderUsers();
  } catch (err) {
    studentsMessage(err.message, true);
  }
}

/* ---------------- admin: attempts ---------------- */

function openAttempts() {
  const user = currentUser();
  if (!user || user.role !== 'admin') { show('admin-login'); return; }
  ui.selectedAttempt = null;
  const filter = $('attemptFilter');
  const previous = filter.value;
  filter.replaceChildren(el('option', { value: 'all' }, 'All exams'));
  state.exams.forEach(exam => {
    filter.append(el('option', { value: exam.id }, `${exam.title} (#${exam.id.slice(-4)})`));
  });
  filter.value = state.exams.some(e => e.id === previous) ? previous : 'all';
  renderAttempts();
  show('admin-attempts');
}

function renderAttempts() {
  const filterValue = $('attemptFilter').value;
  const rows = state.attempts
    .filter(a => filterValue === 'all' || a.examId === filterValue)
    .sort((a, b) => b.startedAt - a.startedAt);

  const body = $('attemptBody');
  body.replaceChildren();
  $('attemptEmpty').hidden = rows.length > 0;

  rows.forEach(attempt => {
    const exam = state.exams.find(e => e.id === attempt.examId);
    const score = attempt.score == null ? '-' : `${attempt.score} / ${attempt.maxScore}`;
    const taken = attempt.submittedAt ? fmtDuration((attempt.submittedAt - attempt.startedAt) / 1000) : '-';
    const tr = el('tr', {
      'data-id': attempt.id,
      onclick: () => selectAttempt(attempt.id),
    },
      el('td', { text: attempt.studentName, dir: 'auto' }),
      el('td', { text: exam ? exam.title : 'Deleted exam', dir: 'auto' }),
      el('td', { text: attempt.status === 'submitted' ? 'Submitted' : 'In progress' }),
      el('td', { text: score }),
      el('td', { text: fmtTime(attempt.startedAt) }),
      el('td', { text: taken }));
    if (attempt.id === ui.selectedAttempt) tr.classList.add('selected');
    body.append(tr);
  });

  if (!rows.length) {
    $('attemptDetail').textContent = 'No attempts to show.';
  } else if (!ui.selectedAttempt) {
    $('attemptDetail').textContent = 'Select an attempt to see its answers.';
  }
}

function selectAttempt(attemptId) {
  ui.selectedAttempt = attemptId;
  renderAttempts();
  const attempt = state.attempts.find(a => a.id === attemptId);
  const exam = attempt ? state.exams.find(e => e.id === attempt.examId) : null;
  if (!attempt || !exam) { $('attemptDetail').textContent = 'Attempt not found.'; return; }

  const submitted = attempt.status === 'submitted';
  const lines = [
    `${attempt.studentName} · ${exam.title}`,
    `Status: ${submitted ? 'Submitted' : 'In progress'}    Score: ${submitted ? `${attempt.score} / ${attempt.maxScore}` : '-'}`,
    `Started: ${fmtTime(attempt.startedAt)}    Submitted: ${fmtTime(attempt.submittedAt)}    Time taken: ${attempt.submittedAt ? fmtDuration((attempt.submittedAt - attempt.startedAt) / 1000) : '-'}`,
    '',
  ];

  exam.questions.forEach((question, index) => {
    const picked = attempt.answers[question.id];
    const chosen = picked != null && question.options[picked] ? question.options[picked] : null;
    const correct = question.options.find(o => o.isCorrect);
    const earned = submitted ? (chosen && chosen.isCorrect ? question.points : 0) : null;
    const result = submitted ? `${earned} / ${question.points} points` : 'not submitted yet';
    const missing = submitted ? 'No answer' : '-';
    lines.push(
      `${index + 1}. ${question.text}  [${result}]`,
      `    Student answer: ${chosen ? chosen.text : missing}`,
      `    Correct answer: ${correct ? correct.text : '-'}`,
      '',
    );
  });

  $('attemptDetail').textContent = lines.join('\n');
}

/* ---------------- theme ---------------- */

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem(THEME_KEY, theme);
}

function toggleTheme() {
  applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
}

/* ---------------- wiring ---------------- */

function init() {
  applyTheme(localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark');
  state = loadState();

  $('themeBtn').addEventListener('click', toggleTheme);
  $('logoutBtn').addEventListener('click', () => {
    const wasAdmin = currentUser() && currentUser().role === 'admin';
    logout();
    show(wasAdmin ? 'admin-login' : 'login');
  });
  $('brandLink').addEventListener('click', event => {
    event.preventDefault();
    const user = currentUser();
    if (!user) show('login');
    else if (user.role === 'admin') openAdminDashboard();
    else openDashboard();
  });

  // student login
  $('loginForm').addEventListener('submit', event => {
    event.preventDefault();
    const email = $('loginUser').value.trim();
    const password = $('loginPass').value;
    const err = $('loginError');
    err.textContent = '';

    if (!email || !password) { err.textContent = 'Please enter both username and password.'; return; }

    const btn = $('loginBtn');
    btn.disabled = true;
    btn.textContent = 'Signing in...';
    setTimeout(() => {
      try {
        const user = loginWithPassword(email, password);
        if (user.role !== 'student') throw new Error('This account is not a student account.');
        state.session = { role: 'student', email: user.email };
        saveState();
        $('loginPass').value = '';
        openDashboard();
      } catch (ex) {
        err.textContent = ex.message;
      } finally {
        btn.disabled = false;
        btn.textContent = 'Sign in';
      }
    }, 180);
  });

  document.querySelectorAll('[data-demo]').forEach(button => {
    button.addEventListener('click', () => {
      const [email, password] = button.dataset.demo.split('|');
      $('loginUser').value = email;
      $('loginPass').value = password;
      $('loginError').textContent = '';
    });
  });

  document.querySelectorAll('[data-toggle-pw]').forEach(button => {
    button.addEventListener('click', () => {
      const input = $(button.dataset.togglePw);
      const hidden = input.type === 'password';
      input.type = hidden ? 'text' : 'password';
      button.textContent = hidden ? '🙈' : '👁';
    });
  });

  $('toAdminLogin').addEventListener('click', event => { event.preventDefault(); $('adminLoginError').textContent = ''; show('admin-login'); });
  $('toPasswordReset').addEventListener('click', event => { event.preventDefault(); $('resetEmail').value = $('loginUser').value.trim(); $('resetError').textContent = ''; $('resetConfirmation').hidden = true; show('password-reset'); $('resetEmail').focus(); });
  $('backToLogin').addEventListener('click', event => { event.preventDefault(); show('login'); });
  $('passwordResetForm').addEventListener('submit', event => { event.preventDefault(); const email = $('resetEmail').value.trim().toLowerCase(); $('resetError').textContent = ''; $('resetConfirmation').hidden = true; if (!email || !EMAIL_RE.test(email)) { $('resetError').textContent = 'Enter a valid email address.'; return; } $('resetConfirmation').hidden = false; });
  $('toStudentLogin').addEventListener('click', event => { event.preventDefault(); show('login'); });
  $('adminLoginForm').addEventListener('submit', doAdminLogin);

  $('resetBtn').addEventListener('click', async () => {
    const ok = await confirmDialog('Reset demo data', 'This clears every exam, attempt and account you created in this browser and puts the demo back to its starting state.', 'Reset', true);
    if (!ok) return;
    localStorage.removeItem(STORE_KEY);
    state = seedState();
    saveState();
    ui = Object.assign(ui, { attemptId: null, builderExamId: null, builderQuestionId: null, selectedAttempt: null });
    show('login');
  });

  // dashboard
  $('refreshBtn').addEventListener('click', renderExamList);
  $('dashLogoutBtn').addEventListener('click', () => { logout(); show('login'); });

  // exam runner
  $('prevBtn').addEventListener('click', () => jumpTo(Math.max(0, ui.examIndex - 1)));
  $('nextBtn').addEventListener('click', () => {
    const exam = currentExam();
    if (exam) jumpTo(Math.min(exam.questions.length - 1, ui.examIndex + 1));
  });
  $('submitBtn').addEventListener('click', askSubmit);

  // result
  $('backToDash').addEventListener('click', openDashboard);

  // admin
  $('newExamBtn').addEventListener('click', () => openBuilder(null));
  $('studentsBtn').addEventListener('click', openStudents);
  $('attemptsBtn').addEventListener('click', openAttempts);
  $('builderBack').addEventListener('click', openAdminDashboard);
  $('saveExamBtn').addEventListener('click', saveExamDetails);
  $('saveQuestionBtn').addEventListener('click', saveQuestion);
  $('newQuestionBtn').addEventListener('click', () => { clearQuestionForm(); renderBuilder(); });
  $('publishBtn').addEventListener('click', togglePublish);
  $('studentsBack').addEventListener('click', openAdminDashboard);
  $('createStudentBtn').addEventListener('click', createStudent);
  $('attemptsBack').addEventListener('click', openAdminDashboard);
  $('attemptsRefresh').addEventListener('click', renderAttempts);
  $('attemptFilter').addEventListener('change', () => { ui.selectedAttempt = null; renderAttempts(); });

  // modal buttons
  $('modalOk').addEventListener('click', () => closeModal(true));
  $('modalCancel').addEventListener('click', () => closeModal(false));
  $('modalWrap').addEventListener('click', event => { if (event.target === $('modalWrap')) closeModal(false); });
  document.addEventListener('keydown', event => {
    if ($('modalWrap').hidden) return;
    if (event.key === 'Escape') closeModal(false);
    if (event.key === 'Enter') closeModal(true);
  });

  window.addEventListener('beforeunload', flushPendingSave);
  document.addEventListener('visibilitychange', () => { if (document.hidden) flushPendingSave(); });

  // restore a session on reload, and keep an exam running
  const user = currentUser();
  if (!user) { show('login'); return; }
  if (user.role === 'admin') { openAdminDashboard(); return; }

  const openAttempt = state.attempts.find(a => a.studentId === user.email && a.status === 'in_progress');
  if (openAttempt) {
    ui.attemptId = openAttempt.id;
    ui.examIndex = 0;
    openExam();
  } else {
    openDashboard();
  }
}

document.addEventListener('DOMContentLoaded', init);
