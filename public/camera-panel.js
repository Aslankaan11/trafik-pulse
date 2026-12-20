const offlineImage='/offline.svg';
const hlsScript='https://cdn.jsdelivr.net/npm/hls.js@1.6.15/dist/hls.min.js';
let hlsLoading;
const lightLabel={day:'Gündüz',twilight:'Alacakaranlık',night:'Gece'};

function hlsLibrary() {
  if(window.Hls)return Promise.resolve(window.Hls);
  if(!hlsLoading){
    hlsLoading=new Promise((resolve,reject)=>{
      const script=document.createElement('script');
      script.src=hlsScript;
      script.onload=()=>window.Hls?resolve(window.Hls):reject(new Error('Video oynatıcı yüklenemedi.'));
      script.onerror=()=>{script.remove();reject(new Error('Video oynatıcı yüklenemedi.'));};
      document.head.append(script);
    }).catch(error=>{hlsLoading=null;throw error;});
  }
  return hlsLoading;
}

export function mountCameraPanel(root) {
  const element=name=>root.querySelector('[data-'+name+']');
  const country=element('country'),city=element('city'),camera=element('camera');
  const status=element('status'),watch=element('watch'),screen=element('screen');
  let cameras=[],selectionRequest,playback=0,refreshTimer,cleanup=()=>{};
  const initial=new AbortController();

  function choices(select, placeholder, options) {
    select.replaceChildren(new Option(placeholder,''),
      ...options.map(({value,label})=>new Option(label,value)));
    select.disabled=!options.length;
  }
  async function get(path, query, signal) {
    const response=await fetch(path+'?'+new URLSearchParams(query),{signal});
    if(!response.ok)throw Error((await response.json()).error??'Bağlantı kurulamadı.');
    return response.json();
  }
  function placeholder(){
    const img=new Image();
    img.alt='Kamera görüntüsü yok';
    img.src=offlineImage;
    screen.replaceChildren(img);
  }
  function resetPlayer() {
    playback++;
    clearTimeout(refreshTimer);
    cleanup();
    cleanup=()=>{};
    watch.hidden=true;
    watch.removeAttribute('href');
    placeholder();
  }
  function requestForSelection(){
    selectionRequest?.abort();
    selectionRequest=new AbortController();
    return selectionRequest.signal;
  }
  function showError(error,signal){
    if(!signal.aborted)status.textContent=error.message||'Bağlantı kurulamadı.';
  }
  async function refreshImage(cam, instance, selectedCountry, selectedCity, retries=0) {
    try{
      const result=await get('/cams',{country:selectedCountry,city:selectedCity},AbortSignal.timeout(12000));
      if(instance!==playback)return;
      const current=result.cameras.find(item=>item.id===cam.id);
      if(!current||current.offline)throw Error('Görüntü kaynağı şu anda yanıt vermiyor.');
      play(current);
    }catch(error){
      if(instance!==playback)return;
      placeholder();
      status.textContent=error.message;
      if(retries<3)refreshTimer=setTimeout(()=>refreshImage(cam,instance,selectedCountry,selectedCity,retries+1),120000);
    }
  }
  async function play(cam){
    resetPlayer();
    if(!cam)return;
    const instance=playback;
    const fail=message=>{
      if(instance!==playback)return;
      cleanup();
      cleanup=()=>{};
      placeholder();
      status.textContent=message;
    };
    if(cam.watchUrl){watch.href=cam.watchUrl;watch.hidden=false;}
    if(cam.offline){
      status.textContent='Kamera çevrimdışı.';
      if(cam.source==='windy')refreshTimer=setTimeout(()=>refreshImage(cam,instance,country.value,city.value),120000);
      return;
    }
    const source={windy:'Windy',youtube:'YouTube',caltrans:'Caltrans'}[cam.source]??cam.source;
    const caption=cam.type==='image'?'Güncellenen kamera karesi':'Video yayını';
    const timestamp=cam.lastUpdated?' · '+new Date(cam.lastUpdated).toLocaleString('tr-TR'):'';
    const light=lightLabel[cam.daylight];
    status.textContent=source+' · '+caption+(light?' · '+light: '')+timestamp;

    if(cam.playback==='image'){
      const image=new Image();
      image.alt=cam.title;
      image.onerror=()=>fail('Kamera karesi yüklenemedi. Yeniden deneniyor.');
      image.src=cam.url;
      if(cam.source==='windy'){
        const link=document.createElement('a');link.href=cam.watchUrl;link.target='_blank';link.rel='noopener noreferrer';
        image.style.cssText='display:block;width:100%;height:100%;object-fit:contain';
        link.append(image);screen.replaceChildren(link);
        refreshTimer=setTimeout(()=>refreshImage(cam,instance,country.value,city.value),120000);
      }else screen.replaceChildren(image);
      return;
    }
    if(cam.playback==='iframe'||cam.playback==='youtube'){
      const frame=document.createElement('iframe');
      frame.title=cam.title;
      frame.allow='autoplay; encrypted-media; picture-in-picture; fullscreen';
      frame.allowFullscreen=true;
      frame.referrerPolicy='strict-origin-when-cross-origin';
      frame.src=cam.url;
      frame.onerror=()=>fail('Oynatıcı açılamadı. Kaynak bağlantısını deneyin.');
      screen.replaceChildren(frame);
      return;
    }
    const video=document.createElement('video');
    video.controls=true;
    video.muted=true;
    video.playsInline=true;
    let hls;
    const timeout=setTimeout(()=>fail('Video zamanında açılmadı. Kaynağında açmayı deneyin.'),20000);
    video.onplaying=()=>clearTimeout(timeout);
    video.onloadeddata=()=>clearTimeout(timeout);
    video.onerror=()=>fail('Video kesildi veya açılamadı.');
    cleanup=()=>{
      clearTimeout(timeout);
      hls?.destroy();
      video.onplaying=video.onloadeddata=video.onerror=null;
      video.pause();video.removeAttribute('src');video.load();
    };
    screen.replaceChildren(video);
    try{
      if(video.canPlayType('application/vnd.apple.mpegurl'))video.src=cam.url;
      else{
        const Hls=await hlsLibrary();
        if(instance!==playback||!video.isConnected)return;
        if(!Hls.isSupported())throw Error('Bu tarayıcı HLS oynatamıyor.');
        hls=new Hls();
        hls.on(Hls.Events.ERROR,(_,data)=>{
          if(data.fatal)fail('Kamera akışı kesildi veya tarayıcı erişimine kapalı.');
        });
        hls.loadSource(cam.url);hls.attachMedia(video);
      }
      video.play().catch(()=>{});
    }catch(error){fail(error.message);}
  }
  const onCountry=async()=>{
    const signal=requestForSelection();
    resetPlayer();cameras=[];
    choices(city,'Şehir seç',[]);
    choices(camera,'Kamera seç',[]);
    status.textContent=country.value?'Şehirler yükleniyor…':'Ülke seç.';
    if(!country.value)return;
    try{
      const cities=await get('/cities',{country:country.value},signal);
      if(signal.aborted)return;
      choices(city,'Şehir seç',cities.map(item=>({value:item.id,label:item.name})));
      status.textContent='Şehir seç.';
    }catch(error){showError(error,signal);}
  };
  const onCity=async()=>{
    const signal=requestForSelection();
    resetPlayer();cameras=[];
    choices(camera,'Kamera seç',[]);
    status.textContent=city.value?'Kameralar yükleniyor…':'Şehir seç.';
    if(!city.value)return;
    try{
      const result=await get('/cams',{country:country.value,city:city.value},signal);
      if(signal.aborted)return;
      cameras=result.cameras;
      choices(camera,'Kamera seç',cameras.map(cam=>({value:cam.id,label:cam.title+' · '+(cam.offline?'Çevrimdışı':cam.type==='image'?'Kare':'Video')+(lightLabel[cam.daylight]?' · '+lightLabel[cam.daylight]:'')})));
      const unavailable=result.sources.filter(source=>source.status==='unavailable').map(source=>source.source).join(', ');
      status.textContent=(cameras.length?'Kamera seç.':result.sources.every(source=>source.status==='unconfigured')?
        'Bu şehir için kamera kaynağı yapılandırılmamış.':'Bu şehir için kamera bulunamadı.')+
        (unavailable?' Erişilemeyen kaynaklar — '+unavailable+'.':'');
    }catch(error){showError(error,signal);}
  };
  const onCamera=()=>play(cameras.find(cam=>cam.id===camera.value));
  country.addEventListener('change',onCountry);
  city.addEventListener('change',onCity);
  camera.addEventListener('change',onCamera);
  placeholder();
  choices(country,'Ülke seç',[]);
  status.textContent='Ülkeler yükleniyor…';
  get('/countries',{},initial.signal).then(countries=>{
    if(initial.signal.aborted)return;
    choices(country,'Ülke seç',countries.map(item=>({value:item.code,label:item.name})));
    status.textContent='Ülke seç.';
  }).catch(error=>showError(error,initial.signal));
  return ()=>{
    initial.abort();
    selectionRequest?.abort();
    country.removeEventListener('change',onCountry);
    city.removeEventListener('change',onCity);
    camera.removeEventListener('change',onCamera);
    resetPlayer();
  };
}

