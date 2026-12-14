// Only keep weak references to map instances. (Panorama positions for the
// movement path are watched in path.js.)
const resultCandidates = [];
(() => {
  const seen = new WeakSet();
  function watchMap(map) {
    if (seen.has(map)) return;
    seen.add(map);
    for (let i = resultCandidates.length - 1; i >= 0; i--) {
      if (!resultCandidates[i].deref()) resultCandidates.splice(i, 1);
    }
    resultCandidates.push(new WeakRef(map));
  }

  function install() {
    const maps = window.google?.maps;
    const Original = maps?.Map;
    if (typeof Original !== 'function') return false;
    try {
      maps.Map = class extends Original {
        constructor(...args) { super(...args); watchMap(this); }
      };
    } catch {}
    // Imported constructors can bypass the namespace.
    const base = maps.MVCObject?.prototype;
    const listen = base?.addListener;
    if (listen) {
      base.addListener = function (...args) {
        if (this instanceof Original) watchMap(this);
        return listen.apply(this, args);
      };
    }
    return true;
  }

  if (!install()) {
    function retry() {
      if (install()) {
        clearInterval(timer);
        document.removeEventListener('load', retry, true);
      }
    }
    const timer = setInterval(retry, 500);
    document.addEventListener('load', retry, true);
  }
})();
