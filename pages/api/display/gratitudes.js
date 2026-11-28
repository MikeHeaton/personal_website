import { authenticatedForWrite, sameOrigin, secureHeaders } from '../../../lib/display-auth.mjs';
import { createGratitudeStore, validateGratitudeRecord } from '../../../lib/display-gratitudes.mjs';

export const config = { api: { bodyParser: { sizeLimit: '4kb' } } };

export function createHandler(storeFactory = () => createGratitudeStore()) {
  return async function handler(req, res) {
    secureHeaders(res);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return res.status(405).json({ error: 'method_not_allowed' });
    }
    const auth = authenticatedForWrite(req);
    if (!auth) return res.status(401).json({ error: 'unauthorized' });
    if (auth === 'session' && !sameOrigin(req)) return res.status(403).json({ error: 'forbidden' });
    const record = validateGratitudeRecord(req.body);
    if (!record) return res.status(400).json({ error: 'invalid_record' });
    const store = storeFactory();
    if (!store) return res.status(503).json({ error: 'gratitude_storage_unconfigured' });
    try {
      await store.write(record);
      return res.status(200).json({ ok: true, ...record });
    } catch {
      return res.status(503).json({ error: 'gratitude_storage_unavailable' });
    }
  };
}

export default createHandler();
