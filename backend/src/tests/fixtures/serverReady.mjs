// The fixture's API bootstrap announces readiness from its actual listen callback.
// The caller's existing test deadline bounds startup and all requests together.
export function waitForServer(server, signal) {
  return new Promise((resolve, reject) => {
    let partial = '';
    function finish(error) {
      server.stdout.off('data', read);
      server.off('error', failed);
      server.off('exit', failed);
      signal.removeEventListener('abort', aborted);
      if (error) reject(error);
      else resolve();
    }
    function failed() {
      finish(new Error('Fixture API exited before listening'));
    }
    function aborted() {
      finish(new Error('Fixture API readiness cancelled by test deadline'));
    }
    function read(chunk) {
      const lines = (partial + chunk.toString()).split('\n');
      partial = lines.pop();
      if (lines.some(line => {
        try { return JSON.parse(line)?.event === 'api_started'; }
        catch { return false; }
      })) finish();
    }
    server.stdout.on('data', read);
    server.once('error', failed);
    server.once('exit', failed);
    signal.addEventListener('abort', aborted, { once: true });
    if (signal.aborted) aborted();
    else if (server.exitCode !== null || server.signalCode !== null) failed();
  });
}
