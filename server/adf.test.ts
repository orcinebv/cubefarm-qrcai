import { describe, expect, it } from 'vitest';
import { fromAdf, toAdf } from './adf.ts';

const doc = (...content: object[]) => ({ type: 'doc', version: 1, content });
const p = (...content: object[]) => ({ type: 'paragraph', content });
const t = (text: string, marks?: object[]) => ({ type: 'text', text, ...(marks ? { marks } : {}) });

describe('toAdf', () => {
  it('makes paragraphs from blank-line-separated text, with line breaks inside them', () => {
    expect(toAdf('Depends on #3\nand #4\n\nSecond')).toEqual(doc(p(t('Depends on #3'), { type: 'hardBreak' }, t('and #4')), p(t('Second'))));
  });

  it('keeps fenced code as a code block', () => {
    expect(toAdf('Run:\n```bash\nnpm test\n\nnpm run build\n```')).toEqual(
      doc(p(t('Run:')), { type: 'codeBlock', attrs: { language: 'bash' }, content: [t('npm test\n\nnpm run build')] }),
    );
  });

  it('gives an empty document for empty text', () => {
    expect(toAdf('\n\n')).toEqual(doc());
  });
});

describe('fromAdf', () => {
  it('reads back what toAdf wrote', () => {
    const text = 'Depends on #3\nand #4\n\n```ts\nconst a = 1;\n```\n\nThe end';
    expect(fromAdf(toAdf(text))).toBe(text);
  });

  it('reads headings, lists, links, mentions and quotes', () => {
    const adf = doc(
      { type: 'heading', attrs: { level: 2 }, content: [t('Goal')] },
      { type: 'bulletList', content: [{ type: 'listItem', content: [p(t('one'))] }, { type: 'listItem', content: [p(t('two'))] }] },
      { type: 'orderedList', attrs: { order: 1 }, content: [{ type: 'listItem', content: [p(t('first'))] }] },
      p(t('see '), t('docs', [{ type: 'link', attrs: { href: 'https://x.dev' } }]), t(', ask '), { type: 'mention', attrs: { text: '@Ann' } }),
      { type: 'blockquote', content: [p(t('quoted'))] },
    );
    expect(fromAdf(adf)).toBe('## Goal\n\n- one\n- two\n\n1. first\n\nsee [docs](https://x.dev), ask @Ann\n\n> quoted');
  });

  it('is empty for a missing description', () => {
    expect(fromAdf(null)).toBe('');
    expect(fromAdf(undefined)).toBe('');
  });
});
