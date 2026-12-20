# Ghi chú Bảo mật & Chống gian lận điểm số (ÔnThiHub)

Tài liệu này tổng hợp **toàn bộ 12 lỗ hổng** đã được xử lý trên cả **Supabase (`kshzoauejelnchyrbymh`)** lẫn giao diện web để bạn dễ kiểm tra và điều chỉnh tham số khi cần.

---

## 1. Đã khóa bảo mật ở tầng Database (Server-Authoritative)

Hai migration đã áp dụng trên Supabase:
1. `anti_cheat_tables_and_policies`
2. `anti_cheat_rpcs_and_leaderboard`

| Hạng mục | Cơ chế bảo vệ đã áp dụng |
| :--- | :--- |
| **Cột điểm trên `profiles`** | Trigger `private.protect_profile_role()` (`SECURITY INVOKER`) chặn mọi tài khoản `anon`/`authenticated` tự sửa `role`, `xp_total`, `xp_season`, `season_key`, `streak_count`, `longest_streak`, `last_study_date`, `best_combo`, `streak_shields`. Chỉ server RPC (`SECURITY DEFINER`) hoặc SQL Editor mới ghi được. |
| **Đáp án & lời giải (`questions`)** | Direct `SELECT` trên `public.questions` chỉ còn dành cho `admin` (`anon` bị thu hồi quyền đọc). Học sinh tải đề qua RPC `public.get_catalog_questions()` — **không bao giờ chứa `correct_answer` hay `explanation`**. Đáp án chỉ trả về qua: `check_practice_answer()` (từng câu ở chế độ luyện tập), `submit_exam_attempt()` (sau khi nộp bài), `get_attempt_review()` (xem lại bài đã nộp), và `get_my_wrong_answers_detail()` (Sổ tay câu sai của chính mình). |
| **Lịch sử & dữ liệu BXH** | Thu hồi quyền ghi trực tiếp (`INSERT`/`UPDATE`/`DELETE`) của client trên `attempts`, `study_sessions`, `flashcard_progress`, `challenge_entries`. Học sinh **không thể xóa bài điểm thấp** hoặc chèn điểm/phút học giả. |
| **Sổ tay câu sai (`wrong_answers`)** | Tách rõ `manual_mastered` (nút *Ẩn đã thuộc* cá nhân) khỏi `verified_mastered` (chỉ server bật khi học sinh thực sự làm đúng lại sau ≥6 giờ). Trigger `private.protect_wrong_answer_fields()` chặn sửa `wrong_count`, `correct_streak`, `verified_mastered`, `rewarded_at`. |
| **Bảng nội bộ chống gian lận** | Đặt trong schema `private` (ẩn hoàn toàn khỏi REST API): `exam_sessions`, `practice_reveals`, `question_xp_log`, `user_daily_xp`, `pomodoro_sessions`. |
| **Phòng thách đấu (`challenges`)** | Trigger giới hạn tối đa **5 phòng/ngày/học sinh**; người tạo **không được xóa phòng** khi đã có bạn khác nộp bài; tài khoản `admin` không được ghi điểm vào `challenge_entries`. |

---

## 2. Quy tắc tính XP & chống spam (đang áp dụng)

Tất cả mốc thời gian/ngày tính theo **giờ Việt Nam (`Asia/Ho_Chi_Minh`, UTC+7)**:

| Tính năng | Quy tắc hiện tại | Nơi chỉnh nếu muốn đổi |
| :--- | :--- | :--- |
| **Làm lại cùng câu hỏi** | Lần đầu vĩnh viễn: **100% XP** · Ngày khác làm lại (tối đa 1 lần/ngày): **30% XP** · Làm lại cùng ngày: **0 XP** | `submit_exam_attempt()` (dòng `v_q_mult`) |
| **Câu bỏ trống / nộp trắng** | **0 XP**, không tính phút học, không tăng streak nếu trả lời `0` câu | `submit_exam_attempt()` |
| **Câu sai (có trả lời)** | **+1 XP** (tối đa 1 lần/câu/ngày, giảm còn 0,3 XP ngày sau) | `submit_exam_attempt()` (`v_q_base`) |
| **Thưởng hoàn thành (+25) & 10/10 (+40)** | Chỉ trao khi: **không xem giải ngay**, trả lời **≥50% câu**, thời gian **≥ max(20s, 5s × số câu)**, **không xem đáp án câu đó trong 24h gần nhất**, và là **lần đầu làm đề** (hoặc bài theo dạng đủ chất lượng) | `submit_exam_attempt()` (`v_completion_bonus`, `v_perfect_bonus`) |
| **Chế độ Xem giải ngay (`instantFeedback`)** | Tối đa **50% XP** cơ bản, **0 Combo**, **0 thưởng hoàn thành / tuyệt đối**, **không tính BXH / Điểm TB / Thách đấu**, và tự ghi log `practice_reveals` 24h để chặn mẹo *xem ở tab 1 → thi thật ở tab 2* | `check_practice_answer()` + `submit_exam_attempt()` |
| **Trần XP mỗi ngày** | **2.000 XP / ngày** toàn hệ thống (riêng Flashcard tối đa **150 XP / ngày**) | `private.add_capped_xp()` (`raise_daily_xp_cap_to_2000`) & `DAILY_XP_CAP` |
| **Cooldown nộp bài** | Cách nhau **≥20 giây** (bài thường) / **≥5 giây** (xem giải ngay); mỗi `session_id` chỉ nộp được **1 lần** (chống bấm đúp / 2 tab) | `submit_exam_attempt()` |
| **Phút học thực tế (`minutes_spent`)** | Tính bằng đồng hồ server (`NOW() - started_at`): `< 60 giây` = **0 phút**, có trần theo thời lượng đề (hoặc `3 phút/câu` nếu không bấm giờ) | `submit_exam_attempt()` |
| **Flashcard SM-2** | Chỉ cộng `+3 XP` & `+1 thẻ` khi thẻ **đến hạn (`due_at <= NOW()`)**, đánh giá **Khó/Tốt/Dễ (`≥2`)**, bộ thẻ có **≥3 thẻ**, cộng **1 phút học / 6 thẻ đến hạn** | `submit_flashcard_review()` |
| **Sửa sai / `Diệt câu sai`** | BXH chỉ đếm `verified_mastered = TRUE` (làm đúng lại sau **≥6 giờ** kể từ lần sai gần nhất). Thưởng **+10 XP/câu** đúng **1 lần duy nhất** (`rewarded_at IS NULL`) | `submit_exam_attempt()` + `get_leaderboard()` |
| **Điểm TB & Tiến bộ nhất tuần** | `Điểm TB` chỉ tính bài thi thật `is_ranked = TRUE` (lần đầu mỗi đề, hoặc bài chuyên đề ≥5 câu, tối đa 5 bài/ngày). `Tiến bộ` yêu cầu **≥2 bài tuần trước + ≥2 bài tuần này** (đã bỏ thưởng ảo `recent_avg * 0.1`) | `submit_exam_attempt()` + `get_leaderboard()` |
| **Chuỗi ngày (`streak_count`)** | Tự hiển thị **0** trên BXH, Topbar, Dashboard & Progress nếu nghỉ quá 1 ngày (trừ khi còn Khiên giữ chuỗi ở ngày thứ 2) | `get_leaderboard()` + `getEffectiveStreak()` |
| **Pomodoro** | Server lưu `started_at` khi bấm Bắt đầu và kiểm tra đủ thời gian thực **`≥ (phút - 1) × 60` giây** khi hoàn tất; tối đa **8 phiên/ngày** | `start_pomodoro_session()` + `complete_pomodoro_session()` |
| **Thách đấu** | Cấm `Xem giải ngay`, chỉ ghi nhận **lần nộp đầu tiên** lên bảng xếp hạng phòng đấu (các lần sau vẫn cho luyện thêm nhưng không ghi đè điểm) | `start_exam_session()` + `submit_exam_attempt()` |
| **Hiển thị câu Đúng/Sai 4 ý (`tf4`)** | Vẫn lưu vào Sổ tay câu sai nếu `< 4/4` ý để ôn lại, đồng thời hiển thị rõ badge vàng **`Đúng X/4 ý (+Yđ)`** ở màn kết quả & lịch sử | `js/views/exam.js` + `js/views/progress.js` |

---

## 3. Kết quả kiểm thử tự động đã chạy trên Supabase thật (rollback, không để dữ liệu rác)
- `blocked_xp = true` (học sinh không thể tự sửa `xp_total`)
- `blocked_role = true` (học sinh không thể tự nâng `role = 'admin'`)
- `blocked_attempt = true` (học sinh không thể tự `INSERT` vào `attempts`)
- `direct_questions = 0` (học sinh không thể `SELECT` đáp án trực tiếp)
- `catalog_cnt = 56` (`get_catalog_questions()` trả đủ 56 câu không kèm đáp án)
- `blank_xp = 0, blank_min = 0, blank_ranked = false` (nộp bài trắng bị chặn farm)
- `dup_blocked = true` (chặn nộp trùng cùng `session_id`)
- `cooldown_blocked = true` (chặn spam nộp liên tiếp `< 20s`)
- `wa_blocked = true` (chặn tự chèn `verified_mastered = true`)
- `REAL_SUBMIT_OK`: trả lời 3 câu đúng thật → `xp_before=37 → xp_after=68 (+31 XP)`, `reviews` và `get_attempt_review` + `get_my_wrong_answers_detail` đều trả về đúng đáp án & lời giải.

---

## 4. Lưu ý vận hành còn lại (phía cấu hình ngoài code)
- **Bật lại Confirm email + Custom SMTP** (Resend / Brevo) trong **Supabase → Authentication** khi mở web cho lớp đông để tránh tạo hàng loạt email ảo cày phòng thách đấu.
- **Định kỳ kiểm tra Supabase Dashboard → Database → Advisors** nếu bạn thêm bảng mới sau này.
- Nếu muốn đổi số liệu (vd: trần `2.000 XP/ngày` → `3.000 XP/ngày`, cooldown `20s` → `10s`, lặp lại ngày khác `30%` → `50%`, hay bộ Flashcard tối thiểu `3` thẻ), chỉ cần nhắn mình hoặc chỉnh trực tiếp các hằng số ghi ở bảng Mục 2!
