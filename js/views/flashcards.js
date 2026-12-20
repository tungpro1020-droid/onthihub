import * as db from '../db.js';
import { icon } from '../icons.js';
import { escapeHtml, renderRichText } from '../math.js';
import { getSubjectById, refreshData, state, triggerRender } from '../store.js';
import { confirmDialog, openModal, showToast } from '../toast.js';
import { previewSM2Label, shuffle, speakText } from '../utils.js';

let modeView = 'list'; // 'list' | 'study' | 'manage'
let selectedDeckId = null;
let studyQueue = [];
let studyIdx = 0;
let isFlipped = false;
let reviewedCount = 0;
let sessionXp = 0;
let sessionCounted = 0;
let sessionTooSmall = false;
let fcKeyHandler = null;
let isRatingCard = false;

export function cleanupFlashcards() {
  if (fcKeyHandler) {
    document.removeEventListener('keydown', fcKeyHandler);
    fcKeyHandler = null;
  }
}

function getCardProgress(cardId) {
  return state.flashcardProgress.find((p) => p.card_id === cardId) || null;
}

function getDeckStats(deckId) {
  const cards = state.flashcards.filter((c) => c.deck_id === deckId);
  const now = Date.now();
  let due = 0;
  let mastered = 0;
  for (const c of cards) {
    const p = getCardProgress(c.id);
    if (!p || new Date(p.due_at).getTime() <= now) due += 1;
    if (p && p.interval_days >= 7) mastered += 1;
  }
  return { total: cards.length, due, mastered, cards };
}

function canEditDeck(deck) {
  if (!deck) return false;
  return state.user?.role === 'admin' || deck.owner_id === state.user?.id;
}

function openDeckModal(existing = null) {
  const isAdmin = state.user?.role === 'admin';
  const colorOpts = ['#4F46E5', '#0284C7', '#0D9488', '#7C3AED', '#E11D48', '#D97706', '#059669'];
  openModal({
    title: existing ? 'Chỉnh sửa bộ thẻ Flashcard' : 'Tạo bộ thẻ Flashcard mới',
    bodyHtml: `
      <form id="deck-form" class="flex-col gap-3">
        <div class="field">
          <label class="field-label">Tên bộ thẻ *</label>
          <input class="input" name="title" required value="${escapeHtml(existing?.title || '')}" placeholder="Ví dụ: Công thức Nguyên hàm, Từ vựng Unit 5..." />
        </div>
        <div class="field">
          <label class="field-label">Mô tả ngắn</label>
          <textarea class="textarea" name="description" style="min-height:70px;" placeholder="Ghi chú nội dung hoặc mục tiêu ôn tập...">${escapeHtml(existing?.description || '')}</textarea>
        </div>
        <div class="grid grid-2">
          <div class="field">
            <label class="field-label">Môn học</label>
            <select class="select" name="subject_id">
              <option value="">Chung / Khác</option>
              ${state.subjects.map((s) => `<option value="${escapeHtml(s.id)}" ${existing?.subject_id === s.id ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label class="field-label">Màu nhận diện</label>
            <select class="select" name="color">
              ${colorOpts.map((c) => `<option value="${c}" ${(existing?.color || '#4F46E5') === c ? 'selected' : ''}>${c}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="flex items-center gap-4 flex-wrap">
          <label class="flex items-center gap-2 text-sm" style="cursor:pointer;">
            <input type="checkbox" name="enable_tts" ${existing?.enable_tts ? 'checked' : ''} />
            <span>Bật nút phát âm (Tiếng Anh)</span>
          </label>
          ${isAdmin ? `
            <label class="flex items-center gap-2 text-sm" style="cursor:pointer;">
              <input type="checkbox" name="is_public" ${existing?.is_public ? 'checked' : ''} />
              <span>Công khai cho tất cả học sinh</span>
            </label>
          ` : ''}
        </div>
      </form>
    `,
    footerHtml: `
      <button class="btn btn-secondary" data-modal-close>Hủy</button>
      <button class="btn btn-primary" id="save-deck-btn">${icon('save', 15)} Lưu bộ thẻ</button>
    `,
    onMount: (root, close) => {
      root.querySelector('#save-deck-btn')?.addEventListener('click', async () => {
        const form = root.querySelector('#deck-form');
        const title = form.title.value.trim();
        if (!title) return showToast('Vui lòng nhập tên bộ thẻ.', 'warning');
        try {
          const saved = await db.saveDeck(state.user, {
            id: existing?.id,
            owner_id: existing?.owner_id ?? state.user.id,
            title,
            description: form.description.value,
            subject_id: form.subject_id.value || null,
            color: form.color.value,
            enable_tts: form.enable_tts.checked,
            tts_lang: form.enable_tts.checked ? 'en-US' : 'vi-VN',
            is_public: isAdmin ? form.is_public.checked : false,
          });
          await refreshData();
          close();
          showToast(existing ? 'Đã cập nhật bộ thẻ.' : 'Đã tạo bộ thẻ mới!', 'success');
          if (!existing) {
            selectedDeckId = saved.id;
            modeView = 'manage';
          }
          triggerRender();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    },
  });
}

function openCardModal(deckId, existing = null) {
  openModal({
    title: existing ? 'Sửa thẻ Flashcard' : 'Thêm thẻ Flashcard mới',
    bodyHtml: `
      <form id="card-form" class="flex-col gap-3">
        <div class="field">
          <label class="field-label">Mặt trước (Câu hỏi / Từ vựng / Công thức — hỗ trợ $LaTeX$)</label>
          <textarea class="textarea" name="front" required style="min-height:76px;" placeholder="Ví dụ: Đạo hàm của $\\sin x$ hoặc resilient">${escapeHtml(existing?.front || '')}</textarea>
        </div>
        <div class="field">
          <label class="field-label">Mặt sau (Đáp án / Nghĩa)</label>
          <textarea class="textarea" name="back" required style="min-height:76px;" placeholder="Ví dụ: $\\cos x$ hoặc Kiên cường, dễ phục hồi">${escapeHtml(existing?.back || '')}</textarea>
        </div>
        <div class="grid grid-2">
          <div class="field">
            <label class="field-label">Phiên âm (tùy chọn)</label>
            <input class="input" name="phonetic" value="${escapeHtml(existing?.phonetic || '')}" placeholder="/rɪˈzɪliənt/" />
          </div>
          <div class="field">
            <label class="field-label">Ví dụ / Ghi nhớ</label>
            <input class="input" name="example" value="${escapeHtml(existing?.example || '')}" placeholder="Câu ví dụ hoặc mẹo nhớ..." />
          </div>
        </div>
      </form>
    `,
    footerHtml: `
      <button class="btn btn-secondary" data-modal-close>Hủy</button>
      <button class="btn btn-primary" id="save-card-btn">${icon('save', 15)} Lưu thẻ</button>
    `,
    onMount: (root, close) => {
      root.querySelector('#save-card-btn')?.addEventListener('click', async () => {
        const form = root.querySelector('#card-form');
        const front = form.front.value.trim();
        const back = form.back.value.trim();
        if (!front || !back) return showToast('Vui lòng nhập đầy đủ mặt trước và mặt sau.', 'warning');
        try {
          await db.saveFlashcard({
            id: existing?.id,
            deck_id: deckId,
            front,
            back,
            phonetic: form.phonetic.value.trim(),
            example: form.example.value.trim(),
            card_order: existing?.card_order ?? (state.flashcards.filter((c) => c.deck_id === deckId).length + 1),
          });
          await refreshData();
          close();
          showToast(existing ? 'Đã cập nhật thẻ.' : 'Đã thêm thẻ mới!', 'success');
          triggerRender();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    },
  });
}

function startStudyDeck(deckId, onlyDue = false) {
  const deck = state.decks.find((d) => d.id === deckId);
  if (!deck) return;
  const { cards } = getDeckStats(deckId);
  if (!cards.length) {
    showToast('Bộ thẻ này chưa có thẻ nào.', 'warning');
    return;
  }
  const now = Date.now();
  let queue = onlyDue
    ? cards.filter((c) => {
        const p = getCardProgress(c.id);
        return !p || new Date(p.due_at).getTime() <= now;
      })
    : cards.slice();
  if (!queue.length) {
    showToast('Tất cả thẻ trong bộ đều chưa đến hạn! Đang mở chế độ ôn tự do.', 'info');
    queue = cards.slice();
  }
  selectedDeckId = deckId;
  studyQueue = queue;
  studyIdx = 0;
  isFlipped = false;
  reviewedCount = 0;
  sessionXp = 0;
  sessionCounted = 0;
  sessionTooSmall = cards.length < 3;
  modeView = 'study';
  triggerRender();
}

export function renderFlashcardsView() {
  if (modeView === 'study') return renderStudyStage();
  if (modeView === 'manage') return renderManageDeck();

  return `
    <div class="page-header">
      <div>
        <h1 class="page-title">Flashcard lặp lại ngắt quãng (SM-2)</h1>
        <p class="page-subtitle">Ghi nhớ công thức Toán - Lý - Hóa và từ vựng Tiếng Anh lâu gấp 3 lần bằng thẻ lật 3D.</p>
      </div>
      <button class="btn btn-primary" id="new-deck-btn">${icon('plus', 16)} Tạo bộ thẻ mới</button>
    </div>

    ${state.decks.length === 0 ? `
      <div class="card empty-state">
        <div class="empty-icon">${icon('cards', 26)}</div>
        <p class="empty-title">Chưa có bộ thẻ nào</p>
        <p class="empty-desc">Tạo bộ Flashcard đầu tiên để bắt đầu ôn công thức hoặc từ vựng.</p>
        <button class="btn btn-primary mt-2" id="new-deck-empty-btn">Tạo bộ thẻ ngay</button>
      </div>
    ` : `
      <div class="grid grid-3">
        ${state.decks.map((deck) => {
          const stats = getDeckStats(deck.id);
          const sub = getSubjectById(deck.subject_id);
          const pct = stats.total ? Math.round((stats.mastered / stats.total) * 100) : 0;
          const editable = canEditDeck(deck);
          return `
            <div class="card card-hover deck-card">
              <div class="deck-stripe" style="background:${escapeHtml(deck.color || '#4F46E5')};"></div>
              <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-2 flex-wrap">
                  ${sub ? `<span class="badge badge-neutral">${escapeHtml(sub.name)}</span>` : ''}
                  ${deck.is_public ? `<span class="badge badge-primary">Công khai</span>` : `<span class="badge badge-neutral">Cá nhân</span>`}
                  ${deck.enable_tts ? `<span class="badge badge-info">${icon('volume', 11)} TTS</span>` : ''}
                  ${stats.total > 0 && stats.total < 3 ? `<span class="badge badge-warning" title="Bộ thẻ cần tối thiểu 3 thẻ để tính XP">Cần ≥3 thẻ cho XP</span>` : ''}
                </div>
                ${editable ? `
                  <div class="flex">
                    <button class="btn-icon" data-edit-deck="${escapeHtml(deck.id)}" title="Sửa bộ thẻ">${icon('edit', 15)}</button>
                    <button class="btn-icon" data-del-deck="${escapeHtml(deck.id)}" title="Xóa bộ thẻ">${icon('trash', 15)}</button>
                  </div>
                ` : ''}
              </div>

              <div>
                <h3 class="exam-card-title">${escapeHtml(deck.title)}</h3>
                <p class="exam-card-desc mt-2">${escapeHtml(deck.description || 'Bộ thẻ học tập nhanh.')}</p>
              </div>

              <div>
                <div class="flex items-center justify-between text-xs text-muted mb-1">
                  <span>Thuộc sâu: <strong>${stats.mastered}/${stats.total}</strong> thẻ</span>
                  <span class="${stats.due > 0 ? 'text-danger fw-700' : 'text-success fw-700'}">
                    ${stats.due > 0 ? `${stats.due} đến hạn` : 'Hoàn tất hôm nay'}
                  </span>
                </div>
                <div class="progress-track">
                  <div class="progress-fill" style="width:${pct}%;background:${escapeHtml(deck.color || '#4F46E5')};"></div>
                </div>
              </div>

              <div class="flex gap-2 mt-2">
                <button class="btn btn-primary w-full" data-study-deck="${escapeHtml(deck.id)}" ${stats.total === 0 ? 'disabled' : ''}>
                  ${icon('play', 15)} ${stats.due > 0 ? `Ôn ${stats.due} thẻ` : 'Ôn lại tự do'}
                </button>
                <button class="btn btn-secondary" data-manage-deck="${escapeHtml(deck.id)}" title="Xem / quản lý thẻ">
                  ${icon('layers', 16)}
                </button>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `}
  `;
}

function renderStudyStage() {
  const deck = state.decks.find((d) => d.id === selectedDeckId);
  if (!deck) {
    modeView = 'list';
    return renderFlashcardsView();
  }

  if (studyIdx >= studyQueue.length) {
    return `
      <div class="flashcard-stage">
        <div class="card empty-state" style="padding:52px 28px;">
          <div class="empty-icon" style="background:var(--success-soft);color:var(--success);width:68px;height:68px;">${icon('award', 34)}</div>
          <h2 class="page-title" style="font-size:24px;">Hoàn thành phiên ôn Flashcard!</h2>
          <p class="empty-desc">
            Bạn đã ôn xong <strong>${reviewedCount}</strong> thẻ trong bộ <strong>${escapeHtml(deck.title)}</strong>.
            ${sessionCounted > 0
              ? `Nhận <strong>+${sessionXp} XP</strong> (${sessionCounted} thẻ đến hạn hợp lệ).`
              : sessionTooSmall
                ? 'Bộ thẻ dưới 3 thẻ chỉ dùng để ôn tự do (0 XP).'
                : 'Phiên ôn trước hạn SM-2 chỉ giúp ghi nhớ thêm (0 XP, không cộng BXH).'}
          </p>
          <div class="flex gap-2 mt-3 flex-wrap justify-between">
            <button class="btn btn-primary" id="fc-study-again-btn">${icon('refresh', 16)} Ôn lại vòng nữa</button>
            <button class="btn btn-secondary" id="fc-back-list-btn">${icon('arrowLeft', 16)} Quay về thư viện</button>
          </div>
        </div>
      </div>
    `;
  }

  const card = studyQueue[studyIdx];
  const prev = getCardProgress(card.id);
  const progressPct = Math.round((studyIdx / studyQueue.length) * 100);

  return `
    <div class="flashcard-stage">
      <div class="flex items-center justify-between gap-2 mb-3 flex-wrap">
        <button class="btn btn-ghost btn-sm" id="fc-back-list-btn">${icon('arrowLeft', 16)} Thư viện thẻ</button>
        <div class="fw-700 text-sm">${escapeHtml(deck.title)}</div>
        <div class="flex items-center gap-2">
          <button class="btn btn-ghost btn-sm" id="fc-shuffle-btn" title="Trộn thứ tự">${icon('shuffle', 15)} Trộn</button>
          <span class="badge badge-primary">${studyIdx + 1} / ${studyQueue.length}</span>
        </div>
      </div>

      <div class="progress-track mb-3" style="height:6px;">
        <div class="progress-fill" style="width:${progressPct}%;background:${escapeHtml(deck.color || '#4F46E5')};"></div>
      </div>

      <div class="flashcard-scene" id="flashcard-flip-box" role="button" tabindex="0" aria-label="Nhấn để lật thẻ">
        <div class="flashcard-inner ${isFlipped ? 'flipped' : ''}">
          <div class="flashcard-face">
            <span class="flashcard-label">Mặt trước • Nhấn để xem đáp án</span>
            ${deck.enable_tts ? `
              <button class="btn-icon flashcard-tts-btn" id="fc-tts-btn" title="Nghe phát âm" type="button">
                ${icon('volume', 20)}
              </button>
            ` : ''}
            <div class="flashcard-main-text rich-text">${renderRichText(card.front)}</div>
            ${card.phonetic ? `<div class="flashcard-sub-text mono">${escapeHtml(card.phonetic)}</div>` : ''}
          </div>

          <div class="flashcard-face flashcard-back">
            <span class="flashcard-label">Đáp án & Giải thích</span>
            <div class="flashcard-main-text rich-text">${renderRichText(card.back)}</div>
            ${card.example ? `<div class="flashcard-sub-text rich-text">${renderRichText(card.example)}</div>` : ''}
          </div>
        </div>
      </div>

      ${!isFlipped ? `
        <div class="flex-col items-center gap-2">
          <button class="btn btn-primary btn-lg w-full" id="fc-show-ans-btn">Hiện đáp án <span class="kbd" style="background:rgba(255,255,255,0.2);color:#fff;border-color:rgba(255,255,255,0.35);margin-left:6px;">Space</span></button>
        </div>
      ` : `
        <div class="text-xs text-muted fw-600 mb-2" style="text-align:center;">Bạn nhớ thẻ này ở mức nào?</div>
        <div class="rating-grid">
          <button class="rating-btn again" data-fc-rate="1">Quên <span class="mono">1 • ${previewSM2Label(prev, 1)}</span></button>
          <button class="rating-btn hard" data-fc-rate="2">Khó <span class="mono">2 • ${previewSM2Label(prev, 2)}</span></button>
          <button class="rating-btn good" data-fc-rate="3">Tốt <span class="mono">3 • ${previewSM2Label(prev, 3)}</span></button>
          <button class="rating-btn easy" data-fc-rate="4">Dễ <span class="mono">4 • ${previewSM2Label(prev, 4)}</span></button>
        </div>
      `}
    </div>
  `;
}

function renderManageDeck() {
  const deck = state.decks.find((d) => d.id === selectedDeckId);
  if (!deck) {
    modeView = 'list';
    return renderFlashcardsView();
  }
  const editable = canEditDeck(deck);
  const cards = state.flashcards.filter((c) => c.deck_id === deck.id);

  return `
    <div class="page-header">
      <div>
        <button class="btn btn-ghost btn-sm mb-2" id="fc-back-list-btn">${icon('arrowLeft', 15)} Quay lại thư viện</button>
        <h1 class="page-title">${escapeHtml(deck.title)}</h1>
        <p class="page-subtitle">${escapeHtml(deck.description || '')} • ${cards.length} thẻ nhớ</p>
      </div>
      <div class="flex gap-2 flex-wrap">
        <button class="btn btn-primary" data-study-deck="${escapeHtml(deck.id)}" ${cards.length === 0 ? 'disabled' : ''}>
          ${icon('play', 16)} Bắt đầu học
        </button>
        ${editable ? `<button class="btn btn-secondary" id="add-card-btn">${icon('plus', 16)} Thêm thẻ</button>` : ''}
      </div>
    </div>

    ${cards.length === 0 ? `
      <div class="card empty-state">
        <div class="empty-icon">${icon('cards', 24)}</div>
        <p class="empty-title">Bộ thẻ này chưa có thẻ nào</p>
        <p class="empty-desc">Thêm thẻ mới (có hỗ trợ công thức LaTeX và phiên âm tiếng Anh) để bắt đầu học.</p>
        ${editable ? `<button class="btn btn-primary mt-2" id="add-card-empty-btn">Thêm thẻ đầu tiên</button>` : ''}
      </div>
    ` : `
      <div class="flex-col gap-2">
        ${cards.map((c, idx) => `
          <div class="admin-q-item">
            <div style="flex:1;min-width:0;" class="grid grid-2">
              <div>
                <div class="text-xs text-muted fw-700 mb-1">THẺ #${idx + 1} • MẶT TRƯỚC</div>
                <div class="rich-text fw-600">${renderRichText(c.front)}</div>
                ${c.phonetic ? `<div class="text-xs mono text-muted mt-1">${escapeHtml(c.phonetic)}</div>` : ''}
              </div>
              <div>
                <div class="text-xs text-muted fw-700 mb-1">MẶT SAU</div>
                <div class="rich-text">${renderRichText(c.back)}</div>
                ${c.example ? `<div class="text-xs text-muted mt-1 rich-text">${renderRichText(c.example)}</div>` : ''}
              </div>
            </div>
            ${editable ? `
              <div class="flex gap-1">
                <button class="btn-icon" data-edit-card="${escapeHtml(c.id)}" title="Sửa">${icon('edit', 16)}</button>
                <button class="btn-icon" data-del-card="${escapeHtml(c.id)}" title="Xóa">${icon('trash', 16)}</button>
              </div>
            ` : ''}
          </div>
        `).join('')}
      </div>
    `}
  `;
}

export function bindFlashcardsEvents() {
  cleanupFlashcards();

  document.getElementById('new-deck-btn')?.addEventListener('click', () => openDeckModal(null));
  document.getElementById('new-deck-empty-btn')?.addEventListener('click', () => openDeckModal(null));

  document.querySelectorAll('[data-edit-deck]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const deck = state.decks.find((d) => d.id === btn.dataset.editDeck);
      if (deck) openDeckModal(deck);
    });
  });

  document.querySelectorAll('[data-del-deck]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: 'Xóa bộ thẻ Flashcard',
        message: 'Tất cả thẻ bên trong bộ này cũng sẽ bị xóa. Bạn chắc chắn chứ?',
        confirmText: 'Xóa bộ thẻ',
        danger: true,
      });
      if (!ok) return;
      await db.deleteDeck(btn.dataset.delDeck);
      await refreshData();
      showToast('Đã xóa bộ thẻ.', 'info');
      triggerRender();
    });
  });

  document.querySelectorAll('[data-study-deck]').forEach((btn) => {
    btn.addEventListener('click', () => startStudyDeck(btn.dataset.studyDeck, modeView === 'list'));
  });

  document.querySelectorAll('[data-manage-deck]').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedDeckId = btn.dataset.manageDeck;
      modeView = 'manage';
      triggerRender();
    });
  });

  document.getElementById('fc-back-list-btn')?.addEventListener('click', () => {
    modeView = 'list';
    triggerRender();
  });

  document.getElementById('add-card-btn')?.addEventListener('click', () => openCardModal(selectedDeckId, null));
  document.getElementById('add-card-empty-btn')?.addEventListener('click', () => openCardModal(selectedDeckId, null));

  document.querySelectorAll('[data-edit-card]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const card = state.flashcards.find((c) => c.id === btn.dataset.editCard);
      if (card) openCardModal(selectedDeckId, card);
    });
  });

  document.querySelectorAll('[data-del-card]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: 'Xóa thẻ nhớ',
        message: 'Xóa thẻ Flashcard này khỏi bộ thẻ?',
        confirmText: 'Xóa',
        danger: true,
      });
      if (!ok) return;
      await db.deleteFlashcard(btn.dataset.delCard);
      await refreshData();
      showToast('Đã xóa thẻ.', 'info');
      triggerRender();
    });
  });

  // Study controls
  if (modeView === 'study') {
    const deck = state.decks.find((d) => d.id === selectedDeckId);
    const rateCurrent = async (quality) => {
      if (isRatingCard) return;
      const card = studyQueue[studyIdx];
      if (!card) return;
      isRatingCard = true;
      try {
        const prev = getCardProgress(card.id);
        const res = await db.reviewFlashcard(state.user, card.id, prev, quality);
        if (res?.shield_used) {
          showToast('🛡️ Đã tự động dùng 1 Khiên giữ chuỗi để bảo vệ streak của bạn!', 'info', 5200);
        }
        if (res?.counted) {
          sessionCounted += 1;
          sessionXp += Number(res.xp_awarded || 0);
        }
        if (quality === 1) {
          studyQueue.push(card);
        } else {
          reviewedCount += 1;
        }
        studyIdx += 1;
        isFlipped = false;
        if (studyIdx >= studyQueue.length) {
          const { invalidateLeaderboardCache } = await import('./leaderboard.js');
          invalidateLeaderboardCache();
          if (sessionCounted > 0) {
            showToast(`Hoàn thành! ${sessionCounted} thẻ đến hạn hợp lệ → nhận +${sessionXp} XP.`, 'success', 4200);
          } else if (sessionTooSmall) {
            showToast('Ôn xong bộ thẻ nhỏ (< 3 thẻ): chỉ lưu tự học, không cộng XP.', 'info', 4000);
          } else {
            showToast('Đã ôn trước hạn SM-2: giúp nhớ sâu hơn (0 XP).', 'info', 4000);
          }
        }
        await refreshData();
        triggerRender();
      } catch (err) {
        showToast(err.message || 'Không lưu được tiến độ thẻ.', 'error');
      } finally {
        isRatingCard = false;
      }
    };

    document.getElementById('fc-tts-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const card = studyQueue[studyIdx];
      if (card && !speakText(card.front, deck?.tts_lang || 'en-US')) {
        showToast('Trình duyệt chưa hỗ trợ đọc phát âm tự động.', 'warning');
      }
    });

    document.getElementById('flashcard-flip-box')?.addEventListener('click', () => {
      isFlipped = !isFlipped;
      triggerRender();
    });
    document.getElementById('fc-show-ans-btn')?.addEventListener('click', () => {
      isFlipped = true;
      triggerRender();
    });
    document.getElementById('fc-shuffle-btn')?.addEventListener('click', () => {
      const rest = shuffle(studyQueue.slice(studyIdx));
      studyQueue = studyQueue.slice(0, studyIdx).concat(rest);
      isFlipped = false;
      showToast('Đã trộn thứ tự các thẻ còn lại.', 'info', 1800);
      triggerRender();
    });
    document.getElementById('fc-study-again-btn')?.addEventListener('click', () => startStudyDeck(selectedDeckId, false));

    document.querySelectorAll('[data-fc-rate]').forEach((btn) => {
      btn.addEventListener('click', () => rateCurrent(Number(btn.dataset.fcRate)));
    });

    fcKeyHandler = (e) => {
      if (state.route !== 'flashcards' || modeView !== 'study' || studyIdx >= studyQueue.length) return;
      const tag = (e.target?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea') return;
      if (e.code === 'Space') {
        e.preventDefault();
        isFlipped = !isFlipped;
        triggerRender();
      } else if (isFlipped && ['1', '2', '3', '4'].includes(e.key)) {
        rateCurrent(Number(e.key));
      }
    };
    document.addEventListener('keydown', fcKeyHandler);
  }
}
