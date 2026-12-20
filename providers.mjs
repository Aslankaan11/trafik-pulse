const FALLBACK='/offline.svg';
const https = value => {
  try {
    const url=new URL(value);
    return url.protocol==='https:'&&!url.username&&!url.password?url.href:null;
  } catch { return null; }
};
const date = value => value && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;

async function json(fetcher, base, params, headers) {
  const url=new URL(base);
  for(const [key,value] of Object.entries(params)) url.searchParams.set(key,value);
  const response=await fetcher(url,{headers,signal:AbortSignal.timeout(8000),redirect:'error'});
  if(!response.ok)throw Error('Sağlayıcı HTTP '+response.status);
  return response.json();
}

export function daylightAt(latitude, longitude, timestamp) {
  if (latitude == null || longitude == null || latitude === '' || longitude === '') return null;
  const lat=Number(latitude), lon=Number(longitude);
  if (!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180) return null;
  // NOAA solar position approximation. UTC and longitude account for the camera's local solar time.
  const utc=new Date(timestamp);
  const start=Date.UTC(utc.getUTCFullYear(),0,1);
  const end=Date.UTC(utc.getUTCFullYear()+1,0,1);
  const radians=Math.PI/180;
  const year=2*Math.PI*(timestamp-start-43200000)/(end-start);
  const equation=229.18*(0.000075+0.001868*Math.cos(year)-0.032077*Math.sin(year)
    -0.014615*Math.cos(2*year)-0.040849*Math.sin(2*year));
  const declination=0.006918-0.399912*Math.cos(year)+0.070257*Math.sin(year)
    -0.006758*Math.cos(2*year)+0.000907*Math.sin(2*year)
    -0.002697*Math.cos(3*year)+0.00148*Math.sin(3*year);
  const utcMinutes=(timestamp-start)%86400000/60000;
  const hourAngle=((utcMinutes+equation+4*lon)/4-180)*radians;
  const elevation=Math.sin(lat*radians)*Math.sin(declination)
    +Math.cos(lat*radians)*Math.cos(declination)*Math.cos(hourAngle);
  const degrees=Math.asin(Math.max(-1,Math.min(1,elevation)))/radians;
  if (degrees>=8) return 'day';
  if (degrees>=-6) return 'twilight';
  return 'night';
}

export function createProviders({env=process.env, fetcher=fetch, now=Date.now}={}) {
  const cache=new Map();
  const pending=new Map();
  const youtubePerDay=new Map();

  async function cached(source, key, ttl, load) {
    const current=cache.get(key);
    if(current?.until>now())return current.value;
    if(pending.has(key))return pending.get(key);
    const request=Promise.resolve().then(load).then(
      cameras=>({source, cameras, status:'ok'}),
      ()=>({source,cameras:[],status:'unavailable'})
    ).then(value=>{
      cache.set(key,{value,until:now()+(value.status==='ok'?ttl:60000)});
      return value;
    }).finally(()=>pending.delete(key));
    pending.set(key,request);
    return request;
  }

  function spendYouTubeSearch() {
    // YouTube günlük kota sıfırlaması Pasifik saatiyle gerçekleşir.
    const day=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',dateStyle:'short'}).format(now());
    const used=youtubePerDay.get(day)??0;
    if(used>=80)throw Error('Arama bütçesi doldu');
    youtubePerDay.clear();
    youtubePerDay.set(day,used+1);
  }

  async function windy(city) {
    const data=await json(fetcher,'https://api.windy.com/webcams/api/v3/webcams',{
      countries:city.country,nearby:[city.latitude,city.longitude,city.radius].join(','),
      include:'images,location,player,urls',sortKey:'distance',limit:30,lang:'en'
    },{'x-windy-api-key':env.WINDY_API_KEY});
    if(!Array.isArray(data.webcams))throw Error('Windy yanıt biçimi');
    return data.webcams.flatMap(cam=>{
      if(!/^\d+$/.test(String(cam.webcamId))||cam.location?.country_code?.toUpperCase()!==city.country)return [];
      const images=cam.images?.current??{};
      const thumbnail=[images.preview,images.thumbnail,images.icon,...Object.values(images)].map(https).find(Boolean)??FALLBACK;
      const image=[images.full,images.preview,images.thumbnail,images.icon,...Object.values(images)].map(https).find(Boolean);
      const stream=https(cam.player?.live);
      const offline=cam.status!=='active'||(!stream&&!image);
      return [{
        id:'windy-'+cam.webcamId,title:String(cam.title??city.name),country:city.country,city:city.name,
        type:!offline&&stream?'stream':'image', playback:!offline&&stream?'iframe':'image',
        url:offline?FALLBACK:(stream??image),thumbnail:offline?FALLBACK:thumbnail,source:'windy',
        lastUpdated:date(cam.lastUpdatedOn),offline,latitude:cam.location.latitude,longitude:cam.location.longitude,watchUrl:'https://www.windy.com/webcams/'+cam.webcamId
      }];
    });
  }

  async function youtube(city) {
    // Kanal kimlikleri operatör tarafından doğrulanıp şehir kaydına eklenir.
    const responses=await Promise.allSettled(city.youtube.map(async channel=>{
      spendYouTubeSearch();
      const result=await json(fetcher,'https://www.googleapis.com/youtube/v3/search',{
        key:env.YOUTUBE_API_KEY,part:'snippet',type:'video',eventType:'live',
        videoEmbeddable:'true',videoSyndicated:'true',channelId:channel.channelId,
        ...(channel.query?{q:channel.query}:{}),maxResults:5
      });
      if(!Array.isArray(result.items))throw Error('YouTube yanıt biçimi');
      return result.items.flatMap(item=>{
        const id=item.id?.videoId;
        if(typeof id!=='string'||!/^[\w-]{11}$/.test(id)||item.snippet?.channelId!==channel.channelId)return [];
        return [{
          id:'youtube-'+id,title:String(item.snippet.title??city.name),city:city.name,country:city.country,
          type:'stream',playback:'youtube',url:'https://www.youtube-nocookie.com/embed/'+id,
          thumbnail:https(item.snippet.thumbnails?.medium?.url)??FALLBACK,source:'youtube',
          lastUpdated:null,offline:false,watchUrl:'https://www.youtube.com/watch?v='+id
        }];
      });
    }));
    const succeeded=responses.filter(result=>result.status==='fulfilled');
    if(!succeeded.length)throw Error('YouTube katalog erişimi');
    return [...new Map(succeeded.flatMap(result=>result.value).map(cam=>[cam.id,cam])).values()];
  }

  function caltrans(city) {
    return [
      ['170','I-110 · Century Blvd kuzeyi','i110170northofcenturyblvd'],
      ['192','I-110 · 1. ve 2. tünel arası','i110192betweentunnel1and2']
    ].map(([id,title,image])=>({
      id:'caltrans-'+id,title,city:city.name,country:city.country,type:'stream',playback:'hls',
      url:'https://wzmedia.dot.ca.gov/D7/CCTV-'+id+'.stream/playlist.m3u8',
      thumbnail:'https://cwwp2.dot.ca.gov/data/d7/cctv/image/'+image+'/'+image+'.jpg',
      source:'caltrans',lastUpdated:null,offline:false,watchUrl:'https://quickmap.dot.ca.gov/'
    }));
  }

  return async city=>{
    const key=city.country+'-'+city.id;
    const sources=await Promise.all([
      env.WINDY_API_KEY?cached('windy','w-'+key,120000,()=>windy(city)):
        {source:'windy',cameras:[],status:'unconfigured'},
      env.YOUTUBE_API_KEY&&city.youtube.length?cached('youtube','y-'+key,900000,()=>youtube(city)):
        {source:'youtube',cameras:[],status:'unconfigured'},
      ...(env.ENABLE_CALTRANS==='true'&&key==='US-Los-Angeles'?
        [{source:'caltrans',cameras:caltrans(city),status:'listed'}]:[])
    ]);
    const rank={day:0,twilight:1,night:3};
    const timestamp=now();
    const cameras=sources.flatMap(source=>source.cameras).map(({latitude,longitude,...cam})=>({
      ...cam, daylight:daylightAt(latitude??city.latitude,longitude??city.longitude,timestamp)
    }));
    const priority=cam=>cam.offline?4:(rank[cam.daylight]??2);
    cameras.sort((a,b)=>priority(a)-priority(b));
    return {cameras,
      sources:sources.map(({source,status})=>({source,status}))};
  };
}

