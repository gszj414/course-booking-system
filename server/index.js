'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { one, q, run, tx, now, encryptPassword, decryptPassword, verifyPassword, audit, creditLog, bookingLog, DATA_DIR } = require('./db');
const C = require('./core');

const PUBLIC = path.join(__dirname, '..', 'public');
const PORT = Number(process.env.PORT || 3000);
const MIME = { '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.png':'image/png', '.jpg':'image/jpeg', '.json':'application/json' };

function send(res, code, data, type = 'application/json; charset=utf-8') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data));
}
function ok(res, data) { send(res, 200, { ok: true, data }); }
function fail(res, code, msg) { send(res, code, { ok: false, error: msg }); }
function body(req) {
  return new Promise((resolve, reject) => {
    let s = ''; req.on('data', c => s += c); req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}); } catch { reject(new Error('JSON 格式错误')); } });
  });
}
function cookies(req) {
  const out = {}; (req.headers.cookie || '').split(';').forEach(x => { const [k,v] = x.trim().split('='); if (k) out[k] = decodeURIComponent(v || ''); });
  return out;
}
function userFrom(req) {
  const token = cookies(req).sid;
  if (!token) return null;
  const s = one('SELECT * FROM sessions WHERE token=? AND expires_at>?', token, Date.now());
  if (!s) return null;
  const u = one('SELECT * FROM users WHERE id=? AND status=?', s.user_id, 'active');
  return u || null;
}
function requireUser(req, res) { const u = userFrom(req); if (!u) { fail(res, 401, '未登录或会话过期'); return null; } return u; }
function requireAdmin(req, res) { const u = requireUser(req, res); if (!u) return null; if (!u.is_admin) { fail(res, 403, '需要管理员权限'); return null; } return u; }

function publicUser(u) { return { id:u.id, phone:u.phone, name:u.name, role:u.role, is_admin:!!u.is_admin, must_change:!!u.must_change }; }
function notifyUser(userId, kind, title, detail, refId) {
  if (!userId) return;
  run('INSERT INTO notifications(user_id,kind,title,detail,ref_id,is_read,created_at) VALUES(?,?,?,?,?,0,?)', userId, kind, title, detail, refId || null, now());
}
function notifyAdmins(kind, title, detail, refId) {
  for (const a of q("SELECT id FROM users WHERE is_admin=1 AND status='active'")) notifyUser(a.id, kind, title, detail, refId);
}
function parentUserIdOf(studentId) {
  const s = one('SELECT parent_phone FROM students WHERE id=?', studentId);
  if (!s) return null;
  const p = one("SELECT id FROM users WHERE phone=? AND role='parent'", s.parent_phone);
  return p ? p.id : null;
}
function stuNameOf(studentId) {
  const s = one('SELECT name FROM students WHERE id=?', studentId);
  return s ? s.name : '学生';
}
// 状态变更统一通知：学生端（家长）必达，涉及老师的补老师；操作人本人不重复通知。
// scope: 'parent'(仅家长) / 'both'(家长+任课老师) / 'teacher'(仅老师) / 'admins'(仅管理员)
function notifyChange({ scope='both', studentId, teacherId, operatorId, kind, title, detail, refId }) {
  const targets = new Set();
  if (scope==='parent' || scope==='both') { const p = parentUserIdOf(studentId); if (p) targets.add(p); }
  if (scope==='teacher' || scope==='both') { if (teacherId) targets.add(teacherId); }
  if (scope==='admins') for (const a of q("SELECT id FROM users WHERE is_admin=1 AND status='active'")) targets.add(a.id);
  if (operatorId) targets.delete(operatorId); // 操作人自己不需要通知，避免自己给自己弹
  for (const uid of targets) notifyUser(uid, kind, title, detail, refId || null);
}
// v7.6 审批结果通知：申请方 + 另一端（通过/驳回都通知），审批人自己不重复通知。
// applicant: 'teacher' | 'parent'；审批人 u 可能是老师或管理员。
// 另一端 = 学生方(家长) 与 老师方 与 管理员 中，除申请方与审批人之外、需要知情的一方。
function notifyReviewResult({ applicant, studentId, teacherId, approver, kind, title, detail, refId }) {
  const targets = new Set();
  const parentId = parentUserIdOf(studentId);
  // 申请方：谁提交谁来拿结果
  if (applicant === 'parent' && parentId) targets.add(parentId);
  else if (applicant === 'teacher' && teacherId) targets.add(teacherId);
  // 另一端：学生方（若申请方不是家长）
  if (applicant !== 'parent' && parentId) targets.add(parentId);
  // 另一端：老师方（若申请方/审批人都不是该老师）
  if (applicant !== 'teacher' && teacherId && teacherId !== approver.id) targets.add(teacherId);
  // 另一端：管理员（审批人不是管理员时，管理员要知情）
  if (!approver.is_admin) for (const a of q("SELECT id FROM users WHERE is_admin=1 AND status='active'")) targets.add(a.id);
  targets.delete(approver.id);
  for (const uid of targets) notifyUser(uid, kind, title, detail, refId || null);
}

async function handleApi(req, res, url) {
  const p = url.pathname;
  const method = req.method;
  const u = userFrom(req);

  // ---- 登录会话 ----
  if (p === '/api/login' && method === 'POST') {
    const b = await body(req);
    const row = one('SELECT * FROM users WHERE phone=?', String(b.phone||'').trim());
    if (!row || row.status !== 'active') return fail(res, 401, '账号不存在或已停用');
    if (!verifyPassword(String(b.password||''), row.password_enc)) return fail(res, 401, '密码错误');
    const token = crypto.randomBytes(24).toString('hex');
    run('INSERT INTO sessions(token,user_id,expires_at) VALUES(?,?,?)', token, row.id, Date.now() + 7*86400000);
    res.writeHead(200, { 'Content-Type':'application/json; charset=utf-8', 'Set-Cookie': `sid=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${7*86400}` });
    return res.end(JSON.stringify({ ok:true, data: publicUser(row) }));
  }
  if (p === '/api/logout' && method === 'POST') {
    if (u) run('DELETE FROM sessions WHERE token=?', cookies(req).sid);
    res.writeHead(200, { 'Content-Type':'application/json; charset=utf-8', 'Set-Cookie':'sid=; Path=/; HttpOnly; Max-Age=0' });
    return res.end(JSON.stringify({ ok:true }));
  }
  if (p === '/api/public/teachers') {
    return ok(res, q("SELECT id,name FROM users WHERE role='teacher' AND status='active' ORDER BY id"));
  }
  if (p === '/api/me') return u ? ok(res, { user: publicUser(u), students: u.role === 'parent'
      ? q('SELECT s.*, (SELECT COUNT(*) FROM credits WHERE student_id=s.id) AS credit_rows FROM students s WHERE s.parent_phone=? AND s.status=?', u.phone, 'active')
      : [] }) : fail(res, 401, '未登录');

  // ---- 审批结果通知（家长/老师红点核对） ----
  if (p === '/api/notifications' && u) {
    return ok(res, q('SELECT * FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 100', u.id));
  }
  if (p === '/api/notifications/read' && method === 'POST') {
    if (!u) return fail(res, 401, '未登录');
    const b = await body(req);
    if (b.all) run('UPDATE notifications SET is_read=1 WHERE user_id=?', u.id);
    else if (b.id) run('UPDATE notifications SET is_read=1 WHERE id=? AND user_id=?', b.id, u.id);
    else if (b.kind) run('UPDATE notifications SET is_read=1 WHERE user_id=? AND kind=?', u.id, String(b.kind));
    return ok(res, {});
  }

  if (p === '/api/change-password' && method === 'POST') {
    if (!u) return fail(res, 401, '未登录');
    const b = await body(req);
    if (!b.new_password || String(b.new_password).length < 6) return fail(res, 400, '新密码至少 6 位');
    run('UPDATE users SET password_enc=?, must_change=0 WHERE id=?', encryptPassword(b.new_password), u.id);
    audit('修改密码', 'user', u.id, '', '本人修改', u.id);
    return ok(res, {});
  }

  // ---- 家长注册申请 ----
  if (p === '/api/register' && method === 'POST') {
    const b = await body(req);
    const phone = String(b.phone||'').trim();
    const relation = String(b.relation||'').trim();
    if (!/^1\d{10}$/.test(phone)) return fail(res, 400, '请输入 11 位手机号');
    if (!relation) return fail(res, 400, '请填写亲属关系');
    if (one('SELECT id FROM users WHERE phone=?', phone)) return fail(res, 400, '该手机号已开通账号');
    const count = one('SELECT COUNT(*) AS n FROM students WHERE parent_phone=?', phone).n;
    if (count >= 3) return fail(res, 400, '一个手机号最多绑定 3 名学生');
    const teacher = one('SELECT id FROM users WHERE id=? AND role=?', b.teacher_id, 'teacher');
    if (!teacher) return fail(res, 400, '请选择报名老师');
    run(`INSERT INTO audit_logs(action,target_type,target_id,old_value,new_value,operator_id,created_at) VALUES('家长注册申请','phone',0,?,?,0,?)`,
      '', JSON.stringify(b), now());
    return ok(res, { message: '资料已提交，请等待管理员开通账号' });
  }

  // ---- 家长端 ----
  if (p === '/api/parent/credits' && u && u.role === 'parent') {
    return ok(res, q(`SELECT s.id AS student_id, s.name, s.nickname, c.teacher_id, u.name AS teacher_name,
      c.total, c.reserved, c.attended, (c.total-c.reserved-c.attended) AS remaining
      FROM students s JOIN credits c ON c.student_id=s.id LEFT JOIN users u ON u.id=c.teacher_id
      WHERE s.parent_phone=? AND s.status=? ORDER BY s.id, c.teacher_id`, u.phone, 'active'));
  }
  if (p === '/api/parent/slots' && u && u.role === 'parent') {
    const date = String(url.searchParams.get('date') || C.todayStr());
    const tid = Number(url.searchParams.get('teacher_id'));
    if (!tid) return fail(res, 400, '缺少老师');
    const bound = one('SELECT bound_teacher_id FROM students WHERE id=? AND parent_phone=?', Number(url.searchParams.get('student_id')), u.phone);
    if (!bound) return fail(res, 403, '无权查看该学生');
    return ok(res, C.generateSlots(tid, date, C.DAY_WINDOW));
  }
  if (p === '/api/parent/book' && method === 'POST') {
    if (!u || u.role !== 'parent') return fail(res, 403, '仅家长可操作');
    const b = await body(req);
    const student = one('SELECT * FROM students WHERE id=? AND parent_phone=?', b.student_id, u.phone);
    if (!student) return fail(res, 403, '无权操作该学生');
    try {
      const v = C.createBooking({ studentId: student.id, teacherId: Number(b.teacher_id), date: b.date, startMin: Number(b.start_min), operator: u });
      notifyChange({ scope:'teacher', teacherId:Number(b.teacher_id), operatorId:u.id,
        kind:'booking_new', title:'新预约待审核',
        detail:`${student.name} 申请 ${b.date} ${C.fmtTime(Number(b.start_min))} 的预约，请在审批中处理`, refId:v.id });
      return ok(res, v);
    }
    catch (e) { return fail(res, 400, e.message); }
  }
  if (p === '/api/parent/bookings' && u && u.role === 'parent') {
    const sid = Number(url.searchParams.get('student_id'));
    const own = one('SELECT id FROM students WHERE id=? AND parent_phone=?', sid, u.phone);
    if (!own) return fail(res, 403, '无权查看');
    return ok(res, q('SELECT * FROM bookings WHERE student_id=? ORDER BY date DESC, start_min DESC', sid).map(C.bookingView));
  }
  if (p === '/api/parent/notes' && u && u.role === 'parent') {
    const sid = Number(url.searchParams.get('student_id'));
    const own = one('SELECT id FROM students WHERE id=? AND parent_phone=?', sid, u.phone);
    if (!own) return fail(res, 403, '无权查看');
    return ok(res, q('SELECT n.*, u.name AS teacher_name FROM notes n LEFT JOIN users u ON u.id=n.teacher_id WHERE n.student_id=? AND n.visible=1 ORDER BY n.created_at DESC', sid));
  }
  // 家长端：名下孩子列表 / 添加孩子（最多 3 个，新孩子课时 0、老师空）
  if (p === '/api/parent/students' && u && u.role === 'parent') {
    if (method === 'POST') {
      const b = await body(req);
      const name = String(b.name||'').trim();
      if (!name) return fail(res, 400, '请填写孩子姓名');
      const cnt = one('SELECT COUNT(*) AS n FROM students WHERE parent_phone=? AND status=?', u.phone, 'active').n;
      if (cnt >= 3) return fail(res, 400, '一个家长最多添加 3 名孩子');
      tx(() => {
        run('INSERT INTO students(name,nickname,parent_phone,bound_teacher_id,status,created_at) VALUES(?,?,?,?,?,?)', name, String(b.nickname||'').trim(), u.phone, null, 'active', now());
        audit('家长添加孩子', 'parent', u.id, cnt, cnt+1, u.id);
      });
      return ok(res, {});
    }
    return ok(res, q('SELECT * FROM students WHERE parent_phone=? AND status=? ORDER BY id', u.phone, 'active'));
  }
  // 家长端：全部课时变动留痕（充值/扣减/转移/锁定/返还，跨所有孩子）
  if (p === '/api/parent/credit-logs' && u && u.role === 'parent') {
    return ok(res, q(`SELECT cl.*, s.name AS student_name, s.nickname, teacher.name AS teacher_name
      FROM credit_logs cl JOIN students s ON s.id=cl.student_id LEFT JOIN users teacher ON teacher.id=cl.teacher_id
      WHERE s.parent_phone=? ORDER BY cl.id DESC LIMIT 200`, u.phone));
  }
  // 用户自助改基础信息（仅姓名；手机号需管理员改，前端弹提示）
  if (p === '/api/profile/update' && method === 'POST') {
    if (!u) return fail(res, 401, '未登录');
    const b = await body(req);
    const name = String(b.name||'').trim();
    if (!name) return fail(res, 400, '姓名不能为空');
    run('UPDATE users SET name=? WHERE id=?', name, u.id);
    audit('修改本人资料', 'user', u.id, u.name, name, u.id);
    return ok(res, {});
  }

  // ---- 通用：对自己相关预约的操作 ----
  if (p === '/api/booking/cancel' && method === 'POST') {
    if (!u) return fail(res, 401, '未登录');
    const b = await body(req);
    const bk = one('SELECT * FROM bookings WHERE id=?', b.booking_id);
    if (!bk) return fail(res, 404, '预约不存在');
    const isOwnerParent = u.role === 'parent' && one('SELECT id FROM students WHERE id=? AND parent_phone=?', bk.student_id, u.phone);
    const isTeacher = u.role === 'teacher' && bk.teacher_id === u.id;
    if (!u.is_admin && !isTeacher && !isOwnerParent) return fail(res, 403, '无权取消该预约');
    try {
      if (u.role === 'parent' && !u.is_admin) {
        if (bk.status !== 'pending') throw new Error('本课已确认或已结束，请走「申请取消」流程');
        // v7.6：未确认的预约家长随时可取消，无 48 小时限制
      }
      if (isTeacher && !u.is_admin && bk.status === 'completed') throw new Error('已完成课程仅管理员可取消');
      const wasPending = bk.status === 'pending';
      const v = C.changeStatus(bk.id, 'cancelled', u, b.reason || '取消预约', {});
      const who = u.role==='parent' ? '家长' : u.role==='teacher' ? '老师' : '管理员';
      // v7.6：学生取消「尚未同意」的预约——距上课 >48h 课程未临近，老师无需知情；
      // ≤48h 临近上课，须通知老师。其余取消（老师/管理员操作）学生端必达。
      const notifyIt = !(u.role === 'parent' && wasPending && C.hoursUntil(bk.date, bk.start_min) > 48);
      if (notifyIt) {
        const scope = u.role==='parent' ? 'teacher' : 'both';
        notifyChange({ scope, studentId:bk.student_id, teacherId:bk.teacher_id, operatorId:u.id,
          kind:'booking_cancelled', title:'预约已取消',
          detail:`${stuNameOf(bk.student_id)} ${bk.date} ${C.fmtTime(bk.start_min)} 的预约已被${who}取消${b.reason?'，原因：'+b.reason:''}`, refId:bk.id });
      }
      return ok(res, v);
    } catch (e) { return fail(res, 400, e.message); }
  }
  if (p === '/api/booking/approve' && method === 'POST') {
    if (!u || (u.role !== 'teacher' && !u.is_admin)) return fail(res, 403, '无权审核');
    const b = await body(req);
    const bk = one('SELECT * FROM bookings WHERE id=?', b.booking_id);
    if (!bk || bk.status !== 'pending') return fail(res, 400, '该预约不可审核');
    if (!u.is_admin && bk.teacher_id !== u.id) return fail(res, 403, '只能审核自己名下预约');
    try {
      if (b.action === 'approve') {
        const v = C.changeStatus(bk.id, 'confirmed', u, '审核同意');
        notifyChange({ scope:'parent', studentId:bk.student_id, teacherId:bk.teacher_id, operatorId:u.id,
          kind:'booking_review', title:'预约已通过',
          detail:`${stuNameOf(bk.student_id)} ${bk.date} ${C.fmtTime(bk.start_min)} 的预约已通过，请按时上课`, refId:bk.id });
        return ok(res, v);
      }
      if (b.action === 'reject') {
        if (!String(b.reason||'').trim()) return fail(res, 400, '驳回必须填写理由');
        const v = C.changeStatus(bk.id, 'rejected', u, b.reason);
        notifyChange({ scope:'parent', studentId:bk.student_id, teacherId:bk.teacher_id, operatorId:u.id,
          kind:'booking_review', title:'预约已驳回',
          detail:`${stuNameOf(bk.student_id)} ${bk.date} ${C.fmtTime(bk.start_min)} 的预约已驳回${b.reason?'，理由：'+b.reason:''}`, refId:bk.id });
        return ok(res, v);
      }
      return fail(res, 400, '未知操作');
    } catch (e) { return fail(res, 400, e.message); }
  }
  if (p === '/api/booking/mark-done' && method === 'POST') {
    if (!u || (u.role !== 'teacher' && !u.is_admin)) return fail(res, 403, '无权操作');
    const b = await body(req);
    const bk = one('SELECT * FROM bookings WHERE id=?', b.booking_id);
    if (!bk || bk.status !== 'confirmed') return fail(res, 400, '仅已确认课程可标记');
    if (!u.is_admin && bk.teacher_id !== u.id) return fail(res, 403, '只能标记自己名下课程');
    if (C.hoursUntil(bk.date, bk.start_min) > 0) return fail(res, 400, '课程尚未开始，不能提前标记已上课');
    try {
      const v = C.changeStatus(bk.id, 'completed', u, '标记已上课');
      notifyChange({ scope:'parent', studentId:bk.student_id, teacherId:bk.teacher_id, operatorId:u.id,
        kind:'booking_completed', title:'课程已完成',
        detail:`${stuNameOf(bk.student_id)} ${bk.date} ${C.fmtTime(bk.start_min)} 的课程已标记已上课，已扣除 1 课时`, refId:bk.id });
      return ok(res, v);
    }
    catch (e) { return fail(res, 400, e.message); }
  }
  if (p === '/api/booking/cancel-request' && method === 'POST') {
    if (!u || u.role !== 'teacher') return fail(res, 403, '仅老师可提交');
    const b = await body(req);
    const bk = one('SELECT * FROM bookings WHERE id=?', b.booking_id);
    if (!bk || bk.status !== 'confirmed' || bk.teacher_id !== u.id) return fail(res, 400, '仅可申请取消自己名下已确认课程');
    if (!b.evidence || !String(b.evidence).startsWith('data:image')) return fail(res, 400, '必须上传已与家长沟通的微信截图');
    run("UPDATE cancel_requests SET status='rejected', handled_at=? WHERE booking_id=? AND status='pending'", now(), bk.id);
    const dir = path.join(DATA_DIR, 'uploads'); fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `evidence_${bk.id}_${Date.now()}.png`);
    fs.writeFileSync(file, Buffer.from(String(b.evidence).split(',')[1], 'base64'));
    const id = run("INSERT INTO cancel_requests(booking_id,teacher_id,evidence_path,applicant,status,created_at) VALUES(?,?,?,?,?,?)", bk.id, u.id, file, 'teacher', 'pending', now()).lastInsertRowid;
    bookingLog(bk, 'confirmed', 'confirmed', u, '老师提交取消申请（待审批）', id, null, null);
    audit('提交取消申请', 'booking', bk.id, 'confirmed', 'cancel_pending', u.id);
    // v7.6：提交时只通知审批人（管理员待办），不通知另一端（家长）
    notifyAdmins('cancel_new', '新取消申请', `${u.name} 为 ${stuNameOf(bk.student_id)} 的 ${bk.date} 课程提交取消申请，请审批`, id);
    return ok(res, { id });
  }
  // v7.6：家长对「已确认」预约提交取消申请（状态保持已确认不变、无需截图）
  if (p === '/api/parent/cancel-request' && method === 'POST') {
    if (!u || u.role !== 'parent' || u.is_admin) return fail(res, 403, '仅家长可提交');
    const b = await body(req);
    const bk = one('SELECT * FROM bookings WHERE id=?', b.booking_id);
    if (!bk || bk.status !== 'confirmed') return fail(res, 400, '仅已确认课程可申请取消');
    if (!one('SELECT id FROM students WHERE id=? AND parent_phone=?', bk.student_id, u.phone)) return fail(res, 403, '无权操作');
    // 同一预约只允许一条待处理取消申请（覆盖旧 pending）
    run("UPDATE cancel_requests SET status='rejected', handled_at=? WHERE booking_id=? AND status='pending'", now(), bk.id);
    const id = run("INSERT INTO cancel_requests(booking_id,teacher_id,evidence_path,applicant,status,created_at) VALUES(?,?,?,?,?,?)", bk.id, bk.teacher_id, '', 'parent', 'pending', now()).lastInsertRowid;
    bookingLog(bk, 'confirmed', 'confirmed', u, '家长提交取消申请（待审批，状态保持已确认）', id, null, null);
    audit('家长提交取消申请', 'booking', bk.id, 'confirmed', 'cancel_pending', u.id);
    // 提交时只通知审批人（老师+管理员待办），不通知另一端
    notifyUser(bk.teacher_id, 'cancel_new', '新取消申请', `${stuNameOf(bk.student_id)} 家长申请取消 ${bk.date} ${C.fmtTime(bk.start_min)} 课程，请在审批中处理`, id);
    notifyAdmins('cancel_new', '新取消申请', `${stuNameOf(bk.student_id)} 家长申请取消 ${bk.date} 课程，请审批`, id);
    return ok(res, { id });
  }
  if (p === '/api/cancel-requests' && (u?.is_admin)) {
    return ok(res, q(`SELECT cr.*, b.date, b.start_min, s.name AS student_name, u.name AS teacher_name
      FROM cancel_requests cr JOIN bookings b ON b.id=cr.booking_id JOIN students s ON s.id=b.student_id
      JOIN users u ON u.id=cr.teacher_id WHERE cr.status='pending' ORDER BY cr.created_at`));
  }
  if (p === '/api/evidence' && u && u.is_admin) {
    const id = Number(url.searchParams.get('id'));
    const cr = one('SELECT * FROM cancel_requests WHERE id=?', id);
    if (!cr) return fail(res, 404, '附件不存在');
    if (!fs.existsSync(cr.evidence_path)) return fail(res, 404, '文件已丢失');
    return send(res, 200, fs.readFileSync(cr.evidence_path), 'image/png');
  }
  // v7.6 补录已上课证据查看
  if (p === '/api/makeup/evidence' && u && u.is_admin) {
    const id = Number(url.searchParams.get('id'));
    const bk = one('SELECT evidence_path FROM bookings WHERE id=? AND evidence_path<>?', id, '');
    if (!bk) return fail(res, 404, '证据不存在');
    if (!fs.existsSync(bk.evidence_path)) return fail(res, 404, '文件已丢失');
    return send(res, 200, fs.readFileSync(bk.evidence_path), 'image/png');
  }
  // v7.6：取消申请可由老师或管理员任一审批（二选一、状态同步），无需双方都同意
  if (p === '/api/cancel-request/review' && method === 'POST') {
    if (!u || (u.role !== 'teacher' && !u.is_admin)) return fail(res, 403, '无权审批');
    const b = await body(req);
    const cr = one('SELECT * FROM cancel_requests WHERE id=? AND status=?', b.request_id, 'pending');
    if (!cr) return fail(res, 400, '申请不存在或已处理');
    const bkForNotice = one('SELECT * FROM bookings WHERE id=?', cr.booking_id);
    // 老师只能审批自己名下、学生提交的取消申请；管理员可审批任意
    if (!u.is_admin && (bkForNotice.teacher_id !== u.id || cr.applicant !== 'parent')) return fail(res, 403, '只能审批自己名下学生提交的取消申请');
    const stuForCancel = one('SELECT name FROM students WHERE id=?', bkForNotice.student_id);
    const verdict = b.approve ? '已通过' : '未通过';
    const who = u.is_admin ? '管理员' : u.name;
    const detail = `${stuForCancel?.name || '学生'} ${bkForNotice.date} ${C.fmtTime(bkForNotice.start_min)} 的取消申请，${who}${verdict}`;
    try {
      tx(() => {
        run('UPDATE cancel_requests SET status=?, handled_by=?, handled_at=? WHERE id=?', b.approve ? 'approved' : 'rejected', u.id, now(), cr.id);
        if (b.approve) C.changeStatus(cr.booking_id, 'cancelled', u, `${who}批准取消申请`, { evidence_id: cr.id });
        else { const bk = one('SELECT * FROM bookings WHERE id=?', cr.booking_id); bookingLog(bk, 'confirmed', 'confirmed', u, `${who}驳回取消申请`, cr.id, null, null); }
        audit(b.approve ? '批准取消申请' : '驳回取消申请', 'cancel_request', cr.id, 'pending', b.approve ? 'approved' : 'rejected', u.id);
        notifyReviewResult({ applicant:cr.applicant, studentId:bkForNotice.student_id, teacherId:bkForNotice.teacher_id,
          approver:u, kind:'cancel_review', title:'取消申请' + verdict, detail, refId:cr.id });
      });
      return ok(res, {});
    } catch (e) { return fail(res, 400, e.message); }
  }

  // ---- 老师端 ----
  if (p === '/api/teacher/students' && u && (u.role === 'teacher' || u.is_admin)) {
    return ok(res, q(`SELECT DISTINCT s.id, s.name, s.nickname, s.bound_teacher_id,
       (SELECT name FROM users WHERE id=s.bound_teacher_id) AS bound_name
       FROM students s WHERE s.status='active' AND (s.bound_teacher_id=? OR EXISTS(
         SELECT 1 FROM bookings b WHERE b.student_id=s.id AND b.teacher_id=? AND b.status IN ('pending','confirmed')))
       ORDER BY s.id`, u.id, u.id));
  }
  if (p === '/api/teacher/credits' && u && (u.role === 'teacher' || u.is_admin)) {
    return ok(res, q(`SELECT s.id AS student_id, s.name, s.nickname, c.total, c.reserved, c.attended,
      (c.total-c.reserved-c.attended) AS remaining FROM credits c JOIN students s ON s.id=c.student_id
      WHERE c.teacher_id=? AND s.status='active' ORDER BY s.id`, u.id));
  }
  if (p === '/api/teacher/bookings' && u && (u.role === 'teacher' || u.is_admin)) {
    return ok(res, q('SELECT * FROM bookings WHERE teacher_id=? ORDER BY date DESC, start_min DESC', u.id).map(C.bookingView));
  }
  if (p === '/api/teacher/availability' && u && (u.role === 'teacher' || u.is_admin)) {
    return ok(res, q('SELECT * FROM availability WHERE teacher_id=? ORDER BY date, block_index', u.id));
  }
  if (p === '/api/teacher/availability/set' && method === 'POST') {
    if (!u || (u.role !== 'teacher' && !u.is_admin)) return fail(res, 403, '无权设置');
    const b = await body(req);
    const date = b.date, blocks = b.blocks || [];
    if (C.diffDays(date) < 0 || C.diffDays(date) > C.MAX_DAYS) return fail(res, 400, '日期超出今日 +180 天范围');
    if (blocks.length < 1 || blocks.length > 3) return fail(res, 400, '单日需 1-3 个时间块');
    const sorted = [...blocks].sort((a,b2)=>a.start-b2.start);
    let prevEnd = -1;
    for (const bl of sorted) {
      if (!C.isSlot(bl.start) || !C.isSlot(bl.end)) return fail(res, 400, '时间需为 15 分钟刻度');
      if (bl.start < 7*60+30 || bl.end > 21*60) return fail(res, 400, '时间块需在 07:30-21:00 内');
      if (bl.end - bl.start < 60) return fail(res, 400, '每块最短 1 小时');
      if (bl.start < prevEnd) return fail(res, 400, '时间块不可重叠');
      prevEnd = bl.end;
    }
    const affected = q(`SELECT DISTINCT b.id FROM bookings b JOIN availability a ON a.teacher_id=b.teacher_id AND a.date=b.date
       WHERE b.teacher_id=? AND b.date=? AND b.status IN ('pending','confirmed')`, u.id, date);
    if (affected.length && !b.evidence) return fail(res, 400, '该日期已有预约，修改排期必须上传与家长沟通的凭证');
    tx(() => {
      run('DELETE FROM availability WHERE teacher_id=? AND date=?', u.id, date);
      sorted.forEach((bl, i) => run('INSERT INTO availability(teacher_id,date,block_index,start_min,end_min,created_at) VALUES(?,?,?,?,?,?)', u.id, date, i+1, bl.start, bl.end, now()));
      if (affected.length) {
        const dir = path.join(DATA_DIR, 'uploads'); fs.mkdirSync(dir, { recursive: true });
        const file = path.join(dir, `schedule_${u.id}_${Date.now()}.png`);
        fs.writeFileSync(file, Buffer.from(String(b.evidence).split(',')[1], 'base64'));
        audit('修改已有预约的排期', 'availability', u.id, date, JSON.stringify(sorted), u.id);
      } else audit('设置排期', 'availability', u.id, date, JSON.stringify(sorted), u.id);
    });
    return ok(res, {});
  }
  // 老师排期：先设时间块、再批量选日期（同一组时间块写入多个日期）
  if (p === '/api/teacher/availability/set-batch' && method === 'POST') {
    if (!u || (u.role !== 'teacher' && !u.is_admin)) return fail(res, 403, '无权设置');
    const b = await body(req);
    const dates = Array.isArray(b.dates) ? [...new Set(b.dates.map(String))] : [];
    const blocks = b.blocks || [];
    if (!dates.length) return fail(res, 400, '请至少选择一个日期');
    if (dates.length > 180) return fail(res, 400, '单次最多 180 个日期');
    if (blocks.length < 1 || blocks.length > 3) return fail(res, 400, '单日需 1-3 个时间块');
    const sorted = [...blocks].sort((a,b2)=>a.start-b2.start);
    let prevEnd = -1;
    for (const bl of sorted) {
      if (!C.isSlot(bl.start) || !C.isSlot(bl.end)) return fail(res, 400, '时间需为 15 分钟刻度');
      if (bl.start < 7*60+30 || bl.end > 21*60) return fail(res, 400, '时间块需在 07:30-21:00 内');
      if (bl.end - bl.start < 60) return fail(res, 400, '每块最短 1 小时');
      if (bl.start < prevEnd) return fail(res, 400, '时间块不可重叠');
      prevEnd = bl.end;
    }
    for (const date of dates) if (C.diffDays(date) < 0 || C.diffDays(date) > C.MAX_DAYS) return fail(res, 400, '日期需在今日 +180 天内');
    let affected = [];
    for (const date of dates) {
      affected = affected.concat(q(`SELECT DISTINCT b.id FROM bookings b JOIN availability a ON a.teacher_id=b.teacher_id AND a.date=b.date
        WHERE b.teacher_id=? AND b.date=? AND b.status IN ('pending','confirmed')`, u.id, date));
    }
    if (affected.length && !b.evidence) return fail(res, 400, '所选日期已有预约，修改排期必须上传与家长沟通的凭证');
    tx(() => {
      for (const date of dates) {
        run('DELETE FROM availability WHERE teacher_id=? AND date=?', u.id, date);
        sorted.forEach((bl, i) => run('INSERT INTO availability(teacher_id,date,block_index,start_min,end_min,created_at) VALUES(?,?,?,?,?,?)', u.id, date, i+1, bl.start, bl.end, now()));
        audit('批量设置排期', 'availability', u.id, date, JSON.stringify(sorted), u.id);
      }
      if (affected.length) {
        const dir = path.join(DATA_DIR, 'uploads'); fs.mkdirSync(dir, { recursive: true });
        const file = path.join(dir, `batch_schedule_${u.id}_${Date.now()}.png`);
        fs.writeFileSync(file, Buffer.from(String(b.evidence).split(',')[1], 'base64'));
      }
    });
    return ok(res, { count: dates.length });
  }
  // 区间复制：源区间 [from_start,from_end] 与目标区间 [to_start,to_end] 按日序一一对应。
  // 目标当日无排期 → 直接写入；目标当日已有独立设定 → 需 confirm=true（弹窗列出原设置、老师截图核对后确认覆盖）。
  if (p === '/api/teacher/availability/copy-range' && method === 'POST') {
    if (!u || (u.role !== 'teacher' && !u.is_admin)) return fail(res, 403, '无权设置');
    const b = await body(req);
    const range = (s,e) => { const out=[]; let cur=s; let guard=0; while (cur<=e && guard++<400) { out.push(cur); cur=C.addDays(cur,1); } return out; };
    const fromDates = range(b.from_start, b.from_end), toDates = range(b.to_start, b.to_end);
    if (!fromDates.length || !toDates.length) return fail(res, 400, '请选择完整的源区间与目标区间');
    if (fromDates.length !== toDates.length) return fail(res, 400, '源区间与目标区间天数必须一致（按日序对应）');
    if (toDates.length > 180) return fail(res, 400, '单次最多复制 180 天');
    for (const d of [...fromDates, ...toDates]) if (C.diffDays(d) < 0 || C.diffDays(d) > C.MAX_DAYS) return fail(res, 400, '日期需在今日 +180 天内');
    const plan = toDates.map((td, i) => {
      const src = q('SELECT start_min,end_min FROM availability WHERE teacher_id=? AND date=? ORDER BY block_index', u.id, fromDates[i]);
      const existing = q('SELECT block_index,start_min,end_min FROM availability WHERE teacher_id=? AND date=? ORDER BY block_index', u.id, td);
      return { from: fromDates[i], to: td, blocks: src.map(x=>({start:x.start_min,end:x.end_min})), existing };
    });
    const conflicts = plan.filter(x => x.blocks.length && x.existing.length).map(x => ({ date:x.to, blocks:x.existing }));
    if (conflicts.length && b.confirm !== true) return ok(res, { need_confirm:true, conflicts, count:plan.length });
    let changed = 0;
    tx(() => {
      for (const x of plan) {
        if (!x.blocks.length) continue; // 源无排期 → 目标保持不动
        run('DELETE FROM availability WHERE teacher_id=? AND date=?', u.id, x.to);
        x.blocks.forEach((bl, i) => run('INSERT INTO availability(teacher_id,date,block_index,start_min,end_min,created_at) VALUES(?,?,?,?,?,?)', u.id, x.to, i+1, bl.start, bl.end, now()));
        audit('区间复制排期', 'availability', u.id, x.to, `${x.from} → ${x.to}`, JSON.stringify(x.blocks));
        changed++;
      }
    });
    return ok(res, { need_confirm:false, count:plan.length, changed });
  }
  // 当前用户的待处理审批（家长/老师核查用）
  if (p === '/api/requests/pending' && u) {
    const cancels = q(`SELECT cr.id, 'cancel' AS type, '待审批' AS status, cr.created_at, cr.applicant,
        b.date, b.start_min, NULL AS requested_date, NULL AS requested_start, b.student_id,
        cr.teacher_id AS teacher_id, s.name AS student_name, s.nickname, t.name AS teacher_name
      FROM cancel_requests cr JOIN bookings b ON b.id=cr.booking_id
      JOIN students s ON s.id=b.student_id JOIN users t ON t.id=cr.teacher_id WHERE cr.status='pending'`);
    const rescheds = q(`SELECT r.id, 'reschedule' AS type, '待审批' AS status, r.created_at, r.applicant,
        b.date, b.start_min, r.requested_date, r.requested_start, b.student_id,
        b.teacher_id AS teacher_id, s.name AS student_name, s.nickname, t.name AS teacher_name
      FROM reschedule_requests r JOIN bookings b ON b.id=r.booking_id
      JOIN students s ON s.id=b.student_id JOIN users t ON t.id=b.teacher_id WHERE r.status='pending'`);
    const myStudentIds = u.role === 'parent' ? q('SELECT id FROM students WHERE parent_phone=?', u.phone).map(s=>s.id) : [];
    const mine = arr => arr.filter(x => u.is_admin
      || (u.role === 'teacher' && x.teacher_name === u.name)
      || (u.role === 'parent' && myStudentIds.includes(x.student_id)));
    return ok(res, [...mine(cancels), ...mine(rescheds)].sort((a,b)=>String(a.created_at).localeCompare(String(b.created_at))));
  }
  if (p === '/api/teacher/notes' && u && (u.role === 'teacher' || u.is_admin)) {
    if (method === 'POST') {
      const b = await body(req);
      const sid = Number(b.student_id);
      const allowed = one(`SELECT id FROM students WHERE id=? AND (bound_teacher_id=? OR EXISTS(SELECT 1 FROM bookings WHERE student_id=? AND teacher_id=?))`, sid, u.id, sid, u.id);
      if (!allowed) return fail(res, 403, '无权为该学生填写备注');
      const visible = b.visible ? 1 : 0;
      run('INSERT INTO notes(student_id,teacher_id,content,visible,created_at) VALUES(?,?,?,?,?)', sid, u.id, String(b.content||''), visible, now());
      if (visible) {
        const sn = one('SELECT name FROM students WHERE id=?', sid);
        notifyUser(parentUserIdOf(sid), 'note_visible', '学习进度更新',
          `老师为 ${sn?.name || '孩子'} 新增了一条家长可见的进度留言，请到「进度」查看`, sid);
      }
      return ok(res, {});
    }
    return ok(res, q('SELECT n.*, u.name AS teacher_name, s.name AS student_name FROM notes n LEFT JOIN users u ON u.id=n.teacher_id LEFT JOIN students s ON s.id=n.student_id WHERE n.teacher_id=? OR n.visible=1 ORDER BY n.created_at DESC', u.id));
  }

  // ---- 管理员端 ----
  const admin = u && u.is_admin ? u : null;
  if (p === '/api/admin/students' && admin) {
    return ok(res, q(`SELECT s.*, u.name AS teacher_name,
      (SELECT SUM(total) FROM credits WHERE student_id=s.id) AS total,
      (SELECT SUM(reserved) FROM credits WHERE student_id=s.id) AS reserved,
      (SELECT SUM(attended) FROM credits WHERE student_id=s.id) AS attended
      FROM students s LEFT JOIN users u ON u.id=s.bound_teacher_id ORDER BY s.id`));
  }
  if (p === '/api/admin/credits' && admin) {
    return ok(res, q(`SELECT c.*, s.name AS student_name, s.nickname, u.name AS teacher_name,
      (c.total-c.reserved-c.attended) AS remaining FROM credits c JOIN students s ON s.id=c.student_id
      LEFT JOIN users u ON u.id=c.teacher_id ORDER BY s.id, c.teacher_id`));
  }
  if (p === '/api/admin/teachers' && admin) return ok(res, q("SELECT id,name,phone,role,is_admin,status FROM users WHERE role IN ('teacher','admin') ORDER BY id"));
  // 管理员查询指定老师在日期范围内的可预约时段（日历叠加显示用）
  if (p === '/api/admin/availability' && admin) {
    const tid = Number(url.searchParams.get('teacher_id'));
    const from = url.searchParams.get('from'), to = url.searchParams.get('to');
    if (!tid || !from || !to) return ok(res, []);
    return ok(res, q('SELECT teacher_id,date,block_index,start_min,end_min FROM availability WHERE teacher_id=? AND date>=? AND date<=? ORDER BY date,block_index', tid, from, to));
  }
  // 指定老师名下的学生（当前绑定 + 仍有未完成预约挂名），供管理员日历老师-学生联动
  if (p === '/api/admin/teacher-students' && admin) {
    const tid = Number(url.searchParams.get('teacher_id'));
    if (!tid) return ok(res, []);
    return ok(res, q(`SELECT DISTINCT s.id, s.name, s.nickname, s.bound_teacher_id,
       (SELECT name FROM users WHERE id=s.bound_teacher_id) AS bound_name
       FROM students s WHERE s.status='active' AND (s.bound_teacher_id=? OR EXISTS(
         SELECT 1 FROM bookings b WHERE b.student_id=s.id AND b.teacher_id=? AND b.status IN ('pending','confirmed')))
       ORDER BY s.id`, tid, tid));
  }
  if (p === '/api/admin/recharge' && method === 'POST') {
    if (!admin) return fail(res, 403, '无权操作');
    const b = await body(req);
    const n = Math.trunc(Number(b.amount));
    if (!Number.isInteger(n) || n === 0) return fail(res, 400, '请输入非零整数课时');
    const tid = Number(b.teacher_id);
    if (!one('SELECT id FROM users WHERE id=?', tid)) return fail(res, 400, '归属老师不存在');
    tx(() => {
      C.ensureCredit(b.student_id, tid);
      const before = C.getCredits(b.student_id, tid);
      run('UPDATE credits SET total=total+? WHERE student_id=? AND teacher_id=?', n, b.student_id, tid);
      creditLog(b.student_id, tid, '充值/调整', n, 0, 0, admin.id, b.note || '管理员充值');
      audit('课时充值/调整', 'student', b.student_id, before.total, before.total + n, admin.id);
      const dir = n > 0 ? '增加' : '扣减';
      notifyUser(parentUserIdOf(b.student_id), 'credit_change', `课时${dir}通知`, `管理员为 ${stuNameOf(b.student_id)}${dir} ${Math.abs(n)} 节课时（${one('SELECT name FROM users WHERE id=?', tid)?.name||'老师'}名下，${b.note||'管理员调整'}），可在「课时」页查看明细`, b.student_id);
    });
    return ok(res, {});
  }
  if (p === '/api/admin/transfer-credit' && method === 'POST') {
    if (!admin) return fail(res, 403, '无权操作');
    const b = await body(req);
    const n = Math.trunc(Number(b.amount));
    const from = Number(b.from_teacher), to = Number(b.to_teacher);
    if (!Number.isInteger(n) || n <= 0) return fail(res, 400, '请输入正整数课时');
    if (from === to) return fail(res, 400, '转出与转入老师不能相同');
    const c1 = C.getCredits(b.student_id, from), c2 = C.getCredits(b.student_id, to);
    if (C.remaining(c1) < n) return fail(res, 400, '转出老师名下未预约课时不足');
    tx(() => {
      C.ensureCredit(b.student_id, to);
      run('UPDATE credits SET total=total-? WHERE student_id=? AND teacher_id=?', n, b.student_id, from);
      run('UPDATE credits SET total=total+? WHERE student_id=? AND teacher_id=?', n, b.student_id, to);
      creditLog(b.student_id, from, '转出', -n, 0, 0, admin.id, `管理员转移至老师 ${to}`);
      creditLog(b.student_id, to, '转入', n, 0, 0, admin.id, `管理员从老师 ${from} 转入`);
      audit('转移未预约课时', 'student', b.student_id, `老师${from}:${c1.total}`, `老师${from}:${c1.total-n} / 老师${to}:${c2.total+n}`, admin.id);
      const fn = one('SELECT name FROM users WHERE id=?', from)?.name||'老师', tn = one('SELECT name FROM users WHERE id=?', to)?.name||'老师';
      notifyUser(parentUserIdOf(b.student_id), 'credit_change', '课时转移通知', `管理员将 ${stuNameOf(b.student_id)} 名下 ${n} 节未预约课时从 ${fn} 转移到 ${tn}，可在「课时」页查看明细`, b.student_id);
    });
    return ok(res, {});
  }
  if (p === '/api/admin/bookings' && admin) {
    return ok(res, q('SELECT * FROM bookings ORDER BY date DESC, start_min DESC LIMIT 500').map(C.bookingView));
  }
  if (p === '/api/admin/availability/set' && method === 'POST') {
    if (!admin) return fail(res, 403, '无权操作');
    const b = await body(req);
    const date = b.date, blocks = b.blocks || [];
    if (C.diffDays(date) < 0 || C.diffDays(date) > C.MAX_DAYS) return fail(res, 400, '超出 180 天范围');
    if (blocks.length > 3) return fail(res, 400, '最多 3 块');
    tx(() => {
      run('DELETE FROM availability WHERE teacher_id=? AND date=?', b.teacher_id, date);
      blocks.forEach((bl,i)=>run('INSERT INTO availability(teacher_id,date,block_index,start_min,end_min,created_at) VALUES(?,?,?,?,?,?)', b.teacher_id, date, i+1, bl.start, bl.end, now()));
      audit('管理员设置排期', 'availability', b.teacher_id, date, JSON.stringify(blocks), admin.id);
    });
    return ok(res, {});
  }
  // v7.6 管理员补录已上课（历史课直接完成并抵扣课时，必须上传证据）
  if (p === '/api/admin/makeup-completed' && method === 'POST') {
    if (!admin) return fail(res, 403, '无权操作');
    const b = await body(req);
    if (!b.evidence || !String(b.evidence).startsWith('data:image')) return fail(res, 400, '必须上传聊天记录截图或上课照片作为证据');
    const studentId = Number(b.student_id), teacherId = Number(b.teacher_id);
    const creditTeacherId = b.credit_teacher_id ? Number(b.credit_teacher_id) : teacherId;
    const dir = path.join(DATA_DIR, 'makeup'); fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `makeup_${studentId}_${Date.now()}.png`);
    try {
      fs.writeFileSync(file, Buffer.from(String(b.evidence).split(',')[1], 'base64'));
      const v = C.makeupCompleted({ studentId, teacherId, date: b.date, startMin: Number(b.start_min),
        creditTeacherId, allowNegative: !!b.allow_negative, reason: b.reason || '', evidencePath: file, operator: admin });
      notifyChange({ scope:'parent', studentId, teacherId, operatorId:admin.id,
        kind:'booking_completed', title:'补录已上课通知',
        detail:`管理员补录 ${stuNameOf(studentId)} ${b.date} ${C.fmtTime(Number(b.start_min))} 的课程为已上课，已抵扣 1 课时（${one('SELECT name FROM users WHERE id=?',creditTeacherId)?.name||'老师'}名下）`, refId:v.id });
      return ok(res, v);
    } catch (e) { try { if (fs.existsSync(file)) fs.unlinkSync(file); } catch {} return fail(res, 400, e.message); }
  }
  if (p === '/api/admin/book' && method === 'POST') {
    if (!admin) return fail(res, 403, '无权操作');
    const b = await body(req);
    try {
      const v = C.createBooking({ studentId: Number(b.student_id), teacherId: Number(b.teacher_id), date: b.date, startMin: Number(b.start_min), operator: admin, isAdmin: true, creditTeacherId: Number(b.credit_teacher_id || b.teacher_id) });
      notifyChange({ scope:'parent', studentId:Number(b.student_id), teacherId:Number(b.teacher_id), operatorId:admin.id,
        kind:'booking_new', title:'新课程已排',
        detail:`管理员为 ${stuNameOf(Number(b.student_id))} 排课 ${b.date} ${C.fmtTime(Number(b.start_min))}（已确认），请留意`, refId:v.id });
      return ok(res, v);
    }
    catch (e) { return fail(res, 400, e.message); }
  }
  // 批量代排课：先选开始时间，再多选日期；每个日期在同一开始时间各生成一节。
  // 沿用代排课规则（直接已确认、锁定课时、不受 14 天限制）；任一冲突整批回滚。
  if (p === '/api/admin/book-batch' && method === 'POST') {
    if (!admin) return fail(res, 403, '无权操作');
    const b = await body(req);
    const dates = Array.isArray(b.dates) ? [...new Set(b.dates.map(String))] : [];
    const startMin = Number(b.start_min);
    if (!dates.length) return fail(res, 400, '请至少选择一个日期');
    if (dates.length > 180) return fail(res, 400, '单次最多选择 180 个日期');
    if (!C.isSlot(startMin)) return fail(res, 400, '开始时间必须是 15 分钟刻度');
    try {
      const created = tx(() => dates.map(date => C.createBooking({
        studentId: Number(b.student_id), teacherId: Number(b.teacher_id), date, startMin,
        operator: admin, isAdmin: true, creditTeacherId: Number(b.credit_teacher_id || b.teacher_id)
      })));
      notifyChange({ scope:'parent', studentId:Number(b.student_id), teacherId:Number(b.teacher_id), operatorId:admin.id,
        kind:'booking_new', title:'批量课程已排',
        detail:`管理员为 ${stuNameOf(Number(b.student_id))} 排了 ${created.length} 节课（${dates[0]} 起，${C.fmtTime(startMin)}，已确认），请留意`, refId:created[0]?.id });
      return ok(res, { count: created.length, bookings: created });
    } catch (e) {
      return fail(res, 400, `批量排课失败，整批已取消：${e.message}`);
    }
  }
  // 审批汇总：取消申请 + 改期申请合一，按申请时间最早在前；供筛选/红点使用
  if (p === '/api/admin/approvals' && admin) {
    const cancels = q(`SELECT cr.id, 'cancel' AS type, cr.teacher_id, u.name AS teacher_name, cr.applicant,
        s.name AS student_name, s.nickname, b.date, b.start_min, cr.created_at,
        NULL AS requested_date, NULL AS requested_start, '' AS reason
      FROM cancel_requests cr JOIN bookings b ON b.id=cr.booking_id
      JOIN students s ON s.id=b.student_id JOIN users u ON u.id=cr.teacher_id
      WHERE cr.status='pending'`);
    const rescheds = q(`SELECT r.id, 'reschedule' AS type, b.teacher_id, u.name AS teacher_name, r.applicant,
        s.name AS student_name, s.nickname, b.date, b.start_min, r.created_at,
        r.requested_date, r.requested_start, r.reason
      FROM reschedule_requests r JOIN bookings b ON b.id=r.booking_id
      JOIN students s ON s.id=b.student_id JOIN users u ON u.id=b.teacher_id
      WHERE r.status='pending'`);
    const all = [...cancels, ...rescheds].sort((a, b2) => String(a.created_at).localeCompare(String(b2.created_at)));
    return ok(res, all);
  }
  // 上课日历数据：按角色约束可见范围，支持按日期/老师/学生筛选；只返回待确认/已确认/已上课
  if (p === '/api/calendar' && u) {
    const from = url.searchParams.get('from'), to = url.searchParams.get('to');
    if (!from || !to) return fail(res, 400, '缺少日期范围');
    const where = ["b.status IN ('pending','confirmed','completed')", 'b.date>=?', 'b.date<=?'];
    const args = [from, to];
    const date = url.searchParams.get('date'), tid = url.searchParams.get('teacher_id'), sid = url.searchParams.get('student_id');
    if (admin) {
      if (tid) { where.push('b.teacher_id=?'); args.push(Number(tid)); }
      if (sid) { where.push('b.student_id=?'); args.push(Number(sid)); }
      if (date) { where.push('b.date=?'); args.push(date); }
    } else if (u.role === 'teacher') {
      where.push('b.teacher_id=?'); args.push(u.id);
      if (sid) { where.push('b.student_id=?'); args.push(Number(sid)); }
      if (date) { where.push('b.date=?'); args.push(date); }
    } else if (u.role === 'parent') {
      where.push('s.parent_phone=?'); args.push(u.phone);
      if (sid) {
        if (!one('SELECT id FROM students WHERE id=? AND parent_phone=?', Number(sid), u.phone)) return fail(res, 403, '无权查看该学生');
        where.push('b.student_id=?'); args.push(Number(sid));
      }
    } else return fail(res, 403, '角色未知');
    const rows = q(`SELECT b.id, b.date, b.start_min, b.end_min, b.status, b.student_id, b.teacher_id,
        s.name AS student_name, s.nickname, u2.name AS teacher_name
      FROM bookings b JOIN students s ON s.id=b.student_id JOIN users u2 ON u2.id=b.teacher_id
      WHERE ${where.join(' AND ')} ORDER BY b.date, b.start_min`, ...args);
    return ok(res, rows);
  }
  if (p === '/api/admin/edit-booking' && method === 'POST') {
    if (!admin) return fail(res, 403, '无权操作');
    const b = await body(req);
    const bk = one('SELECT * FROM bookings WHERE id=?', b.booking_id);
    if (!bk) return fail(res, 404, '预约不存在');
    const date = b.date || bk.date, start = b.start_min != null ? Number(b.start_min) : bk.start_min;
    if (!C.isSlot(start)) return fail(res, 400, '时间需为 15 分钟刻度');
    const conflict = C.hasConflict(Number(b.teacher_id || bk.teacher_id), bk.student_id, date, start, start + C.DURATION, bk.id);
    if (conflict) return fail(res, 400, '调整后时段冲突');
    tx(() => {
      if (b.teacher_id && Number(b.teacher_id) !== bk.teacher_id) {
        // 变更任课老师：课时归属一并跟随
        run('UPDATE bookings SET teacher_id=? WHERE id=?', Number(b.teacher_id), bk.id);
        audit('变更任课老师', 'booking', bk.id, bk.teacher_id, b.teacher_id, admin.id);
      }
      C.changeStatus(bk.id, bk.status, admin, b.reason || '管理员调整课程时间', { date, start_min: start });
      const changedTime = bk.date !== date || bk.start_min !== start;
      const changedTea = b.teacher_id && Number(b.teacher_id) !== bk.teacher_id;
      if (changedTime || changedTea) {
        const parts = [];
        if (changedTime) parts.push(`时间由 ${bk.date} ${C.fmtTime(bk.start_min)} 调整为 ${date} ${C.fmtTime(start)}`);
        if (changedTea) parts.push(`任课老师调整为 ${one('SELECT name FROM users WHERE id=?', Number(b.teacher_id))?.name||''}`);
        notifyChange({ scope:'both', studentId:bk.student_id, teacherId:Number(b.teacher_id||bk.teacher_id), operatorId:admin.id,
          kind:'booking_changed', title:'课程安排已调整',
          detail:`${stuNameOf(bk.student_id)} 的课程${parts.join('，')}，请留意`, refId:bk.id });
      }
    });
    return ok(res, {});
  }
  if (p === '/api/admin/bind' && method === 'POST') {
    if (!admin) return fail(res, 403, '无权操作');
    const b = await body(req);
    const s = one('SELECT * FROM students WHERE id=?', b.student_id);
    if (!s) return fail(res, 404, '学生不存在');
    tx(() => {
      run('UPDATE students SET bound_teacher_id=? WHERE id=?', b.teacher_id, b.student_id);
      C.ensureCredit(b.student_id, b.teacher_id);
      audit('改绑老师', 'student', b.student_id, s.bound_teacher_id, b.teacher_id, admin.id);
    });
    return ok(res, {});
  }
  if (p === '/api/admin/reschedule-requests' && admin) {
    return ok(res, q(`SELECT r.*, b.date AS orig_date, b.start_min AS orig_start, s.name AS student_name, u.name AS teacher_name
      FROM reschedule_requests r JOIN bookings b ON b.id=r.booking_id JOIN students s ON s.id=b.student_id
      JOIN users u ON u.id=b.teacher_id WHERE r.status='pending' ORDER BY r.created_at`));
  }
  if (p === '/api/booking/reschedule-request' && method === 'POST') {
    if (!u || u.role !== 'parent') return fail(res, 403, '仅家长可申请');
    const b = await body(req);
    const bk = one('SELECT * FROM bookings WHERE id=?', b.booking_id);
    if (!bk || bk.status !== 'confirmed') return fail(res, 400, '仅已确认课程可申请改期');
    if (!one('SELECT id FROM students WHERE id=? AND parent_phone=?', bk.student_id, u.phone)) return fail(res, 403, '无权操作');
    if (C.hoursUntil(bk.date, bk.start_min) <= 48) return fail(res, 400, '距上课不足 48 小时，请微信联系排课老师改期');
    if (one('SELECT id FROM reschedule_requests WHERE booking_id=? AND status=?', bk.id, 'pending')) return fail(res, 400, '已有待处理申请');
    if (!C.isSlot(Number(b.requested_start))) return fail(res, 400, '时间需为 15 分钟刻度');
    const rd = C.diffDays(b.requested_date);
    if (rd < 0 || rd > C.MAX_DAYS) return fail(res, 400, '新日期需在今日起 180 天内');
    tx(() => {
      run('INSERT INTO reschedule_requests(booking_id,applicant,requested_date,requested_start,reason,status,created_at) VALUES(?,?,?,?,?,?,?)', bk.id, 'parent', b.requested_date, Number(b.requested_start), b.reason||'', 'pending', now());
      C.changeStatus(bk.id, 'pending', u, '家长提交改期申请，课程退回预约状态待管理员确认');
      notifyUser(bk.teacher_id, 'reschedule_new', '收到改期申请', `${stuNameOf(bk.student_id)} 申请由 ${bk.date} 改至 ${b.requested_date}，请在审批中处理`, bk.id);
      notifyAdmins('reschedule_new', '新改期申请', `${stuNameOf(bk.student_id)} 申请由 ${bk.date} 改至 ${b.requested_date}，请审批`, bk.id);
    });
    return ok(res, {});
  }
  // 已处理审批（三端核查）：取消申请 + 改期申请，按角色限定范围
  if (p === '/api/requests/handled' && u) {
    const cancels = q(`SELECT cr.id, 'cancel' AS type, cr.status, cr.handled_at, '' AS reject_reason, cr.applicant,
        b.date, b.start_min, b.student_id, cr.teacher_id AS teacher_id, NULL AS requested_date, NULL AS requested_start,
        s.name AS student_name, s.nickname, t.name AS teacher_name, hb.name AS handled_by_name
      FROM cancel_requests cr JOIN bookings b ON b.id=cr.booking_id
      JOIN students s ON s.id=b.student_id JOIN users t ON t.id=cr.teacher_id
      LEFT JOIN users hb ON hb.id=cr.handled_by WHERE cr.status IN ('approved','rejected')`);
    const rescheds = q(`SELECT r.id, 'reschedule' AS type, r.status, r.handled_at, r.reject_reason,
        b.date, b.start_min, b.student_id, b.teacher_id AS teacher_id, r.requested_date, r.requested_start,
        s.name AS student_name, s.nickname, t.name AS teacher_name, hb.name AS handled_by_name
      FROM reschedule_requests r JOIN bookings b ON b.id=r.booking_id
      JOIN students s ON s.id=b.student_id JOIN users t ON t.id=b.teacher_id
      LEFT JOIN users hb ON hb.id=r.handled_by WHERE r.status IN ('approved','rejected')`);
    const myStudentIds = u.role === 'parent' ? q('SELECT id FROM students WHERE parent_phone=?', u.phone).map(s=>s.id) : [];
    const mine = arr => arr.filter(x => u.is_admin
      || (u.role === 'teacher' && x.teacher_name === u.name)
      || (u.role === 'parent' && myStudentIds.includes(x.student_id)));
    return ok(res, [...mine(cancels), ...mine(rescheds)].sort((a,b)=>String(b.handled_at||'').localeCompare(String(a.handled_at||''))));
  }
  // v7.6：改期申请可由老师或管理员任一审批（二选一、状态同步），审批通过需校验老师时间无冲突
  if (p === '/api/admin/reschedule/review' && method === 'POST') {
    if (!u || (u.role !== 'teacher' && !u.is_admin)) return fail(res, 403, '无权操作');
    const b = await body(req);
    const r = one('SELECT * FROM reschedule_requests WHERE id=? AND status=?', b.request_id, 'pending');
    if (!r) return fail(res, 400, '申请不存在或已处理');
    const bk = one('SELECT * FROM bookings WHERE id=?', r.booking_id);
    // 老师只能审批自己名下、学生提交的改期申请；管理员可审批任意
    if (!u.is_admin && (bk.teacher_id !== u.id || r.applicant !== 'parent')) return fail(res, 403, '只能审批自己名下学生提交的改期申请');
    const infos = {
      stuForResch: one('SELECT name FROM students WHERE id=?', bk.student_id),
      teaForResch: one('SELECT name FROM users WHERE id=?', bk.teacher_id)
    };
    const verdict = b.approve ? '已批准' : '已驳回';
    const who = u.is_admin ? '管理员' : u.name;
    const detail = `${infos.stuForResch?.name || '学生'} 由 ${bk.date} 改至 ${r.requested_date} 的申请，${who}${verdict}`;
    const notify = (title) => notifyReviewResult({ applicant:r.applicant, studentId:bk.student_id, teacherId:bk.teacher_id,
      approver:u, kind:'reschedule_review', title, detail, refId:r.id });
    if (b.approve) {
      // 老师审批时同样要看老师时间：新时段冲突则驳回
      const conflict = C.hasConflict(bk.teacher_id, bk.student_id, r.requested_date, r.requested_start, r.requested_start + C.DURATION, bk.id);
      if (conflict) return fail(res, 400, '该时段老师已有安排，请驳回并让家长重新申请');
      try {
        tx(() => {
          run('UPDATE reschedule_requests SET status=?, handled_by=?, handled_at=? WHERE id=?', 'approved', u.id, now(), r.id);
          C.changeStatus(bk.id, 'confirmed', u, `${who}批准改期申请`, { date: r.requested_date, start_min: r.requested_start });
          notify('改期申请' + verdict);
        });
      } catch (e) { return fail(res, 400, e.message); }
    } else {
      try {
        tx(() => {
          run("UPDATE reschedule_requests SET status='rejected', handled_by=?, handled_at=?, reject_reason=? WHERE id=?", u.id, now(), b.reason||'', r.id);
          C.changeStatus(bk.id, 'confirmed', u, `${who}驳回改期申请，恢复原时间`, { date: bk.date, start_min: bk.start_min });
          notify('改期申请' + verdict + (b.reason ? '（' + b.reason + '）' : ''));
        });
      } catch (e) { return fail(res, 400, e.message); }
    }
    return ok(res, {});
  }
  if (p === '/api/admin/alerts' && admin) return ok(res, C.alertsFor(admin.id));
  if (p === '/api/admin/alert/seen' && method === 'POST') {
    if (!admin) return fail(res, 403, '无权操作');
    const b = await body(req);
    run('UPDATE alerts SET shown=1 WHERE booking_id=? AND admin_id=?', b.booking_id, admin.id);
    return ok(res, {});
  }
  if (p === '/api/admin/logs' && admin) {
    const type = url.searchParams.get('type') || 'booking';
    const table = type === 'credit' ? 'credit_logs' : type === 'audit' ? 'audit_logs' : 'booking_logs';
    return ok(res, q(`SELECT * FROM ${table} ORDER BY id DESC LIMIT 500`));
  }
  if (p === '/api/admin/logs/booking' && admin) {
    const id = Number(url.searchParams.get('id'));
    return ok(res, q('SELECT * FROM booking_logs WHERE booking_id=? ORDER BY id', id));
  }
  if (p === '/api/admin/account/create' && method === 'POST') {
    if (!admin) return fail(res, 403, '无权操作');
    const b = await body(req);
    if (!/^1\d{10}$/.test(String(b.phone||''))) return fail(res, 400, '手机号格式错误');
    if (one('SELECT id FROM users WHERE phone=?', b.phone)) return fail(res, 400, '手机号已存在');
    if (!['teacher','admin','parent'].includes(b.role)) return fail(res, 400, '角色错误');
    const pw = b.password || '123456';
    let childName = '';
    if (b.role === 'parent') {
      childName = String(b.child_name||'').trim();
      if (!childName) return fail(res, 400, '请填写孩子姓名');
    }
    const id = tx(() => {
      const uid = run('INSERT INTO users(phone,name,password_enc,role,is_admin,status,must_change,created_at) VALUES(?,?,?,?,?,?,?,?)',
        b.phone, b.role==='parent' ? (childName+'家长') : b.name, encryptPassword(pw), b.role, b.role==='admin'?1:0, 'active', 1, now()).lastInsertRowid;
      if (b.role === 'parent') {
        run('INSERT INTO students(name,nickname,parent_phone,bound_teacher_id,status,created_at) VALUES(?,?,?,?,?,?)',
          childName, '', b.phone, null, 'active', now());
      }
      audit('创建账号', 'user', uid, '', `${b.role==='parent'?childName+'家长':b.name}/${b.phone}/${b.role}`, admin.id);
      return uid;
    });
    return ok(res, { id, password: pw });
  }
  if (p === '/api/admin/account/toggle-admin' && method === 'POST') {
    if (!admin) return fail(res, 403, '无权操作');
    const b = await body(req);
    const target = one('SELECT * FROM users WHERE id=?', b.user_id);
    if (!target) return fail(res, 404, '账号不存在');
    if (target.id === admin.id) return fail(res, 400, '不能操作自己的管理员身份');
    const next = target.is_admin ? 0 : 1;
    run('UPDATE users SET is_admin=?, role=? WHERE id=?', next, next ? 'admin' : 'teacher', target.id);
    audit(next ? '授予管理员' : '收回管理员', 'user', target.id, target.is_admin, next, admin.id);
    return ok(res, {});
  }
  if (p === '/api/admin/account/password' && method === 'POST') {
    if (!admin) return fail(res, 403, '无权操作');
    const b = await body(req);
    const target = one('SELECT * FROM users WHERE id=?', b.user_id);
    if (!target) return fail(res, 404, '账号不存在');
    if (b.view) return ok(res, { password: decryptPassword(target.password_enc) });
    run('UPDATE users SET password_enc=?, must_change=1 WHERE id=?', encryptPassword(b.password), target.id);
    audit('重置密码', 'user', target.id, '***', '已重置', admin.id);
    return ok(res, {});
  }
  if (p === '/api/admin/account/status' && method === 'POST') {
    if (!admin) return fail(res, 403, '无权操作');
    const b = await body(req);
    if (b.confirm1 !== true || b.confirm2 !== true || b.confirm3 !== true) return fail(res, 400, '需要三次确认');
    const target = one('SELECT * FROM users WHERE id=?', b.user_id);
    if (!target) return fail(res, 404, '账号不存在');
    if (target.role !== 'parent') return fail(res, 400, '只能停用家长/学生账号');
    run("UPDATE users SET status='disabled' WHERE id=?", target.id);
    q('SELECT id FROM students WHERE parent_phone=?', target.phone).forEach(s => run("UPDATE students SET status='disabled' WHERE id=?", s.id));
    audit('停用账号', 'user', target.id, 'active', 'disabled', admin.id);
    return ok(res, {});
  }
  if (p === '/api/admin/disable-parent' && method === 'POST') {
    if (!admin) return fail(res, 403, '无权操作');
    const b = await body(req);
    if (b.confirm1 !== true || b.confirm2 !== true || b.confirm3 !== true) return fail(res, 400, '需要三次确认');
    const target = one("SELECT * FROM users WHERE phone=? AND role='parent'", b.phone);
    if (!target) return fail(res, 404, '家长账号不存在');
    tx(() => {
      run("UPDATE users SET status='disabled' WHERE id=?", target.id);
      run("UPDATE students SET status='disabled' WHERE parent_phone=?", target.phone);
      audit('停用账号', 'user', target.id, 'active', 'disabled', admin.id);
    });
    return ok(res, {});
  }
  if (p === '/api/admin/register-applications' && admin) {
    const rows = q("SELECT * FROM audit_logs WHERE action='家长注册申请' ORDER BY id DESC LIMIT 100");
    return ok(res, rows.map(r => { let d={}; try{ d=JSON.parse(r.new_value); }catch{} return { ...r, detail:d, opened: !!one('SELECT id FROM users WHERE phone=?', d.phone) }; }));
  }
  // 开通家长注册申请（乙方案：手机号+孩子姓名+小名+亲属关系，绑定报名老师；初始密码 123456）
  if (p === '/api/admin/register/approve' && method === 'POST') {
    if (!admin) return fail(res, 403, '无权操作');
    const b = await body(req);
    const app = one("SELECT * FROM audit_logs WHERE id=? AND action='家长注册申请'", b.audit_id);
    if (!app) return fail(res, 404, '申请不存在');
    let d={}; try{ d=JSON.parse(app.new_value); }catch{}
    const phone = String(d.phone||'').trim();
    if (!/^1\d{10}$/.test(phone)) return fail(res, 400, '申请手机号无效');
    if (one('SELECT id FROM users WHERE phone=?', phone)) return fail(res, 400, '该手机号已开通');
    const child = String(d.name||'').trim();
    const teacher = one('SELECT id FROM users WHERE id=? AND role=?', d.teacher_id, 'teacher');
    tx(() => {
      const uid = run('INSERT INTO users(phone,name,password_enc,role,is_admin,status,must_change,created_at) VALUES(?,?,?,?,?,?,?,?)',
        phone, child+'家长', encryptPassword('123456'), 'parent', 0, 'active', 1, now()).lastInsertRowid;
      run('INSERT INTO students(name,nickname,parent_phone,bound_teacher_id,status,created_at) VALUES(?,?,?,?,?,?)',
        child, String(d.nickname||'').trim(), phone, teacher ? teacher.id : null, 'active', now());
      audit('开通注册申请', 'user', uid, '', `${child}/${phone}/${d.relation||''}`, admin.id);
      run("UPDATE audit_logs SET action='家长注册申请(已开通)' WHERE id=?", app.id);
    });
    return ok(res, { password:'123456' });
  }
  // 管理员改手机号（同步更新名下学生与家长账号的登录手机号）
  if (p === '/api/admin/account/phone' && method === 'POST') {
    if (!admin) return fail(res, 403, '无权操作');
    const b = await body(req);
    const newPhone = String(b.phone||'').trim();
    if (!/^1\d{10}$/.test(newPhone)) return fail(res, 400, '手机号格式错误');
    const target = b.user_id ? one('SELECT * FROM users WHERE id=?', b.user_id)
      : one("SELECT * FROM users WHERE phone=? AND role='parent'", String(b.old_phone||'').trim());
    if (!target) return fail(res, 404, '账号不存在');
    const dup = one('SELECT id FROM users WHERE phone=? AND id<>?', newPhone, target.id);
    if (dup) return fail(res, 400, '该手机号已被占用');
    const oldPhone = target.phone;
    tx(() => {
      run('UPDATE users SET phone=? WHERE id=?', newPhone, target.id);
      if (target.role === 'parent') run('UPDATE students SET parent_phone=? WHERE parent_phone=?', newPhone, oldPhone);
      audit('修改手机号', 'user', target.id, oldPhone, newPhone, admin.id);
    });
    return ok(res, {});
  }

  return fail(res, 404, '接口不存在: ' + p);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    if (url.pathname === '/api/evidence') return await handleApi(req, res, url);
    // 静态文件（SPA 回退：未知的无扩展名路径一律回退到 index.html，兼容应用面板/本地预览附加子路径）
    let fp = url.pathname === '/' ? '/index.html' : url.pathname;
    if (fp.includes('..')) return fail(res, 403, '禁止访问');
    let full = path.join(PUBLIC, fp);
    if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) {
      // 带扩展名的是真实资源请求，缺失才 404；无扩展名的是前端路由，回退首页
      if (path.extname(fp)) return send(res, 404, 'Not found', 'text/plain; charset=utf-8');
      full = path.join(PUBLIC, '/index.html');
    }
    return send(res, 200, fs.readFileSync(full), MIME[path.extname(full)] || 'application/octet-stream');
  } catch (e) {
    console.error('[error]', req.method, url.pathname, e);
    return fail(res, 500, '服务器错误：' + e.message);
  }
});

server.listen(PORT, '0.0.0.0', () => console.log(`[server] http://localhost:${PORT}`));
