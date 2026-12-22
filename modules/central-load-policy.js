// Read retries only: never replay or cancel a write through this policy.
(function (root) {
  'use strict';
  function createBackoff({baseDelay = 5000, maxDelay = 60000, now = Date.now, random = Math.random} = {}) {
    let failures = 0, notBefore = 0;
    return {
      wait() { return Math.max(0, notBefore - now()); },
      failed() {
        failures = Math.min(failures + 1, 16);
        const delay = Math.min(maxDelay, baseDelay * 2 ** (failures - 1));
        notBefore = now() + Math.min(maxDelay, delay + Math.floor(delay * .2 * random()));
        return this.wait();
      },
      succeeded() { failures = 0; notBefore = 0; }
    };
  }
  root.ATLASCentralLoadPolicy = {createBackoff};
  if (typeof module === 'object' && module.exports) module.exports = root.ATLASCentralLoadPolicy;
})(globalThis);
