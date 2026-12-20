-- =====================================================================
-- ÔnThiHub - Danh mục 9 môn học khởi tạo (Chuyên đề & bài tập do Admin tự thêm)
-- Chạy sau khi đã chạy xong supabase/schema.sql
-- =====================================================================

INSERT INTO public.subjects (id, name, code, description, color, icon, sort_order) VALUES
  ('toan', 'Toán học', 'MATH', 'Giải tích, Hình học không gian, Xác suất và Đại số', '#4F46E5', 'sigma', 1),
  ('van', 'Ngữ văn', 'LIT', 'Đọc hiểu văn bản, Nghị luận xã hội và Nghị luận văn học', '#E11D48', 'pen', 2),
  ('anh', 'Tiếng Anh', 'ENG', 'Ngữ pháp, Từ vựng, Đọc hiểu và Cụm động từ', '#7C3AED', 'globe', 3),
  ('ly', 'Vật lý', 'PHYS', 'Dao động cơ, Sóng, Điện xoay chiều và Vật lý lượng tử', '#0284C7', 'atom', 4),
  ('hoa', 'Hóa học', 'CHEM', 'Este-Lipit, Hóa hữu cơ, Dung dịch và Oxi hóa khử', '#0D9488', 'flask', 5),
  ('sinh', 'Sinh học', 'BIO', 'Di truyền học, Sinh học tế bào, Tiến hóa và Sinh thái', '#16A34A', 'dna', 6),
  ('su', 'Lịch sử', 'HIST', 'Lịch sử Việt Nam, Lịch sử thế giới và Di sản văn minh', '#D97706', 'landmark', 7),
  ('dia', 'Địa lý', 'GEO', 'Địa lý tự nhiên, Kinh tế - xã hội và Kỹ năng Atlat', '#0891B2', 'map', 8),
  ('tin', 'Tin học', 'CS', 'Thuật toán, Lập trình, Cơ sở dữ liệu, Mạng và Web', '#64748B', 'code', 9)
ON CONFLICT (id) DO UPDATE SET
  sort_order = EXCLUDED.sort_order,
  icon = EXCLUDED.icon;
