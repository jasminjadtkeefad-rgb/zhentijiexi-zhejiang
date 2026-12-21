// The Pages build embeds the home lesson and the six small navigation indexes.
// An older, still-cached HTML page can continue loading individual JSON files.
const payload = document.getElementById('initial-exams');
const { lessons = {}, shards = [] } = payload ? JSON.parse(payload.textContent) : {};
const requests = new Map();

export function canPrefetch() {
  const net = navigator.connection;
  return !document.hidden && navigator.onLine !== false && !net?.saveData &&
    !['slow-2g', '2g'].includes(net?.effectiveType);
}

export function cachedJSON(path, priority = 'auto') {
  if (Object.hasOwn(lessons, path)) return Promise.resolve(lessons[path]);
  if (!requests.has(path)) {
    const task = fetch(path, { priority }).then(response => {
      if (!response.ok) throw new Error('无法载入学习资料');
      return response.json();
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

export async function entry(word) {
  if (!word || !/^[a-z]/.test(word)) return null;
  const file = wordFile(word);
  try {
    const rows = await cachedJSON(file || 'dict/' + word[0] + '.json');
    return Object.hasOwn(rows, word) ? rows[word] : null;
  } catch {
    // During a rolling Pages update the previous HTML may refer to an old shard.
    if (file) {
      try {
        const rows = await cachedJSON('dict/' + word[0] + '.json');
        return Object.hasOwn(rows, word) ? rows[word] : null;
      } catch {}
    }
    return null;
  }
}
