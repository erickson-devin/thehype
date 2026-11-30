// happy-dom 21 implements Element.animate, but its animations never finish on their own and reject
// `finished` when cancelled. The swipe hook feature-detects animate() and falls back to a timer, so
// tests take that path, the one every WebView without the Web Animations API takes.
if (typeof Element !== 'undefined' && Element.prototype.animate) delete Element.prototype.animate
