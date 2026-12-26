export function createLedgerStore(window, call) {
  let paged = false;
  try { paged = call('supportsLedgerPages') === true; } catch { /* Older injector. */ }
  return {
    async list(account, current = () => true) {
      const rows = [];
      let cursor = '0';
      while (current()) {
        const raw = paged ? call('ledgerPage', String(account), cursor) : call('ledgerList', String(account));
        if (typeof raw !== 'string') throw new Error('本机账本读取失败');
        const page = JSON.parse(raw);
        if (!paged) return page;
        const next = page.pop();
        if (next !== '' && (typeof next !== 'string' || !/^[1-9]\d*$/.test(next) || !page.length ||
            next.length < cursor.length || next.length === cursor.length && next <= cursor)) throw new Error('本机账本分页异常');
        rows.push(...page);
        if (!next) return rows;
        cursor = next;
        await new Promise(resolve => window.setTimeout(resolve, 0));
      }
      return [];
    },
    async put(row) {
      if (call('ledgerPut', JSON.stringify(row)) !== true) throw new Error('本机账本保存失败');
    },
  };
}
