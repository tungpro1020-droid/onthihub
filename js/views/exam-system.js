import { icon } from '../icons.js';
import { escapeHtml } from '../math.js';
import { getSubjectById, navigate, state, triggerRender } from '../store.js';
import { showToast } from '../toast.js';
import {
  difficultyLabel,
  EXAM_TERMS,
  examTermInfo,
  keywordMatchesQuery,
  matchesKeywordSearch,
} from '../utils.js';
import { startExamSession } from './exam.js';

const GRADE_ORDER = ['Lớp 12', 'Lớp 11', 'Lớp 10', 'Lớp 9'];

let gradeFilter = 'all';
let termFilter = 'all';
let subjectFilter = 'all';
let searchText = '';

function formatMultiline(raw) {
  return escapeHtml(raw || '').replace(/\r?\n/g, '<br>');
}

function renderKeywordChips(keywords, activeQuery) {
  const list = Array.isArray(keywords) ? keywords.filter(Boolean) : [];
  if (!list.length) return '';
  return `
    <div class="keyword-list" aria-label="Từ khóa tìm kiếm">
      ${list.map((kw) => {
        const isActive = keywordMatchesQuery(kw, activeQuery);
        return `<button type="button" class="keyword-chip ${isActive ? 'active' : ''}" data-es-kw="${escapeHtml(kw)}" title="Tìm theo từ khóa: ${escapeHtml(kw)}">#${escapeHtml(kw)}</button>`;
      }).join('')}
    </div>
  `;
}

function getAllGrades(exams) {
  const found = new Set(GRADE_ORDER);
  for (const e of exams) {
    if (e.grade_level && e.grade_level.trim()) found.add(e.grade_level.trim());
  }
  return Array.from(found).sort((a, b) => {
    const ia = GRADE_ORDER.indexOf(a);
    const ib = GRADE_ORDER.indexOf(b);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return a.localeCompare(b, 'vi');
  });
}

export function renderExamSystemView() {
  const allExams = state.exams.filter((e) => e.is_published !== false || state.user?.role === 'admin');
  const grades = getAllGrades(allExams);

  const filtered = allExams.filter((exam) => {
    const g = (exam.grade_level || 'Khác').trim();
    const t = exam.exam_term || 'OTHER';
    if (gradeFilter !== 'all' && g !== gradeFilter) return false;
    if (termFilter !== 'all' && t !== termFilter) return false;
    if (subjectFilter !== 'all' && exam.subject_id !== subjectFilter) return false;
    if (searchText.trim()) {
      const sub = getSubjectById(exam.subject_id);
      const term = examTermInfo(t);
      const ok = matchesKeywordSearch(searchText, [
        exam.title,
        exam.description,
        sub?.name,
        g,
        exam.year ? String(exam.year) : '',
        term.label,
        term.fullLabel,
        exam.keywords || [],
      ]);
      if (!ok) return false;
    }
    return true;
  });

  // Group by grade -> term order (GHK1, CK1, GHK2, CK2, OTHER)
  const gradeBuckets = [];
  const gradeKeys = getAllGrades(filtered);
  for (const g of gradeKeys) {
    const inGrade = filtered.filter((e) => (e.grade_level || 'Khác').trim() === g);
    if (!inGrade.length) continue;
    const termGroups = [];
    for (const termDef of EXAM_TERMS) {
      const items = inGrade.filter((e) => (e.exam_term || 'OTHER') === termDef.id);
      if (items.length) termGroups.push({ termDef, items });
    }
    gradeBuckets.push({ grade: g, total: inGrade.length, termGroups });
  }

  return `
    <div class="page-header">
      <div>
        <h1 class="page-title">Hệ thống đề thi</h1>
        <p class="page-subtitle">Kho đề kiểm tra phân loại theo từng khối lớp, kỳ thi (GHK I, CKI, GHK II, CKII) và từ khóa tìm kiếm nhanh.</p>
      </div>
      <div class="flex gap-2 items-center flex-wrap">
        <span class="badge badge-primary">${filtered.length}/${allExams.length} đề thi</span>
        ${state.user?.role === 'admin' ? `
          <button class="btn btn-primary btn-sm" id="es-goto-admin-btn">
            ${icon('plus', 15)} Đăng đề thi mới
          </button>
        ` : ''}
      </div>
    </div>

    <!-- Filter Bar -->
    <div class="card mb-4" style="padding:16px 18px;">
      <div class="flex-col gap-3">
        <div>
          <div class="text-xs fw-700 text-muted mb-2" style="text-transform:uppercase;letter-spacing:0.06em;">Khối lớp</div>
          <div class="filter-pills">
            <button class="filter-pill ${gradeFilter === 'all' ? 'active' : ''}" data-es-grade="all">Tất cả khối</button>
            ${grades.map((g) => `
              <button class="filter-pill ${gradeFilter === g ? 'active' : ''}" data-es-grade="${escapeHtml(g)}">${escapeHtml(g)}</button>
            `).join('')}
          </div>
        </div>

        <div class="flex items-end justify-between flex-wrap gap-3">
          <div>
            <div class="text-xs fw-700 text-muted mb-2" style="text-transform:uppercase;letter-spacing:0.06em;">Kỳ thi</div>
            <div class="filter-pills">
              <button class="filter-pill ${termFilter === 'all' ? 'active' : ''}" data-es-term="all">Tất cả kỳ</button>
              ${EXAM_TERMS.map((t) => `
                <button class="filter-pill ${termFilter === t.id ? 'active' : ''}" data-es-term="${t.id}">${t.label}</button>
              `).join('')}
            </div>
          </div>

          <div class="flex items-center gap-2 flex-wrap">
            <select class="select" id="es-subject-select" style="width:auto;min-width:165px;">
              <option value="all" ${subjectFilter === 'all' ? 'selected' : ''}>Tất cả 9 môn</option>
              ${state.subjects.map((s) => `<option value="${escapeHtml(s.id)}" ${subjectFilter === s.id ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}
            </select>
            <div class="search-box" style="min-width:250px;">
              <span class="search-icon">${icon('search', 15)}</span>
              <input class="input" id="es-search-input" value="${escapeHtml(searchText)}" placeholder="Tìm tên đề, trường, từ khóa..." />
              ${searchText ? `<button type="button" class="search-clear-btn" id="es-search-clear" title="Xóa tìm kiếm" aria-label="Xóa tìm kiếm">&times;</button>` : ''}
            </div>
          </div>
        </div>
      </div>
    </div>

    ${gradeBuckets.length === 0 ? `
      <div class="card empty-state">
        <div class="empty-icon">${icon('layers', 26)}</div>
        <p class="empty-title">Chưa có đề thi nào trong mục này</p>
        <p class="empty-desc">
          ${state.user?.role === 'admin'
            ? 'Hãy đăng đề mới qua Trang Admin (hoặc gửi file đề cho trợ lý với skill them-de-onthihub) và chọn Khối lớp + Kỳ thi + Từ khóa tìm kiếm.'
            : 'Thử đổi từ khóa, khối lớp, kỳ thi hoặc môn học để tìm đề khác nhé.'}
        </p>
        ${(gradeFilter !== 'all' || termFilter !== 'all' || subjectFilter !== 'all' || searchText) ? `
          <button class="btn btn-secondary btn-sm mt-2" id="es-reset-filters-btn">Xóa bộ lọc</button>
        ` : ''}
      </div>
    ` : `
      <div class="flex-col gap-4">
        ${gradeBuckets.map((bucket) => `
          <section class="flex-col gap-3">
            <div class="flex items-center justify-between gap-2" style="padding:8px 4px;border-bottom:2px solid var(--border);">
              <div class="flex items-center gap-2">
                <span class="kpi-icon" style="width:34px;height:34px;background:var(--primary-soft);color:var(--primary);">${icon('grad', 18)}</span>
                <h2 class="page-title" style="font-size:20px;">${escapeHtml(bucket.grade)}</h2>
              </div>
              <span class="badge badge-neutral">${bucket.total} đề thi</span>
            </div>

            ${bucket.termGroups.map(({ termDef, items }) => `
              <div class="flex-col gap-2">
                <div class="flex items-center gap-2 mt-2">
                  <span class="badge ${termDef.cls}" style="font-size:12px;padding:4px 11px;">${termDef.label}</span>
                  <span class="fw-700 text-sm text-secondary">${termDef.fullLabel}</span>
                  <span class="text-xs text-muted">(${items.length} đề)</span>
                </div>

                <div class="grid grid-3">
                  ${items.map((exam) => {
                    const sub = getSubjectById(exam.subject_id);
                    const qCount = state.questions.filter((q) => q.exam_id === exam.id).length;
                    const diff = difficultyLabel(exam.difficulty);
                    const myAttempts = state.attempts.filter((a) => a.exam_id === exam.id);
                    const bestScore = myAttempts.length ? Math.max(...myAttempts.map((a) => Number(a.score || 0))) : null;
                    return `
                      <div class="card card-hover exam-card">
                        <div class="exam-card-top">
                          <span class="exam-subject-chip" style="background:${escapeHtml(sub?.color || '#4F46E5')}1A;color:${escapeHtml(sub?.color || '#4F46E5')};">
                            ${icon(sub?.icon || 'book', 13)}
                            ${escapeHtml(sub?.name || 'Đa môn')}
                          </span>
                          <div class="flex items-center gap-1">
                            <span class="badge ${diff.cls}">${diff.label}</span>
                            ${exam.is_published === false ? `<span class="badge badge-warning">Nháp</span>` : ''}
                          </div>
                        </div>

                        <div>
                          <h3 class="exam-card-title">${escapeHtml(exam.title)}</h3>
                          <p class="exam-card-desc mt-2" style="line-height:1.55;">${formatMultiline(exam.description || 'Đề thi kèm đáp án và lời giải chi tiết.')}</p>
                        </div>

                        ${renderKeywordChips(exam.keywords, searchText)}

                        <div class="exam-meta">
                          <span>${icon('fileText', 14)} ${qCount} câu</span>
                          <span>${icon('clock', 14)} ${exam.duration_minutes} phút</span>
                          ${exam.year ? `<span>${exam.year}</span>` : ''}
                          ${bestScore !== null ? `<span class="badge badge-success">Cao nhất: ${bestScore.toFixed(1)}</span>` : ''}
                        </div>

                        <div class="flex gap-2 mt-2">
                          <button class="btn btn-primary w-full" data-es-start="${escapeHtml(exam.id)}" ${qCount === 0 ? 'disabled' : ''}>
                            ${icon('play', 15)} ${myAttempts.length ? 'Làm lại đề' : 'Làm nguyên đề'}
                          </button>
                          <button class="btn btn-secondary" title="Luyện tập xem giải ngay" data-es-practice="${escapeHtml(exam.id)}" ${qCount === 0 ? 'disabled' : ''}>
                            ${icon('lightbulb', 16)}
                          </button>
                        </div>
                      </div>
                    `;
                  }).join('')}
                </div>
              </div>
            `).join('')}
          </section>
        `).join('')}
      </div>
    `}
  `;
}

export function bindExamSystemEvents() {
  document.getElementById('es-goto-admin-btn')?.addEventListener('click', () => navigate('admin'));

  document.querySelectorAll('[data-es-grade]').forEach((btn) => {
    btn.addEventListener('click', () => {
      gradeFilter = btn.dataset.esGrade;
      triggerRender();
    });
  });

  document.querySelectorAll('[data-es-term]').forEach((btn) => {
    btn.addEventListener('click', () => {
      termFilter = btn.dataset.esTerm;
      triggerRender();
    });
  });

  document.getElementById('es-subject-select')?.addEventListener('change', (e) => {
    subjectFilter = e.target.value;
    triggerRender();
  });

  document.getElementById('es-search-input')?.addEventListener('input', (e) => {
    searchText = e.target.value;
    const pos = e.target.selectionStart;
    triggerRender();
    const inp = document.getElementById('es-search-input');
    if (inp) {
      inp.focus();
      if (typeof pos === 'number') inp.setSelectionRange(pos, pos);
    }
  });

  document.getElementById('es-search-clear')?.addEventListener('click', () => {
    searchText = '';
    triggerRender();
    document.getElementById('es-search-input')?.focus();
  });

  document.querySelectorAll('[data-es-kw]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const kw = btn.dataset.esKw || '';
      searchText = searchText.trim().toLowerCase() === kw.toLowerCase() ? '' : kw;
      triggerRender();
    });
  });

  document.getElementById('es-reset-filters-btn')?.addEventListener('click', () => {
    gradeFilter = 'all';
    termFilter = 'all';
    subjectFilter = 'all';
    searchText = '';
    triggerRender();
  });

  const launchExam = (examId, instantFeedback) => {
    const exam = state.exams.find((e) => e.id === examId);
    if (!exam) return;
    const qs = state.questions
      .filter((q) => q.exam_id === exam.id)
      .sort((a, b) => (a.question_order || 0) - (b.question_order || 0));
    if (!qs.length) {
      showToast('Đề thi này chưa có câu hỏi nào.', 'warning');
      return;
    }
    startExamSession({
      mode: 'exam',
      exam_id: exam.id,
      subject_id: exam.subject_id,
      title: instantFeedback ? `[Luyện tập] ${exam.title}` : exam.title,
      questions: qs,
      durationSeconds: instantFeedback ? 0 : exam.duration_minutes * 60,
      instantFeedback,
    });
  };

  document.querySelectorAll('[data-es-start]').forEach((btn) => {
    btn.addEventListener('click', () => launchExam(btn.dataset.esStart, false));
  });
  document.querySelectorAll('[data-es-practice]').forEach((btn) => {
    btn.addEventListener('click', () => launchExam(btn.dataset.esPractice, true));
  });
}
