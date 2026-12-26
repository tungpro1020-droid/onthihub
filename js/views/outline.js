/**
 * Exam Outline View (`#/outline/<exam_id>`)
 * Features:
 * - Shareable deep link button (`Chia sẻ`)
 * - 3 tabs: Câu hỏi (with `Che đáp án` toggle + anti-cheat warning), Tóm tắt trọng tâm, Ghi chú riêng (auto-saved)
 * - Clean PDF export via @media print: blank exam PDF & answer-key PDF
 */
import { groupQuestionsBySection, openExamLauncherModal } from '../components/exam-launcher.js';
import * as db from '../db.js';
import { icon } from '../icons.js';
import { escapeHtml, renderRichMarkdown, renderRichText } from '../math.js';
import { getSubjectById, navigate, state, triggerRender } from '../store.js';
import { confirmDialog, showToast } from '../toast.js';
import {
  buildDeepLinkUrl,
  copyTextToClipboard,
  difficultyLabel,
  examTermInfo,
  formatAnswerText,
  getTf4Parts,
} from '../utils.js';
import { startExamSession } from './exam.js';

let loadedExamId = '';
let outlineData = null;
let loading = false;
let errorMsg = '';
let activeTab = 'questions'; // 'questions' | 'summary' | 'notes'
let showAnswers = false;
let noteDraft = '';
let noteSaveState = ''; // '' | 'saving' | 'saved' | 'error'
let noteSaveTimer = null;

async function ensureOutlineLoaded(examId, forceAnswers = null) {
  if (!examId) return;
  const wantAns = forceAnswers !== null ? Boolean(forceAnswers) : (loadedExamId === examId ? showAnswers : false);
  if (loadedExamId === examId && outlineData && forceAnswers === null && !errorMsg) return;

  loading = true;
  errorMsg = '';
  loadedExamId = examId;
  showAnswers = wantAns;
  triggerRender();

  try {
    const res = await db.getExamOutline(examId, wantAns);
    outlineData = res;
    noteDraft = String(res?.note || '');
    showAnswers = Boolean(res?.answers_included);
  } catch (err) {
    errorMsg = err?.message || 'Không thể tải đề cương.';
    outlineData = null;
  } finally {
    loading = false;
    triggerRender();
  }
}

function renderQuestionBlock(q, num) {
  const letters = ['A', 'B', 'C', 'D'];
  const ansVisible = Boolean(showAnswers && outlineData?.answers_included);
  const answerBlock = (() => {
    if (!ansVisible) return '';
    const hasModel = q.correct_answer !== null && q.correct_answer !== undefined && String(q.correct_answer).trim() !== '';
    const rubric = Array.isArray(q.essay_rubric) ? q.essay_rubric : [];
    return `
      <div class="outline-answer-box">
        ${hasModel ? `
          <div class="text-xs fw-700" style="color:var(--success-text);margin-bottom:4px;">
            ${icon('checkCircle', 13)} ${q.type === 'essay' ? 'Đáp án tham khảo:' : 'Đáp án đúng:'}
          </div>
          <div class="text-sm fw-600">${renderRichText(formatAnswerText(q, q.correct_answer))}</div>
        ` : ''}
        ${rubric.length ? `
          <div class="mt-2">
            <div class="text-xs fw-700 text-muted mb-1">Barem chấm theo ý (${rubric.length} tiêu chí):</div>
            <ul class="outline-rubric-list">
              ${rubric.map((c) => `
                <li>
                  <strong>${escapeHtml(c.label || '')}</strong>
                  ${Number(c.weight || 1) !== 1 ? `<span class="text-xs text-muted">(×${c.weight})</span>` : ''}
                  ${Array.isArray(c.keywords) && c.keywords.length ? `<span class="text-xs text-muted"> — Từ khóa: ${escapeHtml(c.keywords.join(', '))}</span>` : ''}
                </li>
              `).join('')}
            </ul>
          </div>
        ` : ''}
        ${q.explanation ? `
          <div class="text-sm text-secondary mt-2" style="border-top:1px dashed var(--border);padding-top:6px;">
            <strong>Giải thích:</strong> ${renderRichText(q.explanation)}
          </div>
        ` : ''}
        ${q.audio_script ? `
          <div class="text-xs text-secondary mt-2" style="border-top:1px dashed var(--border);padding-top:6px;">
            <strong>Transcript Listening:</strong><br/>
            ${escapeHtml(q.audio_script).replace(/\r?\n/g, '<br/>')}
          </div>
        ` : ''}
      </div>
    `;
  })();

  let bodyHtml = '';
  if (q.type === 'mcq') {
    const correctIdx = ansVisible ? Number(q.correct_answer) : -1;
    bodyHtml = `
      <div class="outline-options-grid">
        ${(q.options || []).map((opt, idx) => `
          <div class="outline-opt ${ansVisible && idx === correctIdx ? 'is-correct' : ''}">
            <span class="outline-opt-key">${letters[idx] || idx + 1}.</span>
            <span>${renderRichText(opt)}</span>
            ${ansVisible && idx === correctIdx ? `<span class="outline-ans-mark badge badge-success" style="margin-left:auto;">Đúng</span>` : ''}
          </div>
        `).join('')}
      </div>
    `;
  } else if (q.type === 'tf4') {
    const expected = ansVisible ? getTf4Parts(q.correct_answer) : ['', '', '', ''];
    bodyHtml = `
      <div class="flex-col gap-1 mt-2">
        ${(q.options || []).slice(0, 4).map((opt, idx) => `
          <div class="outline-tf-row">
            <span class="fw-700">${['a', 'b', 'c', 'd'][idx]})</span>
            <span style="flex:1;">${renderRichText(opt)}</span>
            ${ansVisible ? `<span class="outline-ans-mark badge ${expected[idx] === 'T' ? 'badge-success' : 'badge-danger'}">${expected[idx] === 'T' ? 'Đúng' : 'Sai'}</span>` : '<span class="text-xs text-muted">[Đ / S]</span>'}
          </div>
        `).join('')}
      </div>
    `;
  } else if (q.type === 'tf') {
    bodyHtml = `<div class="text-xs text-muted mt-1">Chọn: <strong>Đúng</strong> hoặc <strong>Sai</strong></div>`;
  } else if (q.type === 'writing' || q.type === 'essay') {
    const rubricHints = Array.isArray(q.essay_rubric) && q.essay_rubric.length && !ansVisible
      ? `<div class="text-xs text-muted mt-1">Gợi ý các ý chính: ${q.essay_rubric.map((r) => escapeHtml(r.label)).join(' • ')}</div>`
      : '';
    bodyHtml = `
      ${rubricHints}
      <div class="outline-write-lines" aria-hidden="true">
        <div></div><div></div>${q.type === 'essay' ? '<div></div><div></div>' : ''}
      </div>
    `;
  } else {
    bodyHtml = `<div class="outline-write-lines short" aria-hidden="true"><div></div></div>`;
  }

  return `
    <article class="outline-q-card">
      <div class="outline-q-head">
        <span class="badge badge-neutral">Câu ${num}</span>
        <span class="badge ${difficultyLabel(q.difficulty).cls}">${difficultyLabel(q.difficulty).label}</span>
        ${(q.audio_url || q.audio_group) ? `<span class="badge badge-info">${icon('headphones', 12)} Listening</span>` : ''}
        ${q.type === 'essay' ? `<span class="badge badge-primary">Tự luận</span>` : ''}
      </div>
      <div class="outline-q-content">${renderRichText(q.content)}</div>
      ${bodyHtml}
      ${answerBlock}
    </article>
  `;
}

export function renderOutlineView() {
  const examId = state.routeParam;
  if (!examId) {
    return `
      <div class="card empty-state">
        <div class="empty-icon">${icon('fileText', 24)}</div>
        <p class="empty-title">Chưa chọn đề thi</p>
        <p class="empty-desc">Hãy chọn một đề từ Hệ thống đề thi để xem đề cương.</p>
        <button class="btn btn-primary btn-sm mt-2" id="ol-back-btn">Về Hệ thống đề thi</button>
      </div>
    `;
  }

  if (loadedExamId !== examId && !loading) {
    outlineData = null;
    errorMsg = '';
    setTimeout(() => ensureOutlineLoaded(examId, false), 0);
    loading = true;
  }

  if (loading && (!outlineData || outlineData.exam?.id !== examId)) {
    return `<div class="card empty-state"><p class="empty-title">Đang tải đề cương...</p></div>`;
  }

  if (errorMsg || !outlineData?.exam) {
    return `
      <div class="card empty-state">
        <div class="empty-icon">${icon('alert', 24)}</div>
        <p class="empty-title">Không mở được đề cương</p>
        <p class="empty-desc">${escapeHtml(errorMsg || 'Đề thi không tồn tại hoặc chưa công khai.')}</p>
        <button class="btn btn-secondary btn-sm mt-2" id="ol-back-btn">Quay lại Hệ thống đề thi</button>
      </div>
    `;
  }

  const exam = outlineData.exam;
  const qs = outlineData.questions || [];
  const sub = getSubjectById(exam.subject_id);
  const term = examTermInfo(exam.exam_term || 'OTHER');
  const sections = groupQuestionsBySection(qs);
  const isAdmin = state.user?.role === 'admin';
  const summaryHtml = exam.summary_md ? renderRichMarkdown(exam.summary_md) : '';

  let globalNum = 0;

  return `
    <!-- Print-only formal header -->
    <div class="outline-print-header" style="display:none;">
      <div style="font-size:12px;color:#475569;text-transform:uppercase;letter-spacing:0.06em;">ÔnThiHub • ${escapeHtml(exam.school || exam.school_short || 'Đề ôn tập')}</div>
      <h1 style="font-size:20px;margin:4px 0 6px;color:#0f172a;">${escapeHtml(exam.title)}</h1>
      <div style="font-size:12.5px;color:#334155;">
        Môn: ${escapeHtml(sub?.name || '')} • ${escapeHtml(exam.grade_level || '')} • ${term.fullLabel} • Thời gian: ${exam.duration_minutes} phút • ${qs.length} câu hỏi
      </div>
    </div>

    <div class="page-header no-print">
      <div style="min-width:0;flex:1;">
        <button class="btn btn-ghost btn-sm mb-2" id="ol-back-btn" style="padding-left:0;">
          ${icon('arrowLeft', 15)} Quay lại kho đề
        </button>
        <div class="flex items-center gap-2 flex-wrap mb-1">
          <span class="exam-subject-chip" style="background:${escapeHtml(sub?.color || '#4F46E5')}1A;color:${escapeHtml(sub?.color || '#4F46E5')};">
            ${icon(sub?.icon || 'book', 13)} ${escapeHtml(sub?.name || 'Đa môn')}
          </span>
          <span class="badge ${term.cls}">${term.label}</span>
          ${exam.grade_level ? `<span class="badge badge-neutral">${escapeHtml(exam.grade_level)}</span>` : ''}
          ${(exam.school_short || exam.school) ? `<span class="school-tag">${icon('landmark', 11)} ${escapeHtml(exam.school_short || exam.school)}</span>` : ''}
          <span class="badge ${difficultyLabel(exam.difficulty).cls}">${difficultyLabel(exam.difficulty).label}</span>
        </div>
        <h1 class="page-title">${escapeHtml(exam.title)}</h1>
        ${exam.description ? `<p class="page-subtitle" style="white-space:pre-line;">${escapeHtml(exam.description)}</p>` : ''}
      </div>

      <div class="flex gap-2 flex-wrap items-center">
        <button class="btn btn-secondary btn-sm" id="ol-share-btn" title="Sao chép liên kết chia sẻ đề này">
          ${icon('share', 15)} Chia sẻ
        </button>
        <button class="btn btn-secondary btn-sm" id="ol-launcher-btn" ${qs.length === 0 ? 'disabled' : ''}>
          ${icon('sliders', 15)} Chọn phần
        </button>
        <button class="btn btn-primary btn-sm" id="ol-start-btn" ${qs.length === 0 ? 'disabled' : ''}>
          ${icon('play', 15)} Bắt đầu thi
        </button>
      </div>
    </div>

    <div class="card mb-4 no-print" style="padding:12px 16px;">
      <div class="flex items-center justify-between gap-3 flex-wrap">
        <div class="tabs">
          <button class="tab-btn ${activeTab === 'questions' ? 'active' : ''}" data-ol-tab="questions">
            ${icon('fileText', 15)} Câu hỏi (${qs.length})
          </button>
          <button class="tab-btn ${activeTab === 'summary' ? 'active' : ''}" data-ol-tab="summary">
            ${icon('sparkles', 15)} Tóm tắt trọng tâm
          </button>
          <button class="tab-btn ${activeTab === 'notes' ? 'active' : ''}" data-ol-tab="notes">
            ${icon('note', 15)} Ghi chú riêng
          </button>
        </div>

        <div class="flex items-center gap-2 flex-wrap">
          <button class="btn ${showAnswers ? 'btn-soft' : 'btn-secondary'} btn-sm" id="ol-toggle-ans-btn" ${loading ? 'disabled' : ''}>
            ${icon(showAnswers ? 'eyeOff' : 'eye', 15)}
            ${showAnswers ? 'Che đáp án' : 'Hiện đáp án'}
          </button>
          <button class="btn btn-secondary btn-sm" id="ol-print-blank-btn" ${qs.length === 0 ? 'disabled' : ''}>
            ${icon('print', 15)} Xuất PDF đề trắng
          </button>
          <button class="btn btn-secondary btn-sm" id="ol-print-ans-btn" ${qs.length === 0 ? 'disabled' : ''}>
            ${icon('download', 15)} PDF có đáp án
          </button>
        </div>
      </div>
    </div>

    ${activeTab === 'questions' ? `
      ${qs.length === 0 ? `
        <div class="card empty-state">
          <p class="empty-title">Đề thi này chưa có câu hỏi nào</p>
        </div>
      ` : `
        <div class="flex-col gap-4">
          ${sections.map((sec) => `
            <section class="flex-col gap-3">
              <div class="outline-section-title">
                ${icon(sec.ic, 16)}
                <span>${escapeHtml(sec.label)}</span>
                <span class="badge badge-neutral" style="margin-left:auto;">${sec.items.length} câu</span>
              </div>
              ${sec.items.map((q) => {
                globalNum += 1;
                return renderQuestionBlock(q, globalNum);
              }).join('')}
            </section>
          `).join('')}
        </div>
      `}
    ` : activeTab === 'summary' ? `
      <div class="card outline-summary-card">
        ${summaryHtml ? `
          <div class="md-body">${summaryHtml}</div>
        ` : `
          <div class="empty-state" style="padding:36px 16px;">
            <div class="empty-icon">${icon('sparkles', 24)}</div>
            <p class="empty-title">Chưa có bản tóm tắt trọng tâm cho đề này</p>
            <p class="empty-desc">
              ${isAdmin
                ? 'Bạn có thể thêm nội dung tóm tắt Markdown + LaTeX trong Trang Admin → Sửa đề thi.'
                : 'Giáo viên / Admin sẽ cập nhật phần tổng hợp kiến thức trọng tâm cho đề thi này sau.'}
            </p>
            ${isAdmin ? `<button class="btn btn-primary btn-sm mt-2" id="ol-admin-edit-btn">Mở Trang Admin</button>` : ''}
          </div>
        `}
      </div>
    ` : `
      <div class="card">
        <div class="flex items-center justify-between gap-2 mb-2">
          <div>
            <div class="fw-700">Ghi chú ôn tập cá nhân</div>
            <div class="text-xs text-muted">Chỉ mình bạn nhìn thấy ghi chú này. Tự động lưu theo từng đề thi.</div>
          </div>
          <span class="badge ${noteSaveState === 'error' ? 'badge-danger' : noteSaveState === 'saving' ? 'badge-warning' : 'badge-success'}" id="ol-note-status">
            ${noteSaveState === 'saving' ? 'Đang lưu...' : noteSaveState === 'error' ? 'Lỗi lưu' : noteSaveState === 'saved' ? 'Đã lưu tự động' : 'Sẵn sàng'}
          </span>
        </div>
        <textarea
          id="ol-note-textarea"
          class="textarea"
          rows="10"
          maxlength="10000"
          placeholder="Ghi lại công thức hay nhầm, mẹo làm nhanh, hoặc câu cần hỏi thầy cô..."
        >${escapeHtml(noteDraft)}</textarea>
      </div>
    `}
  `;
}

async function confirmRevealIfNeeded() {
  if (state.user?.role === 'admin') return true;
  return await confirmDialog({
    title: 'Hiện đáp án đề cương?',
    message: 'Để đảm bảo công bằng BXH, khi xem hoặc xuất PDF có đáp án, đề này sẽ tạm khóa tính Elo & XP thi thật trong 24 giờ.',
    confirmText: 'Vẫn hiện đáp án',
    cancelText: 'Giữ chế độ che',
  });
}

function triggerPrint(blankMode) {
  document.body.classList.toggle('print-blank-mode', Boolean(blankMode));
  const cleanup = () => {
    document.body.classList.remove('print-blank-mode');
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  setTimeout(() => window.print(), 120);
}

export function bindOutlineEvents() {
  const examId = state.routeParam;
  const exam = outlineData?.exam;

  document.getElementById('ol-back-btn')?.addEventListener('click', () => navigate('exam-system'));
  document.getElementById('ol-admin-edit-btn')?.addEventListener('click', () => navigate('admin'));

  document.getElementById('ol-share-btn')?.addEventListener('click', async () => {
    const url = buildDeepLinkUrl(`outline/${encodeURIComponent(examId)}`);
    const ok = await copyTextToClipboard(url);
    showToast(ok ? 'Đã sao chép liên kết chia sẻ đề thi!' : url, ok ? 'success' : 'info');
  });

  document.getElementById('ol-launcher-btn')?.addEventListener('click', () => {
    if (exam) openExamLauncherModal(exam);
  });

  document.getElementById('ol-start-btn')?.addEventListener('click', () => {
    if (!exam) return;
    const qs = state.questions
      .filter((q) => q.exam_id === exam.id)
      .sort((a, b) => (a.question_order || 0) - (b.question_order || 0));
    if (!qs.length) return;
    startExamSession({
      mode: 'exam',
      exam_id: exam.id,
      subject_id: exam.subject_id,
      title: exam.title,
      questions: qs,
      durationSeconds: exam.duration_minutes * 60,
      instantFeedback: false,
    });
  });

  document.querySelectorAll('[data-ol-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeTab = btn.dataset.olTab;
      triggerRender();
    });
  });

  document.getElementById('ol-toggle-ans-btn')?.addEventListener('click', async () => {
    if (showAnswers) {
      showAnswers = false;
      triggerRender();
      return;
    }
    if (outlineData?.answers_included) {
      showAnswers = true;
      triggerRender();
      return;
    }
    const ok = await confirmRevealIfNeeded();
    if (!ok) return;
    activeTab = 'questions';
    await ensureOutlineLoaded(examId, true);
  });

  document.getElementById('ol-print-blank-btn')?.addEventListener('click', () => {
    activeTab = 'questions';
    triggerRender();
    triggerPrint(true);
  });

  document.getElementById('ol-print-ans-btn')?.addEventListener('click', async () => {
    if (!outlineData?.answers_included) {
      const ok = await confirmRevealIfNeeded();
      if (!ok) return;
      activeTab = 'questions';
      await ensureOutlineLoaded(examId, true);
    } else if (!showAnswers) {
      showAnswers = true;
      activeTab = 'questions';
      triggerRender();
    } else {
      activeTab = 'questions';
      triggerRender();
    }
    triggerPrint(false);
  });

  const ta = document.getElementById('ol-note-textarea');
  if (ta) {
    ta.addEventListener('input', (e) => {
      noteDraft = e.target.value;
      noteSaveState = 'saving';
      const st = document.getElementById('ol-note-status');
      if (st) {
        st.textContent = 'Đang lưu...';
        st.className = 'badge badge-warning';
      }
      clearTimeout(noteSaveTimer);
      noteSaveTimer = setTimeout(async () => {
        try {
          await db.saveExamNote(state.user, examId, noteDraft);
          noteSaveState = 'saved';
          const st2 = document.getElementById('ol-note-status');
          if (st2) {
            st2.textContent = 'Đã lưu tự động';
            st2.className = 'badge badge-success';
          }
        } catch {
          noteSaveState = 'error';
          const st2 = document.getElementById('ol-note-status');
          if (st2) {
            st2.textContent = 'Lỗi lưu';
            st2.className = 'badge badge-danger';
          }
        }
      }, 650);
    });
  }
}
