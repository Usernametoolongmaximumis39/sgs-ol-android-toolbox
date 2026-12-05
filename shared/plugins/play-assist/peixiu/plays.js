import { read } from '../../../shared/safe-read.js';
import { DIRECTIONS } from './routes.js';

const RANKS = ['', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const SHORT_NAMES = {
  普通杀: '普杀', 火焰杀: '火杀', 雷电杀: '雷杀', 冰霜杀: '冰杀',
  五谷丰登: '五谷', 桃园结义: '桃园', 无中生有: '无中', 过河拆桥: '过拆',
  顺手牵羊: '顺手', 借刀杀人: '借刀', 南蛮入侵: '南蛮', 万箭齐发: '万箭',
  无懈可击: '无懈', 铁索连环: '铁索', 乐不思蜀: '乐', 兵粮寸断: '兵粮',
  诸葛连弩: '连弩', 雌雄双股剑: '双股', 青釭剑: '青釭', 青龙偃月刀: '青龙',
  丈八蛇矛: '丈八', 朱雀羽扇: '朱雀', 方天画戟: '方天', 贯石斧: '贯石',
  麒麟弓: '麒麟', 古锭刀: '古锭', 寒冰剑: '寒冰', 八卦阵: '八卦',
  仁王盾: '仁王', 白银狮子: '白银', 爪黄飞电: '爪黄', 木牛流马: '木牛',
  三尖两刃刀: '三尖', 护心镜: '护心', 太平要术: '太平', 远交近攻: '远交',
  知己知彼: '知己', 以逸待劳: '以逸', 调虎离山: '调虎', 联军盛宴: '盛宴',
  挟天子以令诸侯: '挟天', 水淹七军: '水淹', 树上开花: '开花',
  洞烛先机: '洞烛', 逐近弃远: '逐近', 出其不意: '出其',
  随机应变: '应变', 移花接木: '移花', 同舟共济: '同舟',
  力争上游: '力争', 洪荒之力: '洪荒',
};
const PRIORITY = {
  generalTrick: /^(无中生有|五谷丰登|桃园结义)$/,
  slash: /^(?:(?:普通|火|火焰|雷|雷电|冰|冰霜|刺)?杀)$/,
  collateral: /^借刀杀人$/,
  defense: /^(桃|闪|无懈可击)$/,
};
const cardNumber = value => Number.isInteger(value) && value >= 1 && value <= 13 ? value : 0;

export function shortCardName(name) {
  const fullName = String(name || '').trim();
  return Object.hasOwn(SHORT_NAMES, fullName) ? SHORT_NAMES[fullName] : Array.from(fullName).slice(0, 2).join('');
}

export function readCard(card, fallbackMeta) {
  let number = cardNumber(read(() => Number(card?.CardNumber ?? card?.Number ?? card?.number)));
  let name = read(() => String(card?.CardName ?? card?.cardName ?? card?.Name ?? card?.name ?? '').trim()) || '';
  if (fallbackMeta && !read(() => fallbackMeta.unknown)) {
    number ||= cardNumber(read(() => Number(fallbackMeta.number)));
    name ||= read(() => String(fallbackMeta.name || '').trim()) || '';
  }
  return { number, name };
}

export function isSlashCard(card, name = '') {
  return PRIORITY.slash.test(name)
    || read(() => Number(card?.FirstIndexSkillID ?? card?.FirstSkillId ?? card?.FirstSkill?.ID)) === 1;
}

function priorityOf(card, slash) {
  if (card.equip) return 0;
  if (slash) return 3;
  if (PRIORITY.generalTrick.test(card.name)) return 1;
  if (PRIORITY.collateral.test(card.name)) return 4;
  if (PRIORITY.defense.test(card.name)) return 5;
  return 2;
}

function compareCandidates(a, b) {
  if (!a || !b) return Number(!a) - Number(!b);
  return a.priority - b.priority || a.index - b.index;
}

function candidatesBySuit(hand) {
  const suits = new Map(DIRECTIONS.map(({ suit }) => [suit, [[], []]]));
  const seen = new Set();
  hand.forEach((card, index) => {
    const pools = suits.get(card?.suit);
    if (!pools || seen.has(card.id)) return;
    seen.add(card.id);
    const slash = card.slash === true || isSlashCard(card, card.name);
    pools[Number(slash)].push({ card, index, slash, priority: priorityOf(card, slash) });
  });
  for (const pools of suits.values()) for (const pool of pools) pool.sort(compareCandidates);
  return suits;
}

function bestCandidates(path, suits, quota) {
  const cursors = new Map([...suits.keys()].map(suit => [suit, [0, 0]]));
  const steps = path.map(suit => ({ pools: suits.get(suit) ?? [[], []], cursor: cursors.get(suit) ?? [0, 0] }));

  if (path.length > 8 || quota === 0 || quota === Infinity) {
    return steps.map(({ pools, cursor }) => {
      const normal = pools[0][cursor[0]], slash = quota > 0 ? pools[1][cursor[1]] : undefined;
      const candidate = compareCandidates(normal, slash) <= 0 ? normal : slash;
      if (candidate) {
        cursor[Number(candidate.slash)]++;
        if (candidate.slash) quota--;
      }
      return candidate;
    });
  }

  let best, bestFilled = -1, bestCost = Infinity;
  const chosen = [];
  function winsTie() {
    for (let i = 0; i < chosen.length; i++) {
      const difference = compareCandidates(chosen[i], best[i]);
      if (difference) return difference < 0;
    }
    return false;
  }
  function search(step, left, filled, cost) {
    if (step === steps.length) {
      if (filled > bestFilled || filled === bestFilled && (cost < bestCost || cost === bestCost && winsTie())) {
        best = chosen.slice();
        bestFilled = filled;
        bestCost = cost;
      }
      return;
    }
    const { pools, cursor } = steps[step];
    const normal = pools[0][cursor[0]], slash = left > 0 ? pools[1][cursor[1]] : undefined;
    // Without a non-slash card, the first branch leaves this step empty and
    // saves the quota for later. Within either pool, the best card goes first.
    for (const candidate of slash ? [normal, slash] : [normal]) {
      const bucket = Number(candidate?.slash ?? false);
      chosen[step] = candidate;
      if (candidate) cursor[bucket]++;
      search(step + 1, left - bucket, filled + Number(Boolean(candidate)), cost + (candidate?.priority ?? 0));
      if (candidate) cursor[bucket]--;
    }
  }
  search(0, quota, 0, 0);
  return best;
}

function planFromCandidates(path, suits, slashLeft) {
  const quota = Number.isFinite(slashLeft) ? Math.max(0, Math.floor(slashLeft)) : Infinity;
  return bestCandidates(path, suits, quota).map((candidate, index) => {
    const suit = path[index], direction = DIRECTIONS[suit - 1];
    const symbol = direction?.symbol ?? '', suitName = direction?.name ?? '';
    const card = candidate?.card, missing = !card;
    const { id = null, name = '', number = 0 } = card ?? {};
    const rank = RANKS[number] || '';
    const shortName = missing ? '' : shortCardName(name);
    return { suit, symbol, rank, name, shortName, number, id, missing,
      label: missing ? `${symbol}缺` : `${symbol}${rank}${shortName}`,
      aria: missing ? `缺${suitName}` : `${suitName}${rank}${name}`,
    };
  });
}

export function planPicks(path, hand = [], { slashLeft = Infinity } = {}) {
  return planFromCandidates(path, candidatesBySuit(hand), slashLeft);
}

export function playable(picks) {
  return picks.length > 0 && picks.every(pick => !pick.missing);
}

export function planRoutePicks(paths, hand = [], { slashLeft = Infinity } = {}) {
  const suits = candidatesBySuit(hand);
  return paths.map(path => planFromCandidates(path, suits, slashLeft));
}

export function orderRoutes(paths, picks) {
  const order = paths.map((_, index) => index);
  if (!picks || picks.length !== paths.length) return { paths, picks, order };
  const missing = picks.map(route => route.filter(pick => pick.missing).length);
  order.sort((a, b) => missing[a] - missing[b] || a - b);
  return { paths: order.map(index => paths[index]), picks: order.map(index => picks[index]), order };
}
