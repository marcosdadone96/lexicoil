/** Shared microphone recorder for speaking modules — syncs transcript to a textarea. */
const _speakingMicState={};

function speechLangForSubject(subject){
  const ui=typeof examUiStrings==='function'?examUiStrings(subject==='de'?'de':subject==='es'?'es':'en'):{speechLang:'en-GB'};
  return ui.speechLang||'en-GB';
}

// QA #50: the German exam showed this recorder in English and offered two record buttons.
const SPEAK_MIC_TXT={
  de:{err:'Die Aufnahme konnte nicht starten. Prüfen Sie das Mikrofon und die Berechtigung im Browser oder schreiben Sie Ihre Antwort unten.',warn:'Mikrofon nicht verfügbar — schreiben Sie Ihre Antwort unten.',tap:'Tippen Sie auf „Aufnehmen“',rec:'Aufnehmen',stop:'Stopp',recording:'Aufnahme läuft…',done:'Aufnahme beendet',transcript:'Mitschrift',ph:'Ihre gesprochene Antwort…'},
  es:{err:'No se pudo grabar. Revisa el micrófono y el permiso del navegador, o escribe tu respuesta abajo.',warn:'Micrófono no disponible: escribe tu respuesta abajo.',tap:'Pulsa «Grabar»',rec:'Grabar',stop:'Parar',recording:'Grabando…',done:'Grabación terminada',transcript:'Transcripción',ph:'Tu respuesta oral…'},
  en:{err:'Recording could not start. Check your microphone and browser permission, or type your answer below.',warn:'Microphone unavailable — type your answer below.',tap:'Press Record to start',rec:'Record',stop:'Stop',recording:'Recording…',done:'Recording finished',transcript:'Transcript',ph:'Your spoken answer…'},
};
function speakMicTxt(subject){
  const s=String(subject||(typeof S!=='undefined'?(S.examData?.lang||S.subject):'')||'en').toLowerCase();
  return SPEAK_MIC_TXT[s]||SPEAK_MIC_TXT.en;
}

function hasSpeechAPI(){
  return 'webkitSpeechRecognition' in window||'SpeechRecognition' in window;
}

function renderSpeakingMicHtml(fieldId,subject){
  const fid=esc(fieldId);
  const t=speakMicTxt(subject);
  return`<div class="speak-mic-zone" id="speakMicZone_${fid}">
    <div class="speak-mic-warn" id="speakMicWarn_${fid}" style="display:none">${t.warn}</div>
    <div class="speak-mic-ring" id="speakMicRing_${fid}" aria-hidden="true"><span>🎙</span></div>
    <div class="speak-mic-status" id="speakMicStatus_${fid}">${t.tap}</div>
    <div class="speak-mic-timer" id="speakMicTimer_${fid}"></div>
    <div class="speak-mic-wave">${[0,1,2,3,4,5,6].map(i=>`<div class="speak-mic-bar" id="speakMicBar_${fid}_${i}"></div>`).join('')}</div>
    <div class="speak-mic-btns">
      <button type="button" class="btn-sm accent" id="speakMicStart_${fid}" onclick="toggleSpeakingMic('${fid}')">${t.rec}</button>
      <button type="button" class="btn-sm" id="speakMicStop_${fid}" style="display:none" onclick="stopSpeakingMic('${fid}')">${t.stop}</button>
    </div>
    <div class="speak-mic-lbl">${t.transcript}</div>
    <textarea class="write-field" id="${fid}" style="min-height:140px" placeholder="${t.ph}" oninput="typeof updProg==='function'&&updProg()"></textarea>
  </div>`;
}

function initSpeakingMic(fieldId,subject){
  _speakingMicState[fieldId]={recording:false,recognition:null,timer:null,seconds:0,lang:speechLangForSubject(subject),session:null};
  const warn=document.getElementById('speakMicWarn_'+fieldId);
  if(warn&&(!hasSpeechAPI()||/firefox/i.test(navigator.userAgent)))warn.style.display='block';
}

function initSpeakingMicsForExam(examData,subject){
  if(!examData)return;
  const ids=[];
  (examData.sprechenParts||[]).forEach(p=>{if(p.fieldId)ids.push(p.fieldId);});
  if(examData.sprechen)ids.push('speakAns');
  [...new Set(ids)].forEach(id=>initSpeakingMic(id,subject));
}

/**
 * Whole text of one recording, rebuilt from every result so that a repeated event adds nothing.
 * Chrome on Android sends each final as the previous one plus the new words: keep the longest.
 */
function micSessionText(results){
  const norm=t=>t.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu,'').replace(/\s+/g,' ').trim();
  const out=[];
  for(const r of Array.from(results||[])){
    const t=String(r[0]?.transcript||'').replace(/\s+/g,' ').trim();
    if(!t)continue;
    const prev=out.length?norm(out[out.length-1]):'';
    const cur=norm(t);
    if(prev&&(cur===prev||cur.startsWith(prev+' ')))out[out.length-1]=t;
    else out.push(t);
  }
  return out.join(' ');
}

function _syncMicTranscript(fieldId,text){
  const ta=document.getElementById(fieldId);
  if(ta){ta.value=text;if(typeof updProg==='function')updProg();}
}

function toggleSpeakingMic(fieldId){
  const st=_speakingMicState[fieldId];
  if(!st)return;
  if(st.recording)stopSpeakingMic(fieldId);
  else startSpeakingMic(fieldId);
}

function startSpeakingMic(fieldId){
  const st=_speakingMicState[fieldId];
  if(!st)return;
  if(!hasSpeechAPI()){
    const warn=document.getElementById('speakMicWarn_'+fieldId);
    if(warn)warn.style.display='block';
    document.getElementById(fieldId)?.focus();
    return;
  }
  const SpeechRecognition=window.SpeechRecognition||window.webkitSpeechRecognition;
  const rec=new SpeechRecognition();
  rec.lang=st.lang;
  rec.continuous=true;
  rec.interimResults=true;
  const base=(document.getElementById(fieldId)?.value||'').trim();
  let shown=null;
  st.session=rec;
  rec.onresult=(e)=>{
    // The last phrase arrives once more, as final, after Stop: it used to be added twice.
    if(st.session!==rec)return;
    if(!st.recording&&shown!==null&&document.getElementById(fieldId)?.value!==shown)return; // edited by hand since
    shown=[base,micSessionText(e.results)].filter(Boolean).join(' ');
    _syncMicTranscript(fieldId,shown);
  };
  rec.onerror=(e)=>{
    stopSpeakingMic(fieldId);
    // QA #86: without a microphone it said "recording finished" and nothing else.
    if(e.error==='no-speech'||e.error==='aborted')return;
    const msg=speakMicTxt().err;
    const status=document.getElementById('speakMicStatus_'+fieldId);
    if(status)status.textContent=msg;
    lcToast(msg,'warn',6000);
  };
  rec.onend=()=>{if(st.recording&&st.session===rec)stopSpeakingMic(fieldId);};
  try{rec.start();}catch(_){lcToast(speakMicTxt().err,'error',6000);return;}
  st.recognition=rec;
  st.recording=true;
  st.seconds=0;
  document.getElementById('speakMicRing_'+fieldId)?.classList.add('recording');
  const status=document.getElementById('speakMicStatus_'+fieldId);
  if(status){status.textContent=speakMicTxt().recording;status.className='speak-mic-status recording';}
  document.getElementById('speakMicStart_'+fieldId)?.style.setProperty('display','none');
  document.getElementById('speakMicStop_'+fieldId)?.style.setProperty('display','inline-flex');
  for(let i=0;i<7;i++)document.getElementById('speakMicBar_'+fieldId+'_'+i)?.classList.add('active');
  st.timer=setInterval(()=>{
    st.seconds++;
    const m=String(Math.floor(st.seconds/60)).padStart(2,'0');
    const s=String(st.seconds%60).padStart(2,'0');
    const el=document.getElementById('speakMicTimer_'+fieldId);
    if(el)el.textContent=m+':'+s;
  },1000);
}

function stopSpeakingMic(fieldId){
  const st=_speakingMicState[fieldId];
  if(!st)return;
  if(st.recognition){try{st.recognition.stop();}catch(_){}st.recognition=null;}
  st.recording=false;
  clearInterval(st.timer);
  document.getElementById('speakMicRing_'+fieldId)?.classList.remove('recording');
  const status=document.getElementById('speakMicStatus_'+fieldId);
  if(status){status.textContent=speakMicTxt().done;status.className='speak-mic-status';}
  document.getElementById('speakMicStart_'+fieldId)?.style.setProperty('display','inline-flex');
  document.getElementById('speakMicStop_'+fieldId)?.style.setProperty('display','none');
  for(let i=0;i<7;i++)document.getElementById('speakMicBar_'+fieldId+'_'+i)?.classList.remove('active');
  if(typeof updProg==='function')updProg();
}
