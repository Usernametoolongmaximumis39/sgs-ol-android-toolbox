import jsQR from 'jsqr';
import { readSyncQrCode } from '@toolbox/src/shared/sync-qr-code.js';
import { mountManualBinding } from './cloud-binding.mjs';
import { createIcon } from './ui/icons.mjs';

function cameraError(error, android) {
  return ({
    NotAllowedError: android ? '摄像头权限未获允许。请在 Android 系统设置中允许游戏或当前客户端使用相机后重试。'
      : '摄像头权限未获允许。请在游戏页面的权限设置中允许使用相机后重试。',
    NotFoundError: '没有检测到摄像头。',
    NotReadableError: '摄像头无法打开。请关闭其他正在使用摄像头的应用后重试。',
    SecurityError: '当前游戏容器限制了摄像头访问。',
  })[error?.name] || '摄像头暂时不可用，请重试。';
}

function isSyncQrCode(code) {
  try { readSyncQrCode(code); return true; } catch { return false; }
}

function decodeFrame(ctx, width, height, inversionAttempts) {
  return jsQR(ctx.getImageData(0, 0, width, height).data, width, height, { inversionAttempts })?.data;
}

async function decodeImage(window, file) {
  const image = await window.createImageBitmap(file);
  try {
    const canvas = window.document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('image_canvas_unavailable');
    const longest = Math.max(image.width, image.height);
    for (const target of [960, 1920]) {
      const limit = Math.min(longest, target);
      const width = Math.max(1, Math.round(image.width * limit / longest));
      const height = Math.max(1, Math.round(image.height * limit / longest));
      canvas.width = width;
      canvas.height = height;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(image, 0, 0, width, height);
      const code = decodeFrame(ctx, width, height, 'attemptBoth');
      if (code || limit === longest) return code;
    }
  } finally { image.close(); }
}

export function mountCloud(window, element, pane, cloud, { ledger, matches, onCamera } = {}) {
  const { document, navigator } = window;
  const android = /Android/i.test(navigator.userAgent);
  const section = element('section', 'section-block record-section sync-section');
  const heading = element('div', 'record-heading');
  const identity = element('div', 'sync-identity');
  const accountLabel = element('span', 'record-note');
  const state = element('strong', 'sync-state');
  const address = element('p', 'record-note sync-address');
  const hint = element('p', 'record-note');
  const message = element('p', 'sync-message');
  message.setAttribute('role', 'status');
  identity.append(accountLabel, state);
  heading.append(element('h2', 'section-heading', '同步状态'), identity);

  const actions = element('div', 'sync-actions');
  const scan = element('button', 'sync-primary');
  const pickImage = element('button', 'sync-secondary', android ? '从相册选择' : '选择图片文件');
  const imageInput = element('input');
  imageInput.type = 'file';
  imageInput.accept = 'image/*';
  imageInput.hidden = true;
  const manualButton = element('button', 'sync-secondary', '手动绑定');
  const close = element('button', 'record-link', '关闭相机');
  const disconnect = element('button', 'record-link', '断开同步');
  const rebind = element('button', 'record-link', '使用主账号凭据重新绑定');
  const reveal = element('button', 'record-link', '显示六位查看码');
  const copyRecovery = element('button', 'record-link', '复制公共恢复凭据');
  const syncPass = element('output', 'sync-pass');
  syncPass.setAttribute('aria-label', '六位查看码');
  const transfers = element('div', 'sync-actions sync-transfers');
  const upload = element('button', 'sync-secondary', '上传本机记录');
  const download = element('button', 'sync-secondary', '下载云端记录');
  for (const control of [scan, pickImage, manualButton, close, disconnect, rebind, reveal, copyRecovery, upload, download]) control.type = 'button';
  scan.append(createIcon(document, 'scan'), element('span', '', '扫码绑定'));
  actions.append(scan, close, pickImage, manualButton, reveal, syncPass, copyRecovery, rebind, disconnect);
  transfers.append(download, upload);
  const recoveryOutput = element('textarea', 'record-input sync-recovery-output');
  recoveryOutput.setAttribute('aria-label', '当前账号的公共恢复凭据');
  recoveryOutput.rows = 3;
  recoveryOutput.readOnly = true;
  recoveryOutput.hidden = true;

  const join = element('form', 'sync-join');
  const passLabel = element('label', 'record-note', '原六位查看码');
  const pass = element('input', 'record-input');
  pass.type = 'password';
  pass.autocomplete = 'off';
  pass.maxLength = 6;
  pass.required = true;
  passLabel.append(pass);
  const submit = element('button', 'sync-primary', '继续绑定');
  submit.type = 'submit';
  const rescan = element('button', 'record-link', '重新扫码');
  rescan.type = 'button';
  const joinActions = element('div', 'sync-actions');
  joinActions.append(submit, rescan);
  join.append(passLabel, joinActions);
  join.hidden = true;

  const camera = element('div', 'sync-camera');
  camera.hidden = true;
  const video = element('video');
  video.playsInline = true;
  video.muted = true;
  video.autoplay = true;
  video.setAttribute('aria-label', '扫码相机预览');
  camera.append(video, element('div', 'sync-finder'));
  const detach = element('div', 'sync-confirm');
  detach.setAttribute('role', 'alertdialog');
  detach.setAttribute('aria-label', '确认解除私有绑定');
  const detachActions = element('div', 'sync-actions');
  const confirmDetach = element('button', 'sync-secondary is-danger', '确认解除');
  const cancelDetach = element('button', 'sync-secondary', '取消');
  confirmDetach.type = cancelDetach.type = 'button';
  detachActions.append(confirmDetach, cancelDetach);
  detach.append(element('p', 'sync-message', '解除后，本机将停止同步此私有服务器上的所有已绑定账号。'), detachActions);
  detach.hidden = true;
  const { managed, backup } = cloud ?? {};
  section.append(heading, address, hint, transfers, actions, imageInput, recoveryOutput, camera, join, detach);
  const windows = (navigator.userAgentData?.platform || navigator.platform || '').startsWith('Win');
  const manual = mountManualBinding(element, section, managed, { run, bind: bindAccount, windows });
  manualButton.setAttribute('aria-controls', 'remake-manual-binding');
  rebind.setAttribute('aria-controls', 'remake-manual-binding');
  section.append(message);
  pane.append(section);
  let activation = 0, active = false, cameraSession = null, operation = false, account = '', info = '', issue = false, joinCode = '', timer, disposed = false;
  let imageSelection = null;
  let passVisible = false, manualView = '';
  let detaching = false, stage = '';
  let transferring;

  function notice(text = '', error = false) { info = text; issue = error; render(); }

  function clearManual() { manualView = ''; manual.reset(); }

  function clearReadouts() {
    passVisible = false;
    recoveryOutput.value = '';
    recoveryOutput.hidden = true;
  }

  let lastPoll;
  function poll() {
    if (!active || disposed || document.hidden) return;
    const status = managed?.status();
    const fields = [status?.accountId, status?.origin, status?.connected, status?.signedIn, status?.public,
      status?.privateInstallation, status?.joinError, passVisible && status?.password, backup?.busy, backup?.error,
      backup?.canUpload?.(account), available(ledger), available(matches)];
    if (lastPoll && fields.every((value, index) => value === lastPoll[index])) return;
    render();
    lastPoll = fields;
  }
  function render() {
    if (disposed) return;
    lastPoll = undefined;
    const status = managed?.status();
    if ((status?.accountId ?? '') !== account) {
      stopCamera();
      imageSelection = null;
      account = status?.accountId ?? '';
      info = '';
      issue = false;
      joinCode = pass.value = '';
      detaching = false;
      clearManual();
      clearReadouts();
    }
    if (!status?.connected || !status.privateInstallation) detaching = false;
    // Show one step at a time. A phone sheet has no room for the whole flow.
    const manualVisible = status?.signedIn && (manualView === 'manual' && !status.connected
      || manualView === 'rebind' && status.connected && !status.public);
    const next = cameraSession ? 'camera' : joinCode && !status?.connected ? 'join' : detaching ? 'detach'
      : manualVisible ? 'manual' : 'home';
    if (stage !== next) {
      if ((stage === 'camera') !== (next === 'camera')) onCamera?.(next === 'camera');
      stage = section.dataset.stage = next;
    }
    const home = stage === 'home';
    state.textContent = !managed ? '暂不可用' : status.connected ? '已绑定' : !status.signedIn ? '等待登录' : '未绑定';
    state.classList.toggle('is-connected', Boolean(status?.connected));
    accountLabel.textContent = account ? `账号 ${account}` : '';
    accountLabel.hidden = !account;
    address.textContent = status?.origin || '';
    address.hidden = !status?.origin || !home;
    hint.hidden = !home;
    heading.hidden = stage === 'camera';
    detach.hidden = stage !== 'detach';
    confirmDetach.disabled = cancelDetach.disabled = operation;
    hint.textContent = !managed ? '请在官方重制版游戏页使用云同步。' : status.connected ? '自动同步账本与已核实战绩。'
      : !status.signedIn ? '登录游戏后可绑定同步服务器。' : '可用相机或二维码图片绑定，也可使用地址或凭据手动绑定。';
    transfers.hidden = !status?.connected || !home;
    download.disabled = operation || Boolean(backup?.busy);
    upload.disabled = download.disabled || !(backup?.canUpload?.(account) && (available(ledger) || available(matches)));
    upload.title = upload.disabled && !download.disabled ? '需要先完成首次云端下载，且本机有可用的记录模块' : '';
    scan.hidden = Boolean(status?.connected) || !home;
    manualButton.hidden = Boolean(status?.connected) || !home && stage !== 'manual';
    manualButton.textContent = stage === 'manual' ? '‹ 返回' : '手动绑定';
    pickImage.hidden = Boolean(status?.connected) || !home && stage !== 'camera';
    const readingImage = Boolean(imageSelection?.reading);
    scan.disabled = pickImage.disabled = manualButton.disabled = operation || readingImage || !status?.signedIn;
    manualButton.setAttribute('aria-expanded', String(manualView === 'manual'));
    close.hidden = !cameraSession;
    disconnect.hidden = !status?.connected || !home;
    disconnect.disabled = operation;
    disconnect.textContent = status?.privateInstallation ? '解除本机私有绑定' : '断开同步';
    rebind.hidden = !status?.connected || status.public || !home && stage !== 'manual';
    rebind.disabled = operation;
    rebind.textContent = stage === 'manual' ? '‹ 返回' : '使用主账号凭据重新绑定';
    rebind.setAttribute('aria-expanded', String(manualView === 'rebind'));
    reveal.hidden = !status?.public || !home;
    copyRecovery.hidden = !status?.public || !home;
    copyRecovery.disabled = operation;
    reveal.textContent = passVisible ? '隐藏六位查看码' : '显示六位查看码';
    syncPass.hidden = !status?.public || !passVisible || !home;
    syncPass.value = syncPass.hidden ? '' : status.password;
    actions.hidden = [...actions.children].every(control => control.hidden);
    join.hidden = stage !== 'join';
    submit.disabled = rescan.disabled = pass.disabled = operation || readingImage;
    manual.render(stage === 'manual' ? manualView : '', operation);
    const error = issue || !info && Boolean(status?.connected ? backup.error : status?.joinError);
    const text = info || (status?.connected ? (backup.error || (backup.busy ? '正在同步云端记录…' : '')) : status?.joinError) || '';
    if (message.textContent !== text) message.textContent = text;
    message.hidden = !text;
    message.classList.toggle('is-error', error);
  }

  function stopCamera() {
    const session = cameraSession;
    cameraSession = null;
    if (session) {
      window.clearTimeout(session.timer);
      session.stream?.getTracks().forEach(track => track.stop());
    }
    video.srcObject = null;
    camera.hidden = true;
  }

  async function run(work, pending, complete, onError) {
    const expected = account;
    if (!expected || operation || disposed) return;
    if (managed?.status().accountId !== expected) { render(); return; }
    operation = true;
    notice(pending);
    try {
      const result = await work(expected);
      if (!disposed && managed.status().accountId === expected) notice(complete(result, expected));
    } catch (error) {
      if (!disposed && managed.status().accountId === expected) {
        onError?.(error);
        notice(error.message, true);
        if (active && manualView) message.scrollIntoView({ block: 'nearest' });
      }
    } finally { operation = false; render(); }
  }

  function bindAccount(work, onError, pending = '正在绑定…') {
    return run(work, pending, (_result, expected) => {
      joinCode = pass.value = '';
      clearManual();
      backup.login(expected);
      return '绑定成功。';
    }, onError);
  }

  function bindScan(code, password) {
    stopCamera();
    const expected = activation;
    return bindAccount(() => managed.bindQr(code, password), error => {
      if (!active || activation !== expected) return;
      if (error.canJoinFromScan) joinCode = code;
      if (['scan_expired', 'scan_used'].includes(error.code)) joinCode = pass.value = '';
    }, password === undefined ? '已识别二维码，正在绑定…' : '正在验证六位查看码…');
  }

  function openImagePicker() {
    render();
    if (!active || pickImage.disabled || pickImage.hidden) return;
    imageSelection = { account };
    if (cameraSession) { stopCamera(); notice(); }
    imageInput.value = '';
    imageInput.click();
  }

  async function readSelectedImage() {
    const file = imageInput.files?.[0];
    imageInput.value = '';
    const selection = imageSelection;
    if (!file || !selection || !active || operation || selection.reading) return;
    const isCurrent = () => {
      const status = managed.status();
      return imageSelection === selection && active && !disposed && !operation && status.accountId === selection.account && !status.connected;
    };
    if (!isCurrent()) return;
    selection.reading = true;
    clearManual();
    notice('正在识别图片中的二维码…');
    let code;
    try {
      code = await decodeImage(window, file);
      if (!isCurrent()) return;
    } catch {
      if (isCurrent()) notice('无法读取这张图片，请选择 PNG 或 JPG 图片。', true);
      return;
    } finally {
      if (imageSelection === selection) { imageSelection = null; render(); }
    }
    if (!code) { notice('图片中没有识别到二维码，请选择清晰、完整的二维码图片。', true); return; }
    if (!isSyncQrCode(code)) { notice('请选择云同步服务器生成的绑定二维码图片。', true); return; }
    joinCode = pass.value = '';
    void bindScan(code);
  }

  async function openCamera() {
    render();
    const { signedIn, accountId, connected } = managed?.status() ?? {};
    if (!signedIn || connected || cameraSession || operation || imageSelection?.reading) return;
    imageSelection = null;
    clearManual();
    if (!navigator.mediaDevices?.getUserMedia) {
      notice(android ? '当前 Android 游戏容器未提供摄像头权限。请检查应用相机权限及游戏页面是否支持摄像头。'
        : '当前游戏页面无法请求相机，请通过支持相机的 HTTPS 游戏页面重试。', true);
      return;
    }
    const session = cameraSession = {};
    notice('正在请求摄像头权限…');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } });
      if (cameraSession !== session || !active || managed.status().accountId !== accountId) {
        stream.getTracks().forEach(track => track.stop());
        if (cameraSession === session) { stopCamera(); notice(); }
        return;
      }
      session.stream = stream;
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('camera_canvas_unavailable');
      video.srcObject = stream;
      camera.hidden = false;
      await video.play();
      if (cameraSession !== session) return;
      notice('请将服务器的绑定二维码对准取景框。');
      function scanFrame() {
        if (cameraSession !== session) return;
        if (managed.status().accountId !== accountId || document.hidden || !stream.active) {
          stopCamera(); notice(); return;
        }
        try {
          if (video.readyState >= 2 && video.videoWidth && video.videoHeight) {
            const ratio = Math.min(1, 720 / Math.max(video.videoWidth, video.videoHeight));
            const width = Math.round(video.videoWidth * ratio), height = Math.round(video.videoHeight * ratio);
            if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
            ctx.drawImage(video, 0, 0, width, height);
            const code = decodeFrame(ctx, width, height, 'dontInvert');
            if (code) {
              if (isSyncQrCode(code)) { void bindScan(code); return; }
              notice('请对准云同步服务器生成的绑定二维码。', true);
            }
          }
          session.timer = window.setTimeout(scanFrame, 160);
        } catch (error) { stopCamera(); notice(cameraError(error, android), true); }
      }
      scanFrame();
    } catch (error) {
      if (cameraSession === session) { stopCamera(); notice(cameraError(error, android), true); }
    }
  }

  function disconnectSync() {
    const { privateInstallation } = managed.status();
    if (privateInstallation && !detaching) {
      detaching = true;
      clearReadouts();
      clearManual();
      notice();
      cancelDetach.focus();
      return;
    }
    detaching = false;
    clearReadouts();
    clearManual();
    return run(privateInstallation ? async () => { await managed.detachPrivate(); return true; } : managed.disconnect,
      '正在断开…', complete => complete ? '已断开云同步。' : '本机已断开，服务器暂未确认断开。');
  }

  async function transfer(direction) {
    if (operation || !managed?.status().connected) return;
    const uploading = direction === 'upload';
    const text = uploading ? '正在上传' : '正在下载';
    transferring = { account, text: uploading ? '上传中' : '下载中' };
    try {
      await run(uploading ? uploadRecords : () => backup.downloadNow(), text + '…', result => result);
    } finally { transferring = undefined; }
  }

  async function uploadRecords(expected) {
    const parts = [];
    if (available(ledger)) parts.push(['账本', ledger.uploadLedger(expected)]);
    if (available(matches)) parts.push(['战绩', matches.uploadVerifiedMatches(expected)]);
    const results = await Promise.allSettled(parts.map(([, work]) => work));
    const messages = results.map((result, index) => result.status === 'fulfilled'
      ? result.value || '已核实战绩上传完成'
      : `${parts[index][0]}上传未完成 · ${result.reason?.message || '请重试'}`);
    const message = messages.join('。');
    if (results.some(result => result.status === 'rejected')) throw new Error(message);
    return message;
  }

  function available(service) { return service && (service.available?.() ?? true); }

  function toggleManual(view) {
    render();
    const previous = manualView;
    clearManual();
    if (previous !== view) manualView = view;
    notice();
  }

  async function copyPublicRecovery() {
    const expected = account;
    if (managed.status().accountId !== expected) { render(); return; }
    try {
      const code = managed.recoveryCode();
      try {
        await navigator.clipboard.writeText(code);
        if (!disposed && managed.status().accountId === expected) notice('已复制公共恢复凭据。');
      } catch {
        if (!active || disposed || managed.status().accountId !== expected) return;
        recoveryOutput.value = code;
        recoveryOutput.hidden = false;
        recoveryOutput.select();
        notice('请复制已选中的恢复凭据。');
      }
    } catch (error) { notice(error.message, true); }
  }
  scan.addEventListener('click', () => void openCamera());
  pickImage.addEventListener('click', openImagePicker);
  imageInput.addEventListener('change', () => void readSelectedImage());
  imageInput.addEventListener('cancel', () => { imageSelection = null; });
  manualButton.addEventListener('click', () => toggleManual('manual'));
  rebind.addEventListener('click', () => toggleManual('rebind'));
  copyRecovery.addEventListener('click', () => void copyPublicRecovery());
  reveal.addEventListener('click', () => { passVisible = !passVisible; render(); });
  join.addEventListener('submit', event => {
    event.preventDefault();
    if (joinCode && !operation) void bindScan(joinCode, pass.value);
  });
  rescan.addEventListener('click', () => { joinCode = pass.value = ''; notice(); void openCamera(); });
  close.addEventListener('click', () => { stopCamera(); notice(); scan.focus(); });
  disconnect.addEventListener('click', () => void disconnectSync());
  confirmDetach.addEventListener('click', () => { if (detaching) void disconnectSync(); });
  cancelDetach.addEventListener('click', () => { detaching = false; render(); disconnect.focus(); });
  upload.addEventListener('click', () => void transfer('upload'));
  download.addEventListener('click', () => void transfer('download'));
  const visibility = () => { if (document.hidden && cameraSession) { stopCamera(); notice(); } };
  document.addEventListener('visibilitychange', visibility);
  void managed?.ready.then(render, error => notice(error.message, true));
  render();
  return {
    preview() {
      const status = managed?.status();
      if (!status) return undefined;
      const currentTransfer = transferring && status.accountId === transferring.account ? transferring.text : '';
      const failed = status.accountId === account && issue || backup.error;
      return { account: status.accountId, text: status.connected
        ? currentTransfer || (backup.busy ? '同步中' : failed ? '异常' : '已绑定') : '' };
    },
    // Returns false when there is no inner step left, so the caller can close the sheet.
    back() {
      if (operation || stage === 'home') return false;
      if (cameraSession) stopCamera();
      joinCode = pass.value = '';
      detaching = false;
      clearManual();
      notice();
      return true;
    },
    setActive(value) {
      if (active === value) return;
      activation++;
      active = value;
      if (value) { render(); timer = window.setInterval(poll, 500); }
      else {
        window.clearInterval(timer);
        joinCode = pass.value = '';
        const readingImage = imageSelection?.reading;
        imageSelection = null;
        clearReadouts();
        clearManual();
        detaching = false;
        if (cameraSession || readingImage) { stopCamera(); notice(); }
        else render();
      }
    },
    dispose() {
      disposed = true;
      imageSelection = null;
      stopCamera();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', visibility);
    },
  };
}
