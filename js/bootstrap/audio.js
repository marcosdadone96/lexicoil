// ═══════════════════════════════════════════
// AUDIO — browser speechSynthesis primary TTS
// ═══════════════════════════════════════════
let curUtt=null;
let curAudio=null;
let _webAudioUnlocked=false;
let _sharedAudioCtx=null;

/** Safari/iOS: unlock AudioContext and HTML5 audio on first user gesture. */
function unlockWebAudio() {
  if (_webAudioUnlocked) return true;
  try {
    if (!window.AudioContext && !window.webkitAudioContext) {
      _webAudioUnlocked = true;
      return true;
    }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!_sharedAudioCtx) _sharedAudioCtx = new Ctx();
    if (_sharedAudioCtx.state === 'suspended') void _sharedAudioCtx.resume();
    const silent = new Audio('data:audio/mp3;base64,SUQzBAAAAAAAI1RTU0UAAAAPAAADTGF2ZjU4Ljc2LjEwMAAAAAAAAAAAAAAA//tQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWGluZwAAAA8AAAACAAABhgC7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA//tQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWGluZwAAAA8AAAACAAABhgC7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');
    silent.setAttribute('playsinline', '');
    silent.setAttribute('webkit-playsinline', '');
    silent.volume = 0.001;
    void silent.play().catch(() => {});
    _webAudioUnlocked = true;
    return true;
  } catch (_) {
    return false;
  }
}

function configureAudioElement(a) {
  if (!a) return a;
  a.setAttribute('playsinline', '');
  a.setAttribute('webkit-playsinline', '');
  a.preload = 'auto';
  return a;
}

/* ── Voice preference (per language, persisted) ─────────────────────────── */
const TTS_VOICE_KEY='lc_tts_voice';
function _ttsLangCode(lang){return lang==='de'?'de-DE':lang==='es'?'es-ES':'en-GB';}
function _loadVoicePrefs(){try{return JSON.parse(localStorage.getItem(TTS_VOICE_KEY)||'{}');}catch(_){return{};}}
function getTtsVoicePref(lang){return _loadVoicePrefs()[lang]||null;}
function setTtsVoicePref(lang,voiceName){try{const p=_loadVoicePrefs();p[lang]=voiceName;localStorage.setItem(TTS_VOICE_KEY,JSON.stringify(p));}catch(_){}}

/**
 * Returns the best available SpeechSynthesisVoice for a language.
 * Priority: user preference → highest-quality matching voice → first matching.
 */
function bestBrowserVoice(lang){
  if(!window.speechSynthesis)return null;
  const langCode=_ttsLangCode(lang);
  const pref=getTtsVoicePref(lang);
  const voices=window.speechSynthesis.getVoices();
  if(!voices.length)return null;
  const primary=langCode.slice(0,2).toLowerCase();
  const matching=voices.filter(v=>String(v.lang||'').replace('_','-').toLowerCase().split('-')[0]===primary);
  // Never read an exam in the wrong language: no matching voice means no browser fallback.
  if(!matching.length)return null;
  if(pref){const saved=matching.find(v=>v.name===pref);if(saved)return saved;}
  // Prefer online/neural voices (usually higher quality)
  const online=matching.filter(v=>!v.localService);
  return(online.length?online:matching)[0];
}

/**
 * List all available browser voices for a given language — used by voice picker UI.
 */
function listBrowserVoices(lang){
  if(!window.speechSynthesis)return[];
  const langCode=_ttsLangCode(lang);
  const voices=window.speechSynthesis.getVoices();
  const primary=langCode.slice(0,2).toLowerCase();
  return voices.filter(v=>String(v.lang||'').replace('_','-').toLowerCase().split('-')[0]===primary);
}

function stopAllAudio(){if(window.speechSynthesis)window.speechSynthesis.cancel();curUtt=null;if(curAudio){try{curAudio.pause();curAudio.src='';}catch(_){}curAudio=null;}}

function playMp3Base64(b64,onEnd,onStart){stopAllAudio();let settled=false;let started=false;const finish=(failed)=>{if(settled)return;settled=true;curAudio=null;if(onEnd)onEnd(failed);};try{const bin=atob(b64);const bytes=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);const blob=new Blob([bytes],{type:'audio/mpeg'});const url=URL.createObjectURL(blob);const a=configureAudioElement(new Audio(url));curAudio=a;a.onplaying=()=>{if(!started){started=true;if(onStart)onStart();}};a.onended=()=>{URL.revokeObjectURL(url);finish(!started);};a.onerror=()=>{URL.revokeObjectURL(url);finish(true);};void a.play().then(()=>{if(!started){started=true;if(onStart)onStart();}}).catch(()=>{URL.revokeObjectURL(url);finish(true);});return a;}catch(_){finish(true);return null;}}

function playMp3Url(url,onEnd,onStart){
  return new Promise((resolve)=>{
    stopAllAudio();
    const a=configureAudioElement(new Audio(url));
    curAudio=a;
    let settled=false;let started=false;
    const finish=(ok)=>{if(settled)return;settled=true;curAudio=null;if(onEnd)onEnd(!ok);resolve(ok);};
    const markStarted=()=>{if(!started){started=true;if(onStart)onStart();}};
    a.onplaying=markStarted;
    a.onended=()=>finish(started);
    a.onerror=()=>finish(false);
    void a.play().then(markStarted).catch(()=>finish(false));
  });
}

function playMp3Base64Async(b64,onEnd,onStart){
  return new Promise((resolve)=>{
    playMp3Base64(b64,(failed)=>{
      if(onEnd)onEnd(failed);
      resolve(!failed);
    },onStart);
  });
}

async function playTtsHit(hit,onEnd,onStart){
  if(!hit)return false;
  if(hit.url)return playMp3Url(hit.url,onEnd,onStart);
  if(hit.audioBase64)return playMp3Base64Async(hit.audioBase64,onEnd,onStart);
  return false;
}
if(typeof window!=='undefined'){
  window.playMp3Url=playMp3Url;
  window.playTtsHit=playTtsHit;
  window.unlockWebAudio=unlockWebAudio;
  window.configureAudioElement=configureAudioElement;
}

function _speakWithBrowser(text,lang,onEnd,onStart){
  if(!window.speechSynthesis){
    if(onEnd)onEnd(false);
    return false;
  }
  const v=bestBrowserVoice(lang);
  if(!v){
    if(onEnd)onEnd(false);
    return false;
  }
  const u=new SpeechSynthesisUtterance(text);
  u.lang=_ttsLangCode(lang);
  u.rate=0.9;
  u.voice=v;
  let settled=false;let started=false;
  const finish=(ok)=>{if(settled)return;settled=true;clearTimeout(startTimer);if(onEnd)onEnd(ok);};
  const startTimer=setTimeout(()=>{if(!started){try{window.speechSynthesis.cancel();}catch(_){}finish(false);}},4000);
  u.onstart=()=>{started=true;clearTimeout(startTimer);if(onStart)onStart();};
  u.onend=()=>finish(started);
  u.onerror=()=>finish(false);
  try{window.speechSynthesis.speak(u);}catch(_){finish(false);return false;}
  return true;
}
if(typeof window!=='undefined')window._speakWithBrowser=_speakWithBrowser;

async function playMultiVoiceSegments(segments,lang,onEnd,opts={}){
  stopAllAudio();
  const finish=(ok)=>{if(onEnd)onEnd(ok);return ok;};
  if(!segments?.length)return finish(false);
  // Preflight every segment before any sound. A partial dialogue must not
  // consume a play, so missing audio/voice fails before segment one starts.
  // All turns at once: one by one, a 15-turn dialogue waited for 15 requests in a row.
  const prepared=await Promise.all(segments.map(async(seg)=>{
    let hit=null;
    if(typeof fetchTtsAudio==='function'){
      try{
        const voice=seg.voice||(typeof ttsVoiceForLang==='function'?ttsVoiceForLang(lang):lang);
        hit=await fetchTtsAudio(seg.text,voice,lang,opts.ttsOptions||{});
      }catch(_){hit=null;}
    }
    const hasServerAudio=!!(hit&&(hit.url||hit.audioBase64));
    const hasBrowserVoice=!!bestBrowserVoice(lang);
    if(!hasServerAudio&&!hasBrowserVoice)return null;
    return{seg,hit:hasServerAudio?hit:null};
  }));
  if(prepared.includes(null))return finish(false);
  for(const item of prepared){
    let played=false;
    if(item.hit)played=await playTtsHit(item.hit,()=>{});
    if(!played&&item.hit?.source==='static'&&typeof fetchTtsAudio==='function'){
      // Static URL was stale/bad: ask API/Blobs before giving up.
      try{const voice=item.seg.voice||(typeof ttsVoiceForLang==='function'?ttsVoiceForLang(lang):lang);const hit=await fetchTtsAudio(item.seg.text,voice,lang,{...(opts.ttsOptions||{}),skipStatic:true});if(hit)played=await playTtsHit(hit,()=>{});}catch(_){}
    }
    if(!played){
      played=await new Promise((res)=>_speakWithBrowser(item.seg.text,lang,(ok)=>res(ok===true)));
    }
    if(!played)return finish(false);
  }
  if(opts.onCommit)opts.onCommit();
  return finish(true);
}

function speak(text,lang){
  if(!window.speechSynthesis)return;
  stopAllAudio();
  const u=new SpeechSynthesisUtterance(text);
  u.lang=_ttsLangCode(lang||'en');
  u.rate=0.88;
  const v=bestBrowserVoice(lang||'en');
  if(!v){if(typeof notify==='function')notify('Audio unavailable: no matching voice in this browser.','warn',6000);return;}
  u.voice=v;
  u.onend=()=>{curUtt=null;};
  curUtt=u;
  window.speechSynthesis.speak(u);
}

function speakBtn(ew,lang,btn){
  if(typeof unlockWebAudio==='function')unlockWebAudio();
  const word=decodeURIComponent(ew);
  if(window.speechSynthesis?.speaking){window.speechSynthesis.cancel();if(btn){btn.classList.remove('playing');btn.textContent='🔊';}return;}
  speak(word,lang);
  if(btn){btn.classList.add('playing');btn.textContent='■';}
  const ck=setInterval(()=>{if(!window.speechSynthesis?.speaking){clearInterval(ck);if(btn){btn.classList.remove('playing');btn.textContent='🔊';}}},300);
}

// Warm up voice list on page load (some browsers load voices async)
if(window.speechSynthesis){
  if(window.speechSynthesis.onvoiceschanged!==undefined){
    window.speechSynthesis.onvoiceschanged=function(){window.speechSynthesis.getVoices();};
  }
  window.speechSynthesis.getVoices();
}
