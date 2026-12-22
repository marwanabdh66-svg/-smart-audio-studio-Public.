const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const player=$("#audioPlayer"), files=[];
function iconMarkup(name,extraClass="ui-icon"){return '<svg class="'+extraClass+'" aria-hidden="true" focusable="false"><use href="#i-'+name+'"></use></svg>';}

let currentFile=null, objectUrl=null, lang="ar", musicEngineReady=false;
const tracks=[];let trackGroups=[],groupBusNodes=new Map(),groupBusFxNodes=new Map(),groupAuxReverb=null;let timelineMarkers=[],timelineRegions=[],activeLoopRegionId=null;let sharedTrackAudioContext=null,multiTime=0,multiPlaying=false,multiFrame=0,lastMultiTick=0,multiClockAnchor=0;
let audioEngineInitError="",audioEngineStateHandler=null;
function ensureAudioEngine(){
 const AC=window.AudioContext||window.webkitAudioContext;
 if(!AC){audioEngineInitError="Web Audio API unavailable";return null;}
 try{
  if(!sharedTrackAudioContext)sharedTrackAudioContext=new AC({latencyHint:"interactive"});
  const c=sharedTrackAudioContext;
  if(!masterAnalyser)masterAnalyser=c.createAnalyser();
  masterAnalyser.fftSize=4096;
  if(!masterGainNode)masterGainNode=c.createGain();
  if(!masterSplitter)masterSplitter=c.createChannelSplitter(2);
  if(!masterLeftAnalyser)masterLeftAnalyser=c.createAnalyser();
  if(!masterRightAnalyser)masterRightAnalyser=c.createAnalyser();
  masterLeftAnalyser.fftSize=2048;masterRightAnalyser.fftSize=2048;
  if(!masterAnalyser.__meterSplit){
   masterAnalyser.connect(masterSplitter);
   masterSplitter.connect(masterLeftAnalyser,0);
   masterSplitter.connect(masterRightAnalyser,1);
   masterAnalyser.__meterSplit=true;
  }
  if(!masterAnalyser.__masterOutput){
   if(!masterLimiterNode){masterLimiterNode=c.createDynamicsCompressor();masterLimiterNode.threshold.value=0;masterLimiterNode.knee.value=0;masterLimiterNode.ratio.value=1;masterLimiterNode.attack.value=.003;masterLimiterNode.release.value=.12;applyMasterLimiter();}
   masterAnalyser.connect(masterLimiterNode);
   masterLimiterNode.connect(masterGainNode);
   masterGainNode.connect(c.destination);
   masterAnalyser.__masterOutput=true;
  }
  masterGainNode.gain.setValueAtTime(masterMuted?0:Number(document.getElementById("masterGain")?.value||1),c.currentTime);
  if(!audioEngineStateHandler){
   audioEngineStateHandler=()=>renderAudioEngineStatus();
   c.addEventListener("statechange",audioEngineStateHandler);
  }
  audioEngineInitError="";
  return c;
 }catch(error){audioEngineInitError=error?.message||"Audio engine initialization failed";console.warn("Audio engine initialization failed",error);return null;}
}
async function resumeAudioEngine(){
 const c=ensureAudioEngine();
 if(!c)return null;
 if(c.state!=="running")try{await c.resume();}catch(error){audioEngineInitError=error?.message||"Audio engine resume failed";}
 renderAudioEngineStatus();
 return c;
}
function renderAudioEngineStatus(){
 const host=document.getElementById("audioEngineMetrics"),state=document.getElementById("audioEngineState"),button=document.getElementById("checkAudioEngineBtn");
 if(!host||!state)return;
 const ar=lang==="ar",c=sharedTrackAudioContext;
 const unavailable=ar?"لم تتم التهيئة":"Not initialized",running=ar?"يعمل":"Running",suspended=ar?"بانتظار تفاعل المستخدم":"Waiting for user interaction",closed=ar?"مغلق":"Closed";
 const stateText=!c?(audioEngineInitError?(ar?"تعذر التهيئة":"Initialization failed"):unavailable):c.state==="running"?running:c.state==="closed"?closed:suspended;
 state.textContent=stateText;state.dataset.state=c?.state||"unavailable";
 const metrics=[
  [ar?"معدل العينة الفعلي":"Active sample rate",c?c.sampleRate+" Hz":unavailable],
  [ar?"زمن الاستجابة الأساسي":"Base latency",c&&Number.isFinite(c.baseLatency)?(c.baseLatency*1000).toFixed(1)+" ms":unavailable],
  [ar?"زمن خرج الصوت":"Output latency",c&&Number.isFinite(c.outputLatency)?(c.outputLatency*1000).toFixed(1)+" ms":unavailable],
  [ar?"قنوات الخرج":"Output channels",c?String(c.destination.maxChannelCount):unavailable],
  [ar?"معالجة صوتية متقدمة":"AudioWorklet",c&&c.audioWorklet?(ar?"مدعوم":"Supported"):(ar?"غير مدعوم":"Not supported")],
  [ar?"المعالجة غير المتصلة":"Offline rendering",typeof OfflineAudioContext!=="undefined"||typeof webkitOfflineAudioContext!=="undefined"?(ar?"مدعوم":"Supported"):(ar?"غير مدعوم":"Not supported")]
 ];
 host.innerHTML="";
 metrics.forEach(([label,value])=>{const item=document.createElement("div");item.className="engine-metric";const name=document.createElement("span");name.textContent=label;const val=document.createElement("b");val.textContent=value;item.append(name,val);host.append(item);});
 if(button)button.textContent=ar?"فحص وتهيئة المحرك":"Check & initialize engine";
 const note=document.getElementById("audioEngineNote");
 if(note)note.textContent=audioEngineInitError?((ar?"ملاحظة: ":"Note: ")+audioEngineInitError):(c&&c.state==="running"?(ar?"المحرك يعمل بمعدل العينة الذي يحدده الجهاز.":"Engine is running at the device-selected sample rate."):(ar?"اضغط الفحص لتهيئة الصوت بعد تفاعل المستخدم.":"Run the check to unlock audio after a user gesture."));
}

let masterAnalyser=null,masterGainNode=null,masterLimiterNode=null,masterLimiterEnabled=false,masterMuted=false,mixerTimer=null,masterSplitter=null,masterLeftAnalyser=null,masterRightAnalyser=null;
let timelineZoom=8,snapEnabled=true,history=[],historyIndex=-1,historyTimer=0,restoringHistory=false,clipClipboard=null;
const words={
 ar:{home:"الرئيسية",studio:"استوديو الصوت",music:"صناعة الموسيقى",dj:"استوديو DJ",voice:"الصوت البشري",library:"المكتبة",dockHome:"الرئيسية",dockStudio:"الاستوديو",dockMusic:"الموسيقى",dockLibrary:"المكتبة",guest:"ضيف",heroTag:"منصة إبداع صوتي متكاملة",heroTitle:"صوتك... <em>بصمتك.</em><br>اصنع شيئاً استثنائياً.",heroText:"مساحة إبداعية تجمع التسجيل والتحرير وصناعة الموسيقى في استوديو واحد. ابدأ بفكرتك، واترك الإبداع يقودك.",newProject:"ابدأ مشروعاً جديداً",explore:"استكشف الأدوات",freeLocal:"أدوات محلية مجانية",noUpload:"ملفاتك تبقى على جهازك",workspace:"مساحة الإبداع",chooseTool:"اختر نقطة البداية",audioEditor:"محرر الصوت",audioEditorDesc:"استمع، قص، رتّب، وتحكم بمقاطعك الصوتية.",beatMaker:"صناعة الموسيقى",beatDesc:"إيقاعات وأفكار موسيقية في مكان واحد.",djMix:"مزج DJ",djDesc:"منصة مزج احترافية للمقطوعات.",voiceTools:"أدوات الصوت البشري",voiceDesc:"التسجيل والبودكاست وتحسين الصوت.",comingSoon:"قريباً",welcomeTitle:"مرحباً بك في استوديوك",welcomeText:"مساحة عمل صوتية محلية للتحرير متعدد المسارات والتسجيل وصناعة الإيقاع ومزج DJ ومراقبة الماستر.",systemReady:"النظام جاهز",localMode:"وضع العمل المحلي · الإصدار 0.3.5",editorTitle:"استوديو الصوت",editorSub:"حمّل ملفاً صوتياً وابدأ الاستماع والتحكم.",importAudio:"استيراد ملف صوتي",noTrack:"لا يوجد ملف محدد",clear:"مسح",play:"تشغيل",dropAudio:"أضف ملفاً صوتياً للبدء",dropHint:"اختر ملفاً من جهازك — تتم المعالجة محلياً",browseFiles:"تصفح الملفات",localPlayback:"تشغيل محلي",editorNote:"استورد ملفاتك، حرّك المقاطع على الخط الزمني، اقسمها واقصصها، ثم طبّق المؤثرات والمزج محلياً.",currentFiles:"الملفات الحالية",emptyFiles:"لم تتم إضافة ملفات بعد.",musicSoon:"اصنع الإيقاعات والألحان بنفسك باستخدام أدوات إنتاج موسيقى تعمل مباشرة في المتصفح.",musicComing:"استوديو صناعة الموسيقى",musicComingText:"آلة إيقاع بأربع طبقات، بيانو افتراضي، Piano Roll من 16 خطوة، مترونوم، وتحكم بالسرعة مع تصدير MIDI.",musicLocal:"محرك موسيقي محلي",beatMachine:"آلة الإيقاع وصناعة النمط",beatMachineHint:"فعّل الخطوات لتكوين إيقاعك، ثم شغّل النمط أو صدّره كملف MIDI.",musicPlay:"تشغيل",musicStop:"إيقاف",tempo:"السرعة BPM",swing:"تأرجح الإيقاع",metronome:"المترونوم",clearPattern:"مسح النمط",exportMidi:"تصدير MIDI",drumMachine:"آلة الإيقاع",sixteenSteps:"16 خطوة · أربع طبقات",pianoRoll:"لوحة النغمات",pianoHint:"ثماني نغمات · 16 خطوة",virtualPiano:"البيانو الافتراضي",tapKeys:"المس المفاتيح لسماع النغمات",musicNote:"الصوت يُولّد محلياً عبر Web Audio. يتم حفظ النمط على هذا الجهاز. تصدير MIDI يحفظ بيانات النغمات والإيقاع وليس ملف WAV صوتياً.",availableNow:"متاح الآن",djSoon:"امزج مقطوعتين صوتيتين بتحكم مباشر وانتقالات سلسة.",djLocal:"محرك مزج محلي",djWorkspace:"منصة المزج الثنائية",masterBpm:"سرعة الماستر BPM",syncBoth:"مزامنة A و B",deckA:"المشغل A",deckB:"المشغل B",noDeckFile:"لم يتم تحميل ملف",loadTrack:"تحميل مقطوعة",cue:"نقطة البداية",deckVolume:"الصوت",deckBpm:"BPM للمقطوعة",lowPass:"مرشح منخفض",highPass:"مرشح مرتفع",echo:"تكرار Echo",crossfader:"موازن المزج",centerMix:"منتصف المزج",recordMix:"تسجيل جلسة المزج",stopRecord:"إيقاف التسجيل",recordIdle:"التسجيل غير نشط",djCaveat:"تعمل المنصة محلياً. مزامنة BPM تقريبية وتعتمد على إدخال سرعة كل مقطوعة يدوياً؛ لا يوجد تحليل تلقائي للإيقاع أو اكتشاف النبضات حالياً. التسجيل يعتمد على دعم MediaRecorder.",voiceSoon:"سجّل صوتك، حسّن وضوحه، وابنِ حلقات البودكاست محلياً.",voiceReady:"استوديو تسجيل محلي",voiceRecorder:"مسجل الصوت الاحترافي",voiceRecorderHint:"استخدم ميكروفون جهازك لتسجيل تعليق صوتي أو حلقة بودكاست.",micIdle:"الميكروفون غير نشط",inputLevel:"مستوى الإدخال",startRecording:"بدء التسجيل",pauseRecording:"إيقاف مؤقت",resumeRecording:"متابعة التسجيل",stopRecording:"إنهاء التسجيل",microphoneDevice:"مصدر الميكروفون",defaultMic:"الميكروفون الافتراضي",highPassCutoff:"تقليل الأصوات المنخفضة",voiceCompression:"ضغط الصوت",noiseSuppression:"تقليل ضوضاء الميكروفون (إن دعمه الجهاز)",monitorMic:"مراقبة صوت الميكروفون عبر السماعات",voiceHint:"سيُحفظ التسجيل داخل المشروع الحالي بعد إنهائه.",openPodcastEditor:"فتح محرر البودكاست متعدد المسارات",takesTitle:"التسجيلات في المشروع",takesHint:"كل تسجيل جديد يضاف كملف مستقل ومسار جديد في محرر الصوت.",noTakes:"لا توجد تسجيلات بعد.",aiAudio:'مختبر AI Audio',aiAudioDesc:'استخراج طبقات صوتية وأدوات الكلام المحلية.',aiAudioSub:'أدوات محلية تجريبية لتحليل الطبقات الصوتية والتعامل مع الكلام.',localAudioLab:'معالجة محلية',stemTools:'استخراج الطبقات الصوتية',stemHint:'اختر ملفاً من ملفات المشروع، ثم أنشئ نسخة WAV من الطبقة المطلوبة.',experimental:'تجريبي',sourceAudio:'الملف الصوتي المصدر',centerStem:'استخراج الصوت المركزي',centerStemHint:'يجمع المحتوى المشترك بين قناتي الستيريو؛ قد يبرز الغناء والأصوات الوسطية.',karaokeStem:'تقليل الصوت المركزي',karaokeStemHint:'يلغي الجزء المشترك بين القناتين؛ قد يقلل الغناء لكنه يؤثر في آلات أخرى.',sideStem:'استخراج الجوانب Stereo',sideStemHint:'يعزل الفروق بين اليمين واليسار مثل بعض المؤثرات والآلات الواسعة.',bassStem:'طبقة الترددات المنخفضة',bassStemHint:'مرشح Low-pass تقريبي للجهير.',midStem:'طبقة الترددات الوسطى',midStemHint:'مرشح نطاقي تقريبي للأصوات الوسطى.',highStem:'طبقة الترددات العالية',highStemHint:'مرشح High-pass تقريبي للترددات العالية.',aiReady:'اختر ملفاً وأداة للبدء. ستُحفظ النتائج كملفات مستقلة في مشروعك.',wavOutput:'الإخراج WAV',stemWarning:'هذه ليست نماذج فصل AI حقيقية. إنها تقنيات Mid/Side ومرشحات ترددية بسيطة، ولا تفصل الغناء والآلات بدقة احترافية.',speechToText:'تحويل الكلام إلى نص',speechHint:'استخدم التعرف الصوتي المدمج في المتصفح عبر الميكروفون.',speechLanguage:'لغة التعرف',startSpeech:'بدء الإملاء',stopSpeech:'إيقاف',copyText:'نسخ النص',downloadText:'تنزيل TXT',speechWarning:'تعتمد الميزة على SpeechRecognition إن كان مدعوماً، وقد تتطلب اتصالاً بالإنترنت. لا تفرغ ملفاً صوتياً مستورداً تلقائياً.',textToSpeech:'تحويل النص إلى كلام',ttsHint:'استمع إلى النص بصوت متاح في جهازك.',voiceChoice:'الصوت',speechRate:'سرعة النطق',speechPitch:'حدة الصوت',speakText:'استمع',ttsWarning:'النطق يعتمد على أصوات النظام والمتصفح. لا يتوفر تنزيل الصوت المولّد كملف.',mixMaster:'المزج والماستر',mixMasterDesc:'لوحة قياس ومراقبة المزج ومستوى الماستر.',mixMasterSub:'راقب مستويات المسارات والخرج الرئيسي أثناء تشغيل مشروعك.',liveAnalysis:'تحليل مباشر',masterChannel:'القناة الرئيسية',signalMonitor:'مراقبة الإشارة',leftChannel:'يسار L',rightChannel:'يمين R',peakLevel:'قمة الإشارة',rmsLevel:'متوسط RMS',loudnessEstimate:'تقدير الشدة',masterGain:'مستوى الماستر',masterMute:'كتم الماستر',loudnessCaveat:'* قيمة الشدة هنا تقدير مبسط وليست قياس LUFS مطابقاً لمعيار ITU-R BS.1770. Peak هو sample peak وليس True Peak.',spectrumAnalyzer:'محلل الطيف الترددي',spectrumHint:'يعرض توزيع الطاقة الترددية للخرج الرئيسي أثناء التشغيل.',trackChannels:'قنوات المسارات',trackChannelsHint:'مستوى الإشارة وPan والتحكم السريع لكل مسار.',refreshChannels:'تحديث القنوات',mixerEmpty:'أضف مسارات صوتية لعرض قنوات المزج.',mixCheck:'فحص مستوى المزج',mixCheckText:'حافظ على مساحة آمنة قبل التصدير، وتجنب وصول المؤشر إلى الصفر باستمرار.',mixWaiting:'بانتظار تشغيل الصوت',channelVolume:'مستوى المسار',channelPan:'توازن Stereo',channelMute:'كتم',channelSolo:'عزل',masterClipping:'تحذير: خرج الماستر يقترب من التشبع أو يتجاوزه.',masterSafe:'مستوى الخرج ضمن النطاق الحالي.',noMasterSignal:'لا توجد إشارة حالياً',masterReset:'إعادة مستوى الماستر',voiceCaveat:"تحتاج صلاحية الميكروفون واتصالاً آمناً HTTPS أو localhost. تحسين الصوت هنا معالجة أولية بمرشح وCompressor، وتقليل الضوضاء يعتمد على دعم المتصفح والجهاز. التسجيل يُنزّل بصيغة WebM أو OGG حسب الدعم، وليس MP3.",librarySub:"إدارة ملفاتك الصوتية وتصديرها وحفظ نسخة احتياطية من مشروعك.",addFiles:"إضافة ملفات",libraryEmpty:"مكتبتك تبدأ من هنا",libraryEmptyText:"استورد ملفاتك من استوديو الصوت لتظهر في قائمة ملفاتك.",goEditor:"اذهب إلى محرر الصوت",footer:"صُنع للإبداع الصوتي · الإصدار 0.3.5",installApp:"تثبيت التطبيق",online:"متصل",offline:"غير متصل — وضع محلي",multiTitle:"محرر المسارات المتعددة",multiSub:"رتّب المقاطع على خط زمني واحد وتحكم بكل مسار.",addTrack:"إضافة مسار",playAll:"تشغيل الكل",pauseAll:"إيقاف الكل",tracksEmpty:"أضف ملفات صوتية لتظهر هنا كمسارات مستقلة.",multiReady:"جاهز لإضافة المسارات",mute:"كتم",solo:"عزل",removeTrack:"حذف المسار",projectsTitle:"مشاريعي",createProject:"مشروع جديد",storageTitle:"حفظ محلي دائم",storageText:"تُحفظ المشاريع وملفاتها داخل هذا المتصفح على جهازك باستخدام قاعدة بيانات محلية.",settingsTitle:"إعدادات مساحة العمل",settingsText:"تُحفظ اللغة والمظهر على هذا الجهاز.",languageSetting:"لغة الواجهة",themeSetting:"المظهر",libraryFilesTitle:"ملفات المشروع الحالي",libraryFilesText:"ابحث ورتّب وحدد الملفات التي تريد إدارتها.",libraryTip:"حذف المشروع يحذف نسخته المحلية وملفاته المحفوظة من قاعدة بيانات هذا المتصفح فقط.",projectOpen:"فتح",projectRename:"إعادة تسمية",projectDelete:"حذف",projectEmpty:"لا توجد مشاريع بعد. أنشئ مشروعك الأول.",projectUntitled:"مشروع جديد",confirmDelete:"هل تريد حذف هذا المشروع وملفاته نهائياً من هذا الجهاز؟",renamePrompt:"اكتب الاسم الجديد للمشروع:",savedAt:"آخر حفظ",projectFiles:"ملف",projectOpened:"تم فتح المشروع",projectSaved:"تم حفظ المشروع",dbUnavailable:"التخزين المحلي غير متاح في هذا المتصفح",noProject:"لا يوجد مشروع مفتوح",openProject:"افتح مشروعاً",removeFile:"إزالة الملف",playhead:"مؤشر التشغيل",editTarget:"المقطع المحدد",splitClip:"تقسيم عند المؤشر",trimStart:"قص البداية",trimEnd:"قص النهاية",deleteClip:"حذف المقطع",undo:"تراجع",redo:"إعادة",snap:"محاذاة ذكية",zoom:"تكبير الخط الزمني",copyClip:"نسخ المقطع",pasteClip:"لصق عند المؤشر",mergeClip:"دمج مع التالي",fadeInLabel:"تلاشي البداية (ثانية)",fadeOutLabel:"تلاشي النهاية (ثانية)",applyFade:"تطبيق التلاشي",reverseAudio:"عكس الصوت",monoAudio:"تحويل إلى Mono",trimSilence:"قص الصمت تلقائياً",noiseGate:"بوابة ضوضاء",pitchShiftLabel:"تغيير طبقة الصوت (نصف نغمة)",applyPitch:"تطبيق طبقة الصوت",deClick:"تقليل الطقطقة",repeatClip:"تكرار المقطع مرة",advancedAudio:"أدوات تحرير الصوت المتقدمة",processHint:"اختر مقطعاً ثم طبّق الأداة. المعالجة تُنشئ نسخة WAV جديدة ولا تستبدل الأصل.",toolCaveat:"تغيير الطبقة مستقل عن مدة المقطع عبر time-stretch. تقليل الضوضاء والطقطقة يستخدم فلاتر FFmpeg تقليدية؛ راجع النتيجة قبل اعتمادها.",effectsTitle:"رف المؤثرات الصوتية",effectsHint:"تُطبق المؤثرات مباشرة على المسار المحدد أثناء التشغيل.",effectsLive:"معالجة مباشرة",fxBass:"الجهير",fxMid:"الترددات الوسطى",fxTreble:"الحدة",fxCompression:"ضغط الصوت",fxReverb:"الصدى المكاني",fxEcho:"تكرار Echo",fxDistortion:"تشويه صوتي",fxNote:"تعمل المؤثرات محلياً عبر Web Audio. ابدأ بمستويات منخفضة؛ الضغط والتشويه قد يغيران الصوت بوضوح.",diagnosticsTitle:"فحص توافق الجهاز",diagnosticsHint:"يعرض واجهات المتصفح المتاحة، ولا يثبت عملها فعلياً.",refreshDiagnostics:"إعادة الفحص",diagnosticsCaveat:"قد تختلف الجودة والصيغ والأداء حسب الجهاز والمتصفح. بعض الميزات تتطلب HTTPS وإذن المستخدم.",librarySearch:"ابحث باسم الملف",sortName:"الاسم",sortSize:"الحجم",sortNewest:"الأحدث",selectAll:"تحديد الكل",downloadOriginals:"تنزيل الأصل",exportWav:"تحويل المحدد إلى WAV",deleteSelected:"حذف المحدد",projectBackup:"نسخة المشروع الاحتياطية",projectBackupHint:"تتضمن ملفات الصوت والمسارات وإعداداتها في ملف JSON واحد. احفظها في مكان آمن.",exportBackup:"تصدير نسخة المشروع",importBackup:"استيراد نسخة مشروع",backupTooLarge:"حجم المشروع أكبر من الحد الآمن للنسخ الاحتياطي (80MB).",backupDone:"تم تصدير النسخة الاحتياطية.",backupImported:"تم استيراد المشروع وفتحه.",exportDone:"اكتمل التصدير.",selectFilesFirst:"حدد ملفاً واحداً على الأقل.",noProjectBackup:"افتح مشروعاً أولاً.",backupInvalid:"ملف النسخة الاحتياطية غير صالح أو غير مدعوم.",libraryNoMatches:"لا توجد ملفات تطابق البحث.",librarySelected:"ملفات محددة",backupWorking:"جارٍ تجهيز النسخة الاحتياطية…",wavWorking:"جارٍ تحويل الملفات إلى WAV…",deleteConfirm:"حذف الملفات المحددة من المشروع؟",exportFormat:"صيغة التصدير",exportBitrate:"معدل البت",exportSelected:"تصدير المحدد",ffmpegLoading:"جارٍ تحميل محرك التحويل لأول مرة…",ffmpegReady:"محرك التحويل جاهز.",ffmpegNeedsInternet:"يتطلب محرك التحويل اتصالاً بالإنترنت عند أول استخدام.",videoExtract:"استخراج الصوت من فيديو",videoExtractHint:"استخرج المسار الصوتي من MP4 أو MOV أو WebM أو MKV والصيغ التي يدعمها المحرك.",ffmpegDownloadHint:"يُنزّل محرك التحويل (نحو 31 ميغابايت) عند أول استخدام، ثم يحاول حفظه على الجهاز لتقليل إعادة التنزيل.",chooseVideo:"اختر ملف فيديو",videoWorking:"جارٍ استخراج الصوت من الفيديو…",videoDone:"تم استخراج الصوت وإضافته إلى المشروع.",codecWorking:"جارٍ تحويل الملفات…",codecDone:"اكتمل تحويل الملفات وتنزيلها.",codecFailed:"تعذر التحويل:",denoiseAudio:"تقليل ضوضاء الخلفية",pitchQualityNote:"تغيير الطبقة يحافظ على المدة باستخدام خوارزمية time-stretch؛ قد تظهر آثار صوتية عند التغييرات الكبيرة.",repairWorking:"جارٍ ترميم الصوت…"},
 en:{home:"Home",studio:"Audio Studio",music:"Music Production",dj:"DJ Studio",voice:"Voice Tools",library:"Library",dockHome:"Home",dockStudio:"Studio",dockMusic:"Music",dockLibrary:"Library",guest:"Guest",heroTag:"A complete creative audio platform",heroTitle:"Your sound... <em>your signature.</em><br>Create something extraordinary.",heroText:"A creative space bringing recording, editing and music production into one studio. Start with an idea and let creativity lead.",newProject:"Start a new project",explore:"Explore tools",freeLocal:"Free local tools",noUpload:"Your files stay on your device",workspace:"Creative workspace",chooseTool:"Choose where to begin",audioEditor:"Audio Editor",audioEditorDesc:"Listen, trim, arrange and control your audio.",beatMaker:"Music Production",beatDesc:"Beats and musical ideas in one place.",djMix:"DJ Mixing",djDesc:"A professional mixing workspace.",voiceTools:"Voice Tools",voiceDesc:"Recording, podcasting and voice enhancement.",comingSoon:"Coming soon",welcomeTitle:"Welcome to your studio",welcomeText:"A local audio workspace for multitrack editing, recording, beat creation, DJ mixing and master monitoring.",systemReady:"System ready",localMode:"Local mode · Version 0.3.5",editorTitle:"Audio Studio",editorSub:"Load an audio file and start listening.",importAudio:"Import audio",noTrack:"No track selected",clear:"Clear",play:"Play",dropAudio:"Add an audio file to begin",dropHint:"Choose a file from your device — processed locally",browseFiles:"Browse files",localPlayback:"Local playback",editorNote:"Import audio, arrange clips on the timeline, split and trim them, then apply effects and mix locally.",currentFiles:"Current files",emptyFiles:"No files added yet.",musicSoon:"Create beats and melodies with music production tools running directly in your browser.",musicComing:"Music Production Studio",musicComingText:"Four-lane drum machine, virtual piano, 16-step piano roll, metronome, tempo control and MIDI export.",musicLocal:"Local music engine",beatMachine:"Beat Maker & Pattern Sequencer",beatMachineHint:"Enable steps to build a beat, then play the pattern or export it as MIDI.",musicPlay:"Play",musicStop:"Stop",tempo:"Tempo BPM",swing:"Swing",metronome:"Metronome",clearPattern:"Clear pattern",exportMidi:"Export MIDI",drumMachine:"DRUM MACHINE",sixteenSteps:"16 steps · four lanes",pianoRoll:"PIANO ROLL",pianoHint:"Eight notes · 16 steps",virtualPiano:"Virtual piano",tapKeys:"Tap keys to hear notes",musicNote:"Audio is synthesized locally with Web Audio. Your pattern is saved on this device. MIDI export contains note and rhythm data, not a WAV recording.",availableNow:"Available now",djSoon:"Mix two audio tracks with hands-on controls and smooth transitions.",djLocal:"Local mixing engine",djWorkspace:"Dual-deck mixer",masterBpm:"Master BPM",syncBoth:"Sync A & B",deckA:"Deck A",deckB:"Deck B",noDeckFile:"No track loaded",loadTrack:"Load a track",cue:"Return to start",deckVolume:"Volume",deckBpm:"Track BPM",lowPass:"Low-pass filter",highPass:"High-pass filter",echo:"Echo",crossfader:"Crossfader",centerMix:"Center mix",recordMix:"Record DJ session",stopRecord:"Stop recording",recordIdle:"Recording is idle",djCaveat:"Runs locally. BPM sync is approximate and uses manually entered track tempos; automatic beat detection is not available. Recording depends on browser MediaRecorder support.",voiceSoon:"Record your voice, improve clarity and build podcast episodes locally.",voiceReady:"Local recording studio",voiceRecorder:"Studio voice recorder",voiceRecorderHint:"Use your device microphone to record narration or a podcast episode.",micIdle:"Microphone is idle",inputLevel:"Input level",startRecording:"Start recording",pauseRecording:"Pause",resumeRecording:"Resume recording",stopRecording:"Finish recording",microphoneDevice:"Microphone source",defaultMic:"Default microphone",highPassCutoff:"Reduce low-frequency rumble",voiceCompression:"Compression",noiseSuppression:"Microphone noise suppression (if supported)",monitorMic:"Monitor microphone through speakers",voiceHint:"Your recording will be saved in the current project when finished.",openPodcastEditor:"Open multitrack podcast editor",takesTitle:"Recordings in this project",takesHint:"Each new take is saved as a separate file and track in Audio Studio.",noTakes:"No recordings yet.",aiAudio:'AI Audio Lab',aiAudioDesc:'Audio layer experiments and local speech tools.',aiAudioSub:'Experimental local tools for audio layers and speech.',localAudioLab:'Local processing',stemTools:'Audio stem experiments',stemHint:'Choose a project audio file and create a WAV copy of the selected layer.',experimental:'Experimental',sourceAudio:'Source audio file',centerStem:'Extract center channel',centerStemHint:'Combines content shared by stereo channels; vocals and centered sounds may stand out.',karaokeStem:'Reduce center channel',karaokeStemHint:'Cancels shared center content; may reduce vocals but also affects other instruments.',sideStem:'Extract stereo sides',sideStemHint:'Isolates left-right differences such as some wide effects and instruments.',bassStem:'Low-frequency layer',bassStemHint:'Approximate low-pass bass layer.',midStem:'Mid-frequency layer',midStemHint:'Approximate band-pass midrange layer.',highStem:'High-frequency layer',highStemHint:'Approximate high-pass treble layer.',aiReady:'Choose a source file and tool. Results are saved as separate files in your project.',wavOutput:'WAV output',stemWarning:'These are not true AI source-separation models. They use basic Mid/Side and frequency filters and cannot professionally isolate vocals and instruments.',speechToText:'Speech to text',speechHint:'Use built-in browser microphone speech recognition.',speechLanguage:'Recognition language',startSpeech:'Start dictation',stopSpeech:'Stop',copyText:'Copy text',downloadText:'Download TXT',speechWarning:'Uses SpeechRecognition when supported and may require internet access. It does not transcribe imported audio files automatically.',textToSpeech:'Text to speech',ttsHint:'Listen to text using a voice available on your device.',voiceChoice:'Voice',speechRate:'Speech rate',speechPitch:'Pitch',ttsWarning:'Speech uses system and browser voices. Audio file download is not available.',speakText:'Speak',mixMaster:'Mixing & Mastering',mixMasterDesc:'Mix monitoring, meters and master output control.',mixMasterSub:'Monitor track levels and the master output while your project plays.',liveAnalysis:'Live analysis',masterChannel:'Master channel',signalMonitor:'Signal monitor',leftChannel:'Left L',rightChannel:'Right R',peakLevel:'Sample peak',rmsLevel:'RMS average',loudnessEstimate:'Loudness estimate',masterGain:'Master level',masterMute:'Mute master',loudnessCaveat:'* Loudness is a simplified estimate, not ITU-R BS.1770 compliant LUFS. Peak is sample peak, not true peak.',spectrumAnalyzer:'Spectrum analyzer',spectrumHint:'Displays the master output frequency energy while audio plays.',trackChannels:'Track channels',trackChannelsHint:'Signal level, pan and quick controls for each track.',refreshChannels:'Refresh channels',mixerEmpty:'Add audio tracks to show mixer channels.',mixCheck:'Mix level check',mixCheckText:'Keep headroom before export and avoid sustained peaks near zero.',mixWaiting:'Waiting for audio playback',channelVolume:'Track level',channelPan:'Stereo pan',channelMute:'Mute',channelSolo:'Solo',masterClipping:'Warning: Master output is approaching or exceeding clipping.',masterSafe:'Output level is within the current range.',noMasterSignal:'No signal currently',masterReset:'Reset master level',voiceCaveat:"Microphone permission and a secure HTTPS or localhost context are required. Enhancement here is basic high-pass filtering and compression; noise suppression depends on browser/device support. Recordings download as WebM or OGG when supported, not MP3.",librarySub:"Manage audio files, export them and back up your project.",addFiles:"Add files",libraryEmpty:"Your library starts here",libraryEmptyText:"Import files from Audio Studio to see them listed here.",goEditor:"Go to Audio Editor",footer:"Made for audio creativity · Version 0.3.5",installApp:"Install app",online:"Online",offline:"Offline — local mode",multiTitle:"Multi-track editor",multiSub:"Arrange clips on one timeline and control each track.",addTrack:"Add track",playAll:"Play all",pauseAll:"Pause all",tracksEmpty:"Import audio files to create independent tracks here.",multiReady:"Ready to add tracks",mute:"Mute",solo:"Solo",removeTrack:"Remove track",projectsTitle:"My projects",createProject:"New project",storageTitle:"Persistent local storage",storageText:"Projects and their audio files are stored in this browser on your device using a local database.",settingsTitle:"Workspace settings",settingsText:"Language and appearance are saved on this device.",languageSetting:"Interface language",themeSetting:"Appearance",libraryFilesTitle:"Current project files",libraryFilesText:"Search, sort and select the files you want to manage.",libraryTip:"Deleting a project removes its local copy and saved files from this browser database only.",projectOpen:"Open",projectRename:"Rename",projectDelete:"Delete",projectEmpty:"No projects yet. Create your first project.",projectUntitled:"New project",confirmDelete:"Delete this project and its files permanently from this device?",renamePrompt:"Enter the new project name:",savedAt:"Last saved",projectFiles:"file(s)",projectOpened:"Project opened",projectSaved:"Project saved",dbUnavailable:"Local storage is unavailable in this browser",noProject:"No project open",openProject:"Open a project",removeFile:"Remove file",playhead:"Playhead",editTarget:"Selected clip",splitClip:"Split at playhead",trimStart:"Trim start",trimEnd:"Trim end",deleteClip:"Delete clip",undo:"Undo",redo:"Redo",snap:"Snap",zoom:"Timeline zoom",copyClip:"Copy clip",pasteClip:"Paste at playhead",mergeClip:"Merge with next",fadeInLabel:"Fade in (seconds)",fadeOutLabel:"Fade out (seconds)",applyFade:"Apply fades",reverseAudio:"Reverse audio",monoAudio:"Convert to mono",trimSilence:"Trim silence",noiseGate:"Noise gate",pitchShiftLabel:"Pitch shift (semitones)",applyPitch:"Apply pitch shift",deClick:"Reduce clicks",repeatClip:"Repeat clip once",advancedAudio:"Advanced audio editing",processHint:"Select a clip and apply a tool. Processing creates a new WAV copy and keeps the original.",toolCaveat:"Pitch shifting is independent of clip duration through time-stretch. Noise and click reduction use traditional FFmpeg filters; review the result before keeping it.",effectsTitle:"Audio Effects Rack",effectsHint:"Effects are applied live to the selected track during playback.",effectsLive:"Live processing",fxBass:"Bass",fxMid:"Midrange",fxTreble:"Treble",fxCompression:"Compression",fxReverb:"Reverb",fxEcho:"Echo",fxDistortion:"Distortion",fxNote:"Effects run locally through Web Audio. Start with low levels; compression and distortion can noticeably alter the sound.",diagnosticsTitle:"Device compatibility",diagnosticsHint:"Shows browser APIs available; it does not prove that each feature works.",refreshDiagnostics:"Run check again",diagnosticsCaveat:"Quality, formats and performance vary by device and browser. Some features require HTTPS and permission.",librarySearch:"Search file names",sortName:"Name",sortSize:"Size",sortNewest:"Newest",selectAll:"Select all",downloadOriginals:"Download originals",exportWav:"Convert selected to WAV",deleteSelected:"Delete selected",projectBackup:"Project backup",projectBackupHint:"Includes audio files, tracks and settings in one JSON file. Keep it somewhere safe.",exportBackup:"Export project backup",importBackup:"Import project backup",backupTooLarge:"Project exceeds the safe backup limit (80MB).",backupDone:"Backup exported.",backupImported:"Project imported and opened.",exportDone:"Export completed.",selectFilesFirst:"Select at least one file.",noProjectBackup:"Open a project first.",backupInvalid:"Backup file is invalid or unsupported.",libraryNoMatches:"No files match this search.",librarySelected:"selected files",backupWorking:"Preparing project backup…",wavWorking:"Converting files to WAV…",deleteConfirm:"Delete the selected files from this project?",exportFormat:"Export format",exportBitrate:"Bitrate",exportSelected:"Export selected",ffmpegLoading:"Loading the conversion engine for the first time…",ffmpegReady:"Conversion engine is ready.",ffmpegNeedsInternet:"The conversion engine requires internet access on first use.",videoExtract:"Extract audio from video",videoExtractHint:"Extract the audio track from MP4, MOV, WebM, MKV and other formats supported by the engine.",ffmpegDownloadHint:"The conversion engine (about 31 MB) downloads on first use and is cached on this device when supported.",chooseVideo:"Choose video file",videoWorking:"Extracting audio from video…",videoDone:"Audio extracted and added to the project.",codecWorking:"Converting files…",codecDone:"Conversion completed and files downloaded.",codecFailed:"Conversion failed:",denoiseAudio:"Reduce background noise",pitchQualityNote:"Pitch shifting preserves duration using time-stretch processing; larger shifts may introduce artifacts.",repairWorking:"Restoring audio…"}
};
let lastView="home",transitionBusy=false;
function navigate(view){
 if(!view||view===lastView||transitionBusy)return;
 const next=$("#view-"+view),current=$("#view-"+lastView);
 if(!next)return;
 transitionBusy=true;
 const order=["home","editor","music","dj","voice","ai","mixing","library"];
 const direction=order.indexOf(view)>=order.indexOf(lastView)?1:-1;
 if(current){current.classList.remove("active","view-entering","view-leaving");current.style.setProperty("--view-direction",direction);current.classList.add("view-leaving");}
 next.classList.remove("view-leaving","view-entering");next.style.setProperty("--view-direction",direction);next.classList.add("active","view-entering");
 $(".nav-link,.mobile-dock button").forEach(b=>b.classList.toggle("active",b.dataset.view===view));
 $("#mainNav").classList.remove("open");$("#menuBtn").setAttribute("aria-expanded","false");
 if(view==="mixing"){renderMixerChannels();startMixerMonitor();}else stopMixerMonitor();
 lastView=view;window.scrollTo({top:0,behavior:"smooth"});
 window.setTimeout(()=>{if(current){current.classList.remove("view-leaving");current.style.removeProperty("--view-direction");}next.classList.remove("view-entering");next.style.removeProperty("--view-direction");transitionBusy=false;},620);
}
$$("[data-view]").forEach(b=>b.addEventListener("click",()=>navigate(b.dataset.view)));
$$("[data-go]").forEach(b=>b.addEventListener("click",()=>navigate(b.dataset.go)));
$("#menuBtn").addEventListener("click",()=>{const open=$("#mainNav").classList.toggle("open");$("#menuBtn").setAttribute("aria-expanded",String(open));});
function setLanguage(next){lang=next;try{localStorage.setItem("sas-language",next);}catch(error){}document.documentElement.lang=next;document.documentElement.dir=next==="ar"?"rtl":"ltr";$$("[data-i18n]").forEach(el=>{const value=words[next][el.dataset.i18n];if(value)el.innerHTML=value;});$$("[data-i18n-placeholder]").forEach(el=>{const value=words[next][el.dataset.i18nPlaceholder];if(value)el.placeholder=value;});$("#langBtn").textContent=next==="ar"?"EN":"ع";$("#chooseFile").textContent=words[next].browseFiles;if(typeof updateConnection==="function")updateConnection();if(tracks.length)renderTracks();if(musicEngineReady){renderMusicGrids();renderVirtualKeys();}renderAudioEngineStatus();}
$("#langBtn").addEventListener("click",()=>setLanguage(lang==="ar"?"en":"ar"));
$("#themeBtn").addEventListener("click",()=>{document.body.classList.toggle("light");try{localStorage.setItem("sas-theme",document.body.classList.contains("light")?"light":"dark");}catch(error){}});
try{const savedLanguage=localStorage.getItem("sas-language");if(savedLanguage==="en")setLanguage("en");const savedTheme=localStorage.getItem("sas-theme");if(savedTheme==="light")document.body.classList.add("light");}catch(error){}
function updateConnection(){const online=navigator.onLine;const status=$("#connectionState");status.textContent=online?words[lang].online:words[lang].offline;status.classList.toggle("is-offline",!online);}
window.addEventListener("online",updateConnection);window.addEventListener("offline",updateConnection);updateConnection();
let installPrompt=null;
window.addEventListener("beforeinstallprompt",event=>{event.preventDefault();installPrompt=event;$("#installBtn").hidden=false;});
$("#installBtn").addEventListener("click",async()=>{if(!installPrompt)return;installPrompt.prompt();await installPrompt.userChoice;installPrompt=null;$("#installBtn").hidden=true;});
window.addEventListener("appinstalled",()=>{$("#installBtn").hidden=true;installPrompt=null;});
$("#audioInput").addEventListener("change",e=>{[...e.target.files].forEach(addFile);e.target.value="";});
$("#chooseFile").addEventListener("click",()=>$("#audioInput").click());
async function addFile(file){
 if(!file.type.startsWith("audio/"))return;
 try{
  await ensureActiveProject();
  const url=URL.createObjectURL(file);
  const item={file,url,id:crypto.randomUUID?.()||String(Date.now())+Math.random(),peaks:null,waveState:"loading"};
  files.push(item);renderFiles();loadFile(item);addTrack(item);
  pushHistory();await saveActiveProject();
  analyzeWaveform(item);
 }catch(error){
  console.error("Audio import failed",error);
  alert(lang==="ar"?"تعذّر حفظ الملف في المشروع. تحقق من مساحة التخزين ثم حاول مجدداً.":"Could not save this file to the project. Check available storage and try again.");
 }
}
function loadFile(item){
 currentFile=item;objectUrl=item.url;player.src=item.url;
 $("#trackName").textContent=item.file.name;
 $("#waveEmpty").hidden=true;$("#waveCanvas").hidden=false;
 drawWave();player.load();
}
async function analyzeWaveform(item){
 const AudioContextClass=window.AudioContext||window.webkitAudioContext;
 if(!AudioContextClass||item.file.size>40*1024*1024){item.waveState="unavailable";if(currentFile===item)drawWave();return;}
 let context;
 try{
  context=new AudioContextClass();
  const buffer=await item.file.arrayBuffer();
  const decoded=await context.decodeAudioData(buffer);
  const channels=Array.from({length:decoded.numberOfChannels},(_,i)=>decoded.getChannelData(i));
  const bins=1400, step=Math.max(1,Math.floor(decoded.length/bins)), peaks=[];
  for(let i=0;i<bins;i++){
   const start=i*step,end=Math.min(decoded.length,start+step);
   let low=1,high=-1;
   for(const channel of channels){
    for(let j=start;j<end;j++){const sample=channel[j];if(sample<low)low=sample;if(sample>high)high=sample;}
   }
   peaks.push([low,high]);
  }
  item.peaks=peaks;item.waveState="ready";
 }catch(error){item.waveState="unavailable";}
 finally{if(context&&context.close)context.close().catch(()=>{});}
 if(currentFile===item)drawWave();
}
function removeSourceFile(item){
 [...tracks].filter(t=>t.item===item).forEach(t=>removeTrack(t,true));
 const i=files.indexOf(item);if(i>=0)files.splice(i,1);
 if(currentFile===item){player.pause();player.removeAttribute("src");currentFile=null;objectUrl=null;$("#trackName").textContent=words[lang].noTrack;$("#waveCanvas").hidden=true;$("#waveEmpty").hidden=false;}
 URL.revokeObjectURL(item.url);renderFiles();pushHistory();
}
function renderFiles(){const list=$("#fileList");$("#fileCount").textContent=files.length;list.innerHTML="";if(!files.length){list.innerHTML='<div class="empty-list" data-i18n="emptyFiles"></div>';list.firstChild.textContent=words[lang].emptyFiles;return;}files.forEach(item=>{const row=document.createElement("div");row.className="file-row";const symbol=document.createElement("span");symbol.className="file-symbol";symbol.innerHTML=iconMarkup("wave");const info=document.createElement("div");info.className="file-info";const name=document.createElement("b");name.textContent=item.file.name;const size=document.createElement("small");size.textContent=formatBytes(item.file.size);info.append(name,size);const play=document.createElement("button");play.innerHTML=iconMarkup("play");play.title="Play";play.onclick=()=>loadFile(item);const remove=document.createElement("button");remove.innerHTML=iconMarkup("close");remove.title="Remove";remove.onclick=()=>removeSourceFile(item);row.append(symbol,info,play,remove);list.append(row);});}
function ensureGroupAuxReverb(context){
 if(groupAuxReverb||!context)return groupAuxReverb;
 const convolver=context.createConvolver(),length=Math.floor(context.sampleRate*1.35),buffer=context.createBuffer(2,length,context.sampleRate);
 for(let channel=0;channel<2;channel++){const data=buffer.getChannelData(channel);for(let i=0;i<length;i++)data[i]=(Math.random()*2-1)*Math.pow(1-i/length,3)*.18;}
 convolver.buffer=buffer;convolver.connect(masterAnalyser);groupAuxReverb=convolver;return convolver;
}
function applyGroupBusFx(group){
 const nodes=groupBusFxNodes.get(group.id),context=sharedTrackAudioContext;if(!nodes||!context)return;
 const fx=group.fx||{},now=context.currentTime;
 nodes.low.gain.setTargetAtTime(Math.max(-12,Math.min(12,Number(fx.low)||0)),now,.03);
 const amount=Math.max(0,Math.min(100,Number(fx.compression)||0));
 nodes.compressor.threshold.setTargetAtTime(-12-amount*.28,now,.03);
 nodes.compressor.ratio.setTargetAtTime(1+amount*.055,now,.03);
 nodes.send.gain.setTargetAtTime(Math.max(0,Math.min(1,Number(fx.send)||0)/100*.65),now,.03);
}
function getGroupBusNode(groupId){
 const group=trackGroups.find(g=>g.id===groupId),context=ensureAudioEngine();if(!group||!context)return null;
 let node=groupBusNodes.get(groupId);
 if(!node){
  node=context.createGain();const low=context.createBiquadFilter();low.type="lowshelf";low.frequency.value=160;
  const compressor=context.createDynamicsCompressor();compressor.knee.value=12;compressor.attack.value=.012;compressor.release.value=.2;
  const send=context.createGain(),aux=ensureGroupAuxReverb(context);
  node.connect(low);low.connect(compressor);compressor.connect(masterAnalyser);
  node.connect(send);send.connect(aux);
  groupBusNodes.set(groupId,node);groupBusFxNodes.set(groupId,{low,compressor,send});
 }
 node.gain.value=group.muted?0:Math.max(0,Math.min(1.5,Number(group.volume)||0));applyGroupBusFx(group);return node;
}
function routeTrackToGroup(track){if(!track.analyser)return;try{track.analyser.disconnect();const bus=getGroupBusNode(track.groupId);track.analyser.connect(bus||masterAnalyser);}catch(error){console.warn("Track group routing failed",error);}}
function hasSoloTrack(){return tracks.some(t=>t.solo);}
function hasSoloGroup(){return trackGroups.some(g=>g.solo);}
function isTrackSilenced(track){const group=trackGroups.find(g=>g.id===track.groupId);return !!track.muted||(hasSoloTrack()&&!track.solo)||!!group?.muted||(hasSoloGroup()&&(!group||!group.solo));}
function applyMasterLimiter(){if(!masterLimiterNode)return;masterLimiterNode.threshold.value=masterLimiterEnabled?-1.5:0;masterLimiterNode.knee.value=masterLimiterEnabled?0:40;masterLimiterNode.ratio.value=masterLimiterEnabled?20:1;masterLimiterNode.attack.value=.003;masterLimiterNode.release.value=.12;}
function applyGroupMix(){const solo=hasSoloGroup();trackGroups.forEach(g=>{const node=groupBusNodes.get(g.id);if(node)node.gain.value=(g.muted||(solo&&!g.solo))?0:Math.max(0,Math.min(1.5,Number.isFinite(Number(g.volume))?Number(g.volume):1));applyGroupBusFx(g);});}
function addTrack(item,settings={}){
 const audio=new Audio(item.url);audio.preload="auto";
 const track={id:settings.id||item.id,item,audio,groupId:settings.groupId||null,start:Math.max(0,Number(settings.start)||0),sourceOffset:Math.max(0,Number(settings.sourceOffset)||0),clipDuration:Number.isFinite(settings.clipDuration)?Math.max(.05,settings.clipDuration):null,muted:!!settings.muted,solo:!!settings.solo,volume:Number.isFinite(settings.volume)?settings.volume:.8,pan:Number.isFinite(settings.pan)?Math.max(-1,Math.min(1,settings.pan)):0,rate:Number.isFinite(settings.rate)?Math.max(.5,Math.min(2,settings.rate)):1,fadeIn:Number.isFinite(settings.fadeIn)?Math.max(0,settings.fadeIn):0,fadeOut:Number.isFinite(settings.fadeOut)?Math.max(0,settings.fadeOut):0,loop:!!settings.loop,automation:{gain:Array.isArray(settings.automation?.gain)?settings.automation.gain.map(p=>({time:Number(p.time)||0,value:Number(p.value)||0})):[],pan:Array.isArray(settings.automation?.pan)?settings.automation.pan.map(p=>({time:Number(p.time)||0,value:Number(p.value)||0})):[]},effects:{bass:Number(settings.effects?.bass)||0,mid:Number(settings.effects?.mid)||0,treble:Number(settings.effects?.treble)||0,compression:Number(settings.effects?.compression)||0,reverb:Number(settings.effects?.reverb)||0,echo:Number(settings.effects?.echo)||0,distortion:Number(settings.effects?.distortion)||0},element:null,clip:null,audioContext:null,gainNode:null,panNode:null,sourceNode:null,effectNodes:null,analyser:null};
 audio.volume=track.volume;
 try{
  const context=ensureAudioEngine();
  if(context){
   track.audioContext=context;
   track.sourceNode=context.createMediaElementSource(audio);
   track.gainNode=context.createGain();
   track.panNode=context.createStereoPanner?context.createStereoPanner():null;
   track.analyser=context.createAnalyser();track.analyser.fftSize=2048;
   setupTrackEffects(track);
   if(track.panNode){track.gainNode.connect(track.panNode);track.panNode.connect(track.analyser);}
   else track.gainNode.connect(track.analyser);
   routeTrackToGroup(track);
   track.gainNode.gain.value=track.volume;
   if(track.panNode)track.panNode.pan.value=track.pan;
   audio.volume=1;
  }
 }catch(error){console.warn("Track audio graph unavailable; using native volume",error);track.audioContext=null;track.gainNode=null;track.panNode=null;}
 audio.addEventListener("loadedmetadata",()=>{if(track.clipDuration===null){track.clipDuration=Math.max(.05,audio.duration-track.sourceOffset);pushHistory();}renderTracks();});
 tracks.push(track);renderTracks();return track;
}
function makeDistortionCurve(amount){const n=44100,curve=new Float32Array(n),k=Math.max(0,amount)*120;for(let i=0;i<n;i++){const x=i*2/n-1;curve[i]=k?((3+k)*x*20*Math.PI/180)/(Math.PI+k*Math.abs(x)):x;}return curve;}
function setupTrackEffects(t){
 const c=t.audioContext;if(!c||!t.sourceNode||!t.gainNode)return;const e=t.effects||{};
 const low=c.createBiquadFilter(),mid=c.createBiquadFilter(),high=c.createBiquadFilter();low.type="lowshelf";low.frequency.value=120;mid.type="peaking";mid.frequency.value=1000;mid.Q.value=.8;high.type="highshelf";high.frequency.value=8000;
 low.gain.value=e.bass||0;mid.gain.value=e.mid||0;high.gain.value=e.treble||0;
 const shaper=c.createWaveShaper();shaper.oversample="2x";shaper.curve=makeDistortionCurve(e.distortion||0);
 const comp=c.createDynamicsCompressor();comp.threshold.value=-18-(e.compression||0)*.42;comp.knee.value=18;comp.ratio.value=1+(e.compression||0)*.32;comp.attack.value=.012;comp.release.value=.22;
 t.sourceNode.connect(low);low.connect(mid);mid.connect(high);high.connect(shaper);shaper.connect(comp);comp.connect(t.gainNode);
 const delay=c.createDelay(1),echo=c.createGain();delay.delayTime.value=.24;echo.gain.value=Math.min(.42,(e.echo||0)/100*.42);comp.connect(delay);delay.connect(echo);echo.connect(t.gainNode);
 const convolver=c.createConvolver(),len=Math.floor(c.sampleRate*1.6),ir=c.createBuffer(2,len,c.sampleRate);
 for(let ch=0;ch<2;ch++){const a=ir.getChannelData(ch);for(let i=0;i<len;i++)a[i]=(Math.random()*2-1)*Math.pow(1-i/len,2.8)*.22;}
 convolver.buffer=ir;const reverb=c.createGain();reverb.gain.value=Math.min(.5,(e.reverb||0)/100*.5);comp.connect(convolver);convolver.connect(reverb);reverb.connect(t.gainNode);
 t.effectNodes={low,mid,high,shaper,compressor:comp,echo,reverb};
}
function updateTrackEffects(t){const n=t?.effectNodes,e=t?.effects,c=t?.audioContext;if(!n||!e||!c)return;const now=c.currentTime;
 n.low.gain.setTargetAtTime(e.bass||0,now,.025);n.mid.gain.setTargetAtTime(e.mid||0,now,.025);n.high.gain.setTargetAtTime(e.treble||0,now,.025);
 n.compressor.threshold.setTargetAtTime(-18-(e.compression||0)*.42,now,.025);n.compressor.ratio.setTargetAtTime(1+(e.compression||0)*.32,now,.025);
 n.echo.gain.setTargetAtTime(Math.min(.42,(e.echo||0)/100*.42),now,.025);n.reverb.gain.setTargetAtTime(Math.min(.5,(e.reverb||0)/100*.5),now,.025);n.shaper.curve=makeDistortionCurve(e.distortion||0);
}
function renderEffectControls(){const t=selectedTrack();if(!t)return;["bass","mid","treble","compression","reverb","echo","distortion"].forEach(k=>{const el=$("#fx-"+k),out=$("#fxv-"+k);if(el)el.value=t.effects?.[k]||0;if(out)out.textContent=el?el.value:"0";});}
function timelineWidth(seconds){return seconds*timelineZoom;}
function trackDuration(track){const source=Number.isFinite(track.clipDuration)?track.clipDuration:(Number.isFinite(track.audio.duration)?Math.max(.05,track.audio.duration-track.sourceOffset):12);return source/Math.max(.01,track.rate||1);}
function captureEditState(){return tracks.map(t=>({id:t.id,itemId:t.item.id,groupId:t.groupId||null,start:t.start,sourceOffset:t.sourceOffset,clipDuration:t.clipDuration,muted:t.muted,solo:t.solo,volume:t.volume,pan:t.pan,rate:t.rate,fadeIn:t.fadeIn,fadeOut:t.fadeOut,loop:t.loop,automation:{gain:(t.automation?.gain||[]).map(p=>({...p})),pan:(t.automation?.pan||[]).map(p=>({...p}))},effects:{...t.effects}}));}
function updateHistoryButtons(){if($("#undoBtn"))$("#undoBtn").disabled=historyIndex<=0;if($("#redoBtn"))$("#redoBtn").disabled=historyIndex<0||historyIndex>=history.length-1;}
function pushHistory(){
 if(restoringHistory)return;
 const snapshot=captureEditState();if(historyIndex>=0&&JSON.stringify(history[historyIndex])===JSON.stringify(snapshot))return;
 history=history.slice(0,historyIndex+1);history.push(snapshot);if(history.length>100)history.shift();historyIndex=history.length-1;updateHistoryButtons();saveActiveProject();
}
function scheduleHistory(){clearTimeout(historyTimer);historyTimer=setTimeout(pushHistory,350);}
function restoreEditState(snapshot){
 if(!snapshot)return;restoringHistory=true;stopMulti();
 tracks.forEach(t=>{t.audio.pause();t.audio.removeAttribute("src");});tracks.splice(0,tracks.length);
 snapshot.forEach(saved=>{const item=files.find(f=>f.id===saved.itemId);if(item)addTrack(item,saved);});
 renderTracks();applyTrackMix();restoringHistory=false;updateHistoryButtons();saveActiveProject();
}
function undoEdit(){if(historyIndex<=0)return;historyIndex--;restoreEditState(history[historyIndex]);}
function redoEdit(){if(historyIndex>=history.length-1)return;historyIndex++;restoreEditState(history[historyIndex]);}
function selectedTrack(){return tracks.find(t=>t.id===$("#editTrackSelect")?.value)||tracks[0]||null;}
function copySelectedClip(){const t=selectedTrack();if(!t)return;clipClipboard={itemId:t.item.id,sourceOffset:t.sourceOffset,clipDuration:t.clipDuration,volume:t.volume,muted:t.muted,solo:t.solo,pan:t.pan,rate:t.rate,fadeIn:t.fadeIn,fadeOut:t.fadeOut};}
function pasteClipAtPlayhead(){if(!clipClipboard)return;const item=files.find(f=>f.id===clipClipboard.itemId);if(!item)return;const id=crypto.randomUUID?crypto.randomUUID():String(Date.now())+Math.random();addTrack(item,{...clipClipboard,id,start:Math.max(0,multiTime)});const select=$("#editTrackSelect");if(select)select.value=id;pushHistory();}
function mergeSelectedWithNext(){const t=selectedTrack();if(!t)return;const next=tracks.filter(x=>x!==t&&x.item===t.item).sort((a,b)=>a.start-b.start).find(x=>x.start>=t.start+trackDuration(t)-.051);if(!next){alert(lang==="ar"?"لا يوجد مقطع تالٍ متصل من الملف نفسه لدمجه.":"No adjacent clip from the same source is available to merge.");return;}const gap=next.start-(t.start+trackDuration(t)),sourceGap=next.sourceOffset-(t.sourceOffset+trackDuration(t)*(t.rate||1));if(Math.abs(gap)>.06||Math.abs(sourceGap)>.06){alert(lang==="ar"?"يجب أن يكون المقطعان متجاورين ومتصلين من المصدر نفسه.":"Clips must be adjacent and continuous in the same source.");return;}t.clipDuration=(trackDuration(t)+trackDuration(next))*(t.rate||1);next.audio.pause();next.audio.removeAttribute("src");next.audio.load();tracks.splice(tracks.indexOf(next),1);renderTracks();pushHistory();}
function encodeWav(buffer){const channels=buffer.numberOfChannels,samples=buffer.length,bytes=44+samples*channels*2,view=new DataView(new ArrayBuffer(bytes));const str=(o,s)=>{for(let i=0;i<s.length;i++)view.setUint8(o+i,s.charCodeAt(i));};str(0,"RIFF");view.setUint32(4,bytes-8,true);str(8,"WAVE");str(12,"fmt ");view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,channels,true);view.setUint32(24,buffer.sampleRate,true);view.setUint32(28,buffer.sampleRate*channels*2,true);view.setUint16(32,channels*2,true);view.setUint16(34,16,true);str(36,"data");view.setUint32(40,samples*channels*2,true);let p=44;for(let i=0;i<samples;i++)for(let ch=0;ch<channels;ch++){let v=Math.max(-1,Math.min(1,buffer.getChannelData(ch)[i]));view.setInt16(p,v<0?v*32768:v*32767,true);p+=2;}return new Blob([view],{type:"audio/wav"});}
async function decodeItem(item){const AC=window.AudioContext||window.webkitAudioContext;if(!AC)throw Error("Web Audio unavailable");const ctx=new AC();try{return await ctx.decodeAudioData(await item.file.arrayBuffer());}finally{ctx.close().catch(()=>{});}}
async function createProcessedCopy(mode){const t=selectedTrack();if(!t)return;const item=t.item;try{stopMulti();setProcessStatus(lang==="ar"?"جارٍ معالجة نسخة جديدة…":"Processing a new copy…");const src=await decodeItem(item);let channels=Array.from({length:src.numberOfChannels},(_,i)=>new Float32Array(src.getChannelData(i)));let rate=src.sampleRate;
 if(mode==="reverse")channels.forEach(ch=>ch.reverse());
 if(mode==="mono"){const mono=new Float32Array(src.length);channels.forEach(ch=>{for(let i=0;i<mono.length;i++)mono[i]+=ch[i]/channels.length;});channels=[mono];}
 if(mode==="silence"){const frame=Math.max(1,Math.floor(rate*.02)),threshold=.008;let first=src.length,last=0;for(let s=0;s<src.length;s+=frame){let peak=0;for(const ch of channels)for(let j=s;j<Math.min(src.length,s+frame);j++)peak=Math.max(peak,Math.abs(ch[j]));if(peak>threshold){first=Math.min(first,s);last=Math.min(src.length,s+frame);}}if(last<=first)throw Error(lang==="ar"?"لم يُعثر على صوت أعلى من عتبة الصمت.":"No audio above the silence threshold was found.");channels=channels.map(ch=>ch.slice(first,last));}
 if(mode==="gate"){const frame=Math.max(1,Math.floor(rate*.01)),threshold=.006;channels.forEach(ch=>{for(let s=0;s<ch.length;s+=frame){let peak=0;for(let j=s;j<Math.min(ch.length,s+frame);j++)peak=Math.max(peak,Math.abs(ch[j]));if(peak<threshold)ch.fill(0,s,Math.min(ch.length,s+frame));}});}
 if(mode==="clicks"){const radius=Math.max(2,Math.floor(rate*.0008));channels.forEach(ch=>{const copy=new Float32Array(ch);for(let i=radius;i<ch.length-radius;i++){const before=copy[i-1],after=copy[i+1],v=copy[i];if(Math.abs(v-(before+after)*.5)>.72&&Math.abs(before-after)<.12){const blend=(before+after)*.5;for(let k=-radius;k<=radius;k++){const p=i+k;if(p>=0&&p<ch.length){const w=1-Math.abs(k)/(radius+1);ch[p]=copy[p]*(1-w)+blend*w;}}}}});}
 if(mode==="pitch"){const semitones=Math.max(-12,Math.min(12,Number($("#pitchShiftInput")?.value)||0)),factor=Math.pow(2,semitones/12);if(!semitones)throw Error(lang==="ar"?"أدخل قيمة بين -12 و12 نصف نغمة.":"Enter a value from -12 to 12 semitones.");const length=Math.max(1,Math.floor(src.length/factor));channels=channels.map(ch=>{const out=new Float32Array(length);for(let i=0;i<length;i++){const pos=i*factor,a=Math.floor(pos),f=pos-a,b=Math.min(ch.length-1,a+1);out[i]=ch[a]*(1-f)+ch[b]*f;}return out;});}
 const outCtx=new (window.AudioContext||window.webkitAudioContext)();let out;try{out=outCtx.createBuffer(channels.length,channels[0].length,rate);channels.forEach((ch,i)=>out.copyToChannel(ch,i));}finally{outCtx.close().catch(()=>{});}const blob=encodeWav(out),name=item.file.name.replace(/\.[^.]+$/,"")+"-"+mode+".wav",file=new File([blob],name,{type:"audio/wav"});await addFile(file);setProcessStatus(lang==="ar"?"اكتملت المعالجة وأُضيفت نسخة WAV جديدة إلى المشروع.":"Processing complete. A new WAV copy was added to the project.");}
 catch(error){console.error("Audio processing failed",error);setProcessStatus(error.message|| (lang==="ar"?"تعذرت المعالجة.":"Processing failed."));}}

/* Phase 17 — spectral analysis and frequency-band editing */
let spectralState={item:null,frames:[],duration:0,sampleRate:0,selection:null};
function fftRadix2(real,imag){
 const n=real.length;
 for(let i=1,j=0;i<n;i++){let bit=n>>1;for(;j&bit;bit>>=1)j^=bit;j^=bit;if(i<j){[real[i],real[j]]=[real[j],real[i]];[imag[i],imag[j]]=[imag[j],imag[i]];}}
 for(let len=2;len<=n;len<<=1){const angle=-2*Math.PI/len,wlenR=Math.cos(angle),wlenI=Math.sin(angle);for(let i=0;i<n;i+=len){let wr=1,wi=0;for(let j=0;j<len/2;j++){const uR=real[i+j],uI=imag[i+j],vR=real[i+j+len/2]*wr-imag[i+j+len/2]*wi,vI=real[i+j+len/2]*wi+imag[i+j+len/2]*wr;real[i+j]=uR+vR;imag[i+j]=uI+vI;real[i+j+len/2]=uR-vR;imag[i+j+len/2]=uI-vI;const nr=wr*wlenR-wi*wlenI;wi=wr*wlenI+wi*wlenR;wr=nr;}}}
}
async function analyzeSpectrogram(){
 const track=selectedTrack();if(!track){setSpectralStatus(lang==="ar"?"حدد مساراً صوتياً أولاً.":"Select an audio track first.");return;}
 const item=track.item,status=$("#spectralStatus"),canvas=$("#spectrogramCanvas");
 if(item.file.size>35*1024*1024){setSpectralStatus(lang==="ar"?"الملف أكبر من حد التحليل الآمن (35 ميغابايت).":"File exceeds the safe analysis limit (35 MB).");return;}
 try{
  setSpectralStatus(lang==="ar"?"جارٍ تحليل الترددات…":"Analyzing frequencies…");
  if(canvas){const ctx=canvas.getContext("2d");ctx.clearRect(0,0,canvas.width,canvas.height);}
  const audio=await decodeItem(item),channelCount=audio.numberOfChannels,source=audio.getChannelData(0),size=1024,hop=Math.max(512,Math.ceil(audio.length/(3500*512))*512),count=Math.max(1,Math.min(3500,Math.floor((audio.length-size)/hop)+1)),frames=[];
  const real=new Float32Array(size),imag=new Float32Array(size);
  for(let frame=0;frame<count;frame++){
   const start=frame*hop;let energy=0;
   for(let i=0;i<size;i++){let sample=0;for(let ch=0;ch<channelCount;ch++)sample+=(audio.getChannelData(ch)[start+i]||0)/channelCount;const window=.5-.5*Math.cos(2*Math.PI*i/(size-1));real[i]=sample*window;imag[i]=0;energy+=sample*sample;}
   fftRadix2(real,imag);const bins=new Float32Array(size/2);
   for(let k=1;k<size/2;k++)bins[k]=20*Math.log10(Math.max(1e-7,Math.hypot(real[k],imag[k])/(size/2)));
   frames.push(bins);
   if(frame%80===0)await new Promise(resolve=>setTimeout(resolve,0));
  }
  spectralState={item,frames,duration:audio.duration,sampleRate:audio.sampleRate,selection:null,hop,size};
  drawSpectrogram();setSpectralStatus((lang==="ar"?"اكتمل التحليل · ":"Analysis complete · ")+frames.length+" "+(lang==="ar"?"إطاراً":"frames")+" · "+Math.round(audio.sampleRate)+" Hz");
 }catch(error){console.error("Spectrogram analysis failed",error);setSpectralStatus((lang==="ar"?"تعذر تحليل الملف: ":"Spectrogram analysis failed: ")+(error.message||error));}
}
function spectralFrequencyAt(y,height){const min=30,max=Math.min(11000,spectralState.sampleRate/2);return max*Math.pow(min/max,Math.max(0,Math.min(1,y/height)));}
function drawSpectrogram(){
 const canvas=$("#spectrogramCanvas");if(!canvas||!spectralState.frames.length)return;
 const width=Math.max(320,canvas.clientWidth||900),height=360,dpr=Math.min(2,window.devicePixelRatio||1);
 canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);canvas.style.height=height+"px";
 const ctx=canvas.getContext("2d");ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,width,height);
 const frames=spectralState.frames,binCount=frames[0].length,min=30,max=Math.min(11000,spectralState.sampleRate/2),image=ctx.createImageData(width,height);
 for(let x=0;x<width;x++){const frame=frames[Math.min(frames.length-1,Math.floor(x/width*frames.length))];for(let y=0;y<height;y++){const freq=max*Math.pow(min/max,1-y/height),bin=Math.max(1,Math.min(binCount-1,Math.round(freq*spectralState.size/spectralState.sampleRate))),db=frame[bin],v=Math.max(0,Math.min(1,(db+90)/72)),p=(y*width+x)*4;image.data[p]=Math.round(20+v*205);image.data[p+1]=Math.round(22+v*115);image.data[p+2]=Math.round(48+v*190);image.data[p+3]=255;}}
 ctx.putImageData(image,0,0);
 ctx.strokeStyle="rgba(255,255,255,.20)";ctx.fillStyle="rgba(255,255,255,.7)";ctx.font="10px sans-serif";
 [100,250,500,1000,2000,4000,8000].filter(f=>f<max).forEach(f=>{const y=height*(1-Math.log(f/min)/Math.log(max/min));ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(width,y);ctx.stroke();ctx.fillText(f>=1000?(f/1000)+"k":String(f),6,Math.max(11,y-3));});
 if(spectralState.selection){const s=spectralState.selection,x1=s.x1*width,x2=s.x2*width,y1=s.y1*height,y2=s.y2*height;ctx.fillStyle="rgba(217,185,120,.18)";ctx.fillRect(Math.min(x1,x2),Math.min(y1,y2),Math.abs(x2-x1),Math.abs(y2-y1));ctx.strokeStyle="#e5c982";ctx.lineWidth=1.5;ctx.strokeRect(Math.min(x1,x2),Math.min(y1,y2),Math.abs(x2-x1),Math.abs(y2-y1));}
}
function setSpectralStatus(message){const el=$("#spectralStatus");if(el)el.textContent=message;}
function updateSpectralSelection(){
 const s=spectralState.selection;if(!s||!spectralState.duration)return;
 const t1=Math.min(s.x1,s.x2)*spectralState.duration,t2=Math.max(s.x1,s.x2)*spectralState.duration;
 const f1=spectralFrequencyAt(Math.max(s.y1,s.y2)*360,360),f2=spectralFrequencyAt(Math.min(s.y1,s.y2)*360,360);
 const low=Math.max(30,Math.min(f1,f2)),high=Math.max(low+20,Math.max(f1,f2));
 $("#spectralSelectionInfo").textContent=(lang==="ar"?"الزمن: ":"Time: ")+t1.toFixed(2)+"–"+t2.toFixed(2)+" s · "+(lang==="ar"?"التردد: ":"Frequency: ")+Math.round(low)+"–"+Math.round(high)+" Hz";
 $("#spectralLowHz").value=Math.round(low);$("#spectralHighHz").value=Math.round(high);
}
async function applySpectralBandReduction(){
 const item=spectralState.item,low=Number($("#spectralLowHz")?.value),high=Number($("#spectralHighHz")?.value);
 if(!item){setSpectralStatus(lang==="ar"?"حلّل ملفاً أولاً.":"Analyze a file first.");return;}
 if(!Number.isFinite(low)||!Number.isFinite(high)||low<20||high<=low||high>20000){setSpectralStatus(lang==="ar"?"نطاق التردد غير صالح.":"Invalid frequency range.");return;}
 try{
  setSpectralStatus(lang==="ar"?"جارٍ تخفيف النطاق الترددي وإنشاء نسخة…":"Reducing the frequency band and creating a copy…");
  const source=await decodeItem(item),Offline=window.OfflineAudioContext||window.webkitOfflineAudioContext;if(!Offline)throw Error("OfflineAudioContext unavailable");
  const offline=new Offline(source.numberOfChannels,source.length,source.sampleRate),buffer=offline.createBufferSource();buffer.buffer=source;
  const notch=offline.createBiquadFilter();notch.type="notch";notch.frequency.value=Math.min(source.sampleRate*.48,Math.sqrt(low*high));notch.Q.value=Math.max(.5,Math.min(20,Math.sqrt(low*high)/(high-low)));
  buffer.connect(notch);notch.connect(offline.destination);buffer.start(0);
  const rendered=await offline.startRendering(),blob=encodeWav(rendered),file=new File([blob],item.file.name.replace(/\.[^.]+$/,"")+"-spectral-reduced.wav",{type:"audio/wav",lastModified:Date.now()});
  await addFile(file);setSpectralStatus(lang==="ar"?"تم إنشاء نسخة WAV مع تخفيف النطاق الترددي المحدد على الملف بالكامل؛ الأصل محفوظ.":"Created a WAV copy with the selected frequency band reduced across the full file; original preserved.");
 }catch(error){console.error("Spectral band processing failed",error);setSpectralStatus((lang==="ar"?"تعذرت المعالجة: ":"Processing failed: ")+(error.message||error));}
}
function bindSpectrogramCanvas(){
 const canvas=$("#spectrogramCanvas");if(!canvas||canvas.dataset.bound)return;canvas.dataset.bound="1";let start=null;
 canvas.addEventListener("pointerdown",e=>{if(!spectralState.frames.length)return;const r=canvas.getBoundingClientRect();start={x:Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)),y:Math.max(0,Math.min(1,(e.clientY-r.top)/r.height))};spectralState.selection={x1:start.x,y1:start.y,x2:start.x,y2:start.y};canvas.setPointerCapture?.(e.pointerId);drawSpectrogram();});
 canvas.addEventListener("pointermove",e=>{if(!start)return;const r=canvas.getBoundingClientRect();spectralState.selection.x2=Math.max(0,Math.min(1,(e.clientX-r.left)/r.width));spectralState.selection.y2=Math.max(0,Math.min(1,(e.clientY-r.top)/r.height));drawSpectrogram();updateSpectralSelection();});
 const finish=()=>{if(start){start=null;updateSpectralSelection();}};canvas.addEventListener("pointerup",finish);canvas.addEventListener("pointercancel",finish);
}
$("#analyzeSpectrogramBtn")?.addEventListener("click",analyzeSpectrogram);
$("#applySpectralReductionBtn")?.addEventListener("click",applySpectralBandReduction);
bindSpectrogramCanvas();
window.addEventListener("resize",()=>{if(spectralState.frames.length)drawSpectrogram();});


/* Phase 18 — monophonic pitch analysis and scale-alignment correction */
let pitchState={item:null,notes:[],medianMidi:null,sampleRate:0,duration:0};
const pitchNoteNames=["C","C♯","D","D♯","E","F","F♯","G","G♯","A","A♯","B"];
const majorScale=[0,2,4,5,7,9,11],minorScale=[0,2,3,5,7,8,10];
function midiFrequency(midi){return 440*Math.pow(2,(midi-69)/12);}
function midiLabel(midi){const n=Math.round(midi);return pitchNoteNames[(n%12+12)%12]+(Math.floor(n/12)-1);}
function medianNumber(values){if(!values.length)return null;const a=[...values].sort((x,y)=>x-y),m=Math.floor(a.length/2);return a.length%2?a[m]:(a[m-1]+a[m])/2;}
async function analyzePitchTrack(){
 const track=selectedTrack();if(!track){setPitchStatus(lang==="ar"?"حدد مساراً صوتياً أولاً.":"Select an audio track first.");return;}
 const item=track.item;if(item.file.size>30*1024*1024){setPitchStatus(lang==="ar"?"الملف أكبر من حد التحليل الآمن (30 ميغابايت).":"File exceeds the safe analysis limit (30 MB).");return;}
 try{
  setPitchStatus(lang==="ar"?"جارٍ اكتشاف النغمات…":"Detecting notes…");
  const audio=await decodeItem(item),channels=Array.from({length:audio.numberOfChannels},(_,i)=>audio.getChannelData(i)),stride=2,rate=audio.sampleRate/stride,length=Math.floor(audio.length/stride),mono=new Float32Array(length);
  for(let i=0;i<length;i++){let v=0;for(const ch of channels)v+=ch[i*stride]||0;mono[i]=v/channels.length;}
  const size=1024,hop=2048,minLag=Math.max(20,Math.floor(rate/500)),maxLag=Math.min(220,Math.floor(rate/55)),count=Math.min(1200,Math.max(0,Math.floor((length-size)/hop)+1)),notes=[];
  for(let frame=0;frame<count;frame++){
   const start=frame*hop;let rms=0;for(let i=0;i<size;i++)rms+=mono[start+i]*mono[start+i];rms=Math.sqrt(rms/size);
   if(rms<.012){notes.push({time:start/rate,midi:null,confidence:0});continue;}
   const diff=new Float32Array(maxLag+1),raw=new Float32Array(maxLag+1);
   for(let tau=minLag;tau<=maxLag;tau++){let sum=0;for(let i=0;i<size-maxLag;i++){const d=mono[start+i]-mono[start+i+tau];sum+=d*d;}raw[tau]=sum;}
   let running=0,chosen=-1;
   for(let tau=1;tau<=maxLag;tau++){running+=raw[tau];diff[tau]=running?raw[tau]*tau/running:1;if(tau>=minLag&&diff[tau]<.16){chosen=tau;while(chosen+1<=maxLag&&diff[chosen+1]<diff[chosen])chosen++;break;}}
   if(chosen<0){let best=1;for(let tau=minLag;tau<=maxLag;tau++)if(diff[tau]<best){best=diff[tau];chosen=tau;}if(best>.28)chosen=-1;}
   let midi=null,confidence=0;
   if(chosen>0){const hz=rate/chosen;if(hz>=55&&hz<=500){midi=69+12*Math.log2(hz/440);confidence=Math.max(0,1-diff[chosen]);}}
   notes.push({time:start/rate,midi,confidence});
   if(frame%80===0)await new Promise(resolve=>setTimeout(resolve,0));
  }
  const valid=notes.filter(n=>n.midi!==null&&n.confidence>.45).map(n=>n.midi);
  if(!valid.length)throw Error(lang==="ar"?"لم يتم اكتشاف نغمات واضحة. جرّب تسجيلاً منفرداً أو أوضح.":"No stable pitched notes detected. Try a clearer monophonic recording.");
  pitchState={item,notes,medianMidi:medianNumber(valid),sampleRate:audio.sampleRate,duration:audio.duration};
  drawPitchTrack();renderPitchSummary();
  setPitchStatus((lang==="ar"?"اكتمل التحليل · ":"Analysis complete · ")+valid.length+" "+(lang==="ar"?"نغمة موثوقة":"confident frames"));
 }catch(error){console.error("Pitch analysis failed",error);setPitchStatus((lang==="ar"?"تعذر تحليل النغمة: ":"Pitch analysis failed: ")+(error.message||error));}
}
function drawPitchTrack(){
 const canvas=$("#pitchTrackCanvas");if(!canvas||!pitchState.notes.length)return;
 const width=Math.max(320,canvas.clientWidth||900),height=220,dpr=Math.min(2,window.devicePixelRatio||1);canvas.width=width*dpr;canvas.height=height*dpr;canvas.style.height=height+"px";
 const ctx=canvas.getContext("2d");ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,width,height);
 const valid=pitchState.notes.filter(n=>n.midi!==null);if(!valid.length)return;
 const low=Math.floor(Math.min(...valid.map(n=>n.midi))-2),high=Math.ceil(Math.max(...valid.map(n=>n.midi))+2),range=Math.max(4,high-low),duration=pitchState.duration;
 ctx.strokeStyle="rgba(255,255,255,.13)";ctx.fillStyle="rgba(255,255,255,.65)";ctx.font="10px sans-serif";
 for(let note=low;note<=high;note++){const y=height-(note-low)/range*height;ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(width,y);ctx.stroke();if(note%12===0)ctx.fillText(midiLabel(note),5,Math.max(10,y-3));}
 ctx.strokeStyle="#d9b978";ctx.lineWidth=2;ctx.beginPath();let open=false;
 pitchState.notes.forEach(n=>{if(n.midi===null){open=false;return;}const x=n.time/duration*width,y=height-(n.midi-low)/range*height;if(!open){ctx.moveTo(x,y);open=true;}else ctx.lineTo(x,y);});ctx.stroke();
}
function renderPitchSummary(){
 const el=$("#pitchSummary");if(!el)return;const midi=pitchState.medianMidi;
 el.textContent=(lang==="ar"?"النغمة الوسطية المكتشفة: ":"Detected median note: ")+midiLabel(midi)+" · "+midiFrequency(midi).toFixed(1)+" Hz";
}
function setPitchStatus(message){const el=$("#pitchStatus");if(el)el.textContent=message;}
function suggestScaleShift(){
 if(!pitchState.notes.length)return null;
 const root=Number($("#pitchRoot")?.value)||0,mode=$("#pitchMode")?.value||"major",scale=mode==="minor"?minorScale:majorScale;
 const valid=pitchState.notes.filter(n=>n.midi!==null&&n.confidence>.45);if(!valid.length)return null;
 let best={shift:0,score:-1};
 for(let shift=-6;shift<=6;shift++){let score=0;for(const n of valid){const pc=((Math.round(n.midi)+shift-root)%12+12)%12;if(scale.includes(pc))score+=n.confidence;}if(score>best.score)best={shift,score};}
 return {...best,coverage:best.score/valid.reduce((s,n)=>s+n.confidence,0)};
}
async function applyScalePitchCorrection(){
 const item=pitchState.item;if(!item){setPitchStatus(lang==="ar"?"حلّل النغمات أولاً.":"Analyze the pitch first.");return;}
 const suggestion=suggestScaleShift();if(!suggestion){setPitchStatus(lang==="ar"?"لا توجد بيانات نغمية كافية.":"Not enough pitch data.");return;}
 const semitones=suggestion.shift;if(!semitones){setPitchStatus(lang==="ar"?"التحليل لا يقترح تغييراً؛ النغمات قريبة بالفعل من السلم المحدد.":"No global shift suggested; detected notes already align closely with the selected scale.");return;}
 if(suggestion.coverage<.55){setPitchStatus(lang==="ar"?"الثقة في السلم منخفضة؛ لم يتم تطبيق التصحيح. جرّب اختيار سلم آخر أو تسجيلاً أنقى.":"Scale confidence is low; correction was not applied. Try another scale or a cleaner recording.");return;}
 try{
  setPitchStatus(lang==="ar"?"جارٍ تطبيق تصحيح عام للطبقة…":"Applying global pitch alignment…");
  const ff=await getFFmpeg(),token="pitchfix_"+Date.now(),ext=(item.file.name.match(/\.([^.]+)$/)||[])[1]?.toLowerCase()||"audio",input=token+"."+safeMediaName(ext),output=token+".wav";
  await ff.writeFile(input,new Uint8Array(await item.file.arrayBuffer()));
  const source=await decodeItem(item),factor=Math.pow(2,semitones/12),newRate=Math.round(source.sampleRate*factor),filter="asetrate="+newRate+",atempo="+(1/factor).toFixed(8)+",aresample="+source.sampleRate;
  const code=await ff.exec(["-i",input,"-map","0:a:0","-af",filter,"-c:a","pcm_s16le",output]);
  if(code!==0)throw Error("Pitch correction filter failed: "+code);
  const data=await ff.readFile(output),blob=new Blob([data],{type:"audio/wav"}),file=new File([blob],item.file.name.replace(/\.[^.]+$/,"")+"-scale-aligned.wav",{type:"audio/wav",lastModified:Date.now()});
  await ff.deleteFile(input).catch(()=>{});await ff.deleteFile(output).catch(()=>{});await addFile(file);
  setPitchStatus((lang==="ar"?"أُنشئت نسخة WAV بتصحيح عام مقداره ":"Created a new WAV copy with global pitch shift of ")+(semitones>0?"+":"")+semitones+" "+(lang==="ar"?"نصف نغمة.":"semitones."));
 }catch(error){console.error("Scale pitch correction failed",error);setPitchStatus((lang==="ar"?"تعذر التصحيح: ":"Correction failed: ")+(error.message||error));}
}
function bindPitchCanvas(){const canvas=$("#pitchTrackCanvas");if(!canvas||canvas.dataset.bound)return;canvas.dataset.bound="1";window.addEventListener("resize",()=>{if(pitchState.notes.length)drawPitchTrack();});}
$("#analyzePitchBtn")?.addEventListener("click",analyzePitchTrack);
$("#applyScaleCorrectionBtn")?.addEventListener("click",applyScalePitchCorrection);
bindPitchCanvas();





/* Phase 22 — PCM 16/24-bit mastering export */
function encodeWavWithDepth(buffer,bitDepth=24){
 const depth=bitDepth===16?16:24,channels=buffer.numberOfChannels,samples=buffer.length,bytesPerSample=depth/8,dataBytes=samples*channels*bytesPerSample,view=new DataView(new ArrayBuffer(44+dataBytes));
 const write=(offset,value)=>{for(let i=0;i<value.length;i++)view.setUint8(offset+i,value.charCodeAt(i));};
 write(0,"RIFF");view.setUint32(4,view.byteLength-8,true);write(8,"WAVE");write(12,"fmt ");view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,channels,true);view.setUint32(24,buffer.sampleRate,true);view.setUint32(28,buffer.sampleRate*channels*bytesPerSample,true);view.setUint16(32,channels*bytesPerSample,true);view.setUint16(34,depth,true);write(36,"data");view.setUint32(40,dataBytes,true);
 let p=44;for(let i=0;i<samples;i++)for(let ch=0;ch<channels;ch++){const v=Math.max(-1,Math.min(1,buffer.getChannelData(ch)[i]));if(depth===16){view.setInt16(p,v<0?v*32768:v*32767,true);p+=2;}else{let n=Math.round(v<0?v*8388608:v*8388607);if(n<0)n+=16777216;view.setUint8(p,n&255);view.setUint8(p+1,(n>>8)&255);view.setUint8(p+2,(n>>16)&255);p+=3;}}
 return new Blob([view],{type:"audio/wav"});
}

/* Phase 21 — offline timeline rendering */
async function renderProjectMix(){
 const button=$("#renderProjectMixBtn"),status=$("#renderProjectMixStatus");
 if(!tracks.length){if(status)status.textContent=lang==="ar"?"أضف مسارات إلى المشروع أولاً.":"Add tracks to the project first.";return;}
 if(button)button.disabled=true;
 try{
  stopMulti();
  if(status)status.textContent=lang==="ar"?"جارٍ تجهيز المسارات والرندر…":"Preparing tracks and rendering…";
  const active=tracks.filter(t=>!isTrackSilenced(t));
  if(!active.length)throw new Error(lang==="ar"?"لا توجد مسارات مسموعة؛ تحقق من Mute وSolo.":"No audible tracks. Check mute and solo states.");
  const decoded=new Map();let duration=0;
  for(const t of active){
   let buffer=decoded.get(t.item.id);
   if(!buffer){buffer=await decodeItem(t.item);decoded.set(t.item.id,buffer);}
   const sourceDuration=Math.max(0,buffer.duration-t.sourceOffset);
   const clipSourceDuration=Number.isFinite(t.clipDuration)?Math.min(t.clipDuration,sourceDuration):sourceDuration;
   const clipSeconds=clipSourceDuration/Math.max(.01,t.rate||1);
   duration=Math.max(duration,t.start+clipSeconds);
  }
  if(!Number.isFinite(duration)||duration<=0||duration>1200)throw new Error(lang==="ar"?"مدة المشروع تتجاوز الحد الآمن (20 دقيقة).":"Project exceeds the safe 20-minute render limit.");
  const sampleRate=44100,total=Math.ceil(duration*sampleRate),Offline=window.OfflineAudioContext||window.webkitOfflineAudioContext;
  if(!Offline)throw new Error("OfflineAudioContext unavailable");
  const context=new Offline(2,total,sampleRate);
  const masterOut=context.createGain();masterOut.gain.value=1;
  const useLimiter=$("#renderLimiter")?.checked===true;
  let masterCompressor=null;
  if(useLimiter&&context.createDynamicsCompressor){masterCompressor=context.createDynamicsCompressor();masterCompressor.threshold.value=-1;masterCompressor.knee.value=0;masterCompressor.ratio.value=20;masterCompressor.attack.value=.003;masterCompressor.release.value=.12;masterOut.connect(masterCompressor);masterCompressor.connect(context.destination);}else masterOut.connect(context.destination);
  for(const t of active){
   const buffer=decoded.get(t.item.id),source=context.createBufferSource();source.buffer=buffer;source.playbackRate.value=t.rate||1;
   const gain=context.createGain(),pan=context.createStereoPanner?context.createStereoPanner():null;
   const sourceDuration=Math.max(.01,Math.min(Number.isFinite(t.clipDuration)?t.clipDuration:buffer.duration-t.sourceOffset,buffer.duration-t.sourceOffset));
   const clipSeconds=sourceDuration/Math.max(.01,t.rate||1),end=t.start+clipSeconds,automation=t.automation||{gain:[],pan:[]};
   const group=trackGroups.find(g=>g.id===t.groupId),groupGain=group?(group.muted?0:group.volume):1,gainAt=automationValues(t,t.start).gain*groupGain;
   gain.gain.setValueAtTime(gainAt,t.start);
   (automation.gain||[]).filter(p=>p.time>t.start&&p.time<end).sort((x,y)=>x.time-y.time).forEach(p=>gain.gain.linearRampToValueAtTime(Math.max(0,Math.min(1.5,p.value))*groupGain,p.time));
   if(t.fadeIn>0){gain.gain.setValueAtTime(0,t.start);gain.gain.linearRampToValueAtTime(gainAt,Math.min(end,t.start+t.fadeIn));}
   if(t.fadeOut>0){const fadeStart=Math.max(t.start,end-t.fadeOut);gain.gain.setValueAtTime(automationAt(automation.gain,fadeStart,t.volume)*groupGain,fadeStart);gain.gain.linearRampToValueAtTime(0,end);}
   if(pan){pan.pan.setValueAtTime(automationValues(t,t.start).pan,t.start);(automation.pan||[]).filter(p=>p.time>t.start&&p.time<end).sort((x,y)=>x.time-y.time).forEach(p=>pan.pan.linearRampToValueAtTime(Math.max(-1,Math.min(1,p.value)),p.time));}
   source.connect(gain);if(pan){gain.connect(pan);pan.connect(masterOut);}else gain.connect(masterOut);
   source.start(t.start,t.sourceOffset,sourceDuration);
  }
  const rendered=await context.startRendering();
  if($("#renderNormalize")?.checked){let peak=0;for(let ch=0;ch<rendered.numberOfChannels;ch++){const data=rendered.getChannelData(ch);for(let i=0;i<data.length;i++)peak=Math.max(peak,Math.abs(data[i]));}if(peak>0){const target=Math.pow(10,-1/20),gain=target/peak;for(let ch=0;ch<rendered.numberOfChannels;ch++){const data=rendered.getChannelData(ch);for(let i=0;i<data.length;i++)data[i]*=gain;}}}
  const depth=Number($("#renderBitDepth")?.value||16),blob=encodeWavWithDepth(rendered,depth),file=new File([blob],"SMART-AUDIO-STUDIO-master.wav",{type:"audio/wav"});
  const url=URL.createObjectURL(blob),link=document.createElement("a");link.href=url;link.download=file.name;link.click();setTimeout(()=>URL.revokeObjectURL(url),5000);
  await addFile(file);
  if(status)status.textContent=lang==="ar"?"اكتمل رندر المشروع إلى WAV ستيريو 16/24-bit / 44.1 kHz، وتم تنزيله وإضافته للمشروع.":"Project rendered to stereo 16-bit / 44.1 kHz WAV, downloaded and added to the project.";
 }catch(error){console.error("Offline render failed",error);if(status)status.textContent=(lang==="ar"?"تعذر رندر المشروع: ":"Project render failed: ")+(error.message||String(error));}
 finally{if(button)button.disabled=false;}
}
$("#renderProjectMixBtn")?.addEventListener("click",renderProjectMix);



/* Phase 24 — EBU R128 / ITU-R BS.1770 loudness analysis and two-pass normalization */
const loudnessResults=new Map();
function renderLoudnessFileOptions(){
 const select=$("#loudnessSourceSelect");if(!select)return;
 const current=select.value;select.innerHTML="";
 const placeholder=document.createElement("option");placeholder.value="";placeholder.textContent=lang==="ar"?"— اختر ملفاً صوتياً —":"— Choose an audio file —";select.append(placeholder);
 files.forEach(item=>{const option=document.createElement("option");option.value=item.id;option.textContent=item.file.name;select.append(option);});
 if(files.some(f=>f.id===current))select.value=current;else if(files.length)select.value=files[0].id;
}
function getLoudnessSource(){return files.find(f=>f.id===$("#loudnessSourceSelect")?.value)||null;}
function setLoudnessStatus(message){const el=$("#loudnessStatus");if(el)el.textContent=message;}
async function runFFmpegLoudnessAnalysis(item,targetI,targetTP){
 const ff=await getFFmpeg(),token="loud_"+Date.now()+"_"+Math.random().toString(36).slice(2),ext=safeMediaName((item.file.name.match(/\.([^.]+)$/)||[])[1]||"audio"),input="loud_in_"+token+"."+ext;
 await ff.writeFile(input,new Uint8Array(await item.file.arrayBuffer()));
 let logText="";
 const onLog=({message})=>{if(message)logText+=message+"\n";};
 ff.on("log",onLog);
 try{
  const code=await ff.exec(["-hide_banner","-nostats","-i",input,"-af","loudnorm=I="+targetI+":TP="+targetTP+":LRA=11:print_format=json","-f","null","-"]);
  if(code!==0)throw new Error("FFmpeg loudness analysis returned "+code);
 }finally{ff.off?.("log",onLog);await ff.deleteFile(input).catch(()=>{});}
 const blocks=[...logText.matchAll(/\{[\s\S]*?\}/g)];if(!blocks.length)throw new Error("Loudnorm measurement JSON was not returned.");
 let measured;for(let i=blocks.length-1;i>=0;i--){try{const x=JSON.parse(blocks[i][0]);if(x.input_i!==undefined){measured=x;break;}}catch(error){}}
 if(!measured||!Number.isFinite(Number(measured.input_i))||!Number.isFinite(Number(measured.input_tp))||!Number.isFinite(Number(measured.input_lra))||!Number.isFinite(Number(measured.input_thresh)))throw new Error("Could not parse complete loudness measurements.");
 return measured;
}
function displayLoudnessResult(result){
 const el=$("#loudnessReadout");if(!el)return;
 el.innerHTML="";
 const fields=[["Integrated LUFS",result.input_i],["True Peak",result.input_tp+" dBTP"],["Loudness Range",result.input_lra+" LU"],["Threshold",result.input_thresh+" LUFS"]];
 fields.forEach(([label,value])=>{const cell=document.createElement("div"),small=document.createElement("small"),bold=document.createElement("b");small.textContent=label;bold.textContent=String(value);cell.append(small,bold);el.append(cell);});
}
async function analyzeSelectedLoudness(){
 const item=getLoudnessSource();if(!item){setLoudnessStatus(lang==="ar"?"اختر ملفاً أولاً.":"Choose a file first.");return;}
 if(item.file.size>50*1024*1024){setLoudnessStatus(lang==="ar"?"الملف أكبر من 50 ميغابايت لهذا التحليل.":"File exceeds the 50 MB analysis limit.");return;}
 const button=$("#analyzeLoudnessBtn");if(button)button.disabled=true;
 try{
  setLoudnessStatus(lang==="ar"?"جارٍ قياس الشدة المتكاملة وTrue Peak وفق EBU R128…":"Measuring integrated loudness and true peak with EBU R128…");
  const result=await runFFmpegLoudnessAnalysis(item,Number($("#targetLufs")?.value||-14),Number($("#targetTruePeak")?.value||-1));
  loudnessResults.set(item.id,result);displayLoudnessResult(result);
  setLoudnessStatus(lang==="ar"?"اكتمل القياس. يمكنك الآن إنشاء نسخة مطبّعة بممرين.":"Measurement complete. You can now create a two-pass normalized copy.");
 }catch(error){console.error("Loudness analysis failed",error);setLoudnessStatus((lang==="ar"?"تعذر القياس: ":"Loudness analysis failed: ")+(error.message||String(error)));}
 finally{if(button)button.disabled=false;}
}
async function normalizeSelectedLoudness(){
 const item=getLoudnessSource();if(!item){setLoudnessStatus(lang==="ar"?"اختر ملفاً أولاً.":"Choose a file first.");return;}
 if(item.file.size>50*1024*1024){setLoudnessStatus(lang==="ar"?"الملف أكبر من 50 ميغابايت.":"File exceeds the 50 MB processing limit.");return;}
 const result=loudnessResults.get(item.id);if(!result){setLoudnessStatus(lang==="ar"?"قم بالتحليل أولاً للحصول على قياسات الممر الأول.":"Run analysis first to obtain first-pass measurements.");return;}
 const button=$("#normalizeLoudnessBtn");if(button)button.disabled=true;
 const targetI=Number($("#targetLufs")?.value||-14),targetTP=Number($("#targetTruePeak")?.value||-1);
 try{
  setLoudnessStatus(lang==="ar"?"جارٍ تنفيذ الممر الثاني للتطبيع…":"Running second-pass loudness normalization…");
  const ff=await getFFmpeg(),token="norm_"+Date.now()+"_"+Math.random().toString(36).slice(2),ext=safeMediaName((item.file.name.match(/\.([^.]+)$/)||[])[1]||"audio"),input="norm_in_"+token+"."+ext,output="norm_out_"+token+".wav";
  await ff.writeFile(input,new Uint8Array(await item.file.arrayBuffer()));
  const filter="loudnorm=I="+targetI+":TP="+targetTP+":LRA=11:measured_I="+result.input_i+":measured_TP="+result.input_tp+":measured_LRA="+result.input_lra+":measured_thresh="+result.input_thresh+":offset="+(Number(result.target_offset)||0)+":linear=true:print_format=summary";
  const code=await ff.exec(["-hide_banner","-i",input,"-vn","-map","0:a:0","-af",filter,"-c:a","pcm_s24le",output]);
  if(code!==0)throw new Error("FFmpeg normalization returned "+code);
  const data=await ff.readFile(output),blob=new Blob([data],{type:"audio/wav"}),file=new File([blob],safeStemFilename(item.file.name)+"-loudness-master.wav",{type:"audio/wav"});
  await ff.deleteFile(input).catch(()=>{});await ff.deleteFile(output).catch(()=>{});
  downloadBlob(blob,file.name);await addFile(file);
  setLoudnessStatus(lang==="ar"?"اكتمل التطبيع بممرين إلى WAV 24-bit وأُضيفت نسخة جديدة للمشروع.":"Two-pass normalization completed to 24-bit WAV; a new copy was added to the project.");
 }catch(error){console.error("Loudness normalization failed",error);setLoudnessStatus((lang==="ar"?"تعذر التطبيع: ":"Normalization failed: ")+(error.message||String(error)));}
 finally{if(button)button.disabled=false;}
}


/* Phase 30 — audio quality diagnostics and CSV report */
let latestAudioQualityReport=null;
function renderQualityFileOptions(){
 const select=$("#qualitySourceSelect");if(!select)return;const old=select.value;select.innerHTML="";
 const empty=document.createElement("option");empty.value="";empty.textContent=lang==="ar"?"— اختر ملفاً —":"— Choose a file —";select.append(empty);
 files.forEach(item=>{const option=document.createElement("option");option.value=item.id;option.textContent=item.file.name;select.append(option);});
 if(files.some(f=>f.id===old))select.value=old;else if(files.length)select.value=files[0].id;
}
function formatDb(v){return v>0?String(v):v<=0?String(v.toFixed(2)):"—";}
async function analyzeAudioQuality(){
 const item=files.find(f=>f.id===$("#qualitySourceSelect")?.value),status=$("#qualityStatus"),button=$("#analyzeQualityBtn");
 if(!item){if(status)status.textContent=lang==="ar"?"اختر ملفاً صوتياً أولاً.":"Choose an audio file first.";return;}
 if(item.file.size>50*1024*1024){if(status)status.textContent=lang==="ar"?"الحد الأقصى للتحليل 50MB.":"Analysis limit is 50 MB.";return;}
 if(button)button.disabled=true;
 try{
  if(status)status.textContent=lang==="ar"?"جارٍ فك الصوت وتحليل العينات…":"Decoding and analyzing audio samples…";
  const buffer=await decodeItem(item);let peak=0,sum=0,clip=0,silence=0,total=0,dc=0;
  const channels=Array.from({length:buffer.numberOfChannels},(_,ch)=>buffer.getChannelData(ch));
  for(const channel of channels){let channelDc=0;for(let i=0;i<channel.length;i++){const v=channel[i],abs=Math.abs(v);if(abs>peak)peak=abs;sum+=v*v;channelDc+=v;if(abs>=.999)clip++;if(abs<.001)silence++;total++;}dc+=channelDc/channel.length;}
  const rms=Math.sqrt(sum/Math.max(1,total)),peakDb=20*Math.log10(Math.max(peak,1e-9)),rmsDb=20*Math.log10(Math.max(rms,1e-9)),crest=20*Math.log10(Math.max(peak,1e-9)/Math.max(rms,1e-9)),clipPercent=clip/Math.max(1,total)*100,silencePercent=silence/Math.max(1,total)*100,dcOffset=dc/channels.length;
  let correlation=null;
  if(channels.length>=2){let cross=0,l2=0,r2=0;const l=channels[0],r=channels[1],stride=Math.max(1,Math.floor(l.length/200000));for(let i=0;i<Math.min(l.length,r.length);i+=stride){cross+=l[i]*r[i];l2+=l[i]*l[i];r2+=r[i]*r[i];}correlation=l2&&r2?cross/Math.sqrt(l2*r2):0;}
  latestAudioQualityReport={file:item.file.name,duration:buffer.duration,sampleRate:buffer.sampleRate,channels:buffer.numberOfChannels,samples:total,peakDb,rmsDb,crest,clip,clipPercent,silencePercent,dcOffset,correlation};
  const host=$("#qualityReadout");if(host){host.innerHTML="";const rows=[["Peak",peakDb.toFixed(2)+" dBFS"],["RMS",rmsDb.toFixed(2)+" dBFS"],["Crest factor",crest.toFixed(2)+" dB"],["Clipped samples",clip+" ("+clipPercent.toFixed(4)+"%)"],["Silence estimate",silencePercent.toFixed(2)+"%"],["DC offset",dcOffset.toFixed(6)],["Duration",buffer.duration.toFixed(2)+" s"],["Sample rate",buffer.sampleRate+" Hz"],["Channels",String(buffer.numberOfChannels)],["Stereo correlation",correlation===null?"N/A":correlation.toFixed(3)]];rows.forEach(([label,value])=>{const cell=document.createElement("div"),small=document.createElement("small"),bold=document.createElement("b");small.textContent=label;bold.textContent=value;cell.append(small,bold);host.append(cell);});}
  if(status)status.textContent=lang==="ar"?"اكتمل تحليل جودة الملف. القيم مبنية على عينات PCM بعد فك الترميز.":"Audio quality analysis complete. Values are calculated from decoded PCM samples.";
 }catch(error){console.error("Audio quality analysis failed",error);if(status)status.textContent=(lang==="ar"?"تعذر التحليل: ":"Analysis failed: ")+(error.message||String(error));}
 finally{if(button)button.disabled=false;}
}
function exportAudioQualityCsv(){
 if(!latestAudioQualityReport){if($("#qualityStatus"))$("#qualityStatus").textContent=lang==="ar"?"حلل ملفاً أولاً.":"Analyze a file first.";return;}
 const r=latestAudioQualityReport,rows=[["Metric","Value"],["File",r.file],["Duration (s)",r.duration],["Sample rate (Hz)",r.sampleRate],["Channels",r.channels],["Peak (dBFS)",r.peakDb],["RMS (dBFS)",r.rmsDb],["Crest factor (dB)",r.crest],["Clipped samples",r.clip],["Clipped samples (%)",r.clipPercent],["Silence estimate (%)",r.silencePercent],["DC offset",r.dcOffset],["Stereo correlation",r.correlation??"N/A"]];
 const csv="\uFEFF"+rows.map(row=>row.map(v=>'"'+String(v).replace(/"/g,'""')+'"').join(",")).join("\r\n"),blob=new Blob([csv],{type:"text/csv;charset=utf-8"});downloadBlob(blob,"SMART-AUDIO-STUDIO-QUALITY-REPORT.csv");
}
$("#analyzeQualityBtn")?.addEventListener("click",analyzeAudioQuality);
$("#exportQualityCsvBtn")?.addEventListener("click",exportAudioQualityCsv);
$("#refreshQualityFilesBtn")?.addEventListener("click",renderQualityFileOptions);
renderQualityFileOptions();

/* Phase 29 — batch two-pass loudness normalization */
async function normalizeFileTwoPass(item,targetI,targetTP){
 const measurement=await runFFmpegLoudnessAnalysis(item,targetI,targetTP),ff=await getFFmpeg(),token="batch_"+Date.now()+"_"+Math.random().toString(36).slice(2);
 const ext=safeMediaName((item.file.name.match(/\.([^.]+)$/)||[])[1]||"audio"),input="batch_in_"+token+"."+ext,output="batch_out_"+token+".wav";
 await ff.writeFile(input,new Uint8Array(await item.file.arrayBuffer()));
 try{
  const filter="loudnorm=I="+targetI+":TP="+targetTP+":LRA=11:measured_I="+measurement.input_i+":measured_TP="+measurement.input_tp+":measured_LRA="+measurement.input_lra+":measured_thresh="+measurement.input_thresh+":offset="+(Number(measurement.target_offset)||0)+":linear=true:print_format=summary";
  const code=await ff.exec(["-hide_banner","-i",input,"-vn","-map","0:a:0","-af",filter,"-c:a","pcm_s24le",output]);
  if(code!==0)throw new Error("FFmpeg batch normalization returned "+code);
  return new Uint8Array(await ff.readFile(output));
 }finally{await ff.deleteFile(input).catch(()=>{});await ff.deleteFile(output).catch(()=>{});}
}
async function batchNormalizeSelected(){
 const ids=selectedLibraryIds(),status=$("#libraryExportStatus"),button=$("#batchNormalizeSelectedBtn");
 if(!ids.length){if(status)status.textContent=lang==="ar"?"حدد ملفات من المكتبة أولاً.":"Select files in the library first.";return;}
 if(ids.length>8){if(status)status.textContent=lang==="ar"?"الحد الأقصى 8 ملفات في الدفعة الواحدة لحماية الذاكرة.":"Maximum 8 files per batch to protect memory.";return;}
 const targetI=Number($("#targetLufs")?.value||-14),targetTP=Number($("#targetTruePeak")?.value||-1.5);
 if(button)button.disabled=true;
 try{
  const entries=[];let total=0;const names=new Set();
  for(let i=0;i<ids.length;i++){
   const item=files.find(f=>f.id===ids[i]);if(!item)continue;
   if(status)status.textContent=(lang==="ar"?"تطبيع الملف ":"Normalizing file ")+(i+1)+" / "+ids.length+" — "+item.file.name;
   const bytes=await normalizeFileTwoPass(item,targetI,targetTP);total+=bytes.byteLength;
   if(total>200*1024*1024)throw new Error(lang==="ar"?"تجاوزت الحزمة 200MB.":"Batch ZIP exceeded 200 MB.");
   const base=safeStemFilename(item.file.name)+"-loudness-"+String(targetI).replace("-","minus")+".wav";let name=base,n=2;
   while(names.has(name.toLowerCase()))name=base.replace(/\.wav$/,"-"+(n++)+".wav");
   names.add(name.toLowerCase());entries.push({name,bytes});
  }
  if(!entries.length)throw new Error("No selected files were found.");
  const zip=createStoredZip(entries),url=URL.createObjectURL(zip),link=document.createElement("a");link.href=url;link.download="SMART-AUDIO-STUDIO-LOUDNESS-BATCH.zip";link.click();setTimeout(()=>URL.revokeObjectURL(url),10000);
  if(status)status.textContent=lang==="ar"?"اكتمل تطبيع "+entries.length+" ملفات إلى WAV 24-bit داخل حزمة ZIP.":"Normalized "+entries.length+" files to 24-bit WAV in one ZIP package.";
 }catch(error){console.error("Batch loudness normalization failed",error);if(status)status.textContent=(lang==="ar"?"تعذرت الدفعة: ":"Batch normalization failed: ")+(error.message||String(error));}
 finally{if(button)button.disabled=false;}
}
$("#batchNormalizeSelectedBtn")?.addEventListener("click",batchNormalizeSelected);

$("#analyzeLoudnessBtn")?.addEventListener("click",analyzeSelectedLoudness);
$("#normalizeLoudnessBtn")?.addEventListener("click",normalizeSelectedLoudness);
$("#refreshLoudnessFilesBtn")?.addEventListener("click",renderLoudnessFileOptions);
renderLoudnessFileOptions();

/* Phase 23 — persistent timeline markers and cue export */


/* Phase 26 — track groups and submix buses */
function renderTrackGroups(){
 const host=$("#trackGroupsList");if(!host)return;host.innerHTML="";
 if(!trackGroups.length){const empty=document.createElement("span");empty.className="muted";empty.textContent=lang==="ar"?"أنشئ مجموعة لتجميع المسارات وتغيير مستوى المجموعة دفعة واحدة.":"Create a group to control several tracks together.";host.append(empty);return;}
 trackGroups.forEach(group=>{
  const row=document.createElement("div");row.className="track-group-row";
  const name=document.createElement("b");name.textContent=group.name;
  const volume=document.createElement("input");volume.type="range";volume.min="0";volume.max="1.5";volume.step=".01";volume.value=group.volume;volume.title=lang==="ar"?"مستوى المجموعة":"Group volume";volume.oninput=()=>{group.volume=Number(volume.value);applyGroupMix();saveActiveProject();};
  const value=document.createElement("small");value.textContent=Math.round(group.volume*100)+"%";volume.oninput=()=>{group.volume=Number(volume.value);value.textContent=Math.round(group.volume*100)+"%";applyGroupMix();saveActiveProject();};
  const solo=document.createElement("button");solo.type="button";solo.className="small-btn"+(group.solo?" active":"");solo.textContent="S";solo.title=lang==="ar"?"عزل المجموعة":"Solo group";solo.setAttribute("aria-label",solo.title);solo.onclick=()=>{group.solo=!group.solo;applyGroupMix();applyTrackMix();renderTrackGroups();saveActiveProject();};
  const mute=document.createElement("button");mute.type="button";mute.className="small-btn"+(group.muted?" active":"");mute.textContent=group.muted?(lang==="ar"?"إلغاء الكتم":"Unmute"):(lang==="ar"?"كتم":"Mute");mute.onclick=()=>{group.muted=!group.muted;applyGroupMix();applyTrackMix();renderTrackGroups();saveActiveProject();};
  const fx=group.fx||(group.fx={low:0,compression:0,send:0});
  const controls=document.createElement("div");controls.className="group-fx-controls";
  const addFx=(key,label,min,max,step)=>{const wrap=document.createElement("label");wrap.className="group-fx-control";const caption=document.createElement("span");caption.textContent=label;const slider=document.createElement("input");slider.type="range";slider.min=String(min);slider.max=String(max);slider.step=String(step);slider.value=String(Number(fx[key])||0);const readout=document.createElement("small");readout.textContent=String(Math.round(Number(fx[key])||0))+(key==="send"?"%":" dB");slider.oninput=()=>{fx[key]=Number(slider.value);readout.textContent=String(Math.round(fx[key]))+(key==="send"?"%":" dB");applyGroupBusFx(group);saveActiveProject();};wrap.append(caption,slider,readout);controls.append(wrap);};
  addFx("low",lang==="ar"?"EQ منخفض":"Low EQ",-12,12,1);
  addFx("compression",lang==="ar"?"ضغط Bus":"Bus comp",0,100,1);
  addFx("send",lang==="ar"?"إرسال Reverb":"Reverb send",0,100,1);
  const remove=document.createElement("button");remove.type="button";remove.className="small-btn danger-btn";remove.textContent=lang==="ar"?"حذف المجموعة":"Delete";remove.onclick=()=>{trackGroups=trackGroups.filter(g=>g.id!==group.id);tracks.forEach(t=>{if(t.groupId===group.id){t.groupId=null;routeTrackToGroup(t);}});const node=groupBusNodes.get(group.id),fxNodes=groupBusFxNodes.get(group.id);[node,fxNodes?.low,fxNodes?.compressor,fxNodes?.send].forEach(n=>{try{n?.disconnect();}catch(error){}});groupBusNodes.delete(group.id);groupBusFxNodes.delete(group.id);renderTracks();renderTrackGroups();saveActiveProject();};
  row.append(name,volume,value,solo,mute,remove,controls);host.append(row);
 });
}
async function createTrackGroup(){
 await ensureActiveProject();const name=prompt(lang==="ar"?"اسم مجموعة المسارات:":"Track group name:","مجموعة جديدة");if(name===null||!name.trim())return;
 const group={id:crypto.randomUUID?crypto.randomUUID():String(Date.now())+Math.random(),name:name.trim().slice(0,50),volume:1,muted:false,solo:false,fx:{low:0,compression:0,send:0}};trackGroups.push(group);
 tracks.forEach(t=>{if(t.groupId===group.id)routeTrackToGroup(t);});renderTrackGroups();renderTracks();saveActiveProject();
}
$("#createTrackGroupBtn")?.addEventListener("click",createTrackGroup);


/* Phase 25 — persistent timeline regions and loop playback */
function renderTimelineRegions(){
 const start=$("#regionStartMarker"),end=$("#regionEndMarker"),host=$("#timelineRegionsList");if(!start||!end||!host)return;
 const fill=select=>{const current=select.value;select.innerHTML="";timelineMarkers.slice().sort((a,b)=>a.time-b.time).forEach(m=>{const o=document.createElement("option");o.value=m.id;o.textContent=m.name+" · "+formatTime(m.time);select.append(o);});if(timelineMarkers.some(m=>m.id===current))select.value=current;};
 fill(start);fill(end);
 if(timelineMarkers.length>1&&!start.value)start.selectedIndex=0;
 if(timelineMarkers.length>1&&!end.value)end.selectedIndex=1;
 host.innerHTML="";
 if(!timelineRegions.length){const empty=document.createElement("span");empty.className="muted";empty.textContent=lang==="ar"?"لا توجد مناطق زمنية بعد.":"No timeline regions yet.";host.append(empty);return;}
 timelineRegions.slice().sort((a,b)=>a.start-b.start).forEach(region=>{
  const row=document.createElement("div");row.className="timeline-region-chip"+(region.id===activeLoopRegionId?" active":"");
  const toggle=document.createElement("button");toggle.type="button";toggle.className="timeline-marker-jump";toggle.textContent=(region.id===activeLoopRegionId?"Loop: ":"Play: ")+region.name+" · "+formatTime(region.start)+"–"+formatTime(region.end);
  toggle.onclick=()=>{activeLoopRegionId=activeLoopRegionId===region.id?null:region.id;if(activeLoopRegionId){multiTime=region.start;if(sharedTrackAudioContext?.state==="running")multiClockAnchor=sharedTrackAudioContext.currentTime-multiTime;if(multiPlaying)tracks.forEach(t=>{const local=multiTime-t.start;if(local>=0&&local<trackDuration(t))t.audio.currentTime=t.sourceOffset+local*(t.rate||1);});}renderTimelineRegions();if($("#timelineMarkerStatus"))$("#timelineMarkerStatus").textContent=activeLoopRegionId?(lang==="ar"?"تم تفعيل تكرار المنطقة.":"Region loop enabled."):(lang==="ar"?"تم إيقاف تكرار المنطقة.":"Region loop disabled.");};
  const remove=document.createElement("button");remove.type="button";remove.className="timeline-marker-remove";remove.textContent="×";remove.onclick=()=>{timelineRegions=timelineRegions.filter(x=>x.id!==region.id);if(activeLoopRegionId===region.id)activeLoopRegionId=null;renderTimelineRegions();saveActiveProject();};
  row.append(toggle,remove);host.append(row);
 });
}
async function addTimelineRegion(){
 const a=timelineMarkers.find(m=>m.id===$("#regionStartMarker")?.value),b=timelineMarkers.find(m=>m.id===$("#regionEndMarker")?.value);
 if(!a||!b){if($("#timelineMarkerStatus"))$("#timelineMarkerStatus").textContent=lang==="ar"?"أضف علامتين على الأقل أولاً.":"Add at least two markers first.";return;}
 const start=Math.min(a.time,b.time),end=Math.max(a.time,b.time);
 if(end-start<.1){if($("#timelineMarkerStatus"))$("#timelineMarkerStatus").textContent=lang==="ar"?"يجب أن يكون الفرق بين العلامتين 0.1 ثانية على الأقل.":"Markers must be at least 0.1 seconds apart.";return;}
 const defaultName=lang==="ar"?"منطقة "+(timelineRegions.length+1):"Region "+(timelineRegions.length+1);
 const name=prompt(lang==="ar"?"اسم المنطقة:":"Region name:",defaultName);if(name===null)return;
 timelineRegions.push({id:crypto.randomUUID?crypto.randomUUID():String(Date.now())+Math.random(),start,end,name:name.trim().slice(0,80)||defaultName});
 timelineRegions.sort((x,y)=>x.start-y.start);renderTimelineRegions();await saveActiveProject();
 if($("#timelineMarkerStatus"))$("#timelineMarkerStatus").textContent=lang==="ar"?"تم إنشاء المنطقة وحفظها. اضغط اسمها لتفعيل التكرار.":"Region saved. Select its name to enable looping.";
}
$("#createTimelineRegionBtn")?.addEventListener("click",addTimelineRegion);

function renderTimelineMarkers(){
 renderTimelineRegions();
 const host=$("#timelineMarkersList");if(!host)return;host.innerHTML="";
 if(!timelineMarkers.length){const empty=document.createElement("span");empty.className="muted";empty.textContent=lang==="ar"?"لا توجد علامات في المشروع.":"No markers in this project.";host.append(empty);return;}
 timelineMarkers.slice().sort((a,b)=>a.time-b.time).forEach(marker=>{
  const row=document.createElement("div");row.className="timeline-marker-chip";
  const jump=document.createElement("button");jump.type="button";jump.className="timeline-marker-jump";jump.textContent=(marker.name||"Marker")+" · "+formatTime(marker.time);jump.onclick=()=>{multiTime=marker.time;if($("#multiSeek"))$("#multiSeek").value=maxTimeline()?Math.round(multiTime/maxTimeline()*1000):0;if($("#multiClock"))$("#multiClock").textContent=formatTime(multiTime);if($("#multiClockTop"))$("#multiClockTop").textContent=formatTime(multiTime);if(multiPlaying){tracks.forEach(t=>{const local=multiTime-t.start;if(local>=0&&local<trackDuration(t))t.audio.currentTime=t.sourceOffset+local*(t.rate||1);});}if($("#timelineMarkerStatus"))$("#timelineMarkerStatus").textContent=(lang==="ar"?"انتقلت إلى ":"Jumped to ")+marker.name;};
  const remove=document.createElement("button");remove.type="button";remove.className="timeline-marker-remove";remove.textContent="×";remove.title=lang==="ar"?"حذف العلامة":"Delete marker";remove.onclick=()=>{timelineMarkers=timelineMarkers.filter(x=>x.id!==marker.id);renderTimelineMarkers();saveActiveProject();};
  row.append(jump,remove);host.append(row);
 });
}
async function addTimelineMarker(){
 await ensureActiveProject();
 const defaultName=lang==="ar"?"علامة "+(timelineMarkers.length+1):"Marker "+(timelineMarkers.length+1);
 const name=prompt(lang==="ar"?"اسم العلامة:":"Marker name:",defaultName);if(name===null)return;
 timelineMarkers.push({id:crypto.randomUUID?crypto.randomUUID():String(Date.now())+Math.random(),time:Math.max(0,multiTime),name:name.trim().slice(0,80)||defaultName});
 timelineMarkers.sort((a,b)=>a.time-b.time);renderTimelineMarkers();await saveActiveProject();
 if($("#timelineMarkerStatus"))$("#timelineMarkerStatus").textContent=lang==="ar"?"تمت إضافة العلامة وحفظها في المشروع.":"Marker added and saved to the project.";
}
function exportTimelineMarkers(){
 if(!timelineMarkers.length){if($("#timelineMarkerStatus"))$("#timelineMarkerStatus").textContent=lang==="ar"?"أضف علامة واحدة على الأقل أولاً.":"Add at least one marker first.";return;}
 const quote=v=>'"'+String(v).replace(/"/g,'""')+'"',rows=[["Name","Time (seconds)","Time"],...timelineMarkers.slice().sort((a,b)=>a.time-b.time).map(m=>[m.name,m.time.toFixed(3),formatTime(m.time)])];
 const csv="\uFEFF"+rows.map(r=>r.map(quote).join(",")).join("\r\n"),blob=new Blob([csv],{type:"text/csv;charset=utf-8"}),url=URL.createObjectURL(blob),link=document.createElement("a");link.href=url;link.download="SMART-AUDIO-STUDIO-MARKERS.csv";link.click();setTimeout(()=>URL.revokeObjectURL(url),3000);
}
$("#addTimelineMarkerBtn")?.addEventListener("click",addTimelineMarker);
$("#exportTimelineMarkersBtn")?.addEventListener("click",exportTimelineMarkers);
renderTimelineMarkers();

/* Phase 22 — multitrack stem package export (ZIP / PCM WAV) */
function zipCrc32(bytes){let crc=0xffffffff;for(let i=0;i<bytes.length;i++){crc^=bytes[i];for(let b=0;b<8;b++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}return (crc^0xffffffff)>>>0;}
function createStoredZip(entries){
 const local=[],central=[];let offset=0;
 for(const entry of entries){
  const name=new TextEncoder().encode(entry.name),bytes=entry.bytes,crc=zipCrc32(bytes);
  const lh=new Uint8Array(30+name.length),lv=new DataView(lh.buffer);
  lv.setUint32(0,0x04034b50,true);lv.setUint16(4,20,true);lv.setUint16(6,0x0800,true);lv.setUint16(8,0,true);lv.setUint16(10,0,true);lv.setUint16(12,0x21,true);lv.setUint32(14,crc,true);lv.setUint32(18,bytes.length,true);lv.setUint32(22,bytes.length,true);lv.setUint16(26,name.length,true);lv.setUint16(28,0,true);lh.set(name,30);local.push(lh,bytes);
  const ch=new Uint8Array(46+name.length),cv=new DataView(ch.buffer);
  cv.setUint32(0,0x02014b50,true);cv.setUint16(4,20,true);cv.setUint16(6,20,true);cv.setUint16(8,0x0800,true);cv.setUint16(10,0,true);cv.setUint16(12,0,true);cv.setUint16(14,0x21,true);cv.setUint32(16,crc,true);cv.setUint32(20,bytes.length,true);cv.setUint32(24,bytes.length,true);cv.setUint16(28,name.length,true);cv.setUint16(30,0,true);cv.setUint16(32,0,true);cv.setUint16(34,0,true);cv.setUint16(36,0,true);cv.setUint32(38,0,true);cv.setUint32(42,offset,true);ch.set(name,46);central.push(ch);offset+=lh.length+bytes.length;
 }
 const centralSize=central.reduce((n,x)=>n+x.length,0),end=new Uint8Array(22),ev=new DataView(end.buffer);
 ev.setUint32(0,0x06054b50,true);ev.setUint16(4,0,true);ev.setUint16(6,0,true);ev.setUint16(8,entries.length,true);ev.setUint16(10,entries.length,true);ev.setUint32(12,centralSize,true);ev.setUint32(16,offset,true);ev.setUint16(20,0,true);
 return new Blob([...local,...central,end],{type:"application/zip"});
}
function safeStemFilename(value){return String(value||"track").replace(/\.[^.]+$/,"").replace(/[\\/:*?"<>|\u0000-\u001f]/g,"_").trim().slice(0,80)||"track";}
async function renderOneTrackStem(track,depth){
 const sourceBuffer=await decodeItem(track.item),sourceDuration=Math.max(0,sourceBuffer.duration-track.sourceOffset);
 const clipSource=Math.max(0,Math.min(Number.isFinite(track.clipDuration)?track.clipDuration:sourceDuration,sourceDuration)),clipSeconds=clipSource/Math.max(.01,track.rate||1),duration=track.start+clipSeconds;
 if(!clipSeconds||duration>180)throw new Error((track.item.file.name||"Track")+" — "+(lang==="ar"?"يتجاوز حد 3 دقائق للمسار.":"exceeds the 3-minute per-track safety limit."));
 const Offline=window.OfflineAudioContext||window.webkitOfflineAudioContext;if(!Offline)throw new Error("OfflineAudioContext unavailable");
 const rate=44100,context=new Offline(2,Math.max(1,Math.ceil(duration*rate)),rate),src=context.createBufferSource();src.buffer=sourceBuffer;src.playbackRate.value=track.rate||1;
 const gain=context.createGain(),pan=context.createStereoPanner?context.createStereoPanner():null,automation=track.automation||{gain:[],pan:[]};
 const gainPoints=[...(automation.gain||[])].sort((a,b)=>a.time-b.time),panPoints=[...(automation.pan||[])].sort((a,b)=>a.time-b.time),group=trackGroups.find(g=>g.id===track.groupId),groupGain=group?(group.muted?0:group.volume):1,initialGain=automationAt(gainPoints,track.start,track.volume)*groupGain;
 gain.gain.setValueAtTime(initialGain,track.start);gainPoints.filter(p=>p.time>track.start&&p.time<duration).forEach(p=>gain.gain.linearRampToValueAtTime(Math.max(0,Math.min(1.5,p.value))*groupGain,p.time));
 if(track.fadeIn>0){gain.gain.setValueAtTime(0,track.start);gain.gain.linearRampToValueAtTime(initialGain,Math.min(duration,track.start+track.fadeIn));}
 if(track.fadeOut>0){const fadeStart=Math.max(track.start,duration-track.fadeOut);gain.gain.setValueAtTime(automationAt(gainPoints,fadeStart,track.volume)*groupGain,fadeStart);gain.gain.linearRampToValueAtTime(0,duration);}
 src.connect(gain);
 if(pan){pan.pan.setValueAtTime(automationAt(panPoints,track.start,track.pan),track.start);panPoints.filter(p=>p.time>track.start&&p.time<duration).forEach(p=>pan.pan.linearRampToValueAtTime(Math.max(-1,Math.min(1,p.value)),p.time));gain.connect(pan);pan.connect(context.destination);}else gain.connect(context.destination);
 src.start(track.start,track.sourceOffset,clipSource);
 const rendered=await context.startRendering();return new Uint8Array(await encodeWavWithDepth(rendered,depth).arrayBuffer());
}
async function exportAllTrackStems(){
 const button=$("#exportTrackStemsBtn"),status=$("#exportTrackStemsStatus");
 if(!tracks.length){if(status)status.textContent=lang==="ar"?"أضف مسارات أولاً.":"Add tracks first.";return;}
 const includeMuted=$("#stemsIncludeMuted")?.checked===true,selected=tracks.filter(t=>includeMuted||!isTrackSilenced(t));
 if(!selected.length){if(status)status.textContent=lang==="ar"?"لا توجد مسارات قابلة للتصدير.":"No tracks selected for export.";return;}
 if(selected.length>16){if(status)status.textContent=lang==="ar"?"الحد الأقصى 16 مساراً في الحزمة الواحدة.":"Maximum 16 tracks per package.";return;}
 if(button)button.disabled=true;
 try{
  stopMulti();const depth=Number($("#stemsBitDepth")?.value||24),entries=[],names=new Set();let total=0;
  for(let i=0;i<selected.length;i++){
   if(status)status.textContent=(lang==="ar"?"جارٍ تجهيز المسار ":"Rendering stem ")+(i+1)+" / "+selected.length+" — "+selected[i].item.file.name;
   const bytes=await renderOneTrackStem(selected[i],depth);total+=bytes.byteLength;
   if(total>200*1024*1024)throw new Error(lang==="ar"?"تجاوزت الحزمة حد 200 ميغابايت لحماية ذاكرة الهاتف.":"ZIP package exceeded the 200 MB mobile memory safety limit.");
   const base=safeStemFilename(selected[i].item.file.name);let candidate=base+".wav",n=2;while(names.has(candidate.toLowerCase()))candidate=base+"-"+(n++)+".wav";names.add(candidate.toLowerCase());entries.push({name:candidate,bytes});
  }
  const zip=createStoredZip(entries),url=URL.createObjectURL(zip),link=document.createElement("a");link.href=url;link.download="SMART-AUDIO-STUDIO-STEMS.zip";link.click();setTimeout(()=>URL.revokeObjectURL(url),10000);
  if(status)status.textContent=lang==="ar"?"اكتمل تصدير "+entries.length+" مساراً داخل حزمة ZIP بصيغة WAV PCM "+depth+"-bit.":"Exported "+entries.length+" tracks as "+depth+"-bit PCM WAV in one ZIP package.";
 }catch(error){console.error("Stem package export failed",error);if(status)status.textContent=(lang==="ar"?"تعذر تصدير المسارات: ":"Stem export failed: ")+(error.message||String(error));}
 finally{if(button)button.disabled=false;}
}
$("#exportTrackStemsBtn")?.addEventListener("click",exportAllTrackStems);


/* Phase 20 — non-destructive gain and pan automation */
function automationAt(points,time,fallback){
 if(!Array.isArray(points)||!points.length)return fallback;
 const sorted=points;
 if(time<=sorted[0].time)return sorted[0].value;
 for(let i=1;i<sorted.length;i++){if(time<=sorted[i].time){const p=sorted[i-1],n=sorted[i],span=n.time-p.time;const k=span>0?(time-p.time)/span:1;return p.value+(n.value-p.value)*k;}}
 return sorted[sorted.length-1].value;
}
function automationValues(track,time){
 const a=track.automation||{gain:[],pan:[]};
 return {gain:Math.max(0,Math.min(1.5,automationAt(a.gain,time,track.volume))),pan:Math.max(-1,Math.min(1,automationAt(a.pan,time,track.pan)))};
}
function addAutomationPoint(kind){
 const track=selectedTrack();if(!track){$("#automationStatus").textContent=lang==="ar"?"أضف مساراً أولاً.":"Add a track first.";return;}
 if(!track.automation)track.automation={gain:[],pan:[]};
 const value=kind==="gain"?track.volume:track.pan,points=track.automation[kind];
 const time=Math.max(0,multiTime),existing=points.findIndex(p=>Math.abs(p.time-time)<.04);
 if(existing>=0)points[existing]={time,value};else points.push({time,value});
 points.sort((x,y)=>x.time-y.time);pushHistory();
 $("#automationStatus").textContent=(lang==="ar"?"تم تسجيل نقطة ":"Recorded ")+(kind==="gain"?(lang==="ar"?"مستوى الصوت":"gain"):(lang==="ar"?"توزيع Pan":"pan"))+" @ "+formatTime(time);
}
function clearTrackAutomation(){
 const track=selectedTrack();if(!track)return;
 track.automation={gain:[],pan:[]};pushHistory();
 $("#automationStatus").textContent=lang==="ar"?"تم مسح أتمتة المسار المحدد.":"Automation cleared for selected track.";
}
$("#recordGainAutomationBtn")?.addEventListener("click",()=>addAutomationPoint("gain"));
$("#recordPanAutomationBtn")?.addEventListener("click",()=>addAutomationPoint("pan"));
$("#clearAutomationBtn")?.addEventListener("click",clearTrackAutomation);

/* Phase 19 — real HTDemucs source separation (ONNX Runtime Web) */
let demucsProcessor=null,demucsLoadingPromise=null;
function setStemAiStatus(message,progress=null){
 const el=$("#demucsStatus"),bar=$("#demucsProgress");
 if(el)el.textContent=message;
 if(bar){bar.hidden=progress===null;if(progress!==null)bar.value=Math.max(0,Math.min(100,progress));}
}
function encodeStereoWav(left,right,sampleRate=44100){
 const length=Math.min(left.length,right.length),buffer=new ArrayBuffer(44+length*4),view=new DataView(buffer);
 const write=(offset,value)=>{for(let i=0;i<value.length;i++)view.setUint8(offset+i,value.charCodeAt(i));};
 write(0,"RIFF");view.setUint32(4,buffer.byteLength-8,true);write(8,"WAVE");write(12,"fmt ");view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,2,true);view.setUint32(24,sampleRate,true);view.setUint32(28,sampleRate*4,true);view.setUint16(32,4,true);view.setUint16(34,16,true);write(36,"data");view.setUint32(40,length*4,true);
 let p=44;for(let i=0;i<length;i++){for(const channel of [left,right]){const v=Math.max(-1,Math.min(1,channel[i]||0));view.setInt16(p,v<0?v*32768:v*32767,true);p+=2;}}
 return new Blob([buffer],{type:"audio/wav"});
}
async function loadDemucsRuntime(){
 if(demucsProcessor)return demucsProcessor;
 if(demucsLoadingPromise)return demucsLoadingPromise;
 demucsLoadingPromise=(async()=>{
  setStemAiStatus(lang==="ar"?"جارٍ تحميل محرك الذكاء الاصطناعي…":"Loading AI engine…",0);
  const [library,ort]=await Promise.all([
   import("https://esm.sh/demucs-web@1.0.2"),
   import("https://cdn.jsdelivr.net/npm/onnxruntime-web@1.21.0/dist/ort.min.mjs")
  ]);
  if(ort.env?.wasm)ort.env.wasm.wasmPaths="https://cdn.jsdelivr.net/npm/onnxruntime-web@1.21.0/dist/";
  if(ort.env?.wasm)ort.env.wasm.numThreads=1;
  const Processor=library.DemucsProcessor;
  if(!Processor)throw new Error("DemucsProcessor export unavailable");
  demucsProcessor=new Processor({ort,sessionOptions:{executionProviders:["wasm"],enableCpuMemArena:false,enableMemPattern:false,graphOptimizationLevel:"basic"},onDownloadProgress:(loaded,total)=>setStemAiStatus((lang==="ar"?"تنزيل نموذج الفصل: ":"Downloading separation model: ")+(loaded/1048576).toFixed(0)+" / "+(total/1048576).toFixed(0)+" MB",total?loaded/total*100:0),onProgress:info=>setStemAiStatus((lang==="ar"?"فصل المسارات: ":"Separating stems: ")+Math.round(info.progress*100)+"%",info.progress*100)});
  const response=await fetch(library.CONSTANTS.DEFAULT_MODEL_URL,{cache:"force-cache"});
  if(!response.ok)throw new Error("Could not download HTDemucs model ("+response.status+")");
  const model=await response.arrayBuffer();
  if(model.byteLength<100000000)throw new Error("The downloaded AI model is incomplete.");
  setStemAiStatus(lang==="ar"?"جارٍ تجهيز نموذج HTDemucs…":"Preparing HTDemucs model…",100);
  await demucsProcessor.loadModel(model);
  return demucsProcessor;
 })().catch(error=>{demucsProcessor=null;throw error;}).finally(()=>{demucsLoadingPromise=null;});
 return demucsLoadingPromise;
}
async function runDemucsSeparation(){
 const select=$("#aiSourceSelect"),item=files.find(x=>x.id===select?.value);
 if(!item){setStemAiStatus(lang==="ar"?"اختر ملفاً صوتياً من المشروع أولاً.":"Choose a project audio file first.");return;}
 if(item.file.size>30*1024*1024){setStemAiStatus(lang==="ar"?"الملف أكبر من 30 ميغابايت لحماية ذاكرة الهاتف.":"File exceeds the 30 MB mobile safety limit.");return;}
 const button=$("#runDemucsBtn");if(button)button.disabled=true;
 try{
  stopMulti();
  const source=await decodeItem(item);
  if(source.duration>180)throw new Error(lang==="ar"?"المدة القصوى الحالية 3 دقائق لتقليل خطر نفاد الذاكرة.":"Current maximum duration is 3 minutes to reduce memory risk.");
  setStemAiStatus(lang==="ar"?"جارٍ تحويل الصوت إلى ستيريو 44.1 kHz…":"Preparing stereo 44.1 kHz audio…",0);
  const length=Math.ceil(source.duration*44100),Offline=window.OfflineAudioContext||window.webkitOfflineAudioContext;
  if(!Offline)throw new Error("OfflineAudioContext unavailable");
  const offline=new Offline(2,length,44100),src=offline.createBufferSource();src.buffer=source;src.connect(offline.destination);src.start(0);
  const prepared=await offline.startRendering(),left=prepared.getChannelData(0),right=prepared.getChannelData(1);
  const processor=await loadDemucsRuntime();
  setStemAiStatus(lang==="ar"?"يعمل نموذج HTDemucs على جهازك…":"HTDemucs is processing locally…",0);
  const stems=await processor.separate(left,right);
  const stemNames=[["vocals","الغناء"],["drums","الطبول"],["bass","الجهير"],["other","الآلات الأخرى"]];
  for(const [key,label] of stemNames){
   const stem=stems[key];if(!stem?.left||!stem?.right)throw new Error("Missing output stem: "+key);
   const blob=encodeStereoWav(stem.left,stem.right,44100);
   const file=new File([blob],item.file.name.replace(/\.[^.]+$/,"")+"-"+key+".wav",{type:"audio/wav"});
   await addFile(file);
  }
  setStemAiStatus(lang==="ar"?"اكتمل فصل HTDemucs إلى 4 ملفات WAV مستقلة وأُضيفت للمشروع.":"HTDemucs created four separate WAV stems and added them to the project.",100);
 }catch(error){console.error("HTDemucs separation failed",error);setStemAiStatus((lang==="ar"?"تعذر فصل الصوت: ":"Separation failed: ")+(error.message||String(error)));}
 finally{if(button)button.disabled=false;}
}
$("#runDemucsBtn")?.addEventListener("click",runDemucsSeparation);

function setProcessStatus(message){const el=$("#processStatus");if(el)el.textContent=message;}
function applyFadeSettings(){const t=selectedTrack();if(!t)return;const fi=Number($("#fadeInInput").value)||0,fo=Number($("#fadeOutInput").value)||0,d=trackDuration(t);t.fadeIn=Math.max(0,Math.min(fi,d));t.fadeOut=Math.max(0,Math.min(fo,d));pushHistory();setProcessStatus(lang==="ar"?"تم ضبط التلاشي للمقطع المحدد.":"Fade settings applied to selected clip.");}
function repeatSelectedClip(){const t=selectedTrack();if(!t)return;const id=crypto.randomUUID?crypto.randomUUID():String(Date.now())+Math.random();addTrack(t.item,{id,start:t.start+trackDuration(t),sourceOffset:t.sourceOffset,clipDuration:t.clipDuration,volume:t.volume,muted:t.muted,solo:t.solo,pan:t.pan,rate:t.rate,fadeIn:t.fadeIn,fadeOut:t.fadeOut});pushHistory();}
function splitAtPlayhead(){
 const track=selectedTrack();if(!track)return;
 const delta=multiTime-track.start,duration=trackDuration(track);
 if(delta<.05||delta>duration-.05){alert(lang==="ar"?"حرّك مؤشر التشغيل داخل المقطع أولاً.":"Move the playhead inside the clip first.");return;}
 track.clipDuration=delta*(track.rate||1);
 addTrack(track.item,{id:crypto.randomUUID?crypto.randomUUID():String(Date.now())+Math.random(),start:multiTime,sourceOffset:track.sourceOffset+delta*(track.rate||1),clipDuration:(duration-delta)*(track.rate||1),volume:track.volume,muted:track.muted,solo:track.solo,pan:track.pan,rate:track.rate,fadeIn:0,fadeOut:track.fadeOut});
 renderTracks();pushHistory();
}
function trimStartToPlayhead(){const t=selectedTrack();if(!t)return;const delta=multiTime-t.start,d=trackDuration(t);if(delta<.05||delta>=d-.05)return;t.start=multiTime;t.sourceOffset+=delta*(t.rate||1);t.clipDuration=(d-delta)*(t.rate||1);renderTracks();pushHistory();}
function trimEndToPlayhead(){const t=selectedTrack();if(!t)return;const end=multiTime-t.start,d=trackDuration(t);if(end<.05||end>=d-.05)return;t.clipDuration=end*(t.rate||1);renderTracks();pushHistory();}
function deleteSelectedClip(){const t=selectedTrack();if(t)removeTrack(t,true);}
function drawClipWaveform(track,canvas){
 const peaks=track.item.peaks;if(!peaks)return;
 const width=Math.max(1,Math.floor(timelineWidth(trackDuration(track))-12)),height=26;
 canvas.width=width;canvas.height=height;canvas.style.width="100%";canvas.style.height=height+"px";
 const ctx=canvas.getContext("2d");if(!ctx)return;ctx.clearRect(0,0,width,height);ctx.fillStyle="rgba(244,220,162,.85)";
 const stride=Math.max(1,Math.floor(peaks.length/width));
 for(let x=0;x<width;x++){const p=peaks[Math.min(peaks.length-1,x*stride)];const amp=Math.max(Math.abs(p[0]),Math.abs(p[1]));const h=Math.max(1,amp*(height-3));ctx.fillRect(x,(height-h)/2,1,h);}
}
function renderTracks(){
 const host=$("#trackLanes");host.innerHTML="";
 if(!tracks.length){const empty=document.createElement("div");empty.className="tracks-empty";empty.textContent=words[lang].tracksEmpty;host.append(empty);}
 tracks.forEach(track=>{
  const row=document.createElement("div");row.className="track-lane";row.dataset.trackId=track.id;
  const controls=document.createElement("div");controls.className="track-controls";
  const heading=document.createElement("b");heading.className="track-name";heading.textContent=track.item.file.name;
  const buttons=document.createElement("div");buttons.className="track-buttons";
  const mute=document.createElement("button");mute.textContent="M";mute.className=track.muted?"active":"";mute.title=words[lang].mute;mute.setAttribute("aria-label",words[lang].mute);
  mute.onclick=()=>{track.muted=!track.muted;applyTrackMix();renderTracks();pushHistory();};
  const solo=document.createElement("button");solo.textContent="S";solo.className=track.solo?"active":"";solo.title=words[lang].solo;solo.setAttribute("aria-label",words[lang].solo);
  solo.onclick=()=>{track.solo=!track.solo;applyTrackMix();renderTracks();pushHistory();};
  const remove=document.createElement("button");remove.innerHTML=iconMarkup("close");remove.title=words[lang].removeTrack;remove.onclick=()=>removeTrack(track,true);
  buttons.append(mute,solo,remove);
  const volume=document.createElement("input");volume.type="range";volume.min="0";volume.max="1";volume.step=".01";volume.value=track.volume;volume.title=lang==="ar"?"مستوى الصوت":"Volume";volume.className="track-volume";volume.oninput=()=>{track.volume=Number(volume.value);applyTrackMix();scheduleHistory();};
  const pan=document.createElement("input");pan.type="range";pan.min="-1";pan.max="1";pan.step=".01";pan.value=track.pan;pan.title=lang==="ar"?"توازن اليمين واليسار":"Stereo pan";pan.className="track-pan";pan.setAttribute("aria-label",pan.title);pan.oninput=()=>{track.pan=Number(pan.value);if(track.panNode)track.panNode.pan.value=track.pan;scheduleHistory();};
  const speed=document.createElement("input");speed.type="range";speed.min=".5";speed.max="2";speed.step=".05";speed.value=track.rate||1;speed.title=lang==="ar"?"السرعة (تتغير طبقة الصوت معها)":"Speed (also changes pitch)";speed.className="track-speed";speed.oninput=()=>{track.rate=Number(speed.value);track.audio.playbackRate=track.rate;scheduleHistory();};
  const groupSelect=document.createElement("select");groupSelect.className="track-group-select";groupSelect.title=lang==="ar"?"مجموعة المسار":"Track group";const noGroup=document.createElement("option");noGroup.value="";noGroup.textContent=lang==="ar"?"بدون مجموعة":"No group";groupSelect.append(noGroup);trackGroups.forEach(g=>{const o=document.createElement("option");o.value=g.id;o.textContent=g.name;groupSelect.append(o);});groupSelect.value=track.groupId||"";groupSelect.onchange=()=>{track.groupId=groupSelect.value||null;routeTrackToGroup(track);applyGroupMix();pushHistory();};
  controls.append(heading,buttons,volume,pan,speed,groupSelect);
  const lane=document.createElement("div");lane.className="track-timeline";
  const clip=document.createElement("div");clip.className="audio-clip";
  const label=document.createElement("span");label.className="clip-label";label.textContent=track.item.file.name;
  const wave=document.createElement("canvas");wave.className="clip-waveform";clip.append(wave,label);
  clip.style.width=Math.max(55,timelineWidth(trackDuration(track)))+"px";clip.style.left=timelineWidth(track.start)+"px";
  lane.style.minWidth=Math.max(900,timelineWidth(maxTimeline())+30)+"px";
  drawClipWaveform(track,wave);
  clip.title=lang==="ar"?"اسحب المقطع لتحريكه على الخط الزمني":"Drag to move clip on the timeline";
  clip.addEventListener("pointerdown",e=>{
   e.preventDefault();const startX=e.clientX,initial=track.start;clip.setPointerCapture(e.pointerId);
   const move=ev=>{let next=Math.max(0,initial+(ev.clientX-startX)/timelineZoom);if(snapEnabled)next=Math.round(next*10)/10;track.start=next;clip.style.left=timelineWidth(next)+"px";};
   const up=()=>{pushHistory();clip.removeEventListener("pointermove",move);clip.removeEventListener("pointerup",up);clip.removeEventListener("pointercancel",up);};
   clip.addEventListener("pointermove",move);clip.addEventListener("pointerup",up);clip.addEventListener("pointercancel",up);
  });
  lane.append(clip);row.append(controls,lane);host.append(row);track.element=row;track.clip=clip;
 });
 const status=$("#multiStatus");if(status)status.textContent=tracks.length?tracks.length+" "+(lang==="ar"?"مقطع":"clips"):words[lang].multiReady;
 const select=$("#editTrackSelect");if(select){const old=select.value;select.innerHTML="";tracks.forEach((t,i)=>{const o=document.createElement("option");o.value=t.id;o.textContent=(i+1)+". "+t.item.file.name;select.append(o);});if(tracks.some(t=>t.id===old))select.value=old;}
 renderEffectControls();renderTrackGroups();updateHistoryButtons();
}
function removeTrack(track,keepSource=false){
 track.audio.pause();track.audio.removeAttribute("src");track.audio.load();
 const i=tracks.indexOf(track);if(i>=0)tracks.splice(i,1);
 const stillUsed=tracks.some(t=>t.item===track.item);
 if(!keepSource&&!stillUsed){
  const fi=files.indexOf(track.item);if(fi>=0)files.splice(fi,1);
  if(currentFile===track.item){player.pause();player.removeAttribute("src");currentFile=null;objectUrl=null;$("#trackName").textContent=words[lang].noTrack;$("#waveCanvas").hidden=true;$("#waveEmpty").hidden=false;$("#duration").textContent="00:00";$("#currentTime").textContent="00:00";$("#seekBar").value=0;}
  URL.revokeObjectURL(track.item.url);
 }
 renderFiles();renderTracks();pushHistory();
}
function applyTrackMix(){
 tracks.forEach(t=>{const silent=isTrackSilenced(t),group=trackGroups.find(g=>g.id===t.groupId),groupGain=group?(group.muted?0:group.volume):1;if(t.gainNode){t.gainNode.gain.value=silent?0:t.volume;t.audio.volume=1;}else{t.audio.volume=t.volume*groupGain;t.audio.muted=silent;}if(t.panNode)t.panNode.pan.value=t.pan;t.audio.playbackRate=t.rate||1;});
 applyGroupMix();
}
function maxTimeline(){return Math.max(1,...tracks.map(t=>trackDuration(t)+t.start));}
function syncMulti(now){
 if(!multiPlaying)return;
 if(sharedTrackAudioContext?.state==="running")multiTime=Math.max(0,sharedTrackAudioContext.currentTime-multiClockAnchor);else if(lastMultiTick)multiTime+=(now-lastMultiTick)/1000;lastMultiTick=now;
 const loopRegion=timelineRegions.find(r=>r.id===activeLoopRegionId);if(loopRegion&&multiTime>=loopRegion.end){multiTime=loopRegion.start;if(sharedTrackAudioContext?.state==="running")multiClockAnchor=sharedTrackAudioContext.currentTime-multiTime;lastMultiTick=now;}
 tracks.forEach(t=>{
  const local=multiTime-t.start,clipDur=trackDuration(t),active=local>=0&&local<clipDur;
  const silent=isTrackSilenced(t),group=trackGroups.find(g=>g.id===t.groupId),groupGain=group?(group.muted?0:group.volume):1;if(t.gainNode){t.gainNode.gain.value=silent?0:t.volume;t.audio.volume=1;}else{t.audio.volume=t.volume*groupGain;t.audio.muted=silent||!!group?.muted;}if(t.panNode)t.panNode.pan.value=t.pan;
  if(active){
   const sourceTime=t.sourceOffset+Math.max(0,local)*(t.rate||1);if(Math.abs(t.audio.currentTime-sourceTime)>.22)t.audio.currentTime=sourceTime;t.audio.playbackRate=t.rate||1;const fadeIn=t.fadeIn||0,fadeOut=t.fadeOut||0;let envelope=1;if(fadeIn>0&&local<fadeIn)envelope=Math.min(envelope,Math.max(0,local/fadeIn));if(fadeOut>0&&local>clipDur-fadeOut)envelope=Math.min(envelope,Math.max(0,(clipDur-local)/fadeOut));const automated=automationValues(t,multiTime);const group=trackGroups.find(g=>g.id===t.groupId),groupGain=group?(group.muted?0:group.volume):1;if(t.gainNode)t.gainNode.gain.value=silent?0:automated.gain*envelope;if(!t.gainNode){t.audio.volume=automated.gain*envelope*groupGain;t.audio.muted=silent||!!group?.muted;}if(t.panNode)t.panNode.pan.value=automated.pan;
   if(t.audio.paused)t.audio.play().catch(()=>{});
  }else if(!t.audio.paused)t.audio.pause();
 });
 $("#multiClock").textContent=formatTime(multiTime);if($("#multiClockTop"))$("#multiClockTop").textContent=formatTime(multiTime);
 const seek=$("#multiSeek");if(seek)seek.value=maxTimeline()?Math.round(multiTime/maxTimeline()*1000):0;
 const max=maxTimeline();$("#multiPlayBtn").innerHTML=iconMarkup("pause")+" <span>"+words[lang].pauseAll+"</span>";
 if(multiTime>=max){stopMulti();return;}
 multiFrame=requestAnimationFrame(syncMulti);
}
async function startMulti(){
 if(!tracks.length)return;
 if(multiTime>=maxTimeline())multiTime=0;
 const context=await resumeAudioEngine();
 await Promise.all(tracks.map(t=>t.audioContext?.state==="suspended"?t.audioContext.resume().catch(()=>{}):Promise.resolve()));
 multiClockAnchor=context?context.currentTime-multiTime:0;
 multiPlaying=true;lastMultiTick=0;applyTrackMix();
 multiFrame=requestAnimationFrame(syncMulti);
}
function stopMulti(){
 multiPlaying=false;cancelAnimationFrame(multiFrame);tracks.forEach(t=>t.audio.pause());
 $("#multiPlayBtn").innerHTML=iconMarkup("play")+" <span>"+words[lang].playAll+"</span>";
}
["bass","mid","treble","compression","reverb","echo","distortion"].forEach(k=>$("#fx-"+k)?.addEventListener("input",e=>{const t=selectedTrack();if(!t)return;t.effects=t.effects||{};t.effects[k]=Number(e.target.value);$("#fxv-"+k).textContent=e.target.value;updateTrackEffects(t);scheduleHistory();}));
$("#editTrackSelect")?.addEventListener("change",renderEffectControls);
// Phase 6 — browser-based music production sequencer.
const musicState={bpm:120,swing:0,metronome:true,drums:[[1,0,0,0,1,0,0,0,1,0,0,0,1,0,0,0],[0,0,0,0,1,0,0,0,0,0,0,0,1,0,0,0],[1,0,1,0,1,0,1,0,1,0,1,0,1,0,1,0],[0,0,0,0,0,0,1,0,0,0,0,0,0,0,1,0]],notes:Array.from({length:8},()=>Array(16).fill(0))};
musicState.notes[0][0]=1;musicState.notes[2][4]=1;musicState.notes[4][8]=1;musicState.notes[2][12]=1;
const drumNames=[{ar:"Kick",en:"Kick",note:36},{ar:"Snare",en:"Snare",note:38},{ar:"Hi-hat",en:"Hi-hat",note:42},{ar:"Clap",en:"Clap",note:39}];
const pianoNames=[{ar:"C5",en:"C5",note:72},{ar:"B4",en:"B4",note:71},{ar:"A4",en:"A4",note:69},{ar:"G4",en:"G4",note:67},{ar:"F4",en:"F4",note:65},{ar:"E4",en:"E4",note:64},{ar:"D4",en:"D4",note:62},{ar:"C4",en:"C4",note:60}];
let musicContext=null,musicTimer=null,musicStep=0,musicPlaying=false;
function musicAudio(){musicContext=sharedTrackAudioContext||ensureAudioEngine();if(musicContext&&musicContext.state==="suspended")musicContext.resume().catch(()=>{});return musicContext;}
function musicTone(freq,duration=.16,type="sine",gain=.16){const c=musicAudio();if(!c)return;const o=c.createOscillator(),g=c.createGain();o.type=type;o.frequency.setValueAtTime(freq,c.currentTime);g.gain.setValueAtTime(gain,c.currentTime);g.gain.exponentialRampToValueAtTime(.001,c.currentTime+duration);o.connect(g);g.connect(c.destination);o.start();o.stop(c.currentTime+duration+.02);}
function drumHit(index){
 const c=musicAudio();if(!c)return;const now=c.currentTime;
 if(index===0){const o=c.createOscillator(),g=c.createGain();o.type="sine";o.frequency.setValueAtTime(145,now);o.frequency.exponentialRampToValueAtTime(42,now+.13);g.gain.setValueAtTime(.8,now);g.gain.exponentialRampToValueAtTime(.001,now+.19);o.connect(g);g.connect(c.destination);o.start(now);o.stop(now+.2);return;}
 const length=Math.floor(c.sampleRate*.22),buffer=c.createBuffer(1,length,c.sampleRate),data=buffer.getChannelData(0);for(let i=0;i<length;i++)data[i]=Math.random()*2-1;
 const src=c.createBufferSource(),filter=c.createBiquadFilter(),g=c.createGain();src.buffer=buffer;filter.type=index===2?"highpass":"bandpass";filter.frequency.value=index===2?7200:1800;g.gain.setValueAtTime(index===2?.22:.38,now);g.gain.exponentialRampToValueAtTime(.001,now+(index===2?.055:.16));src.connect(filter);filter.connect(g);g.connect(c.destination);src.start(now);src.stop(now+.23);
}
function renderMusicGrids(){
 const drums=$("#drumGrid"),piano=$("#pianoGrid");if(!drums||!piano)return;drums.innerHTML="";piano.innerHTML="";
 for(let row=0;row<4;row++){const line=document.createElement("div");line.className="step-row";const name=document.createElement("b");name.className="step-name";name.textContent=drumNames[row][lang];line.append(name);for(let s=0;s<16;s++){const b=document.createElement("button");b.className="step-cell"+(musicState.drums[row][s]?" on":"")+(s%4===0?" beat-start":"");b.type="button";b.setAttribute("aria-label",drumNames[row][lang]+" "+(s+1));b.setAttribute("aria-pressed",musicState.drums[row][s]?"true":"false");b.onclick=()=>{musicState.drums[row][s]=musicState.drums[row][s]?0:1;renderMusicGrids();saveMusicState();};line.append(b);}drums.append(line);}
 for(let row=0;row<8;row++){const line=document.createElement("div");line.className="step-row";const name=document.createElement("b");name.className="step-name";name.textContent=pianoNames[row][lang];line.append(name);for(let s=0;s<16;s++){const b=document.createElement("button");b.className="step-cell piano-cell"+(musicState.notes[row][s]?" on":"")+(s%4===0?" beat-start":"");b.type="button";b.setAttribute("aria-label",pianoNames[row][lang]+" "+(s+1));b.setAttribute("aria-pressed",musicState.notes[row][s]?"true":"false");b.onclick=()=>{musicState.notes[row][s]=musicState.notes[row][s]?0:1;renderMusicGrids();saveMusicState();};line.append(b);}piano.append(line);}
}
function saveMusicState(){try{localStorage.setItem("sas-music-pattern",JSON.stringify(musicState));}catch(error){setMusicStatus(lang==="ar"?"تعذر حفظ النمط محلياً":"Could not save pattern locally");}}
function setMusicStatus(message){const el=$("#musicStatus");if(el)el.textContent=message;}
function loadMusicState(){try{const saved=JSON.parse(localStorage.getItem("sas-music-pattern")||"null");if(saved){musicState.bpm=Math.max(50,Math.min(220,Number(saved.bpm)||120));musicState.swing=Math.max(0,Math.min(60,Number(saved.swing)||0));musicState.metronome=saved.metronome!==false;if(Array.isArray(saved.drums))musicState.drums=saved.drums.map((r,i)=>Array.from({length:16},(_,s)=>r?.[s]?1:0)).slice(0,4);while(musicState.drums.length<4)musicState.drums.push(Array(16).fill(0));if(Array.isArray(saved.notes))musicState.notes=saved.notes.slice(0,8).map(r=>Array.from({length:16},(_,s)=>r?.[s]?1:0));while(musicState.notes.length<8)musicState.notes.push(Array(16).fill(0));}}catch(error){}$("#tempoInput").value=musicState.bpm;$("#tempoValue").textContent=musicState.bpm;$("#swingInput").value=musicState.swing;$("#swingValue").textContent=musicState.swing+"%";$("#metronomeToggle").checked=musicState.metronome;}
function highlightMusicStep(step){$$(".step-cell").forEach((el,i)=>el.classList.toggle("playing",i%16===step));}
function playMusicStep(){
 if(!musicPlaying)return;const step=musicStep%16;highlightMusicStep(step);
 musicState.drums.forEach((row,i)=>{if(row[step])drumHit(i);});
 musicState.notes.forEach((row,i)=>{if(row[step])musicTone(440*Math.pow(2,(pianoNames[i].note-69)/12),.19,"triangle",.12);});
 if(musicState.metronome&&step%4===0)musicTone(step===0?1200:850,.045,"square",.045);
 const base=60000/musicState.bpm/4,swing=musicState.swing/100;const delay=base*(step%2?1+swing:1-swing);musicStep=(step+1)%16;musicTimer=setTimeout(playMusicStep,delay);
}
function startMusic(){if(musicPlaying)return;musicAudio();musicPlaying=true;musicStep=0;$("#musicPlayBtn").disabled=true;$("#musicStopBtn").disabled=false;playMusicStep();}
function stopMusic(){musicPlaying=false;clearTimeout(musicTimer);musicTimer=null;$("#musicPlayBtn").disabled=false;$("#musicStopBtn").disabled=true;highlightMusicStep(-1);}
function renderVirtualKeys(){const host=$("#pianoKeys");if(!host)return;host.innerHTML="";pianoNames.slice().reverse().forEach(n=>{const b=document.createElement("button");b.type="button";b.className="piano-key";b.textContent=n[lang];b.onclick=()=>musicTone(440*Math.pow(2,(n.note-69)/12),.5,"triangle",.18);host.append(b);});}

/* Phase 27 — Standard MIDI file import into the step sequencer */
function readMidiVarInt(bytes,state,end){
 let value=0,count=0;while(state.pos<end&&count++<4){const b=bytes[state.pos++];value=(value<<7)|(b&0x7f);if(!(b&0x80))return value;}throw new Error("Invalid MIDI variable-length quantity");
}
function parseMidiPattern(buffer){
 const bytes=new Uint8Array(buffer),view=new DataView(buffer);let pos=0;
 const ascii=(p,n)=>String.fromCharCode(...bytes.subarray(p,p+n));
 if(bytes.length<14||ascii(0,4)!=="MThd")throw new Error("Not a Standard MIDI File");
 const headerLength=view.getUint32(4,false);if(headerLength<6||8+headerLength>bytes.length)throw new Error("Invalid MIDI header");
 const format=view.getUint16(8,false),trackCount=view.getUint16(10,false),division=view.getUint16(12,false);
 if(format>1||!trackCount||(division&0x8000)||!division)throw new Error("Unsupported MIDI format or time division");
 pos=8+headerLength;const drums=Array.from({length:4},()=>Array(16).fill(0)),notes=Array.from({length:8},()=>Array(16).fill(0));let tempo=120,recognized=0,ignored=0;
 const drumMap=new Map(drumNames.map((d,i)=>[d.note,i])),noteMap=new Map(pianoNames.map((n,i)=>[n.note,i]));
 for(let tr=0;tr<trackCount&&pos+8<=bytes.length;tr++){
  if(ascii(pos,4)!=="MTrk")throw new Error("Missing MIDI track chunk");
  const length=view.getUint32(pos+4,false),start=pos+8,end=start+length;if(end>bytes.length)throw new Error("Truncated MIDI track");
  const state={pos:start};let tick=0,running=0;
  while(state.pos<end){
   tick+=readMidiVarInt(bytes,state,end);let status=bytes[state.pos++];
   if(status<0x80){state.pos--;status=running;}else if(status<0xf0)running=status;
   if(status===0xff){
    const type=bytes[state.pos++],n=readMidiVarInt(bytes,state,end);
    if(type===0x51&&n===3&&state.pos+3<=end){const us=(bytes[state.pos]<<16)|(bytes[state.pos+1]<<8)|bytes[state.pos+2];if(us>0)tempo=Math.max(50,Math.min(220,Math.round(60000000/us)));}
    state.pos+=n;continue;
   }
   if(status===0xf0||status===0xf7){state.pos+=readMidiVarInt(bytes,state,end);continue;}
   const command=status&0xf0,channel=status&0x0f,dataCount=(command===0xc0||command===0xd0)?1:2;
   if(command<0x80||command>0xe0){throw new Error("Unsupported MIDI event");}
   if(state.pos+dataCount>end)throw new Error("Truncated MIDI event");
   const note=bytes[state.pos++],velocity=dataCount===2?bytes[state.pos++]:0;
   if(command===0x90&&velocity>0){
    const step=Math.round(tick/(division/4));
    if(step>=0&&step<16){
     const drumIndex=drumMap.get(note),noteIndex=noteMap.get(note);
     if(drumIndex!==undefined){drums[drumIndex][step]=1;recognized++;}
     else if(noteIndex!==undefined&&channel!==9){notes[noteIndex][step]=1;recognized++;}
     else ignored++;
    }else ignored++;
   }
  }
  pos=end;
 }
 if(!recognized)throw new Error("No supported notes found in the first 16-step bar. The sequencer supports four drum notes and eight piano pitches.");
 return {drums,notes,bpm:tempo,recognized,ignored,format,trackCount};
}
async function importMidiPattern(file){
 if(!file)return;if(file.size>10*1024*1024){setMusicStatus(lang==="ar"?"ملف MIDI أكبر من 10MB.":"MIDI file exceeds 10 MB.");return;}
 try{
  stopMusic();const parsed=parseMidiPattern(await file.arrayBuffer());
  musicState.drums=parsed.drums;musicState.notes=parsed.notes;musicState.bpm=parsed.bpm;
  $("#tempoInput").value=musicState.bpm;$("#tempoValue").textContent=musicState.bpm;
  renderMusicGrids();saveMusicState();
  setMusicStatus((lang==="ar"?"تم استيراد "+parsed.recognized+" حدث نغمي إلى النمط. ":"Imported "+parsed.recognized+" note events. ")+(lang==="ar"?"السرعة: ":"Tempo: ")+parsed.bpm+" BPM. "+(parsed.ignored?(lang==="ar"?"تم تجاهل ":"Ignored ")+parsed.ignored+" "+(lang==="ar"?"حدثاً خارج نطاق النمط.":"events outside the pattern range."):""));
 }catch(error){console.error("MIDI import failed",error);setMusicStatus((lang==="ar"?"تعذر استيراد MIDI: ":"MIDI import failed: ")+(error.message||String(error)));}
}
$("#importMidiInput")?.addEventListener("change",e=>{const file=e.target.files?.[0];if(file)importMidiPattern(file);e.target.value="";});
$("#importMidiBtn")?.addEventListener("click",()=>$("#importMidiInput")?.click());

function exportMusicMidi(){
 const events=[],ticksPerBeat=480,stepTicks=120;let order=0;
 musicState.drums.forEach((row,i)=>row.forEach((on,s)=>{if(on){const note=drumNames[i].note,t=s*stepTicks;events.push({t,order:order++,bytes:[0x99,note,105]},{t:t+65,order:order++,bytes:[0x89,note,0]});}}));
 musicState.notes.forEach((row,i)=>row.forEach((on,s)=>{if(on){const note=pianoNames[i].note,t=s*stepTicks;events.push({t,order:order++,bytes:[0x90,note,90]},{t:t+90,order:order++,bytes:[0x80,note,0]});}}));
 const tempo=Math.round(60000000/musicState.bpm);events.push({t:0,order:-1,bytes:[0xff,0x51,0x03,(tempo>>16)&255,(tempo>>8)&255,tempo&255]});events.sort((a,b)=>a.t-b.t||a.order-b.order);
 const vlq=n=>{let v=n&0x7f,bytes=[];while((n>>=7)){v<<=8;v|=((n&0x7f)|0x80);}while(true){bytes.push(v&255);if(v&0x80)v>>=8;else break;}return bytes;};
 const track=[],push=(...x)=>track.push(...x);let last=0;events.forEach(e=>{push(...vlq(e.t-last),...e.bytes);last=e.t;});push(0,0xff,0x2f,0);
 const header=[0x4d,0x54,0x68,0x64,0,0,0,6,0,0,0,1,1,0xe0],chunk=[0x4d,0x54,0x72,0x6b,(track.length>>>24)&255,(track.length>>>16)&255,(track.length>>>8)&255,track.length&255,...track];
 const blob=new Blob([new Uint8Array([...header,...chunk])],{type:"audio/midi"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download="smart-audio-pattern.mid";a.click();setTimeout(()=>URL.revokeObjectURL(url),1200);
}
$("#musicPlayBtn")?.addEventListener("click",startMusic);$("#musicStopBtn")?.addEventListener("click",stopMusic);
$("#tempoInput")?.addEventListener("input",e=>{musicState.bpm=Number(e.target.value);$("#tempoValue").textContent=musicState.bpm;saveMusicState();});
$("#swingInput")?.addEventListener("input",e=>{musicState.swing=Number(e.target.value);$("#swingValue").textContent=musicState.swing+"%";saveMusicState();});
$("#metronomeToggle")?.addEventListener("change",e=>{musicState.metronome=e.target.checked;saveMusicState();});
$("#clearPatternBtn")?.addEventListener("click",()=>{musicState.drums=Array.from({length:4},()=>Array(16).fill(0));musicState.notes=Array.from({length:8},()=>Array(16).fill(0));renderMusicGrids();saveMusicState();});
$("#exportMidiBtn")?.addEventListener("click",exportMusicMidi);
loadMusicState();renderMusicGrids();renderVirtualKeys();musicEngineReady=true;stopMusic();
$("#addTrackBtn").addEventListener("click",()=>$("#audioInput").click());
$("#multiPlayBtn").addEventListener("click",()=>multiPlaying?stopMulti():startMulti());
$("#multiSeek")?.addEventListener("input",e=>{multiTime=Number(e.target.value)/1000*maxTimeline();$("#multiClock").textContent=formatTime(multiTime);if($("#multiClockTop"))$("#multiClockTop").textContent=formatTime(multiTime);tracks.forEach(t=>{if(!t.audio.paused)t.audio.pause();});if(multiPlaying){cancelAnimationFrame(multiFrame);lastMultiTick=0;multiFrame=requestAnimationFrame(syncMulti);}});
$("#timelineRuler")?.addEventListener("click",e=>{const rect=e.currentTarget.getBoundingClientRect();const ratio=Math.max(0,Math.min(1,(e.clientX-rect.left)/rect.width));multiTime=ratio*maxTimeline();$("#multiSeek").value=Math.round(multiTime/maxTimeline()*1000);$("#multiClock").textContent=formatTime(multiTime);if($("#multiClockTop"))$("#multiClockTop").textContent=formatTime(multiTime);});
$("#undoBtn")?.addEventListener("click",undoEdit);$("#redoBtn")?.addEventListener("click",redoEdit);
$("#copyClipBtn")?.addEventListener("click",copySelectedClip);$("#pasteClipBtn")?.addEventListener("click",pasteClipAtPlayhead);$("#mergeClipBtn")?.addEventListener("click",mergeSelectedWithNext);
$("#repeatClipBtn")?.addEventListener("click",repeatSelectedClip);$("#reverseAudioBtn")?.addEventListener("click",()=>createProcessedCopy("reverse"));$("#monoAudioBtn")?.addEventListener("click",()=>createProcessedCopy("mono"));$("#trimSilenceBtn")?.addEventListener("click",()=>createProcessedCopy("silence"));$("#noiseGateBtn")?.addEventListener("click",()=>createProcessedCopy("gate"));$("#deClickBtn")?.addEventListener("click",()=>createFFmpegAudioEffect("declick"));$("#denoiseAudioBtn")?.addEventListener("click",()=>createFFmpegAudioEffect("denoise"));$("#pitchShiftBtn")?.addEventListener("click",()=>createFFmpegAudioEffect("pitch"));$("#applyFadeBtn")?.addEventListener("click",applyFadeSettings);
$("#splitClipBtn")?.addEventListener("click",splitAtPlayhead);$("#trimStartBtn")?.addEventListener("click",trimStartToPlayhead);
$("#trimEndBtn")?.addEventListener("click",trimEndToPlayhead);$("#deleteClipBtn")?.addEventListener("click",deleteSelectedClip);
$("#timelineZoom")?.addEventListener("input",e=>{timelineZoom=Number(e.target.value);renderTracks();});
$("#snapToggle")?.addEventListener("click",e=>{snapEnabled=!snapEnabled;e.currentTarget.classList.toggle("active",snapEnabled);e.currentTarget.setAttribute("aria-pressed",String(snapEnabled));});
function formatBytes(n){if(n<1024)return n+" B";if(n<1048576)return(n/1024).toFixed(1)+" KB";return(n/1048576).toFixed(1)+" MB";}
function formatTime(s){if(!Number.isFinite(s))return"00:00";const m=Math.floor(s/60),sec=Math.floor(s%60);return String(m).padStart(2,"0")+":"+String(sec).padStart(2,"0");}
function drawWave(){
 const canvas=$("#waveCanvas"),ctx=canvas.getContext("2d"),dpr=window.devicePixelRatio||1;
 const w=canvas.clientWidth,h=canvas.clientHeight;
 if(!w||!h)return;
 canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);
 ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
 ctx.strokeStyle="rgba(151,164,190,.10)";ctx.lineWidth=1;
 for(let y=h*.25;y<h;y+=h*.25){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(w,y);ctx.stroke();}
 const peaks=currentFile&&currentFile.peaks;
 if(!peaks){
  ctx.strokeStyle="#7869a9";ctx.globalAlpha=.65;ctx.beginPath();ctx.moveTo(0,h/2);ctx.lineTo(w,h/2);ctx.stroke();ctx.globalAlpha=1;
  ctx.fillStyle="#8792a8";ctx.font="11px sans-serif";ctx.textAlign="center";
  ctx.fillText(currentFile&&currentFile.waveState==="loading"?(lang==="ar"?"جارٍ تحليل الموجة الصوتية…":"Analyzing audio waveform…"):(lang==="ar"?"تعذّر تحليل الموجة — التشغيل متاح":"Waveform unavailable — playback is ready"),w/2,h-16);
 }else{
  const played=player.duration?Math.max(0,Math.min(1,player.currentTime/player.duration)):0;
  const mid=h/2,scale=h*.44,barWidth=Math.max(1,w/peaks.length*.72);
  for(let i=0;i<peaks.length;i++){
   const x=i*w/peaks.length,low=peaks[i][0],high=peaks[i][1];
   const top=mid-high*scale,bottom=mid-low*scale;
   ctx.fillStyle=i/peaks.length<=played?"#d9b66d":"#8271b4";
   ctx.globalAlpha=i/peaks.length<=played?.98:.78;
   ctx.fillRect(x,top,barWidth,Math.max(1,bottom-top));
  }
  ctx.globalAlpha=1;
  const x=played*w;ctx.strokeStyle="#f5e3b8";ctx.lineWidth=1.5;ctx.beginPath();ctx.moveTo(x,8);ctx.lineTo(x,h-8);ctx.stroke();
 }
}
function togglePlay(){if(!player.src)return;if(player.paused)player.play();else player.pause();}
$("#playBtn").addEventListener("click",togglePlay);$("#playTop").addEventListener("click",togglePlay);
player.addEventListener("play",()=>{$("#playBtn").innerHTML=iconMarkup("pause");$("#playTop").innerHTML=iconMarkup("pause")+" <span>"+words[lang].play+"</span>";});
player.addEventListener("pause",()=>{$("#playBtn").innerHTML=iconMarkup("play");$("#playTop").innerHTML=iconMarkup("play")+" <span>"+words[lang].play+"</span>";});
player.addEventListener("loadedmetadata",()=>{$("#duration").textContent=formatTime(player.duration);$("#currentTime").textContent="00:00";$("#seekBar").value=0;});
player.addEventListener("timeupdate",()=>{$("#currentTime").textContent=formatTime(player.currentTime);$("#seekBar").value=player.duration?player.currentTime/player.duration*1000:0;if(currentFile&&currentFile.peaks)drawWave();});
$("#seekBar").addEventListener("input",e=>{if(player.duration)player.currentTime=Number(e.target.value)/1000*player.duration;});
$("#waveCanvas").addEventListener("pointerdown",e=>{if(!player.duration)return;const rect=e.currentTarget.getBoundingClientRect();const ratio=Math.max(0,Math.min(1,(e.clientX-rect.left)/rect.width));player.currentTime=ratio*player.duration;});
$("#volume").addEventListener("input",e=>player.volume=Number(e.target.value));
$("#backBtn").addEventListener("click",()=>player.currentTime=Math.max(0,player.currentTime-5));
$("#forwardBtn").addEventListener("click",()=>player.currentTime=Math.min(player.duration||0,player.currentTime+5));
$("#resetAudio").addEventListener("click",()=>{if(!currentFile)return;player.pause();player.currentTime=0;});
$("#waveArea").addEventListener("dragover",e=>{e.preventDefault();$("#waveArea").style.borderColor="#d8b56a";});
$("#waveArea").addEventListener("dragleave",()=>$("#waveArea").style.borderColor="");
$("#waveArea").addEventListener("drop",e=>{e.preventDefault();$("#waveArea").style.borderColor="";[...e.dataTransfer.files].forEach(addFile);});
window.addEventListener("resize",()=>{if(currentFile&&!$("#waveCanvas").hidden)drawWave();});
const heroWave=$("#heroWave");for(let i=0;i<76;i++){const bar=document.createElement("i");bar.style.height=(8+Math.abs(Math.sin(i*.33)*Math.cos(i*.11))*58)+"px";heroWave.append(bar);}
if(!(window.Capacitor?.isNativePlatform?.()||(location.hostname==="localhost"&&location.protocol==="https:"))&&"serviceWorker"in navigator&&location.protocol.startsWith("http"))window.addEventListener("load",()=>navigator.serviceWorker.register("./sw.js",{scope:"./"}).catch(error=>console.warn("PWA service worker unavailable",error)));

// Phase 2 — IndexedDB project workspace and persistent audio library.
let studioDB=null, activeProjectId=null, projectLoading=false, creatingProjectPromise=null;
function openStudioDB(){
 return new Promise((resolve,reject)=>{
  if(!("indexedDB" in window)){reject(new Error("IndexedDB unavailable"));return;}
  const request=indexedDB.open("SmartAudioStudio",1);
  request.onupgradeneeded=()=>{
   const db=request.result;
   if(!db.objectStoreNames.contains("projects"))db.createObjectStore("projects",{keyPath:"id"});
  };
  request.onsuccess=()=>{studioDB=request.result;resolve(studioDB);};
  request.onerror=()=>reject(request.error||new Error("Database open failed"));
 });
}
function projectTransaction(mode="readonly"){return studioDB.transaction("projects",mode).objectStore("projects");}
function dbRequest(request){
 return new Promise((resolve,reject)=>{
  const tx=request.transaction;let result,requestDone=false,transactionDone=false,failed=false;
  const fail=error=>{if(failed)return;failed=true;reject(error||new Error("IndexedDB request failed"));};
  request.onsuccess=()=>{result=request.result;requestDone=true;if(transactionDone&&!failed)resolve(result);};
  request.onerror=()=>fail(request.error);
  if(tx){
   tx.oncomplete=()=>{transactionDone=true;if(requestDone&&!failed)resolve(result);};
   tx.onabort=()=>fail(tx.error||new Error("IndexedDB transaction aborted"));
   tx.onerror=()=>fail(tx.error||new Error("IndexedDB transaction failed"));
  }
 });
}
async function getAllProjects(){return dbRequest(projectTransaction().getAll());}
async function getProject(id){return dbRequest(projectTransaction().get(id));}
async function putProject(project){return dbRequest(projectTransaction("readwrite").put(project));}
async function deleteProjectRecord(id){return dbRequest(projectTransaction("readwrite").delete(id));}
function projectSnapshot(project){
 project.files=files.map(item=>({id:item.id,name:item.file.name,type:item.file.type||"audio/*",size:item.file.size,lastModified:item.file.lastModified||Date.now(),blob:item.file}));
 project.groups=trackGroups.map(group=>({...group}));
 project.tracks=tracks.map(track=>({id:track.id,itemId:track.item.id,groupId:track.groupId||null,start:track.start,sourceOffset:track.sourceOffset,clipDuration:track.clipDuration,muted:track.muted,solo:track.solo,volume:track.volume,pan:track.pan,rate:track.rate,fadeIn:track.fadeIn,fadeOut:track.fadeOut,loop:track.loop,automation:{gain:(track.automation?.gain||[]).map(p=>({...p})),pan:(track.automation?.pan||[]).map(p=>({...p}))},effects:{...track.effects}}));
 project.markers=timelineMarkers.map(marker=>({...marker}));
 project.regions=timelineRegions.map(region=>({...region}));
 project.updatedAt=Date.now();
 return project;
}
let saveQueue=Promise.resolve();
function saveActiveProject(){
 const projectId=activeProjectId;
 if(!studioDB||!projectId||projectLoading)return Promise.resolve();
 saveQueue=saveQueue.then(async()=>{
  const project=await getProject(projectId);if(!project)return;
  if(projectId===activeProjectId)await putProject(projectSnapshot(project));
  else await putProject(project);
  renderProjects();renderLibraryFiles();
 }).catch(error=>{console.error("Project save failed",error);});
 return saveQueue;
}
async function ensureActiveProject(){
 if(activeProjectId)return activeProjectId;
 if(creatingProjectPromise)return creatingProjectPromise;
 creatingProjectPromise=(async()=>{
  const now=Date.now();
  const project={id:crypto.randomUUID?crypto.randomUUID():String(now)+Math.random(),name:words[lang].projectUntitled,createdAt:now,updatedAt:now,files:[],tracks:[]};
  await putProject(project);
  activeProjectId=project.id;
  try{localStorage.setItem("sas-active-project",project.id);}catch(error){}
  renderProjects();renderLibraryFiles();
  return project.id;
 })();
 try{return await creatingProjectPromise;}finally{creatingProjectPromise=null;}
}
function safeDate(timestamp){try{return new Intl.DateTimeFormat(lang==="ar"?"ar":"en",{dateStyle:"medium",timeStyle:"short"}).format(new Date(timestamp));}catch(error){return "";}}
function renderProjects(){
 const host=$("#projectsGrid");if(!host||!studioDB)return;
 getAllProjects().then(items=>{
  host.innerHTML="";
  items.sort((a,b)=>(b.updatedAt||b.createdAt)-(a.updatedAt||a.createdAt));
  if(!items.length){const empty=document.createElement("div");empty.className="project-empty";empty.textContent=words[lang].projectEmpty;host.append(empty);return;}
  items.forEach(project=>{
   const card=document.createElement("article");card.className="project-card"+(project.id===activeProjectId?" current":"");
   const icon=document.createElement("div");icon.className="project-card-icon";icon.innerHTML=iconMarkup("folder");
   const details=document.createElement("div");details.className="project-details";
   const name=document.createElement("b");name.textContent=project.name;
   const meta=document.createElement("small");meta.textContent=(project.files?.length||0)+" "+words[lang].projectFiles+" · "+words[lang].savedAt+" "+safeDate(project.updatedAt||project.createdAt);
   details.append(name,meta);
   const actions=document.createElement("div");actions.className="project-actions";
   const open=document.createElement("button");open.className="small-btn";open.textContent=words[lang].projectOpen;open.onclick=()=>openProject(project.id);
   const rename=document.createElement("button");rename.className="small-btn";rename.textContent=words[lang].projectRename;rename.onclick=()=>renameProject(project.id);
   const remove=document.createElement("button");remove.className="small-btn danger-btn";remove.textContent=words[lang].projectDelete;remove.onclick=()=>removeProject(project.id);
   actions.append(open,rename,remove);card.append(icon,details,actions);host.append(card);
  });
 }).catch(error=>console.warn("Project list failed",error));
}
async function createProject(){
 if(!studioDB)return;
 const name=prompt(lang==="ar"?"اسم المشروع الجديد:":"New project name:",words[lang].projectUntitled);
 if(name===null)return;
 await saveActiveProject();
 const now=Date.now();
 const project={id:crypto.randomUUID?crypto.randomUUID():String(now)+Math.random(),name:name.trim()||words[lang].projectUntitled,createdAt:now,updatedAt:now,files:[],tracks:[],groups:[],markers:[],regions:[]};
 await putProject(project);await openProject(project.id);
}
async function renameProject(id){
 await saveActiveProject();
 const project=await getProject(id);if(!project)return;
 const name=prompt(words[lang].renamePrompt,project.name);if(name===null||!name.trim())return;
 project.name=name.trim();project.updatedAt=Date.now();await putProject(project);renderProjects();renderLibraryFiles();
}
async function removeProject(id){
 if(!confirm(words[lang].confirmDelete))return;
 await saveActiveProject();
 await deleteProjectRecord(id);
 if(activeProjectId===id){clearWorkspaceFiles();activeProjectId=null;try{localStorage.removeItem("sas-active-project");}catch(error){}}
 renderProjects();renderLibraryFiles();
}
function clearWorkspaceFiles(){
 projectLoading=true;timelineMarkers=[];timelineRegions=[];activeLoopRegionId=null;trackGroups=[];groupBusNodes.forEach(node=>{try{node.disconnect();}catch(error){}});groupBusNodes.clear();renderTimelineMarkers();renderTimelineRegions();stopMulti();player.pause();player.removeAttribute("src");currentFile=null;objectUrl=null;
 [...tracks].forEach(track=>{track.audio.pause();track.audio.src="";});tracks.splice(0,tracks.length);
 files.forEach(item=>{if(item.url)URL.revokeObjectURL(item.url);});files.splice(0,files.length);
 $("#trackName").textContent=words[lang].noTrack;$("#waveCanvas").hidden=true;$("#waveEmpty").hidden=false;
 $("#duration").textContent="00:00";$("#currentTime").textContent="00:00";$("#seekBar").value=0;
 renderFiles();renderTracks();projectLoading=false;
}
async function openProject(id){
 if(id===activeProjectId){navigate("editor");return;}
 await saveActiveProject();
 const project=await getProject(id);if(!project)return;
 clearWorkspaceFiles();projectLoading=true;timelineMarkers=Array.isArray(project.markers)?project.markers.map(m=>({id:String(m.id),time:Math.max(0,Number(m.time)||0),name:String(m.name||"Marker").slice(0,80)})):[];timelineRegions=Array.isArray(project.regions)?project.regions.filter(r=>Number(r.end)>Number(r.start)).map(r=>({id:String(r.id),start:Math.max(0,Number(r.start)||0),end:Math.max(0,Number(r.end)||0),name:String(r.name||"Region").slice(0,80)})):[];activeLoopRegionId=null;trackGroups=Array.isArray(project.groups)?project.groups.map(g=>({id:String(g.id),name:String(g.name||"Group").slice(0,50),volume:Math.max(0,Math.min(1.5,(Number.isFinite(Number(g.volume))?Number(g.volume):1))),muted:!!g.muted,solo:!!g.solo,fx:{low:Math.max(-12,Math.min(12,Number(g.fx?.low)||0)),compression:Math.max(0,Math.min(100,Number(g.fx?.compression)||0)),send:Math.max(0,Math.min(100,Number(g.fx?.send)||0))}})):[];activeProjectId=id;
 try{localStorage.setItem("sas-active-project",id);}catch(error){}
 const restored=[];
 for(const saved of (project.files||[])){
  if(!(saved.blob instanceof Blob))continue;
  const file=new File([saved.blob],saved.name,{type:saved.type||saved.blob.type||"audio/*",lastModified:saved.lastModified||Date.now()});
  const item={file,url:URL.createObjectURL(file),id:saved.id,peaks:null,waveState:"loading"};
  files.push(item);restored.push(item);analyzeWaveform(item);
 }
 const savedTracks=project.tracks?.length?project.tracks:restored.map(item=>({id:item.id,itemId:item.id}));
 savedTracks.forEach(saved=>{const item=restored.find(f=>f.id===(saved.itemId||saved.id));if(item)addTrack(item,saved);});
 history=[];historyIndex=-1;pushHistory();
 renderFiles();renderTracks();renderTrackGroups();renderTimelineMarkers();renderTimelineRegions();if(restored.length)loadFile(restored[0]);
 projectLoading=false;renderProjects();renderLibraryFiles();navigate("editor");
}
function renderLibraryFiles(){
 const host=$("#libraryFilesList"),title=$("#libraryProjectName");if(!host)return;
 if(!activeProjectId){title.textContent=words[lang].noProject;host.innerHTML='<div class="empty-list">'+words[lang].openProject+'</div>';return;}
 getProject(activeProjectId).then(p=>{
  if(!p)return;title.textContent=p.name;host.innerHTML="";
  if(!p.files?.length){host.innerHTML='<div class="empty-list">'+words[lang].emptyFiles+'</div>';return;}
  p.files.forEach(file=>{
   const row=document.createElement("div");row.className="file-row";
   const symbol=document.createElement("span");symbol.className="file-symbol";symbol.innerHTML=iconMarkup("wave");
   const info=document.createElement("div");info.className="file-info";
   const name=document.createElement("b");name.textContent=file.name;
   const size=document.createElement("small");size.textContent=formatBytes(file.size);
   info.append(name,size);const remove=document.createElement("button");remove.innerHTML=iconMarkup("close");remove.title=words[lang].removeFile;
   remove.onclick=()=>{const item=files.find(f=>f.id===file.id);if(item)removeSourceFile(item);};
   row.append(symbol,info,remove);host.append(row);
  });
 }).catch(error=>console.warn("Library render failed",error));
}

/* Phase 13A — browser FFmpeg codec and video demux engine */
let ffmpegEngine=null,ffmpegLoadPromise=null;
async function fetchBlobURL(url,mime){
 let response;
 try{
  if("caches" in window){
   const cache=await caches.open("sas-ffmpeg-assets-v1");
   response=await cache.match(url);
   if(!response){response=await fetch(url);if(!response.ok)throw new Error("Could not download conversion engine asset: "+response.status);await cache.put(url,response.clone());}
  }else{response=await fetch(url);if(!response.ok)throw new Error("Could not download conversion engine asset: "+response.status);}
 }catch(error){if(!response){response=await fetch(url);if(!response.ok)throw error;}}
 return URL.createObjectURL(new Blob([await response.arrayBuffer()],{type:mime}));
}
async function getFFmpeg(){
 if(ffmpegEngine)return ffmpegEngine;
 if(ffmpegLoadPromise)return ffmpegLoadPromise;
 ffmpegLoadPromise=(async()=>{
  const status=$("#libraryExportStatus")||$("#processStatus");
  if(status)status.textContent=words[lang].ffmpegLoading;
  const {FFmpeg}=await import("https://cdn.jsdelivr.net/npm/@ffmpeg/ffmpeg@0.12.15/dist/esm/index.js");
  const base="https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/umd";
  const wrapperBase="https://cdn.jsdelivr.net/npm/@ffmpeg/ffmpeg@0.12.15/dist/esm";
  const coreURL=await fetchBlobURL(base+"/ffmpeg-core.js","text/javascript");
  const wasmURL=await fetchBlobURL(base+"/ffmpeg-core.wasm","application/wasm");
  const classWorkerURL=URL.createObjectURL(new Blob(['import "'+wrapperBase+'/worker.js";'],{type:"text/javascript"}));
  const engine=new FFmpeg();
  engine.on("log",({message})=>{if(status&&message)status.textContent=message.slice(-180);});
  engine.on("progress",({progress})=>{if(status&&Number.isFinite(progress))status.textContent=Math.round(progress*100)+"%";});
  await engine.load({coreURL,wasmURL,classWorkerURL});
  ffmpegEngine=engine;
  if(status)status.textContent=words[lang].ffmpegReady;
  return engine;
 })().catch(error=>{ffmpegLoadPromise=null;throw error;});
 return ffmpegLoadPromise;
}
function safeMediaName(name){return String(name||"audio").normalize("NFKD").replace(/[^a-zA-Z0-9._-]+/g,"_").slice(-90)||"audio";}
async function ffmpegConvertFile(file,format,bitrate){
 const ff=await getFFmpeg(),ext=(file.name.match(/\.([^.]+)$/)||[])[1]?.toLowerCase()||"bin";
 const token=String(Date.now())+"_"+Math.random().toString(36).slice(2),input="in_"+token+"."+safeMediaName(ext),output="out_"+token+"."+format;
 await ff.writeFile(input,new Uint8Array(await file.arrayBuffer()));
 let args=["-i",input,"-vn","-map","0:a:0","-map_metadata","0"];
 if(format==="mp3")args.push("-c:a","libmp3lame","-b:a",bitrate+"k",output);
 else if(format==="flac")args.push("-c:a","flac","-compression_level","5",output);
 else if(format==="aac")args.push("-c:a","aac","-b:a",bitrate+"k","-f","ipod",output);
 else if(format==="wav")args.push("-c:a","pcm_s16le",output);
 else throw new Error("Unsupported output format");
 const code=await ff.exec(args);if(code!==0)throw new Error("FFmpeg conversion returned "+code);
 const data=await ff.readFile(output),mime={mp3:"audio/mpeg",flac:"audio/flac",aac:"audio/mp4",wav:"audio/wav"}[format];
 const blob=new Blob([data],{type:mime});
 await ff.deleteFile(input).catch(()=>{});await ff.deleteFile(output).catch(()=>{});
 return blob;
}
async function exportSelectedAudio(){
 const ids=selectedLibraryIds();if(!ids.length){alert(words[lang].selectFilesFirst);return;}
 const format=$("#exportAudioFormat")?.value||"mp3",bitrate=$("#exportAudioBitrate")?.value||"192",status=$("#libraryExportStatus");
 if(status)status.textContent=words[lang].codecWorking;
 try{
  for(let i=0;i<ids.length;i++){
   const item=files.find(f=>f.id===ids[i]);if(!item)continue;
   let blob;
   if(format==="wav"){const decoded=await decodeItem(item);blob=encodeWav(decoded);}
   else blob=await ffmpegConvertFile(item.file,format,bitrate);
   const base=item.file.name.replace(/\.[^.]+$/,"");
   downloadBlob(blob,base+"."+({aac:"m4a"}[format]||format));
  }
  if(status)status.textContent=words[lang].codecDone;
 }catch(error){console.error("Codec export failed",error);if(status)status.textContent=words[lang].codecFailed+" "+(error.message||String(error));}
}
async function createFFmpegAudioEffect(mode){
 const track=selectedTrack();if(!track){setProcessStatus(lang==="ar"?"حدد مقطعاً صوتياً أولاً.":"Select an audio clip first.");return;}
 const item=track.item,status=$("#processStatus");if(status)status.textContent=words[lang].repairWorking;
 try{
  const ff=await getFFmpeg(),token=String(Date.now())+"_"+Math.random().toString(36).slice(2);
  const ext=(item.file.name.match(/\.([^.]+)$/)||[])[1]?.toLowerCase()||"audio",input="fxin_"+token+"."+safeMediaName(ext),output="fxout_"+token+".wav";
  await ff.writeFile(input,new Uint8Array(await item.file.arrayBuffer()));
  let filter,suffix;
  if(mode==="pitch"){
   const semitones=Number($("#pitchShiftInput")?.value)||0;
   if(!Number.isFinite(semitones)||semitones===0||semitones < -12||semitones>12)throw new Error(lang==="ar"?"اختر قيمة من -12 إلى +12 نصف نغمة، ولا تتركها صفراً.":"Choose a non-zero value from -12 to +12 semitones.");
   const source=await decodeItem(item),factor=Math.pow(2,semitones/12),newRate=Math.round(source.sampleRate*factor);
   filter="asetrate="+newRate+",atempo="+(1/factor).toFixed(8)+",aresample="+source.sampleRate;suffix="pitch-"+(semitones>0?"+":"")+semitones;
  }else if(mode==="denoise"){filter="afftdn=nr=18:nf=-25:tn=1";suffix="denoised";}
  else if(mode==="declick"){filter="adeclick=w=55:o=75";suffix="declicked";}
  else throw new Error("Unknown audio restoration operation");
  const code=await ff.exec(["-i",input,"-map","0:a:0","-af",filter,"-c:a","pcm_s16le",output]);
  if(code!==0)throw new Error("Audio filter returned "+code);
  const data=await ff.readFile(output),blob=new Blob([data],{type:"audio/wav"});
  const file=new File([blob],item.file.name.replace(/\.[^.]+$/,"")+"-"+suffix+".wav",{type:"audio/wav",lastModified:Date.now()});
  await ff.deleteFile(input).catch(()=>{});await ff.deleteFile(output).catch(()=>{});
  await addFile(file);
  if(status)status.textContent=lang==="ar"?"اكتملت المعالجة وأُضيفت نسخة WAV جديدة؛ بقي الأصل دون تغيير.":"Processing complete. A new WAV copy was added; the original is unchanged.";
 }catch(error){console.error("FFmpeg audio effect failed",error);if(status)status.textContent=(lang==="ar"?"تعذرت المعالجة: ":"Processing failed: ")+(error.message||String(error));}
}
async function extractAudioFromVideo(file){
 const status=$("#videoExtractStatus")||$("#libraryExportStatus");
 try{
  if(status)status.textContent=words[lang].videoWorking;
  const blob=await ffmpegConvertFile(file,"wav","192");
  const name=file.name.replace(/\.[^.]+$/,"")+".extracted.wav";
  const audioFile=new File([blob],name,{type:"audio/wav",lastModified:Date.now()});
  await addFile(audioFile);
  if(status)status.textContent=words[lang].videoDone;
 }catch(error){console.error("Video audio extraction failed",error);if(status)status.textContent=words[lang].codecFailed+" "+(error.message||String(error));}
}

/* Phase 11 — library management and real local exports */
function downloadBlob(blob,name){
 if(!blob)return;const url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=name||"audio";document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),2200);
}
function selectedLibraryIds(){return $$(".library-file-check:checked").map(el=>el.value);}
function updateLibrarySelection(){
 const ids=selectedLibraryIds(),all=$$(".library-file-check"),count=$("#librarySelectedCount"),selectAll=$("#librarySelectAll");
 if(count)count.textContent=ids.length+" "+words[lang].librarySelected;
 if(selectAll){selectAll.checked=all.length>0&&all.every(el=>el.checked);selectAll.indeterminate=ids.length>0&&ids.length<all.length;}
}
function renderLibraryFiles(){
 const host=$("#libraryFilesList"),title=$("#libraryProjectName");if(!host)return;
 if(!activeProjectId){title.textContent=words[lang].noProject;host.innerHTML='<div class="empty-list">'+words[lang].openProject+'</div>';updateLibrarySelection();return;}
 getProject(activeProjectId).then(p=>{
  if(!p)return;title.textContent=p.name;host.innerHTML="";
  const query=($("#librarySearch")?.value||"").trim().toLocaleLowerCase(),sort=$("#librarySort")?.value||"name";
  const list=[...(p.files||[])].filter(f=>f.name.toLocaleLowerCase().includes(query));
  list.sort((a,b)=>sort==="size"?(b.size||0)-(a.size||0):sort==="newest"?(b.lastModified||0)-(a.lastModified||0):a.name.localeCompare(b.name,lang==="ar"?"ar":"en"));
  if(!list.length){host.innerHTML='<div class="empty-list">'+(p.files?.length?words[lang].libraryNoMatches:words[lang].emptyFiles)+'</div>';updateLibrarySelection();return;}
  list.forEach(file=>{
   const row=document.createElement("div");row.className="file-row library-file-row";
   const check=document.createElement("input");check.type="checkbox";check.className="library-file-check";check.value=file.id;check.setAttribute("aria-label",file.name);check.addEventListener("change",updateLibrarySelection);
   const symbol=document.createElement("span");symbol.className="file-symbol";symbol.innerHTML=iconMarkup("wave");
   const info=document.createElement("div");info.className="file-info";const name=document.createElement("b");name.textContent=file.name;const size=document.createElement("small");size.textContent=formatBytes(file.size);info.append(name,size);
   const dl=document.createElement("button");dl.className="small-btn";dl.innerHTML=iconMarkup("download");dl.title=words[lang].downloadOriginals;dl.onclick=()=>downloadBlob(file.blob,file.name);
   row.append(check,symbol,info,dl);host.append(row);
  });updateLibrarySelection();
 }).catch(error=>console.warn("Library render failed",error));
}
$("#librarySearch")?.addEventListener("input",renderLibraryFiles);
$("#librarySort")?.addEventListener("change",renderLibraryFiles);
$("#librarySelectAll")?.addEventListener("change",e=>{$$(".library-file-check").forEach(el=>el.checked=e.target.checked);updateLibrarySelection();});
$("#downloadOriginalsBtn")?.addEventListener("click",()=>{
 const ids=selectedLibraryIds();if(!ids.length){alert(words[lang].selectFilesFirst);return;}
 ids.forEach((id,i)=>{const item=files.find(f=>f.id===id);if(item)setTimeout(()=>downloadBlob(item.file,item.file.name),i*300);});
});
$("#deleteSelectedFilesBtn")?.addEventListener("click",async()=>{
 const ids=selectedLibraryIds();if(!ids.length){alert(words[lang].selectFilesFirst);return;}if(!confirm(words[lang].deleteConfirm))return;
 for(const id of ids){const item=files.find(f=>f.id===id);if(item)await removeSourceFile(item);}renderLibraryFiles();
});
$("#exportAudioBtn")?.addEventListener("click",exportSelectedAudio);
$("#videoExtractInput")?.addEventListener("change",e=>{const file=e.target.files?.[0];e.target.value="";if(file)extractAudioFromVideo(file);});
function blobToDataUrl(blob){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(blob);});}
function dataUrlToBlob(dataUrl){const parts=dataUrl.split(",");if(parts.length!==2)throw new Error("Invalid audio data");const mime=(parts[0].match(/data:([^;]+)/)||[])[1]||"application/octet-stream",binary=atob(parts[1]),bytes=new Uint8Array(binary.length);for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);return new Blob([bytes],{type:mime});}
$("#exportProjectBackupBtn")?.addEventListener("click",async()=>{
 const status=$("#libraryExportStatus");if(!activeProjectId){status.textContent=words[lang].noProjectBackup;return;}status.textContent=words[lang].backupWorking;
 try{
  const p=await getProject(activeProjectId);if(!p)throw new Error("Project not found");
  const total=(p.files||[]).reduce((n,f)=>n+(f.size||f.blob?.size||0),0);if(total>80*1024*1024){status.textContent=words[lang].backupTooLarge;return;}
  const backup={format:"SMART-AUDIO-STUDIO-PROJECT",version:1,exportedAt:new Date().toISOString(),project:{id:p.id,name:p.name,createdAt:p.createdAt,updatedAt:p.updatedAt,tracks:p.tracks||[],files:[]}};
  for(const f of p.files||[])backup.project.files.push({id:f.id,name:f.name,type:f.type,size:f.size,lastModified:f.lastModified,data:await blobToDataUrl(f.blob)});
  downloadBlob(new Blob([JSON.stringify(backup)],{type:"application/json"}),(p.name||"smart-audio-project").replace(/[^\p{L}\p{N}_-]+/gu,"-")+".sas-project.json");status.textContent=words[lang].backupDone;
 }catch(error){console.error(error);status.textContent=error.message||"Backup export failed";}
});
$("#importProjectBackupInput")?.addEventListener("change",async e=>{
 const input=e.target,file=input.files?.[0];input.value="";if(!file)return;const status=$("#libraryExportStatus");status.textContent=words[lang].backupWorking;
 try{
  if(file.size>115*1024*1024)throw new Error(words[lang].backupTooLarge);
  const backup=JSON.parse(await file.text());if(backup.format!=="SMART-AUDIO-STUDIO-PROJECT"||backup.version!==1||!backup.project||!Array.isArray(backup.project.files))throw new Error(words[lang].backupInvalid);
  const p=backup.project,now=Date.now(),id=crypto.randomUUID?.()||String(now)+Math.random();
  const restored={id,name:String(p.name||words[lang].projectUntitled),createdAt:p.createdAt||now,updatedAt:now,tracks:Array.isArray(p.tracks)?p.tracks:[],files:p.files.map(f=>{const blob=dataUrlToBlob(f.data);return{id:String(f.id||crypto.randomUUID?.()||Math.random()),name:String(f.name||"audio"),type:f.type||blob.type,size:blob.size,lastModified:f.lastModified||now,blob};})};
  await saveActiveProject();await putProject(restored);await openProject(id);status.textContent=words[lang].backupImported;
 }catch(error){console.error(error);status.textContent=error.message||words[lang].backupInvalid;}
});

$("#createProjectBtn")?.addEventListener("click",createProject);
$("#settingsLangBtn")?.addEventListener("click",()=>setLanguage(lang==="ar"?"en":"ar"));
$("#settingsThemeBtn")?.addEventListener("click",()=>$("#themeBtn").click());
window.addEventListener("pagehide",()=>{saveActiveProject();});
(async()=>{
 try{
  await openStudioDB();
  $("#storageState").textContent=lang==="ar"?"التخزين المحلي يعمل":"Local storage ready";
  renderProjects();
  const last=localStorage.getItem("sas-active-project");
  if(last&&await getProject(last)){await openProject(last);}
  else renderLibraryFiles();
 }catch(error){
  console.error("Local project database unavailable",error);
  if($("#storageState"))$("#storageState").textContent=words[lang].dbUnavailable;
  renderProjects();
 }
})();


/* Phase 7 — local dual-deck DJ mixer */
(()=>{
 const deckState={A:null,B:null},deckNodes={A:null,B:null};
 let djContext=null,masterGain=null,recordDestination=null,mediaRecorder=null,recordChunks=[];
 const byId=id=>document.getElementById(id);
 const getAudioContext=()=>window.AudioContext||window.webkitAudioContext;
 function ensureDJAudio(){
  if(djContext)return djContext;
  const AudioContextClass=getAudioContext();if(!AudioContextClass)throw new Error("Web Audio is not supported");
  djContext=new AudioContextClass();masterGain=djContext.createGain();masterGain.connect(djContext.destination);
  recordDestination=djContext.createMediaStreamDestination();masterGain.connect(recordDestination);
  return djContext;
 }
 function formatDJTime(value){if(!Number.isFinite(value))return "00:00";const n=Math.max(0,Math.floor(value));return String(Math.floor(n/60)).padStart(2,"0")+":"+String(n%60).padStart(2,"0");}
 function updateDeckLibrary(){
  ["A","B"].forEach(key=>{const select=byId("djLibrary"+key);if(!select)return;const chosen=select.value;select.innerHTML='<option value="">'+(lang==="ar"?"— اختر من المكتبة —":"— Choose from library —")+'</option>';files.forEach(item=>{const option=document.createElement("option");option.value=item.id;option.textContent=item.file.name;select.append(option);});if([...select.options].some(o=>o.value===chosen))select.value=chosen;});
 }
 function connectDeck(key){
  const state=deckState[key];if(!state||state.source)return;
  const ctx=ensureDJAudio(),audio=state.audio;
  state.source=ctx.createMediaElementSource(audio);state.input=ctx.createGain();state.low=ctx.createBiquadFilter();state.high=ctx.createBiquadFilter();state.echo=ctx.createDelay(1.5);state.echoGain=ctx.createGain();state.dry=ctx.createGain();state.volume=ctx.createGain();state.pan=ctx.createStereoPanner?ctx.createStereoPanner():null;
  state.low.type="lowpass";state.low.frequency.value=20000;state.high.type="highpass";state.high.frequency.value=20;state.echo.delayTime.value=.28;state.echoGain.gain.value=0;
  state.source.connect(state.input);state.input.connect(state.high);state.high.connect(state.low);state.low.connect(state.dry);state.dry.connect(state.volume);
  state.low.connect(state.echo);state.echo.connect(state.echoGain);state.echoGain.connect(state.volume);
  if(state.pan){state.volume.connect(state.pan);state.pan.connect(masterGain);}else state.volume.connect(masterGain);
  state.volume.gain.value=Number(byId("djVolume"+key).value);
  deckNodes[key]=state;updateCrossfader();
  state.source.onended=()=>{byId("djPlay"+key).innerHTML=iconMarkup("play");byId("djState"+key).textContent="ENDED";};
 }
 function setDeckFile(key,file){
  if(!file||!file.type.startsWith("audio/"))return;
  const old=deckState[key];if(old){old.audio.pause();if(old.url)URL.revokeObjectURL(old.url);}
  const audio=new Audio();audio.preload="metadata";audio.crossOrigin="anonymous";
  const url=URL.createObjectURL(file);audio.src=url;
  const state={audio,url,file,source:null};deckState[key]=state;
  audio.addEventListener("loadedmetadata",()=>{byId("djDuration"+key).textContent=formatDJTime(audio.duration);});
  audio.addEventListener("timeupdate",()=>{byId("djTime"+key).textContent=formatDJTime(audio.currentTime);byId("djSeek"+key).value=audio.duration?Math.round(audio.currentTime/audio.duration*1000):0;});
  audio.addEventListener("play",()=>{byId("djPlay"+key).innerHTML=iconMarkup("pause");byId("djState"+key).textContent="PLAYING";});
  audio.addEventListener("pause",()=>{byId("djPlay"+key).innerHTML=iconMarkup("play");if(audio.ended)byId("djState"+key).textContent="ENDED";else byId("djState"+key).textContent="PAUSED";});
  byId("djName"+key).textContent=file.name;byId("djTime"+key).textContent="00:00";byId("djDuration"+key).textContent="--:--";byId("djSeek"+key).value=0;
  try{connectDeck(key);}catch(error){console.warn("DJ audio graph will initialize on first play",error);}
 }
 async function playDeck(key){
  const state=deckState[key];if(!state){alert(lang==="ar"?"حمّل ملفاً صوتياً لهذا المشغل أولاً.":"Load an audio file into this deck first.");return;}
  try{ensureDJAudio();if(djContext.state==="suspended")await djContext.resume();connectDeck(key);await state.audio.play();}
  catch(error){console.error(error);alert(lang==="ar"?"تعذّر تشغيل هذا الملف في المتصفح.":"The browser could not play this file.");}
 }
 function updateCrossfader(){
  const value=Number(byId("djCrossfader").value),a=Math.cos(value/100*Math.PI/2),b=Math.sin(value/100*Math.PI/2);
  if(deckNodes.A)deckNodes.A.volume.gain.setTargetAtTime(Number(byId("djVolumeA").value)*a,djContext.currentTime,.015);
  if(deckNodes.B)deckNodes.B.volume.gain.setTargetAtTime(Number(byId("djVolumeB").value)*b,djContext.currentTime,.015);
  byId("crossValue").textContent=Math.round(a*a*100)+" / "+Math.round(b*b*100);
 }
 function applyDeckControls(key){
  const state=deckState[key];if(!state||!state.source)return;
  const now=djContext.currentTime;
  state.low.frequency.setTargetAtTime(Number(byId("djLow"+key).value),now,.02);
  state.high.frequency.setTargetAtTime(Number(byId("djHigh"+key).value),now,.02);
  state.echoGain.gain.setTargetAtTime(Number(byId("djEcho"+key).value)/100,now,.02);
  updateCrossfader();
 }
 function syncDeck(key){
  const state=deckState[key];if(!state)return;
  const trackBpm=Number(byId("djBpm"+key).value),master=Number(byId("djMasterBpm").value);
  if(trackBpm>=40&&trackBpm<=240){state.audio.playbackRate=Math.max(.5,Math.min(2,master/trackBpm));state.audio.preservesPitch=false;}
 }
 function refreshDeckNodes(){["A","B"].forEach(key=>{if(deckState[key]){try{connectDeck(key);deckNodes[key]=deckState[key];applyDeckControls(key);}catch(error){console.warn(error);}}});}
 ["A","B"].forEach(key=>{
  byId("djFile"+key).addEventListener("change",event=>{const file=event.target.files[0];if(file)setDeckFile(key,file);event.target.value="";});
  byId("djLibrary"+key).addEventListener("change",event=>{const item=files.find(f=>f.id===event.target.value);if(item)setDeckFile(key,item.file);});
  byId("djPlay"+key).addEventListener("click",()=>{const state=deckState[key];if(state&&!state.audio.paused)state.audio.pause();else playDeck(key);});
  byId("djCue"+key).addEventListener("click",()=>{const state=deckState[key];if(state){state.audio.pause();state.audio.currentTime=0;}});
  byId("djSeek"+key).addEventListener("input",event=>{const state=deckState[key];if(state&&Number.isFinite(state.audio.duration))state.audio.currentTime=Number(event.target.value)/1000*state.audio.duration;});
  ["djVolume","djLow","djHigh","djEcho"].forEach(prefix=>byId(prefix+key).addEventListener("input",()=>{if(prefix==="djVolume"&&deckState[key]?.volume){deckState[key].volume.gain.setTargetAtTime(Number(byId(prefix+key).value),djContext.currentTime,.015);updateCrossfader();}else applyDeckControls(key);}));
  byId("djBpm"+key).addEventListener("change",()=>syncDeck(key));
 });
 byId("djCrossfader").addEventListener("input",updateCrossfader);
 byId("djMasterBpm").addEventListener("input",()=>{byId("djMasterBpmValue").textContent=byId("djMasterBpm").value;});
 byId("djSyncAll").addEventListener("click",()=>{["A","B"].forEach(syncDeck);});
 byId("djRecordBtn").addEventListener("click",async()=>{
  try{
   ensureDJAudio();if(djContext.state==="suspended")await djContext.resume();
   if(!window.MediaRecorder||!recordDestination.stream.getAudioTracks().length)throw new Error("Recording unsupported");
   recordChunks=[];const mime=["audio/webm;codecs=opus","audio/webm","audio/ogg;codecs=opus"].find(type=>MediaRecorder.isTypeSupported(type));
   mediaRecorder=new MediaRecorder(recordDestination.stream,mime?{mimeType:mime}:undefined);
   mediaRecorder.ondataavailable=event=>{if(event.data.size)recordChunks.push(event.data);};
   mediaRecorder.onstop=()=>{const blob=new Blob(recordChunks,{type:mediaRecorder.mimeType||"audio/webm"});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download="smart-audio-dj-mix."+(blob.type.includes("ogg")?"ogg":"webm");a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);byId("djRecordStatus").textContent=lang==="ar"?"تم تجهيز التسجيل للتنزيل":"Recording ready to download";};
   mediaRecorder.start(250);byId("djRecordBtn").disabled=true;byId("djStopRecordBtn").disabled=false;byId("djRecordStatus").textContent=lang==="ar"?"جارٍ تسجيل المزيج…":"Recording the mix…";
  }catch(error){console.error(error);byId("djRecordStatus").textContent=lang==="ar"?"التسجيل غير مدعوم في هذا المتصفح":"Recording is not supported by this browser";}
 });
 byId("djStopRecordBtn").addEventListener("click",()=>{if(mediaRecorder&&mediaRecorder.state!=="inactive"){mediaRecorder.stop();byId("djRecordBtn").disabled=false;byId("djStopRecordBtn").disabled=true;}});
 const originalRenderFiles=window.renderFiles;
 const libraryObserver=new MutationObserver(updateDeckLibrary);
 const fileHost=byId("fileList");if(fileHost)libraryObserver.observe(fileHost,{childList:true,subtree:true});
 updateDeckLibrary();byId("djMasterBpmValue").textContent=byId("djMasterBpm").value;
})();


/* Phase 8 — Voice & Podcast local recorder */
(()=>{
 const $v=id=>document.getElementById(id);
 let stream=null,ctx=null,source=null,highpass=null,compressor=null,recordGain=null,monitorGain=null,recordDestination=null,analyser=null,recorder=null,chunks=[],meterFrame=0,clockTimer=0,startedAt=0,elapsedBeforePause=0,recording=false,paused=false;
 let savedTakes=[];
 const supported=()=>!!(navigator.mediaDevices&&navigator.mediaDevices.getUserMedia&&window.MediaRecorder);
 const setStatus=(key,fallback)=>{$v("voiceStatus").textContent=words[lang][key]||fallback;};
 const fmt=s=>{s=Math.max(0,Math.floor(s));return String(Math.floor(s/60)).padStart(2,"0")+":"+String(s%60).padStart(2,"0");};
 function refreshTakes(){
  const host=$v("voiceTakeList");if(!host)return;
  const audioFiles=files.filter(item=>item.file.type.startsWith("audio/")&&(/voice|record|podcast|take/i.test(item.file.name)));
  $v("voiceTakeCount").textContent=audioFiles.length;
  host.innerHTML="";
  if(!audioFiles.length){const empty=document.createElement("div");empty.className="empty-list";empty.textContent=words[lang].noTakes;host.append(empty);return;}
  audioFiles.slice().reverse().forEach(item=>{const row=document.createElement("div");row.className="voice-take-row";const name=document.createElement("span");name.textContent=item.file.name;const play=document.createElement("button");play.className="small-btn";play.innerHTML=iconMarkup("play")+" "+(lang==="ar"?"استماع":"Listen");play.onclick=()=>loadFile(item);row.append(name,play);host.append(row);});
 }
 function updateFilter(){
  if(!ctx)return;
  const now=ctx.currentTime,cut=Number($v("voiceHighpass").value),amount=Number($v("voiceCompression").value);
  highpass.frequency.setTargetAtTime(cut,now,.03);
  compressor.threshold.setTargetAtTime(-12-amount*.42,now,.03);
  compressor.ratio.setTargetAtTime(1+amount*.14,now,.03);
  $v("voiceHighpassValue").textContent=cut+" Hz";$v("voiceCompressionValue").textContent=amount+"%";
 }
 function stopMeter(){if(meterFrame)cancelAnimationFrame(meterFrame);meterFrame=0;$v("voiceMeterBar").style.width="0%";$v("voiceMeterValue").textContent="0%";}
 function drawMeter(){
  if(!analyser)return;
  const data=new Uint8Array(analyser.fftSize);analyser.getByteTimeDomainData(data);let sum=0;
  for(const n of data){const v=(n-128)/128;sum+=v*v;}
  const rms=Math.sqrt(sum/data.length),pct=Math.min(100,Math.round(rms*240));
  $v("voiceMeterBar").style.width=pct+"%";$v("voiceMeterValue").textContent=pct+"%";
  meterFrame=requestAnimationFrame(drawMeter);
 }
 async function enumerateMics(){
  const select=$v("voiceDevice"),previous=select.value;
  if(!navigator.mediaDevices?.enumerateDevices)return;
  try{const devices=await navigator.mediaDevices.enumerateDevices();select.innerHTML='<option value="">'+words[lang].defaultMic+'</option>';devices.filter(d=>d.kind==="audioinput").forEach((device,i)=>{const option=document.createElement("option");option.value=device.deviceId;option.textContent=device.label||((lang==="ar"?"ميكروفون ":"Microphone ")+(i+1));select.append(option);});if([...select.options].some(o=>o.value===previous))select.value=previous;}catch(error){console.warn("Microphone enumeration unavailable",error);}
 }
 async function releaseMic(){
  stopMeter();if(stream)stream.getTracks().forEach(track=>track.stop());stream=null;
  if(ctx&&ctx.state!=="closed")await ctx.close().catch(()=>{});
  ctx=null;source=highpass=compressor=recordGain=monitorGain=recordDestination=analyser=null;
  $v("micStatus").classList.remove("is-live");
  $v("micStatus").querySelector("span").textContent=words[lang].micIdle;
 }
 async function startRecording(){
  if(!supported()){setStatus("voiceCaveat",lang==="ar"?"الميكروفون غير مدعوم أو يلزم فتح التطبيق عبر HTTPS.":"Microphone unavailable or HTTPS is required.");return;}
  try{
   await ensureActiveProject();
   const deviceId=$v("voiceDevice").value;
   const noise=$v("voiceNoiseSuppression").checked;
   stream=await navigator.mediaDevices.getUserMedia({audio:{deviceId:deviceId?{exact:deviceId}:undefined,echoCancellation:true,noiseSuppression:noise,autoGainControl:true,channelCount:1}});
   const AC=window.AudioContext||window.webkitAudioContext;ctx=new AC();if(ctx.state==="suspended")await ctx.resume();
   source=ctx.createMediaStreamSource(stream);highpass=ctx.createBiquadFilter();highpass.type="highpass";highpass.frequency.value=Number($v("voiceHighpass").value);
   compressor=ctx.createDynamicsCompressor();recordGain=ctx.createGain();monitorGain=ctx.createGain();recordDestination=ctx.createMediaStreamDestination();analyser=ctx.createAnalyser();analyser.fftSize=1024;
   source.connect(highpass);highpass.connect(compressor);compressor.connect(recordGain);recordGain.connect(recordDestination);recordGain.connect(monitorGain);monitorGain.connect(ctx.destination);recordGain.connect(analyser);
   monitorGain.gain.value=$v("voiceMonitor").checked?.65:0;updateFilter();
   const mime=["audio/webm;codecs=opus","audio/webm","audio/ogg;codecs=opus"].find(type=>MediaRecorder.isTypeSupported(type));
   recorder=new MediaRecorder(recordDestination.stream,mime?{mimeType:mime}:undefined);chunks=[];
   recorder.ondataavailable=event=>{if(event.data.size)chunks.push(event.data);};
   recorder.onerror=event=>{console.error("Voice recorder error",event.error);setStatus("voiceCaveat",lang==="ar"?"حدث خطأ أثناء التسجيل.":"Recording error.");};
   recorder.onstop=async()=>{
    const blob=new Blob(chunks,{type:recorder.mimeType||"audio/webm"});
    if(blob.size){
     const ext=blob.type.includes("ogg")?"ogg":"webm",stamp=new Date().toISOString().replace(/[:.]/g,"-");
     const file=new File([blob],"voice-recording-"+stamp+"."+ext,{type:blob.type||"audio/webm"});
     try{await addFile(file);savedTakes.push(file.name);setStatus("voiceHint",lang==="ar"?"تم حفظ التسجيل في المشروع وإضافته إلى مسار جديد.":"Recording saved to the project and added as a new track.");refreshTakes();}
     catch(error){console.error(error);setStatus("voiceCaveat",lang==="ar"?"تعذر حفظ التسجيل في المشروع.":"Could not save recording to project.");}
    }
    await releaseMic();recording=false;paused=false;elapsedBeforePause=0;clearInterval(clockTimer);$v("voiceRecordBtn").disabled=false;$v("voicePauseBtn").disabled=true;$v("voiceStopBtn").disabled=true;$v("voicePauseBtn").textContent=words[lang].pauseRecording;$v("voiceClock").textContent="00:00";
   };
   recorder.start(300);recording=true;paused=false;startedAt=Date.now();elapsedBeforePause=0;
   $v("micStatus").classList.add("is-live");$v("micStatus").querySelector("span").textContent=lang==="ar"?"الميكروفون يعمل":"Microphone active";
   $v("voiceRecordBtn").disabled=true;$v("voicePauseBtn").disabled=false;$v("voiceStopBtn").disabled=false;setStatus("voiceHint","");
   drawMeter();clearInterval(clockTimer);clockTimer=setInterval(()=>{const elapsed=elapsedBeforePause+(paused?0:(Date.now()-startedAt)/1000);$v("voiceClock").textContent=fmt(elapsed);},250);
   await enumerateMics();
  }catch(error){
   console.error("Microphone start failed",error);await releaseMic();recording=false;
   const msg=error.name==="NotAllowedError"?(lang==="ar"?"لم تسمح بالوصول إلى الميكروفون. امنح التطبيق الإذن من إعدادات المتصفح.":"Microphone permission was denied."):(error.name==="NotFoundError"?(lang==="ar"?"لم يتم العثور على ميكروفون.":"No microphone was found."):(lang==="ar"?"تعذر بدء التسجيل. تحقق من صلاحية الميكروفون والاتصال الآمن.":"Could not start recording. Check microphone permission and secure connection."));
   $v("voiceStatus").textContent=msg;
  }
 }
 function pauseResume(){
  if(!recorder||!recording)return;
  if(!paused&&recorder.state==="recording"){recorder.pause();elapsedBeforePause+=(Date.now()-startedAt)/1000;paused=true;$v("voicePauseBtn").textContent=words[lang].resumeRecording;setStatus("voiceHint",lang==="ar"?"التسجيل متوقف مؤقتاً.":"Recording paused.");}
  else if(paused&&recorder.state==="paused"){recorder.resume();startedAt=Date.now();paused=false;$v("voicePauseBtn").textContent=words[lang].pauseRecording;setStatus("voiceHint",lang==="ar"?"تمت متابعة التسجيل.":"Recording resumed.");}
 }
 function stopRecording(){if(recorder&&recording&&recorder.state!=="inactive"){recorder.stop();$v("voiceStopBtn").disabled=true;$v("voicePauseBtn").disabled=true;}}
 $v("voiceRecordBtn").addEventListener("click",startRecording);
 $v("voicePauseBtn").addEventListener("click",pauseResume);
 $v("voiceStopBtn").addEventListener("click",stopRecording);
 $v("voiceHighpass").addEventListener("input",updateFilter);$v("voiceCompression").addEventListener("input",updateFilter);
 $v("voiceMonitor").addEventListener("change",()=>{if(monitorGain&&ctx)monitorGain.gain.setTargetAtTime($v("voiceMonitor").checked?.65:0,ctx.currentTime,.03);});
 $v("voiceDevice").addEventListener("change",()=>{if(recording&&!paused){setStatus("voiceHint",lang==="ar"?"غيّر مصدر الميكروفون بعد إنهاء التسجيل الحالي.":"Finish the current recording before changing microphones.");}});
 $v("voiceNoiseSuppression").addEventListener("change",()=>{if(recording)setStatus("voiceHint",lang==="ar"?"يسري تغيير تقليل الضوضاء على التسجيل التالي.":"Noise suppression changes apply to the next recording.");});
 $v("voiceOpenEditor").addEventListener("click",()=>navigate("editor"));
 const oldSetLanguage=setLanguage;
 setLanguage=function(next){oldSetLanguage(next);$v("voiceHighpassValue").textContent=$v("voiceHighpass").value+" Hz";$v("voiceCompressionValue").textContent=$v("voiceCompression").value+"%";if(!recording)$v("micStatus").querySelector("span").textContent=words[lang].micIdle;$v("voicePauseBtn").textContent=paused?words[lang].resumeRecording:words[lang].pauseRecording;refreshTakes();};
 const observer=new MutationObserver(refreshTakes);observer.observe($v("fileList"),{childList:true,subtree:true});
 updateFilter();refreshTakes();enumerateMics();
 window.addEventListener("pagehide",()=>{if(recorder&&recorder.state!=="inactive")recorder.stop();if(stream)stream.getTracks().forEach(t=>t.stop());});
})();

/* Phase 9 local audio processing and browser speech */
(()=>{
 const ai=id=>document.getElementById(id),status=m=>ai("aiProcessStatus").textContent=m;
 const selected=()=>files.find(x=>x.id===ai("aiSourceSelect").value);
 function refresh(){
  const s=ai("aiSourceSelect"),old=s.value;
  s.innerHTML='<option value="">'+(lang==="ar"?"— اختر ملفاً من المشروع —":"— Select project file —")+'</option>';
  files.forEach(x=>{const o=document.createElement("option");o.value=x.id;o.textContent=x.file.name;s.append(o);});
  if(files.some(x=>x.id===old))s.value=old;else if(currentFile)s.value=currentFile.id;
 }
 async function stem(mode){
  const item=selected();if(!item){status(lang==="ar"?"اختر ملفاً صوتياً أولاً.":"Choose an audio file first.");return;}
  if(item.file.size>100*1024*1024){status(lang==="ar"?"الملف أكبر من 100MB.":"File exceeds 100MB.");return;}
  const buttons=[...document.querySelectorAll("[data-stem]")];buttons.forEach(b=>b.disabled=true);
  status(lang==="ar"?"جارٍ معالجة الصوت…":"Processing audio…");
  try{
   const AC=window.AudioContext||window.webkitAudioContext;if(!AC)throw Error("Web Audio unavailable");
   const dc=new AC();let src;try{src=await dc.decodeAudioData(await item.file.arrayBuffer());}finally{await dc.close().catch(()=>{});}
   const n=src.numberOfChannels,len=src.length,rate=src.sampleRate;let channels=[];
   if(["center","karaoke","side"].includes(mode)){
    if(n<2)throw Error(lang==="ar"?"هذه الأداة تحتاج ملف Stereo.":"This tool requires stereo audio.");
    const l=src.getChannelData(0),r=src.getChannelData(1),a=new Float32Array(len),b=new Float32Array(len);
    for(let i=0;i<len;i++){const mid=(l[i]+r[i])*.5,side=(l[i]-r[i])*.5;if(mode==="center"){a[i]=mid;b[i]=mid;}else if(mode==="karaoke"){a[i]=l[i]-mid;b[i]=r[i]-mid;}else{a[i]=side;b[i]=-side;}}
    channels=[a,b];
   }else{
    const Offline=window.OfflineAudioContext||window.webkitOfflineAudioContext;if(!Offline)throw Error("OfflineAudioContext unavailable");
    const off=new Offline(n,len,rate),buf=off.createBuffer(n,len,rate);
    for(let c=0;c<n;c++)buf.copyToChannel(src.getChannelData(c),c);
    const node=off.createBufferSource(),filter=off.createBiquadFilter();node.buffer=buf;
    if(mode==="bass"){filter.type="lowpass";filter.frequency.value=250;}
    if(mode==="mid"){filter.type="bandpass";filter.frequency.value=1200;filter.Q.value=.65;}
    if(mode==="high"){filter.type="highpass";filter.frequency.value=3500;}
    node.connect(filter);filter.connect(off.destination);node.start();
    const rendered=await off.startRendering();channels=Array.from({length:n},(_,c)=>new Float32Array(rendered.getChannelData(c)));
   }
   const outCtx=new AC();let out;try{out=outCtx.createBuffer(channels.length,len,rate);channels.forEach((c,i)=>out.copyToChannel(c,i));}finally{await outCtx.close().catch(()=>{});}
   const suffix={center:"center",karaoke:"center-reduced",side:"stereo-sides",bass:"bass",mid:"mid",high:"high"}[mode];
   const name=item.file.name.replace(/\.[^.]+$/,"")+"-"+suffix+".wav";
   await addFile(new File([encodeWav(out)],name,{type:"audio/wav"}));
   status(lang==="ar"?"اكتملت المعالجة وحُفظ ملف WAV جديد.":"Processing complete. A new WAV file was saved.");
   refresh();
  }catch(e){console.error(e);status(e.message||"Processing failed");}
  finally{buttons.forEach(b=>b.disabled=false);}
 }
 document.querySelectorAll("[data-stem]").forEach(b=>b.addEventListener("click",()=>stem(b.dataset.stem)));
 const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition;let rec=null,listening=false;
 if(Recognition){rec=new Recognition();rec.continuous=true;rec.interimResults=true;
  rec.onresult=e=>{let done="",live="";for(let i=0;i<e.results.length;i++){const t=e.results[i][0].transcript;if(e.results[i].isFinal)done+=t+" ";else live+=t;}const area=ai("speechTranscript");area.dataset.finalText=(area.dataset.finalText||"")+done;area.value=area.dataset.finalText+live;};
  rec.onerror=e=>status("Speech recognition: "+e.error);rec.onend=()=>{listening=false;ai("speechStartBtn").disabled=false;ai("speechStopBtn").disabled=true;};
 }
 ai("speechStartBtn").addEventListener("click",()=>{if(!rec){status(lang==="ar"?"التعرف الصوتي غير مدعوم.":"Speech recognition unsupported.");return;}try{ai("speechTranscript").dataset.finalText=ai("speechTranscript").value;rec.lang=ai("speechLanguage").value;rec.start();listening=true;ai("speechStartBtn").disabled=true;ai("speechStopBtn").disabled=false;}catch(e){status(e.message);}});
 ai("speechStopBtn").addEventListener("click",()=>{if(rec&&listening)rec.stop();});
 ai("copyTranscriptBtn").addEventListener("click",async()=>{try{await navigator.clipboard.writeText(ai("speechTranscript").value);status(lang==="ar"?"تم نسخ النص.":"Text copied.");}catch(e){ai("speechTranscript").select();}});
 ai("downloadTranscriptBtn").addEventListener("click",()=>{const blob=new Blob([ai("speechTranscript").value],{type:"text/plain;charset=utf-8"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download="smart-audio-transcript.txt";a.click();setTimeout(()=>URL.revokeObjectURL(url),1500);});
 const synth=window.speechSynthesis;
 function voices(){const s=ai("ttsVoice"),old=s.value;s.innerHTML="";const d=document.createElement("option");d.value="";d.textContent=lang==="ar"?"الصوت الافتراضي":"Default voice";s.append(d);(synth?synth.getVoices():[]).forEach((v,i)=>{const o=document.createElement("option");o.value=String(i);o.textContent=v.name+" ("+v.lang+")";s.append(o);});if([...s.options].some(o=>o.value===old))s.value=old;}
 if(synth){synth.addEventListener("voiceschanged",voices);voices();}
 ai("ttsSpeakBtn").addEventListener("click",()=>{if(!synth){status("Speech synthesis unsupported");return;}const text=ai("ttsText").value.trim();if(!text){status(lang==="ar"?"اكتب نصاً أولاً.":"Enter text first.");return;}synth.cancel();const u=new SpeechSynthesisUtterance(text),list=synth.getVoices(),i=ai("ttsVoice").value;if(i!==""&&list[Number(i)])u.voice=list[Number(i)];u.rate=Number(ai("ttsRate").value);u.pitch=Number(ai("ttsPitch").value);synth.speak(u);});
 ai("ttsStopBtn").addEventListener("click",()=>{if(synth)synth.cancel();});
 const prior=setLanguage;setLanguage=function(next){prior(next);voices();refresh();};
 new MutationObserver(refresh).observe(document.getElementById("fileList"),{childList:true,subtree:true});refresh();
})();

/* Phase 10 — live mixing and mastering metering */
function dbValue(value){return value>0?20*Math.log10(value):-96;}
function meterPercent(db){return Math.max(0,Math.min(100,(db+60)/60*100));}
function renderMixerChannels(){
 const host=$("#mixerChannels");if(!host)return;host.innerHTML="";
 if(!tracks.length){const empty=document.createElement("div");empty.className="empty-list";empty.textContent=words[lang].mixerEmpty;host.append(empty);return;}
 tracks.forEach((track,index)=>{
  const strip=document.createElement("article");strip.className="mixer-channel";strip.dataset.trackId=track.id;
  const name=document.createElement("b");name.className="mixer-channel-name";name.textContent=(index+1)+". "+track.item.file.name;
  const meter=document.createElement("div");meter.className="channel-meter";const fill=document.createElement("i");fill.className="channel-meter-fill";meter.append(fill);
  const value=document.createElement("small");value.className="channel-db";value.textContent="— dBFS";
  const volumeLabel=document.createElement("label");volumeLabel.textContent=words[lang].channelVolume;
  const volume=document.createElement("input");volume.type="range";volume.min="0";volume.max="1";volume.step=".01";volume.value=track.volume;volume.oninput=()=>{track.volume=Number(volume.value);applyTrackMix();const target=tracks.find(t=>t.id===track.id);if(target?.gainNode)target.gainNode.gain.value=target.volume;};
  const panLabel=document.createElement("label");panLabel.textContent=words[lang].channelPan;
  const pan=document.createElement("input");pan.type="range";pan.min="-1";pan.max="1";pan.step=".01";pan.value=track.pan;pan.oninput=()=>{track.pan=Number(pan.value);if(track.panNode)track.panNode.pan.value=track.pan;};
  const actions=document.createElement("div");actions.className="mixer-channel-actions";
  const mute=document.createElement("button");mute.className="small-btn"+(track.muted?" active":"");mute.textContent=words[lang].channelMute;mute.onclick=()=>{track.muted=!track.muted;applyTrackMix();mute.classList.toggle("active",track.muted);pushHistory();};
  const solo=document.createElement("button");solo.className="small-btn"+(track.solo?" active":"");solo.textContent=words[lang].channelSolo;solo.onclick=()=>{track.solo=!track.solo;applyTrackMix();solo.classList.toggle("active",track.solo);pushHistory();};
  actions.append(mute,solo);strip.append(name,meter,value,volumeLabel,volume,panLabel,pan,actions);host.append(strip);
 });
}
function updateMixerFrame(){
 if(!masterAnalyser)return;
 const data=new Float32Array(masterAnalyser.fftSize);masterAnalyser.getFloatTimeDomainData(data);
 let peak=0,sum=0;for(let i=0;i<data.length;i++){const v=Math.abs(data[i]);if(v>peak)peak=v;sum+=data[i]*data[i];}
 const rms=Math.sqrt(sum/data.length),peakDb=dbValue(peak),rmsDb=dbValue(rms);
 $("#masterPeak").textContent=peakDb.toFixed(1)+" dBFS";$("#masterRms").textContent=rmsDb.toFixed(1)+" dBFS";
 $("#masterLoudness").textContent=(rmsDb-0.7).toFixed(1)+" LUFS*";
 const left=$("#masterMeterL"),right=$("#masterMeterR");let leftPeak=peak,rightPeak=peak;if(masterLeftAnalyser&&masterRightAnalyser){const ld=new Float32Array(masterLeftAnalyser.fftSize),rd=new Float32Array(masterRightAnalyser.fftSize);masterLeftAnalyser.getFloatTimeDomainData(ld);masterRightAnalyser.getFloatTimeDomainData(rd);leftPeak=0;rightPeak=0;for(let i=0;i<ld.length;i++){leftPeak=Math.max(leftPeak,Math.abs(ld[i]));rightPeak=Math.max(rightPeak,Math.abs(rd[i]));}}if(left)left.style.height=meterPercent(dbValue(leftPeak))+"%";if(right)right.style.height=meterPercent(dbValue(rightPeak))+"%";
 
 const correlationLabel=$("#stereoCorrelation"),correlationFill=$("#stereoCorrelationFill"),correlationHint=$("#stereoCorrelationHint");
 if(masterLeftAnalyser&&masterRightAnalyser&&correlationLabel){
  const leftData=new Float32Array(masterLeftAnalyser.fftSize),rightData=new Float32Array(masterRightAnalyser.fftSize);
  masterLeftAnalyser.getFloatTimeDomainData(leftData);masterRightAnalyser.getFloatTimeDomainData(rightData);
  let cross=0,leftEnergy=0,rightEnergy=0;
  for(let i=0;i<leftData.length;i++){cross+=leftData[i]*rightData[i];leftEnergy+=leftData[i]*leftData[i];rightEnergy+=rightData[i]*rightData[i];}
  const correlation=leftEnergy&&rightEnergy?Math.max(-1,Math.min(1,cross/Math.sqrt(leftEnergy*rightEnergy))):0;
  correlationLabel.textContent=correlation.toFixed(2);if(correlationFill)correlationFill.style.width=((correlation+1)*50)+"%";
  if(correlationHint){correlationHint.textContent=correlation<-.15?(lang==="ar"?"تحذير: احتمال إلغاء طور عند الجمع إلى Mono.":"Warning: possible phase cancellation in mono."):(correlation<.15?(lang==="ar"?"ارتباط ضعيف بين القناتين؛ افحص توافق Mono.":"Low channel correlation; check mono compatibility."):(lang==="ar"?"ترابط موجب بين القناتين.":"Positive stereo correlation."));correlationHint.classList.toggle("warning",correlation<-.15);}
 }
 const status=$("#mixCheckStatus");if(status){const clipping=peakDb>-1;status.textContent=clipping?words[lang].masterClipping:peakDb<-90?words[lang].noMasterSignal:words[lang].masterSafe;status.classList.toggle("warning",clipping);}
 tracks.forEach(track=>{
  const strip=document.querySelector('.mixer-channel[data-track-id="'+track.id+'"]');if(!strip||!track.analyser)return;
  const samples=new Float32Array(track.analyser.fftSize);track.analyser.getFloatTimeDomainData(samples);let p=0;for(const v of samples)p=Math.max(p,Math.abs(v));
  const db=dbValue(p),fill=strip.querySelector(".channel-meter-fill");fill.style.height=meterPercent(db)+"%";strip.querySelector(".channel-db").textContent=db.toFixed(1)+" dBFS";
 });
 const canvas=$("#spectrumCanvas");if(canvas&&masterAnalyser){const ctx=canvas.getContext("2d"),freq=new Uint8Array(masterAnalyser.frequencyBinCount);masterAnalyser.getByteFrequencyData(freq);const w=canvas.width,h=canvas.height;ctx.clearRect(0,0,w,h);ctx.fillStyle="rgba(255,255,255,.035)";for(let y=0;y<5;y++){ctx.fillRect(0,y*h/5,w,1);}const bars=100;for(let i=0;i<bars;i++){const index=Math.min(freq.length-1,Math.floor(Math.pow(i/bars,2)*freq.length)),v=freq[index]/255,barH=v*(h-8),x=i*w/bars;ctx.fillStyle="rgba(203,170,105,"+(.35+v*.65)+")";ctx.fillRect(x+1,h-barH,Math.max(1,w/bars-2),barH);}}
}
function startMixerMonitor(){if(mixerTimer)clearInterval(mixerTimer);renderMixerChannels();mixerTimer=setInterval(updateMixerFrame,90);}
function stopMixerMonitor(){if(mixerTimer){clearInterval(mixerTimer);mixerTimer=null;}}
$("#refreshMixerBtn")?.addEventListener("click",renderMixerChannels);
$("#masterGain")?.addEventListener("input",e=>{const value=Number(e.target.value);if(masterGainNode)masterGainNode.gain.setTargetAtTime(masterMuted?0:value,masterGainNode.context.currentTime,.02);$("#masterGainValue").textContent=Math.round(value*100)+"%";});
$("#masterMuteBtn")?.addEventListener("click",()=>{masterMuted=!masterMuted;if(masterGainNode)masterGainNode.gain.setTargetAtTime(masterMuted?0:Number($("#masterGain").value),masterGainNode.context.currentTime,.02);$("#masterMuteBtn").textContent=masterMuted?words[lang].masterReset:words[lang].masterMute;});
$("#masterLimiterToggle")?.addEventListener("change",e=>{masterLimiterEnabled=e.target.checked;applyMasterLimiter();});

/* Phase 12 runtime compatibility check: API availability only */

function renderDiagnostics(){
 const host=document.getElementById("diagnosticsList");if(!host)return;
 const ar=document.documentElement.lang==="ar";
 const secure=window.isSecureContext||location.hostname==="localhost"||location.hostname==="127.0.0.1";
 const yes=ar?"مدعوم في المتصفح":"Browser API available";
 const no=ar?"غير متاح":"Unavailable";
 const https=ar?"يتطلب HTTPS":"Requires HTTPS";
 const rows=[
  [ar?"التخزين المحلي IndexedDB":"Local storage (IndexedDB)",!!window.indexedDB],
  [ar?"محرك Web Audio":"Web Audio engine",!!(window.AudioContext||window.webkitAudioContext)],
  [ar?"تسجيل الصوت MediaRecorder":"Audio recording (MediaRecorder)",!!window.MediaRecorder],
  [ar?"واجهة الميكروفون":"Microphone API",!!(navigator.mediaDevices&&navigator.mediaDevices.getUserMedia),secure],
  [ar?"التعرف على الكلام":"Speech recognition",!!(window.SpeechRecognition||window.webkitSpeechRecognition)],
  [ar?"تحويل النص إلى كلام":"Text to speech",!!(window.speechSynthesis&&window.SpeechSynthesisUtterance)],
  [ar?"خدمة PWA والعمل دون اتصال":"PWA service worker",!!(navigator.serviceWorker&&secure&&!window.Capacitor?.isNativePlatform?.()&&!(location.hostname==="localhost"&&location.protocol==="https:")),secure]
 ];
 host.innerHTML="";
 rows.forEach(([label,ok,needsSecure])=>{
  const row=document.createElement("div");row.className="diagnostic-item";
  const name=document.createElement("span");name.textContent=label;
  const status=document.createElement("b");status.className=ok?"diagnostic-ok":"diagnostic-no";
  status.textContent=ok?yes:(needsSecure&&!secure?https:no);
  row.append(name,status);host.append(row);
 });
}
document.getElementById("checkAudioEngineBtn")?.addEventListener("click",async()=>{await resumeAudioEngine();});
renderAudioEngineStatus();
document.getElementById("refreshDiagnosticsBtn")?.addEventListener("click",renderDiagnostics);
window.addEventListener("online",renderDiagnostics);window.addEventListener("offline",renderDiagnostics);
renderDiagnostics();


/* Phase 14 — liquid motion system: tactile ripples, water-drop dragging and entrance choreography */
(()=>{
 const reduced=window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches;
 const root=document.body;
 const splash=(x,y,parent)=>{
  if(reduced)return;
  const host=parent||document.body,rect=host.getBoundingClientRect();
  const ripple=document.createElement("span");ripple.className="liquid-ripple";
  ripple.style.left=(x-rect.left)+"px";ripple.style.top=(y-rect.top)+"px";
  host.append(ripple);ripple.addEventListener("animationend",()=>ripple.remove(),{once:true});
 };
 document.addEventListener("pointerdown",e=>{
  if(e.button!==0||e.target.closest("input,textarea,select,option,canvas"))return;
  const target=e.target.closest("button,.tool-card,.project-card,.file-row,.clip,.mixer-channel,.step-cell");
  if(!target)return;
  if(getComputedStyle(target).position==="static")target.classList.add("liquid-host");
  splash(e.clientX,e.clientY,target);
 },{passive:true});
 let drop=null,activePointer=null,trailTick=0;
 const makeDrop=()=>{
  drop=document.createElement("div");drop.className="water-drag-drop";drop.setAttribute("aria-hidden","true");document.body.append(drop);
 };
 document.addEventListener("pointerdown",e=>{
  const draggable=e.target.closest(".clip,[draggable=true],.drag-handle");
  if(!draggable||e.button!==0||reduced)return;
  activePointer=e.pointerId;makeDrop();drop.style.left=e.clientX+"px";drop.style.top=e.clientY+"px";
  requestAnimationFrame(()=>drop?.classList.add("is-following"));
 },{passive:true});
 document.addEventListener("pointermove",e=>{
  if(activePointer!==e.pointerId||!drop)return;
  drop.style.left=e.clientX+"px";drop.style.top=e.clientY+"px";
  const now=performance.now();if(now-trailTick>75){trailTick=now;const bead=document.createElement("i");bead.className="water-trail";bead.style.left=e.clientX+"px";bead.style.top=e.clientY+"px";document.body.append(bead);bead.addEventListener("animationend",()=>bead.remove(),{once:true});}
 },{passive:true});
 const release=e=>{
  if(activePointer!==e.pointerId)return;activePointer=null;
  if(drop){drop.classList.remove("is-following");drop.classList.add("is-releasing");const old=drop;drop=null;old.addEventListener("animationend",()=>old.remove(),{once:true});window.setTimeout(()=>old.remove(),700);}
 };
 document.addEventListener("pointerup",release,{passive:true});document.addEventListener("pointercancel",release,{passive:true});
 window.addEventListener("load",()=>{
  root.classList.add("app-arrived");
  const intro=$$(".hero-copy > *, .hero-art > *, .section-heading, .tool-card, .projects-section > *");
  intro.forEach((el,i)=>{el.classList.add("intro-item");el.style.setProperty("--intro-index",Math.min(i,18));});
  window.setTimeout(()=>intro.forEach(el=>el.classList.add("intro-visible")),80);
 },{once:true});
})();
