// Run periodically from the secured Preview runner with a current application
// session injected by the custodian. Never send the session through redirects.
const { SCHEDULE_PREVIEW_HOST: host, SCHEDULE_SYNC_PROJECT_IDS: ids,
  SCHEDULE_SYNC_COOKIE: cookie, VERCEL_AUTOMATION_BYPASS_SECRET: bypass } = process.env;
const projects = [...new Set(ids?.split(',').map(id => id.trim()))];
if (!host || !/^one-systems-[a-z0-9]+-jburns2372-sys-projects\.vercel\.app$/.test(host) ||
    !projects.length || projects.some(id => !/^[\w-]+$/.test(id)) || !cookie) {
  throw new Error('Missing or invalid Preview runner configuration');
}
async function reconcile() {
  process.exitCode = 0;
  for (const id of projects) {
    try {
      const response = await fetch('https://' + host + '/api/projects/' + id + '/scheduling/live', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(90000),
        headers: { cookie, 'x-schedule-reconcile': '1',
          ...(bypass && { 'x-vercel-protection-bypass': bypass }) },
      });
      if (!response.ok || !(await response.json()).verified) throw new Error();
    } catch {
      process.exitCode = 1;
      console.error('Schedule remains pending for', id);
    }
  }
}

do {
  await reconcile();
  if (!process.argv.includes('--watch')) break;
  await new Promise(resolve => setTimeout(resolve, 300_000));
} while (true);
