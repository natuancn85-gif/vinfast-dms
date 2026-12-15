/**
 * W51 vòng 5 (tiêu chí 1.20): trang không còn đọc token từ localStorage. Kịch bản đăng nhập qua API rồi gắn cookie làm mới (HttpOnly)
 * vào trình duyệt; trang tự lấy token khi mở. Mỗi cookie chỉ dùng được một lần (đổi mỗi lần làm mới): mỗi khung trình duyệt đăng nhập riêng.
 */
async function loginCookie(api, username, password) {
  const r = await fetch(`${api}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password }) });
  const j = await r.json();
  if (!j.token) throw new Error(`Đăng nhập ${username} không được: ${r.status}`);
  const rt = (r.headers.getSetCookie?.() ?? []).map((c) => /^vin_rt=([^;]+)/.exec(c)?.[1]).find(Boolean);
  if (!rt) throw new Error('Máy chủ không trả cookie làm mới (vin_rt).');
  return { token: j.token, refresh: decodeURIComponent(rt) };
}

async function addSession(ctx, web, refresh) {
  const u = new URL(web);
  await ctx.addCookies([{ name: 'vin_rt', value: refresh, domain: u.hostname, path: '/api/v1/auth', httpOnly: true, sameSite: 'Strict', secure: u.protocol === 'https:' }]);
}

module.exports = { loginCookie, addSession };
