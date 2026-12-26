export const createFakeDb = (tables) => {
  const from = (name) => {
    const rows = (tables[name] ??= []);
    const filters = [];
    const orderings = [];
    let op = 'select';
    let payload = null;
    let single = false;
    let maxRows = null;
    let rowRange = null;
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
      if (op === 'select') {
        data = [...data];
        if (orderings.length) {
          data.sort((left, right) => {
            for (const { column, ascending } of orderings) {
              const a = left[column];
              const b = right[column];
              if (a === b) continue;
              if (a == null) return ascending ? -1 : 1;
              if (b == null) return ascending ? 1 : -1;
              const comparison = a < b ? -1 : 1;
              return ascending ? comparison : -comparison;
            }
            return 0;
          });
        }
        if (rowRange) data = data.slice(rowRange[0], rowRange[1] + 1);
        else if (maxRows != null) data = data.slice(0, maxRows);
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
      gte: (k, v) => (filters.push((r) => r[k] >= v), q),
      lt: (k, v) => (filters.push((r) => r[k] < v), q),
      in: (k, values) => (filters.push((r) => values.includes(r[k])), q),
      order: (column, options = {}) => (orderings.push({ column, ascending: options.ascending !== false }), q),
      limit: (count) => ((maxRows = count), (rowRange = null), q),
      range: (start, end) => ((rowRange = [start, end]), (maxRows = null), q),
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
