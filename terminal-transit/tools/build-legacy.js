/* Publish-time step: writes ES5 copies of the app scripts to legacy/ and makes index.html load them
   only in browsers that cannot run the originals (e.g. Safari on iOS 10). The source files are not changed.
   Needs @babel/core, @babel/preset-env, core-js-bundle, regenerator-runtime and abortcontroller-polyfill
   (resolved through NODE_PATH; see .github/workflows/pages.yml). Usage: node tools/build-legacy.js [app dir] */
var fs = require("fs"), path = require("path");
var babel = require("@babel/core");
var dir = path.resolve(process.argv[2] || path.join(__dirname, ".."));
var out = path.join(dir, "legacy");
var FILES = ["api.js", "app.js", "trip.js", "map.js", "live.js"];
if (!fs.existsSync(out)) fs.mkdirSync(out);

FILES.forEach(function (f) {
  var res = babel.transformSync(fs.readFileSync(path.join(dir, f), "utf8"), {
    babelrc: false, configFile: false, sourceType: "script", compact: false, comments: false,
    presets: [[require.resolve("@babel/preset-env"), { targets: { ie: "11" }, modules: false }]],
  });
  fs.writeFileSync(path.join(out, f), res.code + "\n");
});

var polyfills = ["core-js-bundle/minified.js", "regenerator-runtime/runtime.js", "abortcontroller-polyfill/dist/umd-polyfill.js"]
  .map(function (m) { return fs.readFileSync(require.resolve(m), "utf8").replace(/\/\/# sourceMappingURL=.*$/gm, ""); }).join("\n;\n");
fs.writeFileSync(path.join(out, "polyfills.js"), polyfills + "\n");

var htmlPath = path.join(dir, "index.html"), html = fs.readFileSync(htmlPath, "utf8");
var tags = [];
FILES.forEach(function (f) {
  var m = new RegExp('<script src="(' + f.replace(".", "\\.") + '(?:\\?[^"]*)?)"></script>\\n?').exec(html);
  if (!m) throw new Error("script tag not found in index.html: " + f);
  tags.push(m[1]);
  html = html.replace(m[0], f === FILES[0] ? "<!--TT-LOADER-->" : "");
});
var stamp = String(Date.now());
var legacy = ["legacy/polyfills.js?v=" + stamp].concat(tags.map(function (t) { return "legacy/" + t.split("?")[0] + "?v=" + stamp; }));
var loader = "<script>(function(){var m=false;try{new Function(\"async function f(){try{}catch{}}var o={...{a:1}},b;b||=1;return null??o\");" +
  "m=!!(window.fetch&&window.AbortController&&Promise.allSettled&&Array.prototype.flat&&Object.fromEntries)}catch(e){}" +
  "if(/[?&]legacy=1(&|$)/.test(location.search))m=false;" +
  "var s=m?" + JSON.stringify(tags) + ":" + JSON.stringify(legacy) + ";" +
  "for(var i=0;i<s.length;i++)document.write('<script src=\"'+s[i]+'\"><\\/script>')})()</script>\n";
if (html.indexOf("<!--TT-LOADER-->") < 0) throw new Error("loader placeholder missing");
fs.writeFileSync(htmlPath, html.replace("<!--TT-LOADER-->", loader));
console.log("legacy build: " + FILES.length + " scripts + polyfills.js -> " + path.relative(process.cwd(), out));
