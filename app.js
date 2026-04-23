// ════════════════════════════════════════════════════
//  ⚙️  Supabase 설정
// ════════════════════════════════════════════════════
const SUPABASE_URL      = 'https://uvkhjulyccytzeilykum.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InV2a2hqdWx5Y2N5dHplaWx5a3VtIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzY0NTQ5NzQsImV4cCI6MjA5MjAzMDk3NH0.AXb-AyKGhmJq_SvEMqFza47qegiTndwXH0ajU40kWiE';
// ════════════════════════════════════════════════════

const OFFLINE = SUPABASE_URL.includes('여기에');
const sb = OFFLINE ? null : window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// ── 전역 상태 ─────────────────────────────────────
let cu = null;
let curY = new Date().getFullYear();
let curM = new Date().getMonth(); // 0-based
let calView = 'mine';
let notifOn = true;

// ★ DB에서 오는 데이터만 사용 — 하드코딩 기본 회원 없음
let allMembers   = [];   // 승인된 회원만
let scheduleData = {};   // { "이름": { "날짜숫자": "근무유형", ... } } — 이번달 전체 근무표
let scheduleNames = [];  // 근무표에 있는 이름 목록 (미가입자 포함)
let notices      = [];
let feedPosts    = [];
let shiftComments = {};  // { "Y-M-D": [comments] }
let commentLikes  = {};
let modalDate    = null;
let parsedExcel  = null; // { year, month, data: {"이름":{"날짜":"유형"}} }
let channels     = [];

const MEMBER_COLORS = ['#185FA5','#1a5c2a','#854F0B','#7c3aed','#be185d','#0e7490','#b45309','#991b1b','#065f46','#1e40af'];

// ══════════════════════════════════════════════════
//  초기화 — localStorage 세션 복원
// ══════════════════════════════════════════════════
window.addEventListener('DOMContentLoaded', async () => {
  const raw = localStorage.getItem('ws_session');
  if (raw) {
    try {
      const s = JSON.parse(raw);
      const ok = await attemptLogin(s.name, s.phone, s.birth, true);
      if (ok) return;
    } catch { /* ignore */ }
    localStorage.removeItem('ws_session');
  }
  hide('loading');
  showScreen('login-screen');
});

// ══════════════════════════════════════════════════
//  인증
// ══════════════════════════════════════════════════
async function attemptLogin(name, phone, birth, silent = false) {
  try {
    let user = null;
    if (OFFLINE) {
      // 오프라인: 관리자 계정만 허용
      if (name === '김동권' && phone === '0932' && birth === '890726') {
        user = { id: 1, name: '김동권', phone: '0932', birth: '890726', role: 'admin', status: 'approved', memo: '', created_at: new Date().toISOString() };
        allMembers = [user];
        scheduleData = {};
        scheduleNames = [];
        notices = [];
        feedPosts = [];
        shiftComments = {};
        commentLikes = {};
      }
    } else {
      const { data } = await sb.from('app_users').select('*')
        .eq('name', name).eq('phone', phone).eq('birth', birth).maybeSingle();
      user = data;
      if (user) await loadAll();
    }

    if (!user) {
      if (!silent) showErr($('l-err'), '이름, 연락처, 생년월일을 다시 확인해주세요.');
      return false;
    }
    if (user.status === 'pending') {
      if (!silent) {
        // 근무표에 이름이 있는지 확인
        const inSchedule = scheduleNames.includes(user.name);
        showErr($('l-err'), inSchedule
          ? `승인 대기 중입니다. 근무표에서 '${user.name}'님의 일정을 확인했습니다. 관리자 승인 후 본인 근무표를 확인하실 수 있습니다.`
          : '관리자 승인 대기 중입니다.');
      }
      return false;
    }
    if (user.status === 'rejected') {
      if (!silent) showErr($('l-err'), '가입이 거절되었습니다. 관리자에게 문의하세요.');
      return false;
    }

    cu = user;
    localStorage.setItem('ws_session', JSON.stringify({ name, phone, birth }));
    hide('loading');
    enterApp();
    return true;
  } catch (e) {
    console.error(e);
    if (!silent) showErr($('l-err'), '연결 오류가 발생했습니다.');
    return false;
  }
}

async function doLogin() {
  const name = val('l-name'), phone = val('l-phone'), birth = val('l-pw');
  $('l-err').style.display = 'none';
  if (!name || !phone || !birth) return showErr($('l-err'), '모든 항목을 입력해주세요.');
  const btn = $('login-btn');
  btn.textContent = '로그인 중...'; btn.disabled = true;

  // 로그인 전에도 근무표 이름 목록 미리 확인 (미가입자 안내용)
  if (!OFFLINE) {
    try {
      const { data } = await sb.from('schedules').select('data').eq('year', curY).eq('month', curM + 1).maybeSingle();
      if (data?.data) scheduleNames = Object.keys(data.data);
    } catch {}
  }

  await attemptLogin(name, phone, birth);
  btn.textContent = '로그인'; btn.disabled = false;
}

async function doRegister() {
  const name = val('r-name'), phone = val('r-phone'), birth = val('r-pw');
  const errEl = $('r-err'), okEl = $('r-ok');
  errEl.style.display = 'none'; okEl.style.display = 'none';
  if (!name || !phone || !birth)     return showErr(errEl, '모든 항목을 입력해주세요.');
  if (!/^\d{4}$/.test(phone))        return showErr(errEl, '연락처는 숫자 4자리로 입력해주세요.');
  if (!/^\d{6}$/.test(birth))        return showErr(errEl, '생년월일은 숫자 6자리로 입력해주세요.');

  // 근무표에 이름이 있는지 확인
  let inSchedule = false;
  if (!OFFLINE) {
    try {
      const { data } = await sb.from('schedules').select('data').eq('year', curY).eq('month', curM + 1).maybeSingle();
      if (data?.data) inSchedule = Object.keys(data.data).includes(name);
    } catch {}
  }

  if (OFFLINE) {
    okEl.textContent = '가입 신청이 완료되었습니다. (오프라인 모드)';
    okEl.style.display = 'block';
    return;
  }

  const { data: ex } = await sb.from('app_users').select('id').eq('name', name).eq('phone', phone).maybeSingle();
  if (ex) return showErr(errEl, '이미 가입된 계정입니다.');

  const { error } = await sb.from('app_users').insert({ name, phone, birth, role: 'employee', status: 'pending' });
  if (error) return showErr(errEl, '오류가 발생했습니다. 다시 시도해주세요.');

  let msg = `'${name}'님의 가입 신청이 완료되었습니다.`;
  if (inSchedule) msg += ` 근무표에서 '${name}'님의 일정을 확인했습니다. 관리자 승인 후 본인 근무표를 바로 확인하실 수 있습니다.`;
  else msg += ' 관리자 승인 후 로그인 가능합니다.';
  okEl.textContent = msg; okEl.style.display = 'block';
  ['r-name', 'r-phone', 'r-pw'].forEach(id => $(id).value = '');
}

function doLogout() {
  cu = null;
  localStorage.removeItem('ws_session');
  channels.forEach(c => sb?.removeChannel(c));
  channels = [];
  allMembers = []; scheduleData = {}; scheduleNames = [];
  notices = []; feedPosts = []; shiftComments = {}; commentLikes = {};
  showScreen('login-screen'); showLoginCard();
  ['l-name', 'l-phone', 'l-pw'].forEach(id => $(id).value = '');
  $('l-err').style.display = 'none';
}

function showLoginCard() { $('reg-card').style.display='none'; $('login-card').style.display='block'; }
function showRegCard()   { $('login-card').style.display='none'; $('reg-card').style.display='block'; }

// ══════════════════════════════════════════════════
//  앱 진입
// ══════════════════════════════════════════════════
function enterApp() {
  showScreen('main-screen');
  $('hdr-name').textContent = cu.name;
  $('hdr-avatar').textContent = cu.name[0];
  const isAdmin = isAdminUser(cu);
  $('btn-admin').style.display = isAdmin ? 'flex' : 'none';
  renderCalendar();
  renderNotices();
  if (isAdmin) renderAdmin();
  subscribeRealtime();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
}

function isAdminUser(u) { return u?.role === 'admin' || u?.role === 'superadmin'; }

// ══════════════════════════════════════════════════
//  실시간 구독
// ══════════════════════════════════════════════════
function subscribeRealtime() {
  if (OFFLINE) return;
  channels.forEach(c => sb.removeChannel(c));
  channels = [];

  // 1) 회원 변경 → 관리자 즉각 반영
  channels.push(sb.channel('rt_users')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'app_users' }, async () => {
      const { data } = await sb.from('app_users').select('*');
      if (data) allMembers = data.filter(u => u.status === 'approved');
      if (isAdminUser(cu)) { renderAdmin(); updatePendingBadge(); }
    }).subscribe());

  // 2) 근무표 변경 → 모든 유저 즉각 반영
  channels.push(sb.channel('rt_schedules')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'schedules' }, async payload => {
      const row = payload.new;
      if (row.year === curY && row.month === curM + 1) {
        scheduleData = row.data || {};
        scheduleNames = Object.keys(scheduleData);
        renderCalendar();
        if (isAdminUser(cu)) buildSchedPreview();
        showToastMsg('근무표가 업데이트되었습니다.');
      }
    }).subscribe());

  // 3) 댓글 → 즉각 반영 + 푸시
  channels.push(sb.channel('rt_comments')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'shift_comments' }, async payload => {
      const row = payload.new;
      const author = allMembers.find(u => u.id === row.user_id);
      const key = `${row.year}-${row.month}-${row.day}`;
      if (!shiftComments[key]) shiftComments[key] = [];
      if (!shiftComments[key].find(c => c.id === row.id)) {
        shiftComments[key].push({ ...row, author_name: author?.name || '알 수 없음' });
        if (!commentLikes[row.id]) commentLikes[row.id] = new Set();
      }
      renderCalendar();
      if (modalDate?.year === row.year && modalDate?.month === row.month && modalDate?.day === row.day) renderDayModal();
      if (row.user_id !== cu.id) pushNotify(`${author?.name || '누군가'}님의 댓글`, `${row.month}월 ${row.day}일: ${row.content}`);
    }).subscribe());

  // 4) 공지 → 즉각 반영 + 푸시
  channels.push(sb.channel('rt_notices')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notices' }, payload => {
      const n = { ...payload.new, is_unread: true };
      if (!notices.find(x => x.id === n.id)) {
        notices.unshift(n);
        renderNotices();
        updateNoticeBadge();
        pushNotify(`📢 새 공지: ${n.title}`, n.body);
      }
    }).subscribe());

  // 5) 피드 답변 → 직원에게 즉각 반영
  channels.push(sb.channel('rt_feeds')
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'feed_posts' }, payload => {
      const idx = feedPosts.findIndex(p => p.id === payload.new.id);
      if (idx >= 0) feedPosts[idx] = { ...feedPosts[idx], ...payload.new };
      if ($('tab-feed').style.display !== 'none') renderMyFeed();
      if (isAdminUser(cu) && $('tab-admin').style.display !== 'none') renderAdminFeed();
      if (payload.new.admin_reply && payload.new.user_id === cu.id) pushNotify('관리자 답변 도착', payload.new.admin_reply);
    }).subscribe());
}

function pushNotify(title, body) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try { new Notification(title, { body, icon: 'icon-192.png' }); } catch {}
}

// ══════════════════════════════════════════════════
//  탭 전환
// ══════════════════════════════════════════════════
function switchTab(tab, btn) {
  document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  ['cal', 'notice', 'feed', 'search', 'admin'].forEach(t => $(`tab-${t}`).style.display = t === tab ? 'block' : 'none');
  const titles = { cal:'근무표', notice:'공지사항', feed:'소통', search:'근무 검색', admin:'관리자' };
  $('hdr-title').textContent = titles[tab];
  if (tab === 'notice') clearNoticeBadge();
  if (tab === 'feed')   renderMyFeed();
  if (tab === 'search') renderSearch();
  if (tab === 'admin')  renderAdmin();
}

// ══════════════════════════════════════════════════
//  캘린더
// ══════════════════════════════════════════════════
function setView(v) {
  calView = v;
  $('view-mine').classList.toggle('active', v === 'mine');
  $('view-all').classList.toggle('active', v === 'all');
  renderCalendar();
}

function changeMonth(d) {
  curM += d;
  if (curM > 11) { curM = 0; curY++; }
  if (curM < 0)  { curM = 11; curY--; }
  if (!OFFLINE) loadScheduleForMonth(curY, curM + 1).then(() => renderCalendar());
  else renderCalendar();
}

async function loadScheduleForMonth(y, m) {
  const { data } = await sb.from('schedules').select('data').eq('year', y).eq('month', m).maybeSingle();
  scheduleData = data?.data || {};
  scheduleNames = Object.keys(scheduleData);
}

// 내 근무일 배열 반환 (scheduleData 기반)
function getMyDays() {
  if (isAdminUser(cu)) return [];
  const myData = scheduleData[cu.name] || {};
  return Object.keys(myData).map(Number);
}

function renderCalendar() {
  const DN = ['일','월','화','수','목','금','토'];
  const MN = ['1월','2월','3월','4월','5월','6월','7월','8월','9월','10월','11월','12월'];
  const fd  = new Date(curY, curM, 1).getDay();
  const dim = new Date(curY, curM + 1, 0).getDate();
  const now = new Date();
  const isAdmin = isAdminUser(cu);
  const myDays  = new Set(getMyDays());

  $('month-label').textContent = `${curY}년 ${MN[curM]}`;

  // 전체 근무자 맵: { 날짜: [{name, type, color}] }
  const allMap = {};
  if (calView === 'all' || isAdmin) {
    scheduleNames.forEach((name, idx) => {
      const d = scheduleData[name] || {};
      Object.entries(d).forEach(([day, type]) => {
        const dayNum = parseInt(day);
        if (!allMap[dayNum]) allMap[dayNum] = [];
        allMap[dayNum].push({ name, type, color: MEMBER_COLORS[idx % MEMBER_COLORS.length] });
      });
    });
  }

  let html = DN.map(d => `<div class="cal-head">${d}</div>`).join('');
  for (let i = 0; i < fd; i++) html += `<div class="cal-cell empty"></div>`;

  for (let d = 1; d <= dim; d++) {
    const isMy   = myDays.has(d);
    const isToday = now.getFullYear()===curY && now.getMonth()===curM && now.getDate()===d;
    const dow    = new Date(curY, curM, d).getDay();
    const key    = `${curY}-${curM+1}-${d}`;
    const cmtCnt = (shiftComments[key] || []).length;
    const workers = allMap[d] || [];

    let cls = 'cal-cell';
    if (dow === 0) cls += ' sun';
    if (dow === 6) cls += ' sat';
    if (isMy && calView === 'mine' && !isAdmin) cls += ' my-shift';
    if (isToday) cls += ' today';

    // 내 근무 유형 표시
    const myType = isMy && !isAdmin ? (scheduleData[cu.name]?.[String(d)] || '') : '';

    // 전체 근무자 점
    let dots = '';
    if ((calView === 'all' || isAdmin) && workers.length) {
      dots = `<div class="shift-dots">${workers.slice(0, 5).map(w =>
        `<div class="shift-dot" style="background:${w.color}" title="${w.name}"></div>`
      ).join('')}${workers.length > 5 ? `<span class="more-dot">+${workers.length-5}</span>` : ''}</div>`;
    }

    const cmt = cmtCnt ? `<div class="cmt-indicator">${cmtCnt}</div>` : '';
    const typeTip = myType ? `<div class="type-tip">${myType.replace(/\[|\]/g,'').split(']')[0]}</div>` : '';

    html += `<div class="${cls}" onclick="openDayModal(${d})">
      <div class="day-num-wrap">
        <span class="day-num">${d}</span>${isMy && !isAdmin ? '<span class="my-dot"></span>' : ''}
      </div>
      ${typeTip}${dots}${cmt}
    </div>`;
  }
  $('cal-grid').innerHTML = html;
  renderShiftList(dim, MN, DN, myDays, allMap, isAdmin);
}

function renderShiftList(dim, MN, DN, myDays, allMap, isAdmin) {
  const el = $('shift-list');

  if (isAdmin) {
    let html = `<div class="list-section-title">이번 달 전체 근무 일정</div>`;
    let any = false;
    for (let d = 1; d <= dim; d++) {
      if (!allMap[d]?.length) continue;
      any = true;
      const key = `${curY}-${curM+1}-${d}`;
      const cmtCnt = (shiftComments[key] || []).length;
      html += `<div class="list-card" onclick="openDayModal(${d})">
        <div class="list-card-header">
          <span class="list-date">${MN[curM]} ${d}일 <span class="list-dow">${DN[new Date(curY,curM,d).getDay()]}</span></span>
          <div style="display:flex;gap:6px;align-items:center">
            ${cmtCnt ? `<span class="cmt-cnt">${cmtCnt}</span>` : ''}
            <span class="worker-cnt">${allMap[d].length}명</span>
          </div>
        </div>
        <div class="worker-chips">${allMap[d].map(w =>
          `<span class="worker-chip" style="background:${w.color}18;color:${w.color};border:1px solid ${w.color}33">${w.name} <span class="chip-type">${w.type}</span></span>`
        ).join('')}</div>
      </div>`;
    }
    if (!any) html += `<p class="empty-state">근무 일정이 없습니다. 엑셀 파일을 업로드하세요.</p>`;
    el.innerHTML = html;
    return;
  }

  if (calView === 'all') {
    let html = `<div class="list-section-title">이번 달 전체 근무 일정</div>`;
    let any = false;
    const now = new Date();
    for (let d = 1; d <= dim; d++) {
      if (!allMap[d]?.length) continue;
      any = true;
      const key = `${curY}-${curM+1}-${d}`;
      const cmtCnt = (shiftComments[key] || []).length;
      const isPast = (curY < now.getFullYear()) || (curY===now.getFullYear()&&curM<now.getMonth()) || (curY===now.getFullYear()&&curM===now.getMonth()&&d<now.getDate());
      html += `<div class="list-card${isPast?' past':''}" onclick="openDayModal(${d})">
        <div class="list-card-header">
          <span class="list-date">${MN[curM]} ${d}일 <span class="list-dow">${DN[new Date(curY,curM,d).getDay()]}</span></span>
          ${cmtCnt ? `<span class="cmt-cnt">${cmtCnt}개 댓글</span>` : ''}
        </div>
        <div class="worker-chips">${allMap[d].map(w =>
          `<span class="worker-chip" style="background:${w.color}18;color:${w.color};border:1px solid ${w.color}33">${w.name} <span class="chip-type">${w.type}</span></span>`
        ).join('')}</div>
      </div>`;
    }
    if (!any) html += `<p class="empty-state">이번 달 근무 일정이 없습니다.</p>`;
    el.innerHTML = html;
    return;
  }

  // 내 근무만
  if (!myDays.size) {
    el.innerHTML = `<p class="empty-state">이번 달 등록된 근무일이 없습니다.<br><span style="font-size:11px;color:#bbb">근무표가 아직 업로드되지 않았거나<br>이번 달 근무 일정이 없습니다.</span></p>`;
    return;
  }
  const sortedDays = [...myDays].sort((a,b) => a-b);
  let html = `<div class="list-section-title">내 근무일 (${sortedDays.length}일)</div>`;
  html += sortedDays.map(d => {
    const type = scheduleData[cu.name]?.[String(d)] || '';
    const key  = `${curY}-${curM+1}-${d}`;
    const cmtCnt = (shiftComments[key] || []).length;
    return `<div class="list-card" onclick="openDayModal(${d})">
      <div class="list-card-header">
        <span class="list-date">${MN[curM]} ${d}일 <span class="list-dow">${DN[new Date(curY,curM,d).getDay()]}</span></span>
        <div style="display:flex;gap:6px;align-items:center">
          ${cmtCnt ? `<span class="cmt-cnt">${cmtCnt}개 댓글</span>` : ''}
          ${type ? `<span class="duty-badge">${type}</span>` : ''}
        </div>
      </div>
    </div>`;
  }).join('');
  html += `<div class="notif-row" onclick="toggleNotif()">
    <div class="toggle${notifOn?' on':''}"></div>
    <span>근무일 전날 알림 <b>${notifOn?'켜짐':'꺼짐'}</b></span>
  </div>`;
  el.innerHTML = html;
}

function toggleNotif() { notifOn = !notifOn; renderCalendar(); }

// ══════════════════════════════════════════════════
//  날짜 모달 (근무자 + 댓글)
// ══════════════════════════════════════════════════
function openDayModal(day) {
  const DN = ['일','월','화','수','목','금','토'];
  const MN = ['1월','2월','3월','4월','5월','6월','7월','8월','9월','10월','11월','12월'];
  modalDate = { year: curY, month: curM + 1, day };
  $('modal-title').textContent = `${MN[curM]} ${day}일 (${DN[new Date(curY,curM,day).getDay()]})`;
  $('comment-modal').style.display = 'flex';
  renderDayModal();
}

function renderDayModal() {
  if (!modalDate) return;
  const { year, month, day } = modalDate;
  const key = `${year}-${month}-${day}`;
  const isAdmin = isAdminUser(cu);

  // 이 날 근무자 (scheduleData 기반 — 미가입자 포함)
  const workers = scheduleNames
    .filter(name => scheduleData[name]?.[String(day)])
    .map((name, idx) => ({ name, type: scheduleData[name][String(day)], color: MEMBER_COLORS[idx % MEMBER_COLORS.length] }));

  let workerHtml = `<div class="modal-section">
    <div class="modal-section-title">이 날 근무</div>`;
  if (workers.length) {
    workerHtml += workers.map(w => `
      <div class="day-worker-row">
        <div style="display:flex;align-items:center;gap:9px">
          <div class="worker-av" style="background:${w.color}22;color:${w.color}">${w.name[0]}</div>
          <span class="worker-nm">${w.name}</span>
        </div>
        <span class="duty-badge">${w.type}</span>
      </div>`).join('');
  } else {
    workerHtml += `<p class="empty-state" style="padding:10px 0">근무자가 없습니다</p>`;
  }
  workerHtml += '</div>';

  const cmts = shiftComments[key] || [];
  let cmtHtml = `<div class="modal-section">
    <div class="modal-section-title">댓글 (${cmts.length})</div>`;
  if (cmts.length) {
    cmtHtml += cmts.map(c => {
      const likes = commentLikes[c.id] || new Set();
      const liked = likes.has(cu.id);
      return `<div class="comment-item">
        <div class="comment-header">
          <span class="comment-author">${c.author_name}</span>
          <span class="comment-time">${fmtDate(c.created_at)}</span>
        </div>
        <div class="comment-text">${escHtml(c.content)}</div>
        <div class="comment-actions">
          <button class="like-btn${liked?' liked':''}" onclick="toggleLike(${c.id})">
            <svg width="12" height="12" viewBox="0 0 12 12" fill="${liked?'#e74c3c':'none'}">
              <path d="M6 10.5C6 10.5 1 7.5 1 4a2.5 2.5 0 015 0 2.5 2.5 0 015 0c0 3.5-5 6.5-5 6.5z" stroke="${liked?'#e74c3c':'#bbb'}" stroke-width="1.2"/>
            </svg>
            ${likes.size||''}
          </button>
          ${isAdmin||c.user_id===cu.id?`<button class="del-btn" onclick="deleteComment('${key}',${c.id})">삭제</button>`:''}
        </div>
      </div>`;
    }).join('');
  } else {
    cmtHtml += `<p class="empty-state" style="padding:10px 0">첫 댓글을 남겨보세요</p>`;
  }
  cmtHtml += '</div>';
  $('modal-body').innerHTML = workerHtml + cmtHtml;
}

function closeModalById(id) { $(id).style.display='none'; if(id==='comment-modal') modalDate=null; }
function closeBgModal(e, id) { if (e.target === $(id)) closeModalById(id); }

async function submitComment() {
  const txt = $('comment-input').value.trim();
  if (!txt || !modalDate) return;
  const key = `${modalDate.year}-${modalDate.month}-${modalDate.day}`;
  const cmt = { id: Date.now(), author_name: cu.name, user_id: cu.id, content: txt, created_at: new Date().toISOString(), ...modalDate };
  if (!OFFLINE) {
    const { data } = await sb.from('shift_comments').insert({ user_id: cu.id, ...modalDate, content: txt }).select('*').single();
    if (data) { cmt.id = data.id; cmt.created_at = data.created_at; }
    // 실시간 채널이 자동 반영
  } else {
    if (!shiftComments[key]) shiftComments[key] = [];
    shiftComments[key].push(cmt);
    if (!commentLikes[cmt.id]) commentLikes[cmt.id] = new Set();
    renderDayModal(); renderCalendar();
  }
  $('comment-input').value = '';
}

function toggleLike(commentId) {
  if (!commentLikes[commentId]) commentLikes[commentId] = new Set();
  const s = commentLikes[commentId];
  s.has(cu.id) ? s.delete(cu.id) : s.add(cu.id);
  if (!OFFLINE) s.has(cu.id)
    ? sb.from('comment_likes').upsert({ comment_id: commentId, user_id: cu.id })
    : sb.from('comment_likes').delete().eq('comment_id', commentId).eq('user_id', cu.id);
  renderDayModal();
}

function deleteComment(key, commentId) {
  if (!confirm('댓글을 삭제하시겠습니까?')) return;
  shiftComments[key] = (shiftComments[key]||[]).filter(c => c.id !== commentId);
  if (!OFFLINE) sb.from('shift_comments').delete().eq('id', commentId);
  renderDayModal(); renderCalendar();
}

// ══════════════════════════════════════════════════
//  근무 검색 (내 이름으로 근무일 모아보기)
// ══════════════════════════════════════════════════
function renderSearch() {
  const myDays = getMyDays().sort((a,b) => a-b);
  const MN = ['1월','2월','3월','4월','5월','6월','7월','8월','9월','10월','11월','12월'];
  const DN = ['일','월','화','수','목','금','토'];
  const el = $('search-result');

  if (!myDays.length) {
    el.innerHTML = `<div class="search-empty">
      <div style="font-size:40px;margin-bottom:12px">📅</div>
      <div style="font-size:14px;font-weight:600;color:#888;margin-bottom:6px">이번 달 근무 일정이 없습니다</div>
      <div style="font-size:12px;color:#bbb;line-height:1.6">근무표가 업로드되면<br>여기서 내 근무일만 모아볼 수 있습니다</div>
    </div>`;
    return;
  }

  const total = myDays.length;
  const now = new Date();
  const remaining = myDays.filter(d => {
    if (curY > now.getFullYear()) return true;
    if (curY < now.getFullYear()) return false;
    if (curM > now.getMonth()) return true;
    if (curM < now.getMonth()) return false;
    return d >= now.getDate();
  }).length;

  let html = `
    <div class="search-header">
      <div class="search-name-badge">${cu.name}</div>
      <div class="search-stats">
        <div class="stat-item"><div class="stat-num">${total}</div><div class="stat-label">총 근무일</div></div>
        <div class="stat-divider"></div>
        <div class="stat-item"><div class="stat-num" style="color:#185FA5">${remaining}</div><div class="stat-label">남은 근무</div></div>
      </div>
    </div>
    <div class="list-section-title">${curY}년 ${MN[curM]} 근무 일정</div>`;

  html += myDays.map(d => {
    const type  = scheduleData[cu.name]?.[String(d)] || '';
    const dow   = new Date(curY, curM, d).getDay();
    const key   = `${curY}-${curM+1}-${d}`;
    const cmtCnt = (shiftComments[key]||[]).length;
    const isToday = now.getFullYear()===curY && now.getMonth()===curM && now.getDate()===d;
    const isPast  = !isToday && ((curY<now.getFullYear())||(curY===now.getFullYear()&&curM<now.getMonth())||(curY===now.getFullYear()&&curM===now.getMonth()&&d<now.getDate()));

    return `<div class="search-card${isToday?' today-card':isPast?' past-card':''}" onclick="openDayModal(${d})">
      <div class="search-card-left">
        <div class="search-day-num${isToday?' today-num':''}">${d}</div>
        <div class="search-day-info">
          <div class="search-dow">${DN[dow]}요일 ${isToday?'<span class="today-label">오늘</span>':''}</div>
          ${type ? `<div class="search-type">${type}</div>` : ''}
        </div>
      </div>
      <div style="display:flex;align-items:center;gap:6px">
        ${cmtCnt ? `<span class="cmt-cnt">${cmtCnt}개 댓글</span>` : ''}
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none" style="color:#ddd"><path d="M5 3l4 4-4 4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
      </div>
    </div>`;
  }).join('');

  // 전체 근무 유형 통계
  const typeCount = {};
  myDays.forEach(d => {
    const t = scheduleData[cu.name]?.[String(d)];
    if (t) typeCount[t] = (typeCount[t]||0) + 1;
  });
  if (Object.keys(typeCount).length) {
    html += `<div class="list-section-title" style="margin-top:20px">근무 유형별 현황</div>
      <div class="type-summary">
        ${Object.entries(typeCount).map(([type, cnt]) =>
          `<div class="type-stat-item"><span class="duty-badge">${type}</span><span class="type-stat-cnt">${cnt}일</span></div>`
        ).join('')}
      </div>`;
  }

  el.innerHTML = html;
}

// ══════════════════════════════════════════════════
//  공지
// ══════════════════════════════════════════════════
function renderNotices() {
  const el = $('notice-list');
  if (!notices.length) { el.innerHTML = '<p class="empty-state">등록된 공지가 없습니다.</p>'; return; }
  el.innerHTML = notices.map(n => `
    <div class="notice-card${n.is_unread?' unread':''}" onclick="toggleNotice(${n.id},this)">
      ${n.is_unread ? `<span class="new-badge">NEW</span>` : ''}
      <div class="n-title">${escHtml(n.title)}</div>
      <div class="n-meta">${fmtDate(n.created_at)}</div>
      <div class="n-body">${escHtml(n.body)}</div>
    </div>`).join('');
  updateNoticeBadge();
}

function toggleNotice(id, el) {
  el.classList.toggle('open');
  const n = notices.find(x => x.id === id); if (n) n.is_unread = false;
  el.querySelector('.new-badge')?.remove();
  el.querySelector('.n-title').style.fontWeight = '';
  el.classList.remove('unread');
  updateNoticeBadge();
  if (!OFFLINE) sb.from('notice_reads').upsert({ notice_id: id, user_id: cu.id });
}

function updateNoticeBadge() {
  const cnt = notices.filter(n => n.is_unread).length;
  let b = $('btn-notice').querySelector('.nav-badge');
  if (cnt > 0) { if(!b){b=document.createElement('div');b.className='nav-badge';$('btn-notice').appendChild(b);} b.textContent=cnt; }
  else b?.remove();
}

function clearNoticeBadge() {
  notices.forEach(n => n.is_unread = false);
  $('btn-notice').querySelector('.nav-badge')?.remove();
}

// ══════════════════════════════════════════════════
//  피드
// ══════════════════════════════════════════════════
async function submitFeed() {
  const txt = $('feed-input').value.trim();
  const errEl=$('feed-err'), okEl=$('feed-ok');
  errEl.style.display='none'; okEl.style.display='none';
  if (!txt) return showErr(errEl, '내용을 입력해주세요.');
  const post = { id: Date.now(), user_id: cu.id, author_name: cu.name, content: txt, admin_reply: null, created_at: new Date().toISOString() };
  if (!OFFLINE) {
    const { data } = await sb.from('feed_posts').insert({ user_id: cu.id, content: txt, is_private: true }).select('*').single();
    if (data) { post.id = data.id; post.created_at = data.created_at; }
  }
  feedPosts.unshift(post);
  $('feed-input').value = '';
  okEl.textContent = '전송되었습니다. 관리자가 확인 후 답변드립니다.'; okEl.style.display = 'block';
  setTimeout(() => okEl.style.display='none', 3000);
  renderMyFeed();
}

function renderMyFeed() {
  const myPosts = feedPosts.filter(p => p.user_id === cu.id);
  const el = $('feed-list');
  if (!myPosts.length) { el.innerHTML = '<p class="empty-state">전송된 피드가 없습니다.</p>'; return; }
  el.innerHTML = myPosts.map(p => `
    <div class="feed-card">
      <div class="feed-content">${escHtml(p.content)}</div>
      <div class="feed-time">${fmtDate(p.created_at)}</div>
      ${p.admin_reply
        ? `<div class="feed-reply"><div class="feed-reply-label">관리자 답변</div>${escHtml(p.admin_reply)}</div>`
        : `<div class="feed-pending">답변 대기 중...</div>`}
    </div>`).join('');
}

// ══════════════════════════════════════════════════
//  관리자
// ══════════════════════════════════════════════════
function renderAdmin() {
  renderPending();
  renderMembers();
  buildSchedPreview();
  renderAdminFeed();
  updatePendingBadge();
}

function updatePendingBadge() {
  const all = OFFLINE ? [] : allMembers;
  // pending 회원은 allMembers에 없으므로 별도 카운트 필요
  // 실제로는 rt_users 채널에서 갱신
}

function renderPending() {
  // pending은 allMembers에 없으므로 DB에서 별도 조회
  if (OFFLINE) { $('pending-list').innerHTML='<p class="empty-state">오프라인 모드</p>'; return; }
  // 화면 진입 시 loadAll()에서 pendingMembers가 별도로 설정됨
  const pending = window._pendingMembers || [];
  $('pending-badge').innerHTML = pending.length ? `<span class="cnt-badge">${pending.length}</span>` : '';
  const el = $('pending-list');
  if (!pending.length) { el.innerHTML='<p class="empty-state">대기 중인 신청이 없습니다.</p>'; return; }
  el.innerHTML = pending.map(u => {
    const inSchedule = scheduleNames.includes(u.name);
    return `<div class="member-row" onclick="openMemberModal(${u.id})">
      <div class="member-av">${u.name[0]}</div>
      <div class="member-info">
        <div class="m-name">${u.name} ${inSchedule?'<span class="sched-match-tag">근무표 일치</span>':''}</div>
        <div class="m-sub">연락처: ${u.phone} · 생년월일: ${u.birth}</div>
      </div>
      <div class="m-actions" onclick="event.stopPropagation()">
        <button class="act-btn approve" onclick="approveUser(${u.id})">승인</button>
        <button class="act-btn reject"  onclick="rejectUser(${u.id})">거절</button>
      </div>
    </div>`;
  }).join('');
}

function renderMembers() {
  const el = $('member-list');
  if (!allMembers.length) { el.innerHTML='<p class="empty-state">승인된 회원이 없습니다.</p>'; return; }
  el.innerHTML = allMembers.map((u, idx) => {
    const roleLabel = u.role==='superadmin'?'최고관리자':u.role==='admin'?'관리자':'직원';
    const cnt = Object.keys(scheduleData[u.name]||{}).length;
    return `<div class="member-row" onclick="openMemberModal(${u.id})">
      <div class="member-av" style="background:${MEMBER_COLORS[idx%MEMBER_COLORS.length]}22;color:${MEMBER_COLORS[idx%MEMBER_COLORS.length]}">${u.name[0]}</div>
      <div class="member-info">
        <div class="m-name">${u.name} <span class="role-tag">${roleLabel}</span></div>
        <div class="m-sub">연락처: ${u.phone} · 이번 달 ${cnt}건</div>
      </div>
      <svg width="14" height="14" viewBox="0 0 14 14" fill="none" style="color:#ddd;flex-shrink:0"><path d="M5 3l4 4-4 4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
    </div>`;
  }).join('');
}

function openMemberModal(id) {
  const u = allMembers.find(x => x.id === id) || (window._pendingMembers||[]).find(x => x.id === id);
  if (!u) return;
  const isAdmin = isAdminUser(cu);
  const roleLabel = u.role==='superadmin'?'최고관리자':u.role==='admin'?'관리자':'직원';
  const statusLabel = u.status==='approved'?'승인됨':u.status==='pending'?'가입 대기':'거절됨';
  const myData = scheduleData[u.name] || {};
  const days = Object.keys(myData).map(Number).sort((a,b)=>a-b);
  const inSchedule = scheduleNames.includes(u.name);

  let actHtml = '';
  if (isAdmin && u.id !== cu.id) {
    if (u.status === 'pending') {
      actHtml = `<button class="detail-btn promote" onclick="approveUser(${u.id});closeModalById('member-modal')">승인</button>
                 <button class="detail-btn reject-btn" onclick="rejectUser(${u.id});closeModalById('member-modal')">거절</button>`;
    } else {
      if (u.role==='employee') actHtml += `<button class="detail-btn promote" onclick="changeRole(${u.id},'admin');openMemberModal(${u.id})">관리자 지정</button>`;
      if (u.role==='admin')    actHtml += `<button class="detail-btn demote"   onclick="changeRole(${u.id},'employee');openMemberModal(${u.id})">직원으로 변경</button>`;
      if (u.role!=='superadmin') actHtml += `<button class="detail-btn reject-btn" onclick="if(confirm('삭제?')){removeUser(${u.id});closeModalById('member-modal')}">삭제</button>`;
    }
  }

  $('member-modal-body').innerHTML = `
    <div class="member-detail-top">
      <div class="member-av-lg">${u.name[0]}</div>
      <div>
        <div style="font-size:19px;font-weight:700">${u.name}</div>
        <div style="font-size:13px;color:#888;margin-top:2px">${roleLabel} · ${statusLabel}</div>
        ${inSchedule?`<span class="sched-match-tag">근무표 등록됨</span>`:''}
      </div>
    </div>
    <div class="detail-table">
      <div class="detail-row"><span>연락처 뒷자리</span><span>${u.phone}</span></div>
      <div class="detail-row"><span>생년월일</span><span>${u.birth}</span></div>
      <div class="detail-row"><span>가입일</span><span>${fmtDate(u.created_at)}</span></div>
      <div class="detail-row"><span>이번 달 근무</span><span>${days.length ? days.join(', ')+'일' : '없음'}</span></div>
    </div>
    ${isAdmin ? `
    <div style="margin-top:10px">
      <div style="font-size:12px;font-weight:600;color:#888;margin-bottom:5px">관리자 메모</div>
      <textarea class="memo-area" id="memo-${u.id}">${u.memo||''}</textarea>
      <button class="save-memo-btn" onclick="saveMemo(${u.id})">메모 저장</button>
    </div>
    <div class="detail-actions">${actHtml}</div>` : ''}`;
  $('member-modal').style.display = 'flex';
}

async function saveMemo(userId) {
  const memo = $(`memo-${userId}`)?.value || '';
  const u = allMembers.find(x => x.id === userId); if (!u) return;
  u.memo = memo;
  if (!OFFLINE) await sb.from('app_users').update({ memo }).eq('id', userId);
  showToastMsg('메모가 저장되었습니다.');
}

async function approveUser(id) {
  if (!OFFLINE) await sb.from('app_users').update({ status: 'approved' }).eq('id', id);
  // 실시간 채널에서 allMembers 자동 갱신
  window._pendingMembers = (window._pendingMembers||[]).filter(u => u.id !== id);
  await refreshMembers();
  renderAdmin();
}
async function rejectUser(id) {
  if (!OFFLINE) await sb.from('app_users').update({ status: 'rejected' }).eq('id', id);
  window._pendingMembers = (window._pendingMembers||[]).filter(u => u.id !== id);
  renderPending();
}
async function changeRole(id, role) {
  const u = allMembers.find(x => x.id === id); if (!u) return;
  u.role = role;
  if (!OFFLINE) await sb.from('app_users').update({ role }).eq('id', id);
  renderMembers();
}
async function removeUser(id) {
  allMembers = allMembers.filter(x => x.id !== id);
  if (!OFFLINE) await sb.from('app_users').delete().eq('id', id);
  renderAdmin();
}
async function refreshMembers() {
  if (OFFLINE) return;
  const { data } = await sb.from('app_users').select('*');
  allMembers = (data||[]).filter(u => u.status === 'approved');
  window._pendingMembers = (data||[]).filter(u => u.status === 'pending');
}

function renderAdminFeed() {
  const el = $('admin-feed-list');
  if (!feedPosts.length) { el.innerHTML='<p class="empty-state">전송된 피드가 없습니다.</p>'; return; }
  el.innerHTML = feedPosts.map(p => `
    <div class="feed-card">
      <div class="feed-author">${p.author_name||'직원'}</div>
      <div class="feed-content">${escHtml(p.content)}</div>
      <div class="feed-time">${fmtDate(p.created_at)}</div>
      ${p.admin_reply
        ? `<div class="feed-reply"><div class="feed-reply-label">답변 완료</div>${escHtml(p.admin_reply)}</div>`
        : `<div class="reply-wrap"><input id="ar-${p.id}" class="reply-input" placeholder="답변 입력..."><button class="reply-btn" onclick="sendReply(${p.id})">답변 전송</button></div>`}
    </div>`).join('');
}

async function sendReply(postId) {
  const input = $(`ar-${postId}`);
  const txt = input?.value.trim();
  if (!txt) return showToastMsg('답변 내용을 입력해주세요.');
  const p = feedPosts.find(x => x.id === postId); if (!p) return;
  p.admin_reply = txt;
  if (!OFFLINE) await sb.from('feed_posts').update({ admin_reply: txt, replied_at: new Date().toISOString() }).eq('id', postId);
  renderAdminFeed();
}

async function postNotice() {
  const title = val('n-title'), body = val('n-body'); if (!title||!body) return;
  const n = { id: Date.now(), title, body, created_at: new Date().toISOString(), is_unread: true };
  if (!OFFLINE) {
    const { data } = await sb.from('notices').insert({ title, body, created_by: cu.id }).select('*').single();
    if (data) { n.id=data.id; n.created_at=data.created_at; }
  } else { notices.unshift(n); renderNotices(); }
  $('n-title').value=''; $('n-body').value='';
  toast('notice-toast');
}

// ══════════════════════════════════════════════════
//  엑셀 업로드 — 실제 양식 파싱
//  형식: 1행=헤더(이름, 1(금), 2(토), ...), 2행~=각 인원별 근무
//  셀값: "[오전]자막", "[새벽]설교" 등 — 그대로 저장
// ══════════════════════════════════════════════════
function dragOver(e)  { e.preventDefault(); $('upload-zone').classList.add('drag'); }
function dragLeave()  { $('upload-zone').classList.remove('drag'); }
function dropFile(e)  { e.preventDefault(); $('upload-zone').classList.remove('drag'); parseExcelFile(e.dataTransfer.files[0]); }
function handleExcelFile(inp) { const f = inp.files[0]; if (f) parseExcelFile(f); inp.value=''; }

function parseExcelFile(file) {
  const reader = new FileReader();
  reader.onload = e => {
    try {
      const wb = XLSX.read(new Uint8Array(e.target.result), { type:'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json(ws, { header:1, defval:null });
      processExcelRows(rows, file.name, wb.SheetNames[0]);
    } catch(err) { showExcelErr('파일 읽기 오류: '+err.message); }
  };
  reader.readAsArrayBuffer(file);
}

function processExcelRows(rows, fileName, sheetName) {
  if (!rows || rows.length < 2) { showExcelErr('데이터가 없거나 형식이 맞지 않습니다.'); return; }

  // 연/월 파싱 — 시트명 또는 파일명에서
  let year = curY, month = curM + 1;
  const srcStr = sheetName + ' ' + fileName;
  const ymM = srcStr.match(/(\d{4})[년\s_-]*(\d{1,2})[월\s_-]/);
  if (ymM) { year = parseInt(ymM[1]); month = parseInt(ymM[2]); }

  // 1행: 헤더 — "이름", "1(금)", "2(토)", ...
  const header = rows[0];
  const nameColIdx = header.findIndex(h => h && String(h).trim() === '이름');
  if (nameColIdx < 0) { showExcelErr('"이름" 열을 찾을 수 없습니다. 첫 번째 열이 "이름"이어야 합니다.'); return; }

  // 날짜 열 파싱: "1(금)" → 1, "15(월)" → 15
  const dateCols = []; // [{ colIdx, day }]
  header.forEach((h, i) => {
    if (i === nameColIdx) return;
    if (h == null) return;
    const m = String(h).match(/^(\d{1,2})/);
    if (m) {
      const day = parseInt(m[1]);
      if (day >= 1 && day <= 31) dateCols.push({ colIdx: i, day });
    }
  });

  if (!dateCols.length) { showExcelErr('날짜 열을 찾을 수 없습니다. "1(금)", "2(토)" 형식이어야 합니다.'); return; }

  // 2행~: 각 인원 근무 파싱
  const result = {}; // { "이름": { "날짜": "근무유형" } }
  const allDutyTypes = new Set();

  rows.slice(1).forEach(row => {
    if (!row || row.every(v => v == null)) return;
    const name = String(row[nameColIdx] || '').trim();
    if (!name) return;

    result[name] = {};
    dateCols.forEach(({ colIdx, day }) => {
      const v = row[colIdx];
      if (v == null || v === '') return;
      const typeStr = String(v).trim();
      if (typeStr) {
        result[name][String(day)] = typeStr;
        allDutyTypes.add(typeStr);
      }
    });
  });

  const names = Object.keys(result);
  if (!names.length) { showExcelErr('근무자 데이터를 찾을 수 없습니다.'); return; }

  parsedExcel = { year, month, data: result };
  showExcelPreview(result, year, month, names, dateCols, allDutyTypes);
}

function showExcelPreview(result, year, month, names, dateCols, allDutyTypes) {
  $('upload-zone').style.display = 'none';
  $('excel-preview').style.display = 'block';
  $('excel-info').textContent = `${year}년 ${month}월 · 근무자 ${names.length}명 · 근무 유형 ${allDutyTypes.size}종`;

  // 미리보기 테이블
  let thead = '<tr><th>이름</th>';
  dateCols.forEach(({ day }) => thead += `<th>${day}</th>`);
  thead += '</tr>';

  const tbody = names.map(name => {
    const d = result[name];
    let row = `<tr><td style="font-weight:600;text-align:left;padding-left:8px;white-space:nowrap">${name}</td>`;
    dateCols.forEach(({ day }) => {
      const v = d[String(day)] || '';
      // 유형별 간단 표시
      const short = v ? v.replace(/\[|\]/g,'').replace(/\].*$/, '') : '';
      row += `<td class="${v?'hl':''}" title="${v}">${short}</td>`;
    });
    return row + '</tr>';
  }).join('');

  $('preview-table').innerHTML = `<thead>${thead}</thead><tbody>${tbody}</tbody>`;
  $('parse-summary').innerHTML = `<b>근무자:</b> ${names.join(', ')}<br><b>근무 유형:</b> ${[...allDutyTypes].join(', ')}`;
}

function showExcelErr(msg) {
  clearExcel();
  const t = $('excel-err-toast'); t.textContent = msg; t.style.display='block';
  setTimeout(() => t.style.display='none', 5000);
}
function clearExcel() {
  parsedExcel = null;
  $('upload-zone').style.display='block';
  $('excel-preview').style.display='none';
  $('excel-err-toast').style.display='none';
}

async function applyExcelSchedule() {
  if (!parsedExcel) return;
  const { year, month, data } = parsedExcel;

  scheduleData = data;
  scheduleNames = Object.keys(data);
  curY = year; curM = month - 1;

  if (!OFFLINE) {
    const { error } = await sb.from('schedules').upsert(
      { year, month, data, updated_by: cu.id, updated_at: new Date().toISOString() },
      { onConflict: 'year,month' }
    );
    if (error) { showExcelErr('저장 오류: ' + error.message); return; }
    // 실시간 채널이 모든 유저에게 자동 반영
  }

  clearExcel();
  renderCalendar();
  buildSchedPreview();
  toast('excel-toast');
}

// 현재 적용된 근무표 미리보기 (관리자용)
function buildSchedPreview() {
  const el = $('sched-form');
  if (!scheduleNames.length) {
    el.innerHTML = '<p class="empty-state">업로드된 근무표가 없습니다.</p>';
    return;
  }
  const MN = ['1월','2월','3월','4월','5월','6월','7월','8월','9월','10월','11월','12월'];
  let html = `<div style="font-size:12px;color:#888;margin-bottom:10px">${curY}년 ${MN[curM]} 현재 근무표</div>`;
  html += scheduleNames.map(name => {
    const d = scheduleData[name] || {};
    const days = Object.keys(d).map(Number).sort((a,b)=>a-b);
    const isApproved = allMembers.some(u => u.name === name);
    return `<div class="sched-preview-row">
      <span class="sched-name">${name} ${!isApproved?'<span class="unregistered-tag">미가입</span>':''}</span>
      <span class="sched-days">${days.map(d2=>`<span class="day-chip">${d2}일</span>`).join('')}</span>
    </div>`;
  }).join('');
  el.innerHTML = html;
}

// ══════════════════════════════════════════════════
//  Supabase 전체 로드
// ══════════════════════════════════════════════════
async function loadAll() {
  const [uRes, sRes, nRes, fRes, cRes] = await Promise.all([
    sb.from('app_users').select('*'),
    sb.from('schedules').select('*').eq('year', curY).eq('month', curM + 1).maybeSingle(),
    sb.from('notices').select('*').order('created_at', { ascending: false }),
    sb.from('feed_posts').select('*,app_users(name)').order('created_at', { ascending: false }),
    sb.from('shift_comments').select('*,app_users(name)').eq('year', curY).eq('month', curM + 1),
  ]);

  const allUsers = uRes.data || [];
  allMembers         = allUsers.filter(u => u.status === 'approved');
  window._pendingMembers = allUsers.filter(u => u.status === 'pending');

  scheduleData  = sRes.data?.data || {};
  scheduleNames = Object.keys(scheduleData);

  notices   = (nRes.data || []).map(n => ({ ...n, is_unread: true }));
  feedPosts = (fRes.data || []).map(p => ({ ...p, author_name: p.app_users?.name }));

  shiftComments = {};
  (cRes.data || []).forEach(c => {
    const key = `${c.year}-${c.month}-${c.day}`;
    if (!shiftComments[key]) shiftComments[key] = [];
    if (!shiftComments[key].find(x => x.id === c.id))
      shiftComments[key].push({ ...c, author_name: c.app_users?.name });
    if (!commentLikes[c.id]) commentLikes[c.id] = new Set();
  });
}

// ══════════════════════════════════════════════════
//  화면 전환
// ══════════════════════════════════════════════════
function showScreen(id) { document.querySelectorAll('.screen').forEach(s=>s.classList.remove('active')); $(id).classList.add('active'); }

// ══════════════════════════════════════════════════
//  유틸
// ══════════════════════════════════════════════════
function $(id){ return document.getElementById(id); }
function val(id){ return ($(id)?.value||'').trim(); }
function hide(id){ $(id).style.display='none'; }
function showErr(el, msg){ el.textContent=msg; el.style.display='block'; }
function toast(id){ const e=$(id); if(!e)return; e.style.display='block'; setTimeout(()=>e.style.display='none',3000); }
function showToastMsg(msg){
  let el=$('g-toast');
  if(!el){el=document.createElement('div');el.id='g-toast';el.style.cssText='position:fixed;bottom:100px;left:50%;transform:translateX(-50%);background:rgba(26,26,24,.9);color:#fff;padding:10px 20px;border-radius:20px;font-size:13px;z-index:999;opacity:0;transition:opacity .2s;white-space:nowrap';document.body.appendChild(el);}
  el.textContent=msg; el.style.opacity='1';
  setTimeout(()=>el.style.opacity='0', 2200);
}
function escHtml(s){ return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
function fmtDate(s){ if(!s)return''; try{const d=new Date(s);return`${d.getFullYear()}.${String(d.getMonth()+1).padStart(2,'0')}.${String(d.getDate()).padStart(2,'0')}`;}catch{return'';} }
