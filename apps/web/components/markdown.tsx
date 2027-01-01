'use client';

import { createContext, use } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkBreaks from 'remark-breaks';
import remarkCjkFriendly from 'remark-cjk-friendly/parseOnly';
import remarkCjkFriendlyStrikethrough from 'remark-cjk-friendly-gfm-strikethrough/parseOnly';
import remarkGfm from 'remark-gfm';

/** 이 파일이 고치는 만큼만 적은 마크다운 나무의 마디 */
interface Node {
  type: string;
  value?: string;
  url?: string;
  children?: Node[];
  position?: { start: { offset?: number } };
  data?: { hProperties?: Record<string, string>; hChildren?: { type: 'text'; value: string }[] };
}

const OUT = { target: '_blank', rel: 'noopener noreferrer' };
const InLink = createContext(false);
const FLOW = new Set(['root', 'blockquote', 'listItem', 'footnoteDefinition']);
// 풀어 쓴 자모(맥의 파일 이름), 낱자, 글자마디
const HANGUL = /[ᄀ-ᇿㄱ-ㆎ가-힣]/;

/** GFM처럼 끝의 문장부호와 짝 없는 닫는 괄호는 주소로 보지 않는다. */
function addressEnd(text: string): number {
  let end = text.length;
  for (;;) {
    const head = text.slice(0, end);
    if (/[?!.,:*_~'"]$/.test(head) || (head.endsWith(')') && head.split(')').length > head.split('(').length)) end -= 1;
    else return end;
  }
}

/** 한국어로 적은 글에 맞춰 다듬는다. */
function remarkKorean() {
  return (tree: Node, file: { value: unknown }) => {
    const source = String(file.value);
    const tidy = (parent: Node) => {
      parent.children = parent.children?.flatMap((node): Node[] => {
        // 통째로 적은 HTML 덩어리는 줄바꿈과 들여쓰기를 살려 글자로 보인다. 글로 넣으면 줄 앞의 빈칸이 지워져서 그릴 내용을 직접 준다.
        if (node.type === 'html' && FLOW.has(parent.type)) {
          return [{ type: 'paragraph', children: [], data: { hProperties: { className: 'whitespace-pre-wrap' }, hChildren: [{ type: 'text', value: node.value ?? '' }] } }];
        }
        // 글에 그대로 적은 주소는 빈칸까지 이어진다. 뒤에 붙여 쓴 조사("주소에서")를 링크에서 뗀다.
        const text = node.children?.length === 1 && node.children[0]?.type === 'text' ? node.children[0].value ?? '' : '';
        const written = source[node.position?.start.offset ?? -1];
        if (node.type === 'link' && text && node.url?.endsWith(text) && written !== '<' && written !== '[') {
          const end = addressEnd(text.slice(0, Math.max(text.search(HANGUL), 0)));
          if (end > 0 && !/^(https?:\/\/|www\.)$/i.test(text.slice(0, end))) {
            return [
              { ...node, url: node.url.slice(0, node.url.length - text.length + end), children: [{ type: 'text', value: text.slice(0, end) }] },
              { type: 'text', value: text.slice(end) },
            ];
          }
        }
        tidy(node);
        return [node];
      });
    };
    tidy(tree);
  };
}

const COMPONENTS: Components = {
  // 화면의 구역 제목(h2) 아래에 놓이므로 h3부터 쓴다.
  h1: 'h3', h2: 'h4', h3: 'h5', h4: 'h6', h5: 'h6',
  // 걸러져 주소가 비면 글자만 남긴다. 각주처럼 같은 글 안으로 가는 링크만 이 창에서 움직인다.
  a: ({ node: _node, href, children, ...props }) => (href
    ? <a href={href} {...(href.startsWith('#') ? {} : OUT)} {...props}><InLink value>{children}</InLink></a>
    : <>{children}</>),
  // 바깥 이미지를 불러오지 않게 링크로만 보인다. 링크 안에 든 이미지는 바깥 링크를 살리고 글자만 남긴다.
  img: ({ src, alt }) => {
    const inLink = use(InLink);
    const address = typeof src === 'string' ? src : '';
    return address && !inLink ? <a href={address} {...OUT}>{alt || address}</a> : <>{alt || address}</>;
  },
  table: ({ node: _node, ...props }) => <div className="overflow-x-auto"><table {...props} /></div>,
};

/** 사람이 적은 글을 마크다운으로 그린다. 적어 넣은 HTML은 글자로만 보이고, 줄은 한 번만 바꿔도 바뀐다. */
export function Markdown({ children }: { children: string }) {
  return (
    <div className="markdown">
      <ReactMarkdown
        // 1~2일처럼 범위에 쓴 ~가 취소선이 되지 않게 ~~만 받는다.
        // "**중요:**입니다"처럼 문장부호 뒤에 조사를 붙여 써도 굵게가 되도록 한국어에 맞춘 규칙을 더한다. GFM 다음에 와야 한다.
        remarkPlugins={[[remarkGfm, { singleTilde: false }], remarkCjkFriendly, [remarkCjkFriendlyStrikethrough, { singleTilde: false }], remarkBreaks, remarkKorean]}
        remarkRehypeOptions={{ footnoteLabel: '각주', footnoteBackLabel: '본문으로' }}
        components={COMPONENTS}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
