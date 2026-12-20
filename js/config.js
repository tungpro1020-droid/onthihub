/**
 * Cấu hình ÔnThiHub
 * ------------------------------------------------------------------
 * 1. Để chạy thử ngay lập tức (Chế độ Demo lưu localStorage):
 *    Giữ nguyên SUPABASE_URL và SUPABASE_ANON_KEY là chuỗi rỗng "".
 *
 * 2. Để kết nối Backend Supabase miễn phí (đồng bộ nhiều học sinh):
 *    - Tạo project tại https://supabase.com
 *    - Chạy file supabase/schema.sql (và tùy chọn supabase/seed.sql)
 *    - Vào Project Settings -> API, copy Project URL và anon public key
 *    - Dán vào 2 hằng số bên dưới rồi đẩy lên GitHub.
 *
 * Lưu ý bảo mật: CHỈ dán `anon` (publishable) key ở đây.
 * TUYỆT ĐỐI KHÔNG dán `service_role` key vào code frontend!
 */
export const APP_CONFIG = {
  appName: 'ÔnThiHub',
  version: '1.0.0',
  SUPABASE_URL: 'https://kshzoauejelnchyrbymh.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_SQvaQUaelBJlH_Zv474sqw_nc8stzBQ',
  // Đã kết nối Supabase thật -> tắt khung tài khoản Demo
  SHOW_DEMO_CREDENTIALS: false,
  GITHUB_REPO_URL: 'https://github.com/tungpro1020-droid/onthihub',
};

export function isSupabaseConfigured() {
  const url = (APP_CONFIG.SUPABASE_URL || '').trim();
  const key = (APP_CONFIG.SUPABASE_ANON_KEY || '').trim();
  return (
    url.startsWith('https://') &&
    !url.includes('YOUR_PROJECT') &&
    key.length > 20 &&
    !key.includes('YOUR_ANON_KEY')
  );
}
