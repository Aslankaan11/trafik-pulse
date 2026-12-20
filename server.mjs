import express from 'express';
import {addAuth} from './auth.mjs';
import {addAdmin} from './admin.mjs';
import {readFileSync} from 'node:fs';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createProviders} from './providers.mjs';

const cities=JSON.parse(readFileSync(new URL('./cities.json',import.meta.url),'utf8'));
const countries=new Intl.DisplayNames('tr',{type:'region'});
const normalize=value=>String(value??'').toLocaleLowerCase('tr').normalize('NFD')
  .replace(/[\u0300-\u036f]/g,'').replaceAll('ı','i').replace(/[\s-]+/g,'');
const publicDir=fileURLToPath(new URL('./public/',import.meta.url));

export function createApp(loadCams=createProviders(),authOptions={}) {
  const app=express();
  app.disable('x-powered-by');
  app.use((req,res,next)=>{
    res.set({'Referrer-Policy':'strict-origin-when-cross-origin','X-Content-Type-Options':'nosniff'});
    next();
  });
  app.get('/healthz',(req,res)=>res.json({ok:true}));
  addAdmin(app,authOptions);
  addAuth(app,{loginPage:fileURLToPath(new URL('./login.html',import.meta.url)),...authOptions});
  app.get('/countries',(req,res)=>res.json([...new Set(cities.map(city=>city.country))]
    .map(code=>({code,name:countries.of(code)})).sort((a,b)=>a.name.localeCompare(b.name,'tr'))));
  function country(req,res,next) {
    if(typeof req.query.country!=='string'||!/^[a-z]{2}$/i.test(req.query.country))
      return res.status(400).json({error:'İki harfli ülke kodu gerekli.'});
    res.locals.cities=cities.filter(city=>city.country===req.query.country.toUpperCase());
    if(!res.locals.cities.length)return res.status(404).json({error:'Ülke katalogda yok.'});
    next();
  }
  app.get('/cities',country,(req,res)=>res.json(res.locals.cities.map(({id,name})=>({id,name}))));
  app.get('/cams',country,async(req,res)=>{
    const value=req.query.city;
    if(typeof value!=='string'||!value.trim()||value.length>80)
      return res.status(400).json({error:'Şehir adı veya şehir kimliği gerekli.'});
    const city=res.locals.cities.find(city=>[city.id,city.name].some(name=>normalize(name)===normalize(value)));
    if(!city)return res.status(404).json({error:'Şehir katalogda yok.'});
    res.set('Cache-Control','no-store').json(await loadCams(city));
  });
  app.use(express.static(publicDir,{maxAge:0}));
  app.use((req,res)=>res.status(404).json({error:'Adres bulunamadı.'}));
  app.use((err,req,res,next)=>{
    if(res.headersSent)return next(err);
    res.status(500).json({error:'Sunucu isteği tamamlayamadı.'});
  });
  return app;
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const port=Number(process.env.PORT??3000);
  createApp().listen(port,'0.0.0.0',()=>console.log('Kamera servisi port '+port));
}

