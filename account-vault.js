/* Device-only saved accounts. Supabase continues to manage the active session.
 * Inactive credentials are encrypted with a non-exportable, origin-local key.
 * No passwords, provider tokens or credentials are included in account summaries.
 */
(function (root) {
  "use strict";
  const normalizeEmail = email => String(email || "").trim().toLowerCase();
  const encoder = new TextEncoder(), decoder = new TextDecoder();
  const DB_NAME = "nexus-account-vault-v2";
  let databasePromise, keyPromise, queue = Promise.resolve();
  const STORAGE_TIMEOUT=5000;
  function bounded(promise,message){let timer;return Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(message)),STORAGE_TIMEOUT);})]).finally(()=>clearTimeout(timer));}
  const request = req => new Promise((resolve,reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  function database() {
    if (!databasePromise) databasePromise = new Promise((resolve,reject) => {
      const req = indexedDB.open(DB_NAME,1);
      let settled=false;
      const fail=error=>{if(settled)return;settled=true;clearTimeout(timer);reject(error);};
      const timer=setTimeout(()=>fail(new Error("Account storage took too long to open.")),STORAGE_TIMEOUT);
      req.onupgradeneeded = () => {
        req.result.createObjectStore("keys");
        req.result.createObjectStore("accounts",{keyPath:"id"});
      };
      req.onsuccess = () => {
        const opened=req.result;
        if(settled){opened.close();return;}
        settled=true;clearTimeout(timer);
        opened.onversionchange = () => {opened.close();databasePromise=null;keyPromise=null;};
        resolve(opened);
      };
      req.onerror = () => fail(req.error);
      req.onblocked = () => fail(new Error("Account storage is unavailable."));
    }).catch(error=>{databasePromise=null;throw error;});
    return databasePromise;
  }
  async function transaction(name,mode,work) {
    const db = await database(), tx = db.transaction(name,mode);
    const done = new Promise((resolve,reject)=>{
      tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error||new Error("Account storage failed."));
      tx.onerror=()=>reject(tx.error||new Error("Account storage failed."));
    });
    try {
      // Attach handlers to both promises immediately. A browser can fail or suspend
      // an IndexedDB transaction without ever completing its individual request.
      let resultPromise;
      try{resultPromise=Promise.resolve(work(tx.objectStore(name)));}catch(error){resultPromise=Promise.reject(error);}
      const [result]=await bounded(Promise.all([resultPromise,done]),"Account storage transaction timed out.");
      return result;
    } catch(error) { try{tx.abort();}catch{} throw error; }
  }
  function encryptionKey() {
    if (!keyPromise) keyPromise = (async()=>{
      const existing = await transaction("keys","readonly",s=>request(s.get("device")));
      if (existing) return existing;
      const generated = await bounded(crypto.subtle.generateKey({name:"AES-GCM",length:256},false,["encrypt","decrypt"]),"Account encryption unavailable.");
      // Re-read in a write transaction so two first-time tabs cannot replace each other's key.
      return transaction("keys","readwrite",async s=>{
        const key = await request(s.get("device"));
        if (key) return key;
        await request(s.add(generated,"device"));
        return generated;
      });
    })().catch(error=>{keyPromise=null;throw error;});
    return keyPromise;
  }
  function serial(work) {
    const next=queue.then(work);
    queue=next.catch(()=>{});
    return next;
  }
  function summary(user) {
    const m=user.user_metadata||{}, email=normalizeEmail(user.email), parts=email.split("@");
    return {id:user.id,email,name:String(m.display_name||m.full_name||m.name||parts[0]||"Player").slice(0,80),
      avatar:String(m.photo||m.avatar_url||m.picture||"").slice(0,500),
      emailHint:parts.length===2?(parts[0].slice(0,2)+"•••@"+parts[1]).slice(0,120):""};
  }
  function same(a,b) { return a.id===b.id || !!(a.email&&b.email&&normalizeEmail(a.email)===normalizeEmail(b.email)); }
  function metadata(row) {
    return {id:row.id,email:row.email,name:row.name,avatar:row.avatar,emailHint:row.emailHint,updatedAt:row.updatedAt};
  }
  async function clean(s) {
    const rows = (await request(s.getAll())).sort((a,b)=>b.updatedAt-a.updatedAt);
    const unique=[];
    for(const row of rows) {
      if (!row.id||!row.cipher||!row.iv||unique.some(other=>same(other,row))) {
        await request(s.delete(row.id));continue;
      }
      unique.push(row);
    }
    return unique;
  }
  async function write(session,consent) {
    if(!session?.user?.id || !session.access_token || !session.refresh_token) throw new Error("Sign in again before saving.");
    const data=summary(session.user);
    if(!consent) {
      const exists=await transaction("accounts","readonly",s=>request(s.get(data.id)));
      if(!exists)return false;
    }
    const key=await encryptionKey(), iv=crypto.getRandomValues(new Uint8Array(12));
    const cipher=await bounded(crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:encoder.encode(data.id)},key,
      encoder.encode(JSON.stringify({refresh_token:session.refresh_token}))),"Account encryption unavailable.");
    return transaction("accounts","readwrite",async s=>{
      const rows=await clean(s), own=rows.find(r=>r.id===data.id);
      if(!consent&&!own)return false; // Removing a saved account must win over background refresh.
      const expiresAt=Number(session.expires_at)||0;
      if(own&&own.expiresAt>expiresAt)return true; // Do not replace newer rotated credentials.
      for(const row of rows)if(row.id!==data.id&&same(row,data))await request(s.delete(row.id));
      await request(s.put({...data,iv,cipher,expiresAt,updatedAt:Date.now()}));
      return true;
    });
  }
  async function restore(id) {
    const row=await transaction("accounts","readonly",s=>request(s.get(id)));
    if(!row)return null;
    const key=await encryptionKey();
    const plain=await bounded(crypto.subtle.decrypt({name:"AES-GCM",iv:row.iv,additionalData:encoder.encode(id)},key,row.cipher),"Account decryption unavailable.");
    const data=JSON.parse(decoder.decode(plain));
    if(typeof data.refresh_token!=="string")throw new Error("Saved session is unavailable.");
    return data;
  }
  const vault={
    normalizeEmail,summary,same,
    list:()=>serial(async()=>{
      // Legacy v1 contained automatically added display-only records, not restorable sessions.
      // They cannot be safely migrated without obtaining permission and a genuine session.
      try{localStorage.removeItem("nexus-saved-accounts-v1");}catch{}
      return transaction("accounts","readwrite",async s=>(await clean(s)).map(metadata));
    }),
    save:session=>serial(()=>write(session,true)),
    sync:session=>serial(()=>session?.user?write(session,false):false),
    remove:id=>serial(()=>transaction("accounts","readwrite",s=>request(s.delete(id)))),
    // Return only a status; decrypted credentials never leave this module except as
    // inputs to the Supabase Auth SDK. Validate in an isolated nonpersistent client.
    async switchTo(id,previousId,activeAuth,validationAuth) {
      if(id===previousId)return "active";
      const credentials=await serial(()=>restore(id));
      if(!credentials)return "expired";
      const verified=await validationAuth.refreshSession({refresh_token:credentials.refresh_token});
      if(verified.error||!verified.data.session||verified.data.session.user?.id!==id){
        if(!verified.error||[400,401,403].includes(verified.error.status)){
          await vault.remove(id);return "expired";
        }
        return "retry";
      }
      // Save the newly rotated refresh credential before setting the primary session.
      if(!await vault.sync(verified.data.session))return "expired";
      const latest=await activeAuth.getSession();
      if(latest.error||latest.data.session?.user?.id!==previousId)return "retry";
      const {data,error}=await activeAuth.setSession({
        access_token:verified.data.session.access_token,refresh_token:verified.data.session.refresh_token
      });
      if(error||data.user?.id!==id)return "retry";
      // The verified credentials are already saved; a subsequent write failure must
      // not prevent the UI from reloading into the successfully switched account.
      await vault.sync(data.session).catch(()=>{});
      return "switched";
    }
  };
  root.NexusAccountVault=vault;
})(window);
