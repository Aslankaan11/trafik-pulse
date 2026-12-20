import test from 'node:test';
import assert from 'node:assert/strict';
import {createProviders,daylightAt} from './providers.mjs';
const channel='UCofficialStationExample';
const city={country:'TR',id:'Istanbul',name:'İstanbul',latitude:41,longitude:29,radius:30,youtube:[{channelId:channel}]};
const windyCam={webcamId:5,title:'Sahil',status:'active',location:{country_code:'TR'},images:{current:{preview:'https://example.com/camera.jpg'}}};
test('Windy ve YouTube, önbellek ve eşzamanlı sorgu',async()=>{
  let windyCalls=0,youtubeCalls=0,time=Date.now();
  const load=createProviders({env:{WINDY_API_KEY:'test-windy',YOUTUBE_API_KEY:'test-yt'},now:()=>time,
    fetcher:async(url,options)=>{
      if(url.hostname==='api.windy.com'){
        windyCalls++;
        assert.equal(options.headers['x-windy-api-key'],'test-windy');
        assert.equal(url.searchParams.get('nearby'),'41,29,30');
        return Response.json({webcams:[windyCam,{...windyCam,webcamId:8,status:'inactive'}]});
      }
      youtubeCalls++;
      assert.equal(url.searchParams.get('eventType'),'live');
      assert.equal(url.searchParams.get('channelId'),channel);
      return Response.json({items:[{id:{videoId:'12345678901'},snippet:{channelId:channel,title:'Canlı'}},
        {id:{videoId:'12345678902'},snippet:{channelId:'other'}}]});
    }});
  const [result,duplicate]=await Promise.all([load(city),load(city)]);
  assert.deepEqual(result,duplicate);
  assert.equal(result.cameras.length,3);
  assert.equal(result.cameras[0].type,'image');
  assert.equal(result.cameras[2].url,'/offline.svg');
  assert.equal(result.cameras[1].playback,'youtube');
  assert.equal(windyCalls,1);assert.equal(youtubeCalls,1);
  time+=121000;await load(city);
  assert.equal(windyCalls,2);assert.equal(youtubeCalls,1);
});
test('Sağlayıcı hatası, eksik anahtar ve güvenli çıktı',async()=>{
  const load=createProviders({env:{WINDY_API_KEY:'hidden-key'},fetcher:async()=>{throw Error('hidden-key');}});
  assert.deepEqual(await load(city),{cameras:[],sources:[{source:'windy',status:'unavailable'},{source:'youtube',status:'unconfigured'}]});
});
test('Caltrans yalnızca etkinleştirildiğinde Los Angeles için görünür',async()=>{
  const load=createProviders({env:{ENABLE_CALTRANS:'true'}});
  assert.equal((await load(city)).cameras.length,0);
  assert.equal((await load({...city,country:'US',id:'Los-Angeles'})).cameras.length,2);
});


test('Express HTTP uç noktaları ve statik oyuncu arayüzü', async t=>{
  const {createApp}=await import('./server.mjs');
  const app=createApp(createProviders({env:{ENABLE_CALTRANS:'true'}}),{database:':memory:',secure:false});
  const server=app.listen(0,'127.0.0.1');
  await new Promise((resolve,reject)=>{server.once('listening',resolve);server.once('error',reject);});
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base='http://127.0.0.1:'+server.address().port;
  const anonymous=await fetch(base+'/oyun.html',{headers:{accept:'text/html'},redirect:'manual'});
  assert.equal(anonymous.status,302);
  assert.equal(anonymous.headers.get('location'),'/giris');
  assert.equal((await fetch(base+'/cams?country=TR&city=Istanbul')).status,401);
  assert.match(await (await fetch(base+'/giris')).text(),/Üye ol/);
  const post=(path,body,headers={})=>fetch(base+path,{method:'POST',redirect:'manual',
    headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
  const user={username:'FirstUser',password:'A-test-password'};
  const register=await post('/auth/register',user);
  assert.equal(register.status,201);
  assert.match(register.headers.get('set-cookie'),/HttpOnly/i);
  const cookie=register.headers.get('set-cookie').split(';')[0];
  let currentCookie=cookie;
  const get=path=>fetch(base+path,{headers:{cookie:currentCookie}});
  assert.equal((await post('/auth/register',{...user,username:'firstuser'})).status,409);
  assert.equal((await post('/auth/login',{...user,password:'wrongpasswd'})).status,401);
  assert.equal((await post('/auth/login',user,{origin:'https://example.com'})).status,403);
  assert.equal((await (await get('/auth/me')).json()).username,'FirstUser');
  assert.match(await (await get('/oyun.html')).text(),/Çıkış yap/);
  const other=await post('/auth/register',{username:'SecondUser',password:'Another-password'});
  assert.equal(other.status,201);
  const secondCookie=other.headers.get('set-cookie').split(';')[0];
  const second=await (await fetch(base+'/auth/me',{headers:{cookie:secondCookie}})).json();
  assert.equal(second.username,'SecondUser');
  assert.notEqual(second.id,(await (await get('/auth/me')).json()).id);
  assert.equal((await fetch(base+'/auth/bonus-requests')).status,401);
  const bonus=await post('/auth/bonus-requests',{campaign:'deposit-30'},{cookie});
  assert.equal(bonus.status,201);
  assert.equal((await bonus.json()).requests[0].status,'pending');
  const duplicate=await post('/auth/bonus-requests',{campaign:'deposit-30'},{cookie});
  assert.equal(duplicate.status,200);
  assert.equal((await duplicate.json()).requests.length,1);
  assert.equal((await post('/auth/bonus-requests',{campaign:'unknown'},{cookie})).status,400);
  assert.deepEqual(await (await fetch(base+'/auth/bonus-requests',{headers:{cookie:secondCookie}})).json(),{requests:[]});
  const logout=await post('/auth/logout',{}, {cookie});
  assert.equal(logout.status,303);
  assert.equal((await get('/auth/me')).status,401);
  const login=await post('/auth/login',{...user,username:'firstuser'});
  assert.equal(login.status,200);
  assert.notEqual(login.headers.get('set-cookie').split(';')[0],cookie);
  currentCookie=login.headers.get('set-cookie').split(';')[0];
  assert.deepEqual(await (await get('/healthz')).json(),{ok:true});
  assert.ok((await (await get('/countries')).json()).some(item=>item.code==='TR'));
  assert.equal((await (await get('/cities?country=TR')).json()).length,3);
  assert.equal((await get('/cities?country=TR&country=US')).status,400);
  assert.equal((await get('/cams?country=TR&city='+encodeURIComponent('İstanbul'))).status,200);
  assert.equal((await get('/cams?country=TR&city=Berlin')).status,404);
  const result=await (await get('/cams?country=US&city=Los-Angeles')).json();
  assert.equal(result.cameras.length,2);
  assert.equal((await get('/offline.svg')).status,200);
  assert.match(await (await get('/')).text(),/mountCameraPanel/);
  assert.equal((await get('/.env.example')).status,404);
});


test('Gün ışığı kameranın koordinatlarına ve UTC anına göre sınıflandırılır',()=>{
  const noon=Date.parse('2026-06-21T12:00:00Z');
  assert.equal(daylightAt(0,0,noon),'day');
  assert.equal(daylightAt(0,180,noon),'night');
  assert.equal(daylightAt(0,90,noon),'twilight');
  assert.equal(daylightAt(null,0,noon),null);
});

test('Gündüz ve etkin kameralar listede önce gelir', async()=>{
  const load=createProviders({
    env:{WINDY_API_KEY:'test'},
    now:()=>Date.parse('2026-06-21T12:00:00Z'),
    fetcher:async()=>Response.json({webcams:[
      {...windyCam,webcamId:6,location:{country_code:'TR',latitude:0,longitude:180}},
      {...windyCam,webcamId:7,status:'inactive',location:{country_code:'TR',latitude:0,longitude:0}},
      {...windyCam,webcamId:8,location:{country_code:'TR',latitude:0,longitude:0}}
    ]})
  });
  const {cameras}=await load(city);
  assert.deepEqual(cameras.map(({id,daylight})=>[id,daylight]),[
    ['windy-8','day'],['windy-6','night'],['windy-7','day']
  ]);
});

test('Profil kaydı ve güvenlik sorusu oturumdan önce doğrulanır', async t=>{
  const {createApp}=await import('./server.mjs');
  const server=createApp(undefined,{database:':memory:',secure:false}).listen(0,'127.0.0.1');
  await new Promise((resolve,reject)=>{server.once('listening',resolve);server.once('error',reject);});
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base='http://127.0.0.1:'+server.address().port;
  const req=(path,{method='GET',cookie,body}={})=>fetch(base+path,{method,redirect:'manual',headers:{
    ...(cookie?{cookie}:{}),...(body?{'Content-Type':'application/json'}:{})
  },body:body?JSON.stringify(body):undefined});
  const cookies=(response,name)=>response.headers.getSetCookie().find(value=>value.startsWith(name+'='))?.split(';')[0];
  const user={username:'ProfilTest',password:'private-test-password'};
  assert.equal((await req('/auth/profile')).status,401);
  const registration=await req('/auth/register',{method:'POST',body:user});
  const session=cookies(registration,'traffic_session');
  const body={firstName:'Deniz',middleName:'Ece',lastName:'Kaya',phone:'+90 555 000 00 00',address:'Örnek adres',
    securityAction:'set',question:'İlk oyunumun adı nedir?',answer:'Örnek Yanıt'};
  assert.equal((await req('/auth/profile',{method:'PUT',body,cookie:session})).status,400);
  const save=await req('/auth/profile',{method:'PUT',cookie:session,body:{...body,currentPassword:user.password}});
  assert.equal(save.status,200);
  const profile=await save.json();
  assert.equal(profile.firstName,'Deniz');assert.equal(profile.securityEnabled,true);
  assert.equal(profile.answer,undefined);assert.equal(profile.answer_hash,undefined);
  const login=await req('/auth/login',{method:'POST',body:user});
  assert.equal(login.status,202);
  assert.equal(cookies(login,'traffic_session'),'traffic_session=');
  const challenge=cookies(login,'traffic_challenge');
  assert.equal((await req('/auth/me',{cookie:challenge})).status,401);
  assert.equal((await req('/auth/login/verify',{method:'POST',cookie:challenge,body:{answer:'yanlış'}})).status,401);
  const verify=await req('/auth/login/verify',{method:'POST',cookie:challenge,body:{answer:'  Örnek Yanıt  '}});
  assert.equal(verify.status,200);
  const authenticated=cookies(verify,'traffic_session');
  assert.equal((await req('/auth/me',{cookie:authenticated})).status,200);
  assert.equal((await req('/auth/login/verify',{method:'POST',cookie:challenge,body:{answer:'Örnek Yanıt'}})).status,410);
  const remove=await req('/auth/profile',{method:'PUT',cookie:authenticated,body:{...body,securityAction:'remove',currentPassword:user.password}});
  assert.equal((await remove.json()).securityEnabled,false);
  assert.equal((await req('/auth/login',{method:'POST',body:user})).status,200);
});
