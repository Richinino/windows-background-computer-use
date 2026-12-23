// What a caught driver error looks like inside the script sandbox.
import { startDriver } from '../../../src/engine/driver.ts';
import { McpClient } from '../../../src/engine/mcp.ts';
const d = await startDriver({ path: process.argv[2]!, port: 7801, log: () => {} }), c = new McpClient(d.port, d.token);
try {
  const r = await c.call('run_script', { script: `try { await cua.getApp({ pid: 999999, windowId: 5 }); } catch (e) { return [Object.getOwnPropertyNames(e), Object.getOwnPropertyNames(Object.getPrototypeOf(e)), e.name, typeof e.code, String(e.code), typeof e.message, Object.isFrozen(e)]; }` });
  console.log(JSON.stringify(r.data).slice(0, 1500));
} finally { c.close(); await d.kill(); }
