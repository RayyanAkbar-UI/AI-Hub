import type {
  Conversation,
  LocalState,
  Locale,
  Message,
  ModelDescriptor,
  Uuid,
} from '@ai-hub/contracts';
import { formatMicroIdr, formatTimestamp, type Translate } from '@ai-hub/i18n';
import { turnsOf } from './branches.ts';
import {
  browserActionText,
  browserReasonText,
  sourceOutcomeText,
  sourceReasonText,
} from './browser-text.ts';
import { plainText } from './plain-text.ts';
import { isRealConversation } from './real-answers.ts';
import { creditsIn, isReport, realCostIn } from './run-view.ts';

export interface ConversationExport {
  readonly conversation: Conversation;
  readonly state: Pick<
    LocalState,
    'messages' | 'citations' | 'files' | 'artifacts' | 'instructions' | 'notes'
  >;
  readonly models: readonly ModelDescriptor[];
  /** Sample files of the demo. */
  readonly samples: readonly { readonly id: Uuid; readonly displayName: string }[];
  readonly t: Translate;
  readonly locale: Locale;
  readonly now: string;
}

/** Characters that no one sees, among them those that turn the direction of a text. */
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu;

/**
 * A name inside a line that this file writes itself. It stays one line of plain text, whatever a
 * person or a model has put into it: no heading, link, picture or HTML.
 */
const inline = (text: string): string =>
  text
    .replaceAll(INVISIBLE, ' ')
    .replaceAll(/\s+/g, ' ')
    .trim()
    .replaceAll(/[!-/:-@[-`{-~]/g, String.raw`\$&`);

/**
 * A text of a person or a model, letter by letter. The fence is longer than every row of
 * backticks inside, so the text can't end it and never becomes a part of the document.
 */
const verbatim = (text: string): string => {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map(([row]) => row.length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}text\n${text}\n${fence}`;
};

/** The text as the page shows it, with the numbers of its sources. */
const shownText = (message: Message, cited: readonly Uuid[]): string =>
  message.contentParts
    .map((part) => {
      if (part.type === 'text') return isReport(message) ? plainText(part.text) : part.text;
      const number = part.type === 'citation_ref' ? cited.indexOf(part.citationId) + 1 : 0;
      return number > 0 ? `[${number}]` : '';
    })
    .join('');

/**
 * One conversation as Markdown, with every version of a question and all its answers. It has the
 * names of what was used only for as long as that exists, and never its content.
 */
export const exportConversation = ({
  conversation,
  state,
  models,
  samples,
  t,
  locale,
  now,
}: ConversationExport): string => {
  const messages = state.messages.filter((one) => one.conversationId === conversation.id);
  const { questionOf, turns } = turnsOf(messages);
  const nameIn = (
    items: readonly { readonly id: Uuid; readonly displayName: string }[],
    id: Uuid,
  ): string | undefined => items.find((one) => one.id === id)?.displayName;

  // One number for each place, so that every question can be named without doubt.
  const places = new Map<Uuid | null, number>();
  for (const { previousId } of turns.values()) {
    if (!places.has(previousId)) places.set(previousId, places.size + 1);
  }
  const positionOf = (questionId: Uuid) => {
    const turn = turns.get(questionId);
    return {
      number: places.get(turn?.previousId ?? null) ?? 1,
      version: (turn?.versions.indexOf(questionId) ?? 0) + 1,
      count: turn?.versions.length ?? 1,
    };
  };

  const describeUsed = (message: Message): string[] => {
    if (!message.usedContext) return [];
    if (message.usedContext.length === 0) return [t('context.none')];
    const lines = message.usedContext.map(({ source, sourceId, isPartial }) => {
      const instruction = state.instructions.find(({ id }) => id === sourceId);
      const file = nameIn(state.files, sourceId);
      // A note has no name. Its first words would be content.
      const line = {
        note: () =>
          t(state.notes.some(({ id }) => id === sourceId) ? 'note.title' : 'context.noteGone'),
        file: () =>
          file === undefined ? t('context.fileGone') : t('context.file', { name: inline(file) }),
        instruction: () =>
          instruction
            ? t('context.instruction', { name: inline(instruction.title) })
            : t('context.instructionGone'),
      }[source]();
      return `- ${line}${isPartial ? ` (${t('context.partial')})` : ''}`;
    });
    return [`${t('context.usedTitle')}:\n\n${lines.join('\n')}`];
  };

  const describeParts = ({ contentParts }: Message): string[] => {
    // A screenshot is named at its step.
    const screenshots = contentParts.flatMap((part) =>
      part.type === 'browser_step' ? [part.step.screenshotId] : [],
    );
    return contentParts.flatMap((part) => {
      switch (part.type) {
        case 'attachment_ref': {
          const name = nameIn(samples, part.fileId) ?? nameIn(state.files, part.fileId);
          return name === undefined
            ? [t('context.attachedGone')]
            : [t('history.attached', { name: inline(name) })];
        }
        case 'artifact_ref': {
          if (screenshots.includes(part.artifactId)) return [];
          const sample = nameIn(samples, part.artifactId);
          const created = nameIn(state.artifacts, part.artifactId);
          if (sample !== undefined) return [`${t('artifact.title')}: ${inline(sample)}`];
          return created === undefined
            ? [t('context.fileGone')]
            : [`${t('created.title')}: ${inline(created)}`];
        }
        case 'tool_call_result':
          return [`${t(`tool.${part.outcome}`)}: ${inline(part.summary)}`];
        default:
          return [];
      }
    });
  };

  /** What a research task has looked at, and what a browser task has done. */
  const describeLog = ({ contentParts }: Message): string[] => {
    const pages = contentParts.flatMap((part) => {
      if (part.type !== 'source_check') return [];
      const { title, url } = part.source;
      const reason = sourceReasonText(t, part.source);
      return [
        `- ${[...(title === null ? [] : [inline(title)]), inline(url)].join(' · ')}: ${sourceOutcomeText(t, part.source)}${reason === null ? '' : ` · ${reason}`}`,
      ];
    });
    const steps = contentParts.flatMap((part) => {
      if (part.type !== 'browser_step') return [];
      const { action, outcome, screenshotId } = part.step;
      const reason = browserReasonText(t, part.step);
      const file = screenshotId === null ? undefined : nameIn(state.artifacts, screenshotId);
      return [
        [
          `${browserActionText(t, action, inline)}: ${t(`browser.${outcome}`)}`,
          ...(reason === null ? [] : [reason]),
          ...(screenshotId === null
            ? []
            : [file === undefined ? t('context.fileGone') : inline(file)]),
        ].join(' · '),
      ];
    });
    return [
      ...(pages.length > 0 ? [`${t('research.sources')}:\n\n${pages.join('\n')}`] : []),
      ...(steps.length > 0
        ? [
            `${t('browser.log')}:\n\n${steps.map((step, index) => `${index + 1}. ${step}`).join('\n')}`,
          ]
        : []),
    ];
  };

  /** An unknown cost is named as unknown, and never left out or shown as nothing. */
  const realCostOf = (message: Message): string => {
    const cost = realCostIn(message);
    return cost === null
      ? t('real.costNotHere')
      : t('real.cost', { amount: formatMicroIdr(locale, cost) });
  };

  const describeAnswer = (message: Message): string[] => {
    const cited = message.contentParts.flatMap((part) =>
      part.type === 'citation_ref' ? [part.citationId] : [],
    );
    const sources = state.citations.filter(({ id }) => cited.includes(id));
    const order = sources.map(({ id }) => id);
    const text = shownText(message, order);
    const credits = creditsIn(message);
    const isReal = message.mode === 'live';
    const model = models.find(({ id }) => id === message.modelId)?.displayName ?? message.modelId;
    return [
      `### ${t(isReal ? 'real.exportAnswer' : 'export.answer', { model: inline(model ?? '') })}${
        message.stage ? ` · ${t(`council.${message.stage}`)}` : ''
      }`,
      formatTimestamp(locale, message.createdAt),
      ...(message.stage === 'review' ? [t(message.ending ? 'review.failed' : 'review.note')] : []),
      ...(text === '' ? (isReal ? [t('export.noAnswer')] : []) : [verbatim(text)]),
      ...(message.ending ? [`**${t('export.unfinished')}**`] : []),
      ...(message.cutOff ? [`**${t('real.cutOff')}**`] : []),
      ...(credits === null ? [] : [t('answer.cost', { credits })]),
      ...(isReal ? [realCostOf(message)] : []),
      ...describeParts(message),
      ...(sources.length > 0
        ? [
            `${t('citation.title')}:\n\n${sources
              .map(
                ({ linkedClaim, title, sourceUrl, excerpt }, index) =>
                  `${index + 1}. ${inline(linkedClaim)} · ${inline(title)} · ${inline(sourceUrl)}${
                    excerpt === undefined
                      ? ''
                      : ` · ${t('research.passage', { text: inline(excerpt) })}`
                  }`,
              )
              .join('\n')}`,
            t('citation.note'),
          ]
        : []),
      ...describeLog(message),
      ...describeUsed(message),
    ];
  };

  const describeQuestion = (question: Message): string[] => {
    const turn = turns.get(question.id);
    const { number, version, count } = positionOf(question.id);
    const previous = turn?.previousId ? positionOf(turn.previousId) : null;
    // Only where the order of the file does not say it.
    const isPlain = !previous || (previous.count === 1 && previous.number === number - 1);
    const answers = messages.filter(
      ({ id, role }) => role !== 'user' && questionOf.get(id) === question.id,
    );
    return [
      `## ${
        count > 1
          ? t('export.version', { number, version, count })
          : t('export.question', { number })
      }`,
      formatTimestamp(locale, question.createdAt),
      ...(isPlain
        ? []
        : [t('export.follows', { number: previous.number, version: previous.version })]),
      verbatim(shownText(question, [])),
      ...describeParts(question),
      ...(answers.length > 0
        ? answers.flatMap(describeAnswer)
        : [t('export.noAnswer'), ...(question.mode === 'live' ? [t('real.costNotHere')] : [])]),
    ];
  };

  const questions = messages.filter(({ role }) => role === 'user');
  // Answers from before the first question, which only very old data can have.
  const others = messages.filter(({ id }) => (questionOf.get(id) ?? null) === null);
  return `${[
    `# ${inline(conversation.title) || t('history.untitled')}`,
    `**${t(isRealConversation(conversation) ? 'real.exportNotice' : 'export.simulated')}**`,
    t('export.exportedAt', { time: formatTimestamp(locale, now) }),
    ...others.flatMap(describeAnswer),
    ...questions.flatMap(describeQuestion),
  ].join('\n\n')}\n`;
};

/** Never the title, which could be anything, also a name that a system does not accept. */
export const exportFileName = (t: Translate, now: string): string =>
  `${t('export.fileName')}-${now.slice(0, 10)}.md`;
