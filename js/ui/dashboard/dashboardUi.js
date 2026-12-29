/** Dashboard UI — coach, KPIs, home screen, goal cards */
function openDashboardCustomize(){
  _showDashCustomize=true;
  renderHomeScreen();
}
function closeDashboardCustomize(){
  _showDashCustomize=false;
  const host=document.getElementById('dashCustomizeHost');
  if(host)host.innerHTML='';
  renderHomeScreen();
}
function toggleDashWidget(id,on){
  const L=dashLayout();
  if(L.widgets[id]===undefined)return;
  L.widgets[id]=!!on;
  saveDashboardLayout(L);
  renderDashboardCustomizeModal();
  renderHomeScreen();
}
function moveDashListItem(listKey,id,dir){
  const L=dashLayout();
  const list=Array.isArray(L[listKey])?[...L[listKey]]:[];
  const i=list.indexOf(id);
  if(i<0)return;
  const j=i+dir;
  if(j<0||j>=list.length)return;
  list.splice(i,1);
  list.splice(j,0,id);
  L[listKey]=list;
  saveDashboardLayout(L);
  renderDashboardCustomizeModal();
  renderHomeScreen();
}
function renderDashboardCustomizeModal(){
  const host=document.getElementById('dashCustomizeHost');
  if(!host||!_showDashCustomize)return;
  const L=dashLayout();
  const sectionItems=L.sectionOrder.map((id,i)=>{
    const lbl=id==='bottom'?'Bottom row (weak areas, activity, actions)':(DASH_WIDGET_DEFS.find(w=>w.id===id)?.label||id);
    const on=L.widgets[id]!==false;
    const chk=id==='bottom'?'':('<input type="checkbox"'+(on?' checked':'')+' onchange="toggleDashWidget(\''+id+'\',this.checked)">');
    return'<div class="dash-custom-item"><label>'+chk+'<span>'+esc(lbl)+'</span></label><div class="dash-custom-move"><button type="button" '+(i===0?'disabled':'')+' onclick="moveDashListItem(\'sectionOrder\',\''+id+'\',-1)" aria-label="Move up">▲</button><button type="button" '+(i===L.sectionOrder.length-1?'disabled':'')+' onclick="moveDashListItem(\'sectionOrder\',\''+id+'\',1)" aria-label="Move down">▼</button></div></div>';
  }).join('');
  const bottomItems=L.bottomOrder.map((id,i)=>{
    const lbl=DASH_WIDGET_DEFS.find(w=>w.id===id)?.label||id;
    return'<div class="dash-custom-item"><label><input type="checkbox"'+(L.widgets[id]?' checked':'')+' onchange="toggleDashWidget(\''+id+'\',this.checked)"><span>'+esc(lbl)+'</span></label><div class="dash-custom-move"><button type="button" '+(i===0?'disabled':'')+' onclick="moveDashListItem(\'bottomOrder\',\''+id+'\',-1)">▲</button><button type="button" '+(i===L.bottomOrder.length-1?'disabled':'')+' onclick="moveDashListItem(\'bottomOrder\',\''+id+'\',1)">▼</button></div></div>';
  }).join('');
  const kpiItems=L.kpiOrder.map((id,i)=>{
    const lbl=DASH_KPI_DEFS.find(k=>k.id===id)?.label||id;
    return'<div class="dash-custom-item"><span style="flex:1;font-size:13px;font-weight:600;color:var(--text)">'+esc(lbl)+'</span><div class="dash-custom-move"><button type="button" '+(i===0?'disabled':'')+' onclick="moveDashListItem(\'kpiOrder\',\''+id+'\',-1)">▲</button><button type="button" '+(i===L.kpiOrder.length-1?'disabled':'')+' onclick="moveDashListItem(\'kpiOrder\',\''+id+'\',1)">▼</button></div></div>';
  }).join('');
  host.innerHTML='<div class="dash-custom-backdrop" onclick="if(event.target===this)closeDashboardCustomize()"><div class="dash-custom-panel" role="dialog" aria-labelledby="dashCustomTitle"><h2 id="dashCustomTitle">Customize dashboard</h2><p class="dash-custom-lede">Show or hide sections and set their order. Drag goal cards on the dashboard to reorder them.</p><p class="dash-custom-seclbl">Sections</p><div class="dash-custom-list">'+sectionItems+'</div><p class="dash-custom-seclbl">Bottom row panels</p><div class="dash-custom-list">'+bottomItems+'</div><p class="dash-custom-seclbl">Metric order</p><div class="dash-custom-list">'+kpiItems+'</div><p class="dash-custom-note">Tip: use the ⋮⋮ handle on each goal card to drag and reorder your exam goals.</p><div class="dash-custom-actions"><button type="button" class="btn-start" onclick="closeDashboardCustomize()">Done</button><button type="button" class="btn-dash-ghost" onclick="resetDashboardLayout()">Reset defaults</button></div></div></div>';
}
function resetDashboardLayout(){
  saveDashboardLayout(defaultDashboardLayout());
  renderDashboardCustomizeModal();
  renderHomeScreen();
  lcToast('Dashboard layout reset','success');
}
function onGoalDragStart(e,id){
  _goalDragId=id;
  e.dataTransfer.setData('text/plain',id);
  e.dataTransfer.effectAllowed='move';
  const card=e.target.closest('.goal-card');
  if(card)card.classList.add('dragging');
}
function onGoalDragEnd(e){
  document.querySelectorAll('.goal-card').forEach(c=>c.classList.remove('drag-over','dragging'));
  _goalDragId=null;
}
function onGoalDragOver(e){
  e.preventDefault();
  e.dataTransfer.dropEffect='move';
  const card=e.currentTarget;
  if(card&&!card.classList.contains('dashed'))card.classList.add('drag-over');
}
function onGoalDragLeave(e){
  e.currentTarget.classList.remove('drag-over');
}
function onGoalDrop(e,toId){
  e.preventDefault();
  e.stopPropagation();
  const from=_goalDragId||e.dataTransfer.getData('text/plain');
  e.currentTarget.classList.remove('drag-over');
  if(!from||from===toId)return;
  const order=orderedGoalIds();
  const fi=order.indexOf(from),ti=order.indexOf(toId);
  if(fi<0||ti<0)return;
  order.splice(fi,1);
  order.splice(ti,0,from);
  const L=dashLayout();
  L.goalOrder=order;
  saveDashboardLayout(L);
  renderHomeScreen();
}
function selectDashboardGoal(id){
  const goal=S.goals.find(g=>g.id===id);
  if(!goal)return;
  S.activeGoalId=id;
  syncGoalToProfile(goal);
  saveGoals();
  renderHomeScreen();
}
function renderDashboardCoachHtml(goal){
  const act=getRecommendedActionForGoal(goal);
  _coachAction=act.run;
  if(typeof MasteryView!=='undefined')return MasteryView.renderRecommendedExamCardHtml(goal,{variant:'dashboard'});
  return'<div class="dash-coach">'+
    '<div class="dash-coach-ico" aria-hidden="true">🚀</div>'+
    '<div class="dash-coach-body">'+
      '<div class="dash-eyebrow">Recommended next step for '+esc(goalLabel(goal))+'</div>'+
      '<h2>'+esc(act.title)+'</h2>'+
      '<p>'+esc(act.desc)+'</p>'+
      '<div class="dash-coach-actions">'+
        '<button type="button" class="btn-sm accent dash-coach-cta" onclick="runRecommendedAction()">'+esc(act.cta)+'</button>'+
        '<button type="button" class="btn-sm dash-coach-ws" onclick="openGoal(\''+esc(goal.id)+'\')">Open workspace →</button>'+
      '</div>'+
    '</div>'+
    '<div class="dash-coach-art" aria-hidden="true"><svg width="120" height="90" viewBox="0 0 120 90" fill="none"><circle cx="78" cy="45" r="34" stroke="var(--brand)" stroke-width="2" opacity=".25"/><circle cx="78" cy="45" r="22" stroke="var(--brand)" stroke-width="2" opacity=".45"/><circle cx="78" cy="45" r="10" fill="var(--brand)"/><path d="M14 70 L74 47" stroke="var(--accent2,var(--brand))" stroke-width="3" stroke-linecap="round"/><path d="M70 41 l10 6 -4 -11z" fill="var(--accent2,var(--brand))"/></svg></div>'+
  '</div>';
}
function renderDashboardKpiTile(id,goal){
  const words=deckForGoal(goal).length;
  // QA #9/#60: this counted practice mode only (0) while Exams and Progress counted every result.
  const practice=(typeof examHistoryForGoal==='function'?examHistoryForGoal(goal):historyForGoal(goal)).length;
  const wordDelta=getKpiDelta('words',goal);
  const practiceDelta=getKpiDelta('practice',goal);
  const streak=getStudyStreak();
  const monthTime=formatStudyDuration(getStudyMonthTime());
  const streakNote=streak===1?'day in a row':streak>1?'days in a row':'Start today';
  if(id==='words')return'<div class="dash-kpi"><div class="dash-kpi-top"><span class="dash-kpi-label">Words saved</span><span>📖</span></div><div class="dash-kpi-val">'+words+'</div>'+(wordDelta?'<div class="dash-kpi-delta">'+esc(wordDelta)+'</div>':'')+'</div>';
  if(id==='practice')return'<div class="dash-kpi"><div class="dash-kpi-top"><span class="dash-kpi-label">Exams completed</span><span>📝</span></div><div class="dash-kpi-val">'+practice+'</div>'+(practiceDelta?'<div class="dash-kpi-delta">'+esc(practiceDelta)+'</div>':'')+'</div>';
  if(id==='streak')return'<div class="dash-kpi"><div class="dash-kpi-top"><span class="dash-kpi-label">Study streak</span><span>🔥</span></div><div class="dash-kpi-val">'+streak+'</div><div class="dash-kpi-note">'+esc(streakNote)+'</div></div>';
  if(id==='time')return'<div class="dash-kpi"><div class="dash-kpi-top"><span class="dash-kpi-label">Time studied</span><span>⏱</span></div><div class="dash-kpi-val">'+esc(monthTime)+'</div><div class="dash-kpi-note">This month</div></div>';
  return'';
}
function renderDashboardKpisHtml(goal){
  const L=dashLayout();
  const tiles=L.kpiOrder.map(id=>renderDashboardKpiTile(id,goal)).join('');
  return'<div class="dash-kpi-row">'+tiles+'</div>';
}
function masteryBadgeClass(level){
  if(level==='solid')return'var(--green)';
  if(level==='developing')return'var(--amber)';
  if(level==='weak')return'var(--red)';
  return'var(--text-muted)';
}
function renderDashboardWeakAreasHtml(goal){
  const body=typeof MasteryView!=='undefined'
    ?MasteryView.renderWeakAreasSnippetHtml(goal,{limit:4})
    :(function(){
      const summary=typeof getMasterySummaryForGoal==='function'?getMasterySummaryForGoal(goal):null;
      if(summary?.weakGrammar?.length||summary?.weakTopics?.length){
        const rows=[...(summary.weakGrammar||[]),...(summary.weakTopics||[])].slice(0,4);
        return rows.map(r=>'<div class="dash-skill"><div class="dash-skill-top"><span>'+esc(r.tag)+'</span><span style="color:'+masteryBadgeClass(r.mastery)+'">'+r.accuracy+'% · '+esc(r.mastery)+'</span></div><div class="dash-bar"><i style="width:'+r.accuracy+'%;background:'+masteryBadgeClass(r.mastery)+'"></i></div></div>').join('');
      }
      return'<p style="font-size:12px;font-weight:600;color:var(--text-muted);margin:0">Complete a practice exam to identify weak areas.</p>';
    })();
  return'<div class="dash-panel"><h3>Weak areas ('+esc(goalLabel(goal))+')</h3>'+body+
    '<button type="button" class="dash-panel-link" onclick="openMasteryForGoal(\''+esc(goal.id)+'\')">View mastery breakdown →</button></div>';
}
function renderDashboardActivityHtml(goal){
  let acts=typeof ActivityTrack!=='undefined'?ActivityTrack.activityForGoal(S.activityLog,goal).slice(0,3):[];
  if(!acts.length){
    acts=historyForGoal(goal).slice(0,3).map(h=>({type:'exam',label:(h.mode==='practice'?'Practice exam':'Official exam')+' · '+(h.topic||''),score:h.score,ts:Date.parse(h.date)||h.id}));
  }
  const body=acts.length?acts.map(a=>{
    const ic=typeof ActivityTrack!=='undefined'?ActivityTrack.activityIcon(a.type):'📝';
    const sub=a.score!=null?'Score: '+a.score+'%':a.sec?formatStudyDuration(a.sec):'';
    const when=a.ts?formatScoreAge(new Date(a.ts).toISOString()):'';
    return'<div class="dash-act"><div class="dash-act-ico">'+ic+'</div><div class="dash-act-body"><div class="dash-act-title">'+esc(typeof ActivityTrack!=='undefined'&&ActivityTrack.prettyLabel?ActivityTrack.prettyLabel(a.label||'Study session'):(a.label||'Study session'))+'</div>'+(sub?'<div class="dash-act-sub">'+esc(sub)+'</div>':'')+'</div><div class="dash-act-time">'+esc(when)+'</div></div>';
  }).join(''):'<p style="font-size:12px;font-weight:600;color:var(--text-muted);margin:0">No activity yet — your first practice will show up here.</p>';
  return'<div class="dash-panel"><h3>Recent activity ('+esc(goalLabel(goal))+')</h3>'+body+
    '<button type="button" class="dash-panel-link" onclick="openGoalWorkspace(\''+esc(goal.id)+'\',\'progress\')">View all activity →</button></div>';
}
function runDashboardReview(goalId){
  const goal=S.goals.find(g=>g.id===goalId);
  if(!goal)return;
  prepGoalContext(goal);
  const latest=historyForGoal(goal).find(h=>h.correction);
  if(latest)openMistakeReview(latest.id);
  else openGoalWorkspace(goal.id,'progress');
}
function dashQuickPersonalized(goalId){
  const _goal=S.goals.find(g=>g.id===goalId);
  if(typeof LcAnalytics!=='undefined'&&_goal)LcAnalytics.trackPersonalizedPracticeViewed({lang:_goal.subject,level:_goal.level,surface:'dashboard'});
  prepGoalContext(_goal);
  openGoalWorkspace(goalId,'exams');
  openExamConfigurator(goalId);
}
function dashQuickFlashcards(goalId){
  prepGoalContext(S.goals.find(g=>g.id===goalId));
  openDeckHub(goalId);
}
function dashQuickQuiz(goalId){
  const goal=S.goals.find(g=>g.id===goalId);
  if(!goal)return;
  prepGoalContext(goal);
  const mod=goal.subject==='de'?'lesen':'reading';
  startQuickForGoal(goalId,mod);
}
function renderDashboardQuickActionsHtml(goal){
  const gid=esc(goal.id);
  const persAllowed=typeof isPersonalizedAllowed!=='function'||isPersonalizedAllowed(goal.subject,goal.level);
  const quickAllowed=typeof isQuickModuleAllowed!=='function'||isQuickModuleAllowed(goal.subject,goal.level);
  const personalRow=persAllowed
    ?'<div class="dash-qa" onclick="dashQuickPersonalized(\''+gid+'\')"><div class="dash-qa-ico" style="background:rgba(6,182,212,.12);color:var(--teal)">⚡</div><div class="dash-qa-body"><div class="dash-qa-title">Practice with words</div><div class="dash-qa-sub">Create exam using your words</div></div><span class="dash-qa-go">→</span></div>'
    :'';
  const quizRow=quickAllowed
    ?'<div class="dash-qa" onclick="dashQuickQuiz(\''+gid+'\')"><div class="dash-qa-ico" style="background:rgba(16,185,129,.1);color:var(--green)">✓</div><div class="dash-qa-body"><div class="dash-qa-title">Quick quiz</div><div class="dash-qa-sub">Test yourself quickly</div></div><span class="dash-qa-go">→</span></div>'
    :'';
  return'<div class="dash-panel"><h3>Quick actions</h3>'+
    '<div class="dash-qa" onclick="runDashboardReview(\''+gid+'\')"><div class="dash-qa-ico" style="background:var(--brand-light);color:var(--brand)">📋</div><div class="dash-qa-body"><div class="dash-qa-title">Review & mistakes</div><div class="dash-qa-sub">See words from your mistakes</div></div><span class="dash-qa-go">→</span></div>'+
    personalRow+
    '<div class="dash-qa" onclick="dashQuickFlashcards(\''+gid+'\')"><div class="dash-qa-ico" style="background:rgba(245,158,11,.12);color:var(--amber)">🗂</div><div class="dash-qa-body"><div class="dash-qa-title">Flashcards</div><div class="dash-qa-sub">Study with spaced repetition</div></div><span class="dash-qa-go">→</span></div>'+
    quizRow+
  '</div>';
}
function renderDashboardFootHtml(){
  return'<div class="dash-foot"><div class="dash-foot-l"><div class="dash-foot-ico">🎯</div><p><b>Keep going!</b> Consistency is the key. A little every day brings you closer to your goal.</p></div></div>';
}
function renderDashboardBottomHtml(goal){
  const L=dashLayout();
  const panels={weak:renderDashboardWeakAreasHtml(goal),activity:renderDashboardActivityHtml(goal),quick:renderDashboardQuickActionsHtml(goal)};
  const html=L.bottomOrder.filter(id=>L.widgets[id]&&panels[id]).map(id=>'<div class="dash-panel-wrap">'+panels[id]+'</div>').join('');
  if(!html)return'';
  return'<div class="dash-bottom-row">'+html+'</div>';
}
function renderDashboardBodyHtml(goal){
  const L=dashLayout();
  const sections={coach:()=>renderDashboardCoachHtml(goal),kpis:()=>renderDashboardKpisHtml(goal),bottom:()=>renderDashboardBottomHtml(goal),foot:()=>renderDashboardFootHtml()};
  return L.sectionOrder.map(sec=>{
    if(sec==='bottom')return L.widgets.weak||L.widgets.activity||L.widgets.quick?sections.bottom():'';
    if(!L.widgets[sec])return'';
    return sections[sec]?sections[sec]():'';
  }).join('');
}
function showAddGoalWizard(){
  _showGoalWizard=true;
  _editingGoalId=null;
  _goalWizard.subject='de';
  _goalWizard.level=typeof LevelAvailability!=='undefined'?LevelAvailability.firstSelectableLevel('de'):'B1';
  _goalWizard.examDate='';
  renderHomeScreen();
}
function cancelGoalWizard(){
  _showGoalWizard=false;
  _editingGoalId=null;
  renderHomeScreen();
}
function selectWizSubject(subject){
  _goalWizard.subject=subject;
  const curStatus=typeof LevelAvailability!=='undefined'?LevelAvailability.getLevelUiStatus(subject,_goalWizard.level):'ready';
  if(curStatus==='soon'){
    _goalWizard.level=typeof LevelAvailability!=='undefined'?LevelAvailability.firstSelectableLevel(subject):'B1';
  }
  renderHomeScreen();
}
function wizLevelsFor(subject){
  if(typeof LibraryCatalog!=='undefined')return LibraryCatalog.advertisedLevels(subject||'de');
  return['A1','A2','B1','B2','C1','C2'];
}
function wizSelectableLevels(subject){
  if(typeof LevelAvailability!=='undefined')return LevelAvailability.selectableLevels(subject||'de');
  if(typeof LibraryCatalog!=='undefined')return LibraryCatalog.selectableLevels(subject||'de');
  return wizLevelsFor(subject);
}
function wizLevelStatus(subject,level){
  if(typeof LibraryCatalog!=='undefined'&&LibraryCatalog.getLevelUiStatus)return LibraryCatalog.getLevelUiStatus(subject,level);
  if(typeof LevelAvailability!=='undefined')return LevelAvailability.getLevelUiStatus(subject,level);
  return'ready';
}
function wizLevelRangeLabel(subject){
  const lv=wizSelectableLevels(subject);
  if(!lv.length)return'Coming soon';
  return lv.length===1?lv[0]+' · official format':lv[0]+'–'+lv[lv.length-1]+' · official format';
}
function selectWizLevel(level){
  if(wizLevelStatus(_goalWizard.subject,level)==='soon'){
    if(typeof openLevelSoonNotify==='function')openLevelSoonNotify(_goalWizard.subject,level);
    return;
  }
  _goalWizard.level=level;
  renderHomeScreen();
}
function submitGoalWizard(){
  if(wizLevelStatus(_goalWizard.subject,_goalWizard.level)==='soon'){
    if(typeof openLevelSoonNotify==='function')openLevelSoonNotify(_goalWizard.subject,_goalWizard.level);
    return;
  }
  const date=_goalWizard.examDate?String(_goalWizard.examDate).trim():null;
  if(_editingGoalId){
    updateGoal(_editingGoalId,{subject:_goalWizard.subject,level:_goalWizard.level,examDate:date||null});
    return;
  }
  const _isFirstGoal = !(S.goals && S.goals.length);
  createGoal({subject:_goalWizard.subject,level:_goalWizard.level,examDate:date||null});
  if(typeof LcAnalytics!=='undefined'){
    LcAnalytics.trackCertificationSelected({lang:_goalWizard.subject,level:_goalWizard.level,surface:'goal_wizard'});
    if(_isFirstGoal) LcAnalytics.trackOnboardingCompleted({lang:_goalWizard.subject,level:_goalWizard.level,surface:'goal_wizard'});
  }
}
function renderGoalWizardHtml(isFirst){
  const w=_goalWizard;
  const cancelBtn=isFirst?'':`<button type="button" class="goal-wiz-cancel" onclick="cancelGoalWizard()">Cancel</button>`;
  const intro=isFirst?`<div class="goal-empty"><h1 class="goal-h1">Let's set up your first exam goal</h1><p class="goal-lede">Tell us which certification you're preparing for. You can add more later.</p></div>`:(_editingGoalId?`<div class="goal-empty"><h1 class="goal-h1">Edit exam goal</h1><p class="goal-lede">Update certification, level, or exam date.</p></div>`:'');
  return`${intro}
  <div class="goal-wiz goal-card" style="cursor:default">
    <p class="goal-step">Step 1 · Which exam?</p>
    <div class="goal-tiles">
      <div class="goal-tile${w.subject==='de'?' sel':''}" onclick="selectWizSubject('de')"><span class="goal-pill">German</span><h3>Goethe-Institut</h3><span>${wizLevelRangeLabel('de')}</span></div>
      <div class="goal-tile${w.subject==='en'?' sel':''}" onclick="selectWizSubject('en')"><span class="goal-pill">English</span><h3>Cambridge English</h3><span>${wizLevelRangeLabel('en')}</span></div>
      <div class="goal-tile${w.subject==='es'?' sel':''}" onclick="selectWizSubject('es')"><span class="goal-pill">Spanish</span><h3>DELE · Cervantes</h3><span>${wizLevelRangeLabel('es')}</span></div>
    </div>
    <p class="goal-step">Step 2 · Which level?</p>
    <div class="goal-levels">${wizLevelsFor(w.subject).map(l=>{const st=wizLevelStatus(w.subject,l);const soon=st==='soon';return`<span class="goal-lvl${w.level===l&&!soon?' sel':''}${soon?' goal-lvl--soon':''}" onclick="${soon?`openLevelSoonNotify('${w.subject}','${l}')`:`selectWizLevel('${l}')`}">${l}${soon?'<small class="goal-lvl-soon">Coming soon</small>':''}</span>`;}).join('')}</div>
    <p class="goal-step">Step 3 · Exam date <span class="goal-opt-note">(optional — powers your countdown)</span></p>
    <input type="date" class="goal-date" id="wizExamDate" value="${esc(w.examDate||'')}" aria-describedby="wizExamDateEcho" oninput="_goalWizard.examDate=this.value;var e=document.getElementById('wizExamDateEcho');if(e)e.textContent=this.value?new Date(this.value+'T12:00:00').toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'long',year:'numeric'}):''" onchange="_goalWizard.examDate=this.value">
    <p class="note" id="wizExamDateEcho" aria-live="polite">${w.examDate?esc(new Date(w.examDate+'T12:00:00').toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'long',year:'numeric'})):''}</p>
    <div class="goal-wiz-actions">
      <button type="button" class="btn-start" style="width:100%;max-width:none;margin:0" onclick="submitGoalWizard()">${_editingGoalId?'Save changes →':'Create exam goal →'}</button>
      ${cancelBtn}
    </div>
  </div>`;
}
function goalCardCertName(goal){
  const meta=typeof SubjectMeta!=='undefined'?SubjectMeta.get(goal.subject):null;
  return meta?meta.cert:goalLabel(goal);
}
function readinessRingSvgDash(pct,hasData,examCount){
  const r=14;
  const circ=2*Math.PI*r;
  const early=typeof readinessIsEarlyDays==='function'?readinessIsEarlyDays(pct,examCount):false;
  const showPct=hasData&&!early;
  const off=showPct?circ*(1-Math.min(100,Math.max(0,pct))/100):circ;
  const col=typeof readinessRingColor==='function'?readinessRingColor(pct,hasData,examCount):'var(--border)';
  return'<svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="'+r+'" fill="none" stroke="var(--border)" stroke-width="3"/><circle cx="16" cy="16" r="'+r+'" fill="none" stroke="'+col+'" stroke-width="3" stroke-linecap="round" stroke-dasharray="'+circ.toFixed(2)+'" stroke-dashoffset="'+off.toFixed(2)+'" transform="rotate(-90 16 16)"/></svg>';
}
function goalCardIconHtml(){
  return'<span class="goal-card-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg></span>';
}
function goalDateBannerHtml(goal,gid){
  const calSvg='<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>';
  if(goal.examDate){
    return'<div class="goal-date-banner goal-date-banner--set"><span class="goal-date-banner-ico">'+calSvg+'</span><div class="goal-date-banner-text"><strong>'+esc(formatGoalExamDate(goal))+'</strong><span>Tap edit to change date</span></div></div>';
  }
  return'<button type="button" class="goal-date-banner" onclick="event.stopPropagation();editGoal(\''+gid+'\')"><span class="goal-date-banner-ico">'+calSvg+'</span><div class="goal-date-banner-text"><strong>No exam date set</strong><span>Add an exam date to keep track</span></div></button>';
}
function renderGoalCardHtml(goal){
  const gid=esc(goal.id);
  const pct=getReadinessPctForGoal(goal);
  // QA #40: counted quick-module parts too, so a new goal skipped "Getting started" and showed
  // a readiness computed from exam results only. Same list as the percentage.
  const histLen=examHistoryForGoal(goal).length;
  const hasData=histLen>0;
  const days=goal.examDate?daysUntilExam(goal.examDate):null;
  const cap=readinessRingCaption(pct,hasData,histLen);
  const readinessVal=cap==='—'?'Getting started':cap;
  // QA #10: a past exam date showed "0 days left"; say it passed and offer to change it.
  const daysBlock=goal.examDate&&days<0
    ?`<button type="button" class="goal-date-btn goal-days--past" onclick="event.stopPropagation();editGoal('${gid}')" title="Exam date passed — set a new date" aria-label="Exam date passed — set a new date"><div class="goal-days-n">—</div><div class="goal-days-l">date passed</div></button>`
    :goal.examDate
    ?`<div class="goal-days"><div class="goal-days-n">${Math.max(0,days)}</div><div class="goal-days-l">${days===0?'exam today':days===1?'day left':'days left'}</div></div>`
    :`<button type="button" class="goal-date-btn" onclick="event.stopPropagation();editGoal('${gid}')" title="Set your exam date" aria-label="Set your exam date"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg><span>Pick a date</span></button>`;
  const active=S.activeGoalId===goal.id;
  const drag=S.goals.length>1?`<span class="goal-drag-handle" draggable="true" ondragstart="onGoalDragStart(event,'${gid}')" ondragend="onGoalDragEnd(event)" title="Drag to reorder" aria-label="Drag to reorder" onclick="event.stopPropagation()">⋮⋮</span>`:'';
  const dragCls=S.goals.length>1?' has-drag':'';
  return`<div class="goal-card${dragCls}${active?' active':''}" onclick="selectDashboardGoal('${gid}')" role="button" tabindex="0" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();selectDashboardGoal('${gid}');}" ondragover="onGoalDragOver(event)" ondragleave="onGoalDragLeave(event)" ondrop="onGoalDrop(event,'${gid}')">
    ${drag}
    <div class="goal-card-inner">
      ${goalCardIconHtml()}<div class="goal-head"><span class="goal-name">${esc(goalCardCertName(goal))}</span><div class="goal-badges"><span class="goal-pill goal-pill--level">${esc(goal.level||'')}</span><span class="goal-pill">${goalPill(goal.subject)}</span></div></div>
      <div class="goal-card-tools">
        <button type="button" class="goal-card-tool" title="Edit goal" aria-label="Edit goal" onclick="event.stopPropagation();editGoal('${gid}')"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg></button>
        <button type="button" class="goal-card-tool goal-card-tool--danger" title="Remove goal" aria-label="Remove goal" onclick="event.stopPropagation();confirmDeleteGoal('${gid}')"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button>
      </div>
      ${goalDateBannerHtml(goal,gid)}
      <div class="goal-ring goal-ring--dash">${readinessRingSvgDash(pct,hasData,histLen)}</div>
      <div class="goal-readiness-text"><span class="goal-readiness-val">${esc(readinessVal)}</span><span class="goal-readiness-lbl">Readiness</span></div>
      ${daysBlock}
      <div class="goal-card-foot"><button type="button" class="goal-open" onclick="event.stopPropagation();openGoal('${gid}')">Open workspace<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><path d="M15 3h6v6"/><path d="M10 14 21 3"/></svg></button></div>
    </div>
  </div>`;
}
function renderGoalCardsRow(){
  const cards=orderedGoals().map(g=>renderGoalCardHtml(g)).join('');
  const addCard=`<div class="goal-card dashed" onclick="showAddGoalWizard()"><span class="goal-add-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></span><b>Add exam goal</b><p>Set a new goal to start your preparation</p></div>`;
  return'<div class="goal-row">'+cards+addCard+'</div>';
}
function renderHomeScreen(){
  const area=document.getElementById('homeGoalArea');
  if(!area)return;
  if(typeof LevelAvailability!=='undefined'&&LevelAvailability.getLevelUiStatus(_goalWizard.subject,_goalWizard.level)==='soon'){
    _goalWizard.level=LevelAvailability.firstSelectableLevel(_goalWizard.subject);
  }
  if(S.goals.length===0){
    _editingGoalId=null;
    area.innerHTML=renderGoalWizardHtml(true);
    return;
  }
  if(S.goals.length===1&&!S.activeGoalId){
    S.activeGoalId=S.goals[0].id;
    syncGoalToProfile(S.goals[0]);
  }
  const dashGoal=dashboardGoal();
  if(!dashGoal)return;
  if(_showGoalWizard){
    area.innerHTML=renderGoalWizardHtml(false)+
      '<div class="dash-sec-head" style="margin-top:16px"><div><h1>Your exam goals</h1></div></div>'+
      renderGoalCardsRow();
    return;
  }
  const head='<div class="dash-sec-head"><div><h1>Your preparation at a glance ✨</h1></div>'+
    '<div class="dash-head-actions"><button type="button" class="btn-dash-ghost'+(_showDashCustomize?' on':'')+'" onclick="openDashboardCustomize()" title="Customize widgets and layout">⚙ Customize dashboard</button>'+
    '<button type="button" class="btn-sm accent" onclick="showAddGoalWizard()">+ Add exam goal</button></div></div>';
  const goalsRow=renderGoalCardsRow();
  area.innerHTML=head+goalsRow+renderDashboardBodyHtml(dashGoal);
  if(_showDashCustomize)renderDashboardCustomizeModal();
}