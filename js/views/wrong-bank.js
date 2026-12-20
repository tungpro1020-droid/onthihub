import * as db from '../db.js';
import { icon } from '../icons.js';
import { escapeHtml, renderRichText } from '../math.js';
import { getQuestionById, getSubjectById, getTopicById, refreshData, state, triggerRender } from '../store.js';
import { confirmDialog, showToast } from '../toast.js';
import { formatAnswerText, formatDateTimeVi, isWrongItemMastered } from '../utils.js';
import { startExamSession } from './exam.js';

let statusFilter = 'active'; // 'active' | 'mastered' | 'all'
let subjectFilter = 'all';
let searchText = '';
let expandedSolutions = new Set();
let editingNoteId = null;

export function renderWrongBankView() {
  const joined = state.wrongAnswers
    .map((w) => ({ ...w, question: getQuestionById(w.question_id) }))
    .filter((item) => Boolean(item.question));

  const activeTotal = joined.filter((x) => !isWrongItemMastered(x)).length;
  const masteredTotal = joined.filter((x) => isWrongItemMastered(x)).length;

  const filtered = joined.filter((item) => {
    const isM = isWrongItemMastered(item);
    if (statusFilter === 'active' && isM) return false;
    if (statusFilter === 'mastered' && !isM) return false;
    if (subjectFilter !== 'all' && item.question.subject_id !== subjectFilter) return false;
    if (searchText) {
      const q = searchText.toLowerCase();
      const hay = `${item.question.content} ${item.personal_note || ''} ${item.explanation || item.question.explanation || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const activeFiltered = filtered.filter((x) => !isWrongItemMastered(x));

  return `
    <div class="page-header">
      <div>
        <h1 class="page-title">Sổ tay câu sai</h1>
        <p class="page-subtitle">Tất cả câu trả lời sai hoặc bỏ qua đều được lưu tự động kèm ghi chú cá nhân và chế độ ôn lại ngay.</p>
      </div>
      <div class="flex gap-2 flex-wrap no-print">
        <button class="btn btn-secondary" id="print-wrong-btn" ${filtered.length === 0 ? 'disabled' : ''}>
          ${icon('print', 16)} In phiếu ôn
        </button>
        <button class="btn btn-primary" id="repractice-wrong-btn" ${(activeFiltered.length || activeTotal) === 0 ? 'disabled' : ''}>
          ${icon('refresh', 16)} Ôn lại câu sai (${activeFiltered.length || activeTotal})
        </button>
      </div>
    </div>

    <div class="flex items-center justify-between gap-3 flex-wrap mb-4 no-print">
      <div class="flex items-center gap-3 flex-wrap">
        <div class="tabs">
          <button class="tab-btn ${statusFilter === 'active' ? 'active' : ''}" data-wrong-status="active">Cần ôn (${activeTotal})</button>
          <button class="tab-btn ${statusFilter === 'mastered' ? 'active' : ''}" data-wrong-status="mastered">Đã vững (${masteredTotal})</button>
          <button class="tab-btn ${statusFilter === 'all' ? 'active' : ''}" data-wrong-status="all">Tất cả (${joined.length})</button>
        </div>
        <select class="select" id="wrong-subject-select" style="width:auto;min-width:155px;">
          <option value="all" ${subjectFilter === 'all' ? 'selected' : ''}>Tất cả môn</option>
          ${state.subjects.map((s) => `<option value="${escapeHtml(s.id)}" ${subjectFilter === s.id ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}
        </select>
      </div>

      <div style="position:relative;min-width:220px;flex:0 1 280px;">
        <input class="input" id="wrong-search-input" value="${escapeHtml(searchText)}" placeholder="Tìm nội dung câu hỏi, ghi chú..." style="padding-left:36px;" />
        <span style="position:absolute;left:11px;top:50%;transform:translateY(-50%);color:var(--text-subtle);pointer-events:none;">${icon('search', 16)}</span>
      </div>
    </div>

    ${filtered.length === 0 ? `
      <div class="card empty-state">
        <div class="empty-icon" style="background:var(--success-soft);color:var(--success);">${icon('checkCircle', 26)}</div>
        <p class="empty-title">${statusFilter === 'active' && activeTotal === 0 ? 'Tuyệt vời! Bạn không còn câu sai nào cần ôn' : 'Không tìm thấy câu hỏi phù hợp'}</p>
        <p class="empty-desc">Khi luyện đề và làm sai bất kỳ câu nào, hệ thống sẽ tự động gom lại tại đây để bạn dễ ôn tập.</p>
      </div>
    ` : `
      <div class="flex-col gap-3">
        ${filtered.map((item) => {
          const q = item.question;
          const sub = getSubjectById(q.subject_id);
          const topic = getTopicById(q.topic_id);
          const isOpen = expandedSolutions.has(q.id);
          const isEditingNote = editingNoteId === q.id;
          const isM = isWrongItemMastered(item);
          const ansRight = item.correct_answer ?? q.correct_answer;
          const explText = item.explanation ?? q.explanation;
          return `
            <div class="card wrong-card ${isM ? 'mastered' : ''}">
              <div class="flex items-center justify-between flex-wrap gap-2">
                <div class="flex items-center gap-2 flex-wrap">
                  ${sub ? `<span class="badge badge-neutral">${escapeHtml(sub.name)}</span>` : ''}
                  ${topic ? `<span class="badge badge-primary">${escapeHtml(topic.name)}</span>` : ''}
                  <span class="badge badge-danger">Sai ${item.wrong_count} lần</span>
                  ${item.verified_mastered
                    ? `<span class="badge badge-success" title="Đã làm đúng lại qua kiểm tra — được tính lên BXH Diệt câu sai">${icon('check', 12)} Đã kiểm chứng</span>`
                    : item.manual_mastered
                      ? `<span class="badge badge-neutral" title="Chỉ ẩn cá nhân — cần làm đúng lại sau 6 giờ để tính BXH">Tự đánh dấu</span>`
                      : ''}
                </div>
                <span class="text-xs text-muted">Cập nhật: ${formatDateTimeVi(item.last_wrong_at)}</span>
              </div>

              <div class="rich-text fw-600" style="font-size:15.5px;">${renderRichText(q.content)}</div>

              <div class="answer-compare">
                <div class="compare-box user-wrong">
                  <div class="text-xs fw-700 text-danger mb-1">Đáp án bạn đã chọn</div>
                  <div class="rich-text">${renderRichText(formatAnswerText(q, item.last_user_answer))}</div>
                </div>
                <div class="compare-box right-ans">
                  <div class="text-xs fw-700 text-success mb-1">Đáp án đúng</div>
                  <div class="rich-text fw-600">${renderRichText(formatAnswerText(q, ansRight))}</div>
                </div>
              </div>

              ${isOpen && explText ? `
                <div class="card-soft">
                  <div class="text-xs fw-700 text-primary mb-1">Lời giải chi tiết</div>
                  <div class="rich-text text-sm">${renderRichText(explText)}</div>
                </div>
              ` : ''}

              ${isEditingNote ? `
                <div class="flex-col gap-2 no-print">
                  <textarea class="textarea" id="note-editor-${escapeHtml(q.id)}" placeholder="Ghi chú lý do hay sai hoặc mẹo ghi nhớ nhanh..." style="min-height:76px;">${escapeHtml(item.personal_note || '')}</textarea>
                  <div class="flex gap-2">
                    <button class="btn btn-primary btn-sm" data-save-note="${escapeHtml(q.id)}">${icon('save', 14)} Lưu ghi chú</button>
                    <button class="btn btn-ghost btn-sm" data-cancel-note>Hủy</button>
                  </div>
                </div>
              ` : item.personal_note ? `
                <div class="card-soft" style="background:var(--warning-soft);border-color:var(--warning-border);">
                  <div class="flex items-center justify-between gap-2">
                    <div class="text-sm"><strong>Ghi chú của bạn:</strong> ${escapeHtml(item.personal_note)}</div>
                    <button class="btn-icon no-print" data-edit-note="${escapeHtml(q.id)}" title="Sửa ghi chú">${icon('edit', 15)}</button>
                  </div>
                </div>
              ` : ''}

              <div class="flex items-center justify-between flex-wrap gap-2 pt-2 no-print" style="border-top:1px solid var(--border);padding-top:10px;">
                <div class="flex gap-2 flex-wrap">
                  <button class="btn btn-secondary btn-sm" data-toggle-sol="${escapeHtml(q.id)}">
                    ${icon('lightbulb', 14)} ${isOpen ? 'Ẩn lời giải' : 'Xem lời giải'}
                  </button>
                  <button class="btn btn-ghost btn-sm" data-edit-note="${escapeHtml(q.id)}">
                    ${icon('edit', 14)} ${item.personal_note ? 'Sửa ghi chú' : 'Thêm ghi chú'}
                  </button>
                </div>
                <div class="flex gap-2 flex-wrap">
                  ${item.verified_mastered ? '' : `
                    <button class="btn ${item.manual_mastered ? 'btn-secondary' : 'btn-success'} btn-sm" data-toggle-mastered="${escapeHtml(q.id)}" data-cur-mastered="${item.manual_mastered ? '1' : '0'}" title="Chỉ ẩn/hiện cá nhân — BXH tính câu đã làm đúng lại sau 6 giờ">
                      ${icon('check', 14)} ${item.manual_mastered ? 'Bỏ ẩn cá nhân' : 'Ẩn đã thuộc'}
                    </button>
                  `}
                  <button class="btn-icon" data-del-wrong="${escapeHtml(q.id)}" title="Xóa khỏi sổ tay">${icon('trash', 16)}</button>
                </div>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `}
  `;
}

export function bindWrongBankEvents() {
  document.querySelectorAll('[data-wrong-status]').forEach((btn) => {
    btn.addEventListener('click', () => {
      statusFilter = btn.dataset.wrongStatus;
      triggerRender();
    });
  });
  document.getElementById('wrong-subject-select')?.addEventListener('change', (e) => {
    subjectFilter = e.target.value;
    triggerRender();
  });
  document.getElementById('wrong-search-input')?.addEventListener('input', (e) => {
    searchText = e.target.value;
    const pos = e.target.selectionStart;
    triggerRender();
    const inp = document.getElementById('wrong-search-input');
    if (inp) {
      inp.focus();
      inp.setSelectionRange(pos, pos);
    }
  });

  document.getElementById('print-wrong-btn')?.addEventListener('click', () => {
    state.wrongAnswers.forEach((w) => expandedSolutions.add(w.question_id));
    triggerRender();
    setTimeout(() => window.print(), 150);
  });

  document.getElementById('repractice-wrong-btn')?.addEventListener('click', () => {
    const candidates = state.wrongAnswers
      .filter((w) => !isWrongItemMastered(w) && (subjectFilter === 'all' || getQuestionById(w.question_id)?.subject_id === subjectFilter))
      .map((w) => getQuestionById(w.question_id))
      .filter(Boolean);
    const fallbackAll = candidates.length
      ? candidates
      : state.wrongAnswers.filter((w) => !isWrongItemMastered(w)).map((w) => getQuestionById(w.question_id)).filter(Boolean);
    if (!fallbackAll.length) return;
    startExamSession({
      mode: 'wrong_review',
      exam_id: null,
      subject_id: subjectFilter === 'all' ? null : subjectFilter,
      title: `Ôn tập lại ${fallbackAll.length} câu từng làm sai`,
      questions: fallbackAll,
      durationSeconds: 0,
      instantFeedback: false,
    });
  });

  document.querySelectorAll('[data-toggle-sol]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.toggleSol;
      if (expandedSolutions.has(id)) expandedSolutions.delete(id);
      else expandedSolutions.add(id);
      triggerRender();
    });
  });

  document.querySelectorAll('[data-edit-note]').forEach((btn) => {
    btn.addEventListener('click', () => {
      editingNoteId = btn.dataset.editNote;
      triggerRender();
    });
  });
  document.querySelector('[data-cancel-note]')?.addEventListener('click', () => {
    editingNoteId = null;
    triggerRender();
  });
  document.querySelectorAll('[data-save-note]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const qid = btn.dataset.saveNote;
      const val = document.getElementById(`note-editor-${qid}`)?.value || '';
      await db.updateWrongAnswer(state.user, qid, { personal_note: val });
      await refreshData();
      editingNoteId = null;
      showToast('Đã lưu ghi chú cá nhân.', 'success');
      triggerRender();
    });
  });

  document.querySelectorAll('[data-toggle-mastered]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const qid = btn.dataset.toggleMastered;
      const cur = btn.dataset.curMastered === '1';
      await db.updateWrongAnswer(state.user, qid, { manual_mastered: !cur });
      await refreshData();
      showToast(!cur ? 'Đã ẩn tạm câu này (BXH chỉ tính khi làm đúng lại sau 6 giờ).' : 'Đã đưa lại vào danh sách cần ôn.', 'info');
      triggerRender();
    });
  });

  document.querySelectorAll('[data-del-wrong]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: 'Xóa khỏi sổ tay câu sai',
        message: 'Bạn chắc chắn muốn xóa câu này khỏi danh sách câu sai?',
        confirmText: 'Xóa',
        danger: true,
      });
      if (!ok) return;
      await db.removeWrongAnswer(state.user, btn.dataset.delWrong);
      await refreshData();
      showToast('Đã xóa câu hỏi khỏi sổ tay.', 'info');
      triggerRender();
    });
  });
}
