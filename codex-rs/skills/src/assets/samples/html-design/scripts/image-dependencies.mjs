// Static resource checks only: never read referenced files or fetch URLs.
const space = c => /[\t\n\f\r ]/.test(c || '');
const cssUnescape = s => s.replace(/\\(?:([\da-f]{1,6})[\t\n\f\r ]?|([^\r\n\f])|\r\n|[\r\n\f])/gi,
  (_, hex, char) => hex ? String.fromCodePoint(Math.min(parseInt(hex, 16) || 0xfffd, 0x10ffff)) : char || '');

// Srcset URLs end at whitespace, not at the comma inside a data URI.
function srcsetURLs(text) {
  const urls = []; let i = 0;
  while (i < text.length) {
    while (space(text[i]) || text[i] === ',') i++;
    const start = i;
    while (i < text.length && !space(text[i])) i++;
    const token = text.slice(start, i);
    if (!token) break;
    urls.push(token.replace(/,+$/, ''));
    if (token.endsWith(',')) continue;
    let depth = 0;
    while (i < text.length) {
      const c = text[i++];
      if (c === '(') depth++;
      if (c === ')') depth = Math.max(0, depth - 1);
      if (c === ',' && !depth) break;
    }
  }
  return urls;
}

// Scan CSS tokens; ignore comments and content strings such as "url(example.png)".
function cssURLs(css) {
  const urls = [], stack = []; let i = 0, previous = '', importing = false;
  const skipSpace = () => { while (space(css[i])) i++; };
  function string() {
    const quote = css[i++]; let raw = '';
    while (i < css.length) {
      const c = css[i++];
      if (c === quote) break;
      raw += c;
      if (c === '\\' && i < css.length) raw += css[i++];
    }
    return cssUnescape(raw);
  }
  while (i < css.length) {
    if (css.startsWith('/*', i)) { const end = css.indexOf('*/', i + 2); i = end < 0 ? css.length : end + 2; continue; }
    if (space(css[i])) { i++; continue; }
    if (css[i] === '"' || css[i] === "'") {
      const value = string();
      if (importing || (/(^|-)image-set$/.test(stack.at(-1) || '') && ['(', ','].includes(previous))) urls.push(value);
      importing = false; previous = 'string'; continue;
    }
    const name = css.slice(i).match(/^[-a-z_][\w-]*/i)?.[0];
    if (name) {
      i += name.length; skipSpace();
      if (previous === '@' && name.toLowerCase() === 'import') importing = true;
      if (css[i] === '(') {
        i++; const fn = name.toLowerCase();
        if (fn === 'url') {
          skipSpace(); let value = '';
          if (css[i] === '"' || css[i] === "'") value = string();
          else {
            while (i < css.length && css[i] !== ')') {
              value += css[i++];
              if (value.endsWith('\\') && i < css.length) value += css[i++];
            }
            value = cssUnescape(value.trim());
          }
          urls.push(value); importing = false;
          while (i < css.length && css[i] !== ')') i++;
          if (css[i] === ')') i++;
          previous = 'url';
        } else { stack.push(fn); previous = '('; }
      } else previous = name;
      continue;
    }
    const c = css[i++];
    if (c === '(') stack.push('');
    if (c === ')') stack.pop();
    if (c === ';') importing = false;
    previous = c;
  }
  return urls;
}

export function checkImageDependencies(doc, delivery = 'single-file') {
  const errors = [], warnings = [], refs = [];
  if (!['single-file', 'bundle', 'web'].includes(delivery)) return { errors: ['Unknown delivery mode: ' + delivery], warnings, imagesChecked: 0 };
  function visit(node) {
    const tag = node.tagName;
    const attrs = Object.fromEntries((node.attrs || []).map(a => [a.prefix ? a.prefix + ':' + a.name : a.name, a.value]));
    const line = node.sourceCodeLocation?.startLine || '?';
    const add = (attr, kind = 'image', set = false) => {
      if (!Object.hasOwn(attrs, attr)) return;
      const values = set ? srcsetURLs(attrs[attr]) : [attrs[attr]];
      values.forEach(url => refs.push({ url, kind, label: tag + '[' + attr + '] at line ' + line }));
    };
    if (tag === 'img' || tag === 'source' && node.parentNode?.tagName === 'picture') {
      for (const attr of ['src', 'data-src']) add(attr);
      for (const attr of ['srcset', 'data-srcset']) add(attr, 'image', true);
    }
    if (tag === 'input' && attrs.type?.toLowerCase() === 'image') add('src');
    if (tag === 'video') add('poster');
    if (tag === 'image' || tag === 'use') { add('href'); add('xlink:href'); }
    if (['object', 'embed'].includes(tag) && /^image\//i.test(attrs.type || '')) add(tag === 'object' ? 'data' : 'src');
    if (tag === 'link') {
      if (/\b(?:icon|apple-touch-icon)\b/i.test(attrs.rel || '') || attrs.as === 'image') { add('href'); add('imagesrcset', 'image', true); }
      if (/\bstylesheet\b/i.test(attrs.rel || '')) add('href', 'stylesheet');
    }
    const css = [];
    if (tag === 'style') css.push((node.childNodes || []).map(n => n.value || '').join(''));
    for (const attr of ['style', 'fill', 'stroke', 'filter', 'mask', 'clip-path', 'cursor']) if (attrs[attr]) css.push(attrs[attr]);
    for (const value of css) for (const url of cssURLs(value)) refs.push({ url, kind: 'css', label: (tag || 'CSS') + ' CSS url at line ' + line });
    for (const child of node.childNodes || []) visit(child);
    if (node.content) visit(node.content);
  }
  visit(doc);
  let external = 0;
  for (const ref of refs) {
    const url = ref.url.trim();
    // Never print full base64, signed links or workstation paths in diagnostics.
    const fail = reason => errors.push(ref.label + ': ' + reason);
    if (!url) { fail('empty resource URL'); continue; }
    if (url.startsWith('#')) continue;
    if (/^data:/i.test(url)) {
      if (ref.kind === 'image' && !/^data:image\/[\w.+-]+[;,]/i.test(url)) fail('expected an image data URI');
      if (url.indexOf(',') < 0 || !url.slice(url.indexOf(',') + 1).trim()) fail('empty or malformed data URI');
      continue;
    }
    if (/^(?:file:|[a-z]:[\\/]|\\\\|~[\\/])/i.test(url)) { fail('machine-local path; embed the actual image bytes for file sharing'); continue; }
    if (/^blob:/i.test(url)) { fail('temporary blob URL is not a saved portable image'); continue; }
    if (/^https?:/i.test(url) || url.startsWith('//')) {
      let host = '';
      try { host = new URL(url.startsWith('//') ? 'https:' + url : url).hostname.toLowerCase(); } catch { fail('malformed network URL'); continue; }
      if (host === 'localhost' || host.endsWith('.localhost') || /^127\./.test(host) || ['[::1]', '0.0.0.0'].includes(host)) { fail('loopback resource depends on the author\'s machine'); continue; }
      if (delivery !== 'web') fail('network resource requires explicit web delivery; embed it for single-file/offline sharing');
      else external++;
      continue;
    }
    if (/^[a-z][\w+.-]*:/i.test(url)) { fail('unsupported resource scheme'); continue; }
    if (delivery === 'single-file') fail('non-inline resource; embed it or explicitly deliver a complete bundle/site');
    else if (delivery === 'bundle') {
      let decoded = url.split(/[?#]/)[0]; try { decoded = decodeURIComponent(decoded); } catch { fail('invalid resource URL encoding'); continue; }
      const parts = decoded.replaceAll('\\', '/').split('/'); let depth = 0;
      const outside = parts.some(part => part === '..' ? --depth < 0 : (part && part !== '.' ? depth++ : depth, false));
      if (/^(?:[\\/]|[a-z]:)/i.test(decoded) || outside) fail('bundle resource must stay beneath the entry HTML directory');
    }
  }
  if (external) warnings.push('External image/CSS URLs require network access; recipient access, authentication and expiry were not verified.');
  if (delivery === 'bundle' && refs.some(r => !/^(?:data:|#)/i.test(r.url.trim()))) warnings.push('Bundle references checked syntactically only; include the referenced files and preserve directory structure.');
  return { errors, warnings, imagesChecked: refs.length };
}
