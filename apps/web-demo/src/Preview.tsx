import {
  AiHubError,
  type Artifact,
  type ArtifactPreview,
  type DocumentBlock,
} from '@ai-hub/contracts';
import { Info } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { CreatedFiles } from './files.ts';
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

export const CreatedPreview = ({
  artifact,
  load,
}: {
  readonly artifact: Artifact;
  readonly load: CreatedFiles['preview'];
}) => {
  const { t } = usePreferences();
  const [content, setContent] = useState<ArtifactPreview | 'failed' | 'deleted' | null>(null);
  const { id } = artifact;

  useEffect(() => {
    let ignore = false;
    load(id).then(
      (preview) => {
        if (!ignore) setContent(preview);
      },
      (error: unknown) => {
        const isGone = error instanceof AiHubError && error.data.code === 'INVALID_INPUT';
        if (!ignore) setContent(isGone ? 'deleted' : 'failed');
      },
    );
    return () => {
      ignore = true;
    };
  }, [id, load]);

  if (content === null || typeof content === 'string') {
    return (
      <p role="status" className="preview helper">
        {t(
          content === null
            ? 'created.previewLoading'
            : content === 'deleted'
              ? 'created.deleted'
              : 'created.previewFailed',
        )}
      </p>
    );
  }
  return <PreviewContent artifact={artifact} preview={content} />;
};
