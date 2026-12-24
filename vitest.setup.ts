// happy-dom has no idle callbacks. What waits for one only loads something ahead of its use, so in a
// test the page is never idle.
globalThis.requestIdleCallback ??= () => 0
globalThis.cancelIdleCallback ??= () => {}
