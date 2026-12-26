import { cloudCall } from './cloud-records.js';

const hex = buffer => Array.from(new Uint8Array(buffer), n => n.toString(16).padStart(2,'0')).join('');
const algorithm = {name:'ECDSA',namedCurve:'P-256'};

// Stable across plugin versions. Only the public key leaves this profile.
async function localKey(win, code) {
  const db = await new Promise((resolve,reject) => {
    const req = win.indexedDB.open('sgs-xs-device',1);
    req.onupgradeneeded = () => req.result.createObjectStore('keys');
    req.onerror = () => reject(req.error);
    req.onsuccess = () => resolve(req.result);
  });
  try {
    // Generate outside the transaction, then arbitrate concurrent first opens
    // in a single read-write transaction before using either candidate.
    const lookup = candidate => new Promise((resolve,reject) => {
      const tx = db.transaction('keys',candidate ? 'readwrite' : 'readonly');
      const keys = tx.objectStore('keys'), req = keys.get(code);
      req.onsuccess = () => { if (!req.result && candidate) keys.add(candidate,code); };
      tx.oncomplete = () => resolve(req.result || candidate);
      tx.onabort = () => reject(tx.error);
    });
    return await lookup() || await lookup(await win.crypto.subtle.generateKey(algorithm,false,['sign','verify']));
  } finally { db.close(); }
}

export async function deviceLogin(ctx, account, signal, valid, prompt) {
  if (!/^[1-9]\d{0,9}$/.test(String(account)) || +account > 0xffffffff)
    throw Error('请先登录游戏，再开启云端玄算');
  const code = String(account).padStart(10,'0'), proof = {toolbox:code};
  const win = ctx.window;
  let key;
  if (win.indexedDB && win.crypto?.subtle) {
    try {
      key = await localKey(win,code);
      proof.device = hex(await win.crypto.subtle.exportKey('spki',key.publicKey));
    } catch { throw Error('请允许工具箱使用本机存储后重试'); }
  }
  if (!valid()) return;
  const {challenge,poll,suffix,alias} = await cloudCall(ctx,null,'login',[proof],signal);
  if (!valid()) return;
  if (!/^[a-f0-9]{16}$/.test(challenge) || !/^[a-f0-9]{64}$/.test(poll) || suffix !== code.slice(-4))
    throw Error('请核对账号尾号并重新配对');
  let credential = poll;
  if (key) {
    const payload = new TextEncoder().encode('xs-device-v1/'+code+'/'+challenge+'/'+poll);
    const signature = hex(await win.crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key.privateKey,payload));
    credential = {poll,signature};
  }
  let shown = false;
  while (valid()) {
    if (key || shown) {
      const value = await cloudCall(ctx,null,'poll',[challenge,credential],signal);
      if (!valid()) return;
      if (!value.pending) {
        if (!/^[a-f0-9]{64}$/.test(value.session)) throw Error('请重新配对云端服务');
        return value.session;
      }
    }
    if (!prompt) throw Error('请重新开启云端玄算并确认设备');
    if (!shown) {
      const time = new Date(Date.now()+28800000).toISOString().slice(11,16);
      const command = '云端绑定 ' + (/^[A-Z]{2}$/.test(alias) ? alias : challenge);
      prompt({busy:true,command,status:'云端登录 · 尾号 ' + suffix + ' · 北京时间 ' + time +
        (key ? '。本机只需确认一次。' : '。当前环境仅支持临时登录。') +
        '仅确认本人申请，两分钟内用本人的 QQ 在群里 @魔孙权 发送「' + command + '」'});
      shown = true;
    }
    await new Promise(resolve => setTimeout(resolve,2000));
  }
}
