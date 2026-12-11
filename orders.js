/* Keep a stall's drink batches together, independent of selection order. */
globalThis.KopiOrders = {
  groups(lines) {
    const groups = ['Kopi', 'Teh', 'Others'].map(base => ({ base, items: [], total: 0 }));
    for (const line of lines) {
      if (!line.who.length) continue;
      const name = line.line.trim();
      const index = /^kopi(?:\s|-|$)/i.test(name) ? 0 : /^teh(?:\s|-|$)/i.test(name) ? 1 : 2;
      groups[index].items.push(line);
      groups[index].total += line.who.length;
    }
    for (const group of groups) group.items.sort((a, b) => a.line.localeCompare(b.line, 'en', { sensitivity: 'base', numeric: true }));
    return groups.filter(group => group.items.length);
  },
};
