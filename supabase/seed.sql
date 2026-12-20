-- =====================================================================
-- ÔnThiHub - Dữ liệu mẫu khởi tạo (Seed Data)
-- Chạy sau khi đã chạy xong supabase/schema.sql
-- =====================================================================

-- 1. Môn học
INSERT INTO public.subjects (id, name, code, description, color, icon, sort_order) VALUES
  ('toan', 'Toán học', 'MATH', 'Giải tích, Hình học không gian, Xác suất và Đại số', '#4F46E5', 'sigma', 1),
  ('ly', 'Vật lý', 'PHYS', 'Dao động cơ, Sóng, Điện xoay chiều và Vật lý lượng tử', '#0284C7', 'atom', 2),
  ('hoa', 'Hóa học', 'CHEM', 'Este-Lipit, Hóa hữu cơ, Dung dịch và Oxi hóa khử', '#0D9488', 'flask', 3),
  ('anh', 'Tiếng Anh', 'ENG', 'Ngữ pháp, Từ vựng, Đọc hiểu và Cụm động từ', '#7C3AED', 'globe', 4)
ON CONFLICT (id) DO NOTHING;

-- 2. Chuyên đề / Dạng bài
INSERT INTO public.topics (id, subject_id, name, description, sort_order) VALUES
  ('toan-dao-ham', 'toan', 'Đạo hàm & Ứng dụng', 'Đơn điệu, cực trị, giá trị lớn nhất - nhỏ nhất', 1),
  ('toan-tich-phan', 'toan', 'Nguyên hàm & Tích phân', 'Tích phân cơ bản, đổi biến và tính diện tích', 2),
  ('toan-logarit', 'toan', 'Hàm số mũ & Logarit', 'Phương trình, bất phương trình mũ và logarit', 3),
  ('toan-xac-suat', 'toan', 'Tổ hợp & Xác suất', 'Quy tắc đếm, hoán vị, xác suất cổ điển', 4),
  ('ly-dao-dong', 'ly', 'Dao động điều hòa', 'Con lắc lò xo, con lắc đơn, biên độ và chu kỳ', 1),
  ('ly-dien', 'ly', 'Dòng điện xoay chiều', 'Mạch RLC nối tiếp, cộng hưởng điện và công suất', 2),
  ('ly-song', 'ly', 'Sóng cơ & Ánh sáng', 'Giao thoa sóng, bước sóng và quang phổ', 3),
  ('hoa-este', 'hoa', 'Este & Lipit', 'Danh pháp, phản ứng thủy phân và xà phòng hóa', 1),
  ('hoa-vo-co', 'hoa', 'Kim loại & Dung dịch', 'Phản ứng oxi hóa khử, pH và bảo toàn electron', 2),
  ('anh-ngu-phap', 'anh', 'Ngữ pháp trọng tâm', 'Thì động từ, câu điều kiện, mệnh đề quan hệ', 1),
  ('anh-tu-vung', 'anh', 'Từ vựng & Collocations', 'Từ đồng nghĩa, trái nghĩa và cụm động từ', 2)
ON CONFLICT (id) DO NOTHING;

-- 3. Đề thi mẫu
INSERT INTO public.exams (id, subject_id, title, description, duration_minutes, difficulty, grade_level, year, is_published) VALUES
  ('exam-toan-01', 'toan', 'Đề kiểm tra Giải tích & Xác suất số 01', 'Bao gồm các câu hỏi trọng tâm về đạo hàm, tích phân, logarit và xác suất có lời giải chi tiết.', 20, 'medium', 'Lớp 12', 2026, TRUE),
  ('exam-ly-01', 'ly', 'Đề ôn tập Dao động - Điện xoay chiều số 01', 'Ôn luyện công thức nhanh dao động điều hòa, mạch RLC và giao thoa sóng cơ.', 15, 'medium', 'Lớp 12', 2026, TRUE),
  ('exam-hoa-01', 'hoa', 'Đề luyện tập Este & Hóa vô cơ số 01', 'Hệ thống câu hỏi lý thuyết và bài tập tính toán nhanh.', 15, 'easy', 'Lớp 12', 2026, TRUE),
  ('exam-anh-01', 'anh', 'Mini Test Tiếng Anh THPT số 01', 'Kiểm tra ngữ pháp, câu điều kiện, cụm động từ và từ vựng học thuật.', 15, 'easy', 'Lớp 12', 2026, TRUE)
ON CONFLICT (id) DO NOTHING;

-- 4. Câu hỏi mẫu
INSERT INTO public.questions (id, subject_id, topic_id, exam_id, question_order, type, difficulty, content, options, correct_answer, explanation, hint, is_published) VALUES
  ('q-t-1', 'toan', 'toan-dao-ham', 'exam-toan-01', 1, 'mcq', 'easy',
   'Đạo hàm của hàm số $f(x) = x^3 - 3x^2 + 5$ là:',
   '["$f''(x) = 3x^2 - 6x$","$f''(x) = 3x^2 - 3x$","$f''(x) = x^2 - 6x$","$f''(x) = 3x^2 - 6x + 5$"]'::jsonb,
   '0',
   'Áp dụng công thức $(x^n)'' = n x^{n-1}$ và đạo hàm của hằng số bằng $0$:
$$f''(x) = 3x^2 - 6x.$$',
   'Đạo hàm của hằng số 5 bằng 0.', TRUE),

  ('q-t-2', 'toan', 'toan-dao-ham', 'exam-toan-01', 2, 'mcq', 'medium',
   'Hàm số $y = x^3 - 3x + 2$ đạt cực tiểu tại điểm nào sau đây?',
   '["$x = -1$","$x = 1$","$x = 0$","$x = 2$"]'::jsonb,
   '1',
   'Ta có $y'' = 3x^2 - 3 = 0 \Leftrightarrow x = \pm 1$.
Lại có $y'''' = 6x$. Tại $x = 1$, $y''''(1) = 6 > 0$ nên hàm số đạt cực tiểu tại $x = 1$.',
   'Tính $y''''(x)$ để phân biệt cực đại và cực tiểu.', TRUE),

  ('q-t-3', 'toan', 'toan-tich-phan', 'exam-toan-01', 3, 'mcq', 'medium',
   'Tính tích phân $I = \int_0^1 (2x + 1)\,dx$.',
   '["$1$","$2$","$3$","$\\frac{3}{2}$"]'::jsonb,
   '1',
   'Ta có nguyên hàm của $2x + 1$ là $x^2 + x$.
Do đó: $$I = \left[x^2 + x\right]_0^1 = (1^2 + 1) - 0 = 2.$$',
   'Tìm nguyên hàm rồi thay cận trên trừ cận dưới.', TRUE),

  ('q-t-4', 'toan', 'toan-logarit', 'exam-toan-01', 4, 'mcq', 'easy',
   'Nghiệm của phương trình $\log_2(x - 1) = 3$ là:',
   '["$x = 7$","$x = 8$","$x = 9$","$x = 10$"]'::jsonb,
   '2',
   'Điều kiện $x > 1$. Phương trình tương đương:
$$x - 1 = 2^3 = 8 \Rightarrow x = 9.$$',
   'Nhớ quy tắc $\log_a b = c \Leftrightarrow b = a^c$.', TRUE),

  ('q-t-5', 'toan', 'toan-xac-suat', 'exam-toan-01', 5, 'short', 'medium',
   'Một hộp có $4$ bi đỏ và $6$ bi xanh. Lấy ngẫu nhiên $1$ bi. Xác suất lấy được bi đỏ là bao nhiêu? (Nhập số thập phân, ví dụ 0.5)',
   '[]'::jsonb,
   '0.4|0,4|2/5',
   'Tổng số bi là $4 + 6 = 10$. Số kết quả thuận lợi là $4$.
Vậy xác suất $P = \frac{4}{10} = 0.4$.',
   'Lấy số bi đỏ chia cho tổng số bi.', TRUE),

  ('q-t-6', 'toan', 'toan-logarit', 'exam-toan-01', 6, 'tf', 'easy',
   'Khẳng định sau đúng hay sai: Với mọi số thực dương $a, b$, ta luôn có $\log(a \cdot b) = \log a + \log b$.',
   '[]'::jsonb,
   'true',
   'Đây là tính chất cơ bản của logarit của một tích với điều kiện $a > 0, b > 0$. Khẳng định **Đúng**.',
   'Chú ý điều kiện $a, b > 0$ đã được cho.', TRUE),

  ('q-l-1', 'ly', 'ly-dao-dong', 'exam-ly-01', 1, 'mcq', 'easy',
   'Một chất điểm dao động điều hòa với phương trình $x = 5\cos(2\pi t)\text{ (cm)}$. Chu kỳ dao động là:',
   '["$0.5\\text{ s}$","$1\\text{ s}$","$2\\text{ s}$","$\\pi\\text{ s}$"]'::jsonb,
   '1',
   'Từ phương trình ta có $\omega = 2\pi\text{ (rad/s)}$.
Chu kỳ: $$T = \frac{2\pi}{\omega} = \frac{2\pi}{2\pi} = 1\text{ s}.$$',
   'Sử dụng công thức $T = \frac{2\pi}{\omega}$.', TRUE),

  ('q-l-2', 'ly', 'ly-dao-dong', 'exam-ly-01', 2, 'mcq', 'medium',
   'Con lắc lò xo gồm vật nặng $m$ và độ cứng $k$ dao động điều hòa với tần số góc:',
   '["$\\omega = \\sqrt{\\frac{m}{k}}$","$\\omega = \\sqrt{\\frac{k}{m}}$","$\\omega = 2\\pi\\sqrt{\\frac{m}{k}}$","$\\omega = \\frac{1}{2\\pi}\\sqrt{\\frac{k}{m}}$"]'::jsonb,
   '1',
   'Tần số góc của con lắc lò xo được xác định bởi công thức $\omega = \sqrt{\frac{k}{m}}$.',
   'Mẹo nhớ: "Không mua" ($k/m$) cho tần số góc.', TRUE),

  ('q-l-3', 'ly', 'ly-dien', 'exam-ly-01', 3, 'mcq', 'medium',
   'Trong mạch điện $RLC$ nối tiếp đang xảy ra cộng hưởng điện, hệ số công suất $\cos\varphi$ bằng:',
   '["$0$","$0.5$","$\\frac{\\sqrt{2}}{2}$","$1$"]'::jsonb,
   '3',
   'Khi cộng hưởng điện: $Z_L = Z_C \Rightarrow Z = R \Rightarrow \cos\varphi = \frac{R}{Z} = 1$.',
   'Khi cộng hưởng, điện áp cùng pha với cường độ dòng điện.', TRUE),

  ('q-l-4', 'ly', 'ly-song', 'exam-ly-01', 4, 'short', 'medium',
   'Một sóng cơ có tần số $f = 50\text{ Hz}$ truyền đi với vận tốc $v = 10\text{ m/s}$. Bước sóng $\lambda$ bằng bao nhiêu mét?',
   '[]'::jsonb,
   '0.2|0,2|1/5',
   'Áp dụng công thức bước sóng:
$$\lambda = \frac{v}{f} = \frac{10}{50} = 0.2\text{ m}.$$',
   'Bước sóng bằng vận tốc chia tần số.', TRUE),

  ('q-h-1', 'hoa', 'hoa-este', 'exam-hoa-01', 1, 'mcq', 'easy',
   'Công thức cấu tạo của etyl axetat là:',
   '["$\\text{HCOOC}_2\\text{H}_5$","$\\text{CH}_3\\text{COOC}_2\\text{H}_5$","$\\text{CH}_3\\text{COOCH}_3$","$\\text{C}_2\\text{H}_5\\text{COOCH}_3$"]'::jsonb,
   '1',
   'Tên gọi este = gốc ancol ($R''$) + gốc axit ($R\text{COO}-$). Etyl là $\text{C}_2\text{H}_5$, axetat là $\text{CH}_3\text{COO}-$, nên công thức là $\text{CH}_3\text{COOC}_2\text{H}_5$.',
   'Đọc tên gốc ancol trước, gốc axit sau.', TRUE),

  ('q-h-2', 'hoa', 'hoa-este', 'exam-hoa-01', 2, 'tf', 'easy',
   'Phản ứng xà phòng hóa este trong môi trường kiềm (ví dụ $\text{NaOH}$) là phản ứng một chiều.',
   '[]'::jsonb,
   'true',
   'Thủy phân este trong môi trường kiềm là phản ứng **một chiều** tạo muối và ancol (thường dùng sản xuất xà phòng).',
   'Phân biệt với thủy phân trong môi trường axit (thuận nghịch).', TRUE),

  ('q-h-3', 'hoa', 'hoa-vo-co', 'exam-hoa-01', 3, 'mcq', 'easy',
   'Dung dịch nào sau đây có $\text{pH} < 7$?',
   '["$\\text{NaOH}$","$\\text{NaCl}$","$\\text{HCl}$","$\\text{KOH}$"]'::jsonb,
   '2',
   'Dung dịch axit có $\text{pH} < 7$, bazơ có $\text{pH} > 7$, muối trung tính có $\text{pH} = 7$. $\text{HCl}$ là axit mạnh nên $\text{pH} < 7$.',
   'Axit có pH nhỏ hơn 7.', TRUE),

  ('q-a-1', 'anh', 'anh-ngu-phap', 'exam-anh-01', 1, 'mcq', 'easy',
   'If she _____ harder, she would have passed the final exam.',
   '["studied","had studied","studies","would study"]'::jsonb,
   '1',
   'Đây là **câu điều kiện loại 3** (trái ngược với quá khứ): `If + S + had + V3/ed, S + would have + V3/ed`.',
   'Nhìn mệnh đề chính có "would have passed".', TRUE),

  ('q-a-2', 'anh', 'anh-tu-vung', 'exam-anh-01', 2, 'mcq', 'easy',
   'Please _____ the lights before leaving the classroom to save energy.',
   '["turn on","turn off","give up","look after"]'::jsonb,
   '1',
   '`turn off` = tắt (điện, đèn); `turn on` = bật; `give up` = từ bỏ; `look after` = chăm sóc.',
   'Dựa vào cụm "to save energy" (tiết kiệm điện).', TRUE),

  ('q-a-3', 'anh', 'anh-ngu-phap', 'exam-anh-01', 3, 'mcq', 'medium',
   'The book _____ I borrowed from the library yesterday is very inspiring.',
   '["who","where","which","whose"]'::jsonb,
   '2',
   'Danh từ đứng trước là `The book` (vật), đóng vai trò tân ngữ nên dùng đại từ quan hệ **which**.',
   'Từ cần điền thay thế cho danh từ chỉ vật.', TRUE)
ON CONFLICT (id) DO NOTHING;

-- 5. Flashcard Decks công khai
INSERT INTO public.flashcard_decks (id, subject_id, owner_id, title, description, color, is_public, enable_tts, tts_lang) VALUES
  ('deck-toan-ct', 'toan', NULL, 'Công thức Đạo hàm & Tích phân', 'Bộ thẻ ôn nhanh các công thức giải tích hay ra thi nhất.', '#4F46E5', TRUE, FALSE, 'vi-VN'),
  ('deck-anh-phrasal', 'anh', NULL, 'Phrasal Verbs thiết yếu THPT', 'Các cụm động từ thường gặp trong đề thi Tiếng Anh kèm phát âm.', '#7C3AED', TRUE, TRUE, 'en-US')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.flashcards (id, deck_id, front, back, example, phonetic, card_order) VALUES
  ('fc-t-1', 'deck-toan-ct', 'Đạo hàm của $x^n$', '$(x^n)'' = n x^{n-1}$', 'Ví dụ: $(x^4)'' = 4x^3$', '', 1),
  ('fc-t-2', 'deck-toan-ct', 'Đạo hàm của $e^{u}$', '$(e^u)'' = u'' \cdot e^u$', 'Ví dụ: $(e^{2x})'' = 2e^{2x}$', '', 2),
  ('fc-t-3', 'deck-toan-ct', 'Đạo hàm của $\ln x$ ($x>0$)', '$(\ln x)'' = \frac{1}{x}$', 'Mở rộng: $(\ln u)'' = \frac{u''}{u}$', '', 3),
  ('fc-t-4', 'deck-toan-ct', 'Nguyên hàm của $\cos x$', '$\int \cos x\,dx = \sin x + C$', 'Kiểm tra lại bằng cách lấy đạo hàm của $\sin x$.', '', 4),
  ('fc-a-1', 'deck-anh-phrasal', 'give up', 'Từ bỏ, bỏ cuộc', 'Never give up on your dreams.', '/ɡɪv ʌp/', 1),
  ('fc-a-2', 'deck-anh-phrasal', 'look forward to + V-ing', 'Mong chờ, hào hứng về điều gì', 'I look forward to hearing from you.', '/lʊk ˈfɔːwəd tuː/', 2),
  ('fc-a-3', 'deck-anh-phrasal', 'put off', 'Trì hoãn (= postpone)', 'Do not put off your homework until tomorrow.', '/pʊt ɒf/', 3),
  ('fc-a-4', 'deck-anh-phrasal', 'come across', 'Tình cờ gặp hoặc tìm thấy', 'I came across an old photo yesterday.', '/kʌm əˈkrɒs/', 4)
ON CONFLICT (id) DO NOTHING;
