import type {
  Artifact,
  ArtifactDownload,
  ArtifactPreview,
  StoredFile,
  Uuid,
} from '@ai-hub/contracts';
import { createContext, use } from 'react';

/** Sample files and what can be done with them, for every place that shows one. */
export interface Files {
  readonly samples: readonly Artifact[];
  readonly download: (artifact: Artifact) => Promise<void>;
  readonly read: (id: Uuid) => Promise<ArtifactDownload>;
  /** Files that the person has uploaded. Absent if the client cannot store any. */
  readonly stored?: readonly StoredFile[] | undefined;
  /** Files that tasks have created. Absent if the client cannot store any. */
  readonly created?: CreatedFiles | undefined;
  /** Whether a note or file that is not here was deleted. If not, the page still asks for it. */
  readonly isGone: (id: Uuid) => boolean;
}

export interface CreatedFiles {
  readonly items: readonly Artifact[];
  readonly download: (artifact: Artifact) => Promise<void>;
  /** Returns whether it is gone. */
  readonly remove: (id: Uuid) => Promise<boolean>;
  readonly preview: (id: Uuid) => Promise<ArtifactPreview>;
  /** The file itself, to show an image, a video or a sound. */
  readonly read: (id: Uuid) => Promise<ArtifactDownload>;
}

export const FilesContext = createContext<Files | null>(null);

export const useFiles = (): Files => {
  const files = use(FilesContext);
  if (!files) throw new Error('useFiles needs a FilesContext');
  return files;
};

/** The page policy blocks blob: images, but allows data: ones. See ADR-010. */
export const toDataUrl = (mime: string, bytes: Uint8Array<ArrayBuffer>): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error('The file could not be read'));
    reader.readAsDataURL(new Blob([bytes], { type: mime }));
  });

/** Files that only show what another file looks like are not listed themselves. */
export const listedFiles = (samples: readonly Artifact[]): readonly Artifact[] => {
  const previews = new Set(samples.map(({ previewArtifactId }) => previewArtifactId));
  return samples.filter(({ id }) => !previews.has(id));
};

export const isMedia = ({ mime }: Artifact): boolean => /^(?:image|video|audio)\//.test(mime);

/** Hands a file to the browser's own download. */
export const saveFile = (name: string, mime: string, bytes: Uint8Array<ArrayBuffer>): void => {
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  // The browser reads the blob after this task, so release it later.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
};
