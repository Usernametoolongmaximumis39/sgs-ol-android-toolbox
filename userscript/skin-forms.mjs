// Condition grammar shared with the desktop toolbox's local-forms module.
const numberPattern = '(?:[0-9]{1,3}|[一二两三四五六七八九十]{1,3})';
const skillPattern = '[\\u3400-\\u9fffA-Za-z0-9·*()_-]{1,24}';
const bareSkillPattern = new RegExp('^' + skillPattern + '$', 'u');
const destination = '(?:切(?:换)?(?:到|为|至)?|转(?:换)?(?:到|为|至)?|为)\\s*(?:第\\s*)?' +
  '(?:形态\\s*(' + numberPattern + ')|(' + numberPattern + ')\\s*形态)';
const hpPattern = new RegExp('^(?:体力值?\\s*)?(小于|低于|不高于|大于|高于|不少于)\\s*(' +
  numberPattern + ')\\s*(?:血|点体力值?)(?:\\s*时)?\\s*' + destination + '$', 'u');
const stepPattern = new RegExp('(?:发动)?(' + skillPattern + '(?:[/&]' + skillPattern + ')*)\\s*' +
  destination + '(?:$|[\\s;。]+)', 'uy');
const switchPattern = new RegExp('^(?:(第|每)\\s*(' + numberPattern + ')\\s*次\\s*|(?:多次\\s*)?)发动\\s*(' +
  skillPattern + ')\\s*(?:转换|切换)形态$', 'u');
const awakeningPattern = new RegExp('^(' + skillPattern + ')觉醒前\\s*' + destination +
  '[\\s;。]+\\1觉醒后\\s*' + destination + '$', 'u');

function cleanCondition(value) {
  return typeof value === 'string' && value.length <= 700
    ? value.normalize('NFKC').replace(/<br\s*\/?>/gi, '\n').replace(/<\/?(?:font|span|b)\b[^>]*>/gi, '')
      .replace(/&amp;/gi, '&').replace(/&nbsp;/gi, ' ').replace(/[「」『』【】“”]/g, '').trim()
    : '';
}

function readNumber(value) {
  if (/^[0-9]+$/.test(value)) return Number(value);
  const digit = char => '零一二三四五六七八九'.indexOf(char === '两' ? '二' : char);
  if (value.length === 1) return value === '十' ? 10 : digit(value);
  const match = /^([一二两三四五六七八九])?十([一二三四五六七八九])?$/.exec(value);
  return match ? (match[1] ? digit(match[1]) : 1) * 10 + (match[2] ? digit(match[2]) : 0) : NaN;
}

function parseCondition(text, count) {
  const valid = form => Number.isInteger(form) && form >= 1 && form <= count;
  const hp = hpPattern.exec(text);
  if (hp) {
    const threshold = readNumber(hp[2]), form = readNumber(hp[3] ?? hp[4]);
    if (valid(form) && form !== 1 && Number.isInteger(threshold) && threshold >= 0) return { kind: 'hp', compare: hp[1], threshold, form };
    return null;
  }
  const awakening = awakeningPattern.exec(text);
  if (awakening) {
    const before = readNumber(awakening[2] ?? awakening[3]), after = readNumber(awakening[4] ?? awakening[5]);
    return valid(before) && valid(after) && before !== after ? { kind: 'awakening', name: awakening[1], before, after } : null;
  }
  const shift = switchPattern.exec(text);
  if (shift && count === 2) {
    const times = shift[2] ? readNumber(shift[2]) : 1;
    if (!Number.isInteger(times) || times < 1) return null;
    const kind = shift[1] === '第' ? 'once' : text.startsWith('多次') ? 'classic' : 'switch';
    return { kind, name: shift[3], times };
  }
  if (count === 2 && text.includes('/') && text.split('/').every(name => bareSkillPattern.test(name))) {
    return { kind: 'switch', names: [...new Set(text.split('/'))], times: 1 };
  }

  // Match whole clauses. A recognized substring must not override a qualifier
  // whose semantics are unknown.
  const steps = [];
  stepPattern.lastIndex = 0;
  let end = 0;
  for (let match; (match = stepPattern.exec(text));) {
    const [, source, front, back] = match;
    const form = readNumber(front ?? back);
    if (!valid(form) || (source.includes('&') && source.includes('/'))) return null;
    const names = [...new Set(source.split(/[/&]/))];
    steps.push({ names, all: source.includes('&'), form });
    end = stepPattern.lastIndex;
  }
  if (steps.length && end === text.length) return { kind: 'steps', steps };
  // Older skins give only the triggering skill's name.
  return count === 2 && bareSkillPattern.test(text)
    ? { kind: 'switch', name: text, times: 1 } : null;
}

export function formCount(vo) {
  const count = Number(vo?.FormCount);
  return Number.isInteger(count) && count > 1 ? count : 1;
}

export function createFormState(vo, initial) {
  const count = formCount(vo);
  const rule = parseCondition(cleanCondition(vo.ConMessage), count);
  const seen = new Set();
  let times = 0, lastHpCondition;
  return {
    count, form: rule?.kind === 'awakening' ? rule.before : initial >= 1 && initial <= count ? initial : 1,
    hp(value) {
      if (rule?.kind !== 'hp' || !Number.isFinite(value)) return;
      const limit = rule.threshold;
      const matches = { 小于: value < limit, 低于: value < limit, 不高于: value <= limit,
        大于: value > limit, 高于: value > limit, 不少于: value >= limit }[rule.compare];
      if (lastHpCondition !== matches) this.form = matches ? rule.form : 1;
      lastHpCondition = matches;
    },
    use(skill) {
      const name = cleanCondition(skill.SkillName || skill.Name);
      if (!rule || !name) return;
      if (rule.kind === 'steps') {
        seen.add(name);
        const steps = rule.steps.filter(step => step.names.includes(name)
          && (!step.all || step.names.every(key => seen.has(key))));
        const step = steps.find(entry => entry.all) ?? steps[0];
        if (step) this.form = step.form;
      } else if (rule.name === name || rule.names?.includes(name)) {
        times++;
        if (rule.kind === 'awakening') this.form = rule.after;
        else if (rule.kind === 'once' && times === rule.times) this.form = 2;
        else if (rule.kind === 'switch' && times % rule.times === 0) {
          this.form = skill.IsJueXingSkill ? 2 : 3 - this.form;
        }
        // "多次" has no exact threshold. Wait for a native or manual change.
      }
    },
  };
}

// Draw inside the native portrait so existing Android overlays need no new
// bridge command. In dual-general mode each portrait has its own scrollRect.
export function formButton(laya, avatar, advance) {
  if (!laya?.Sprite || !laya.Text || !avatar.addChild) return;
  const button = new laya.Sprite();
  button.name = 'sgs-local-seat-form';
  button.size(64, 36);
  button.zOrder = 100;
  button.mouseEnabled = true;
  button.graphics.drawRect(0, 0, 64, 36, '#29201b', '#d8ad67', 2);
  const caption = new laya.Text();
  caption.size(64, 36);
  caption.align = 'center';
  caption.valign = 'middle';
  caption.color = '#ffe2a6';
  caption.fontSize = 18;
  caption.mouseEnabled = false;
  button.addChild(caption);
  button.on(laya.Event.MOUSE_DOWN, button, event => event?.stopPropagation?.());
  button.on(laya.Event.CLICK, button, event => {
    event?.stopPropagation?.();
    if (button.visible && !button.destroyed) advance();
  });
  avatar.addChild(button);
  return {
    update(form) {
      if (button.destroyed) return;
      button.visible = !!form;
      if (!form) return;
      button.pos((avatar.scrollRect?.x || 0) + 4, 8);
      caption.text = `形态${form}`;
    },
    dispose() { if (!button.destroyed) button.destroy(true); },
  };
}
