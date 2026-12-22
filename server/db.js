'use strict';
const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

const DATA_DIR = path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const DB_PATH = path.join(DATA_DIR, 'app.db');

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  phone TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_enc TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('parent','teacher','admin')),
  is_admin INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  must_change INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS students (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  nickname TEXT NOT NULL DEFAULT '',
  parent_phone TEXT NOT NULL,
  bound_teacher_id INTEGER,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS credits (
  student_id INTEGER NOT NULL,
  teacher_id INTEGER NOT NULL,
  total INTEGER NOT NULL DEFAULT 0,
  reserved INTEGER NOT NULL DEFAULT 0,
  attended INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (student_id, teacher_id)
);

CREATE TABLE IF NOT EXISTS availability (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  teacher_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  block_index INTEGER NOT NULL,
  start_min INTEGER NOT NULL,
  end_min INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL,
  teacher_id INTEGER NOT NULL,
  credit_teacher_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  start_min INTEGER NOT NULL,
  end_min INTEGER NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','confirmed','completed','cancelled','rejected')),
  reject_reason TEXT NOT NULL DEFAULT '',
  is_admin_booked INTEGER NOT NULL DEFAULT 0,
  evidence_path TEXT NOT NULL DEFAULT '',
  operator_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cancel_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id INTEGER NOT NULL,
  teacher_id INTEGER NOT NULL,
  evidence_path TEXT NOT NULL DEFAULT '',
  applicant TEXT NOT NULL DEFAULT 'teacher',
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
  created_at TEXT NOT NULL,
  handled_by INTEGER,
  handled_at TEXT
);

CREATE TABLE IF NOT EXISTS reschedule_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id INTEGER NOT NULL,
  applicant TEXT NOT NULL DEFAULT 'parent',
  requested_date TEXT NOT NULL,
  requested_start INTEGER NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
  created_at TEXT NOT NULL,
  handled_by INTEGER,
  handled_at TEXT,
  reject_reason TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL,
  teacher_id INTEGER NOT NULL,
  content TEXT NOT NULL,
  visible INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS credit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL,
  teacher_id INTEGER NOT NULL,
  action TEXT NOT NULL,
  delta_total INTEGER NOT NULL DEFAULT 0,
  delta_reserved INTEGER NOT NULL DEFAULT 0,
  delta_attended INTEGER NOT NULL DEFAULT 0,
  after_total INTEGER NOT NULL,
  after_reserved INTEGER NOT NULL,
  after_attended INTEGER NOT NULL,
  operator_id INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS booking_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id INTEGER NOT NULL,
  student_id INTEGER NOT NULL,
  teacher_id INTEGER NOT NULL,
  from_status TEXT NOT NULL,
  to_status TEXT NOT NULL,
  before_date TEXT,
  before_start INTEGER,
  after_date TEXT,
  after_start INTEGER,
  operator_id INTEGER NOT NULL,
  operator_role TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  evidence_id INTEGER,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id INTEGER,
  old_value TEXT NOT NULL DEFAULT '',
  new_value TEXT NOT NULL DEFAULT '',
  operator_id INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id INTEGER NOT NULL,
  admin_id INTEGER NOT NULL,
  kind TEXT NOT NULL DEFAULT '24h',
  shown INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE(booking_id, admin_id, kind)
);

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  detail TEXT NOT NULL,
  ref_id INTEGER,
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_bookings_teacher ON bookings(teacher_id,date,start_min);
CREATE INDEX IF NOT EXISTS idx_bookings_student ON bookings(student_id,date,start_min);
CREATE INDEX IF NOT EXISTS idx_avail_teacher ON availability(teacher_id,date);
`);

// ---- v7.6 幂等迁移：申请记录增加 applicant 字段（区分老师/家长提交），旧库自动补列 ----
function ensureColumn(table, column, ddl) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
  if (!cols.includes(column)) { db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`); console.log(`[migrate] ${table}.${column} 已补列`); }
}
ensureColumn('cancel_requests', 'applicant', "TEXT NOT NULL DEFAULT 'teacher'");
ensureColumn('reschedule_requests', 'applicant', "TEXT NOT NULL DEFAULT 'parent'");
ensureColumn('bookings', 'evidence_path', "TEXT NOT NULL DEFAULT ''");

// reversible encryption so admin can view password (explicit user decision)
const KEY_PATH = path.join(DATA_DIR, 'secret.key');
let secret;
if (fs.existsSync(KEY_PATH)) secret = fs.readFileSync(KEY_PATH);
else { secret = crypto.randomBytes(32); fs.writeFileSync(KEY_PATH, secret, { mode: 0o600 }); }

function encryptPassword(plain) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', secret, iv);
  const enc = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return iv.toString('base64') + ':' + c.getAuthTag().toString('base64') + ':' + enc.toString('base64');
}
function decryptPassword(payload) {
  try {
    const [ivb, tagb, encb] = String(payload).split(':');
    const d = crypto.createDecipheriv('aes-256-gcm', secret, Buffer.from(ivb, 'base64'));
    d.setAuthTag(Buffer.from(tagb, 'base64'));
    return Buffer.concat([d.update(Buffer.from(encb, 'base64')), d.final()]).toString('utf8');
  } catch { return '(无法解密)'; }
}
function verifyPassword(plain, payload) { return decryptPassword(payload) === String(plain); }

function now() { return new Date().toISOString(); }
function q(sql, ...args) { return db.prepare(sql).all(...args); }
function one(sql, ...args) { return db.prepare(sql).get(...args); }
function run(sql, ...args) { return db.prepare(sql).run(...args); }
let txDepth = 0;
function tx(fn) {
  if (txDepth > 0) return fn(); // 嵌套事务复用外层
  db.exec('BEGIN IMMEDIATE'); txDepth = 1;
  try { const r = fn(); db.exec('COMMIT'); txDepth = 0; return r; }
  catch (e) { db.exec('ROLLBACK'); txDepth = 0; throw e; }
}

function audit(action, targetType, targetId, oldValue, newValue, operatorId) {
  run('INSERT INTO audit_logs(action,target_type,target_id,old_value,new_value,operator_id,created_at) VALUES(?,?,?,?,?,?,?)',
    action, targetType, targetId, String(oldValue ?? ''), String(newValue ?? ''), operatorId, now());
}

function creditLog(studentId, teacherId, action, dTotal, dReserved, dAttended, operatorId, note) {
  const c = one('SELECT * FROM credits WHERE student_id=? AND teacher_id=?', studentId, teacherId);
  run('INSERT INTO credit_logs(student_id,teacher_id,action,delta_total,delta_reserved,delta_attended,after_total,after_reserved,after_attended,operator_id,note,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
    studentId, teacherId, action, dTotal, dReserved, dAttended,
    c ? c.total : 0, c ? c.reserved : 0, c ? c.attended : 0, operatorId, note || '', now());
}

function bookingLog(b, from, to, operator, reason, evidenceId, before, after) {
  run(`INSERT INTO booking_logs(booking_id,student_id,teacher_id,from_status,to_status,before_date,before_start,after_date,after_start,operator_id,operator_role,reason,evidence_id,created_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    b.id, b.student_id, b.teacher_id, from, to,
    before ? before.date : b.date, before ? before.start_min : b.start_min,
    after ? after.date : b.date, after ? after.start_min : b.start_min,
    operator.id, operator.role, reason || '', evidenceId || null, now());
}

function seed() {
  if (one('SELECT id FROM users LIMIT 1')) return;
  const t = now();
  const mk = (phone, name, role, isAdmin, pw) =>
    run('INSERT INTO users(phone,name,password_enc,role,is_admin,status,must_change,created_at) VALUES(?,?,?,?,?,?,?,?)',
      phone, name, encryptPassword(pw), role, isAdmin ? 1 : 0, 'active', 0, t).lastInsertRowid;

  const admin = mk('13800000000', '李管理员', 'admin', 1, 'admin123');
  const t1 = mk('13900000001', '王老师', 'teacher', 0, 'teacher123');
  const t2 = mk('13900000002', '张老师', 'teacher', 0, 'teacher123');
  const p1 = mk('13700000001', '刘家长', 'parent', 0, 'parent123');
  const s1 = run('INSERT INTO students(name,nickname,parent_phone,bound_teacher_id,status,created_at) VALUES(?,?,?,?,?,?)',
    '刘小明', '明明', '13700000001', t1, 'active', t).lastInsertRowid;
  run('INSERT INTO credits(student_id,teacher_id,total,reserved,attended) VALUES(?,?,?,?,?)', s1, t1, 20, 0, 0);
  run('INSERT INTO credits(student_id,teacher_id,total,reserved,attended) VALUES(?,?,?,?,?)', s1, t2, 0, 0, 0);

  // sample availability for next 7 days, 3 blocks
  const base = new Date();
  for (let i = 0; i < 7; i++) {
    const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + i);
    const ds = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
    const blocks = [[540, 660], [720, 810], [1110, 1260]]; // 09:00-11:00, 12:00-13:30, 18:30-21:00
    blocks.forEach((b, idx) => run('INSERT INTO availability(teacher_id,date,block_index,start_min,end_min,created_at) VALUES(?,?,?,?,?,?)', t1, ds, idx+1, b[0], b[1], t));
  }
  run('INSERT INTO notes(student_id,teacher_id,content,visible,created_at) VALUES(?,?,?,?,?)', s1, t1, '本月calculus进步明显，继续保持练习。', 1, t);
  console.log('[seed] done. admin=13800000000/admin123 teacher=13900000001/teacher123 parent=13700000001/parent123');
}
seed();

module.exports = { db, q, one, run, tx, now, encryptPassword, decryptPassword, verifyPassword, audit, creditLog, bookingLog, DATA_DIR };
