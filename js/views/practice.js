import { openExamLauncherModal } from '../components/exam-launcher.js';
import { icon } from '../icons.js';
import { escapeHtml } from '../math.js';
import {
  getExamProgress,
  getSubjectById,
  isExamPinned,
  navigate,
  refreshData,
  state,
  triggerRender,
} from '../store.js';
import { showToast } from '../toast.js';
import {
  buildDeepLinkUrl,
  copyTextToClipboard,
  difficultyLabel,
  examTermInfo,
  keywordMatchesQuery,
  matchesKeywordSearch,
  shuffle,
} from '../utils.js';
import { startExamSession } from './exam.js';

let practiceTab = 'exams'; // 'exams' | 'topics'
let examSubjectFilter = 'all';
let examSearch = '';

// Topic builder state
let topicSubjectId = 'all';
let topicSearch = '';
let selectedTopicIds = new Set();
let topicDifficulty = 'all';
let topicCount = 10;
let topicShuffle = true;
let topicInstantFeedback = true;
let topicTimed = false;

function renderKeywordChips(keywords, activeQuery, attrName) {
  const list = Array.isArray(keywords) ? keywords.filter(Boolean) : [];
  if (!list.length) return '';
  return `
    <div class="keyword-list" aria-label="Từ khóa tìm kiếm">
      ${list.map((kw) => {
        const isActive = keywordMatchesQuery(kw, activeQuery);
        return `<button type="button" class="keyword-chip ${isActive ? 'active' : ''}" ${attrName}="${escapeHtml(kw)}" title="Tìm theo từ khóa: ${escapeHtml(kw)}">#${escapeHtml(kw)}</button>`;
      }).join('')}
    </div>
  `;
}

function getFilteredTopics() {
  const inSubject = state.topics.filter((t) => topicSubjectId === 'all' || t.subject_id === topicSubjectId);
  if (!topicSearch.trim()) return inSubject;
  return inSubject.filter((t) => {
    const sub = getSubjectById(t.subject_id);
    return matchesKeywordSearch(topicSearch, [t.name, t.description, sub?.name, t.keywords || []]);
  });
}

function computeMatchingPool(visibleTopics) {
  const visibleTopicIds = new Set(visibleTopics.map((t) => t.id));
  const useSearchScope = selectedTopicIds.size === 0 && topicSearch.trim() !== '';

  return state.questions.filter((q) => {
    if (q.is_published === false && state.user?.role !== 'admin') return false;
    if (topicSubjectId !== 'all' && q.subject_id !== topicSubjectId) return false;
    if (selectedTopicIds.size > 0 && !selectedTopicIds.has(q.topic_id)) return false;
    if (useSearchScope && !visibleTopicIds.has(q.topic_id)) return false;
    if (topicDifficulty !== 'all' && q.difficulty !== topicDifficulty) return false;
    return true;
  });
}

export function renderPracticeView() {
  if (topicSubjectId !== 'all' && !state.subjects.some((s) => s.id === topicSubjectId)) {
    topicSubjectId = 'all';
  }

  const publishedExams = state.exams.filter((e) => e.is_published !== false || state.user?.role === 'admin');
  const filteredExams = publishedExams.filter((e) => {
    if (examSubjectFilter !== 'all' && e.subject_id !== examSubjectFilter) return false;
    if (examSearch.trim()) {
      const sub = getSubjectById(e.subject_id);
      const term = examTermInfo(e.exam_term || 'OTHER');
      const ok = matchesKeywordSearch(examSearch, [
        e.title,
        e.description,
        sub?.name,
        e.grade_level,
        e.year ? String(e.year) : '',
        e.province,
        e.school,
        e.school_short,
        term.label,
        term.fullLabel,
        e.keywords || [],
      ]);
      if (!ok) return false;
    }
    return true;
  });

  const subjectTopicsAll = state.topics.filter((t) => topicSubjectId === 'all' || t.subject_id === topicSubjectId);
  const subjectTopics = getFilteredTopics();
  const matchingPool = computeMatchingPool(subjectTopics);

  const bookmarkedCount = state.bookmarks.filter((b) => state.questions.some((q) => q.id === b.question_id)).length;

  return `
    <div class="page-header">
      <div>
        <h1 class="page-title">Luyện đề & Giải theo dạng</h1>
        <p class="page-subtitle">Chọn chế độ thi thử nguyên đề tính giờ hoặc lọc chính xác từng chuyên đề theo từ khóa cần củng cố.</p>
      </div>
      <div class="flex gap-2 items-center flex-wrap">
        ${bookmarkedCount > 0 ? `
          <button class="btn btn-secondary btn-sm" id="practice-bookmarks-btn">
            ${icon('bookmark', 15)} Ôn ${bookmarkedCount} câu đã đánh dấu
          </button>
        ` : ''}
        <div class="tabs">
          <button class="tab-btn ${practiceTab === 'exams' ? 'active' : ''}" data-practice-tab="exams">
            ${icon('fileText', 16)} Giải nguyên đề
          </button>
          <button class="tab-btn ${practiceTab === 'topics' ? 'active' : ''}" data-practice-tab="topics">
            ${icon('layers', 16)} Giải theo dạng
          </button>
        </div>
      </div>
    </div>

    ${practiceTab === 'exams' ? `
      <div class="flex items-center justify-between gap-3 flex-wrap mb-4">
        <div class="filter-pills">
          <button class="filter-pill ${examSubjectFilter === 'all' ? 'active' : ''}" data-sub-filter="all">Tất cả môn</button>
          ${state.subjects.map((s) => `
            <button class="filter-pill ${examSubjectFilter === s.id ? 'active' : ''}" data-sub-filter="${escapeHtml(s.id)}">
              ${escapeHtml(s.name)}
            </button>
          `).join('')}
        </div>
        <div class="search-box" style="min-width:250px;flex:0 1 320px;">
          <span class="search-icon">${icon('search', 16)}</span>
          <input class="input" id="exam-search-input" value="${escapeHtml(examSearch)}" placeholder="Tìm tên đề hoặc từ khóa (vd: chu ki tim)..." />
          ${examSearch ? `<button type="button" class="search-clear-btn" id="exam-search-clear" title="Xóa tìm kiếm" aria-label="Xóa tìm kiếm">&times;</button>` : ''}
        </div>
      </div>

      ${filteredExams.length === 0 ? `
        <div class="card empty-state">
          <div class="empty-icon">${icon('fileText', 24)}</div>
          <p class="empty-title">Chưa có đề thi phù hợp</p>
          <p class="empty-desc">Thử đổi từ khóa, bộ lọc môn học hoặc vào Trang Admin để thêm đề thi mới.</p>
          ${(examSubjectFilter !== 'all' || examSearch) ? `
            <button class="btn btn-secondary btn-sm mt-2" id="exam-reset-filters-btn">Xóa bộ lọc</button>
          ` : ''}
        </div>
      ` : `
        <div class="grid grid-3">
          ${filteredExams.map((exam) => {
            const sub = getSubjectById(exam.subject_id);
            const qCount = state.questions.filter((q) => q.exam_id === exam.id).length;
            const diff = difficultyLabel(exam.difficulty);
            const myAttempts = state.attempts.filter((a) => a.exam_id === exam.id);
            const bestScore = myAttempts.length ? Math.max(...myAttempts.map((a) => Number(a.score || 0))) : null;
            return `
              <div class="card card-hover exam-card">
                <div class="exam-card-top">
                  <div class="flex items-center gap-1 flex-wrap">
                    <span class="exam-subject-chip" style="background:${escapeHtml(sub?.color || '#4F46E5')}1A;color:${escapeHtml(sub?.color || '#4F46E5')};">
                      ${icon(sub?.icon || 'book', 13)}
                      ${escapeHtml(sub?.name || 'Đa môn')}
                    </span>
                    ${(exam.school_short || exam.school) ? `
                      <span class="school-tag" title="${escapeHtml([exam.school, exam.province].filter(Boolean).join(' • '))}">
                        ${icon('landmark', 11)} ${escapeHtml(exam.school_short || exam.school)}
                      </span>
                    ` : ''}
                  </div>
                  <div class="flex items-center gap-1 flex-wrap">
                    <span class="badge ${diff.cls}">${diff.label}</span>
                    <button type="button" class="pin-exam-btn ${isExamPinned(exam.id) ? 'active' : ''}" data-pr-pin="${escapeHtml(exam.id)}" title="${isExamPinned(exam.id) ? 'Bỏ ghim bộ đề' : 'Ghim bộ đề quan trọng'}" aria-label="Ghim bộ đề">
                      ${icon('pin', 14)}
                    </button>
                  </div>
                </div>

                <div>
                  <h3 class="exam-card-title">${escapeHtml(exam.title)}</h3>
                  <p class="exam-card-desc mt-2" style="line-height:1.55;">${escapeHtml(exam.description || 'Đề luyện tập kèm đáp án và lời giải chi tiết.').replace(/\r?\n/g, '<br>')}</p>
                </div>

                ${renderKeywordChips(exam.keywords, examSearch, 'data-exam-kw')}

                <div class="exam-meta">
                  <span>${icon('fileText', 14)} ${qCount} câu</span>
                  <span>${icon('clock', 14)} ${exam.duration_minutes} phút</span>
                  <span>${escapeHtml(exam.grade_level || '')}</span>
                  ${bestScore !== null ? `<span class="badge badge-success">Cao nhất: ${bestScore.toFixed(1)}</span>` : ''}
                  ${exam.is_published === false ? `<span class="badge badge-warning">Nháp</span>` : ''}
                </div>

                ${qCount > 0 ? (() => {
                  const prog = getExamProgress(exam.id);
                  const progColor = prog.mastered_pct >= 80 ? 'var(--success)' : (prog.mastered_pct >= 40 ? 'var(--warning)' : 'var(--primary)');
                  return `
                    <div class="exam-progress-mini" title="Đã làm ${prog.attempted_count}/${prog.total_questions} câu • Nắm vững ${prog.mastered_count}/${prog.total_questions} câu">
                      <div class="flex items-center justify-between text-xs mb-1">
                        <span class="text-muted">Tiến độ đã nắm</span>
                        <span class="fw-700" style="color:${prog.mastered_count > 0 ? progColor : 'var(--text-muted)'};">${prog.mastered_count}/${prog.total_questions} câu (${prog.mastered_pct}%)</span>
                      </div>
                      <div class="progress-track" style="height:6px;">
                        <div class="progress-fill" style="width:${prog.mastered_pct}%;background:${progColor};"></div>
                      </div>
                    </div>
                  `;
                })() : ''}

                <div class="exam-mode-actions mt-2">
                  <button class="btn btn-primary btn-sm" data-start-exam="${escapeHtml(exam.id)}" ${qCount === 0 ? 'disabled' : ''} title="Chế độ thi thử: bấm giờ, nộp xong mới chấm & tính BXH">
                    ${icon('timer', 14)} Thi thử
                  </button>
                  <button class="btn btn-soft btn-sm" data-practice-exam="${escapeHtml(exam.id)}" ${qCount === 0 ? 'disabled' : ''} title="Chế độ học: chọn đáp án biết đúng/sai & lời giải ngay">
                    ${icon('lightbulb', 14)} Học ngay
                  </button>
                </div>
                <div class="exam-quick-links">
                  <button type="button" class="exam-mini-btn" data-pr-outline="${escapeHtml(exam.id)}" title="Xem đề cương, tóm tắt & xuất PDF">
                    ${icon('fileText', 13)} Đề cương
                  </button>
                  <button type="button" class="exam-mini-btn" data-pr-launcher="${escapeHtml(exam.id)}" ${qCount === 0 ? 'disabled' : ''} title="Chọn phần thi & thời gian">
                    ${icon('sliders', 13)} Chọn phần
                  </button>
                  <button type="button" class="exam-mini-btn" data-pr-share="${escapeHtml(exam.id)}" title="Sao chép link chia sẻ">
                    ${icon('share', 13)} Chia sẻ
                  </button>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `}
    ` : `
      <div class="card mb-4">
        <div class="mb-3">
          <div class="field-label mb-2">1. Chọn môn học</div>
          <div class="filter-pills">
            <button class="filter-pill ${topicSubjectId === 'all' ? 'active' : ''}" data-topic-subject="all">Tất cả môn</button>
            ${state.subjects.map((s) => `
              <button class="filter-pill ${topicSubjectId === s.id ? 'active' : ''}" data-topic-subject="${escapeHtml(s.id)}">
                ${escapeHtml(s.name)}
              </button>
            `).join('')}
          </div>
        </div>

        <div class="mb-4">
          <div class="flex items-center justify-between gap-2 flex-wrap mb-2">
            <span class="field-label">2. Chọn chuyên đề / dạng bài (bỏ trống = chọn tất cả đang hiển thị)</span>
            <div class="flex items-center gap-2 flex-wrap">
              ${subjectTopicsAll.length > 0 ? `<span class="text-xs text-muted">${subjectTopics.length}/${subjectTopicsAll.length} dạng</span>` : ''}
              ${selectedTopicIds.size > 0 ? `<button type="button" class="text-xs text-primary fw-600" id="clear-topics-btn" style="background:none;border:none;cursor:pointer;padding:0;">Bỏ chọn (${selectedTopicIds.size})</button>` : ''}
            </div>
          </div>

          <div class="search-box mb-3" style="max-width:460px;">
            <span class="search-icon">${icon('search', 16)}</span>
            <input class="input" id="topic-search-input" value="${escapeHtml(topicSearch)}" placeholder="Tìm dạng đề / chuyên đề theo tên hoặc từ khóa (vd: quang hop, mach go)..." />
            ${topicSearch ? `<button type="button" class="search-clear-btn" id="topic-search-clear" title="Xóa tìm kiếm" aria-label="Xóa tìm kiếm">&times;</button>` : ''}
          </div>

          ${subjectTopicsAll.length === 0 ? `
            <p class="text-sm text-muted">Môn này chưa có chuyên đề nào. Bạn vẫn có thể chọn "Tất cả môn" hoặc luyện toàn bộ câu hỏi của môn.</p>
          ` : subjectTopics.length === 0 ? `
            <div class="card-soft empty-state" style="padding:22px;">
              <p class="empty-title" style="font-size:15px;">Không tìm thấy dạng bài nào khớp "${escapeHtml(topicSearch)}"</p>
              <p class="empty-desc">Thử từ khóa khác hoặc bấm xóa tìm kiếm để xem toàn bộ chuyên đề.</p>
              <button type="button" class="btn btn-secondary btn-sm mt-2" id="topic-search-reset-btn">Xóa tìm kiếm</button>
            </div>
          ` : `
            <div class="topic-chip-grid">
              ${subjectTopics.map((t) => {
                const count = state.questions.filter((q) => q.topic_id === t.id).length;
                const sel = selectedTopicIds.has(t.id);
                const sub = getSubjectById(t.subject_id);
                return `
                  <div class="topic-card ${sel ? 'selected' : ''}">
                    <button type="button" class="topic-card-main" data-topic-toggle="${escapeHtml(t.id)}" aria-pressed="${sel ? 'true' : 'false'}">
                      <div class="topic-check">${sel ? icon('check', 12) : ''}</div>
                      <div style="min-width:0;flex:1;">
                        <div class="flex items-center gap-1 flex-wrap">
                          <span class="fw-700 text-sm">${escapeHtml(t.name)}</span>
                        </div>
                        <div class="flex items-center gap-2 flex-wrap mt-1 text-xs text-muted">
                          ${topicSubjectId === 'all' && sub ? `<span class="badge badge-neutral" style="font-size:10.5px;padding:1px 7px;background:${escapeHtml(sub.color)}18;color:${escapeHtml(sub.color)};">${escapeHtml(sub.name)}</span>` : ''}
                          <span>${count} câu hỏi</span>
                        </div>
                        ${t.description ? `<div class="topic-card-desc">${escapeHtml(t.description)}</div>` : ''}
                      </div>
                    </button>
                    ${renderKeywordChips(t.keywords, topicSearch, 'data-topic-kw')}
                  </div>
                `;
              }).join('')}
            </div>
          `}
        </div>

        <div class="grid grid-3 mb-4">
          <div class="field">
            <label class="field-label" for="topic-diff-select">3. Độ khó</label>
            <select id="topic-diff-select" class="select">
              <option value="all" ${topicDifficulty === 'all' ? 'selected' : ''}>Tất cả mức độ</option>
              <option value="easy" ${topicDifficulty === 'easy' ? 'selected' : ''}>Dễ (Nhận biết)</option>
              <option value="medium" ${topicDifficulty === 'medium' ? 'selected' : ''}>Trung bình (Thông hiểu)</option>
              <option value="hard" ${topicDifficulty === 'hard' ? 'selected' : ''}>Khó (Vận dụng)</option>
            </select>
          </div>
          <div class="field">
            <label class="field-label" for="topic-count-select">4. Số lượng câu</label>
            <select id="topic-count-select" class="select">
              ${[5, 10, 15, 20, 30, 50].map((n) => `<option value="${n}" ${topicCount === n ? 'selected' : ''}>${n} câu</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <span class="field-label">5. Chế độ làm bài</span>
            <select id="topic-mode-select" class="select">
              <option value="instant" ${topicInstantFeedback ? 'selected' : ''}>Luyện tập — Xem đáp án & lời giải ngay</option>
              <option value="exam" ${!topicInstantFeedback ? 'selected' : ''}>Tự kiểm tra — Chấm điểm sau khi nộp</option>
            </select>
          </div>
        </div>

        <div class="flex items-center justify-between gap-3 flex-wrap pt-2" style="border-top:1px solid var(--border);padding-top:16px;">
          <div class="flex items-center gap-4 flex-wrap text-sm">
            <label class="flex items-center gap-2" style="cursor:pointer;">
              <input type="checkbox" id="topic-shuffle-chk" ${topicShuffle ? 'checked' : ''} />
              <span>Trộn thứ tự câu hỏi & đáp án (giữ 3 phần)</span>
            </label>
            <label class="flex items-center gap-2" style="cursor:pointer;">
              <input type="checkbox" id="topic-timed-chk" ${topicTimed ? 'checked' : ''} />
              <span>Giới hạn thời gian (1.5 phút/câu)</span>
            </label>
            <span class="badge ${matchingPool.length > 0 ? 'badge-primary' : 'badge-danger'}">
              Có ${matchingPool.length} câu phù hợp
            </span>
          </div>

          <button class="btn btn-primary btn-lg" id="start-topic-btn" ${matchingPool.length === 0 ? 'disabled' : ''}>
            ${icon('play', 16)} Bắt đầu luyện (${Math.min(topicCount, matchingPool.length)} câu)
          </button>
        </div>
      </div>
    `}
  `;
}

export function bindPracticeEvents() {
  document.querySelectorAll('[data-practice-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      practiceTab = btn.dataset.practiceTab;
      triggerRender();
    });
  });

  document.querySelectorAll('[data-sub-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      examSubjectFilter = btn.dataset.subFilter;
      triggerRender();
    });
  });

  document.getElementById('exam-search-input')?.addEventListener('input', (e) => {
    examSearch = e.target.value;
    const cursorPos = e.target.selectionStart;
    triggerRender();
    const inp = document.getElementById('exam-search-input');
    if (inp) {
      inp.focus();
      if (typeof cursorPos === 'number') inp.setSelectionRange(cursorPos, cursorPos);
    }
  });

  document.getElementById('exam-search-clear')?.addEventListener('click', () => {
    examSearch = '';
    triggerRender();
    document.getElementById('exam-search-input')?.focus();
  });

  document.getElementById('exam-reset-filters-btn')?.addEventListener('click', () => {
    examSubjectFilter = 'all';
    examSearch = '';
    triggerRender();
  });

  document.querySelectorAll('[data-exam-kw]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const kw = btn.dataset.examKw || '';
      examSearch = examSearch.trim().toLowerCase() === kw.toLowerCase() ? '' : kw;
      triggerRender();
    });
  });

  const launchExam = (examId, instantFeedback) => {
    const exam = state.exams.find((e) => e.id === examId);
    if (!exam) return;
    const qs = state.questions.filter((q) => q.exam_id === exam.id).sort((a, b) => (a.question_order || 0) - (b.question_order || 0));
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

  document.querySelectorAll('[data-start-exam]').forEach((btn) => {
    btn.addEventListener('click', () => launchExam(btn.dataset.startExam, false));
  });
  document.querySelectorAll('[data-practice-exam]').forEach((btn) => {
    btn.addEventListener('click', () => launchExam(btn.dataset.practiceExam, true));
  });
  document.querySelectorAll('[data-pr-outline]').forEach((btn) => {
    btn.addEventListener('click', () => navigate(`outline/${encodeURIComponent(btn.dataset.prOutline)}`));
  });
  document.querySelectorAll('[data-pr-launcher]').forEach((btn) => {
    btn.addEventListener('click', () => openExamLauncherModal(btn.dataset.prLauncher));
  });
  document.querySelectorAll('[data-pr-share]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const url = buildDeepLinkUrl(`outline/${encodeURIComponent(btn.dataset.prShare)}`);
      const ok = await copyTextToClipboard(url);
      showToast(ok ? 'Đã sao chép link chia sẻ đề thi!' : url, ok ? 'success' : 'info');
    });
  });

  document.querySelectorAll('[data-pr-pin]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const eid = btn.dataset.prPin;
      const cur = isExamPinned(eid);
      try {
        const db = await import('../db.js');
        const next = await db.toggleExamPin(state.user, eid, cur);
        await refreshData();
        showToast(next ? '📌 Đã ghim bộ đề lên đầu trang!' : 'Đã bỏ ghim bộ đề.', 'info', 2200);
        triggerRender();
      } catch (err) {
        showToast(err.message || 'Không cập nhật được ghim đề.', 'error');
      }
    });
  });

  document.getElementById('practice-bookmarks-btn')?.addEventListener('click', () => {
    const bmIds = new Set(state.bookmarks.map((b) => b.question_id));
    const qs = state.questions.filter((q) => bmIds.has(q.id));
    if (!qs.length) return;
    startExamSession({
      mode: 'bookmarks',
      exam_id: null,
      subject_id: null,
      title: 'Ôn tập câu hỏi đã đánh dấu',
      questions: qs,
      durationSeconds: 0,
      instantFeedback: true,
    });
  });

  // Topic builder bindings
  document.querySelectorAll('[data-topic-subject]').forEach((btn) => {
    btn.addEventListener('click', () => {
      topicSubjectId = btn.dataset.topicSubject;
      selectedTopicIds.clear();
      triggerRender();
    });
  });

  document.getElementById('topic-search-input')?.addEventListener('input', (e) => {
    topicSearch = e.target.value;
    const cursorPos = e.target.selectionStart;
    triggerRender();
    const inp = document.getElementById('topic-search-input');
    if (inp) {
      inp.focus();
      if (typeof cursorPos === 'number') inp.setSelectionRange(cursorPos, cursorPos);
    }
  });

  const clearTopicSearch = () => {
    topicSearch = '';
    triggerRender();
    document.getElementById('topic-search-input')?.focus();
  };
  document.getElementById('topic-search-clear')?.addEventListener('click', clearTopicSearch);
  document.getElementById('topic-search-reset-btn')?.addEventListener('click', clearTopicSearch);

  document.querySelectorAll('[data-topic-kw]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const kw = btn.dataset.topicKw || '';
      topicSearch = topicSearch.trim().toLowerCase() === kw.toLowerCase() ? '' : kw;
      triggerRender();
    });
  });

  document.querySelectorAll('[data-topic-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.topicToggle;
      if (selectedTopicIds.has(id)) selectedTopicIds.delete(id);
      else selectedTopicIds.add(id);
      triggerRender();
    });
  });
  document.getElementById('clear-topics-btn')?.addEventListener('click', () => {
    selectedTopicIds.clear();
    triggerRender();
  });
  document.getElementById('topic-diff-select')?.addEventListener('change', (e) => {
    topicDifficulty = e.target.value;
    triggerRender();
  });
  document.getElementById('topic-count-select')?.addEventListener('change', (e) => {
    topicCount = Number(e.target.value) || 10;
    triggerRender();
  });
  document.getElementById('topic-mode-select')?.addEventListener('change', (e) => {
    topicInstantFeedback = e.target.value === 'instant';
    triggerRender();
  });
  document.getElementById('topic-shuffle-chk')?.addEventListener('change', (e) => {
    topicShuffle = e.target.checked;
  });
  document.getElementById('topic-timed-chk')?.addEventListener('change', (e) => {
    topicTimed = e.target.checked;
  });
  document.getElementById('start-topic-btn')?.addEventListener('click', () => {
    const visibleTopics = getFilteredTopics();
    let pool = computeMatchingPool(visibleTopics);
    if (!pool.length) {
      showToast('Không có câu hỏi nào phù hợp bộ lọc.', 'warning');
      return;
    }
    if (topicShuffle) pool = shuffle(pool);
    const chosen = pool.slice(0, Math.min(topicCount, pool.length));
    const uniqueSubIds = [...new Set(chosen.map((q) => q.subject_id).filter(Boolean))];
    const resolvedSubId = topicSubjectId !== 'all'
      ? topicSubjectId
      : (uniqueSubIds.length === 1 ? uniqueSubIds[0] : null);
    const sub = resolvedSubId ? getSubjectById(resolvedSubId) : null;
    const topicLabel = selectedTopicIds.size > 0
      ? `${selectedTopicIds.size} chuyên đề`
      : topicSearch.trim()
        ? `từ khóa "${topicSearch.trim()}"`
        : 'Tổng hợp dạng bài';
    startExamSession({
      mode: 'topic',
      exam_id: null,
      subject_id: resolvedSubId,
      title: `Luyện theo dạng: ${sub?.name || 'Đa môn'} (${topicLabel})`,
      questions: chosen,
      durationSeconds: topicTimed ? Math.round(chosen.length * 90) : 0,
      instantFeedback: topicInstantFeedback,
      shuffleQuestions: topicShuffle,
      shuffleOptions: topicShuffle,
    });
  });
}
