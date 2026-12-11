export const createFakeDb = (tables) => {
  const from = (name) => {
    const rows = (tables[name] ??= []);
    const filters = [];
    let op = 'select';
    let payload = null;
    let single = false;
    const matching = () => rows.filter((r) => filters.every((f) => f(r)));
    const run = () => {
      let data;
      if (op === 'update') {
        data = matching();
        data.forEach((r) => Object.assign(r, payload));
      } else if (op === 'delete') {
        data = matching();
        tables[name] = rows.filter((r) => !data.includes(r));
      } else if (op === 'insert') {
        data = [].concat(payload);
        rows.push(...data);
      } else {
        data = matching();
      }
      data = data.map((r) => ({ ...r }));
      if (single) {
        return data.length === 1
          ? { data: data[0], error: null }
          : { data: null, error: { code: 'PGRST116', message: 'no rows' } };
      }
      return { data, error: null };
    };
    const q = {
      select: () => q,
      eq: (k, v) => (filters.push((r) => r[k] === v), q),
      is: (k, v) => (filters.push((r) => (r[k] ?? null) === v), q),
      in: (k, values) => (filters.push((r) => values.includes(r[k])), q),
      gte: (k, v) => (filters.push((r) => r[k] >= v), q),
      order: () => q,
      limit: () => q,
      single: () => ((single = true), q),
      update: (p) => ((op = 'update'), (payload = p), q),
      delete: () => ((op = 'delete'), q),
      insert: (p) => ((op = 'insert'), (payload = p), q),
      then: (resolve, reject) => Promise.resolve(run()).then(resolve, reject),
    };
    return q;
  };
  return { from };
};
