'use strict';

// The Samsung Emscripten (fastcomp 1.39.4.7) lowers 64-bit atomics to library calls, and its
// __atomic_compare_exchange_8 helper has the wrong signature ("asm2wasm adding operands in call to
// $___atomic_compare_exchange_8"): compare_exchange_* on an 8-byte atomic returns the lowest bit
// of the old value and leaves expected untouched, causing spin loops to hang forever.
// 32-bit atomics compile to real wasm instructions, and C11/compiler atomic builtins cannot have
// their widths verified statically across all C sources, so native code uses <= 4-byte std::atomic
// for compare_exchange in C++ and PLT_MUTEX in C.

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const NATIVE_DIRS = ['wasm', 'moonlight-common-c/src', 'libgamestream'];
const SMALL_TYPES = new Set([
  'bool', 'char', 'signed char', 'unsigned char', 'char16_t', 'char32_t', 'wchar_t',
  'short', 'unsigned short', 'int', 'unsigned', 'unsigned int', 'long', 'unsigned long',
  'int8_t', 'uint8_t', 'int16_t', 'uint16_t', 'int32_t', 'uint32_t',
  'size_t', 'ssize_t', 'ptrdiff_t', 'intptr_t', 'uintptr_t', 'float',
  'samsung::wasm::SessionId', 'ConnectionState',
]);

const ATOMIC_ALIAS_TYPES = {
  schar: 'signed char',
  uchar: 'unsigned char',
  ushort: 'unsigned short',
  uint: 'unsigned int',
  ulong: 'unsigned long',
  llong: 'long long',
  ullong: 'unsigned long long',
};

function isSmallType(type) {
  const normalized = type
    .replace(/\bstd::/g, '')
    .replace(/\b(const|volatile)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return SMALL_TYPES.has(normalized) || normalized.endsWith('*');
}

function stripCommentsAndStrings(source) {
  let out = '';
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    if (c === '/' && source[i + 1] === '/') {
      const end = source.indexOf('\n', i);
      i = end < 0 ? source.length : end;
    } else if (c === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      const stop = end < 0 ? source.length : end + 2;
      out += source.slice(i, stop).replace(/[^\n]/g, ' ');
      i = stop;
    } else if (c === '"' || c === '\'') {
      let j = i + 1;
      while (j < source.length && source[j] !== c && source[j] !== '\n') {
        j += source[j] === '\\' ? 2 : 1;
      }
      out += c + source.slice(i + 1, j).replace(/[^\n]/g, ' ') + c;
      i = j + 1;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

function listNativeFiles(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listNativeFiles(full));
    } else if (/\.(hpp|cpp|h|c)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

const files = NATIVE_DIRS.flatMap(listNativeFiles).sort();
assert(files.length > 0, 'native source files must be discovered');

// Track every declared std::atomic variable/member across all native files so a short name
// declared as 4-byte in one file cannot mask an 8-byte atomic with the same name elsewhere.
const atomicTypesByName = new Map();
const codeByFile = new Map();

function recordType(name, type, file) {
  if (!atomicTypesByName.has(name)) {
    atomicTypesByName.set(name, []);
  }
  atomicTypesByName.get(name).push({ type, file });
}

const FORBIDDEN_PATTERNS = [
  { re: /#\s*include\s*<stdatomic\.h>/, label: 'C11 <stdatomic.h>' },
  { re: /\b_Atomic\b/, label: 'C11 _Atomic' },
  { re: /\b__atomic_\w+/, label: '__atomic_* builtin' },
  { re: /\b__c11_atomic_\w+/, label: '__c11_atomic_* builtin' },
  { re: /\b__sync_\w+/, label: '__sync_* builtin' },
];

// libgamestream/http_context.c uses 4-byte __atomic_load_n / __atomic_store_n on volatile int cancelled.
const allowedLoadStoreBuiltinFiles = new Set([path.join('libgamestream', 'http_context.c')]);

for (const file of files) {
  const raw = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const code = stripCommentsAndStrings(raw);
  codeByFile.set(file, code);

  for (const forbidden of FORBIDDEN_PATTERNS) {
    for (const match of code.matchAll(new RegExp(forbidden.re.source, 'g'))) {
      if (allowedLoadStoreBuiltinFiles.has(file) &&
          (match[0] === '__atomic_load_n' || match[0] === '__atomic_store_n')) {
        continue;
      }
      assert(false, `${file} uses forbidden ${forbidden.label}: ${match[0]}`);
    }
  }

  // Collect custom type aliases to std::atomic
  const customAliases = new Map();
  for (const m of code.matchAll(/\busing\s+([A-Za-z_]\w*)\s*=\s*(?:std::)?atomic\s*<((?:[^<>;{}()]|<[^<>;{}()]*>)+)>/g)) {
    customAliases.set(m[1], m[2].trim());
  }
  for (const m of code.matchAll(/\btypedef\s+(?:std::)?atomic\s*<((?:[^<>;{}()]|<[^<>;{}()]*>)+)>\s+([A-Za-z_]\w*)\s*;/g)) {
    customAliases.set(m[2], m[1].trim());
  }

  // Collect std::atomic<T> declarations
  for (const m of code.matchAll(/\b(?:std::)?atomic\s*<((?:[^<>;{}()]|<[^<>;{}()]*>)+)>\s*(?:&&?|\*)?\s*([A-Za-z_]\w*)/g)) {
    recordType(m[2], m[1].trim(), file);
  }
  // Collect std::atomic_* alias declarations
  for (const m of code.matchAll(/\b(?:std::)?atomic_([a-z]\w*)\s*(?:&&?|\*)?\s*([A-Za-z_]\w*)/g)) {
    const resolved = ATOMIC_ALIAS_TYPES[m[1]] || m[1];
    recordType(m[2], resolved, file);
  }
  // Collect custom alias declarations
  for (const [aliasName, innerType] of customAliases.entries()) {
    const re = new RegExp(`\\b${aliasName}\\s*(?:&&?|\\*)?\\s*([A-Za-z_]\\w*)`, 'g');
    for (const m of code.matchAll(re)) {
      recordType(m[1], innerType, file);
    }
  }
}

// Only diagnostic_log.hpp may hold 64-bit std::atomic counters (and never compare_exchange on them).
const allowedWideFiles = new Set([path.join('wasm', 'diagnostic_log.hpp')]);
for (const [name, entries] of atomicTypesByName.entries()) {
  for (const { type, file } of entries) {
    if (!isSmallType(type)) {
      assert(allowedWideFiles.has(file), `${file} declares wide std::atomic<${type}> ${name}`);
    }
  }
}

// Every compare_exchange call must target a known <= 4-byte atomic and never an unknown/wide one.
for (const [file, code] of codeByFile.entries()) {
  for (const m of code.matchAll(/\b([A-Za-z_]\w*)\s*(?:\.|->)\s*compare_exchange_(?:weak|strong)\b/g)) {
    const name = m[1];
    const decls = atomicTypesByName.get(name);
    assert(decls && decls.length > 0, `${file} runs compare_exchange on undeclared/opaque atomic '${name}'`);
    for (const decl of decls) {
      assert(isSmallType(decl.type), `${file} runs compare_exchange on wide atomic '${name}' (type ${decl.type} in ${decl.file})`);
    }
  }
  for (const m of code.matchAll(/\b(?:std::)?atomic_compare_exchange_(?:weak|strong)(?:_explicit)?\s*\(\s*&?\s*([A-Za-z_]\w*)/g)) {
    const name = m[1];
    const decls = atomicTypesByName.get(name);
    assert(decls && decls.length > 0, `${file} runs atomic_compare_exchange on undeclared/opaque atomic '${name}'`);
    for (const decl of decls) {
      assert(isSmallType(decl.type), `${file} runs atomic_compare_exchange on wide atomic '${name}' (type ${decl.type} in ${decl.file})`);
    }
  }
}

console.log('wasm atomics guard tests passed');
