/**
 * In-app feedback form — POST /.netlify/functions/submit-feedback
 */
(function () {
  'use strict';

  function currentPage() {
    if (typeof getActiveScreenId === 'function') {
      return getActiveScreenId() || 'unknown';
    }
    return 'unknown';
  }

  function loggedInEmail() {
    if (typeof S !== 'undefined' && S.user && S.user.email) return S.user.email;
    if (typeof Auth !== 'undefined' && Auth.getUser && Auth.getUser()?.email) {
      return Auth.getUser().email;
    }
    return '';
  }

  function openFeedbackModal() {
    if (typeof closeUserMenu === 'function') closeUserMenu();
    const modal = document.getElementById('feedbackModal');
    if (!modal) return;
    const msg = document.getElementById('feedbackMessage');
    const email = document.getElementById('feedbackEmail');
    const err = document.getElementById('feedbackError');
    if (msg) msg.value = '';
    if (err) err.textContent = '';
    if (email) {
      const pre = loggedInEmail();
      email.value = pre || '';
      email.placeholder = pre ? '' : 'you@example.com (optional)';
    }
    modal.classList.add('show');
    modal.setAttribute('aria-hidden', 'false');
    if (msg) msg.focus();
  }

  function closeFeedbackModal() {
    const modal = document.getElementById('feedbackModal');
    if (!modal) return;
    modal.classList.remove('show');
    modal.setAttribute('aria-hidden', 'true');
  }

  const ERRORS = {
    message_too_short: 'Please write at least a few words.',
    message_too_long: 'Message is too long (max 2000 characters).',
    invalid_email: 'Please enter a valid email or leave it blank.',
    too_many_links: 'Too many links — send a short note instead.',
    spam_pattern: 'Message could not be sent. Try rephrasing.',
    rate_limited: 'Too many messages — try again in an hour.',
    network: 'Network error — try again or email contact@lexicoil.com.',
  };
  const errorText = (code) => ERRORS[code] || 'Could not send feedback. Try again or email contact@lexicoil.com.';

  /** @returns {Promise<string>} '' when sent, otherwise the error code. */
  async function postFeedback(payload) {
    try {
      const fetchFn = typeof lcApiFetch === 'function' ? lcApiFetch : fetch;
      const res = await fetchFn('/.netlify/functions/submit-feedback', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.ok) return '';
      const data = await res.json().catch(() => ({}));
      return data.error || 'unknown';
    } catch (_) {
      return 'network';
    }
  }

  // ── One question at the end of an exam ──
  const ASKED_KEY = 'lc_exam_feedback_sent';
  const sentExams = () => {
    try { return JSON.parse(localStorage.getItem(ASKED_KEY)) || []; } catch (_) { return []; }
  };
  let examRating = '';

  function examFeedbackHtml(examId, isDE) {
    const id = String(examId || '').replace(/[^\w:.-]/g, '').slice(0, 60);
    if (!id || sentExams().includes(id)) return '';
    examRating = '';
    const rate = (key, label) =>
      `<button type="button" class="btn-sm" aria-pressed="false" data-rate="${key}" onclick="pickExamRating('${key}')">${label}</button>`;
    return `<div class="card exam-fb" id="examFb" data-exam="${id}">
      <h4>${isDE ? 'Wie war diese Prüfung für Sie?' : 'How was this exam for you?'}</h4>
      <div class="exam-fb__rates">${rate('good', isDE ? '👍 Gut' : '👍 Good')}${rate('ok', isDE ? '😐 Geht so' : '😐 So-so')}${rate('bad', isDE ? '👎 Schlecht' : '👎 Bad')}</div>
      <div id="examFbMore" hidden>
        <textarea id="examFbText" maxlength="1800" aria-label="${isDE ? 'Ihr Kommentar' : 'Your comment'}" placeholder="${isDE ? 'Was hat nicht funktioniert oder was sollten wir verbessern? (optional)' : 'What did not work, or what should we improve? (optional)'}"></textarea>
        <p id="examFbError" class="auth-msg" role="alert"></p>
        <button type="button" class="btn-sm accent" id="examFbSend" onclick="sendExamFeedback()">${isDE ? 'Senden' : 'Send'}</button>
      </div>
    </div>`;
  }

  function pickExamRating(key) {
    examRating = key;
    document.querySelectorAll('#examFb [data-rate]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.rate === key)));
    document.getElementById('examFbMore').hidden = false;
  }

  async function sendExamFeedback() {
    const box = document.getElementById('examFb');
    if (!box || !examRating) return;
    const btn = document.getElementById('examFbSend');
    const id = box.dataset.exam;
    const text = document.getElementById('examFbText').value.trim();
    btn.disabled = true;
    const error = await postFeedback({ message: `[exam: ${examRating}] ${text || '(no comment)'}`, page: `results ${id}` });
    btn.disabled = false;
    if (error) {
      document.getElementById('examFbError').textContent = errorText(error);
      return;
    }
    try { localStorage.setItem(ASKED_KEY, JSON.stringify([...sentExams(), id].slice(-100))); } catch (_) { /* asks again next time */ }
    box.remove();
    if (typeof lcToast === 'function') lcToast('Thanks! We will read it.', 'success');
  }

  async function submitFeedbackForm() {
    const msgEl = document.getElementById('feedbackMessage');
    const emailEl = document.getElementById('feedbackEmail');
    const errEl = document.getElementById('feedbackError');
    const btn = document.getElementById('feedbackSubmitBtn');
    const message = msgEl ? msgEl.value.trim() : '';
    const email = emailEl ? emailEl.value.trim() : '';

    if (errEl) errEl.textContent = '';
    if (message.length < 5) {
      if (errEl) errEl.textContent = 'Please write at least a few words.';
      return;
    }

    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Sending…';
    }

    const error = await postFeedback({ message, email: email || undefined, page: currentPage() });
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Send feedback';
    }
    if (error) {
      if (errEl) errEl.textContent = errorText(error);
      return;
    }
    closeFeedbackModal();
    if (typeof lcToast === 'function') lcToast('Thanks! We will read it.', 'success');
  }

  window.examFeedbackHtml = examFeedbackHtml;
  window.pickExamRating = pickExamRating;
  window.sendExamFeedback = sendExamFeedback;
  window.openFeedbackModal = openFeedbackModal;
  window.closeFeedbackModal = closeFeedbackModal;
  window.submitFeedbackForm = submitFeedbackForm;
})();
