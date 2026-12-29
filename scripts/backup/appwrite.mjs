// Minimal Appwrite server API client, without dependencies, so the backup
// scripts can be copied to any machine with Node.

const PAGE_SIZE = 100;

export function createClient(env = process.env) {
  const missing = ['APPWRITE_ENDPOINT', 'APPWRITE_PROJECT_ID', 'APPWRITE_DB_ID', 'APPWRITE_API_KEY']
    .filter(name => !env[name]);
  if (missing.length) throw new Error(`Missing environment variables: ${missing.join(', ')}`);

  const endpoint = env.APPWRITE_ENDPOINT.replace(/\/$/, '');
  const headers = {
    'X-Appwrite-Project': env.APPWRITE_PROJECT_ID,
    'X-Appwrite-Key': env.APPWRITE_API_KEY,
    'Content-Type': 'application/json',
  };

  async function request(method, path, body) {
    // Only reads are retried: repeating a write could apply it twice
    const attempts = method === 'GET' ? 4 : 1;
    for (let attempt = 1; ; attempt++) {
      let response;
      try {
        response = await fetch(endpoint + path, {
          method,
          headers,
          body: body && JSON.stringify(body),
          signal: AbortSignal.timeout(60_000),
        });
      } catch (error) {
        if (attempt >= attempts) throw new Error(`${method} ${path}: ${error.message}`);
      }
      if (response?.ok) return response.status === 204 ? null : response.json();
      const retryable = !response || response.status === 429 || response.status >= 500;
      if (!retryable || attempt >= attempts) {
        const detail = await response.json().then(json => json.message, () => '');
        throw Object.assign(new Error(`${method} ${path}: HTTP ${response.status} ${detail}`), { status: response.status });
      }
      await new Promise(resolve => setTimeout(resolve, attempt * 2000));
    }
  }

  // Follow the cursor until a short page: the reported total is capped by Appwrite
  async function listAll(path, key, filters = []) {
    const items = [];
    for (;;) {
      const queries = [...filters, { method: 'limit', values: [PAGE_SIZE] }];
      if (items.length) queries.push({ method: 'cursorAfter', values: [items.at(-1).$id] });
      const search = new URLSearchParams(queries.map((q, i) => [`queries[${i}]`, JSON.stringify(q)]));
      const page = (await request('GET', `${path}?${search}`))[key];
      items.push(...page);
      if (page.length < PAGE_SIZE) return items;
    }
  }

  return {
    endpoint,
    projectId: env.APPWRITE_PROJECT_ID,
    databaseId: env.APPWRITE_DB_ID,
    tables: `/tablesdb/${env.APPWRITE_DB_ID}/tables`,
    request,
    listAll,
  };
}
