import { DatabaseSync } from 'node:sqlite';
import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const hash = value => createHash('sha256').update(value).digest('hex');
const safeEqual = (a,b) => {
  const x=Buffer.from(String(a)); const y=Buffer.from(String(b));
  return x.length===y.length && timingSafeEqual(x,y);
};
export function addAdmin(app,{database=process.env.AUTH_DB_PATH??'data/accounts.sqlite',secure=process.env.NODE_ENV==='production'}={}) {
  if(database!==':memory:') mkdirSync(dirname(resolve(database)),{recursive:true});
  const db=new DatabaseSync(database);
  db.exec(`
    PRAGMA foreign_keys=ON;
    PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS admin_users(id INTEGER PRIMARY KEY,username TEXT NOT NULL UNIQUE,salt TEXT NOT NULL,secret TEXT NOT NULL,role TEXT NOT NULL DEFAULT 'owner',created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS admin_sessions(token_hash TEXT PRIMARY KEY,admin_id INTEGER NOT NULL REFERENCES admin_users(id),expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS wallets(user_id INTEGER PRIMARY KEY REFERENCES users(id),balance INTEGER NOT NULL DEFAULT 0 CHECK(balance>=0),updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS wallet_ledger(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id),kind TEXT NOT NULL,amount INTEGER NOT NULL,reference TEXT UNIQUE,reason TEXT NOT NULL,admin_id INTEGER,created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS wallet_ledger_user_time ON wallet_ledger(user_id,created_at DESC);
    CREATE TABLE IF NOT EXISTS payment_orders(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id),provider TEXT NOT NULL DEFAULT 'manual-verification',provider_ref TEXT UNIQUE,amount_minor INTEGER NOT NULL CHECK(amount_minor>0),currency TEXT NOT NULL,coins INTEGER NOT NULL CHECK(coins>0),status TEXT NOT NULL CHECK(status IN ('pending','paid','refunded','rejected')),created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS support_tickets(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id),subject TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','assigned','closed')),assigned_to INTEGER REFERENCES admin_users(id),created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS support_messages(id INTEGER PRIMARY KEY,ticket_id INTEGER NOT NULL REFERENCES support_tickets(id),sender_type TEXT NOT NULL CHECK(sender_type IN ('user','admin')),sender_id INTEGER NOT NULL,body TEXT NOT NULL,created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS admin_audit(id INTEGER PRIMARY KEY,admin_id INTEGER NOT NULL REFERENCES admin_users(id),action TEXT NOT NULL,target TEXT NOT NULL,details TEXT NOT NULL,created_at INTEGER NOT NULL);
  `);
  const adminName=process.env.ADMIN_USERNAME?.trim();
  const adminPassword=process.env.ADMIN_PASSWORD;
  if(adminName && adminPassword && adminPassword.length>=16 && !db.prepare('SELECT id FROM admin_users WHERE username=?').get(adminName)){
    const salt=randomBytes(16); const secret=scryptSync(adminPassword,salt,64);
    db.prepare('INSERT INTO admin_users(username,salt,secret,role,created_at) VALUES(?,?,?,?,?)').run(adminName,salt.toString('hex'),secret.toString('hex'),'owner',Date.now());
  }
  const cookie={httpOnly:true,sameSite:'strict',secure,path:'/'};
  const tokenFrom=req=>(req.headers.cookie??'').match(/(?:^|;\s*)tp_admin=([a-f0-9]{64})(?:;|$)/)?.[1];
  const current=req=>{const t=tokenFrom(req);return t?db.prepare('SELECT a.id,a.username,a.role FROM admin_sessions s JOIN admin_users a ON a.id=s.admin_id WHERE s.token_hash=? AND s.expires>?').get(hash(t),Date.now()):null;};
  const audit=(adminId,action,target,details)=>db.prepare('INSERT INTO admin_audit(admin_id,action,target,details,created_at) VALUES(?,?,?,?,?)').run(adminId,action,target,JSON.stringify(details),Date.now());
  const guard=(req,res,next)=>{res.set('Cache-Control','no-store');const a=current(req);if(!a)return res.status(401).json({error:'Yönetici oturumu gerekli.'});res.locals.admin=a;next();};
  const sameOrigin=(req,res,next)=>{const origin=req.get('origin');if(req.get('sec-fetch-site')==='cross-site')return res.sendStatus(403);if(origin){try{if(new URL(origin).host!==req.get('host'))return res.sendStatus(403);}catch{return res.sendStatus(403);}}next();};
  app.get('/admin',(req,res)=>res.sendFile(new URL('./public/admin.html',import.meta.url).pathname));
  app.post('/admin/api/login',sameOrigin, (req,res)=>{
    if(!adminName || !adminPassword || adminPassword.length<16)return res.status(503).json({error:'Admin hesabı için ADMIN_USERNAME ve en az 16 karakterli ADMIN_PASSWORD ortam değişkenlerini ayarla.'});
    let body='';req.setEncoding('utf8');req.on('data',c=>{body+=c;if(body.length>4096)req.destroy();});req.on('end',()=>{
      let data;try{data=JSON.parse(body)}catch{return res.status(400).json({error:'Geçersiz istek.'});}
      const row=db.prepare('SELECT * FROM admin_users WHERE username=?').get(String(data.username??''));
      const salt=row?Buffer.from(row.salt,'hex'):Buffer.alloc(16);
      const candidate=scryptSync(String(data.password??''),salt,64);
      if(!row||!safeEqual(candidate.toString('hex'),row.secret))return res.status(401).json({error:'Yönetici bilgileri hatalı.'});
      const token=randomBytes(32).toString('hex');db.prepare('INSERT INTO admin_sessions(token_hash,admin_id,expires) VALUES(?,?,?)').run(hash(token),row.id,Date.now()+8*60*60*1000);
      res.cookie('tp_admin',token,{...cookie,maxAge:8*60*60*1000});res.json({username:row.username,role:row.role});
    });
  });
  app.post('/admin/api/logout',sameOrigin,guard,(req,res)=>{const t=tokenFrom(req);if(t)db.prepare('DELETE FROM admin_sessions WHERE token_hash=?').run(hash(t));res.clearCookie('tp_admin',cookie).json({ok:true});});
  app.get('/admin/api/me',guard,(req,res)=>res.json(res.locals.admin));
  app.get('/admin/api/dashboard',guard,(req,res)=>{
    const count=sql=>db.prepare(sql).get().n;
    res.json({users:count('SELECT count(*) n FROM users'),wallets:count('SELECT count(*) n FROM wallets'),coins:db.prepare('SELECT coalesce(sum(balance),0) n FROM wallets').get().n,purchases:count("SELECT count(*) n FROM payment_orders WHERE status='paid'"),pending:count("SELECT count(*) n FROM payment_orders WHERE status='pending'"),openTickets:count("SELECT count(*) n FROM support_tickets WHERE status!='closed'"),recent:db.prepare('SELECT l.id,l.user_id,u.username,l.kind,l.amount,l.reason,l.created_at FROM wallet_ledger l JOIN users u ON u.id=l.user_id ORDER BY l.id DESC LIMIT 12').all()});
  });
  app.get('/admin/api/users',guard,(req,res)=>{
    const q=String(req.query.q??'').slice(0,80);
    res.json(db.prepare(`SELECT u.id,u.username,p.first_name,p.last_name,coalesce(w.balance,0) balance FROM users u LEFT JOIN profiles p ON p.user_id=u.id LEFT JOIN wallets w ON w.user_id=u.id WHERE u.username LIKE ? OR u.login LIKE ? ORDER BY u.id DESC LIMIT 100`).all('%'+q+'%','%'+q+'%'));
  });
  app.post('/admin/api/wallet/adjust',sameOrigin,guard,(req,res)=>{
    let body='';req.setEncoding('utf8');req.on('data',c=>{body+=c;if(body.length>4096)req.destroy();});req.on('end',()=>{
      let x;try{x=JSON.parse(body)}catch{return res.status(400).json({error:'Geçersiz istek.'});}
      const userId=Number(x.userId),amount=Number(x.amount),reason=String(x.reason??'').trim();
      if(!Number.isSafeInteger(userId)||!Number.isSafeInteger(amount)||amount===0||Math.abs(amount)>1000000||reason.length<5||reason.length>240)return res.status(400).json({error:'Kullanıcı, jeton miktarı ve en az 5 karakterli gerekçe gerekli.'});
      if(!db.prepare('SELECT id FROM users WHERE id=?').get(userId))return res.status(404).json({error:'Kullanıcı bulunamadı.'});
      const ref='admin:'+randomBytes(16).toString('hex'),now=Date.now();
      try{db.exec('BEGIN IMMEDIATE');db.prepare('INSERT INTO wallets(user_id,balance,updated_at) VALUES(?,0,?) ON CONFLICT(user_id) DO NOTHING').run(userId,now);
        const old=db.prepare('SELECT balance FROM wallets WHERE user_id=?').get(userId).balance;
        if(old+amount<0)throw new Error('Bakiye eksiye düşemez.');
        db.prepare('UPDATE wallets SET balance=balance+?,updated_at=? WHERE user_id=?').run(amount,now,userId);
        db.prepare('INSERT INTO wallet_ledger(user_id,kind,amount,reference,reason,admin_id,created_at) VALUES(?,?,?,?,?,?,?)').run(userId,'admin_adjustment',amount,ref,reason,res.locals.admin.id,now);
        audit(res.locals.admin.id,'wallet_adjust',String(userId),{amount,reason});db.exec('COMMIT');
        res.json({ok:true,balance:old+amount});
      }catch(e){try{db.exec('ROLLBACK')}catch{}res.status(400).json({error:e.message||'İşlem yapılamadı.'});}
    });
  });
  app.get('/admin/api/finance',guard,(req,res)=>{
    res.json({orders:db.prepare(`SELECT o.*,u.username FROM payment_orders o JOIN users u ON u.id=o.user_id ORDER BY o.id DESC LIMIT 100`).all(),ledger:db.prepare(`SELECT l.*,u.username FROM wallet_ledger l JOIN users u ON u.id=l.user_id ORDER BY l.id DESC LIMIT 100`).all()});
  });
  app.post('/admin/api/payments/record',sameOrigin,guard,(req,res)=>{
    let body='';req.setEncoding('utf8');req.on('data',c=>{body+=c;if(body.length>4096)req.destroy();});req.on('end',()=>{
      let x;try{x=JSON.parse(body)}catch{return res.status(400).json({error:'Geçersiz istek.'});}
      const userId=Number(x.userId),amountMinor=Number(x.amountMinor),coins=Number(x.coins),currency=String(x.currency??'TRY').toUpperCase(),providerRef=String(x.providerRef??'').trim();
      if(!Number.isSafeInteger(userId)||!Number.isSafeInteger(amountMinor)||amountMinor<1||!Number.isSafeInteger(coins)||coins<1||coins>10000000||!/^[A-Z]{3}$/.test(currency)||providerRef.length<3||providerRef.length>120)return res.status(400).json({error:'Ödeme doğrulama bilgilerini kontrol et.'});
      const now=Date.now();
      try{db.exec('BEGIN IMMEDIATE');const order=db.prepare("INSERT INTO payment_orders(user_id,provider_ref,amount_minor,currency,coins,status,created_at,updated_at) VALUES(?,?,?,?,?,'paid',?,?)").run(userId,providerRef,amountMinor,currency,coins,now,now);
        db.prepare('INSERT INTO wallets(user_id,balance,updated_at) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET balance=balance+excluded.balance,updated_at=excluded.updated_at').run(userId,coins,now);
        db.prepare("INSERT INTO wallet_ledger(user_id,kind,amount,reference,reason,admin_id,created_at) VALUES(?,'purchase',?,?,?,?,?)").run(userId,coins,'payment:'+providerRef,'Manuel olarak doğrulanmış ödeme',res.locals.admin.id,now);
        audit(res.locals.admin.id,'payment_record',String(order.lastInsertRowid),{userId,amountMinor,currency,coins,providerRef});db.exec('COMMIT');res.status(201).json({ok:true,orderId:order.lastInsertRowid});
      }catch(e){try{db.exec('ROLLBACK')}catch{}res.status(400).json({error:e.message.includes('UNIQUE')?'Bu ödeme referansı daha önce işlendi.':'Ödeme kaydı oluşturulamadı.'});}
    });
  });
  app.post('/admin/api/payments/:id/refund',sameOrigin,guard,(req,res)=>{
    let body='';req.setEncoding('utf8');req.on('data',c=>{body+=c;if(body.length>4096)req.destroy();});req.on('end',()=>{
      let x;try{x=JSON.parse(body)}catch{return res.status(400).json({error:'Geçersiz istek.'});}
      const reason=String(x.reason??'').trim(),id=Number(req.params.id);
      if(reason.length<5||reason.length>240)return res.status(400).json({error:'İade gerekçesi gerekli.'});
      try{db.exec('BEGIN IMMEDIATE');const order=db.prepare("SELECT * FROM payment_orders WHERE id=? AND status='paid'").get(id);if(!order)throw new Error('Ödeme bulunamadı veya zaten iade edilmiş.');
        const wallet=db.prepare('SELECT balance FROM wallets WHERE user_id=?').get(order.user_id);
        if(!wallet||wallet.balance<order.coins)throw new Error('Jetonlar harcanmış. Önce destek incelemesi yap; otomatik bakiye düşümü güvenli değil.');
        db.prepare("UPDATE wallets SET balance=balance-?,updated_at=? WHERE user_id=?").run(order.coins,Date.now(),order.user_id);
        db.prepare("UPDATE payment_orders SET status='refunded',updated_at=? WHERE id=?").run(Date.now(),id);
        db.prepare("INSERT INTO wallet_ledger(user_id,kind,amount,reference,reason,admin_id,created_at) VALUES(?,'refund',?,?,?,?,?)").run(order.user_id,-order.coins,'refund:'+id,reason,res.locals.admin.id,Date.now());
        audit(res.locals.admin.id,'refund_record',String(id),{reason,coins:order.coins,externalRefundRequired:true});db.exec('COMMIT');
        res.json({ok:true,externalRefundRequired:true,message:'Jetonlar geri alındı. Gerçek para iadesini ödeme sağlayıcısında ayrıca tamamla.'});
      }catch(e){try{db.exec('ROLLBACK')}catch{}res.status(400).json({error:e.message});}
    });
  });
  app.get('/admin/api/support',guard,(req,res)=>res.json(db.prepare(`SELECT t.*,u.username,a.username assigned_username,(SELECT body FROM support_messages m WHERE m.ticket_id=t.id ORDER BY m.id DESC LIMIT 1) last_message FROM support_tickets t JOIN users u ON u.id=t.user_id LEFT JOIN admin_users a ON a.id=t.assigned_to ORDER BY CASE t.status WHEN 'open' THEN 0 WHEN 'assigned' THEN 1 ELSE 2 END,t.updated_at DESC LIMIT 100`).all()));
  app.get('/admin/api/support/:id/messages',guard,(req,res)=>res.json(db.prepare('SELECT * FROM support_messages WHERE ticket_id=? ORDER BY id').all(Number(req.params.id))));
  app.post('/admin/api/support/:id/reply',sameOrigin,guard,(req,res)=>{
    let body='';req.setEncoding('utf8');req.on('data',c=>{body+=c;if(body.length>4096)req.destroy();});req.on('end',()=>{
      let x;try{x=JSON.parse(body)}catch{return res.status(400).json({error:'Geçersiz istek.'});}
      const message=String(x.message??'').trim(),id=Number(req.params.id);if(message.length<1||message.length>2000)return res.status(400).json({error:'Mesaj 1–2000 karakter olmalı.'});
      if(!db.prepare('SELECT id FROM support_tickets WHERE id=?').get(id))return res.status(404).json({error:'Destek talebi bulunamadı.'});
      db.prepare("INSERT INTO support_messages(ticket_id,sender_type,sender_id,body,created_at) VALUES(?,'admin',?,?,?)").run(id,res.locals.admin.id,message,Date.now());
      db.prepare("UPDATE support_tickets SET status='assigned',assigned_to=?,updated_at=? WHERE id=?").run(res.locals.admin.id,Date.now(),id);audit(res.locals.admin.id,'support_reply',String(id),{});res.json({ok:true});
    });
  });
  app.get('/admin/api/audit',guard,(req,res)=>res.json(db.prepare('SELECT a.*,u.username FROM admin_audit a JOIN admin_users u ON u.id=a.admin_id ORDER BY a.id DESC LIMIT 100').all()));
}
