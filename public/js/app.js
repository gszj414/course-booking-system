'use strict';
const S = { user: null, students: [], studentId: null, tab: 'home', date: null, teacherId: null, page: null,
  batchDates: [], approvalTeacher: 'all', approvalSort: 'created', approvalSeen: {}, approvalSub: 'pending',
  calMonth: null, calView: 'month', calStudent: null, calTeacher: 'all',
  noteStudent: 'all', notifications: [], unread: 0, bookStu: 'all', bookTea: 'all', bookStatus: 'all',
  handledStudent: 'all', handledTeacher: 'all', bookFilterStu: 'all', bookTab: 'pending',
  seenBookings: {}, batchStart: 930, avSelectedDate: null,
  avBlocks: [{start:540,end:660}], schDates: [], copyFromStart:'', copyFromEnd:'', copyToStart:'', copyToEnd:'' };
const app = document.getElementById('app');
const D = () => new Date().toISOString().slice(0, 10);
const today = () => D();

function pad(n){ return String(n).padStart(2, '0'); }
function dateAfter(n){ const d = new Date(); d.setDate(d.getDate()+n); return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`; }
function weekday(ds){ const [y,m,d]=ds.split('-').map(Number); return '日一二三四五六'[new Date(y,m-1,d).getDay()]; }
const TAGS = { pending:'待确认', confirmed:'已确认', completed:'已完成', cancelled:'已取消', rejected:'已驳回' };
function tag(s){ return `<span class="tag ${s}">${TAGS[s]||s}</span>`; }
const CAL_COLOR = { pending:'blue', confirmed:'red', completed:'purple' };
const CAL_NAME = { pending:'待确认', confirmed:'已确认', completed:'已上课' };
const CAL_HEART = { pending:'💙', confirmed:'❤️', completed:'💜' };
function ymOf(ds){ return ds.slice(0,7); }
function monthShift(ym, n){ const [y,m]=ym.split('-').map(Number); const d=new Date(y,m-1+n,1); return `${d.getFullYear()}-${pad(d.getMonth()+1)}`; }
function monthLabel(ym){ const [y,m]=ym.split('-').map(Number); return `${y} 年 ${m} 月`; }
function calKey(teacher, student){ return `${teacher}:${student}`; }
// 时间滚轴：小时 + 分钟（15 分钟刻度），移动端原生滚动选择
const ROLLER_HOURS = Array.from({length:15},(_,i)=>i+7); // 07-21
const ROLLER_MINS = [0,15,30,45];
function rollerHtml(id, value){
  const v = value==null?900:value;
  const h = Math.floor(v/60), m = v%60;
  const hh = ROLLER_HOURS.includes(h)?h:ROLLER_HOURS[2];
  const mm = ROLLER_MINS.includes(m)?m:0;
  return `<div class="roller" data-roller="${id}">
    <select class="roller-sel" id="${id}H">${ROLLER_HOURS.map(x=>`<option value="${x}" ${x===hh?'selected':''}>${pad(x)}</option>`).join('')}</select>
    <span class="roller-colon">:</span>
    <select class="roller-sel" id="${id}M">${ROLLER_MINS.map(x=>`<option value="${x}" ${x===mm?'selected':''}>${pad(x)}</option>`).join('')}</select>
  </div>`;
}
function readRoller(root, id){
  const H = (root||document).querySelector('#'+id+'H'), M = (root||document).querySelector('#'+id+'M');
  if (!H || !M) throw new Error('时间未选择');
  return Number(H.value)*60 + Number(M.value);
}
function rollerText(min){ return `${pad(Math.floor(min/60))}:${pad(min%60)}`; }

/* ============ 登录 ============ */
async function renderLogin() {
  S.user = null;
  app.innerHTML = `<div class="login-wrap">
    <div class="brand"><div class="brand-mark">课</div><div><h1>课时预约系统</h1><p>简约 · 高效 · 家校协同</p></div></div>
    <div class="card login-card">
      <div class="field"><label>手机号</label><input class="input" id="phone" placeholder="请输入手机号" inputmode="numeric"></div>
      <div class="field"><label>密码</label><input class="input" id="password" type="password" placeholder="请输入密码"></div>
      <button class="btn btn-primary btn-block" id="loginBtn">登录</button>
      <div class="hint" style="margin-top:14px;line-height:1.8">
        演示账号：<br>管理员 13800000000 / admin123<br>老师 13900000001 / teacher123<br>家长 13700000001 / parent123
      </div>
    </div>
    <div class="card" id="regCard">
      <h4 style="margin:0 0 10px;font-weight:500">家长注册申请</h4>
      <div class="field"><label>孩子姓名</label><input class="input" id="rName"></div>
      <div class="field"><label>孩子小名（用于区分同名）</label><input class="input" id="rNick"></div>
      <div class="field"><label>亲属关系 + 手机号</label><div class="btn-row"><input class="input" id="rRelation" placeholder="亲属关系(如母亲)" style="width:30%" required><input class="input" id="rPhone" inputmode="numeric" placeholder="11 位手机号" style="width:66%" required></div><div class="hint" style="margin-top:4px">两项均为必填</div></div>
      <div class="field"><label>报名老师</label><select class="input" id="rTeacher"><option>加载中...</option></select></div>
      <button class="btn btn-ghost btn-block" id="regBtn">提交资料，等待管理员开通</button>
    </div>
  </div>`;
  document.getElementById('loginBtn').onclick = async () => {
    try {
      const u = await API.post('/api/login', { phone: phone.value.trim(), password: password.value });
      S.user = u;
      if (u.must_change) return askChangePassword();
      await boot();
    } catch (e) { toast(e.message, true); }
  };
  document.getElementById('regBtn').onclick = async () => {
    try {
      await API.post('/api/register', { name: rName.value, nickname: rNick.value, phone: rPhone.value.trim(), relation: rRelation.value, teacher_id: rTeacher.value });
      toast('资料已提交，请等待管理员开通账号');
    } catch (e) { toast(e.message, true); }
  };
  try {
    const ts = await API.get('/api/public/teachers');
    document.getElementById('rTeacher').innerHTML = ts.map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join('');
  } catch {}
}
function askChangePassword() {
  modal({ title: '首次登录，请修改密码', hideButtons: true, html: `
    <div class="field"><label>新密码（至少 6 位）</label><input class="input" id="np" type="password"></div>
    <button class="btn btn-primary btn-block" id="savePw">保存并继续</button>`,
    onOpen: root => {
      root.querySelector('#savePw').onclick = async () => {
        try { await API.post('/api/change-password', { new_password: root.querySelector('#np').value }); closeModal(); S.user.must_change = false; await boot(); }
        catch (e) { toast(e.message, true); }
      };
    }});
}
async function boot() {
  const me = await API.get('/api/me');
  S.user = me.user; S.students = me.students || [];
  try { S.notifications = await API.get('/api/notifications'); S.unread = S.notifications.filter(n=>!n.is_read).length; } catch { S.notifications=[]; S.unread=0; }
  if (S.user.role === 'parent') {
    if (!S.students.find(s => s.id === S.studentId)) S.studentId = S.students[0]?.id || null;
    S.tab = S.tab || 'home';
    return renderParent();
  }
  if (S.user.role === 'teacher') { S.tab = S.tab || 'students'; return renderTeacher(); }
  if (S.user.is_admin) { S.tab = S.tab || 'alerts'; return renderAdmin(); }
  toast('账号角色未知', true);
}
function shell(title, sub, content, tabs, active) {
  app.innerHTML = `<div class="topbar"><div><h2>${title}</h2><div class="sub">${sub||''}</div></div>
    <div class="who"><button class="bell" id="bellBtn">🔔${S.unread>0?`<i class="bell-dot">${S.unread}</i>`:''}</button><br>${esc(S.user.name)}<br><button class="logout" id="logoutBtn">退出</button></div></div>
    <div style="padding:14px 14px 0">${content}</div>
    ${tabs ? `<div class="tabbar">${tabs.map(t => `<button class="tab ${active===t.k?'active':''}" data-tab="${t.k}"><span class="ic">${t.ic}${t.badge>0?`<i class="tab-dot">${t.badge>99?'99+':t.badge}</i>`:''}</span>${t.n}</button>`).join('')}</div>` : ''}`;
  document.getElementById('logoutBtn').onclick = async () => { await API.post('/api/logout'); S.user=null; S.tab=null; renderLogin(); };
  document.getElementById('bellBtn')?.addEventListener('click', openNotifications);
  document.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { S.tab = b.dataset.tab; S.page = null; boot(); });
}
async function openNotifications() {
  const list = await API.get('/api/notifications');
  const actionBar = `<div class="notif-actions"><button class="btn btn-primary btn-sm" id="readAllBtn">全部标为已读</button></div>`;
  const body = list.length ? `<div class="list">${list.map(n=>`<div class="row"><div class="grow"><h4>${esc(n.title)} ${n.is_read?'':'<span class="tag red">未读</span>'}</h4><div class="meta" style="white-space:normal">${esc(n.detail)}</div><div class="meta">${n.created_at.slice(0,16).replace('T',' ')}</div></div></div>`).join('')}</div>` : '<div class="empty">暂无通知</div>';
  modal({ title:'消息通知', hideButtons:true, html: actionBar + body,
    onOpen: root => {
      root.querySelector('#readAllBtn').onclick = async () => {
        try {
          await API.post('/api/notifications/read',{all:true});
          S.notifications = await API.get('/api/notifications'); S.unread = S.notifications.filter(n=>!n.is_read).length;
          closeModal();
          if(S.user?.role==='parent') renderParent(); else if(S.user?.role==='teacher') renderTeacher(); else renderAdmin();
        } catch(e){ toast(e.message,true); }
      };
    } });
}

// 排期月历：按 availability 数据在日期格内显示时间块，超出的用红色角标提示
function availMonthHtml(av, month) {
  const [y,m] = month.split('-').map(Number);
  const first = new Date(y, m-1, 1);
  const startPad = (first.getDay()+6)%7; // 周一开头
  const days = new Date(y, m, 0).getDate();
  const byDate = {};
  av.forEach(a => { (byDate[a.date] ||= []).push(a); });
  const cells = [];
  for (let i=0;i<startPad;i++) cells.push('<div class="av-cell empty"></div>');
  for (let d=1; d<=days; d++) {
    const ds = `${month}-${pad(d)}`;
    const blocks = (byDate[ds]||[]).slice().sort((a,b)=>a.block_index-b.block_index);
    const isToday = ds===today();
    const isSel = ds===S.avSelectedDate;
    const shown = blocks.slice(0,2).map(b=>`<div class="av-blk">${rollerText(b.start_min)}–${rollerText(b.end_min)}</div>`).join('');
    const more = blocks.length>2 ? `<span class="av-more">+${blocks.length-2}</span>` : '';
    cells.push(`<button class="av-cell ${isToday?'today':''} ${isSel?'sel':''}" data-avdate="${ds}">${shown}${more}<span class="av-day">${d}</span></button>`);
  }
  const sel = S.avSelectedDate;
  const selBlocks = sel ? (byDate[sel]||[]).slice().sort((a,b)=>a.block_index-b.block_index) : [];
  const detail = sel
    ? `<div class="section-title">${sel} 周${weekday(sel)} · ${selBlocks.length} 个时间块</div>
       <div class="list">${selBlocks.length?selBlocks.map(b=>`<div class="row"><div class="grow"><h4>块 ${b.block_index}</h4><div class="meta">${rollerText(b.start_min)} – ${rollerText(b.end_min)}</div></div></div>`).join(''):'<div class="empty">当天未设置排期</div>'}</div>`
    : '<div class="hint" style="margin-top:8px">点击日期格子查看当天完整时间块；格内显示前 2 块，超出用红色角标提示数量；今日加绿框。</div>';
  return `<div class="av-month-head"><button class="btn btn-ghost btn-sm" data-avmonth="-1">‹ 上月</button><b>${monthLabel(month)}</b><button class="btn btn-ghost btn-sm" data-avmonth="1">下月 ›</button></div>
    <div class="av-week"><span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span><span>日</span></div>
    <div class="av-grid">${cells.join('')}</div>
    ${detail}`;
}

function openEvidence(id) {
  modal({ title:'家长沟通截图（留档）', hideButtons:true,
    html:`<div class="hint" style="margin-bottom:8px">老师提交取消申请时上传的微信沟通凭证</div>
      <img src="/api/evidence?id=${id}" alt="沟通截图" style="max-width:100%;border:0.5px solid var(--line);border-radius:8px;display:block">
      <div class="btn-row" style="margin-top:12px"><button class="btn btn-primary" id="evClose">关闭</button></div>`,
    onOpen: r => { r.querySelector('#evClose').onclick = closeModal; }
  });
}

/* ============ 审批：待处理 / 已处理（三端核查） ============ */
function fmtRequestRow(x, handled, actions=''){
  const time = `${rollerText(x.start_min)}`;
  const applicantLabel = x.applicant==='parent' ? '家长申请取消' : '老师申请取消';
  const detail = x.type==='cancel'
    ? `${x.date} ${time} · ${applicantLabel}`
    : `原 ${x.date} ${time} → 申请 ${x.requested_date} ${rollerText(x.requested_start)}`;
  let statusTag = '';
  if (handled) {
    const ok = x.status==='approved';
    statusTag = `<span class="tag ${ok?'confirmed':'rejected'}">${ok?'已通过':'已驳回'}</span>`;
  } else statusTag = `<span class="tag pending">待管理员处理</span>`;
  const foot = handled
    ? `处理人 ${esc(x.handled_by_name||'管理员')} · ${String(x.handled_at||'').slice(0,16).replace('T',' ')}${x.reject_reason?' · 原因：'+esc(x.reject_reason):''}`
    : `提交 ${String(x.created_at||'').slice(0,16).replace('T',' ')}`;
  return `<div class="row"><div class="grow"><h4>${esc(x.student_name)}${x.nickname?`（${esc(x.nickname)}）`:''} · ${esc(x.teacher_name)} ${statusTag}</h4>
    <div class="meta">${detail}${x.reason?' · '+esc(x.reason):''}</div><div class="meta">${foot}</div>${actions?`<div class="actions">${actions}</div>`:''}</div></div>`;
}
async function roleApprovals(role){
  const pendingTab = `<button class="chip ${S.approvalSub==='pending'?'active':''}" data-appsub="pending">待处理</button>`;
  const handledTab = `<button class="chip ${S.approvalSub==='handled'?'active':''}" data-appsub="handled">已处理</button>`;
  let list = [];
  try { list = await API.get(S.approvalSub==='pending'?'/api/requests/pending':'/api/requests/handled'); } catch {}
  // 家长严格按当前选中孩子过滤，避免切换孩子后串到别的孩子记录
  if (role === 'parent' && S.studentId != null) list = list.filter(x => String(x.student_id) === String(S.studentId));
  // 老师端按学生筛选已处理/待处理（老师只见自己相关记录）
  if (role === 'teacher' && S.handledStudent !== 'all') list = list.filter(x => String(x.student_id) === String(S.handledStudent));
  let filterBar = '';
  if (role === 'teacher') {
    const ss = await API.get('/api/teacher/students').catch(()=>[]);
    filterBar = `<div class="card" style="padding:14px"><div class="field" style="margin:0"><label>按学生查看</label>
      <select class="input" id="approvalStu"><option value="all">全部学生</option>${ss.map(s=>`<option value="${s.id}" ${String(S.handledStudent)===String(s.id)?'selected':''}>${esc(s.name)}${s.nickname?`（${esc(s.nickname)}）`:''}</option>`).join('')}</select></div></div>`;
  }
  const canAct = role==='teacher' && S.approvalSub==='pending';
  const rowHtml = x => {
    if (!canAct) return fmtRequestRow(x, S.approvalSub==='handled');
    // 老师只能处理学生（家长）提交的申请；老师自己提交的取消申请只能由管理员处理
    const actions = x.applicant==='parent'
      ? `<button class="btn btn-primary btn-sm" data-tcr="${x.id}" data-type="${x.type}" data-ok="1">同意</button><button class="btn btn-danger btn-sm" data-tcr="${x.id}" data-type="${x.type}" data-ok="0">驳回</button>`
      : '<span class="hint">老师提交的申请，等待管理员处理</span>';
    return fmtRequestRow(x, false, actions);
  };
  return `<div class="filter-chips" style="margin-bottom:14px">${pendingTab}${handledTab}</div>
    ${filterBar}
    <div class="section-title">${S.approvalSub==='pending'?'待处理审批':'已处理记录'} <span class="tag">${list.length}</span></div>
    <div class="list">${list.length?list.map(rowHtml).join(''):`<div class="empty">${S.approvalSub==='pending'?'暂无待处理审批':'暂无已处理记录'}</div>`}</div>`;
}
function bindApprovalSub(role){
  document.querySelectorAll('[data-appsub]').forEach(b=>b.onclick=()=>{ S.approvalSub=b.dataset.appsub; (role==='parent'?renderParent:role==='teacher'?renderTeacher:renderAdmin)(); });
  document.getElementById('approvalStu')?.addEventListener('change',e=>{ S.handledStudent=e.target.value; renderTeacher(); });
  // 老师在审批页同意/驳回学生提交的取消/改期申请（二选一，任一生效）
  document.querySelectorAll('[data-tcr]').forEach(b=>b.onclick=()=>{
    const ok=b.dataset.ok==='1', isCancel=b.dataset.type==='cancel';
    modal({ title:`${ok?'同意':'驳回'}${isCancel?'取消':'改期'}申请`, danger:!ok,
      html: ok ? `<p>同意后立即生效，状态同步到管理员端并通知家长。</p>` : `<div class="field"><label>驳回原因</label><input class="input" id="tcrReason" value="${isCancel?'':'该时段老师已有安排，请重新申请'}"></div>`,
      onConfirm: async root=>{
        const reason = ok?'':(root.querySelector('#tcrReason')?.value||'');
        const url = isCancel ? '/api/cancel-request/review' : '/api/admin/reschedule/review';
        try { await API.post(url, { request_id:+b.dataset.tcr, approve:ok, reason }); toast('已处理'); renderTeacher(); }
        catch(e){ toast(e.message,true); throw e; }
      }});
  });
}

/* ============ 用户页（家长/老师通用） ============ */
async function userPage(role) {
  if (role==='parent') {
    const kids = await API.get('/api/parent/students');
    const logs = await API.get('/api/parent/credit-logs');
    return `<div class="card"><h4 style="margin:0 0 10px;font-weight:500">基础信息</h4>
      <div class="field"><label>姓名</label><input class="input" id="uName" value="${esc(S.user.name)}"></div>
      <div class="field"><label>手机号（登录账号）</label><div class="btn-row"><input class="input" value="${esc(S.user.phone)}" readonly style="width:70%"><button class="btn btn-ghost btn-sm" id="phoneTip">修改</button></div><div class="hint" style="margin-top:4px">如需更换手机号，请联系排课老师在后台修改</div></div>
      <div class="field"><label>新密码（留空不改，至少 6 位）</label><input class="input" id="uPw" type="password" placeholder="不修改请留空"></div>
      <button class="btn btn-primary btn-block" id="saveProfile">保存资料</button></div>
    <div class="card"><h4 style="margin:0 0 10px;font-weight:500">名下孩子 <span class="tag">${kids.length}/3</span></h4>
      <div class="list">${kids.map(k=>`<div class="row"><div class="grow"><h4>${esc(k.name)}${k.nickname?`（${esc(k.nickname)}）`:''}</h4><div class="meta">课时 ${k.credit_rows||0} 条 · ${k.bound_teacher_id?'已分配老师':'待分配老师'} · ${k.status}</div></div></div>`).join('')}</div>
      ${kids.length<3?`<button class="btn btn-ghost btn-block" id="addKidBtn" style="margin-top:10px">＋ 添加孩子</button>`:`<div class="hint" style="margin-top:10px">已达 3 个上限</div>`}</div>
    <div class="section-title">课时变动留痕 <span class="hint">管理员增减/转移课时均在此显示</span></div>
    <div class="list">${logs.length?logs.map(l=>`<div class="row"><div class="grow"><h4>${esc(l.student_name)} · ${esc(l.action)} <span class="tag ${l.delta_total>0?'confirmed':l.delta_total<0?'cancelled':''}">${l.delta_total>0?'+':''}${l.delta_total}</span></h4><div class="meta">${esc(l.teacher_name||'—')} · ${esc(l.note||'')} · ${String(l.created_at).slice(0,16).replace('T',' ')}</div></div></div>`).join(''):'<div class="empty">暂无课时变动记录</div>'}</div>`;
  }
  return `<div class="card"><h4 style="margin:0 0 10px;font-weight:500">基础信息</h4>
    <div class="field"><label>姓名</label><input class="input" id="uName" value="${esc(S.user.name)}"></div>
    <div class="field"><label>手机号（登录账号）</label><div class="btn-row"><input class="input" value="${esc(S.user.phone)}" readonly style="width:70%"><button class="btn btn-ghost btn-sm" id="phoneTip">修改</button></div><div class="hint" style="margin-top:4px">如需更换手机号，请联系排课老师在后台修改</div></div>
    <div class="field"><label>新密码（留空不改，至少 6 位）</label><input class="input" id="uPw" type="password" placeholder="不修改请留空"></div>
    <button class="btn btn-primary btn-block" id="saveProfile">保存资料</button></div>`;
}
function bindUserEvents(role) {
  document.getElementById('phoneTip')?.addEventListener('click',()=>modal({title:'手机号修改',hideButtons:true,html:'<div class="warn">手机号是登录账号，请联系排课老师在后台为您修改。</div>',onOpen:r=>{r.querySelector('.modal').insertAdjacentHTML('beforeend','<div class="btn-row"><button class="btn btn-primary" id="k">我知道了</button></div>');r.querySelector('#k').onclick=closeModal;}}));
  document.getElementById('saveProfile')?.addEventListener('click',async()=>{
    const name=uName.value.trim(), pw=uPw.value;
    if(!name) return toast('姓名不能为空',true);
    try{
      await API.post('/api/profile/update',{name});
      if(pw){ if(pw.length<6) return toast('密码至少 6 位',true); await API.post('/api/change-password',{new_password:pw}); }
      toast('资料已保存'); S.user.name=name; await boot();
    }catch(e){toast(e.message,true);}
  });
  document.getElementById('addKidBtn')?.addEventListener('click',()=>modal({title:'添加孩子',html:`<div class="field"><label>孩子姓名</label><input class="input" id="kName"></div><div class="field"><label>孩子小名</label><input class="input" id="kNick"></div><div class="hint">新孩子课时为 0、老师暂空，由管理员分配并充值；一位家长名下孩子课时互不互通。</div>`,onConfirm:async root=>{try{await API.post('/api/parent/students',{name:root.querySelector('#kName').value,nickname:root.querySelector('#kNick').value});toast('已添加孩子');await boot();}catch(e){toast(e.message,true);throw e;}}}));
}

/* ============ 家长端 ============ */
async function renderParent() {
  const noteUnread = S.notifications.filter(n=>n.kind==='note_visible' && !n.is_read).length;
  const tabs = [ {k:'home',ic:'▦',n:'课时'}, {k:'book',ic:'＋',n:'预约'}, {k:'calendar',ic:'▦',n:'日历'}, {k:'bookings',ic:'▤',n:'预约单'}, {k:'approvals',ic:'✓',n:'审批',badge:S.unread}, {k:'notes',ic:'✎',n:'进度',badge:noteUnread}, {k:'user',ic:'♙',n:'用户'} ];
  const switcher = S.students.length ? `<div class="switcher">${S.students.map(s =>
    `<button class="chip ${s.id===S.studentId?'active':''}" data-sid="${s.id}">${esc(s.name)}${s.nickname?`（${esc(s.nickname)}）`:''}</button>`).join('')}</div>` : '';
  let content = '';
  if (S.tab === 'home') content = await parentHome();
  else if (S.tab === 'book') content = await parentBook();
  else if (S.tab === 'calendar') content = await renderCalendar('parent');
  else if (S.tab === 'bookings') content = await parentBookings();
  else if (S.tab === 'approvals') content = await roleApprovals('parent');
  else if (S.tab === 'notes') content = await parentNotes();
  else if (S.tab === 'user') content = await userPage('parent');
  shell('课时预约', '', switcher + content, tabs, S.tab);
  document.querySelectorAll('[data-sid]').forEach(b => b.onclick = () => { S.studentId = +b.dataset.sid; renderParent(); });
  bindParentEvents();
}
async function parentHome() {
  if (!S.studentId) return `<div class="empty">暂无学生，请联系管理员开通账号</div>`;
  const rows = await API.get(`/api/parent/credits`);
  const mine = rows.filter(r => r.student_id === S.studentId);
  const total = mine.reduce((a,b)=>a+b.total,0), reserved = mine.reduce((a,b)=>a+b.reserved,0), attended = mine.reduce((a,b)=>a+b.attended,0);
  const remaining = total - reserved - attended;
  if (remaining <= 0) setTimeout(() => modal({ title: '课时提醒', html: `<div class="warn">请通过微信及时联系排课李老师，充值已缴费对应课时</div>`, hideButtons:true, onOpen: r => { r.querySelector('.modal').insertAdjacentHTML('beforeend','<div class="btn-row"><button class="btn btn-primary" id="k">我知道了</button></div>'); r.querySelector('#k').onclick=closeModal; } }), 100);
  return `<div class="hero"><div class="lbl">剩余课时</div><div class="big">${remaining}</div><div class="lbl" style="margin-top:6px">合计 ${total} 节 · 已预约 ${reserved} · 已上 ${attended}</div></div>
    <div class="section-title">各老师课时</div>
    <div class="list">${mine.length ? mine.map(r => `<div class="row"><div class="grow"><h4>${esc(r.teacher_name||'未分配老师')}</h4>
      <div class="meta">总 ${r.total} · 已预约 ${r.reserved} · 已上 ${r.attended} · 剩余 ${r.remaining}</div></div>
      ${r.remaining<=0?`<span class="tag red">需充值</span>`:''}</div>`).join('') : '<div class="empty">尚未分配课时</div>'}</div>`;
}
async function parentBook() {
  if (!S.studentId) return `<div class="empty">暂无学生</div>`;
  const ts = await API.get('/api/public/teachers');
  S.teacherId = S.teacherId || ts[0]?.id;
  S.date = S.date || today();
  const creds = await API.get('/api/parent/credits');
  const teacherCredit = creds.find(c => c.student_id===S.studentId && c.teacher_id===S.teacherId);
  // 最多可预约 = 总课时 − 已上课时；已占用 = 待确认/已确认。占用满则无法再约。
  const maxBookable = teacherCredit ? Math.max(0, Number(teacherCredit.total) - Number(teacherCredit.attended)) : 0;
  const used = teacherCredit ? Number(teacherCredit.reserved) : 0;
  const creditFull = maxBookable <= used;
  const days = Array.from({length:14},(_,i)=>dateAfter(i));
  const slots = await API.get(`/api/parent/slots?date=${S.date}&teacher_id=${S.teacherId}&student_id=${S.studentId}`);
  const creditHint = teacherCredit
    ? `<div class="${creditFull?'warn':'hint'}" style="margin-bottom:10px">${esc(teacherCredit.teacher_name||'该老师')}名下：总 ${teacherCredit.total} 节 · 已上 ${teacherCredit.attended} 节 → 最多可预约 <b>${maxBookable}</b> 节，当前已占用 ${used} 节。${creditFull?'<b>课时已约满，无法再预约</b>，请联系排课老师。':`还可预约 <b>${maxBookable-used}</b> 节。`}</div>`
    : `<div class="warn" style="margin-bottom:10px">该老师名下尚未分配课时，请联系排课老师。</div>`;
  return `<div class="card">
    <div class="field"><label>选择老师</label><select class="input" id="selTeacher">${ts.map(t=>`<option value="${t.id}" ${t.id===S.teacherId?'selected':''}>${esc(t.name)}</option>`).join('')}</select></div>
    ${creditHint}
    <div class="hint">选择日期（未来 14 天，按自然日）</div>
    <div class="week">${days.map(d=>`<button class="day ${d===S.date?'active':''}" data-date="${d}"><div class="w">周${weekday(d)}</div><div class="d">${+d.slice(-2)}</div></button>`).join('')}</div>
    <div class="section-title">可约时段 <span class="hint">45 分钟 / 15 分钟刻度</span></div>
    <div class="slots">${creditFull ? '<div class="empty">课时已约满，无法预约新的课程</div>' : (slots.length ? slots.map(s=>`<button class="slot ${s.available?'':'off'}" data-start="${s.start}" ${s.available?'':'disabled'}>${s.label}</button>`).join('') : '<div class="empty">该日老师无排期</div>')}</div>
    <div style="margin-top:16px" class="hint">选中后直接提交预约，老师审核后生效；待确认即锁定时段。</div>
  </div>`;
}
async function parentBookings() {
  if (!S.studentId) return `<div class="empty">暂无学生</div>`;
  const list = await API.get(`/api/parent/bookings?student_id=${S.studentId}`);
  return `<div class="section-title">我的预约单</div><div class="list">${list.length ? list.map(b => {
    let actions = '';
    if (b.status==='pending') actions = `<button class="btn btn-danger btn-sm" data-cancel="${b.id}">取消预约</button>`;
    if (b.status==='confirmed') actions = `<button class="btn btn-ghost btn-sm" data-resched="${b.id}" data-hours="${C_HOURS(b).toFixed(1)}">申请改期</button><button class="btn btn-ghost btn-sm" data-cancelreq="${b.id}">申请取消</button>`;
    return `<div class="row"><div class="grow"><h4>${b.date} ${b.time_label} ${tag(b.status)}</h4>
      <div class="meta">任课老师：${esc(b.teacher_name)} ${b.is_admin_booked?'· 管理员代排':''} ${b.reject_reason?'<br>驳回理由：'+esc(b.reject_reason):''}</div>
      <div class="actions">${actions}</div></div></div>`;
  }).join('') : '<div class="empty">暂无预约记录</div>'}</div>`;
}
function C_HOURS(b){ return (new Date(b.date+'T'+b.time_label.split('-')[0]+':00') - Date.now())/3600000; }
function diffDaysJS(ds){ const a=new Date(ds+'T00:00:00'); const b=new Date(); b.setHours(0,0,0,0); return Math.round((a-b)/86400000); }
async function parentNotes() {
  if (!S.studentId) return `<div class="empty">暂无学生</div>`;
  const list = await API.get(`/api/parent/notes?student_id=${S.studentId}`);
  return `<div class="section-title">学习进度</div><div class="list">${list.length ? list.map(n =>
    `<div class="row" data-note><div class="grow"><h4>${esc(n.teacher_name)} 老师</h4><div class="meta" style="white-space:normal">${esc(n.content)}</div><div class="meta">${n.created_at.slice(0,10)}</div></div></div>`).join('') : '<div class="empty">暂无可见备注</div>'}</div>`;
}
function bindParentEvents() {
  document.querySelectorAll('[data-date]').forEach(b => b.onclick = () => { S.date = b.dataset.date; renderParent(); });
  const st = document.getElementById('selTeacher');
  if (st) st.onchange = () => { S.teacherId = +st.value; renderParent(); };
  document.querySelectorAll('.slot:not(.off):not(:disabled)').forEach(b => b.onclick = () => {
    const start = +b.dataset.start;
    modal({ title: '确认提交预约', html: `<p>${S.date} ${pad(Math.floor(start/60))}:${pad(start%60)} 开始，45 分钟一节课。提交后为「待确认」并锁定该时段。</p>`, onConfirm: async () => {
      try { await API.post('/api/parent/book', { student_id: S.studentId, teacher_id: S.teacherId, date: S.date, start_min: start }); toast('预约已提交，等待老师审核'); S.tab='bookings'; renderParent(); }
      catch (e) { toast(e.message, true); throw e; }
    }});
  });
  document.querySelectorAll('[data-cancel]').forEach(b => b.onclick = () => {
    modal({ title: '取消预约', danger:true, confirmText:'确认取消', html: `<div class="warn">未确认的预约可随时取消，课时不扣减。距上课不足 48 小时取消会通知老师，请先在微信与排课老师沟通。</div>`, onConfirm: async () => {
      try { await API.post('/api/booking/cancel', { booking_id:+b.dataset.cancel }); toast('已取消，课时已退回'); renderParent(); }
      catch (e) { toast(e.message, true); throw e; }
    }});
  });
  document.querySelectorAll('[data-resched]').forEach(b => b.onclick = () => {
    if (Number(b.dataset.hours) <= 48) return modal({ title:'改期提示', hideButtons:true, html:`<div class="warn">距上课不足 48 小时，线上改期已关闭，请微信联系排课老师处理。</div>`, onOpen:r=>{r.querySelector('.modal').insertAdjacentHTML('beforeend','<div class="btn-row"><button class="btn btn-primary" id="k">我知道了</button></div>');r.querySelector('#k').onclick=closeModal;} });
    modal({ title:'申请改期', html:`<div class="field"><label>新日期（今日起 180 天内；14 天外需管理员再次确认）</label><input class="input" id="rd" type="date" value="${dateAfter(15)}"></div>
      <div class="field"><label>新时间（15 分钟刻度滚轴）</label>${rollerHtml('rt', 900)}</div>
      <div class="field"><label>原因</label><input class="input" id="rr"></div>`, onConfirm: async root => {
      const start = readRoller(root,'rt');
      try { await API.post('/api/booking/reschedule-request', { booking_id:+b.dataset.resched, requested_date:root.querySelector('#rd').value, requested_start:start, reason:root.querySelector('#rr').value }); toast('改期申请已提交，等待管理员确认'); S.tab='approvals'; renderParent(); }
      catch (e) { toast(e.message, true); throw e; }
    }});
  });
  document.querySelectorAll('[data-cancelreq]').forEach(b => b.onclick = () => modal({
    title:'申请取消已确认课程', danger:true, confirmText:'提交申请',
    html:`<div class="warn">提交后课程仍保持「已确认」，需老师或管理员同意后才会取消并退回课时。请先在微信与排课老师沟通。</div>
      <div class="field"><label>取消原因（选填，老师可见）</label><input class="input" id="crReason" placeholder="如：与学校活动冲突"></div>`,
    onConfirm: async root => {
      try { await API.post('/api/parent/cancel-request', { booking_id:+b.dataset.cancelreq, reason:root.querySelector('#crReason').value }); toast('取消申请已提交，等待老师处理'); S.tab='approvals'; renderParent(); }
      catch (e) { toast(e.message, true); throw e; }
    }
  }));
  document.querySelectorAll('[data-note]').forEach(el => el.onclick = () => modal({ title:'学习进度备注', html:`<p>如有任何疑问，请微信联系任课老师或排课老师</p>`, hideButtons:true, onOpen:r=>{r.querySelector('.modal').insertAdjacentHTML('beforeend','<div class="btn-row"><button class="btn btn-primary" id="k">确认</button></div>');r.querySelector('#k').onclick=closeModal;} }));
  if (S.tab==='notes' && S.notifications.some(n=>n.kind==='note_visible'&&!n.is_read)) {
    API.post('/api/notifications/read',{kind:'note_visible'}).then(()=>{
      S.notifications.forEach(n=>{ if(n.kind==='note_visible') n.is_read=1; });
      S.unread = S.notifications.filter(n=>!n.is_read).length;
      renderParent();
    }).catch(()=>{});
  }
  if (S.tab==='approvals') bindApprovalSub('parent');
  if (S.tab==='calendar') bindCalendarEvents('parent');
  if (S.tab==='user') bindUserEvents('parent');
}

/* ============ 老师端 ============ */
async function renderTeacher() {
  let pendingUnread = 0;
  try {
    const pending = (await API.get('/api/teacher/bookings')).filter(b=>b.status==='pending');
    pendingUnread = pending.filter(b=>!S.seenBookings[b.id]).length;
  } catch {}
  const tabs = [ {k:'students',ic:'♙',n:'学生'}, {k:'schedule',ic:'▦',n:'排期'}, {k:'calendar',ic:'▦',n:'日历'}, {k:'bookings',ic:'▤',n:'预约',badge:pendingUnread}, {k:'approvals',ic:'✓',n:'审批',badge:S.unread}, {k:'notes',ic:'✎',n:'备注'}, {k:'user',ic:'♙',n:'用户'} ];
  let content = '';
  if (S.tab==='students') content = await teacherStudents();
  else if (S.tab==='schedule') content = await teacherSchedule();
  else if (S.tab==='calendar') content = await renderCalendar('teacher');
  else if (S.tab==='bookings') content = await teacherBookings();
  else if (S.tab==='approvals') content = await roleApprovals('teacher');
  else if (S.tab==='notes') content = await teacherNotes();
  else if (S.tab==='user') content = await userPage('teacher');
  shell('老师工作台', S.user.is_admin?'（兼管理员）':'', content, tabs, S.tab);
  bindTeacherEvents();
}
async function teacherStudents() {
  const [ss, cs] = await Promise.all([API.get('/api/teacher/students'), API.get('/api/teacher/credits')]);
  return `<div class="section-title">我的学生 <span class="hint">含改绑残留</span></div><div class="list">${ss.length ? ss.map(s => {
    const c = cs.find(x=>x.student_id===s.id) || {total:0,reserved:0,attended:0,remaining:0};
    return `<div class="row"><div class="grow"><h4>${esc(s.name)}${s.nickname?`（${esc(s.nickname)}）`:''}</h4>
      <div class="meta">绑定老师：${esc(s.bound_name||'—')} · 我名下剩余 ${c.remaining} 课时</div>
      <div class="meta">总 ${c.total} · 已预约 ${c.reserved} · 已上 ${c.attended}</div></div></div>`;
  }).join('') : '<div class="empty">暂无学生</div>'}</div>`;
}
async function teacherSchedule() {
  const av = await API.get('/api/teacher/availability');
  const days = Array.from({length:35},(_,i)=>dateAfter(i));
  if (!S.avBlocks || !S.avBlocks.length) S.avBlocks = [{start:540,end:660}];
  const blockRows = S.avBlocks.map((b,i)=>`<div class="block-row">
    <span class="hint" style="width:34px">块${i+1}</span>
    ${rollerHtml('bs'+i, b.start)}<span class="roller-colon">–</span>${rollerHtml('be'+i, b.end)}
    ${S.avBlocks.length>1?`<button class="btn btn-ghost btn-sm" data-delblock="${i}">删除</button>`:''}
  </div>`).join('');
  return `<div class="card">
    <h4 style="margin:0 0 8px;font-weight:500">设置排期</h4>
    <div class="hint">先设定时间块，再选择日期（可多选，未来 35 天）；每块≥1 小时，07:30-21:00，上限今日+180 天</div>
    <div class="section-title">① 时间块 <button class="btn btn-ghost btn-sm" id="addBlock" ${S.avBlocks.length>=3?'disabled':''}>＋ 添加</button></div>
    <div id="blocks">${blockRows}</div>
    <div class="section-title">② 选择日期 <span class="hint">已选 ${S.schDates.length} 天</span></div>
    <div class="week" style="flex-wrap:wrap">${days.map(d=>`<button class="day ${S.schDates.includes(d)?'active':''}" data-schdate="${d}"><div class="w">${d.slice(5)}</div><div class="w">周${weekday(d)}</div></button>`).join('')}</div>
    <div class="field"><label>若所选日期已有预约，需上传与家长沟通的截图</label><input class="input" type="file" id="avEvidence" accept="image/*"></div>
    <button class="btn btn-primary btn-block" id="saveAv">保存排期到所选日期</button>
    <div class="divider"></div>
    <div class="section-title">区间复制排期（独立功能）</div>
    <div class="hint">选源区间与目标区间（各起止共 4 个日期），按日序一一对应复制时间块。也可只选单日对单日（天到天）。</div>
    <div class="field" style="margin-top:10px"><label>源区间（起 / 止）</label><div class="btn-row"><input class="input" type="date" id="cpFromS" style="width:46%" value="${S.copyFromStart}"><input class="input" type="date" id="cpFromE" style="width:46%" value="${S.copyFromEnd}"></div></div>
    <div class="field"><label>目标区间（起 / 止）</label><div class="btn-row"><input class="input" type="date" id="cpToS" style="width:46%" value="${S.copyToStart}"><input class="input" type="date" id="cpToE" style="width:46%" value="${S.copyToEnd}"></div></div>
    <button class="btn btn-ghost btn-block" id="copyRangeBtn">预览并复制</button>
  </div>
  <div class="section-title">已设置排期 <span class="hint">月历视图</span></div>
  <div class="card">${availMonthHtml(av, S.avMonth || today().slice(0,7))}</div>`;
}
async function teacherBookings() {
  const [list, ss] = await Promise.all([API.get('/api/teacher/bookings'), API.get('/api/teacher/students')]);
  const byStatus = st => list.filter(b=>b.status===st && (S.bookFilterStu==='all'||String(b.student_id)===String(S.bookFilterStu)));
  const pendingAll = list.filter(b=>b.status==='pending');
  const pendingUnread = pendingAll.filter(b=>!S.seenBookings[b.id]).length;
  const counts = { pending:byStatus('pending').length, confirmed:byStatus('confirmed').length, cancelled:byStatus('cancelled').length };
  // 三栏并列、只左右排序，无前后顺序；选中栏显示未读数字角标
  const chip = (st,label,num) => `<button class="chip ${S.bookTab===st?'active':''}" data-booktab="${st}">${label}${num>0?` <i class="chip-badge">${num>99?'99+':num}</i>`:''}</button>`;
  const tabs = `<div class="filter-chips" style="margin-bottom:14px">
    ${chip('pending','待确认', stUnread('pending'))}${chip('confirmed','已确认',0)}${chip('cancelled','已取消',0)}</div>`;
  function stUnread(st){ return st==='pending' ? pendingUnread : 0; }
  const rows = byStatus(S.bookTab);
  const listHtml = rows.length ? rows.map(b => {
    let acts = '';
    if (b.status==='pending') acts = `<button class="btn btn-primary btn-sm" data-appr="${b.id}" data-act="approve">同意</button><button class="btn btn-danger btn-sm" data-appr="${b.id}" data-act="reject">驳回</button><button class="btn btn-ghost btn-sm" data-cancel="${b.id}">取消</button>`;
    else if (b.status==='confirmed') acts = `<button class="btn btn-ghost btn-sm" data-cancel-req="${b.id}">申请取消（截图）</button>` + (new Date(b.date+'T'+b.time_label.split('-')[0]+':00')<=new Date() ? `<button class="btn btn-primary btn-sm" data-done="${b.id}">标记已上课</button>` : '');
    return `<div class="row ${b.hours_left<=24&&b.status==='pending'?'flag-red':''}"><div class="grow">
      <h4>${b.date} ${b.time_label} ${tag(b.status)} ${b.hours_left<=24&&b.status==='pending'?'<span class="tag red">24h 待审</span>':''}</h4>
      <div class="meta">${esc(b.student_name)} ${b.reject_reason?'· 驳回：'+esc(b.reject_reason):''}</div>
      <div class="actions">${acts}</div></div></div>`;
  }).join('') : `<div class="empty">暂无${TAGS[S.bookTab]}预约</div>`;
  return `<div class="card" style="padding:14px"><div class="field" style="margin:0"><label>按学生查看</label>
    <select class="input" id="bookFilterStu"><option value="all">全部学生</option>${ss.map(s=>`<option value="${s.id}" ${String(S.bookFilterStu)===String(s.id)?'selected':''}>${esc(s.name)}${s.nickname?`（${esc(s.nickname)}）`:''}</option>`).join('')}</select></div></div>
    ${tabs}
    <div class="section-title">${TAGS[S.bookTab]} <span class="tag ${S.bookTab==='pending'?'pending':''}">${counts[S.bookTab]}</span></div>
    <div class="list">${listHtml}</div>`;
}
async function teacherNotes() {
  const [ss, list] = await Promise.all([API.get('/api/teacher/students'), API.get('/api/teacher/notes')]);
  const shown = S.noteStudent==='all' ? list : list.filter(n=>String(n.student_id)===String(S.noteStudent));
  return `<div class="card"><h4 style="margin:0 0 12px;font-weight:500">填写学习进度</h4>
    <div class="field"><label>学生</label><select class="input" id="nStu">${ss.map(s=>`<option value="${s.id}">${esc(s.name)}${s.nickname?`（${esc(s.nickname)}）`:''}</option>`).join('')}</select></div>
    <div class="field"><label>内容</label><textarea class="input" id="nContent"></textarea></div>
    <div class="field"><label><input type="checkbox" id="nVisible"> 学生可见（家长可查看）</label></div>
    <button class="btn btn-primary btn-block" id="saveNote">保存备注</button></div>
    <div class="card" style="padding:14px"><div class="field" style="margin:0"><label>按学生查看进度（从新到旧）</label>
      <select class="input" id="noteFilter"><option value="all">全部学生</option>${ss.map(s=>`<option value="${s.id}" ${String(S.noteStudent)===String(s.id)?'selected':''}>${esc(s.name)}${s.nickname?`（${esc(s.nickname)}）`:''}</option>`).join('')}</select></div></div>
    <div class="section-title">备注记录 <span class="hint">共 ${shown.length} 条</span></div><div class="list">${shown.map(n=>`<div class="row"><div class="grow"><h4>${esc(n.student_name||('学生#'+n.student_id))} · ${esc(n.teacher_name)}</h4><div class="meta" style="white-space:normal">${esc(n.content)}</div><div class="meta">${String(n.created_at).slice(0,16).replace('T',' ')} · ${n.visible?'学生可见':'私密'}</div></div></div>`).join('')||'<div class="empty">暂无备注</div>'}</div>`;
}
function readFileB64(input) {
  return new Promise((res, rej) => {
    const f = input.files?.[0]; if (!f) return res(null);
    const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(f);
  });
}
function captureAvBlocks(){
  S.avBlocks = S.avBlocks.map((_,i)=>({ start: readRoller(document,'bs'+i), end: readRoller(document,'be'+i) }));
}
function bindTeacherEvents() {
  document.querySelectorAll('[data-avmonth]').forEach(b=>b.onclick=()=>{ captureAvBlocks(); S.avSelectedDate=null; S.avMonth=monthShift(S.avMonth||today().slice(0,7), +b.dataset.avmonth); renderTeacher(); });
  document.querySelectorAll('[data-avdate]').forEach(b=>b.onclick=()=>{
    captureAvBlocks();
    S.avSelectedDate = S.avSelectedDate===b.dataset.avdate ? null : b.dataset.avdate;
    renderTeacher();
  });
  document.getElementById('addBlock')?.addEventListener('click',()=>{
    captureAvBlocks();
    if (S.avBlocks.length>=3) return;
    S.avBlocks.push({start:1140,end:1260}); renderTeacher();
  });
  document.querySelectorAll('[data-delblock]').forEach(b=>b.onclick=()=>{
    captureAvBlocks(); S.avBlocks.splice(+b.dataset.delblock,1); renderTeacher();
  });
  document.querySelectorAll('[data-schdate]').forEach(b=>b.onclick=()=>{
    captureAvBlocks();
    const d=b.dataset.schdate;
    S.schDates = S.schDates.includes(d) ? S.schDates.filter(x=>x!==d) : [...S.schDates,d].sort();
    renderTeacher();
  });
  document.getElementById('saveAv')?.addEventListener('click', async () => {
    captureAvBlocks();
    if (!S.schDates.length) return toast('请先选择至少一个日期',true);
    const blocks = S.avBlocks.map(b=>({start:b.start,end:b.end}));
    const evidence = await readFileB64(document.getElementById('avEvidence'));
    try { await API.post('/api/teacher/availability/set-batch', { dates:S.schDates, blocks, evidence }); toast(`排期已保存到 ${S.schDates.length} 天`); S.schDates=[]; renderTeacher(); }
    catch(e){ toast(e.message,true); }
  });
  document.getElementById('copyRangeBtn')?.addEventListener('click', async () => {
    const from_start=document.getElementById('cpFromS').value, from_end=document.getElementById('cpFromE').value;
    const to_start=document.getElementById('cpToS').value, to_end=document.getElementById('cpToE').value;
    if (!from_start||!from_end||!to_start||!to_end) return toast('请选择源区间与目标区间的起止日期',true);
    S.copyFromStart=from_start; S.copyFromEnd=from_end; S.copyToStart=to_start; S.copyToEnd=to_end;
    const doCopy = async confirm => API.post('/api/teacher/availability/copy-range',{from_start,from_end,to_start,to_end,confirm});
    try {
      let r = await doCopy(false);
      if (r.need_confirm) {
        const list = r.conflicts.map(c=>`<div class="row"><div class="grow"><h4>${c.date}</h4><div class="meta">原有：${c.blocks.map(b=>`${rollerText(b.start_min)}-${rollerText(b.end_min)}`).join('、')}</div></div></div>`).join('');
        modal({ title:'覆盖确认', danger:true, confirmText:'已截图📷，确认覆盖',
          html:`<div class="warn">以下日期已有单独设定的时间块，本次会被覆盖。请先截图📷留存原设置（仅供自己核对，无需上传）。</div><div class="list">${list}</div>`,
          onConfirm: async () => { try { const r2=await doCopy(true); toast(`已复制 ${r2.changed} 天排期`); renderTeacher(); } catch(e){ toast(e.message,true); throw e; } }
        });
      } else { toast(`已复制 ${r.changed} 天排期`); renderTeacher(); }
    } catch(e){ toast(e.message,true); }
  });
  document.querySelectorAll('[data-appr]').forEach(b=>b.onclick=()=>{
    const act=b.dataset.act;
    modal({title: act==='approve'?'同意预约':'驳回预约', danger:act==='reject', confirmText:act==='approve'?'同意':'确认驳回',
      html: act==='reject'?`<div class="field"><label>驳回理由（必填，家长可见）</label><textarea class="input" id="rr"></textarea></div>`:`<p>同意后课程进入「已确认」，课时占用不变。</p>`,
      onConfirm: async root=>{
        const reason = act==='reject'? root.querySelector('#rr').value : '';
        try { await API.post('/api/booking/approve',{booking_id:+b.dataset.appr,action:act,reason}); toast(act==='approve'?'已同意':'已驳回'); renderTeacher(); }
        catch(e){ toast(e.message,true); throw e; }
      }});
  });
  document.querySelectorAll('[data-cancel]').forEach(b=>b.onclick=()=>modal({title:'取消预约',danger:true,html:`<p>取消后课时立即退回、时段释放。待确认课程老师可自由取消，无需原因。</p>`,onConfirm:async()=>{try{await API.post('/api/booking/cancel',{booking_id:+b.dataset.cancel});toast('已取消');renderTeacher();}catch(e){toast(e.message,true);throw e;}}}));
  document.querySelectorAll('[data-cancel-req]').forEach(b=>b.onclick=()=>modal({title:'申请取消已确认课程',danger:true,confirmText:'提交申请',html:`
    <div class="warn">必须上传「已与家长沟通」的微信截图，未上传则无法提交。提交后由管理员审批。</div>
    <div class="field"><label>微信截图</label><input class="input" type="file" id="evi" accept="image/*"></div>`,
    onConfirm: async root=>{ const ev=await readFileB64(root.querySelector('#evi')); if(!ev){toast('必须上传截图',true);return false;}
      try{await API.post('/api/booking/cancel-request',{booking_id:+b.dataset.cancelReq,evidence:ev});toast('申请已提交，等待管理员审批');renderTeacher();}catch(e){toast(e.message,true);throw e;} }}));
  document.querySelectorAll('[data-done]').forEach(b=>b.onclick=()=>modal({title:'标记已上课',html:`<div class="warn">确认该节课已上？确认后将扣除该学生 1 课时</div>`,onConfirm:async()=>{try{await API.post('/api/booking/mark-done',{booking_id:+b.dataset.done});toast('已标记，课时已扣减');renderTeacher();}catch(e){toast(e.message,true);throw e;}}}));
  document.getElementById('saveNote')?.addEventListener('click',async()=>{
    const ns=document.getElementById('nStu'), nc=document.getElementById('nContent'), nv=document.getElementById('nVisible');
    try{await API.post('/api/teacher/notes',{student_id:+ns.value,content:nc.value,visible:nv.checked});toast('备注已保存');renderTeacher();}catch(e){toast(e.message,true);}
  });
  document.getElementById('noteFilter')?.addEventListener('change',e=>{ S.noteStudent=e.target.value; renderTeacher(); });
  document.getElementById('bookFilterStu')?.addEventListener('change',e=>{ S.bookFilterStu=e.target.value; renderTeacher(); });
  document.querySelectorAll('[data-booktab]').forEach(b=>b.onclick=()=>{ S.bookTab=b.dataset.booktab; renderTeacher(); });
  // 进入「预约」页且停在待确认栏时，把当前待确认标记为已查看（红点数字相应减少）
  if (S.tab==='bookings' && S.bookTab==='pending') {
    API.get('/api/teacher/bookings').then(list=>{
      let changed = false;
      list.filter(b=>b.status==='pending').forEach(b=>{ if(!S.seenBookings[b.id]){ S.seenBookings[b.id]=1; changed=true; } });
      if (changed) renderTeacher();
    }).catch(()=>{});
  }
  if (S.tab==='approvals') bindApprovalSub('teacher');
  if (S.tab==='calendar') bindCalendarEvents('teacher');
  if (S.tab==='user') bindUserEvents('teacher');
}
function parseHHMM(s){ const [h,m]=s.split(':').map(Number); return h*60+m; }

/* ============ 上课日历（三端共用） ============ */
async function renderCalendar(role) {
  const ym = S.calMonth || ymOf(today());
  const [yy, mm] = ym.split('-').map(Number);
  const dayCount = new Date(yy, mm, 0).getDate();
  const first = `${ym}-01`, last = `${ym}-${pad(dayCount)}`;
  const qs = new URLSearchParams({ from: first, to: last });

  let filterHtml = '';
  let avByDate = {}; // 管理员选中老师时：该老师的可预约时段，按日期分组
  if (role === 'parent') {
    qs.set('student_id', S.studentId);
    const child = S.students.find(s => s.id === S.studentId);
    filterHtml = `<div class="hint" style="margin-bottom:10px">当前孩子：<b>${esc(child?.name||'—')}${child?.nickname?`（${esc(child.nickname)}）`:''}</b> · 可在页面顶部切换孩子</div>`;
  } else if (role === 'teacher') {
    const ss = await API.get('/api/teacher/students');
    S.calStudent = S.calStudent || 'all';
    if (S.calStudent !== 'all') qs.set('student_id', S.calStudent);
    filterHtml = `<div class="card" style="padding:14px">
      <div class="field" style="margin-bottom:8px"><label>按学生查看（含改绑前旧课）</label>
        <select class="input" id="calStu"><option value="all">全部学生</option>${ss.map(s=>`<option value="${s.id}" ${S.calStudent==String(s.id)?'selected':''}>${esc(s.name)}${s.nickname?`（${esc(s.nickname)}）`:''}</option>`).join('')}</select></div></div>`;
  } else {
    const ts = await API.get('/api/admin/teachers');
    S.calTeacher = S.calTeacher || 'all';
    S.calStudent = S.calStudent || 'all';
    // 学生下拉与老师联动：选了某老师后只列该老师名下学生（绑定 + 未完成预约挂名）
    const ss = S.calTeacher === 'all'
      ? await API.get('/api/admin/students')
      : await API.get(`/api/admin/teacher-students?teacher_id=${encodeURIComponent(S.calTeacher)}`);
    if (S.calTeacher !== 'all') qs.set('teacher_id', S.calTeacher);
    if (S.calStudent !== 'all') qs.set('student_id', S.calStudent);
    // 选中具体老师时，额外拉取他的可预约时段，叠加到日历上
    if (S.calTeacher !== 'all') {
      const av = await API.get(`/api/admin/availability?teacher_id=${encodeURIComponent(S.calTeacher)}&from=${first}&to=${last}`).catch(()=>[]);
      av.forEach(a => { (avByDate[a.date] = avByDate[a.date] || []).push(a); });
      Object.values(avByDate).forEach(arr=>arr.sort((a,b)=>a.block_index-b.block_index));
    }
    filterHtml = `<div class="card" style="padding:14px"><div class="hint" style="margin-bottom:10px">选中老师后，日历同时显示该老师的<b>已排课程</b>与其提供的<b>可预约时段</b>。</div>
      <div class="field"><label>按老师</label><select class="input" id="calTea"><option value="all">全部老师</option>${ts.filter(t=>t.role==='teacher').map(t=>`<option value="${t.id}" ${S.calTeacher==String(t.id)?'selected':''}>${esc(t.name)}</option>`).join('')}</select></div>
      <div class="field" style="margin-bottom:8px"><label>按学生 ${S.calTeacher!=='all'?'<span class="hint">（仅列该老师名下学生）</span>':''}</label><select class="input" id="calStu"><option value="all">全部学生</option>${ss.map(s=>`<option value="${s.id}" ${S.calStudent==String(s.id)?'selected':''}>${esc(s.name)}${s.nickname?`（${esc(s.nickname)}）`:''}</option>`).join('')}</select></div></div>`;
  }

  const list = await API.get('/api/calendar?' + qs.toString());
  const byDate = {};
  list.forEach(b => { (byDate[b.date] = byDate[b.date] || []).push(b); });
  Object.values(byDate).forEach(arr => arr.sort((a,b)=>a.start_min-b.start_min));

  const head = `<div class="cal-head">
    <button class="btn btn-ghost btn-sm" data-calmonth="-1">‹ 上月</button>
    <b>${monthLabel(ym)}</b>
    <button class="btn btn-ghost btn-sm" data-calmonth="1">下月 ›</button></div>
    <div class="btn-row" style="margin:10px 0 4px">
      <button class="btn ${S.calView==='month'?'btn-primary':'btn-ghost'} btn-sm" data-calview="month">月历</button>
      <button class="btn ${S.calView==='list'?'btn-primary':'btn-ghost'} btn-sm" data-calview="list">${role==='admin'?'大课表':'列表'}</button>
      <button class="btn btn-ghost btn-sm" id="calToday">回到今天</button></div>
    <div class="cal-legend"><span>${CAL_HEART.pending} 待确认</span><span>${CAL_HEART.confirmed} 已确认</span><span>${CAL_HEART.completed} 已上课</span>${role==='admin'&&S.calTeacher!=='all'?'<span><i class="cal-avail-dot"></i>可预约时段</span>':''}</div>`;

  let bodyHtml = '';
  if (S.calView === 'list') {
    const groups = [...new Set([...Object.keys(byDate), ...Object.keys(avByDate)])].sort();
    bodyHtml = groups.length ? groups.map(ds => {
      const avails = avByDate[ds] || [];
      const availList = (role==='admin'&&S.calTeacher!=='all'&&avails.length)
        ? `<div class="list">${avails.map(a=>`<div class="row"><div class="grow"><h4>${rollerText(a.start_min)} – ${rollerText(a.end_min)} <span class="tag">可预约</span></h4></div></div>`).join('')}</div>` : '';
      return `<div class="cal-daygroup">
      <div class="section-title">${ds} 周${weekday(ds)} <span class="tag">${(byDate[ds]||[]).length} 节</span>${avails.length?`<span class="tag">${avails.length} 可约时段</span>`:''}</div>
      <div class="list">${(byDate[ds]||[]).map(b=>calItemHtml(b, role)).join('')}</div>${availList}</div>`;
    }).join('') : '<div class="empty">本月暂无课程</div>';
  } else {
    const startDow = (new Date(yy, mm-1, 1).getDay() + 6) % 7;
    let cells = '';
    for (let i=0;i<startDow;i++) cells += '<div class="cal-cell pad"></div>';
    for (let d=1;d<=dayCount;d++) {
      const ds = `${ym}-${pad(d)}`;
      const items = byDate[ds] || [];
      // 心形：≤4 节逐个显示；>4 节显示三种颜色代表 + 总数角标
      let dots;
      if (items.length <= 4) {
        dots = items.map(b=>`<span class="cal-heart">${CAL_HEART[b.status]}</span>`).join('');
      } else {
        const present = ['pending','confirmed','completed'].filter(st => items.some(b=>b.status===st));
        dots = present.map(st=>`<span class="cal-heart">${CAL_HEART[st]}</span>`).join('')
          + `<span class="cal-count">${items.length}</span>`;
      }
      const avails = avByDate[ds] || [];
      const availMark = avails.length ? `<span class="cal-avail-mark" title="可预约时段 ${avails.length} 块">▤${avails.length}</span>` : '';
      const cls = [ds===S.calSelectedDate?'sel':'', ds===today()?'today':''].filter(Boolean).join(' ');
      cells += `<button class="cal-cell ${cls}" data-caldate="${ds}"><span class="cal-num">${d}</span><span class="cal-dots">${dots}</span>${availMark}</button>`;
    }
    const grid = `<div class="cal-grid-head">${['一','二','三','四','五','六','日'].map(x=>`<div>${x}</div>`).join('')}</div>
      <div class="cal-grid">${cells}</div>`;
    const sel = S.calSelectedDate;
    const dayItems = sel ? (byDate[sel]||[]) : [];
    const dayAvail = sel ? (avByDate[sel]||[]) : [];
    const availHtml = (role==='admin'&&S.calTeacher!=='all'&&sel)
      ? `<div class="section-title">${sel} 可预约时段 <span class="tag">${dayAvail.length} 块</span></div>
         <div class="list">${dayAvail.length?dayAvail.map(a=>`<div class="row"><div class="grow"><h4>${rollerText(a.start_min)} – ${rollerText(a.end_min)}</h4><div class="meta">老师开放的可约时间块</div></div></div>`).join(''):'<div class="empty">当天未设置可预约时段</div>'}</div>`
      : '';
    const detail = sel ? `<div class="section-title">${sel} 周${weekday(sel)} · ${dayItems.length} 节课程</div>
      <div class="list">${dayItems.length?dayItems.map(b=>calItemHtml(b, role)).join(''):'<div class="empty">当天无课</div>'}</div>${availHtml}`
      : '<div class="hint" style="margin-top:14px">点击日期查看当天的课程安排与可预约时段</div>';
    bodyHtml = grid + detail;
  }

  return filterHtml + head + bodyHtml;
}
function calItemHtml(b, role) {
  const who = role==='parent' ? esc(b.teacher_name)+' 老师' : esc(b.student_name)+' · '+esc(b.teacher_name)+' 老师';
  return `<div class="row"><div class="grow"><h4>${pad(Math.floor(b.start_min/60))}:${pad(b.start_min%60)}-${pad(Math.floor(b.end_min/60))}:${pad(b.end_min%60)}
    <span class="cal-badge ${CAL_COLOR[b.status]}">${CAL_NAME[b.status]}</span></h4>
    <div class="meta">${who}</div></div></div>`;
}
function bindCalendarEvents(role) {
  document.querySelectorAll('[data-calmonth]').forEach(b=>b.onclick=()=>{
    S.calMonth = monthShift(S.calMonth||ymOf(today()), +b.dataset.calmonth); S.calSelectedDate=null;
    (role==='parent'?renderParent:role==='teacher'?renderTeacher:renderAdmin)();
  });
  document.querySelectorAll('[data-calview]').forEach(b=>b.onclick=()=>{
    S.calView=b.dataset.calview; (role==='parent'?renderParent:role==='teacher'?renderTeacher:renderAdmin)();
  });
  document.querySelectorAll('[data-caldate]').forEach(b=>b.onclick=()=>{
    S.calSelectedDate = S.calSelectedDate===b.dataset.caldate ? null : b.dataset.caldate;
    (role==='parent'?renderParent:role==='teacher'?renderTeacher:renderAdmin)();
  });
  document.getElementById('calToday')?.addEventListener('click',()=>{
    S.calMonth=ymOf(today()); S.calSelectedDate=today();
    (role==='parent'?renderParent:role==='teacher'?renderTeacher:renderAdmin)();
  });
  document.getElementById('calStu')?.addEventListener('change',e=>{
    S.calStudent=e.target.value; (role==='teacher'?renderTeacher:renderAdmin)();
  });
  document.getElementById('calTea')?.addEventListener('change',e=>{
    S.calTeacher=e.target.value; S.calStudent='all'; S.calSelectedDate=null; renderAdmin();
  });
}

/* ============ 管理员端 ============ */
async function renderAdmin() {
  let approvalCount = 0;
  try { approvalCount = (await API.get('/api/admin/approvals')).length; } catch {}
  S.unread = approvalCount; // 管理员铃铛 = 待处理审批数，与审批 tab 完全一致
  const approvalTab = {k:'approvals', ic:'✓', n:'审批', badge:approvalCount};
  const tabs = [ {k:'alerts',ic:'!',n:'提醒'}, {k:'credits',ic:'▦',n:'课时'}, {k:'bookings',ic:'▤',n:'预约'}, approvalTab, {k:'calendar',ic:'▦',n:'日历'}, {k:'accounts',ic:'♙',n:'账号'}, {k:'logs',ic:'▧',n:'日志'} ];
  let content='';
  if (S.tab==='alerts') content = await adminAlerts();
  else if (S.tab==='credits') content = await adminCredits();
  else if (S.tab==='bookings') content = await adminBookings();
  else if (S.tab==='approvals') content = await adminApprovals();
  else if (S.tab==='calendar') content = await renderCalendar('admin');
  else if (S.tab==='accounts') content = await adminAccounts();
  else if (S.tab==='logs') content = await adminLogs();
  shell('管理员后台', '', content, tabs, S.tab);
  bindAdminEvents();
  if (S.tab==='alerts') checkAlertsPopup();
}
async function adminAlerts() {
  const [alerts, crs, rrs] = await Promise.all([API.get('/api/admin/alerts'), API.get('/api/cancel-requests'), API.get('/api/admin/reschedule-requests')]);
  return `<div class="card"><h4 style="margin:0 0 8px;font-weight:500">超时升级提醒</h4>
    <div class="hint">距上课 24 小时仍未审核 → 标红常驻直到处理完；驳回 / 取消 / 改期视为处理完毕。</div></div>
    <div class="section-title">待处理升级 <span class="tag red">${alerts.filter(a=>a.active).length}</span></div>
    <div class="list">${alerts.filter(a=>a.active).map(a=>`<div class="row flag-red"><div class="grow"><h4>${esc(a.student_name)} · ${esc(a.teacher_name)}</h4>
      <div class="meta">${a.date} ${a.time_label} · 距上课不足 24 小时</div><div class="actions"><button class="btn btn-primary btn-sm" data-goto="bookings">前往处理</button></div></div></div>`).join('')||'<div class="empty">无超时预约</div>'}</div>
    <div class="section-title">老师取消申请 <span class="tag pending">${crs.length}</span></div>
    <div class="section-title">代排课改期申请 <span class="tag pending">${rrs.length}</span></div>`;
}
async function adminCredits() {
  const [credits, students, teachers] = await Promise.all([API.get('/api/admin/credits'), API.get('/api/admin/students'), API.get('/api/admin/teachers')]);
  return `<div class="card"><h4 style="margin:0 0 10px;font-weight:500">课时充值 / 调整</h4>
    <div class="field"><label>学生</label><select class="input" id="cStu">${students.map(s=>`<option value="${s.id}">${esc(s.name)}${s.nickname?`（${esc(s.nickname)}）`:''}</option>`).join('')}</select></div>
    <div class="field"><label>归属老师（充值必须选择）</label><select class="input" id="cTea">${teachers.filter(t=>t.role==='teacher').map(t=>`<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select></div>
    <div class="field"><label>课时数（可为负值用于修正）</label><input class="input" id="cAmt" inputmode="numeric" placeholder="如 10 或 -2"></div>
    <div class="field"><label>备注</label><input class="input" id="cNote"></div>
    <button class="btn btn-primary btn-block" id="doRecharge">确认充值 / 调整</button>
    <div class="divider"></div>
    <h4 style="font-weight:500;margin:0 0 10px">转移未预约课时（A → B）</h4>
    <div class="field"><label>学生</label><select class="input" id="tStu">${students.map(s=>`<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select></div>
    <div class="field"><label>从老师 / 转到老师</label><div class="btn-row"><select class="input" id="tFrom" style="width:46%">${teachers.filter(t=>t.role==='teacher').map(t=>`<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select><select class="input" id="tTo" style="width:46%">${teachers.filter(t=>t.role==='teacher').map(t=>`<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select></div></div>
    <div class="field"><label>节数</label><input class="input" id="tAmt" inputmode="numeric"></div>
    <button class="btn btn-ghost btn-block" id="doTransfer">确认转移</button>
    <div class="divider"></div>
    <h4 style="font-weight:500;margin:0 0 10px">补录已上课（历史课直接完成）</h4>
    <div class="hint" style="margin-bottom:10px">用于线下已完成但系统未记录的课。提交后生成一条「已上课」预约并抵扣 1 课时，须上传聊天记录截图或上课照片留存证据；不校验时间冲突。</div>
    <div class="field"><label>学生</label><select class="input" id="mStu">${students.map(s=>`<option value="${s.id}">${esc(s.name)}${s.nickname?`（${esc(s.nickname)}）`:''}</option>`).join('')}</select></div>
    <div class="field"><label>上课老师</label><select class="input" id="mTea">${teachers.filter(t=>t.role==='teacher').map(t=>`<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select></div>
    <div class="field"><label>上课日期</label><input class="input" id="mDate" type="date" value="${today()}"></div>
    <div class="field"><label>开始时间（15 分钟刻度）</label>${rollerHtml('mStart', 540)}</div>
    <div class="field"><label>抵扣课时归属老师</label><select class="input" id="mCreditTea"><option value="">同上课老师</option>${teachers.filter(t=>t.role==='teacher').map(t=>`<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select><div class="hint" style="margin-top:4px">不足时可选其他老师课时抵扣</div></div>
    <label style="display:flex;align-items:center;gap:8px;font-size:13px;margin:6px 0"><input type="checkbox" id="mNeg"> 课时不足时允许记为负数（-1）</label>
    <div class="field"><label>证据（聊天记录截图 / 上课照片，必传）</label><input class="input" type="file" id="mEvi" accept="image/*"></div>
    <div class="field"><label>备注（选填）</label><input class="input" id="mNote" placeholder="如：12月补录的线下课"></div>
    <button class="btn btn-primary btn-block" id="doMakeup">确认补录已上课</button>
  </div>
  <div class="section-title">课时台账（按学生-老师）</div><div class="list">${credits.map(c=>`<div class="row"><div class="grow"><h4>${esc(c.student_name)} · ${esc(c.teacher_name)}</h4>
    <div class="meta">总 ${c.total} · 已预约 ${c.reserved} · 已上 ${c.attended} · 剩余 ${c.remaining}</div></div></div>`).join('')||'<div class="empty">暂无数据</div>'}</div>`;
}
async function adminBookings() {
  const [list, students, teachers, credits] = await Promise.all([API.get('/api/admin/bookings'), API.get('/api/admin/students'), API.get('/api/admin/teachers'), API.get('/api/admin/credits')]);
  S.adminTeachers = teachers.filter(t=>t.role==='teacher');
  S.adminCredits = credits;
  const optsT = S.adminTeachers;
  const batchRemain = (sid, tid) => {
    const c = credits.find(x=>x.student_id===+sid && x.teacher_id===+tid);
    return c ? Math.max(0, Number(c.total) - Number(c.attended) - Number(c.reserved)) : 0;
  };
  const weekDates = Array.from({length:35},(_,i)=>dateAfter(i));
  const filtered = list.filter(b =>
    (S.bookStu==='all' || String(b.student_id)===String(S.bookStu)) &&
    (S.bookTea==='all' || String(b.teacher_id)===String(S.bookTea)) &&
    (S.bookStatus==='all' || b.status===S.bookStatus));
  return `<div class="card"><h4 style="margin:0 0 4px;font-weight:500">批量代排课（直接已确认）</h4>
    <div class="hint" style="margin-bottom:12px">先选学生、任课老师与课时归属老师，再选开始时间，最后在日期表多选日期；每个日期在同一时间各生成一节。任一日期冲突则整批取消。</div>
    <div class="field"><label>学生</label><select class="input" id="bStu">${students.map(s=>`<option value="${s.id}">${esc(s.name)}${s.nickname?`（${esc(s.nickname)}）`:''}</option>`).join('')}</select></div>
    <div class="field"><label>任课老师 / 课时归属老师</label><div class="btn-row"><select class="input" id="bTea" style="width:46%">${optsT.map(t=>`<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select><select class="input" id="bCredit" style="width:46%">${optsT.map(t=>`<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select></div></div>
    <div class="hint" id="bCreditHint" style="margin:-4px 0 12px"></div>
    <div class="field"><label>开始时间（15 分钟刻度滚轴，45 分钟一节）</label>${rollerHtml('bStart', S.batchStart)}</div>
    <div class="field"><label>选择日期 <span class="hint">可多选，未来 35 天 · 已选 ${S.batchDates.length} 天</span></label>
      <div class="week" style="flex-wrap:wrap">${weekDates.map(d=>`<button class="day ${S.batchDates.includes(d)?'active':''}" data-bdate="${d}"><div class="w">${d.slice(5)}</div><div class="w">周${weekday(d)}</div></button>`).join('')}</div></div>
    <div class="hint" style="margin-bottom:10px">已选：${S.batchDates.length?S.batchDates.map(d=>`<span class="chip active" style="padding:2px 8px;margin:2px" data-bremove="${d}">${d.slice(5)} ×</span>`).join(''):'（未选择）'}</div>
    <div class="btn-row"><button class="btn btn-primary" id="doBatchBook">批量生成（${S.batchDates.length} 节）</button><button class="btn btn-ghost" id="clearBatch">清空日期</button></div></div>
    <div class="section-title">全部预约 <span class="hint">红色 = 超时未审</span></div>
    <div class="card" style="padding:12px;margin-bottom:10px"><div class="btn-row" style="margin:0">
      <select class="input" id="fStu" style="width:32%"><option value="all">全部学生</option>${students.map(s=>`<option value="${s.id}" ${String(S.bookStu)===String(s.id)?'selected':''}>${esc(s.name)}${s.nickname?`（${esc(s.nickname)}）`:''}</option>`).join('')}</select>
      <select class="input" id="fTea" style="width:32%"><option value="all">全部老师</option>${optsT.map(t=>`<option value="${t.id}" ${String(S.bookTea)===String(t.id)?'selected':''}>${esc(t.name)}</option>`).join('')}</select>
      <select class="input" id="fStatus" style="width:32%"><option value="all">全部状态</option>${Object.entries(TAGS).map(([k,v])=>`<option value="${k}" ${S.bookStatus===k?'selected':''}>${v}</option>`).join('')}</select>
    </div>${S.bookStu!=='all'||S.bookTea!=='all'||S.bookStatus!=='all'?`<div class="hint" style="margin-top:8px">已筛选 ${filtered.length} 条 <button class="btn btn-ghost btn-sm" id="clearFilter">清除</button></div>`:''}</div>
    <div class="list">${filtered.map(b=>`<div class="row ${b.hours_left<=24&&b.status==='pending'?'flag-red':''}"><div class="grow">
      <h4>${b.date} ${b.time_label} ${tag(b.status)} ${b.hours_left<=24&&b.status==='pending'?'<span class="tag red">超时</span>':''}</h4>
      <div class="meta">${esc(b.student_name)} · ${esc(b.teacher_name)} ${b.is_admin_booked?'· 代排':''} · 操作人 ${esc(b.operator_name)}</div>
      <div class="actions">
        ${b.status==='pending'?`<button class="btn btn-primary btn-sm" data-appr="${b.id}" data-act="approve">同意</button><button class="btn btn-danger btn-sm" data-appr="${b.id}" data-act="reject">驳回</button>`:''}
        <button class="btn btn-ghost btn-sm" data-edit="${b.id}">改期/改老师</button>
        <button class="btn btn-danger btn-sm" data-cancel="${b.id}">取消</button>
        <button class="btn btn-ghost btn-sm" data-timeline="${b.id}">时间轴</button>
        ${b.evidence_path?`<button class="btn btn-ghost btn-sm" data-makevidence="${b.id}">📷 证据</button>`:''}
      </div></div></div>`).join('')}</div>`;
}
async function adminApprovals() {
  if (S.approvalSub === 'handled') {
    const [handled, students, teachers] = await Promise.all([
      API.get('/api/requests/handled'), API.get('/api/admin/students'), API.get('/api/admin/teachers')]);
    const filtered = handled.filter(x =>
      (S.handledStudent==='all' || String(x.student_id)===String(S.handledStudent)) &&
      (S.handledTeacher==='all' || String(x.teacher_id)===String(S.handledTeacher)));
    const optsT = teachers.filter(t=>t.role==='teacher');
    return `<div class="filter-chips" style="margin-bottom:14px"><button class="chip" data-appsub="pending">待处理</button><button class="chip active" data-appsub="handled">已处理</button></div>
      <div class="card" style="padding:14px"><div class="btn-row" style="margin:0">
        <select class="input" id="handledStu" style="width:48%"><option value="all">全部学生</option>${students.map(s=>`<option value="${s.id}" ${String(S.handledStudent)===String(s.id)?'selected':''}>${esc(s.name)}${s.nickname?`（${esc(s.nickname)}）`:''}</option>`).join('')}</select>
        <select class="input" id="handledTea" style="width:48%"><option value="all">全部老师</option>${optsT.map(t=>`<option value="${t.id}" ${String(S.handledTeacher)===String(t.id)?'selected':''}>${esc(t.name)}</option>`).join('')}</select>
      </div></div>
      <div class="section-title">已处理记录 <span class="tag">${filtered.length}</span></div>
      <div class="list">${filtered.length?filtered.map(x=>fmtRequestRow(x,true)).join(''):'<div class="empty">暂无已处理记录</div>'}</div>`;
  }
  const [list, teachers] = await Promise.all([API.get('/api/admin/approvals'), API.get('/api/admin/teachers')]);
  const optsT = teachers.filter(t=>t.role==='teacher');
  // 红点 = 该老师名下待处理申请数；逐条处理完（申请离开待处理列表）才减少，为 0 时消失
  const unreadOf = tid => list.filter(a=>(tid==='all'||a.teacher_id===+tid)).length;
  const totalUnread = unreadOf('all');
  const dot = n => n>0?'<span class="dot-red"></span>':'';
  let rows = list.filter(a => S.approvalTeacher==='all' || a.teacher_id===+S.approvalTeacher);
  if (S.approvalSort==='time') rows = [...rows].sort((a,b)=>String(a.date+a.start_min).localeCompare(String(b.date+b.start_min)));
  else rows = [...rows].sort((a,b)=>String(a.created_at).localeCompare(String(b.created_at)));
  const filterBar = `<div class="filter-chips" style="margin-bottom:14px"><button class="chip active" data-appsub="pending">待处理</button><button class="chip" data-appsub="handled">已处理</button></div>
    <div class="card" style="padding:14px">
    <div class="field" style="margin-bottom:10px"><label>排序</label><select class="input" id="apSort">
      <option value="created" ${S.approvalSort==='created'?'selected':''}>按提交时间（最早在前）</option>
      <option value="time" ${S.approvalSort==='time'?'selected':''}>按上课时间（最早在前）</option></select></div>
    <div class="field" style="margin:0"><label>查看老师名下申请</label>
      <div class="filter-chips"><button class="chip ${S.approvalTeacher==='all'?'active':''}" data-aptea="all">全部 ${dot(totalUnread)}</button>
      ${optsT.map(t=>`<button class="chip ${S.approvalTeacher==String(t.id)?'active':''}" data-aptea="${t.id}">${esc(t.name)} ${dot(unreadOf(t.id))}</button>`).join('')}</div></div></div>`;
  const listHtml = rows.map(a=>{
    const detail = a.type==='cancel'
      ? `${a.date} ${pad(Math.floor(a.start_min/60))}:${pad(a.start_min%60)} · ${a.applicant==='parent'?'家长':'老师'}申请 · ${a.created_at.slice(0,16)}`
      : `原 ${a.date} ${pad(Math.floor(a.start_min/60))}:${pad(a.start_min%60)} → 申请 ${a.requested_date} ${pad(Math.floor(a.requested_start/60))}:${pad(a.requested_start%60)}`;
    const acts = a.type==='cancel'
      ? `${a.applicant==='teacher'?`<button class="btn btn-ghost btn-sm" data-evidence="${a.id}">查看截图</button>`:''}<button class="btn btn-primary btn-sm" data-cr="${a.id}" data-ok="1">通过并取消</button><button class="btn btn-danger btn-sm" data-cr="${a.id}" data-ok="0">不通过</button>`
      : `<button class="btn btn-primary btn-sm" data-rr="${a.id}" data-ok="1">批准</button><button class="btn btn-danger btn-sm" data-rr="${a.id}" data-ok="0">驳回</button>`;
    return `<div class="row" data-approval="${a.type}:${a.id}"><div class="grow">
      <h4>${esc(a.student_name)}${a.nickname?`（${esc(a.nickname)}）`:''} · ${esc(a.teacher_name)} <span class="tag ${a.type==='cancel'?'cancelled':'pending'}">${a.type==='cancel'?'取消申请':'改期申请'}</span></h4>
      <div class="meta">${detail}${a.reason?' · '+esc(a.reason):''}</div><div class="actions">${acts}</div></div></div>`;
  }).join('');
  return filterBar + `<div class="section-title">待处理审批 <span class="tag pending">${rows.length}</span></div>
    <div class="list">${listHtml||'<div class="empty">暂无申请</div>'}</div>`;
}
async function adminAccounts() {
  const [teachers, students, apps] = await Promise.all([API.get('/api/admin/teachers'), API.get('/api/admin/students'), API.get('/api/admin/register-applications')]);
  const pendingApps = apps.filter(a=>!a.opened);
  return `<div class="card"><h4 style="margin:0 0 4px;font-weight:500">家长注册申请 <span class="tag ${pendingApps.length?'pending':''}">${pendingApps.length} 待开通</span></h4>
    <div class="hint" style="margin-bottom:10px">家长在登录页提交的申请。开通后生成家长账号（初始密码 123456）并建好孩子档案，家长登录后可在「用户」页补全资料。</div>
    <div class="list">${apps.map(a=>`<div class="row"><div class="grow"><h4>${esc(a.detail?.name||'学生')}${a.detail?.nickname?`（${esc(a.detail.nickname)}）`:''} · ${esc(a.detail?.relation||'')}</h4>
      <div class="meta">手机号 ${esc(a.detail?.phone||'')} · 报名老师 ${esc((teachers.find(t=>String(t.id)===String(a.detail?.teacher_id))||{}).name||'—')} · ${a.created_at.slice(0,16).replace('T',' ')}</div>
      <div class="actions">${a.opened?'<span class="tag confirmed">已开通</span>':`<button class="btn btn-primary btn-sm" data-openapp="${a.id}">开通账号</button>`}</div></div></div>`).join('')||'<div class="empty">暂无注册申请</div>'}</div></div>
  <div class="card"><h4 style="margin:0 0 10px;font-weight:500">创建账号</h4>
    <div class="field"><label>角色</label><select class="input" id="aRole"><option value="teacher">老师</option><option value="admin">管理员</option><option value="parent">家长</option></select></div>
    <div class="field"><label>姓名（老师/管理员填写）</label><input class="input" id="aName" placeholder="老师或管理员姓名"></div>
    <div class="field" id="childNameField" style="display:none"><label>孩子姓名（家长必填）</label><input class="input" id="aChild" placeholder="开通后家长可再添加至多 3 个孩子"></div>
    <div class="field"><label>手机号（登录账号）</label><input class="input" id="aPhone"></div>
    <div class="field"><label>初始密码</label><input class="input" id="aPw" value="123456"></div>
    <button class="btn btn-primary btn-block" id="createAcc">创建账号</button></div>
    <div class="section-title">老师 / 管理员</div><div class="list">${teachers.map(t=>`<div class="row"><div class="grow"><h4>${esc(t.name)} ${t.is_admin?'<span class="tag confirmed">管理员</span>':''}</h4>
      <div class="meta">${t.phone} · ${t.status}</div><div class="actions">
      <button class="btn btn-ghost btn-sm" data-editphone="${t.id}" data-oldphone="${esc(t.phone)}">改手机号</button>
      <button class="btn btn-ghost btn-sm" data-toggleadmin="${t.id}">${t.is_admin?'收回管理员':'授予管理员'}</button>
      <button class="btn btn-ghost btn-sm" data-viewpw="${t.id}">查看密码</button>
      <button class="btn btn-ghost btn-sm" data-resetpw="${t.id}">重置密码</button></div></div></div>`).join('')}</div>
    <div class="section-title">学生绑定 / 停用 / 改手机号</div><div class="list">${students.map(s=>`<div class="row"><div class="grow"><h4>${esc(s.name)}${s.nickname?`（${esc(s.nickname)}）`:''}</h4>
      <div class="meta">家长 ${s.parent_phone} · 当前老师 ${esc(s.teacher_name||'—')} · ${s.status}</div>
      <div class="actions"><button class="btn btn-ghost btn-sm" data-bind="${s.id}">改绑老师</button>
      <button class="btn btn-ghost btn-sm" data-editphone="${s.id}" data-oldphone="${esc(s.parent_phone)}" data-isparent="1">改手机号</button>
      <button class="btn btn-danger btn-sm" data-disable="${s.parent_phone}">停用账号</button></div></div></div>`).join('')}</div>`;
}
async function adminLogs() {
  return `<div class="card"><div class="field" style="margin:0"><label>日志类型</label><select class="input" id="logType">
    <option value="booking">预约状态流水</option><option value="credit">课时流水</option><option value="audit">操作审计</option></select></div>
    <button class="btn btn-ghost btn-block" id="loadLogs" style="margin-top:10px">查询日志</button></div>
    <div id="logList" class="list"></div>`;
}
async function loadLogs() {
  const type = document.getElementById('logType').value;
  const rows = await API.get('/api/admin/logs?type='+type);
  document.getElementById('logList').innerHTML = rows.map(r => `<div class="row"><div class="grow"><h4>${esc(r.action||((r.from_status||'')+' → '+(r.to_status||'')))}</h4>
    <div class="meta" style="white-space:normal">${esc(JSON.stringify(r))}</div></div></div>`).join('') || '<div class="empty">暂无日志</div>';
}
let alertShownThisSession = false;
async function checkAlertsPopup() {
  if (alertShownThisSession) return;
  const alerts = await API.get('/api/admin/alerts');
  const pending = alerts.filter(a=>a.active && !a.shown);
  if (!pending.length) return;
  alertShownThisSession = true;
  const a = pending[0];
  modal({ title:'⚠ 超时升级提醒', danger:true, confirmText:'知道了', html:`<div class="warn">${esc(a.student_name)} · ${esc(a.teacher_name)} 的预约 ${a.date} ${a.time_label} 距上课不足 24 小时仍未审核，请尽快处理。</div>`, onConfirm: async()=>{ try{await API.post('/api/admin/alert/seen',{booking_id:a.booking_id});}catch{} } });
}
setInterval(async () => { if (S.user?.is_admin && S.tab==='alerts') await checkAlertsPopup(); }, 15000);

function bindAdminEvents() {
  // 显式取元素：非当前 tab 时这些元素不存在，严格模式下隐式全局会抛 ReferenceError 中断整个绑定
  const $ = id => document.getElementById(id);
  const cStu=$('cStu'), cTea=$('cTea'), cAmt=$('cAmt'), cNote=$('cNote');
  const tStu=$('tStu'), tFrom=$('tFrom'), tTo=$('tTo'), tAmt=$('tAmt');
  const mStu=$('mStu'), mTea=$('mTea'), mDate=$('mDate'), mEvi=$('mEvi'), mCreditTea=$('mCreditTea'), mNeg=$('mNeg'), mNote=$('mNote');
  const bStu=$('bStu'), bTea=$('bTea'), bCredit=$('bCredit');
  const aRole=$('aRole'), aName=$('aName'), aChild=$('aChild'), aPhone=$('aPhone'), aPw=$('aPw');
  document.querySelectorAll('[data-goto]').forEach(b=>b.onclick=()=>{S.tab=b.dataset.goto;renderAdmin();});
  document.getElementById('doRecharge')?.addEventListener('click',async()=>{
    try{await API.post('/api/admin/recharge',{student_id:+cStu.value,teacher_id:+cTea.value,amount:+cAmt.value,note:cNote.value});toast('已充值/调整');renderAdmin();}catch(e){toast(e.message,true);}
  });
  document.getElementById('doTransfer')?.addEventListener('click',async()=>{
    try{await API.post('/api/admin/transfer-credit',{student_id:+tStu.value,from_teacher:+tFrom.value,to_teacher:+tTo.value,amount:+tAmt.value});toast('已转移课时');renderAdmin();}catch(e){toast(e.message,true);}
  });
  document.getElementById('doMakeup')?.addEventListener('click',async()=>{
    const ev = await readFileB64(document.getElementById('mEvi'));
    if(!ev){ toast('必须上传聊天记录截图或上课照片作为证据',true); return; }
    const start = readRoller(document,'mStart');
    modal({ title:'确认补录已上课', danger:true, html:`<div class="warn">将生成一条「已上课」记录并抵扣 1 课时，证据随记录留存，家长将收到通知。请确认信息无误。</div>`, onConfirm: async ()=>{
      try{
        await API.post('/api/admin/makeup-completed',{ student_id:+mStu.value, teacher_id:+mTea.value,
          date:mDate.value, start_min:start, credit_teacher_id:mCreditTea.value?+mCreditTea.value:undefined,
          allow_negative:mNeg.checked, reason:mNote.value, evidence:ev });
        toast('补录成功，课时已抵扣'); renderAdmin();
      }catch(e){ toast(e.message,true); throw e; }
    }});
  });
  const captureBatchStart = () => { try { S.batchStart = readRoller(document,'bStart'); } catch {} };
  const updateBatchCreditHint = () => {
    const hint = document.getElementById('bCreditHint');
    if (!hint || !bStu || !bCredit) return;
    const c = (S.adminCredits||[]).find(x=>x.student_id===+bStu.value && x.teacher_id===+bCredit.value);
    if (!c) { hint.innerHTML = '该学生在此老师名下暂无课时台账，代排将被拒绝。'; return; }
    const maxBook = Math.max(0, +c.total - +c.attended), used = +c.reserved, can = Math.max(0, maxBook - used);
    hint.innerHTML = `总 ${c.total} 节 · 已上 ${c.attended} 节 → 最多可约 <b>${maxBook}</b> 节，已占用 ${used} 节，<b>还可排 ${can} 节</b>。`;
  };
  updateBatchCreditHint();
  bStu?.addEventListener('change', updateBatchCreditHint);
  bCredit?.addEventListener('change', updateBatchCreditHint);
  // 说明：bStu/bCredit 已在函数顶部以 const 显式声明，非预约 tab 时为 null，?. 访问安全
  document.querySelectorAll('[data-bdate]').forEach(b=>b.onclick=()=>{
    captureBatchStart();
    const d=b.dataset.bdate;
    S.batchDates = S.batchDates.includes(d) ? S.batchDates.filter(x=>x!==d) : [...S.batchDates, d].sort();
    renderAdmin();
  });
  document.querySelectorAll('[data-bremove]').forEach(b=>b.onclick=()=>{ captureBatchStart(); S.batchDates=S.batchDates.filter(x=>x!==b.dataset.bremove); renderAdmin(); });
  document.getElementById('clearBatch')?.addEventListener('click',()=>{ captureBatchStart(); S.batchDates=[]; renderAdmin(); });
  document.getElementById('doBatchBook')?.addEventListener('click',async()=>{
    if (!S.batchDates.length) return toast('请先选择至少一个日期',true);
    const start = readRoller(document,'bStart');
    const c = (S.adminCredits||[]).find(x=>x.student_id===+bStu.value && x.teacher_id===+bCredit.value);
    const canBook = c ? Math.max(0, +c.total - +c.attended - +c.reserved) : 0;
    if (S.batchDates.length > canBook)
      return toast(`该学生在此老师名下最多还能排 ${canBook} 节（总 ${c?.total||0} − 已上 ${c?.attended||0} − 已占用 ${c?.reserved||0}），本次选了 ${S.batchDates.length} 节`, true);
    modal({title:'确认批量代排课',html:`<p>为 <b>${esc(bStu.options[bStu.selectedIndex].text)}</b> 在 ${S.batchDates.length} 个日期的 ${rollerText(start)} 各排一节课，直接确认为「已确认」并各锁定 1 课时。任一冲突整批取消。</p>`,onConfirm:async()=>{
      try{const r=await API.post('/api/admin/book-batch',{student_id:+bStu.value,teacher_id:+bTea.value,credit_teacher_id:+bCredit.value,dates:S.batchDates,start_min:start});S.batchDates=[];toast(`已生成 ${r.count} 节课`);renderAdmin();}
      catch(e){toast(e.message,true);throw e;}
    }});
  });
  document.getElementById('fStu')?.addEventListener('change',e=>{ captureBatchStart(); S.bookStu=e.target.value; renderAdmin(); });
  document.getElementById('fTea')?.addEventListener('change',e=>{ captureBatchStart(); S.bookTea=e.target.value; renderAdmin(); });
  document.getElementById('fStatus')?.addEventListener('change',e=>{ captureBatchStart(); S.bookStatus=e.target.value; renderAdmin(); });
  document.getElementById('clearFilter')?.addEventListener('click',()=>{ captureBatchStart(); S.bookStu='all'; S.bookTea='all'; S.bookStatus='all'; renderAdmin(); });
  if (S.tab==='approvals') bindApprovalSub('admin');
  document.getElementById('handledStu')?.addEventListener('change',e=>{ S.handledStudent=e.target.value; renderAdmin(); });
  document.getElementById('handledTea')?.addEventListener('change',e=>{ S.handledTeacher=e.target.value; renderAdmin(); });
  document.getElementById('apSort')?.addEventListener('change',e=>{ S.approvalSort=e.target.value; renderAdmin(); });
  document.querySelectorAll('[data-aptea]').forEach(b=>b.onclick=()=>{ S.approvalTeacher=b.dataset.aptea; renderAdmin(); });
  document.querySelectorAll('[data-appr]').forEach(b=>b.onclick=()=>{
    modal({title:b.dataset.act==='approve'?'同意预约':'驳回预约',danger:b.dataset.act==='reject',html:b.dataset.act==='reject'?`<div class="field"><label>驳回理由（必填，家长可见）</label><textarea class="input" id="rr"></textarea></div>`:'<p>同意后进入已确认。</p>',onConfirm:async root=>{
      try{await API.post('/api/booking/approve',{booking_id:+b.dataset.appr,action:b.dataset.act,reason:root.querySelector('#rr')?.value||''});toast('处理完成');renderAdmin();}catch(e){toast(e.message,true);throw e;}
    }});
  });
  document.querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>{
    const editTeaOpts = (S.adminTeachers||[]).map(t=>`<option value="${t.id}">${esc(t.name)}</option>`).join('');
    modal({title:'改期 / 变更任课老师',html:`<div class="field"><label>新日期</label><input class="input" type="date" id="ed" value="${today()}"></div>
      <div class="field"><label>新时间（15 分钟刻度滚轴）</label>${rollerHtml('et', 930)}</div>
      <div class="field"><label>新任课老师（不选则不变）</label><select class="input" id="eT"><option value="">保持不变</option>${editTeaOpts}</select></div>`,onConfirm:async root=>{
      const start=readRoller(root,'et');
      try{await API.post('/api/admin/edit-booking',{booking_id:+b.dataset.edit,date:root.querySelector('#ed').value,start_min:start,teacher_id:root.querySelector('#eT').value?+root.querySelector('#eT').value:undefined});toast('已调整');renderAdmin();}catch(e){toast(e.message,true);throw e;}
    }});
  });
  document.querySelectorAll('[data-cancel]').forEach(b=>b.onclick=()=>modal({title:'取消预约',danger:true,html:'<p>取消后课时按状态退回或返还，时隙立即释放。此操作记入日志。</p>',onConfirm:async()=>{try{await API.post('/api/booking/cancel',{booking_id:+b.dataset.cancel});toast('已取消');renderAdmin();}catch(e){toast(e.message,true);throw e;}}}));
  document.querySelectorAll('[data-timeline]').forEach(b=>b.onclick=async()=>{
    const logs=await API.get('/api/admin/logs/booking?id='+b.dataset.timeline);
    modal({title:'预约生命周期时间轴',hideButtons:true,html:`<div class="list">${logs.map(l=>`<div class="row"><div class="grow"><h4>${esc(l.from_status)} → ${esc(l.to_status)}</h4><div class="meta">${l.created_at} · ${esc(l.operator_role)} · ${esc(l.reason||'')}</div></div></div>`).join('')}</div>`,onOpen:r=>{r.querySelector('.modal').insertAdjacentHTML('beforeend','<div class="btn-row"><button class="btn btn-primary" id="k">关闭</button></div>');r.querySelector('#k').onclick=closeModal;}});
  });
  document.querySelectorAll('[data-evidence]').forEach(b=>b.onclick=()=>openEvidence(b.dataset.evidence));
  document.querySelectorAll('[data-makevidence]').forEach(b=>b.onclick=()=>modal({ title:'补录上课证据', hideButtons:true,
    html:`<div class="hint" style="margin-bottom:8px">管理员补录已上课时上传的聊天记录截图 / 上课照片</div>
      <img src="/api/makeup/evidence?id=${b.dataset.makevidence}" alt="上课证据" style="max-width:100%;border:0.5px solid var(--line);border-radius:8px;display:block">
      <div class="btn-row" style="margin-top:12px"><button class="btn btn-primary" id="mkClose">关闭</button></div>`,
    onOpen:r=>{ r.querySelector('#mkClose').onclick=closeModal; } }));
  document.querySelectorAll('[data-cr]').forEach(b=>b.onclick=async()=>modal({title:b.dataset.ok==='1'?'批准取消':'不通过申请',danger:b.dataset.ok==='0',onConfirm:async()=>{try{await API.post('/api/cancel-request/review',{request_id:+b.dataset.cr,approve:b.dataset.ok==='1'});toast('已处理');renderAdmin();}catch(e){toast(e.message,true);throw e;}}}));
  document.querySelectorAll('[data-rr]').forEach(b=>b.onclick=()=>modal({title:b.dataset.ok==='1'?'批准改期':'驳回改期',danger:b.dataset.ok==='0',html:b.dataset.ok==='0'?`<div class="field"><label>驳回原因</label><input class="input" id="rj" value="该时段已有安排，请重新申请"></div>`:'',onConfirm:async root=>{try{await API.post('/api/admin/reschedule/review',{request_id:+b.dataset.rr,approve:b.dataset.ok==='1',reason:root.querySelector('#rj')?.value});toast('已处理');renderAdmin();}catch(e){toast(e.message,true);throw e;}}}));
  document.getElementById('aRole')?.addEventListener('change',e=>{
    const f=document.getElementById('childNameField'); if(f) f.style.display = e.target.value==='parent'?'block':'none';
  });
  document.getElementById('createAcc')?.addEventListener('click',async()=>{
    const role=aRole.value;
    try{const r=await API.post('/api/admin/account/create',{name:aName.value,child_name:aChild.value,phone:aPhone.value.trim(),role,password:aPw.value});modal({title:'账号已创建',html:`<p>初始密码：<b>${esc(r.password)}</b></p><div class="hint" style="margin-top:8px">${role==='parent'?'家长登录后可在「用户」页补全孩子姓名/小名并再添加至多 3 个孩子。':'请告知登录人及时修改初始密码。'}</div>`,hideButtons:true,onOpen:x=>{x.querySelector('.modal').insertAdjacentHTML('beforeend','<div class="btn-row"><button class="btn btn-primary" id="k">完成</button></div>');x.querySelector('#k').onclick=()=>{closeModal();renderAdmin();};}});}catch(e){toast(e.message,true);}
  });
  document.querySelectorAll('[data-openapp]').forEach(b=>b.onclick=()=>modal({title:'开通家长账号',danger:false,html:'<p>开通后生成家长账号（手机号登录、初始密码 123456），并建好孩子档案与报名老师绑定。开通后请告知家长及时改密码。</p>',onConfirm:async()=>{try{const r=await API.post('/api/admin/register/approve',{audit_id:+b.dataset.openapp});toast('账号已开通，初始密码 '+r.password);renderAdmin();}catch(e){toast(e.message,true);throw e;}}}));
  document.querySelectorAll('[data-editphone]').forEach(b=>b.onclick=()=>modal({title:'修改登录手机号',html:`<div class="warn">${b.dataset.isparent?'修改家长手机号会同步更新其名下所有孩子的家长手机号（登录账号随之变更）。':'该手机号是登录账号，修改后请用新手机号登录。'}</div><div class="field" style="margin-top:10px"><label>新手机号</label><input class="input" id="np2" value="${esc(b.dataset.oldphone)}" inputmode="numeric"></div>`,onConfirm:async root=>{try{const payload=b.dataset.isparent?{old_phone:b.dataset.oldphone,phone:root.querySelector('#np2').value.trim()}:{user_id:+b.dataset.editphone,phone:root.querySelector('#np2').value.trim()};await API.post('/api/admin/account/phone',payload);toast('手机号已修改');renderAdmin();}catch(e){toast(e.message,true);throw e;}}}));
  document.querySelectorAll('[data-toggleadmin]').forEach(b=>b.onclick=()=>modal({title:'确认变更管理员身份？',onConfirm:async()=>{try{await API.post('/api/admin/account/toggle-admin',{user_id:+b.dataset.toggleadmin});toast('已变更');renderAdmin();}catch(e){toast(e.message,true);throw e;}}}));
  document.querySelectorAll('[data-viewpw]').forEach(b=>b.onclick=async()=>{try{const r=await API.post('/api/admin/account/password',{user_id:+b.dataset.viewpw,view:true});modal({title:'查看密码',html:`<p>明文密码：<b>${esc(r.password)}</b></p>`,hideButtons:true,onOpen:x=>{x.querySelector('.modal').insertAdjacentHTML('beforeend','<div class="btn-row"><button class="btn btn-primary" id="k">关闭</button></div>');x.querySelector('#k').onclick=closeModal;}});}catch(e){toast(e.message,true);}});
  document.querySelectorAll('[data-resetpw]').forEach(b=>b.onclick=()=>modal({title:'重置密码',html:`<div class="field"><label>新密码</label><input class="input" id="np" value="123456"></div>`,onConfirm:async root=>{try{await API.post('/api/admin/account/password',{user_id:+b.dataset.resetpw,password:root.querySelector('#np').value});toast('已重置');}catch(e){toast(e.message,true);throw e;}}}));
  document.querySelectorAll('[data-bind]').forEach(b=>b.onclick=async()=>{
    const ts=await API.get('/api/admin/teachers');
    modal({title:'改绑老师',html:`<div class="field"><label>新老师</label><select class="input" id="nt">${ts.filter(t=>t.role==='teacher').map(t=>`<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select></div>
      <div class="hint">改绑不影响已有预约；旧预约仍归旧老师。</div>`,onConfirm:async root=>{try{await API.post('/api/admin/bind',{student_id:+b.dataset.bind,teacher_id:+root.querySelector('#nt').value});toast('已改绑');renderAdmin();}catch(e){toast(e.message,true);throw e;}}});
  });
  document.querySelectorAll('[data-disable]').forEach(b=>b.onclick=()=>{
    const phone=b.dataset.disable;
    const step=(n,next)=>modal({title:`停用账号确认 ${n}/3`,danger:true,confirmText:'继续',html:`<div class="warn">此操作将停用家长账号及其名下学生账号，仅停用不删除，历史数据留档。</div>`,onConfirm:()=>next()});
    step(1,()=>step(2,()=>step(3,async()=>{try{await API.post('/api/admin/disable-parent',{phone,confirm1:true,confirm2:true,confirm3:true});toast('已停用');renderAdmin();}catch(e){toast(e.message,true);}})));
  });
  document.getElementById('loadLogs')?.addEventListener('click',loadLogs);
  if (S.tab==='calendar') bindCalendarEvents('admin');
}

/* ============ 启动 ============ */
(async function init(){
  try { const me = await API.get('/api/me'); if (me.ok!==false) { S.user=me.user; S.students=me.students||[]; await boot(); } else renderLogin(); }
  catch { renderLogin(); }
})();
