// texts of the library pages, and the addresses of its images and pages

export const clock = seconds => {
  if (!seconds) {
    return '';
  }
  const whole = Math.round(seconds);
  const [hours, minutes, rest] = [
    Math.floor(whole / 3600),
    Math.floor((whole % 3600) / 60),
    whole % 60
  ];
  const two = value => String(value).padStart(2, '0');
  return hours ? `${hours}:${two(minutes)}:${two(rest)}` : `${minutes}:${two(rest)}`;
};

export const plural = (count, word) =>
  `${count.toLocaleString('en')} ${word}${count === 1 ? '' : 's'}`;

export const coverUrl = (songId, size) =>
  `/api/songs/${songId}/cover${size ? `?size=${size}` : ''}`;

export const pictureUrl = (pictureId, size) =>
  `/api/pictures/${pictureId}${size ? `?size=${size}` : ''}`;

// the part of the address after #: a page, its key, and parameters
export const href = (page, key = null, params = {}) => {
  const query = new URLSearchParams(
    Object.entries(params).filter(([, value]) => value !== null && value !== '')
  ).toString();
  return `#/${page}${key ? `/${key}` : ''}${query ? `?${query}` : ''}`;
};

export const parseHash = hash => {
  const [path, query = ''] = hash.replace(/^#\/?/, '').split('?');
  const [page, key = null] = path.split('/');
  return { page: page || 'albums', key, params: Object.fromEntries(new URLSearchParams(query)) };
};

// the terms of a query, quoted values kept whole with their quotes
export const termsOf = query => query.match(/(?:"[^"]*"?|[^\s"])+/g) || [];

// the query with a term added, or taken out when it is there; there is one rating term at most
export const toggleTerm = (query, term) => {
  const terms = termsOf(query);
  if (terms.includes(term)) {
    return terms.filter(other => other !== term).join(' ');
  }
  const kept = term.startsWith('rating:')
    ? terms.filter(other => !other.startsWith('rating:'))
    : terms;
  return [...kept, term].join(' ');
};

// text as it sorts and compares: without case, accents, or a leading The
const plain = text =>
  `${text || ''}`
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/^the\s+/, '');

export const includesText = (text, words) => {
  const own = plain(text);
  return plain(words)
    .split(/\s+/)
    .every(word => own.includes(word));
};

// rows by a field, those without a value last in both directions
export const sortBy = (rows, key, descending = false) => {
  const keyed = rows.map(row => {
    const value = row[key];
    return [typeof value === 'number' ? value : plain(value), row];
  });
  const empty = value => value === '' || Number.isNaN(value);
  keyed.sort(([a], [b]) => {
    if (empty(a) || empty(b)) {
      return Number(empty(a)) - Number(empty(b));
    }
    const order = a < b ? -1 : Number(a > b);
    return descending ? -order : order;
  });
  return keyed.map(([, row]) => row);
};
