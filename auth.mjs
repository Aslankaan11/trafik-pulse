import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import express from 'express';

const derive = promisify(scrypt);
const lifetime = 7 * 24 * 60 * 60 * 1000;
const cookieKey = 'traffic_session';
const challengeKey='traffic_challenge';
const challengeLifetime=300000;
const tokenHash = token => createHash('sha256').update(token).digest('hex');

export function addAuth(app, { database = process.env.AUTH_DB_PATH ?? 'data/accounts.sqlite', loginPage,
  secure = process.env.NODE_ENV === 'production' } = {}) {
  if(database!==':memory:') mkdirSync(dirname(resolve(database)),{recursive:true});
  const db = new DatabaseSync(database);
  db.exec(`
    PRAGMA foreign_keys=ON;
    PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY, username TEXT NOT NULL, login TEXT NOT NULL UNIQUE,
      salt TEXT NOT NULL, secret TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires);
    CREATE TABLE IF NOT EXISTS profiles (
      user_id INTEGER PRIMARY KEY REFERENCES users(id),
      first_name TEXT NOT NULL, middle_name TEXT NOT NULL, last_name TEXT NOT NULL,
      phone TEXT NOT NULL, address TEXT NOT NULL,
      question TEXT, answer_salt TEXT, answer_hash TEXT
    ) STRICT;
    CREATE TABLE IF NOT EXISTS login_challenges (
      token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
      expires INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE TABLE IF NOT EXISTS bonus_requests (
      user_id INTEGER NOT NULL REFERENCES users(id),
      campaign TEXT NOT NULL CHECK(campaign IN ('deposit-30','deposit-100','loss-10')),
      requested_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, campaign)
    ) STRICT;
  `);
  const findUser=db.prepare('SELECT * FROM users WHERE login=?');
  const insertUser=db.prepare('INSERT INTO users(username,login,salt,secret) VALUES(?,?,?,?) ON CONFLICT(login) DO NOTHING');
  const findSession=db.prepare('SELECT u.id,u.username FROM sessions s JOIN users u ON s.user_id=u.id WHERE s.token=? AND s.expires>?');
  const insertSession=db.prepare('INSERT INTO sessions(token,user_id,expires) VALUES(?,?,?)');
  const deleteSession=db.prepare('DELETE FROM sessions WHERE token=?');
  const purgeSessions=db.prepare('DELETE FROM sessions WHERE expires<=?');
  const getProfile=db.prepare('SELECT * FROM profiles WHERE user_id=?');
  const saveProfile=db.prepare(`INSERT INTO profiles(user_id,first_name,middle_name,last_name,phone,address,question,answer_salt,answer_hash)
    VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET first_name=excluded.first_name,middle_name=excluded.middle_name,
    last_name=excluded.last_name,phone=excluded.phone,address=excluded.address,question=excluded.question,
    answer_salt=excluded.answer_salt,answer_hash=excluded.answer_hash`);
  const findUserId=db.prepare('SELECT id,username,salt,secret FROM users WHERE id=?');
  const insertChallenge=db.prepare('INSERT INTO login_challenges(token,user_id,expires) VALUES(?,?,?)');
  const purgeChallenges=db.prepare('DELETE FROM login_challenges WHERE expires<=?');
  const reserveChallenge=db.prepare('UPDATE login_challenges SET attempts=attempts+1 WHERE token=? AND expires>? AND attempts<5 RETURNING user_id');
  const consumeChallenge=db.prepare('DELETE FROM login_challenges WHERE token=? AND expires>?');
  const dropUserChallenges=db.prepare('DELETE FROM login_challenges WHERE user_id=?');
  function readProfile(id){
    const row=getProfile.get(id);
    return {firstName:row?.first_name??'',middleName:row?.middle_name??'',lastName:row?.last_name??'',
      phone:row?.phone??'',address:row?.address??'',question:row?.question??'',securityEnabled:Boolean(row?.question)};
  }
  const normalizeAnswer=value=>value.trim().normalize('NFKC').toLocaleLowerCase('tr');
  const fakeSalt=randomBytes(16);
  const cookieOptions={httpOnly:true,sameSite:'lax',secure,path:'/'};
  const limits=new Map();

  function getToken(req){
    const match=(req.headers.cookie??'').match(/(?:^|;\s*)traffic_session=([a-f0-9]{64})(?:;|$)/);
    return match?.[1];
  }
  function authUser(req){
    const token=getToken(req);
    return token?findSession.get(tokenHash(token),Date.now()):undefined;
  }
  function startSession(req,res,id){
    const previous=getToken(req);
    if(previous)deleteSession.run(tokenHash(previous));
    const now=Date.now();
    purgeSessions.run(now);
    const token=randomBytes(32).toString('hex');
    insertSession.run(tokenHash(token),id,now+lifetime);
    res.cookie(cookieKey,token,{...cookieOptions,maxAge:lifetime});
  }
  function rateLimit(req,res,next){
    const now=Date.now();
    for(const [ip,entry] of limits)if(entry.until<=now)limits.delete(ip);
    const ip=req.ip??req.socket.remoteAddress;
    const entry=limits.get(ip)??{count:0,until:now+600000};
    if(entry.count>=12){
      res.set('Retry-After',String(Math.ceil((entry.until-now)/1000)));
      return res.status(429).json({error:'Çok fazla deneme. Bir süre bekleyip tekrar dene.'});
    }
    entry.count++;
    limits.set(ip,entry);
    next();
  }
  function sameOrigin(req,res,next){
    const origin=req.get('origin');
    if(req.get('sec-fetch-site')==='cross-site')return res.sendStatus(403);
    if(origin){
      try{if(new URL(origin).host!==req.get('host'))return res.sendStatus(403);}
      catch{return res.sendStatus(403);}
    }
    next();
  }
  const json=express.json({limit:'4kb'});
  function credentials(req){
    const username=typeof req.body?.username==='string'?req.body.username.trim():'';
    const password=typeof req.body?.password==='string'?req.body.password:'';
    if(!/^[a-zA-Z0-9_.-]{3,24}$/.test(username)||password.length<8||password.length>128)return null;
    return {username,login:username.toLowerCase(),password};
  }
  app.use(['/giris','/auth'],(req,res,next)=>{res.set('Cache-Control','no-store');next();});
  app.get('/giris',(req,res)=>authUser(req)?res.redirect('/oyun.html'):res.sendFile(loginPage));
  app.post('/auth/register',sameOrigin,json,rateLimit,async(req,res)=>{
    const input=credentials(req);
    if(!input)return res.status(400).json({error:'Kullanıcı adı 3–24 karakter, şifre 8–128 karakter olmalı.'});
    const salt=randomBytes(16);
    const secret=await derive(input.password,salt,64);
    const result=insertUser.run(input.username,input.login,salt.toString('hex'),secret.toString('hex'));
    if(!result.changes)return res.status(409).json({error:'Bu kullanıcı adı zaten kullanılıyor.'});
    startSession(req,res,result.lastInsertRowid);
    res.status(201).json({username:input.username});
  });
  app.post('/auth/login',sameOrigin,json,rateLimit,async(req,res)=>{
    const input=credentials(req);
    if(!input)return res.status(401).json({error:'Kullanıcı adı veya şifre hatalı.'});
    const user=findUser.get(input.login);
    const secret=await derive(input.password,user?Buffer.from(user.salt,'hex'):fakeSalt,64);
    if(!user||!timingSafeEqual(secret,Buffer.from(user.secret,'hex')))
      return res.status(401).json({error:'Kullanıcı adı veya şifre hatalı.'});
    const profile=getProfile.get(user.id);
    const now=Date.now();
    if(profile?.question){
      const previous=getToken(req);
      if(previous)deleteSession.run(tokenHash(previous));
      res.clearCookie(cookieKey,cookieOptions);
      purgeChallenges.run(now);
      const token=randomBytes(32).toString('hex');
      insertChallenge.run(tokenHash(token),user.id,now+challengeLifetime);
      res.cookie(challengeKey,token,{...cookieOptions,maxAge:challengeLifetime});
      return res.status(202).json({challengeRequired:true,question:profile.question});
    }
    startSession(req,res,user.id);
    res.json({username:user.username});
  });
  app.post('/auth/login/verify',sameOrigin,json,rateLimit,async(req,res)=>{
    const token=(req.headers.cookie??'').match(/(?:^|;\s*)traffic_challenge=([a-f0-9]{64})(?:;|$)/)?.[1];
    const answer=typeof req.body?.answer==='string'?normalizeAnswer(req.body.answer):'';
    const key=token?tokenHash(token):null;
    const challenge=key?reserveChallenge.get(key,Date.now()):null;
    if(!challenge){
      res.clearCookie(challengeKey,cookieOptions);
      return res.status(410).json({error:'Doğrulama süresi veya deneme hakkı doldu. Tekrar giriş yap.'});
    }
    const profile=getProfile.get(challenge.user_id);
    if(!profile?.answer_hash||!answer||answer.length>128)return res.status(401).json({error:'Yanıt doğru değil.'});
    const actual=await derive(answer,Buffer.from(profile.answer_salt,'hex'),64);
    if(!timingSafeEqual(actual,Buffer.from(profile.answer_hash,'hex')))return res.status(401).json({error:'Yanıt doğru değil.'});
    if(!consumeChallenge.run(key,Date.now()).changes)return res.status(410).json({error:'Doğrulama artık geçerli değil. Tekrar giriş yap.'});
    res.clearCookie(challengeKey,cookieOptions);
    startSession(req,res,challenge.user_id);
    res.json({username:findUserId.get(challenge.user_id).username});
  });
  app.post('/auth/logout',sameOrigin,(req,res)=>{
    const token=getToken(req);
    if(token)deleteSession.run(tokenHash(token));
    res.clearCookie(cookieKey,cookieOptions).redirect(303,'/giris');
  });
  app.use((req,res,next)=>{
    res.set('Cache-Control','no-store');
    const user=authUser(req);
    if(user){res.locals.user=user;return next();}
    if(req.get('accept')?.includes('text/html'))return res.redirect('/giris');
    res.status(401).json({error:'Giriş yapman gerekiyor.'});
  });
  app.get('/auth/me',(req,res)=>res.json(res.locals.user));
  app.get('/auth/profile',(req,res)=>res.json(readProfile(res.locals.user.id)));
  app.put('/auth/profile',sameOrigin,json,rateLimit,async(req,res)=>{
    const id=res.locals.user.id;
    const fields={firstName:60,middleName:60,lastName:60,phone:32,address:350};
    const values=Object.keys(fields).map(key=>typeof req.body?.[key]==='string'?req.body[key].trim():null);
    if(values.some((value,index)=>value===null||value.length>Object.values(fields)[index])||
      (values[3]&&!/^[+0-9 ()-]{6,32}$/.test(values[3])))
      return res.status(400).json({error:'Profil alanlarını ve telefon numarasını kontrol et.'});
    const change=req.body?.securityAction??'keep';
    if(!['keep','set','remove'].includes(change))return res.status(400).json({error:'Güvenlik seçimi geçersiz.'});
    const prior=getProfile.get(id);
    let question=prior?.question??null, salt=prior?.answer_salt??null, hash=prior?.answer_hash??null;
    if(change!=='keep'){
      const password=req.body?.currentPassword;
      const user=findUserId.get(id);
      if(typeof password!=='string'||password.length<8||password.length>128)
        return res.status(400).json({error:'Güvenlik sorusunu değiştirmek için mevcut şifreni gir.'});
      const actual=await derive(password,Buffer.from(user.salt,'hex'),64);
      if(!timingSafeEqual(actual,Buffer.from(user.secret,'hex')))
        return res.status(401).json({error:'Mevcut şifren doğru değil.'});
      if(change==='remove'){question=null;salt=null;hash=null;}
      else{
        question=typeof req.body?.question==='string'?req.body.question.trim():'';
        const answer=typeof req.body?.answer==='string'?normalizeAnswer(req.body.answer):'';
        if(question.length<5||question.length>120||answer.length<3||answer.length>128)
          return res.status(400).json({error:'Soru 5–120, yanıt 3–128 karakter olmalı.'});
        const bytes=randomBytes(16);
        salt=bytes.toString('hex');
        hash=(await derive(answer,bytes,64)).toString('hex');
      }
    }
    saveProfile.run(id,...values,question,salt,hash);
    if(change!=='keep')dropUserChallenges.run(id);
    res.json(readProfile(id));
  });

  const campaigns=new Set(['deposit-30','deposit-100','loss-10']);
  const listRequests=db.prepare('SELECT campaign, requested_at FROM bonus_requests WHERE user_id=? ORDER BY requested_at');
  const insertRequest=db.prepare('INSERT INTO bonus_requests(user_id,campaign,requested_at) VALUES(?,?,?) ON CONFLICT DO NOTHING');
  function bonusRequests(userId){
    return listRequests.all(userId).map(row=>({campaign:row.campaign,status:'pending',requestedAt:new Date(row.requested_at).toISOString()}));
  }
  app.get('/auth/bonus-requests',(req,res)=>res.json({requests:bonusRequests(res.locals.user.id)}));
  app.post('/auth/bonus-requests',sameOrigin,json,bothBonusMethods);
  function bothBonusMethods(req,res){
    const campaign=req.body?.campaign;
    if(!campaigns.has(campaign))return res.status(400).json({error:'Geçerli bir bonus seç.'});
    const id=res.locals.user.id;
    const result=insertRequest.run(id,campaign,Date.now());
    res.status(result.changes?201:200).json({requests:bonusRequests(id)});
  }
}

