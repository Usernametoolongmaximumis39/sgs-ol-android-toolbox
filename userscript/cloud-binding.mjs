const localMicroclientAddress = 'http://127.0.0.1:17439';

export function mountManualBinding(element, section, sync, { run, bind, windows }) {
  const root = element('fieldset', 'manual-binding');
  root.id = 'remake-manual-binding';
  root.setAttribute('aria-label', '手动绑定');
  root.hidden = true;
  root.addEventListener('keydown', event => { if (event.key !== 'Escape') event.stopPropagation(); });

  function field(label, { multi = false, placeholder = '', size, required = true, type = 'text' } = {}) {
    const wrapper = element('label', 'manual-field', label);
    const control = element(multi ? 'textarea' : 'input', 'record-input');
    control.placeholder = placeholder;
    control.autocomplete = 'off';
    control.spellcheck = false;
    control.setAttribute('autocapitalize', 'off');
    if (multi) control.rows = 2;
    else control.type = type;
    if (size) control.maxLength = size;
    control.required = required;
    wrapper.append(control);
    return { wrapper, control };
  }

  function options(label, entries, select) {
    const node = element('div', 'manual-options');
    node.setAttribute('role', 'group');
    node.setAttribute('aria-label', label);
    const buttons = entries.map(([id, label]) => {
      const button = element('button', 'record-filter', label);
      button.type = 'button';
      button.addEventListener('click', () => select(id));
      node.append(button);
      return [id, button];
    });
    return { node, select: value => buttons.forEach(([id, button]) => button.setAttribute('aria-pressed', String(id === value))) };
  }

  function form(label, action, ...fields) {
    const node = element('form', 'manual-form');
    const button = element('button', 'sync-primary', label);
    button.type = 'submit';
    node.append(...fields, button);
    node.addEventListener('submit', event => { event.preventDefault(); void action(); });
    return { node, button };
  }

  let server = 'private', method = 'pin', view = '', busy = false, publicConflict;
  const servers = options('服务器类型', [['private', '私有服务器'], ['public', '公共服务器']], id => { server = id; render(); });
  const methods = options('私有绑定方式', [['pin', '四位配对码'], ['credential', '主账号凭据']], id => { method = id; render(); });

  const privateAddress = field('私有服务器地址', { placeholder: 'http://主机地址:17439', size: 512 });
  privateAddress.control.inputMode = 'url';
  const pin = field('提交给管理员的四位码', { size: 4 });
  pin.control.readOnly = true;
  pin.control.classList.add('manual-pin');
  pin.wrapper.hidden = true;
  function clearPin() {
    pin.control.value = '';
    pin.wrapper.hidden = true;
  }
  privateAddress.control.addEventListener('input', clearPin);
  const pinForm = form('生成四位配对码', () => run(() => {
    const address = privateAddress.control.value.trim();
    if (!address) throw new Error('请填写私有服务器地址');
    return sync.generate(address);
  },
    '正在联系私有服务器…', value => {
      pin.control.value = value;
      pin.wrapper.hidden = false;
      return '在服务端管理页输入此码，5 分钟内有效。';
    }), privateAddress.wrapper);
  if (windows) {
    const useLocal = element('button', 'record-link', '使用本机微端地址');
    useLocal.type = 'button';
    useLocal.addEventListener('click', () => {
      if (privateAddress.control.value !== localMicroclientAddress) {
        privateAddress.control.value = localMicroclientAddress;
        clearPin();
      }
    });
    pinForm.node.insertBefore(useLocal, pinForm.button);
  }
  const pinRow = element('div', 'manual-pin-row');
  pinRow.append(pinForm.button, pin.wrapper);
  pinForm.node.append(pinRow);
  const invite = field('后台生成的加密凭据', { multi: true, size: 660 });
  const inviteForm = form('绑定私有服务器', () => bind(() => sync.bind(invite.control.value.trim())), invite.wrapper);
  const fourDigit = element('div', 'manual-body');
  fourDigit.append(pinForm.node, inviteForm.node);
  const credential = field('主账号绑定凭据', { multi: true, size: 700 });
  const credentialHint = element('p', 'record-note', '登录主账号，粘贴服务端管理页生成的主账号凭据。');
  const credentialForm = form('使用凭据绑定', () => bind(() => sync.bindPrivateCredential(credential.control.value.trim())),
    credentialHint, credential.wrapper);
  const privatePanel = element('div', 'manual-body');
  privatePanel.append(methods.node, fourDigit, credentialForm.node);

  const publicTarget = field('公共服务器地址或邀请码', { multi: true, placeholder: 'https://sync.example.com:8888', size: 1600 });
  publicTarget.control.rows = 1;
  const existingPass = field('原设备的六位查看码', { size: 6, type: 'password' });
  const joinHint = element('p', 'record-note');
  const join = form('接入已有云端库', () => {
    if (publicConflict?.seed) return bind(() => sync.joinPublic(publicConflict, existingPass.control.value));
  }, existingPass.wrapper);
  const notice = element('div', 'manual-body manual-join');
  notice.append(joinHint, join.node);
  function setConflict(value) {
    publicConflict = value;
    existingPass.control.value = '';
    render();
  }
  publicTarget.control.addEventListener('input', () => setConflict(undefined));
  const publicForm = form('绑定公共服务器', () => {
    setConflict(undefined);
    return bind(() => sync.bindPublic(publicTarget.control.value.trim()), error => {
      if (error.code === 'public_passcode_required' && error.publicBinding) setConflict(error.publicBinding);
    });
  }, publicTarget.wrapper);
  const recovery = field('公共恢复凭据', { multi: true, size: 1600 });
  const restore = element('details', 'manual-recovery');
  const restoreHint = element('p', 'record-note', '粘贴原设备导出的完整凭据。服务器地址可留空，使用凭据中的地址。');
  const recoveryForm = form('恢复公共绑定', () => bind(() => sync.bindPublic(publicTarget.control.value.trim(), recovery.control.value.trim())),
    restoreHint, recovery.wrapper);
  restore.append(element('summary', '', '使用完整恢复凭据'), recoveryForm.node);
  const publicPanel = element('div', 'manual-body');
  publicPanel.append(publicForm.node, notice, restore);
  root.append(servers.node, privatePanel, publicPanel);
  section.append(root);

  function render() {
    const rebind = view === 'rebind';
    root.hidden = !view;
    root.disabled = busy;
    servers.node.hidden = methods.node.hidden = rebind;
    privatePanel.hidden = !rebind && server !== 'private';
    publicPanel.hidden = rebind || server !== 'public';
    fourDigit.hidden = rebind || method !== 'pin';
    credentialForm.node.hidden = !rebind && method !== 'credential';
    credentialForm.button.textContent = rebind ? '使用凭据重新绑定' : '使用凭据绑定';
    notice.hidden = !publicConflict;
    join.node.hidden = !publicConflict?.seed;
    joinHint.textContent = publicConflict?.seed ? '此账号已有加密云端库。请输入原设备的六位查看码。'
      : '请先在原设备完成一次同步，或使用完整恢复凭据。';
    servers.select(server);
    methods.select(method);
  }
  render();
  return {
    render(next, working) { view = next; busy = working; render(); },
    reset() {
      for (const { control } of [privateAddress, pin, invite, credential, publicTarget, recovery, existingPass]) control.value = '';
      pin.wrapper.hidden = true;
      restore.open = false;
      server = 'private';
      method = 'pin';
      setConflict(undefined);
    },
  };
}
