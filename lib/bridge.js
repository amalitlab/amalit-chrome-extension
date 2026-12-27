// The pages' side of the message channel to the service worker (popup.js and servers.js).

export const IN_EXTENSION = Boolean(typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id);

/** Send one message to the worker. Resolves with its answer; rejects with its error, flagged when the sign-in was refused. */
export function sendToWorker(type, extra = {}) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ type, ...extra }, (resp) => {
      if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
      if (!resp || !resp.ok) {
        // An unpacked extension whose files changed runs the new page against the old worker until it is reloaded.
        const outdated = /^Unknown message: /.test(resp?.error || '');
        const err = new Error(
          outdated ? 'The extension was changed while it was running. Reload it in chrome://extensions, then try again.' : resp?.error || 'Request failed',
        );
        err.unauthorized = resp?.unauthorized;
        return reject(err);
      }
      resolve(resp);
    });
  });
}
