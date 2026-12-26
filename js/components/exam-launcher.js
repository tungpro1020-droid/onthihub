/**
 * Exam Part-Selection Launcher Modal
 * Lets students pick specific sections (Listening, MCQ, TF/TF4, Short, Writing, Essay),
 * customize duration, shuffle toggle, and instant/exam mode before launching.
 * Partial-section sessions launch with mode='topic' & exam_id=null to preserve full-exam ranking integrity.
 */
import { icon } from '../icons.js';
import { escapeHtml } from '../math.js';
import { state } from '../store.js';
import { openModal, showToast } from '../toast.js';
import { startExamSession } from '../views/exam.js';

export const EXAM_SECTION_DEFS = [
  { key: 'listen', label: 'Listening (Nghe hiểu)', ic: 'headphones' },
  { key: 'mcq', label: 'Trắc nghiệm (A, B, C, D)', ic: 'checkCircle' },
  { key: 'tf', label: 'Đúng / Sai (4 ý & đơn)', ic: 'layers' },
  { key: 'short', label: 'Trả lời ngắn', ic: 'edit' },
  { key: 'writing', label: 'Writing (Viết lại câu)', ic: 'pen' },
  { key: 'essay', label: 'Tự luận (Chấm theo ý)', ic: 'fileText' },
];

export function getQuestionSectionKey(q) {
  if ((q?.audio_url || q?.audio_script || q?.audio_group)) return 'listen';
  if (q?.type === 'mcq') return 'mcq';
  if (q?.type === 'tf' || q?.type === 'tf4') return 'tf';
  if (q?.type === 'short') return 'short';
  if (q?.type === 'writing') return 'writing';
  if (q?.type === 'essay') return 'essay';
  return 'mcq';
}

export function groupQuestionsBySection(questions) {
  const buckets = [];
  for (const def of EXAM_SECTION_DEFS) {
    const items = (questions || []).filter((q) => getQuestionSectionKey(q) === def.key);
    if (items.length) buckets.push({ ...def, items });
  }
  return buckets;
}

export function openExamLauncherModal(examOrId) {
  const exam = typeof examOrId === 'string'
    ? state.exams.find((e) => e.id === examOrId)
    : examOrId;
  if (!exam) return;

  const allQs = state.questions
    .filter((q) => q.exam_id === exam.id)
    .sort((a, b) => (a.question_order || 0) - (b.question_order || 0));

  if (!allQs.length) {
    showToast('Đề thi này chưa có câu hỏi nào.', 'warning');
    return;
  }

  const sections = groupQuestionsBySection(allQs);
  const defaultMinutes = Math.max(5, Number(exam.duration_minutes) || 45);

  openModal({
    title: 'Tùy chọn luyện đề',
    bodyHtml: `
      <div class="flex-col gap-3">
        <div class="card-soft" style="padding:12px 14px;">
          <div class="fw-700 text-sm">${escapeHtml(exam.title)}</div>
          <div class="text-xs text-muted mt-1">Tổng cộng ${allQs.length} câu hỏi • Mặc định ${defaultMinutes} phút</div>
        </div>

        <div>
          <div class="flex items-center justify-between mb-2">
            <span class="field-label" style="margin:0;">1. Chọn phần thi muốn làm</span>
            <div class="flex gap-2">
              <button type="button" class="text-xs fw-600 text-primary" id="el-select-all" style="background:none;border:none;cursor:pointer;padding:0;">Chọn tất cả</button>
              <span class="text-muted text-xs">•</span>
              <button type="button" class="text-xs fw-600 text-muted" id="el-select-none" style="background:none;border:none;cursor:pointer;padding:0;">Bỏ chọn</button>
            </div>
          </div>
          <div class="launcher-sections-grid">
            ${sections.map((sec) => `
              <label class="launcher-sec-item checked">
                <input type="checkbox" class="el-sec-chk" value="${sec.key}" checked />
                <span class="launcher-sec-icon">${icon(sec.ic, 16)}</span>
                <span class="launcher-sec-info">
                  <span class="fw-700 text-sm">${escapeHtml(sec.label)}</span>
                  <span class="text-xs text-muted">${sec.items.length} câu hỏi</span>
                </span>
              </label>
            `).join('')}
          </div>
        </div>

        <div class="grid grid-2" style="gap:12px;">
          <div class="field">
            <label class="field-label" for="el-mode-select">2. Chế độ làm bài</label>
            <select id="el-mode-select" class="select">
              <option value="exam">Thi tính giờ (Chấm sau khi nộp)</option>
              <option value="instant">Luyện tập (Xem giải ngay)</option>
            </select>
          </div>
          <div class="field">
            <label class="field-label" for="el-duration-input">3. Thời gian (phút, 0 = không giới hạn)</label>
            <input id="el-duration-input" class="input" type="number" min="0" max="180" step="5" value="${defaultMinutes}" />
          </div>
        </div>

        <label class="flex items-center gap-2 text-sm" style="cursor:pointer;">
          <input type="checkbox" id="el-shuffle-chk" checked />
          <span>Trộn thứ tự câu & đáp án (giữ nguyên thứ tự từng phần)</span>
        </label>

        <div class="card-soft text-xs text-secondary" id="el-rank-note" style="padding:10px 12px;border-left:3px solid var(--primary);">
          Đang chọn <strong>toàn bộ ${allQs.length} câu</strong> — nộp bài ở chế độ Thi tính giờ sẽ được tính vào Bảng xếp hạng (lần đầu).
        </div>
      </div>
    `,
    footerHtml: `
      <button type="button" class="btn btn-secondary" data-modal-close>Hủy</button>
      <button type="button" class="btn btn-primary" id="el-launch-btn">
        ${icon('play', 15)} Bắt đầu (${allQs.length} câu)
      </button>
    `,
    onMount: (root, close) => {
      const chks = Array.from(root.querySelectorAll('.el-sec-chk'));
      const modeSel = root.querySelector('#el-mode-select');
      const durInp = root.querySelector('#el-duration-input');
      const shuffleChk = root.querySelector('#el-shuffle-chk');
      const rankNote = root.querySelector('#el-rank-note');
      const launchBtn = root.querySelector('#el-launch-btn');

      const syncSummary = () => {
        const pickedKeys = new Set(chks.filter((c) => c.checked).map((c) => c.value));
        chks.forEach((c) => c.closest('.launcher-sec-item')?.classList.toggle('checked', c.checked));
        const selectedQs = allQs.filter((q) => pickedKeys.has(getQuestionSectionKey(q)));
        const isPartial = selectedQs.length < allQs.length;
        const isInstant = modeSel.value === 'instant';

        launchBtn.disabled = selectedQs.length === 0;
        launchBtn.innerHTML = `${icon('play', 15)} Bắt đầu (${selectedQs.length} câu)`;

        if (isInstant) {
          durInp.disabled = true;
          rankNote.innerHTML = 'Chế độ <strong>Luyện tập xem giải ngay</strong>: Không giới hạn giờ, phù hợp ôn từng phần.';
        } else {
          durInp.disabled = false;
          if (isPartial) {
            rankNote.innerHTML = `Đang luyện riêng <strong>${pickedKeys.size}/${sections.length} phần</strong> (${selectedQs.length} câu) — tách thành phiên luyện chuyên đề để không ảnh hưởng lượt thi nguyên đề.`;
          } else {
            rankNote.innerHTML = `Đang chọn <strong>toàn bộ ${allQs.length} câu</strong> — nộp bài ở chế độ Thi tính giờ sẽ được tính vào Bảng xếp hạng (lần đầu).`;
          }
        }
      };

      chks.forEach((c) => c.addEventListener('change', syncSummary));
      modeSel.addEventListener('change', () => {
        if (modeSel.value === 'exam' && Number(durInp.value) === 0) durInp.value = String(defaultMinutes);
        syncSummary();
      });
      root.querySelector('#el-select-all')?.addEventListener('click', () => {
        chks.forEach((c) => { c.checked = true; });
        syncSummary();
      });
      root.querySelector('#el-select-none')?.addEventListener('click', () => {
        chks.forEach((c) => { c.checked = false; });
        syncSummary();
      });

      launchBtn.addEventListener('click', () => {
        const pickedKeys = new Set(chks.filter((c) => c.checked).map((c) => c.value));
        const selectedQs = allQs.filter((q) => pickedKeys.has(getQuestionSectionKey(q)));
        if (!selectedQs.length) return;
        const isPartial = selectedQs.length < allQs.length;
        const isInstant = modeSel.value === 'instant';
        const mins = isInstant ? 0 : Math.max(0, Math.min(180, Number(durInp.value) || 0));
        const doShuffle = Boolean(shuffleChk.checked);
        const secNames = sections.filter((s) => pickedKeys.has(s.key)).map((s) => s.label.split(' (')[0]).join(' + ');

        close();
        startExamSession({
          mode: isPartial ? 'topic' : 'exam',
          exam_id: isPartial ? null : exam.id,
          subject_id: exam.subject_id,
          title: isPartial
            ? `[Chọn phần: ${secNames}] ${exam.title}`
            : (isInstant ? `[Luyện tập] ${exam.title}` : exam.title),
          questions: selectedQs,
          durationSeconds: mins * 60,
          instantFeedback: isInstant,
          shuffleQuestions: doShuffle,
          shuffleOptions: doShuffle,
        });
      });

      syncSummary();
    },
  });
}
