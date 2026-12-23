// Textos do jogo: os arquivos em src/i18n/locales têm que estar completos e
// combinando entre si, e nenhum texto pode ficar escrito direto nas telas.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from '@babel/parser';
import { createTranslator, flatten, pickLanguage, splitTags } from '../src/i18n/translate.js';

const SRC = fileURLToPath(new URL('../src', import.meta.url));
const SERVER = fileURLToPath(new URL('../../server/src', import.meta.url));
const LOCALES = join(SRC, 'i18n/locales');
const PLURAL = /_(zero|one|two|few|many|other)$/;

const read = (path) => readFileSync(path, 'utf8');
const listFiles = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile() && /\.jsx?$/.test(f.name))
  .map((f) => join(f.parentPath, f.name));

const locales = Object.fromEntries(readdirSync(LOCALES).map((f) => [f.replace('.json', ''), flatten(JSON.parse(read(join(LOCALES, f))))]));
const base = locales['pt-BR'];
const sources = listFiles(SRC).map((path) => ({ file: relative(SRC, path), code: read(path) }));

/** Percorre a árvore do código (Babel), avisando também quem são os pais de cada nó. */
function walk(node, visit, parents = []) {
  if (!node || typeof node.type !== 'string') return;
  visit(node, parents);
  for (const value of Object.values(node)) {
    for (const child of Array.isArray(value) ? value : [value]) {
      if (child && typeof child.type === 'string') walk(child, visit, [...parents, node]);
    }
  }
}
const astOf = ({ code }) => parse(code, { sourceType: 'module', plugins: ['jsx'] }).program;

/** Chaves usadas no código: fixas (`t('a.b')`) e com parte variável (`t(\`a.${x}\`)`). */
function usedKeys() {
  const fixed = new Map();
  const dynamic = new Set();
  const collect = (node, file) => {
    if (node?.type === 'StringLiteral') fixed.set(node.value, file);
    else if (node?.type === 'TemplateLiteral') dynamic.add(node.quasis[0].value.cooked);
    else if (node?.type === 'ConditionalExpression') { collect(node.consequent, file); collect(node.alternate, file); }
    else if (node?.type === 'LogicalExpression') { collect(node.left, file); collect(node.right, file); }
  };
  for (const source of sources) {
    walk(astOf(source), (node) => {
      if (node.type === 'CallExpression' && ['t', 'translate'].includes(node.callee.name)) collect(node.arguments[0], source.file);
      if (node.type === 'JSXAttribute' && node.name.name === 'k') {
        collect(node.value.type === 'JSXExpressionContainer' ? node.value.expression : node.value, source.file);
      }
      // listas de chaves em constantes: { titleKey: 'home.title' }
      if (node.type === 'ObjectProperty' && /Key$/.test(node.key.name ?? '') && node.value.type === 'StringLiteral') {
        fixed.set(node.value.value, source.file);
      }
    });
  }
  return { fixed, dynamic };
}
const exists = (key) => key in base || `${key}_other` in base;

describe('arquivos de idioma', () => {
  test('português e inglês existem', () => {
    assert.deepEqual(Object.keys(locales).sort(), ['en', 'pt-BR']);
    assert.ok(Object.keys(base).length > 300);
  });

  test('todos os idiomas têm as mesmas chaves', () => {
    for (const [lang, messages] of Object.entries(locales)) {
      const missing = Object.keys(base).filter((k) => !(k in messages));
      const extra = Object.keys(messages).filter((k) => !(k in base));
      assert.deepEqual({ missing, extra }, { missing: [], extra: [] }, lang);
    }
  });

  test('mesmas variáveis {x} e mesmos destaques <b> em todos os idiomas, sem texto vazio', () => {
    const marks = (text) => [...text.matchAll(/\{(\w+)\}|<\/?(\w+)>/g)].map((m) => m[0]).sort();
    for (const [lang, messages] of Object.entries(locales)) {
      for (const [key, text] of Object.entries(messages)) {
        assert.ok(typeof text === 'string' && text.trim(), `${lang}: ${key} vazio`);
        // na forma singular dá para escrever "1" ou "um" em vez de {count}
        const ignoreCount = (list) => (PLURAL.test(key) ? list.filter((m) => m !== '{count}') : list);
        assert.deepEqual(ignoreCount(marks(text)), ignoreCount(marks(base[key])), `${lang}: ${key}`);
      }
    }
  });

  test('toda forma no plural tem singular e plural', () => {
    for (const [lang, messages] of Object.entries(locales)) {
      for (const key of Object.keys(messages).filter((k) => PLURAL.test(k))) {
        const root = key.replace(PLURAL, '');
        assert.ok(`${root}_one` in messages && `${root}_other` in messages, `${lang}: ${root}`);
      }
    }
  });

  test('o inglês não ficou com texto em português', () => {
    const suspicious = /[ãõçâêôáéíóú]|\b(você|não|para|rodada|sala|jogador|palavra|votar)\b/i;
    for (const [key, text] of Object.entries(locales.en)) {
      assert.ok(!suspicious.test(text), `${key}: ${text}`);
    }
  });
});

describe('uso dos textos', () => {
  const { fixed, dynamic } = usedKeys();

  test('toda chave usada nas telas existe', () => {
    assert.ok(fixed.size > 200, `só ${fixed.size} chaves encontradas`);
    const missing = [...fixed].filter(([key]) => !exists(key)).map(([key, file]) => `${key} (${file})`);
    assert.deepEqual(missing, []);
    for (const prefix of dynamic) assert.ok(Object.keys(base).some((k) => k.startsWith(prefix)), `nada começa com "${prefix}"`);
  });

  test('nenhum texto sobrando nos arquivos de idioma', () => {
    const used = (key) => {
      const root = key.replace(PLURAL, '');
      return fixed.has(key) || fixed.has(root) || [...dynamic].some((p) => p && key.startsWith(p));
    };
    assert.deepEqual(Object.keys(base).filter((k) => !used(k)), []);
  });

  test('todo erro, aviso e motivo de fechamento do servidor tem tradução', () => {
    const server = listFiles(SERVER).map(read).join('\n');
    const codes = new Set([...server.matchAll(/(?:GameError|fail|refuse)\(\s*'([A-Z_]+)'/g)].map((m) => m[1]));
    for (const m of server.matchAll(/ValidationError\([^)]*'([A-Z_]+)'\)/g)) codes.add(m[1]);
    for (const extra of ['BAD_REQUEST', 'ROOM_EXPIRED', 'ROOM_NOT_FOUND', 'OUTDATED_CLIENT', 'OFFLINE', 'TIMEOUT']) codes.add(extra);
    assert.ok(codes.size > 35, `só ${codes.size} códigos`);
    for (const code of codes) assert.ok(exists(`errors.${code}`), `errors.${code}`);
    for (const m of server.matchAll(/'([A-Z_]+)', \{ detail: '(\w+)'/g)) assert.ok(exists(`errors.${m[1]}_${m[2]}`), `errors.${m[1]}_${m[2]}`);

    const notices = new Set([...server.matchAll(/(?:notice|noticeAbout)\('\w+', '(\w+)'/g)].map((m) => m[1]));
    for (const m of server.matchAll(/abortGame\('(\w+)'/g)) notices.add(m[1]);
    for (const m of server.matchAll(/kind: 'error', code: '(\w+)'/g)) notices.add(m[1]);
    assert.ok(notices.size >= 9, `só ${notices.size} avisos`);
    for (const code of notices) assert.ok(exists(`notices.${code}`), `notices.${code}`);
  });

  test('nenhum texto escrito direto nas telas', () => {
    const VISIBLE_ATTRS = new Set(['aria-label', 'title', 'placeholder', 'alt', 'label', 'hint', 'help', 'text', 'note', 'waiting', 'emptyText', 'disabledText']);
    const hasWords = (s) => /\p{L}{2,}/u.test(s);
    // Só o que não é texto de tela: o nome dos idiomas (cada um no próprio idioma) fica em i18n/index.js.
    const problems = [];
    for (const source of sources.filter((s) => !s.file.startsWith('i18n'))) {
      walk(astOf(source), (node, parents) => {
        const at = `${source.file}:${node.loc?.start.line}`;
        if (node.type === 'JSXText' && hasWords(node.value)) problems.push(`${at} ${node.value.trim()}`);
        const text = node.type === 'StringLiteral' ? node.value : node.type === 'TemplateElement' ? node.value.cooked : null;
        if (text === null || !hasWords(text)) return;
        if (/[ãõçâêôáéíóúÃÕÇÂÊÔÁÉÍÓÚ]/.test(text)) problems.push(`${at} "${text}"`);
        // dentro de t('…')? é chave, não texto
        if (parents.some((p) => p.type === 'CallExpression')) return;
        const attr = parents.findLast((p) => p.type === 'JSXAttribute');
        const container = parents.findLast((p) => p.type === 'JSXExpressionContainer' || p.type === 'JSXAttribute');
        if (attr && attr === container || (attr && parents.indexOf(attr) === parents.indexOf(container) - 1)) {
          if (VISIBLE_ATTRS.has(attr.name.name)) problems.push(`${at} ${attr.name.name}="${text}"`);
        } else if (container?.type === 'JSXExpressionContainer') {
          // {cond ? 'texto' : 'outro'} como filho de um elemento
          const inTest = parents.some((p) => p.type === 'BinaryExpression' || p.type === 'MemberExpression' || p.type === 'ObjectExpression');
          if (!inTest) problems.push(`${at} {"${text}"}`);
        }
      });
    }
    assert.deepEqual(problems, []);
  });
});

describe('tradutor', () => {
  const messages = { a: { hi: 'Oi, {name}!', votes_one: '{count} voto', votes_other: '{count} votos' }, only: 'só aqui' };
  const t = createTranslator({ lang: 'pt-BR', messages: { a: { hi: 'Olá {name}' } }, fallback: messages, plural: (n) => (n === 1 ? 'one' : 'other') });

  test('troca variáveis e escolhe singular/plural', () => {
    assert.equal(t('a.hi', { name: 'Ana' }), 'Olá Ana');
    assert.equal(t('a.votes', { count: 1 }), '1 voto');
    assert.equal(t('a.votes', { count: 0 }), '0 votos');
    assert.equal(t('a.votes', { count: 5 }), '5 votos');
  });

  test('texto que falta em um idioma cai no português; chave inexistente aparece como está', () => {
    assert.equal(t('only'), 'só aqui');
    assert.equal(t('nao.existe'), 'nao.existe');
    assert.equal(t.has('only'), true);
    assert.equal(t.has('a.votes'), true);
    assert.equal(t.has('nao.existe'), false);
  });

  test('sem regra própria usa a do navegador (outros idiomas no futuro)', () => {
    const en = createTranslator({ lang: 'en', messages });
    assert.equal(en('a.votes', { count: 1 }), '1 voto');
    assert.equal(en('a.votes', { count: 2 }), '2 votos');
  });

  test('separa os trechos em destaque', () => {
    assert.deepEqual(splitTags('Votou em <b>Ana</b>.'), ['Votou em ', { tag: 'b', text: 'Ana' }, '.']);
    assert.deepEqual(splitTags('sem nada'), ['sem nada']);
  });

  test('idioma inicial: o salvo > português para quem já jogava > o do navegador', () => {
    const codes = ['pt-BR', 'en'];
    const pick = (o) => pickLanguage({ codes, base: 'pt-BR', ...o });
    assert.equal(pick({ saved: 'en', returning: true, browser: ['pt-BR'] }), 'en');
    assert.equal(pick({ saved: 'xx', returning: false, browser: ['en-US'] }), 'en');
    assert.equal(pick({ returning: true, browser: ['en-US'] }), 'pt-BR', 'quem já jogava em português não muda sozinho');
    assert.equal(pick({ returning: false, browser: ['pt-PT', 'en'] }), 'pt-BR');
    assert.equal(pick({ returning: false, browser: ['es-MX', 'pt-BR'] }), 'pt-BR');
    assert.equal(pick({ returning: false, browser: ['es-MX', 'de'] }), 'en', 'nenhum conhecido: inglês');
    assert.equal(pick({ returning: false, browser: [] }), 'en');
  });
});
