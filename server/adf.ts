// Atlassian Document Format (Jira's rich text: descriptions, comments) to and from the plain text the office and its
// agents deal in. Reading keeps what an issue body needs to stay useful (paragraphs, line breaks, headings, lists,
// code, links, mentions); writing makes paragraphs, line breaks and fenced code blocks. Pure.

interface AdfNode {
  type: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  content?: AdfNode[];
}

/** Plain text as an ADF document: blank-line-separated paragraphs (single newlines become line breaks) and ``` code blocks. */
export function toAdf(text: string): object {
  const content: object[] = [];
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let para: string[] = [];
  const flush = () => {
    while (para.length && !para[para.length - 1].trim()) para.pop();
    if (para.length) {
      const inline: object[] = [];
      para.forEach((line, i) => {
        if (i) inline.push({ type: 'hardBreak' });
        if (line) inline.push({ type: 'text', text: line });
      });
      content.push({ type: 'paragraph', content: inline });
    }
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const fence = /^```(\S*)\s*$/.exec(lines[i]);
    if (fence) {
      const end = lines.findIndex((l, j) => j > i && /^```\s*$/.test(l));
      if (end > i) {
        flush();
        const code = lines.slice(i + 1, end).join('\n');
        content.push({ type: 'codeBlock', ...(fence[1] ? { attrs: { language: fence[1] } } : {}), content: code ? [{ type: 'text', text: code }] : [] });
        i = end;
        continue;
      }
    }
    if (!lines[i].trim()) flush();
    else para.push(lines[i]);
  }
  flush();
  return { type: 'doc', version: 1, content };
}

function inline(n: AdfNode): string {
  switch (n.type) {
    case 'text': {
      const text = n.text ?? '';
      const href = n.marks?.find((m) => m.type === 'link')?.attrs?.href;
      if (n.marks?.some((m) => m.type === 'code')) return `\`${text}\``;
      return typeof href === 'string' && href !== text ? `[${text}](${href})` : text;
    }
    case 'hardBreak':
      return '\n';
    case 'mention':
    case 'emoji':
    case 'date':
    case 'status':
      return String(n.attrs?.text ?? n.attrs?.shortName ?? n.attrs?.timestamp ?? '');
    case 'inlineCard':
      return String(n.attrs?.url ?? '');
    default:
      return (n.content ?? []).map(inline).join('');
  }
}

const indent = (text: string, first: string, rest: string) =>
  text
    .split('\n')
    .map((l, i) => (i ? rest : first) + l)
    .join('\n');

function block(n: AdfNode): string {
  const kids = n.content ?? [];
  switch (n.type) {
    case 'paragraph':
      return kids.map(inline).join('');
    case 'heading':
      return `${'#'.repeat(Number(n.attrs?.level) || 1)} ${kids.map(inline).join('')}`;
    case 'codeBlock':
      return `\`\`\`${typeof n.attrs?.language === 'string' ? n.attrs.language : ''}\n${kids.map(inline).join('')}\n\`\`\``;
    case 'bulletList':
      return kids.map((li) => indent(blocks(li.content ?? [], '\n'), '- ', '  ')).join('\n');
    case 'orderedList': {
      const start = Number(n.attrs?.order) || 1;
      return kids.map((li, i) => indent(blocks(li.content ?? [], '\n'), `${start + i}. `, '   ')).join('\n');
    }
    case 'taskList':
      return kids.map((t) => `- [${t.attrs?.state === 'DONE' ? 'x' : ' '}] ${(t.content ?? []).map(inline).join('')}`).join('\n');
    case 'blockquote':
      return indent(blocks(kids, '\n\n'), '> ', '> ');
    case 'rule':
      return '---';
    case 'mediaSingle':
    case 'mediaGroup':
      return '';
    default:
      return kids.some((k) => k.type === 'text' || k.type === 'hardBreak') ? kids.map(inline).join('') : blocks(kids, '\n\n');
  }
}

function blocks(nodes: AdfNode[], sep: string): string {
  return nodes
    .map(block)
    .filter((t) => t !== '')
    .join(sep);
}

/** An ADF document (or nothing, for an empty field) as plain text. */
export function fromAdf(doc: unknown): string {
  if (!doc || typeof doc !== 'object') return typeof doc === 'string' ? doc : '';
  return blocks((doc as AdfNode).content ?? [], '\n\n');
}
