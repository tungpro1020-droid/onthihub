/**
 * Global Command Palette (Ctrl+K / Cmd+K) for ÔnThiHub
 * Fast accent-insensitive search across views, actions, exams, topics, and flashcard decks.
 */
import { icon } from '../icons.js';
import { escapeHtml } from '../math.js';
import {
  getSubjectById,
  navigate,
  state,
  toggleTheme,
} from '../store.js';
import { examTermInfo, matchesKeywordSearch } from '../utils.js';
import { togglePomodoroPanel } from './pomodoro.js';

let isOpen = false;
let query = '';
let activeIndex = 0;
let initialized = false;
let currentItems = [];

function getPaletteRoot() {
  let root = document.getElementById('cmdk-root');
  if (!root) {
    root = document.createElement('div');
    root.id = 'cmdk-root';
    root.className = 'cmdk-root no-print';
    document.body.appendChild(root);
  }
  return root;
}

function buildItems(rawQuery) {
  const isAdmin = state.user?.role === 'admin';
  const navItems = [
    { group: 'Điều hướng', title: 'Tổng quan ôn thi', sub: 'Trang chính', ic: 'home', keywords: ['dashboard', 'home', 'tong quan'], action: () => navigate('dashboard') },
    { group: 'Điều hướng', title: 'Luyện đề & Giải theo dạng', sub: 'Thi thử / luyện từng chuyên đề', ic: 'book', keywords: ['luyen de', 'practice', 'chuyen de'], action: () => navigate('practice') },
    { group: 'Điều hướng', title: 'Hệ thống đề thi', sub: 'Lọc theo khối lớp, kỳ thi, trường', ic: 'layers', keywords: ['he thong de thi', 'kho de', 'exam'], action: () => navigate('exam-system') },
    { group: 'Điều hướng', title: 'Sổ tay câu sai', sub: 'Ôn lại câu từng sai', ic: 'wrong', keywords: ['cau sai', 'so tay', 'wrong'], action: () => navigate('wrong') },
    { group: 'Điều hướng', title: 'Flashcard ghi nhớ', sub: 'Thẻ lật SM-2', ic: 'cards', keywords: ['flashcard', 'the nho', 'tu vung'], action: () => navigate('flashcards') },
    { group: 'Điều hướng', title: 'Phòng tự học (Pomodoro)', sub: 'Tập trung sâu, chép bài trên lớp & âm nền', ic: 'coffee', keywords: ['phong tu hoc', 'study room', 'pomodoro', 'chep bai', 'tap trung'], action: () => navigate('study-room') },
    { group: 'Điều hướng', title: 'Ranked · Thách đấu', sub: 'Phòng thi đấu trực tuyến', ic: 'swords', keywords: ['ranked', 'thach dau', 'arena'], action: () => navigate('ranked') },
    { group: 'Điều hướng', title: 'Bảng xếp hạng', sub: 'Top XP & Elo mùa giải', ic: 'award', keywords: ['bxh', 'bang xep hang', 'leaderboard', 'elo'], action: () => navigate('leaderboard') },
    { group: 'Điều hướng', title: 'Tiến độ & Lịch sử', sub: 'Biểu đồ XP, Elo, xem lại bài làm', ic: 'chart', keywords: ['tien do', 'lich su', 'progress'], action: () => navigate('progress') },
  ];
  if (isAdmin) {
    navItems.push({ group: 'Điều hướng', title: 'Trang Admin (Quản trị đề thi)', sub: 'Thêm đề, câu hỏi, rubric', ic: 'shield', keywords: ['admin', 'quan tri', 'them de'], action: () => navigate('admin') });
  }

  const actions = [
    { group: 'Hành động nhanh', title: state.theme === 'dark' ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối', sub: 'Đổi chế độ màu', ic: state.theme === 'dark' ? 'sun' : 'moon', keywords: ['theme', 'sang', 'toi', 'dark', 'light'], action: () => toggleTheme() },
    { group: 'Hành động nhanh', title: 'Mở / ẩn đồng hồ Pomodoro', sub: 'Tập trung 25 / 50 phút', ic: 'timer', keywords: ['pomodoro', 'dong ho', 'timer'], action: () => togglePomodoroPanel() },
  ];

  const examItems = state.exams
    .filter((e) => e.is_published !== false || isAdmin)
    .map((exam) => {
      const sub = getSubjectById(exam.subject_id);
      const term = examTermInfo(exam.exam_term || 'OTHER');
      const qCount = state.questions.filter((q) => q.exam_id === exam.id).length;
      return {
        group: 'Đề thi & Đề cương',
        title: exam.title,
        sub: `${sub?.name || 'Đa môn'} • ${exam.grade_level || ''} • ${term.label} • ${qCount} câu`,
        badge: 'Đề cương',
        ic: 'fileText',
        keywords: [exam.title, exam.description, sub?.name, exam.school, exam.school_short, exam.province, exam.grade_level, term.label, ...(exam.keywords || [])],
        action: () => navigate(`outline/${encodeURIComponent(exam.id)}`),
      };
    });

  const deckItems = state.decks.map((d) => {
    const sub = getSubjectById(d.subject_id);
    const cnt = state.flashcards.filter((c) => c.deck_id === d.id).length;
    return {
      group: 'Bộ Flashcard',
      title: d.title,
      sub: `${sub?.name || 'Đa môn'} • ${cnt} thẻ`,
      ic: 'cards',
      keywords: [d.title, d.description, sub?.name],
      action: () => {
        state.activeDeckId = d.id;
        navigate('flashcards');
      },
    };
  });

  const topicItems = state.topics.slice(0, 60).map((t) => {
    const sub = getSubjectById(t.subject_id);
    return {
      group: 'Chuyên đề / Dạng bài',
      title: t.name,
      sub: `${sub?.name || 'Đa môn'} • Luyện tập theo dạng`,
      ic: 'target',
      keywords: [t.name, t.description, sub?.name, ...(t.keywords || [])],
      action: () => navigate('practice'),
    };
  });

  const all = [...navItems, ...actions, ...examItems, ...deckItems, ...topicItems];
  if (!String(rawQuery || '').trim()) {
    return [...navItems, ...actions, ...examItems.slice(0, 6), ...deckItems.slice(0, 3)];
  }
  return all.filter((item) => matchesKeywordSearch(rawQuery, [item.title, item.sub, ...(item.keywords || [])])).slice(0, 28);
}

function renderPalette() {
  const root = getPaletteRoot();
  if (!isOpen) {
    root.innerHTML = '';
    root.classList.remove('open');
    return;
  }

  root.classList.add('open');
  currentItems = buildItems(query);
  if (activeIndex >= currentItems.length) activeIndex = Math.max(0, currentItems.length - 1);

  const grouped = [];
  const map = new Map();
  currentItems.forEach((item, idx) => {
    if (!map.has(item.group)) {
      const bucket = { group: item.group, rows: [] };
      map.set(item.group, bucket);
      grouped.push(bucket);
    }
    map.get(item.group).rows.push({ item, idx });
  });

  root.innerHTML = `
    <div class="cmdk-backdrop" id="cmdk-backdrop"></div>
    <div class="cmdk-dialog" role="dialog" aria-modal="true" aria-label="Tìm nhanh đề thi và chức năng">
      <div class="cmdk-input-row">
        <span class="text-muted">${icon('search', 18)}</span>
        <input id="cmdk-input" class="cmdk-input" type="text" placeholder="Tìm đề thi, chuyên đề, flashcard, trang..." value="${escapeHtml(query)}" autocomplete="off" />
        <button type="button" class="cmdk-esc" id="cmdk-close-btn" aria-label="Đóng">ESC</button>
      </div>
      <div class="cmdk-list" id="cmdk-list">
        ${grouped.length === 0 ? `
          <div class="cmdk-empty">Không tìm thấy kết quả khớp "${escapeHtml(query)}".</div>
        ` : grouped.map((g) => `
          <div class="cmdk-group-label">${escapeHtml(g.group)}</div>
          ${g.rows.map(({ item, idx }) => `
            <button type="button" class="cmdk-item ${idx === activeIndex ? 'active' : ''}" data-cmdk-idx="${idx}">
              <span class="cmdk-item-icon">${icon(item.ic, 16)}</span>
              <span class="cmdk-item-body">
                <span class="cmdk-item-title">${escapeHtml(item.title)}</span>
                <span class="cmdk-item-sub">${escapeHtml(item.sub || '')}</span>
              </span>
              ${item.badge ? `<span class="badge badge-primary" style="font-size:10.5px;">${escapeHtml(item.badge)}</span>` : ''}
            </button>
          `).join('')}
        `).join('')}
      </div>
      <div class="cmdk-footer">
        <span><kbd>↑</kbd> <kbd>↓</kbd> Di chuyển</span>
        <span><kbd>Enter</kbd> Mở</span>
        <span><kbd>Esc</kbd> Đóng</span>
      </div>
    </div>
  `;

  root.querySelector('#cmdk-backdrop')?.addEventListener('click', closeCommandPalette);
  root.querySelector('#cmdk-close-btn')?.addEventListener('click', closeCommandPalette);

  const inp = root.querySelector('#cmdk-input');
  if (inp) {
    inp.focus();
    inp.setSelectionRange(inp.value.length, inp.value.length);
    inp.addEventListener('input', (e) => {
      query = e.target.value;
      activeIndex = 0;
      renderPalette();
    });
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (currentItems.length) {
          activeIndex = (activeIndex + 1) % currentItems.length;
          updateActiveHighlight(root);
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (currentItems.length) {
          activeIndex = (activeIndex - 1 + currentItems.length) % currentItems.length;
          updateActiveHighlight(root);
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const picked = currentItems[activeIndex];
        if (picked) runPaletteItem(picked);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closeCommandPalette();
      }
    });
  }

  root.querySelectorAll('[data-cmdk-idx]').forEach((btn) => {
    btn.addEventListener('mouseenter', () => {
      activeIndex = Number(btn.dataset.cmdkIdx) || 0;
      updateActiveHighlight(root);
    });
    btn.addEventListener('click', () => {
      const picked = currentItems[Number(btn.dataset.cmdkIdx)];
      if (picked) runPaletteItem(picked);
    });
  });
}

function updateActiveHighlight(root) {
  root.querySelectorAll('[data-cmdk-idx]').forEach((el) => {
    const active = Number(el.dataset.cmdkIdx) === activeIndex;
    el.classList.toggle('active', active);
    if (active) el.scrollIntoView({ block: 'nearest' });
  });
}

function runPaletteItem(item) {
  closeCommandPalette();
  try {
    item.action();
  } catch (err) {
    console.error('Command palette action failed:', err);
  }
}

export function openCommandPalette() {
  if (!state.user) return;
  isOpen = true;
  query = '';
  activeIndex = 0;
  renderPalette();
}

export function closeCommandPalette() {
  isOpen = false;
  renderPalette();
}

export function initCommandPalette() {
  if (initialized) return;
  initialized = true;
  document.addEventListener('keydown', (e) => {
    if (!state.user) return;
    const isModK = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k';
    if (isModK) {
      e.preventDefault();
      if (isOpen) closeCommandPalette();
      else openCommandPalette();
      return;
    }
    if (e.key === 'Escape' && isOpen) {
      e.preventDefault();
      closeCommandPalette();
    }
  });
}
