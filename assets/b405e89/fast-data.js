// The Pages build embeds the home lesson and the six small navigation indexes.
// An older, still-cached HTML page can continue loading individual JSON files.
const payload = document.getElementById('initial-exams');
const { lessons = {}, shards = [], otherBases = {} } = payload ? JSON.parse(payload.textContent) : {};
const requests = new Map();
const dictionary = new Map();

export function canPrefetch() {
  const net = navigator.connection;
  return !document.hidden && navigator.onLine !== false && !net?.saveData &&
    !['slow-2g', '2g'].includes(net?.effectiveType);
}

export function cachedJSON(path, priority = 'auto') {
  if (Object.hasOwn(lessons, path)) return Promise.resolve(lessons[path]);
  if (!requests.has(path)) {
    const task = fetch(path, { priority }).then(async response => {
      if (!response.ok) throw new Error('无法载入学习资料');
      const rows = await response.json();
      if (!rows || typeof rows!=='object') throw new Error('学习资料格式错误');
      return rows;
    }).catch(error => {
      // A failed speculative load must never prevent a real click from retrying.
      requests.delete(path);
      throw error;
    });
    requests.set(path, task);
  }
  return requests.get(path);
}

function wordFile(word) {
  let low = 0, high = shards.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (shards[mid][0] <= word) low = mid + 1;
    else high = mid;
  }
  return low ? 'lexicon/' + shards[low - 1][1] + '.json' : null;
}

export function cachedEntry(word) {
  return dictionary.get(word);
}

export async function entry(word, priority = 'auto') {
  if (!word || !/^[a-z]/.test(word)) return null;
  if (dictionary.has(word)) return dictionary.get(word);
  const file = wordFile(word);
  let rows;
  try {
    rows = await cachedJSON(file || 'dict/' + word[0] + '.json', priority);
  } catch {
    // During a rolling Pages update the previous HTML may refer to an old shard.
    if (!file || priority==='low') return null;
    try {
      rows = await cachedJSON('dict/' + word[0] + '.json', priority);
    } catch { return null; }
  }
  // Memoize only public dictionary data. Each card still ranks senses in
  // its own context. Network failures above remain retryable.
  const value = Object.hasOwn(rows, word) ? rows[word] : null;
  dictionary.set(word,value);
  return value;
}

export function entryKeys(word, lemma) {
  const keys = new Set([word]);
  if (lemma) keys.add(lemma);
  if (Object.hasOwn(otherBases,word)) keys.add(otherBases[word]);
  return keys;
}
