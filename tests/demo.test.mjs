import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.resolve('wrangler/package.json'));
const { Miniflare } = require('miniflare');
test('demo is public without opening the protected API', async () => {
  const mf = new Miniflare({modules:true, scriptPath:new URL('../dist/cf_ai_finance_tracker/index.js', import.meta.url).pathname, compatibilityDate:'2025-11-25', bindings:{AUTH_PASSWORD:'test-only'}, durableObjects:{FINANCE_MEMORY:{className:'FinanceMemory',useSQLite:true},USER_REGISTRY:{className:'UserRegistry',useSQLite:true}}, d1Databases:{DB:'demo-auth-test'}});
  try {
    const demo = await mf.dispatchFetch('https://test.invalid/demo');
    assert.equal(demo.status, 200); assert.match(await demo.text(), /体验账本/);
    assert.match(demo.headers.get('content-security-policy'), /connect-src 'none'/);
    assert.equal((await mf.dispatchFetch('https://test.invalid/api/bootstrap')).status, 401);
    const head = await mf.dispatchFetch('https://test.invalid/demo', {method:'HEAD'});
    assert.equal(head.status,200); assert.equal(await head.text(),'');
  } finally { await mf.dispose(); }
});
