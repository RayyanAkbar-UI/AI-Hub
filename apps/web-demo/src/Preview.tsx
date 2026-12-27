import {
  AiHubError,
  type Artifact,
  type ArtifactPreview,
  type DocumentBlock,
} from '@ai-hub/contracts';
import { Info } from 'lucide-react';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { CreatedFiles } from './files.ts';
import { Media } from './Media.tsx';
import { usePreferences } from './preferences.tsx';

const SECTION_LEVEL = 3;

type ShownBlock =
  | Exclude<DocumentBlock, { readonly type: 'heading' }>
  | { readonly type: 'heading'; readonly level: number; readonly text: string };

/** Headings of the file, below those of the page. A level is never left out, whatever the file says. */
export const withLevels = (blocks: readonly DocumentBlock[]): readonly ShownBlock[] => {
  let last = SECTION_LEVEL;
  return blocks.map((block) => {
    if (block.type !== 'heading') return block;
    last = Math.min(last + 1, SECTION_LEVEL + block.level);
    return { ...block, level: last };
  });
};

const Heading = ({ level, children }: { readonly level: number; readonly children: ReactNode }) => {
  switch (level) {
    case 4:
      return <h4>{children}</h4>;
    case 5:
      return <h5>{children}</h5>;
    default:
      return <h6>{children}</h6>;
  }
};

const Block = ({ block }: { readonly block: ShownBlock }) => {
  const { t } = usePreferences();
  switch (block.type) {
    case 'heading':
      return <Heading level={block.level}>{block.text}</Heading>;
    case 'paragraph':
      return (
        <>
          <p>{block.text}</p>
          {block.footnote !== undefined && <p className="helper">{block.footnote}</p>}
        </>
      );
    case 'list': {
      const items = block.items.map((item, index) => <li key={index}>{item}</li>);
      return block.isNumbered ? <ol>{items}</ol> : <ul>{items}</ul>;
    }
    case 'table':
      return (
        <table>
          <thead>
            <tr>
              {block.header.map((cell, index) => (
                <th key={index} scope="col">
                  {cell}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {block.rows.map((row, index) => (
              <tr key={index}>
                {row.map((cell, column) => (
                  <td key={column}>{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      );
    case 'page_break':
      return <p className="page-break helper">{t('created.pageBreak')}</p>;
  }
};

const Section = ({ title, blocks }: ArtifactPreview['sections'][number]) => {
  const { t } = usePreferences();
  return (
    <>
      {title !== null && <h3>{title}</h3>}
      {withLevels(blocks).map((block, index) => (
        <Block key={index} block={block} />
      ))}
      {title === null && blocks.length === 0 && (
        <p className="helper">{t('created.previewEmpty')}</p>
      )}
    </>
  );
};

/** Always text of this page. Nothing of a file is ever read as HTML. */
export const PreviewContent = ({
  artifact: { displayName, extension },
  preview: { sections, isPartial },
}: {
  readonly artifact: Artifact;
  readonly preview: ArtifactPreview;
}) => {
  const { t } = usePreferences();
  // Sheets and slides are counted. The other kinds of files have one section.
  const partsKey =
    extension === 'pptx' ? 'created.slides' : extension === 'xlsx' ? 'created.sheets' : null;
  return (
    <div className="preview">
      <p className="helper">{t('created.previewNote')}</p>
      {isPartial && (
        <p className="preview-partial">
          <Info size={16} aria-hidden="true" />
          {t('created.previewPartial')}
        </p>
      )}
      {/* Focusable, so that the keyboard can scroll it. */}
      <div
        className="preview-content"
        tabIndex={0}
        role="region"
        aria-label={t('artifact.preview', { name: displayName })}
      >
        {partsKey ? (
          <>
            <p className="sources-title">{t(partsKey)}</p>
            <ol className="preview-parts">
              {sections.map((section, index) => (
                <li key={index}>
                  <Section {...section} />
                </li>
              ))}
            </ol>
          </>
        ) : (
          sections.map((section, index) => <Section key={index} {...section} />)
        )}
      </div>
    </div>
  );
};

/** What was loaded for a file, or why there is nothing. */
const useLoaded = <T extends object>(load: () => Promise<T>): T | 'failed' | 'deleted' | null => {
  const [content, setContent] = useState<T | 'failed' | 'deleted' | null>(null);
  useEffect(() => {
    let ignore = false;
    load().then(
      (loaded) => {
        if (!ignore) setContent(loaded);
      },
      (error: unknown) => {
        const isGone = error instanceof AiHubError && error.data.code === 'INVALID_INPUT';
        if (!ignore) setContent(isGone ? 'deleted' : 'failed');
      },
    );
    return () => {
      ignore = true;
    };
  }, [load]);
  return content;
};

const NoPreview = ({ reason }: { readonly reason: 'failed' | 'deleted' | null }) => {
  const { t } = usePreferences();
  return (
    <p role="status" className="preview helper">
      {t(
        reason === null
          ? 'created.previewLoading'
          : reason === 'deleted'
            ? 'created.deleted'
            : 'created.previewFailed',
      )}
    </p>
  );
};

export const CreatedPreview = ({
  artifact,
  load,
}: {
  readonly artifact: Artifact;
  readonly load: CreatedFiles['preview'];
}) => {
  const { id } = artifact;
  const content = useLoaded(useCallback(() => load(id), [id, load]));
  if (content === null || typeof content === 'string') return <NoPreview reason={content} />;
  return <PreviewContent artifact={artifact} preview={content} />;
};

/** An image, a video or a sound, and what the server says about it. It never plays by itself. */
export const CreatedMedia = ({
  artifact,
  load,
  read,
}: {
  readonly artifact: Artifact;
  readonly load: CreatedFiles['preview'];
  readonly read: CreatedFiles['read'];
}) => {
  const { t } = usePreferences();
  const { id, displayName: name } = artifact;
  const content = useLoaded(
    useCallback(async () => {
      const [{ bytes }, { sections }] = await Promise.all([read(id), load(id)]);
      const facts = sections.flatMap(({ blocks }) =>
        blocks.flatMap((block) => (block.type === 'paragraph' ? [block.text] : [])),
      );
      return { bytes, facts };
    }, [id, load, read]),
  );
  if (content === null || typeof content === 'string') return <NoPreview reason={content} />;
  return (
    <figure className="created-media">
      <Media
        mime={artifact.mime}
        bytes={content.bytes}
        label={t('artifact.previewAlt', { name })}
      />
      <figcaption className="helper">{content.facts.join(' ')}</figcaption>
    </figure>
  );
};
