import * as db from '../db.js';
import { icon } from '../icons.js';
import { escapeHtml, renderRichText, stripToPlainPreview } from '../math.js';
import { getSubjectById, getTopicById, navigate, refreshData, state, triggerRender } from '../store.js';
import { confirmDialog, openModal, showToast } from '../toast.js';
import {
  difficultyLabel,
  downloadFile,
  EXAM_TERMS,
  examTermInfo,
  getTf4Parts,
  normalizeKeywordsList,
  normalizeRubricList,
  parseQuickTextQuestions,
  questionTypeLabel,
  uid,
} from '../utils.js';

let adminTab = 'questions'; // 'questions' | 'exams' | 'bulk' | 'subjects'
let filterSub = 'all';
let filterExam = 'all';
let qSearch = '';

// Bulk importer state
let bulkMode = 'text'; // 'text' | 'json'
let bulkSubjectId = 'toan';
let bulkTopicId = '';
let bulkExamId = '';
let bulkDifficulty = 'medium';
let bulkText = '';
let bulkPreview = [];

function openExamModal(existing = null) {
  openModal({
    title: existing ? 'Chỉnh sửa đề thi' : 'Tạo đề thi mới',
    bodyHtml: `
      <form id="exam-modal-form" class="flex-col gap-3">
        <div class="field">
          <label class="field-label">Tên đề thi *</label>
          <input class="input" name="title" required value="${escapeHtml(existing?.title || '')}" placeholder="Ví dụ: Đề thi thử Toán THPT số 02" />
        </div>
        <div class="grid grid-2">
          <div class="field">
            <label class="field-label">Môn học *</label>
            <select class="select" name="subject_id" required>
              ${state.subjects.map((s) => `<option value="${escapeHtml(s.id)}" ${(existing?.subject_id || state.subjects[0]?.id) === s.id ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label class="field-label">Thời gian (phút)</label>
            <input class="input" type="number" name="duration_minutes" min="1" max="300" value="${existing?.duration_minutes || 45}" />
          </div>
        </div>
        <div class="grid grid-2">
          <div class="field">
            <label class="field-label">Độ khó</label>
            <select class="select" name="difficulty">
              <option value="easy" ${existing?.difficulty === 'easy' ? 'selected' : ''}>Dễ</option>
              <option value="medium" ${!existing || existing?.difficulty === 'medium' ? 'selected' : ''}>Trung bình</option>
              <option value="hard" ${existing?.difficulty === 'hard' ? 'selected' : ''}>Khó</option>
            </select>
          </div>
          <div class="field">
            <label class="field-label">Kỳ thi (hiện trong Hệ thống đề thi)</label>
            <select class="select" name="exam_term">
              <option value="">— Không phân kỳ / Đề luyện tập —</option>
              ${EXAM_TERMS.map((t) => `<option value="${t.id}" ${existing?.exam_term === t.id ? 'selected' : ''}>${t.label} — ${t.fullLabel}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="grid grid-2">
          <div class="field">
            <label class="field-label">Khối lớp</label>
            <select class="select" name="grade_level">
              ${['Lớp 12', 'Lớp 11', 'Lớp 10', 'Lớp 9', 'Khác'].map((g) => `<option value="${g}" ${(existing?.grade_level || 'Lớp 12') === g ? 'selected' : ''}>${g}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label class="field-label">Năm</label>
            <input class="input" type="number" name="year" value="${existing?.year || new Date().getFullYear()}" />
          </div>
        </div>
        <div class="grid grid-3" style="gap:10px;">
          <div class="field">
            <label class="field-label">Tỉnh / Thành phố</label>
            <input class="input" name="province" maxlength="80" value="${escapeHtml(existing?.province || '')}" placeholder="VD: TP. Hồ Chí Minh" />
          </div>
          <div class="field">
            <label class="field-label">Tên trường</label>
            <input class="input" name="school" maxlength="120" value="${escapeHtml(existing?.school || '')}" placeholder="VD: THPT Chuyên Lê Quý Đôn" />
          </div>
          <div class="field">
            <label class="field-label">Tag trường (ngắn)</label>
            <input class="input" name="school_short" maxlength="32" value="${escapeHtml(existing?.school_short || '')}" placeholder="VD: LQD - VT" />
          </div>
        </div>
        <div class="field">
          <label class="field-label">Mô tả</label>
          <textarea class="textarea" name="description" style="min-height:76px;" placeholder="Ghi chú phạm vi kiến thức, cấu trúc đề...">${escapeHtml(existing?.description || '')}</textarea>
        </div>
        <div class="field">
          <label class="field-label">Từ khóa tìm kiếm (cách nhau bằng dấu phẩy)</label>
          <textarea class="textarea" name="keywords" style="min-height:64px;" placeholder="Ví dụ: sinh 11, cuối kì 1, CKI, Chuyên LQD, chu kì tim, quang hợp...">${escapeHtml(Array.isArray(existing?.keywords) ? existing.keywords.join(', ') : '')}</textarea>
        </div>
        <div class="field">
          <label class="field-label">Tóm tắt trọng tâm Đề cương (hỗ trợ Markdown <code># ## - **đậm**</code> &amp; LaTeX <code>$...$</code>)</label>
          <textarea class="textarea" name="summary_md" style="min-height:110px;" placeholder="## Kiến thức trọng tâm&#10;- Công thức ...&#10;- Lưu ý ...">${escapeHtml(existing?.summary_md || '')}</textarea>
        </div>
        <label class="flex items-center gap-2 text-sm" style="cursor:pointer;">
          <input type="checkbox" name="is_published" ${existing?.is_published === false ? '' : 'checked'} />
          <span>Công khai đề thi cho học sinh làm bài</span>
        </label>
      </form>
    `,
    footerHtml: `
      <button class="btn btn-secondary" data-modal-close>Hủy</button>
      <button class="btn btn-primary" id="save-exam-btn">${icon('save', 15)} Lưu đề thi</button>
    `,
    onMount: (root, close) => {
      root.querySelector('#save-exam-btn')?.addEventListener('click', async () => {
        const form = root.querySelector('#exam-modal-form');
        const title = form.title.value.trim();
        if (!title) return showToast('Vui lòng nhập tên đề thi.', 'warning');
        try {
          await db.saveExam({
            id: existing?.id,
            title,
            subject_id: form.subject_id.value,
            duration_minutes: Number(form.duration_minutes.value) || 45,
            difficulty: form.difficulty.value,
            grade_level: form.grade_level.value,
            exam_term: form.exam_term.value || null,
            year: Number(form.year.value) || new Date().getFullYear(),
            province: form.province?.value || '',
            school: form.school?.value || '',
            school_short: form.school_short?.value || '',
            description: form.description.value,
            summary_md: form.summary_md?.value || '',
            keywords: normalizeKeywordsList(form.keywords.value),
            is_published: form.is_published.checked,
          });
          await refreshData();
          close();
          showToast(existing ? 'Đã cập nhật đề thi.' : 'Đã tạo đề thi mới!', 'success');
          triggerRender();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    },
  });
}

function openQuestionModal(existing = null) {
  const defaultSub = existing?.subject_id || (filterSub !== 'all' ? filterSub : state.subjects[0]?.id || 'toan');
  const defaultType = existing?.type || 'mcq';
  const defaultOpts = Array.isArray(existing?.options) && existing.options.length === 4
    ? existing.options
    : ['', '', '', ''];

  openModal({
    title: existing ? 'Chỉnh sửa câu hỏi & lời giải' : 'Thêm câu hỏi mới (hỗ trợ LaTeX)',
    wide: true,
    bodyHtml: `
      <div class="editor-split">
        <form id="q-modal-form" class="flex-col gap-3">
          <div class="grid grid-2">
            <div class="field">
              <label class="field-label">Môn học *</label>
              <select class="select" name="subject_id" id="qm-subject">
                ${state.subjects.map((s) => `<option value="${escapeHtml(s.id)}" ${defaultSub === s.id ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label class="field-label">Chuyên đề / Dạng bài</label>
              <select class="select" name="topic_id" id="qm-topic">
                <option value="">— Không gắn —</option>
                ${state.topics.filter((t) => t.subject_id === defaultSub).map((t) => `<option value="${escapeHtml(t.id)}" ${existing?.topic_id === t.id ? 'selected' : ''}>${escapeHtml(t.name)}</option>`).join('')}
              </select>
            </div>
          </div>

          <div class="grid grid-3">
            <div class="field">
              <label class="field-label">Thuộc đề thi</label>
              <select class="select" name="exam_id" id="qm-exam">
                <option value="">— Ngân hàng chung —</option>
                ${state.exams.map((e) => `<option value="${escapeHtml(e.id)}" ${(existing?.exam_id || (filterExam !== 'all' ? filterExam : '')) === e.id ? 'selected' : ''}>${escapeHtml(e.title)}</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label class="field-label">Dạng câu hỏi</label>
              <select class="select" name="type" id="qm-type">
                <option value="mcq" ${defaultType === 'mcq' ? 'selected' : ''}>Trắc nghiệm A-D</option>
                <option value="tf4" ${defaultType === 'tf4' ? 'selected' : ''}>Đúng / Sai (4 ý a–d)</option>
                <option value="tf" ${defaultType === 'tf' ? 'selected' : ''}>Đúng / Sai (1 ý)</option>
                <option value="short" ${defaultType === 'short' ? 'selected' : ''}>Trả lời ngắn</option>
                <option value="writing" ${defaultType === 'writing' ? 'selected' : ''}>Writing — Viết lại câu (Chỉ Tiếng Anh)</option>
                <option value="essay" ${defaultType === 'essay' ? 'selected' : ''}>Tự luận — Chấm theo ý (Mọi môn)</option>
              </select>
            </div>
            <div class="field">
              <label class="field-label">Độ khó</label>
              <select class="select" name="difficulty">
                <option value="easy" ${existing?.difficulty === 'easy' ? 'selected' : ''}>Dễ</option>
                <option value="medium" ${!existing || existing?.difficulty === 'medium' ? 'selected' : ''}>Trung bình</option>
                <option value="hard" ${existing?.difficulty === 'hard' ? 'selected' : ''}>Khó</option>
              </select>
            </div>
          </div>

          <div class="field">
            <label class="field-label">Nội dung câu hỏi * (dùng <code>$...$</code> hoặc <code>$$...$$</code> cho công thức)</label>
            <textarea class="textarea" name="content" id="qm-content" required placeholder="Ví dụ: Tính $\\int_0^1 x^2\\,dx$">${escapeHtml(existing?.content || '')}</textarea>
          </div>

          <div id="qm-options-area"></div>

          <details id="qm-audio-wrap" class="card-soft" style="display:${defaultSub === 'anh' ? 'block' : 'none'};">
            <summary class="fw-700 text-xs text-info" style="cursor:pointer;">Listening Audio (chỉ môn Tiếng Anh — tùy chọn)</summary>
            <div class="flex-col gap-2 mt-2">
              <div class="grid grid-2">
                <div class="field">
                  <label class="field-label">URL file audio (.mp3/.wav)</label>
                  <input class="input" name="audio_url" value="${escapeHtml(existing?.audio_url || '')}" placeholder="https://... hoặc để trống dùng TTS" />
                </div>
                <div class="field">
                  <label class="field-label">Nhóm Listening / Số lần nghe</label>
                  <div class="flex gap-2">
                    <input class="input" name="audio_group" value="${escapeHtml(existing?.audio_group || '')}" placeholder="vd: listen-mock-1" />
                    <input class="input" type="number" name="audio_max_plays" min="0" max="10" value="${existing?.audio_max_plays ?? 2}" style="width:74px;" title="0 = không giới hạn" />
                  </div>
                </div>
              </div>
              <div class="field">
                <label class="field-label">Transcript bài nghe (dùng cho TTS &amp; hiện sau khi nộp bài)</label>
                <textarea class="textarea" name="audio_script" style="min-height:76px;" placeholder="Woman: ...&#10;Man: ...">${escapeHtml(existing?.audio_script || '')}</textarea>
              </div>
            </div>
          </details>

          <div class="field">
            <label class="field-label">Gợi ý (tùy chọn)</label>
            <input class="input" name="hint" value="${escapeHtml(existing?.hint || '')}" placeholder="Mẹo nhỏ để học sinh tự nghĩ trước khi xem giải..." />
          </div>

          <div class="field">
            <label class="field-label">Lời giải chi tiết (hỗ trợ LaTeX & **in đậm**)</label>
            <textarea class="textarea" name="explanation" id="qm-explanation" style="min-height:105px;" placeholder="Trình bày từng bước giải chi tiết...">${escapeHtml(existing?.explanation || '')}</textarea>
          </div>
        </form>

        <div>
          <div class="field-label mb-2">${icon('eye', 14)} Xem trước hiển thị (Live Preview)</div>
          <div class="preview-box" id="qm-preview"></div>
          <div class="card-soft mt-3 text-xs text-muted" style="line-height:1.65;">
            <strong>Mẹo gõ công thức nhanh:</strong><br/>
            • Phân số: <code>$\\frac{a}{b}$</code><br/>
            • Căn bậc hai: <code>$\\sqrt{x+1}$</code><br/>
            • Tích phân: <code>$\\int_0^1 f(x)\\,dx$</code><br/>
            • Đạo hàm: <code>$f'(x)$</code> • Mũ: <code>$x^{2n}$</code><br/>
            • Công thức hóa: <code>$\\text{H}_2\\text{SO}_4$</code>
          </div>
        </div>
      </div>
    `,
    footerHtml: `
      <button class="btn btn-secondary" data-modal-close>Hủy</button>
      <button class="btn btn-primary" id="save-q-btn">${icon('save', 15)} Lưu câu hỏi</button>
    `,
    onMount: (root, close) => {
      const form = root.querySelector('#q-modal-form');
      const subSel = root.querySelector('#qm-subject');
      const topicSel = root.querySelector('#qm-topic');
      const typeSel = root.querySelector('#qm-type');
      const optArea = root.querySelector('#qm-options-area');
      const previewEl = root.querySelector('#qm-preview');

      let curOpts = [...defaultOpts];
      let curCorrect = existing?.correct_answer ?? (defaultType === 'mcq' ? '0' : defaultType === 'tf' ? 'true' : '');
      let curRubric = Array.isArray(existing?.essay_rubric) && existing.essay_rubric.length
        ? existing.essay_rubric.map((r, i) => ({
            id: r.id || `c${i + 1}`,
            label: r.label || '',
            keywords: Array.isArray(r.keywords) ? r.keywords.join(', ') : String(r.keywords || ''),
            min_hits: Number(r.min_hits) || 1,
            weight: Number(r.weight) || 1,
          }))
        : [{ id: 'c1', label: '', keywords: '', min_hits: 1, weight: 1 }];

      const renderTypeInputs = () => {
        const t = typeSel.value;
        if (t === 'mcq') {
          optArea.innerHTML = `
            <div class="flex-col gap-2">
              <div class="field-label">Các lựa chọn & chọn đáp án đúng</div>
              ${[0, 1, 2, 3].map((i) => `
                <div class="flex items-center gap-2">
                  <input type="radio" name="mcq_correct" value="${i}" ${String(curCorrect) === String(i) ? 'checked' : ''} title="Đặt làm đáp án đúng" />
                  <span class="fw-700 text-sm" style="width:20px;">${'ABCD'[i]}.</span>
                  <input class="input" data-opt-idx="${i}" value="${escapeHtml(curOpts[i] || '')}" placeholder="Nội dung đáp án ${'ABCD'[i]}" />
                </div>
              `).join('')}
            </div>
          `;
          optArea.querySelectorAll('[data-opt-idx]').forEach((inp) => {
            inp.addEventListener('input', () => {
              curOpts[Number(inp.dataset.optIdx)] = inp.value;
              updatePreview();
            });
          });
          optArea.querySelectorAll('[name="mcq_correct"]').forEach((rad) => {
            rad.addEventListener('change', () => {
              curCorrect = rad.value;
              updatePreview();
            });
          });
        } else if (t === 'tf4') {
          const parts = getTf4Parts(curCorrect);
          curCorrect = parts.map((p) => p || 'T').join(',');
          const updatedParts = curCorrect.split(',');
          optArea.innerHTML = `
            <div class="flex-col gap-2">
              <div class="field-label">4 nhận định a, b, c, d & đáp án Đúng/Sai tương ứng</div>
              ${[0, 1, 2, 3].map((i) => `
                <div class="flex items-center gap-2">
                  <span class="fw-700 text-sm" style="width:20px;">${'abcd'[i]})</span>
                  <input class="input" data-tf4-text="${i}" value="${escapeHtml(curOpts[i] || '')}" placeholder="Nội dung ý ${'abcd'[i]}" />
                  <select class="select" data-tf4-ans="${i}" style="width:105px;flex-shrink:0;">
                    <option value="T" ${updatedParts[i] === 'T' ? 'selected' : ''}>Đúng</option>
                    <option value="F" ${updatedParts[i] === 'F' ? 'selected' : ''}>Sai</option>
                  </select>
                </div>
              `).join('')}
            </div>
          `;
          optArea.querySelectorAll('[data-tf4-text]').forEach((inp) => {
            inp.addEventListener('input', () => {
              curOpts[Number(inp.dataset.tf4Text)] = inp.value;
              updatePreview();
            });
          });
          optArea.querySelectorAll('[data-tf4-ans]').forEach((sel) => {
            sel.addEventListener('change', () => {
              const arr = getTf4Parts(curCorrect).map((p) => p || 'T');
              arr[Number(sel.dataset.tf4Ans)] = sel.value;
              curCorrect = arr.join(',');
              updatePreview();
            });
          });
        } else if (t === 'tf') {
          if (curCorrect !== 'true' && curCorrect !== 'false') curCorrect = 'true';
          optArea.innerHTML = `
            <div class="field">
              <label class="field-label">Đáp án đúng</label>
              <select class="select" id="qm-tf-ans">
                <option value="true" ${curCorrect === 'true' ? 'selected' : ''}>Đúng</option>
                <option value="false" ${curCorrect === 'false' ? 'selected' : ''}>Sai</option>
              </select>
            </div>
          `;
          optArea.querySelector('#qm-tf-ans')?.addEventListener('change', (e) => {
            curCorrect = e.target.value;
            updatePreview();
          });
        } else if (t === 'writing') {
          optArea.innerHTML = `
            <div class="field">
              <label class="field-label">Các câu viết lại đúng được chấp nhận (cách nhau bằng dấu <code>|</code>)</label>
              <textarea class="textarea" id="qm-writing-ans" style="min-height:84px;" placeholder="She hasn't had a health check-up for three years.|She has not had any health check-up for three years.">${escapeHtml(curCorrect || '')}</textarea>
              <div class="text-xs text-muted mt-1">Hệ thống tự chấm bỏ qua hoa/thường, dấu câu, viết tắt và gọi AI rà soát nếu có API key.</div>
            </div>
          `;
          optArea.querySelector('#qm-writing-ans')?.addEventListener('input', (e) => {
            curCorrect = e.target.value;
            updatePreview();
          });
        } else if (t === 'essay') {
          optArea.innerHTML = `
            <div class="flex-col gap-3">
              <div class="field">
                <label class="field-label">Đáp án tham khảo / bài mẫu</label>
                <textarea class="textarea" id="qm-essay-model" style="min-height:76px;" placeholder="Nhập đáp án mẫu ngắn gọn để học sinh đối chiếu sau khi nộp...">${escapeHtml(curCorrect || '')}</textarea>
              </div>
              <div class="card-soft" style="padding:12px;">
                <div class="flex items-center justify-between mb-2">
                  <span class="field-label" style="margin:0;">Barem chấm theo ý (${curRubric.length} tiêu chí)</span>
                  <button type="button" class="btn btn-soft btn-sm" id="qm-add-rubric-btn">${icon('plus', 13)} Thêm ý</button>
                </div>
                <div class="flex-col gap-2" id="qm-rubric-rows">
                  ${curRubric.map((r, i) => `
                    <div class="essay-admin-row" data-ridx="${i}">
                      <div class="flex gap-2 items-center">
                        <input class="input" data-rfield="label" value="${escapeHtml(r.label)}" placeholder="Tên ý ${i + 1} (vd: Nêu khái niệm quang hợp)" style="flex:1;" />
                        <input class="input" type="number" step="0.5" min="0.5" max="10" data-rfield="weight" value="${r.weight}" title="Trọng số điểm" style="width:74px;" />
                        <input class="input" type="number" min="1" max="10" data-rfield="min_hits" value="${r.min_hits}" title="Số từ khóa tối thiểu" style="width:66px;" />
                        ${curRubric.length > 1 ? `<button type="button" class="btn-icon" data-rdel="${i}" title="Xóa ý">${icon('trash', 14)}</button>` : ''}
                      </div>
                      <input class="input mt-1" data-rfield="keywords" value="${escapeHtml(r.keywords)}" placeholder="Từ khóa (cách dấu phẩy): quang hợp, chất hữu cơ, ánh sáng..." />
                    </div>
                  `).join('')}
                </div>
                <div class="text-xs text-muted mt-2">Cột số: <strong>Trọng số</strong> | <strong>Số từ khóa tối thiểu cần khớp</strong>. Hệ thống tự bỏ dấu tiếng Việt &amp; hoa/thường khi đối chiếu.</div>
              </div>
            </div>
          `;
          optArea.querySelector('#qm-essay-model')?.addEventListener('input', (e) => {
            curCorrect = e.target.value;
            updatePreview();
          });
          optArea.querySelector('#qm-add-rubric-btn')?.addEventListener('click', () => {
            curRubric.push({ id: `c${curRubric.length + 1}`, label: '', keywords: '', min_hits: 1, weight: 1 });
            renderTypeInputs();
            updatePreview();
          });
          optArea.querySelectorAll('[data-rdel]').forEach((btn) => {
            btn.addEventListener('click', () => {
              curRubric.splice(Number(btn.dataset.rdel), 1);
              renderTypeInputs();
              updatePreview();
            });
          });
          optArea.querySelectorAll('.essay-admin-row [data-rfield]').forEach((inp) => {
            inp.addEventListener('input', () => {
              const idx = Number(inp.closest('.essay-admin-row')?.dataset.ridx);
              const f = inp.dataset.rfield;
              if (curRubric[idx]) {
                curRubric[idx][f] = (f === 'weight' || f === 'min_hits') ? Number(inp.value) || 1 : inp.value;
              }
              updatePreview();
            });
          });
        } else {
          optArea.innerHTML = `
            <div class="field">
              <label class="field-label">Đáp án chấp nhận (nhiều cách viết cách nhau bằng dấu <code>|</code>)</label>
              <input class="input" id="qm-short-ans" value="${escapeHtml(curCorrect || '')}" placeholder="Ví dụ: 0.4|0,4|2/5" />
            </div>
          `;
          optArea.querySelector('#qm-short-ans')?.addEventListener('input', (e) => {
            curCorrect = e.target.value;
            updatePreview();
          });
        }
      };

      const updatePreview = () => {
        const content = form.content.value || '*(Nội dung câu hỏi sẽ hiển thị ở đây...)*';
        const exp = form.explanation.value || '';
        const t = typeSel.value;
        previewEl.innerHTML = `
          <div class="badge badge-primary mb-2">${questionTypeLabel(t)}</div>
          <div class="rich-text fw-600 mb-3" style="font-size:15px;">${renderRichText(content)}</div>
          ${t === 'mcq' ? `
            <div class="flex-col gap-1 mb-3">
              ${curOpts.map((o, i) => `
                <div class="card-soft flex gap-2 items-center" style="padding:8px 10px;${String(curCorrect) === String(i) ? 'border-color:var(--success);background:var(--success-soft);' : ''}">
                  <span class="fw-700 text-xs">${'ABCD'[i]}.</span>
                  <span class="rich-text text-sm">${renderRichText(o || '...')}</span>
                </div>
              `).join('')}
            </div>
          ` : t === 'tf4' ? `
            <div class="flex-col gap-1 mb-3">
              ${(() => {
                const parts = getTf4Parts(curCorrect);
                return [0, 1, 2, 3].map((i) => `
                  <div class="card-soft flex justify-between gap-2 items-center" style="padding:8px 10px;">
                    <span class="rich-text text-sm"><strong>${'abcd'[i]})</strong> ${renderRichText(curOpts[i] || '...')}</span>
                    <span class="badge ${parts[i] === 'T' ? 'badge-success' : 'badge-danger'}">${parts[i] === 'T' ? 'Đúng' : 'Sai'}</span>
                  </div>
                `).join('');
              })()}
            </div>
          ` : `
            <div class="card-soft mb-3 text-sm" style="padding:8px 10px;border-color:var(--success);background:var(--success-soft);">
              <strong>Đáp án:</strong> ${escapeHtml(t === 'tf' ? (curCorrect === 'true' ? 'Đúng' : 'Sai') : (curCorrect || '...'))}
            </div>
          `}
          ${exp ? `
            <div class="card-soft" style="border-left:3px solid var(--primary);">
              <div class="text-xs fw-700 text-primary mb-1">Lời giải</div>
              <div class="rich-text text-sm">${renderRichText(exp)}</div>
            </div>
          ` : ''}
        `;
      };

      subSel.addEventListener('change', () => {
        const topics = state.topics.filter((t) => t.subject_id === subSel.value);
        topicSel.innerHTML = `<option value="">— Không gắn —</option>` + topics.map((t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.name)}</option>`).join('');
        const audioWrap = root.querySelector('#qm-audio-wrap');
        if (audioWrap) audioWrap.style.display = subSel.value === 'anh' ? 'block' : 'none';
        if (subSel.value !== 'anh' && typeSel.value === 'writing') {
          typeSel.value = 'short';
          curCorrect = '';
          renderTypeInputs();
          updatePreview();
          showToast('Dạng Writing chỉ dành cho môn Tiếng Anh — đã chuyển về Trả lời ngắn.', 'info');
        }
      });
      typeSel.addEventListener('change', () => {
        if (typeSel.value === 'writing' && subSel.value !== 'anh') {
          typeSel.value = 'short';
          showToast('Dạng Writing (viết lại câu) chỉ hỗ trợ cho môn Tiếng Anh!', 'warning');
          return;
        }
        curCorrect = typeSel.value === 'mcq' ? '0' : typeSel.value === 'tf4' ? 'T,T,T,T' : typeSel.value === 'tf' ? 'true' : '';
        renderTypeInputs();
        updatePreview();
      });
      form.content.addEventListener('input', updatePreview);
      form.explanation.addEventListener('input', updatePreview);

      renderTypeInputs();
      updatePreview();

      root.querySelector('#save-q-btn')?.addEventListener('click', async () => {
        const content = form.content.value.trim();
        if (!content) return showToast('Vui lòng nhập nội dung câu hỏi.', 'warning');
        if ((typeSel.value === 'short' || typeSel.value === 'writing') && !String(curCorrect).trim()) {
          return showToast('Vui lòng nhập đáp án đúng / câu mẫu được chấp nhận.', 'warning');
        }
        if (typeSel.value === 'writing' && subSel.value !== 'anh') {
          return showToast('Dạng Writing chỉ hỗ trợ cho môn Tiếng Anh.', 'warning');
        }
        try {
          await db.saveQuestion({
            id: existing?.id,
            subject_id: subSel.value,
            topic_id: topicSel.value || null,
            exam_id: form.exam_id.value || null,
            question_order: existing?.question_order || (state.questions.length + 1),
            type: typeSel.value,
            difficulty: form.difficulty.value,
            content,
            options: (typeSel.value === 'mcq' || typeSel.value === 'tf4') ? curOpts : [],
            correct_answer: String(curCorrect),
            explanation: form.explanation.value,
            hint: form.hint.value,
            audio_url: form.audio_url?.value || '',
            audio_group: form.audio_group?.value || '',
            audio_max_plays: Number(form.audio_max_plays?.value ?? 2),
            audio_script: form.audio_script?.value || '',
            essay_rubric: typeSel.value === 'essay' ? normalizeRubricList(curRubric) : [],
            is_published: true,
          });
          await refreshData();
          close();
          showToast(existing ? 'Đã cập nhật câu hỏi!' : 'Đã thêm câu hỏi mới!', 'success');
          triggerRender();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    },
  });
}

function openSubjectModal(existing = null) {
  openModal({
    title: existing ? 'Sửa môn học' : 'Thêm môn học mới',
    bodyHtml: `
      <form id="sub-form" class="flex-col gap-3">
        <div class="grid grid-2">
          <div class="field">
            <label class="field-label">Tên môn *</label>
            <input class="input" name="name" required value="${escapeHtml(existing?.name || '')}" placeholder="Ví dụ: Sinh học" />
          </div>
          <div class="field">
            <label class="field-label">Mã môn *</label>
            <input class="input" name="code" required value="${escapeHtml(existing?.code || '')}" placeholder="BIO" />
          </div>
        </div>
        <div class="field">
          <label class="field-label">Màu sắc</label>
          <input class="input" type="color" name="color" value="${escapeHtml(existing?.color || '#4F46E5')}" style="height:42px;padding:4px;" />
        </div>
        <div class="field">
          <label class="field-label">Mô tả</label>
          <input class="input" name="description" value="${escapeHtml(existing?.description || '')}" placeholder="Mô tả ngắn nội dung môn..." />
        </div>
      </form>
    `,
    footerHtml: `<button class="btn btn-secondary" data-modal-close>Hủy</button><button class="btn btn-primary" id="save-sub-btn">Lưu môn học</button>`,
    onMount: (root, close) => {
      root.querySelector('#save-sub-btn')?.addEventListener('click', async () => {
        const f = root.querySelector('#sub-form');
        const name = f.name.value.trim();
        if (!name) return showToast('Vui lòng nhập tên môn học.', 'warning');
        await db.saveSubject({
          id: existing?.id || name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').slice(0, 20) || uid('sub'),
          name,
          code: f.code.value.trim() || 'SUB',
          color: f.color.value,
          description: f.description.value,
          icon: existing?.icon || 'book',
          sort_order: existing?.sort_order ?? state.subjects.length + 1,
        });
        await refreshData();
        close();
        showToast('Đã lưu môn học!', 'success');
        triggerRender();
      });
    },
  });
}

function openTopicModal(subjectId, existing = null) {
  openModal({
    title: existing ? 'Sửa chuyên đề' : 'Thêm chuyên đề / dạng bài mới',
    bodyHtml: `
      <form id="topic-form" class="flex-col gap-3">
        <div class="field">
          <label class="field-label">Môn học</label>
          <select class="select" name="subject_id">
            ${state.subjects.map((s) => `<option value="${escapeHtml(s.id)}" ${(existing?.subject_id || subjectId) === s.id ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label class="field-label">Tên chuyên đề / dạng bài *</label>
          <input class="input" name="name" required value="${escapeHtml(existing?.name || '')}" placeholder="Ví dụ: Hình học không gian" />
        </div>
        <div class="field">
          <label class="field-label">Mô tả</label>
          <input class="input" name="description" value="${escapeHtml(existing?.description || '')}" placeholder="Ghi chú phạm vi kiến thức..." />
        </div>
        <div class="field">
          <label class="field-label">Từ khóa tìm kiếm (cách nhau bằng dấu phẩy)</label>
          <textarea class="textarea" name="keywords" style="min-height:64px;" placeholder="Ví dụ: quang hợp, pha sáng, pha tối, chu trình calvin, C3 C4...">${escapeHtml(Array.isArray(existing?.keywords) ? existing.keywords.join(', ') : '')}</textarea>
        </div>
      </form>
    `,
    footerHtml: `<button class="btn btn-secondary" data-modal-close>Hủy</button><button class="btn btn-primary" id="save-topic-btn">Lưu chuyên đề</button>`,
    onMount: (root, close) => {
      root.querySelector('#save-topic-btn')?.addEventListener('click', async () => {
        const f = root.querySelector('#topic-form');
        const name = f.name.value.trim();
        if (!name) return showToast('Vui lòng nhập tên chuyên đề.', 'warning');
        await db.saveTopic({
          id: existing?.id,
          subject_id: f.subject_id.value,
          name,
          description: f.description.value,
          keywords: normalizeKeywordsList(f.keywords.value),
          sort_order: existing?.sort_order ?? state.topics.length + 1,
        });
        await refreshData();
        close();
        showToast('Đã lưu chuyên đề!', 'success');
        triggerRender();
      });
    },
  });
}

export function renderAdminView() {
  if (state.user?.role !== 'admin') {
    return `
      <div class="card empty-state">
        <div class="empty-icon" style="background:var(--danger-soft);color:var(--danger);">${icon('lock', 26)}</div>
        <h2 class="empty-title">Khu vực chỉ dành cho Quản trị viên</h2>
        <p class="empty-desc">Tài khoản hiện tại là học sinh. Nếu đây là dự án Supabase của bạn, hãy chạy lệnh cấp quyền admin trong <code>supabase/schema.sql</code>.</p>
        <button class="btn btn-primary mt-2" id="admin-back-dash">Quay về Tổng quan</button>
      </div>
    `;
  }

  const filteredQs = state.questions.filter((q) => {
    if (filterSub !== 'all' && q.subject_id !== filterSub) return false;
    if (filterExam !== 'all' && q.exam_id !== filterExam) return false;
    if (qSearch && !`${q.content} ${q.explanation}`.toLowerCase().includes(qSearch.toLowerCase())) return false;
    return true;
  });

  return `
    <div class="page-header">
      <div>
        <h1 class="page-title">Trang Quản trị Đề thi (Admin Studio)</h1>
        <p class="page-subtitle">Nhập đề, soạn lời giải có xem trước LaTeX trực tiếp, nhập hàng loạt và sao lưu dữ liệu.</p>
      </div>
      <div class="flex gap-2 flex-wrap">
        <button class="btn btn-secondary btn-sm" id="export-backup-btn">${icon('download', 15)} Sao lưu JSON</button>
        <button class="btn btn-secondary btn-sm" id="admin-new-exam-btn">${icon('plus', 15)} Tạo đề mới</button>
        <button class="btn btn-primary btn-sm" id="admin-new-q-btn">${icon('plus', 15)} Thêm câu hỏi</button>
      </div>
    </div>

    <div class="grid grid-4 mb-4">
      <div class="card kpi-card"><div><div class="kpi-label">Ngân hàng câu hỏi</div><div class="kpi-value">${state.questions.length}</div></div><div class="kpi-icon" style="background:var(--primary-soft);color:var(--primary);">${icon('fileText', 20)}</div></div>
      <div class="card kpi-card"><div><div class="kpi-label">Đề thi</div><div class="kpi-value">${state.exams.length}</div></div><div class="kpi-icon" style="background:var(--info-soft);color:var(--info);">${icon('book', 20)}</div></div>
      <div class="card kpi-card"><div><div class="kpi-label">Môn / Chuyên đề</div><div class="kpi-value">${state.subjects.length} / ${state.topics.length}</div></div><div class="kpi-icon" style="background:var(--success-soft);color:var(--success);">${icon('layers', 20)}</div></div>
      <div class="card kpi-card"><div><div class="kpi-label">Tài khoản đăng ký</div><div class="kpi-value">${state.userCount || 1}</div></div><div class="kpi-icon" style="background:var(--warning-soft);color:var(--warning);">${icon('user', 20)}</div></div>
    </div>

    <div class="tabs mb-4">
      <button class="tab-btn ${adminTab === 'questions' ? 'active' : ''}" data-admin-tab="questions">${icon('fileText', 15)} Câu hỏi (${state.questions.length})</button>
      <button class="tab-btn ${adminTab === 'exams' ? 'active' : ''}" data-admin-tab="exams">${icon('book', 15)} Đề thi (${state.exams.length})</button>
      <button class="tab-btn ${adminTab === 'bulk' ? 'active' : ''}" data-admin-tab="bulk">${icon('upload', 15)} Nhập hàng loạt</button>
      <button class="tab-btn ${adminTab === 'subjects' ? 'active' : ''}" data-admin-tab="subjects">${icon('layers', 15)} Môn & Dạng bài</button>
    </div>

    ${adminTab === 'questions' ? `
      <div class="flex items-center gap-2 flex-wrap mb-3">
        <select class="select" id="admin-filter-sub" style="width:auto;min-width:150px;">
          <option value="all">Tất cả môn</option>
          ${state.subjects.map((s) => `<option value="${escapeHtml(s.id)}" ${filterSub === s.id ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}
        </select>
        <select class="select" id="admin-filter-exam" style="width:auto;min-width:200px;max-width:300px;">
          <option value="all">Tất cả đề thi</option>
          ${state.exams.map((e) => `<option value="${escapeHtml(e.id)}" ${filterExam === e.id ? 'selected' : ''}>${escapeHtml(e.title)}</option>`).join('')}
        </select>
        <input class="input" id="admin-q-search" value="${escapeHtml(qSearch)}" placeholder="Tìm câu hỏi, lời giải..." style="max-width:260px;" />
      </div>

      <div class="flex-col gap-2">
        ${filteredQs.length === 0 ? `<div class="card empty-state"><p class="empty-title">Chưa có câu hỏi nào</p></div>` : filteredQs.map((q, i) => {
          const sub = getSubjectById(q.subject_id);
          const topic = getTopicById(q.topic_id);
          const diff = difficultyLabel(q.difficulty);
          return `
            <div class="admin-q-item">
              <div style="flex:1;min-width:0;">
                <div class="flex items-center gap-2 flex-wrap mb-1">
                  <span class="fw-700 text-xs text-muted">#${i + 1}</span>
                  ${sub ? `<span class="badge badge-neutral">${escapeHtml(sub.name)}</span>` : ''}
                  ${topic ? `<span class="badge badge-primary">${escapeHtml(topic.name)}</span>` : ''}
                  <span class="badge ${diff.cls}">${diff.label}</span>
                  <span class="badge badge-info">${q.type.toUpperCase()}</span>
                  ${q.type === 'essay' && Array.isArray(q.essay_rubric) && q.essay_rubric.length ? `<span class="badge badge-primary">${q.essay_rubric.length} ý rubric</span>` : ''}
                  ${(q.audio_url || q.audio_script || q.audio_group) ? `<span class="badge badge-success">${icon('headphones', 11)} AUDIO</span>` : ''}
                </div>
                <div class="rich-text fw-600 text-sm">${renderRichText(q.content)}</div>
                ${q.explanation ? `<div class="text-xs text-muted mt-1">Có lời giải: ${escapeHtml(stripToPlainPreview(q.explanation, 90))}</div>` : `<div class="text-xs text-danger mt-1">Chưa có lời giải</div>`}
              </div>
              <div class="flex gap-1">
                <button class="btn-icon" data-edit-q="${escapeHtml(q.id)}" title="Sửa câu hỏi">${icon('edit', 16)}</button>
                <button class="btn-icon" data-del-q="${escapeHtml(q.id)}" title="Xóa câu hỏi">${icon('trash', 16)}</button>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    ` : adminTab === 'exams' ? `
      <div class="card">
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Đề thi</th>
                <th>Môn</th>
                <th>Số câu</th>
                <th>Thời gian</th>
                <th>Trạng thái</th>
                <th style="text-align:right;">Hành động</th>
              </tr>
            </thead>
            <tbody>
              ${state.exams.map((e) => {
                const sub = getSubjectById(e.subject_id);
                const cnt = state.questions.filter((q) => q.exam_id === e.id).length;
                return `
                  <tr>
                    <td>
                      <div class="fw-700">${escapeHtml(e.title)}</div>
                      <div class="text-xs text-muted flex items-center gap-1 flex-wrap mt-1">
                        <span>${escapeHtml(e.grade_level || '')}</span>
                        ${e.exam_term ? `<span class="badge ${examTermInfo(e.exam_term).cls}" style="font-size:10px;padding:1px 6px;">${examTermInfo(e.exam_term).label}</span>` : ''}
                        ${(e.school_short || e.school) ? `<span class="school-tag" style="padding:1px 7px;font-size:10px;">${escapeHtml(e.school_short || e.school)}</span>` : ''}
                        <span>• ${e.year || ''}</span>
                        ${Array.isArray(e.keywords) && e.keywords.length ? `<span class="badge badge-neutral" style="font-size:10px;padding:1px 6px;">${e.keywords.length} từ khóa</span>` : ''}
                      </div>
                    </td>
                    <td>${sub ? `<span class="badge badge-neutral">${escapeHtml(sub.name)}</span>` : '—'}</td>
                    <td class="fw-700">${cnt} câu</td>
                    <td>${e.duration_minutes} phút</td>
                    <td><span class="badge ${e.is_published !== false ? 'badge-success' : 'badge-warning'}">${e.is_published !== false ? 'Đang mở' : 'Bản nháp'}</span></td>
                    <td style="text-align:right;white-space:nowrap;">
                      <button class="btn btn-secondary btn-sm" data-view-exam-qs="${escapeHtml(e.id)}">Câu hỏi</button>
                      <button class="btn-icon" data-edit-exam="${escapeHtml(e.id)}" title="Sửa">${icon('edit', 16)}</button>
                      <button class="btn-icon" data-del-exam="${escapeHtml(e.id)}" title="Xóa">${icon('trash', 16)}</button>
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    ` : adminTab === 'bulk' ? `
      <div class="card">
        <div class="flex items-center justify-between flex-wrap gap-3 mb-4">
          <div>
            <h2 class="section-title">Nhập đề thi & lời giải hàng loạt</h2>
            <p class="text-xs text-muted" style="margin:3px 0 0;">Hỗ trợ dán văn bản theo mẫu hoặc tải file <code>.json</code> (xem <code>sample-data/mau-nhap-de.json</code>).</p>
          </div>
          <div class="tabs">
            <button class="tab-btn ${bulkMode === 'text' ? 'active' : ''}" data-bulk-mode="text">Dán văn bản nhanh</button>
            <button class="tab-btn ${bulkMode === 'json' ? 'active' : ''}" data-bulk-mode="json">Nhập file JSON</button>
          </div>
        </div>

        <div class="grid grid-4 mb-3">
          <div class="field">
            <label class="field-label">Môn học mặc định</label>
            <select class="select" id="bulk-sub">
              ${state.subjects.map((s) => `<option value="${escapeHtml(s.id)}" ${bulkSubjectId === s.id ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label class="field-label">Chuyên đề mặc định</label>
            <select class="select" id="bulk-topic">
              <option value="">— Không gắn —</option>
              ${state.topics.filter((t) => t.subject_id === bulkSubjectId).map((t) => `<option value="${escapeHtml(t.id)}" ${bulkTopicId === t.id ? 'selected' : ''}>${escapeHtml(t.name)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label class="field-label">Gắn vào đề thi</label>
            <select class="select" id="bulk-exam">
              <option value="">— Ngân hàng chung —</option>
              ${state.exams.map((e) => `<option value="${escapeHtml(e.id)}" ${bulkExamId === e.id ? 'selected' : ''}>${escapeHtml(e.title)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label class="field-label">Độ khó mặc định</label>
            <select class="select" id="bulk-diff">
              <option value="easy" ${bulkDifficulty === 'easy' ? 'selected' : ''}>Dễ</option>
              <option value="medium" ${bulkDifficulty === 'medium' ? 'selected' : ''}>Trung bình</option>
              <option value="hard" ${bulkDifficulty === 'hard' ? 'selected' : ''}>Khó</option>
            </select>
          </div>
        </div>

        ${bulkMode === 'text' ? `
          <div class="field mb-3">
            <label class="field-label">Dán danh sách câu hỏi (cú pháp: Câu: / A. B. C. D. / Đáp án: / Lời giải:)</label>
            <textarea class="textarea mono" id="bulk-text-input" style="min-height:220px;font-size:13px;" placeholder="Câu 1: Đạo hàm của $y = x^2$ là:&#10;A. $y' = x$&#10;B. $y' = 2x$&#10;C. $y' = x^2$&#10;D. $y' = 2$&#10;Đáp án: B&#10;Lời giải: Áp dụng công thức $(x^n)' = nx^{n-1}$.">${escapeHtml(bulkText)}</textarea>
          </div>
          <div class="flex gap-2 flex-wrap mb-4">
            <button class="btn btn-secondary" id="bulk-parse-btn">${icon('eye', 15)} Phân tích & Xem trước</button>
            <button class="btn btn-ghost" id="bulk-sample-btn">Chèn văn bản mẫu</button>
            ${bulkPreview.length > 0 ? `<button class="btn btn-primary" id="bulk-commit-btn">${icon('save', 15)} Lưu ${bulkPreview.length} câu hỏi</button>` : ''}
          </div>
        ` : `
          <div class="card-soft mb-3 flex items-center justify-between flex-wrap gap-3">
            <div>
              <div class="fw-700 text-sm">Chọn file JSON câu hỏi hoặc đề thi</div>
              <div class="text-xs text-muted">Hỗ trợ cả định dạng <code>{"exam": {...}, "questions": [...]}</code> hoặc mảng <code>[...]</code>.</div>
            </div>
            <input type="file" accept=".json,application/json" id="bulk-json-file" class="input" style="max-width:280px;" />
          </div>
          ${bulkPreview.length > 0 ? `<button class="btn btn-primary mb-3" id="bulk-commit-btn">${icon('save', 15)} Lưu ${bulkPreview.length} câu từ file JSON</button>` : ''}
        `}

        ${bulkPreview.length > 0 ? `
          <div class="flex-col gap-2">
            <div class="fw-700 text-sm text-success">Đã nhận diện ${bulkPreview.length} câu hỏi hợp lệ — Xem trước:</div>
            ${bulkPreview.map((q, i) => `
              <div class="card-soft">
                <div class="flex gap-2 items-center mb-1">
                  <span class="badge badge-primary">Câu ${i + 1}</span>
                  <span class="badge badge-info">${q.type.toUpperCase()}</span>
                  <span class="badge badge-success">Đáp án: ${escapeHtml(q.type === 'mcq' ? 'ABCD'[Number(q.correct_answer)] || q.correct_answer : q.correct_answer)}</span>
                </div>
                <div class="rich-text text-sm fw-600">${renderRichText(q.content)}</div>
                ${q.explanation ? `<div class="rich-text text-xs text-muted mt-1">Lời giải: ${renderRichText(q.explanation)}</div>` : ''}
              </div>
            `).join('')}
          </div>
        ` : ''}
      </div>
    ` : `
      <div class="flex justify-between items-center mb-3 flex-wrap gap-2">
        <span class="text-sm text-muted">Quản lý danh mục môn học và các dạng bài (chuyên đề) để học sinh lọc khi ôn tập.</span>
        <button class="btn btn-primary btn-sm" id="admin-new-sub-btn">${icon('plus', 15)} Thêm môn học</button>
      </div>
      <div class="grid grid-2">
        ${state.subjects.map((sub) => {
          const topics = state.topics.filter((t) => t.subject_id === sub.id);
          return `
            <div class="card">
              <div class="flex items-center justify-between gap-2 mb-3">
                <div class="flex items-center gap-2">
                  <span class="subject-dot" style="background:${escapeHtml(sub.color)};width:12px;height:12px;"></span>
                  <span class="fw-700" style="font-size:16px;">${escapeHtml(sub.name)}</span>
                  <span class="badge badge-neutral">${escapeHtml(sub.code)}</span>
                </div>
                <div class="flex gap-1">
                  <button class="btn btn-soft btn-sm" data-add-topic="${escapeHtml(sub.id)}">${icon('plus', 13)} Dạng bài</button>
                  <button class="btn-icon" data-edit-sub="${escapeHtml(sub.id)}">${icon('edit', 15)}</button>
                  <button class="btn-icon" data-del-sub="${escapeHtml(sub.id)}">${icon('trash', 15)}</button>
                </div>
              </div>
              <div class="flex-col gap-2">
                ${topics.length === 0 ? `<div class="text-xs text-muted">Chưa có chuyên đề nào.</div>` : topics.map((t) => `
                  <div class="card-soft" style="padding:9px 12px;">
                    <div class="flex items-center justify-between gap-2">
                      <div>
                        <div class="fw-600 text-sm">${escapeHtml(t.name)}</div>
                        <div class="text-xs text-muted">${state.questions.filter((q) => q.topic_id === t.id).length} câu hỏi${Array.isArray(t.keywords) && t.keywords.length ? ` • ${t.keywords.length} từ khóa` : ''}</div>
                      </div>
                      <div class="flex gap-1">
                        <button class="btn-icon" data-edit-topic="${escapeHtml(t.id)}">${icon('edit', 14)}</button>
                        <button class="btn-icon" data-del-topic="${escapeHtml(t.id)}">${icon('trash', 14)}</button>
                      </div>
                    </div>
                    ${Array.isArray(t.keywords) && t.keywords.length ? `
                      <div class="keyword-list mt-2" style="padding-top:6px;">
                        ${t.keywords.map((kw) => `<span class="keyword-chip keyword-chip-static">#${escapeHtml(kw)}</span>`).join('')}
                      </div>
                    ` : ''}
                  </div>
                `).join('')}
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `}
  `;
}

export function bindAdminEvents() {
  document.getElementById('admin-back-dash')?.addEventListener('click', () => navigate('dashboard'));
  if (state.user?.role !== 'admin') return;

  document.querySelectorAll('[data-admin-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      adminTab = btn.dataset.adminTab;
      triggerRender();
    });
  });

  document.getElementById('admin-new-exam-btn')?.addEventListener('click', () => openExamModal(null));
  document.getElementById('admin-new-q-btn')?.addEventListener('click', () => openQuestionModal(null));
  document.getElementById('admin-new-sub-btn')?.addEventListener('click', () => openSubjectModal(null));

  document.getElementById('export-backup-btn')?.addEventListener('click', () => {
    const snapshot = {
      exported_at: new Date().toISOString(),
      subjects: state.subjects,
      topics: state.topics,
      exams: state.exams,
      questions: state.questions,
      decks: state.decks.filter((d) => d.is_public),
      flashcards: state.flashcards.filter((c) => state.decks.some((d) => d.id === c.deck_id && d.is_public)),
    };
    downloadFile(`onthihub-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(snapshot, null, 2));
    showToast('Đã xuất bản sao lưu JSON hoàn chỉnh!', 'success');
  });

  // Questions tab filters
  document.getElementById('admin-filter-sub')?.addEventListener('change', (e) => { filterSub = e.target.value; triggerRender(); });
  document.getElementById('admin-filter-exam')?.addEventListener('change', (e) => { filterExam = e.target.value; triggerRender(); });
  document.getElementById('admin-q-search')?.addEventListener('input', (e) => {
    qSearch = e.target.value;
    const pos = e.target.selectionStart;
    triggerRender();
    const inp = document.getElementById('admin-q-search');
    if (inp) { inp.focus(); inp.setSelectionRange(pos, pos); }
  });

  document.querySelectorAll('[data-edit-q]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const q = state.questions.find((x) => x.id === btn.dataset.editQ);
      if (q) openQuestionModal(q);
    });
  });
  document.querySelectorAll('[data-del-q]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ok = await confirmDialog({ title: 'Xóa câu hỏi', message: 'Xóa vĩnh viễn câu hỏi này khỏi ngân hàng đề?', confirmText: 'Xóa', danger: true });
      if (!ok) return;
      await db.deleteQuestion(btn.dataset.delQ);
      await refreshData();
      showToast('Đã xóa câu hỏi.', 'info');
      triggerRender();
    });
  });

  // Exams tab
  document.querySelectorAll('[data-view-exam-qs]').forEach((btn) => {
    btn.addEventListener('click', () => {
      filterExam = btn.dataset.viewExamQs;
      filterSub = 'all';
      adminTab = 'questions';
      triggerRender();
    });
  });
  document.querySelectorAll('[data-edit-exam]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const e = state.exams.find((x) => x.id === btn.dataset.editExam);
      if (e) openExamModal(e);
    });
  });
  document.querySelectorAll('[data-del-exam]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ok = await confirmDialog({ title: 'Xóa đề thi', message: 'Đề thi sẽ bị xóa (các câu hỏi vẫn giữ trong ngân hàng đề). Tiếp tục?', confirmText: 'Xóa đề', danger: true });
      if (!ok) return;
      await db.deleteExam(btn.dataset.delExam);
      await refreshData();
      showToast('Đã xóa đề thi.', 'info');
      triggerRender();
    });
  });

  // Subjects tab
  document.querySelectorAll('[data-edit-sub]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const s = state.subjects.find((x) => x.id === btn.dataset.editSub);
      if (s) openSubjectModal(s);
    });
  });
  document.querySelectorAll('[data-del-sub]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ok = await confirmDialog({ title: 'Xóa môn học', message: 'Xóa môn học cùng toàn bộ chuyên đề, đề thi và câu hỏi thuộc môn này?', confirmText: 'Xóa môn', danger: true });
      if (!ok) return;
      await db.deleteSubject(btn.dataset.delSub);
      await refreshData();
      showToast('Đã xóa môn học.', 'info');
      triggerRender();
    });
  });
  document.querySelectorAll('[data-add-topic]').forEach((btn) => {
    btn.addEventListener('click', () => openTopicModal(btn.dataset.addTopic, null));
  });
  document.querySelectorAll('[data-edit-topic]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const t = state.topics.find((x) => x.id === btn.dataset.editTopic);
      if (t) openTopicModal(t.subject_id, t);
    });
  });
  document.querySelectorAll('[data-del-topic]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ok = await confirmDialog({ title: 'Xóa chuyên đề', message: 'Xóa chuyên đề này?', confirmText: 'Xóa', danger: true });
      if (!ok) return;
      await db.deleteTopic(btn.dataset.delTopic);
      await refreshData();
      showToast('Đã xóa chuyên đề.', 'info');
      triggerRender();
    });
  });

  // Bulk importer
  document.querySelectorAll('[data-bulk-mode]').forEach((btn) => {
    btn.addEventListener('click', () => { bulkMode = btn.dataset.bulkMode; bulkPreview = []; triggerRender(); });
  });
  document.getElementById('bulk-sub')?.addEventListener('change', (e) => { bulkSubjectId = e.target.value; bulkTopicId = ''; triggerRender(); });
  document.getElementById('bulk-topic')?.addEventListener('change', (e) => { bulkTopicId = e.target.value; });
  document.getElementById('bulk-exam')?.addEventListener('change', (e) => { bulkExamId = e.target.value; });
  document.getElementById('bulk-diff')?.addEventListener('change', (e) => { bulkDifficulty = e.target.value; });
  document.getElementById('bulk-text-input')?.addEventListener('input', (e) => { bulkText = e.target.value; });

  document.getElementById('bulk-sample-btn')?.addEventListener('click', () => {
    bulkText = `Câu 1: Giá trị của $\\log_2(16)$ là:
A. $2$
B. $3$
C. $4$
D. $8$
Đáp án: C
Lời giải: Vì $2^4 = 16$ nên $\\log_2(16) = 4$.

Câu 2: Đạo hàm của hàm số $y = \\cos x$ là $-\\sin x$.
Đáp án: Đúng
Lời giải: Theo bảng đạo hàm cơ bản, $(\\cos x)' = -\\sin x$.

Câu 3: Tính $2^5 + 3^2$.
Đáp án: 41
Lời giải: Ta có $2^5 = 32$ và $3^2 = 9$, tổng bằng $32 + 9 = 41$.`;
    triggerRender();
  });

  document.getElementById('bulk-parse-btn')?.addEventListener('click', () => {
    bulkPreview = parseQuickTextQuestions(bulkText, {
      subject_id: bulkSubjectId,
      topic_id: bulkTopicId || null,
      exam_id: bulkExamId || null,
      difficulty: bulkDifficulty,
    });
    if (!bulkPreview.length) showToast('Chưa nhận diện được câu hỏi nào. Kiểm tra cú pháp "Câu 1: ..."', 'warning');
    else showToast(`Đã phân tích ${bulkPreview.length} câu hỏi! Kiểm tra bên dưới rồi bấm Lưu.`, 'success');
    triggerRender();
  });

  document.getElementById('bulk-json-file')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      let rawQuestions = [];
      if (Array.isArray(parsed)) {
        rawQuestions = parsed;
      } else if (Array.isArray(parsed.questions)) {
        if (parsed.exam && parsed.exam.title && !bulkExamId) {
          const createdExam = await db.saveExam({
            ...parsed.exam,
            subject_id: parsed.exam.subject_id || bulkSubjectId,
          });
          bulkExamId = createdExam.id;
          await refreshData();
          showToast(`Đã tạo đề thi "${createdExam.title}" từ file JSON.`, 'info');
        }
        rawQuestions = parsed.questions;
      }
      bulkPreview = rawQuestions.map((q, i) => ({
        id: q.id || uid('q'),
        subject_id: q.subject_id || bulkSubjectId,
        topic_id: q.topic_id || bulkTopicId || null,
        exam_id: q.exam_id || bulkExamId || null,
        question_order: q.question_order || i + 1,
        type: q.type || 'mcq',
        difficulty: q.difficulty || bulkDifficulty,
        content: q.content || '',
        options: Array.isArray(q.options) ? q.options : [],
        correct_answer: String(q.correct_answer ?? ''),
        explanation: q.explanation || '',
        hint: q.hint || '',
        is_published: true,
      })).filter((q) => q.content);
      showToast(`Đọc thành công ${bulkPreview.length} câu hỏi từ JSON!`, 'success');
      triggerRender();
    } catch (err) {
      showToast(`File JSON không hợp lệ: ${err.message}`, 'error');
    }
  });

  document.getElementById('bulk-commit-btn')?.addEventListener('click', async () => {
    if (!bulkPreview.length) return;
    try {
      const toSave = bulkPreview.map((q, i) => ({
        ...q,
        exam_id: q.exam_id || bulkExamId || null,
        topic_id: q.topic_id || bulkTopicId || null,
        question_order: state.questions.length + i + 1,
      }));
      await db.bulkSaveQuestions(toSave);
      await refreshData();
      const count = toSave.length;
      bulkPreview = [];
      bulkText = '';
      adminTab = 'questions';
      showToast(`Đã lưu thành công ${count} câu hỏi vào hệ thống!`, 'success');
      triggerRender();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}
