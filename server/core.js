'use strict';
const { one, q, run, tx, now, audit, creditLog, bookingLog } = require('./db');

const STEP = 15;           // 全局 15 分钟粒度
const DURATION = 45;       // 单节 45 分钟
const DAY_WINDOW = 14;     // 家长可见窗口
const MAX_DAYS = 180;      // 排课上限

function todayStr(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}
function addDays(dateStr, n) {
  const [y,m,d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m-1, d + n);
  return todayStr(dt);
}
function diffDays(dateStr) {
  const [y,m,d] = dateStr.split('-').map(Number);
  const a = new Date(y, m-1, d), b = new Date();
  b.setHours(0,0,0,0);
  return Math.round((a - b) / 86400000);
}
function fmtTime(min) { return `${String(Math.floor(min/60)).padStart(2,'0')}:${String(min%60).padStart(2,'0')}`; }
function parseTime(s) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s).trim());
  if (!m) return null;
  const h = +m[1], mi = +m[2];
  if (h < 0 || h > 23 || mi < 0 || mi > 59) return null;
  return h*60 + mi;
}
function isSlot(t) { return t % STEP === 0; }
function classDateTime(dateStr, startMin) {
  const [y,m,d] = dateStr.split('-').map(Number);
  return new Date(y, m-1, d, Math.floor(startMin/60), startMin%60, 0, 0);
}
function hoursUntil(dateStr, startMin) { return (classDateTime(dateStr, startMin) - Date.now()) / 3600000; }

function getCredits(studentId, teacherId) {
  return one('SELECT * FROM credits WHERE student_id=? AND teacher_id=?', studentId, teacherId) || { total:0, reserved:0, attended:0 };
}
function remaining(c) { return c.total - c.reserved - c.attended; }
function ensureCredit(studentId, teacherId) {
  run('INSERT OR IGNORE INTO credits(student_id,teacher_id,total,reserved,attended) VALUES(?,?,0,0,0)', studentId, teacherId);
  return getCredits(studentId, teacherId);
}

// 互斥：同老师或同学生，时间区间重叠
function overlap(aStart, aEnd, bStart, bEnd) { return aStart < bEnd && bStart < aEnd; }
function hasConflict(teacherId, studentId, date, startMin, endMin, excludeId = null) {
  const rows = q(`SELECT id,student_id,teacher_id,date,start_min,end_min FROM bookings
                  WHERE date=? AND status IN ('pending','confirmed','completed')`, date);
  return rows.find(b => b.id !== excludeId &&
    ((b.teacher_id === teacherId || b.student_id === studentId) && overlap(startMin, endMin, b.start_min, b.end_min))) || null;
}

// 生成某老师某天可约起点（按时间块，只校验起点落在块内）
function generateSlots(teacherId, date, viewerDays = DAY_WINDOW) {
  const d = diffDays(date);
  if (d < 0 || d > viewerDays) return [];
  const blocks = q('SELECT * FROM availability WHERE teacher_id=? AND date=? ORDER BY block_index', teacherId, date);
  const starts = new Set();
  for (const b of blocks) {
    for (let t = b.start_min; t <= b.end_min; t += STEP) starts.add(t); // 只校验起点，含终点
  }
  const taken = q(`SELECT start_min,end_min FROM bookings WHERE teacher_id=? AND date=? AND status IN ('pending','confirmed','completed')`, teacherId, date);
  return [...starts].sort((a,b)=>a-b).map(t => {
    const end = t + DURATION;
    const conflict = taken.some(x => overlap(t, end, x.start_min, x.end_min));
    return { start: t, end, label: fmtTime(t), available: !conflict };
  });
}

function bookingView(b) {
  const s = one('SELECT id,name,nickname FROM students WHERE id=?', b.student_id) || {};
  const t = one('SELECT id,name FROM users WHERE id=?', b.teacher_id) || {};
  const op = one('SELECT id,name,role FROM users WHERE id=?', b.operator_id) || {};
  return { ...b, student_name: `${s.name}${s.nickname ? '（'+s.nickname+'）' : ''}`, teacher_name: t.name,
    operator_name: op.name, operator_role: op.role, time_label: `${fmtTime(b.start_min)}-${fmtTime(b.end_min)}`,
    hours_left: hoursUntil(b.date, b.start_min) };
}

function createBooking({ studentId, teacherId, date, startMin, operator, isAdmin = false, creditTeacherId = null }) {
  return tx(() => {
    const student = one('SELECT * FROM students WHERE id=? AND status=?', studentId, 'active');
    if (!student) throw new Error('学生不存在或已停用');
    const t = diffDays(date);
    if (t < 0) throw new Error('不能预约过去的日期');
    if (!isAdmin && t > DAY_WINDOW) throw new Error('家长仅可预约未来 14 天');
    if (t > MAX_DAYS) throw new Error('超出 180 天排课上限');
    if (!isSlot(startMin)) throw new Error('开始时间必须是 15 分钟刻度');
    const endMin = startMin + DURATION;
    if (startMin < 7*60+30 || endMin > 21*60+45) throw new Error('上课时间需在 07:30-21:45 内');

    const cTeacher = creditTeacherId || teacherId;
    const c = ensureCredit(studentId, cTeacher);
    if (remaining(c) <= 0) throw new Error(`该老师名下最多可预约 ${Math.max(0, c.total - c.attended)} 节（总 ${c.total} 节 − 已上 ${c.attended} 节），已占用 ${c.reserved} 节，无法再约，请联系排课老师`);

    if (!isAdmin) {
      const blocks = q('SELECT start_min,end_min FROM availability WHERE teacher_id=? AND date=?', teacherId, date);
      if (!blocks.some(b => startMin >= b.start_min && startMin <= b.end_min))
        throw new Error('该时段老师未开放排期');
    }

    const conflict = hasConflict(teacherId, studentId, date, startMin, endMin);
    if (conflict) throw new Error('该时段与已有预约冲突，请选择其他时间');

    const ts = now();
    const status = isAdmin ? 'confirmed' : 'pending';
    const id = run(`INSERT INTO bookings(student_id,teacher_id,credit_teacher_id,date,start_min,end_min,status,is_admin_booked,operator_id,created_at,updated_at)
                    VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
      studentId, teacherId, cTeacher, date, startMin, endMin, status, isAdmin?1:0, operator.id, ts, ts).lastInsertRowid;
    const b = one('SELECT * FROM bookings WHERE id=?', id);

    run('UPDATE credits SET reserved=reserved+1 WHERE student_id=? AND teacher_id=?', studentId, cTeacher);
    creditLog(studentId, cTeacher, '占用', 0, 1, 0, operator.id, `预约 #${id} 锁定 1 课时`);
    bookingLog(b, '无', status, operator, isAdmin ? '管理员代排直接确认' : '家长/管理员提交预约');
    audit('创建预约', 'booking', id, '无', status, operator.id);

    if (!isAdmin && hoursUntil(date, startMin) <= 24) {
      // 提交时已不足 24 小时，立即触发升级
      for (const a of q("SELECT id FROM users WHERE role='admin' AND status='active'"))
        run('INSERT OR IGNORE INTO alerts(booking_id,admin_id,kind,shown,created_at) VALUES(?,?,?,?,?)', id, a.id, '24h', 0, ts);
    }
    return bookingView(b);
  });
}

function changeStatus(bookingId, to, operator, reason = '', extra = {}) {
  return tx(() => {
    const b = one('SELECT * FROM bookings WHERE id=?', bookingId);
    if (!b) throw new Error('预约不存在');
    const from = b.status;
    const cTeacher = b.credit_teacher_id;
    const before = { date: b.date, start_min: b.start_min };

    if (to === 'pending' && from !== 'pending') {
      // 改期申请：退回预约状态，课时占用不变
    } else if (to === 'confirmed' && from === 'pending') {
      // 同意：课时不变
    } else if (to === 'rejected' && from === 'pending') {
      ensureCredit(b.student_id, cTeacher);
      run('UPDATE credits SET reserved=reserved-1 WHERE student_id=? AND teacher_id=?', b.student_id, cTeacher);
      creditLog(b.student_id, cTeacher, '退还', 0, -1, 0, operator.id, `驳回 #${b.id} 退还课时`);
    } else if (to === 'cancelled') {
      if (from === 'completed') {
        ensureCredit(b.student_id, cTeacher);
        run('UPDATE credits SET attended=attended-1 WHERE student_id=? AND teacher_id=?', b.student_id, cTeacher);
        creditLog(b.student_id, cTeacher, '返还', 0, 0, -1, operator.id, `管理员取消已完成 #${b.id} 返还课时`);
      } else if (from === 'pending' || from === 'confirmed') {
        ensureCredit(b.student_id, cTeacher);
        run('UPDATE credits SET reserved=reserved-1 WHERE student_id=? AND teacher_id=?', b.student_id, cTeacher);
        creditLog(b.student_id, cTeacher, '退还', 0, -1, 0, operator.id, `取消 #${b.id} 退还课时`);
      }
    } else if (to === 'completed' && from === 'confirmed') {
      ensureCredit(b.student_id, cTeacher);
      run('UPDATE credits SET reserved=reserved-1, attended=attended+1 WHERE student_id=? AND teacher_id=?', b.student_id, cTeacher);
      creditLog(b.student_id, cTeacher, '扣减', 0, -1, 1, operator.id, `标记已上课 #${b.id} 真正扣 1 课时`);
    }

    const newDate = extra.date ?? b.date, newStart = extra.start_min ?? b.start_min;
    const newTeacher = extra.teacher_id ?? b.teacher_id;
    run('UPDATE bookings SET status=?, date=?, start_min=?, end_min=?, teacher_id=?, reject_reason=?, updated_at=? WHERE id=?',
      to, newDate, newStart, newStart + DURATION, newTeacher, reason || '', now(), bookingId);
    const after = one('SELECT * FROM bookings WHERE id=?', bookingId);
    bookingLog(b, from, to, operator, reason, extra.evidence_id || null, before,
      { date: newDate, start_min: newStart });
    audit('状态变更', 'booking', bookingId, `${from}@${b.date} ${fmtTime(b.start_min)}`, `${to}@${newDate} ${fmtTime(newStart)}`, operator.id);
    return bookingView(after);
  });
}

// v7.6 管理员补录「已上课」：历史课直接记为 completed，扣减课时。
// creditTeacherId：从哪位老师的课时台账抵扣（默认上课老师）；allowNegative：课时不足时允许记为负数。
// evidencePath：聊天截图/上课照片留存路径（必填，由调用方校验）。不校验时间冲突。
function makeupCompleted({ studentId, teacherId, date, startMin, creditTeacherId, allowNegative = false, reason = '', evidencePath, operator }) {
  return tx(() => {
    const student = one('SELECT * FROM students WHERE id=? AND status=?', studentId, 'active');
    if (!student) throw new Error('学生不存在或已停用');
    if (!one('SELECT id FROM users WHERE id=?', teacherId)) throw new Error('任课老师不存在');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('日期格式不正确');
    if (!isSlot(startMin)) throw new Error('开始时间必须是 15 分钟刻度');
    const endMin = startMin + DURATION;
    if (startMin < 7*60+30 || endMin > 21*60+45) throw new Error('上课时间需在 07:30-21:45 内');
    if (!evidencePath) throw new Error('必须上传聊天记录截图或上课照片作为证据');

    const cTeacher = creditTeacherId || teacherId;
    ensureCredit(studentId, cTeacher);
    const c = getCredits(studentId, cTeacher);
    if (remaining(c) < 1 && !allowNegative)
      throw new Error('该老师名下剩余课时不足 1 节：请选择从其他老师课时抵扣，或勾选允许记为负数');
    if (!one('SELECT id FROM users WHERE id=?', cTeacher)) throw new Error('抵扣课时归属老师不存在');

    const ts = now();
    const id = run(`INSERT INTO bookings(student_id,teacher_id,credit_teacher_id,date,start_min,end_min,status,is_admin_booked,evidence_path,operator_id,created_at,updated_at)
                    VALUES(?,?,?,?,?,?,'completed',1,?,?,?,?)`,
      studentId, teacherId, cTeacher, date, startMin, endMin, evidencePath, operator.id, ts, ts).lastInsertRowid;
    // 直接从「未占用」扣 1 节转为已上课：attended+1（reserved 不涉及，因未走过预约锁定）
    run('UPDATE credits SET attended=attended+1 WHERE student_id=? AND teacher_id=?', studentId, cTeacher);
    creditLog(studentId, cTeacher, '扣减', 0, 0, 1, operator.id, `补录已上课 #${id} 扣 1 课时${remaining(c) < 1 ? '（课时不足，记为负数）' : ''}`);
    const b = one('SELECT * FROM bookings WHERE id=?', id);
    bookingLog(b, '无', 'completed', operator, `管理员补录已上课${reason ? '（' + reason + '）' : ''}；证据：${evidencePath}`, null, null, null);
    audit('补录已上课', 'booking', id, '无', 'completed', operator.id);
    return bookingView(b);
  });
}

function alertsFor(adminId) {
  const rows = q(`SELECT a.*, b.status, b.date, b.start_min, s.name AS student_name, u.name AS teacher_name
                  FROM alerts a JOIN bookings b ON b.id=a.booking_id
                  JOIN students s ON s.id=b.student_id JOIN users u ON u.id=b.teacher_id
                  WHERE a.admin_id=? ORDER BY b.date, b.start_min`, adminId);
  return rows.map(r => ({ ...r, active: ['pending'].includes(r.status) && hoursUntil(r.date, r.start_min) <= 24,
    time_label: `${fmtTime(r.start_min)}` }));
}

module.exports = {
  STEP, DURATION, DAY_WINDOW, MAX_DAYS, todayStr, addDays, diffDays, fmtTime, parseTime, isSlot,
  classDateTime, hoursUntil, getCredits, remaining, ensureCredit, hasConflict, generateSlots,
  bookingView, createBooking, changeStatus, makeupCompleted, alertsFor
};
