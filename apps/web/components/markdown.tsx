import ReactMarkdown, { type Components } from 'react-markdown';
import remarkBreaks from 'remark-breaks';
import remarkGfm from 'remark-gfm';

const OUT = { target: '_blank', rel: 'noopener noreferrer' };

const COMPONENTS: Components = {
  // 화면의 구역 제목(h2) 아래에 놓이므로 h3부터 쓴다.
  h1: 'h3', h2: 'h4', h3: 'h5', h4: 'h6', h5: 'h6',
  // 걸러져 주소가 비면 글자만 남긴다. 각주처럼 같은 글 안으로 가는 링크만 이 창에서 움직인다.
  a: ({ node: _node, href, children, ...props }) => (href ? <a href={href} {...(href.startsWith('#') ? {} : OUT)} {...props}>{children}</a> : <>{children}</>),
  // 바깥 이미지를 불러오지 않게 링크로만 보인다.
  img: ({ src, alt }) => (typeof src === 'string' && src ? <a href={src} {...OUT}>{alt || src}</a> : <>{alt}</>),
  table: ({ node: _node, ...props }) => <div className="overflow-x-auto"><table {...props} /></div>,
};

/** 사람이 적은 글을 마크다운으로 그린다. 적어 넣은 HTML은 글자로만 보이고, 줄은 한 번만 바꿔도 바뀐다. */
export function Markdown({ children }: { children: string }) {
  return (
    <div className="markdown">
      <ReactMarkdown
        // 1~2일처럼 범위에 쓴 ~가 취소선이 되지 않게 ~~만 받는다.
        remarkPlugins={[[remarkGfm, { singleTilde: false }], remarkBreaks]}
        remarkRehypeOptions={{ footnoteLabel: '각주', footnoteBackLabel: '본문으로' }}
        components={COMPONENTS}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
