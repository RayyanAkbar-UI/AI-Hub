import { DRAWING, XML } from './xml.ts';

/** From the light theme of the design system. The files are printed, so there is no dark one. */
export const COLOR = {
  text: '191D17',
  muted: '51574B',
  accent: '365414',
  soft: 'E4EDCF',
  line: 'D0D4C9',
  white: 'FFFFFF',
} as const;

/**
 * Six colors for charts, always in this order. Checked as neighbors for the common kinds of color
 * blindness, and each has a contrast of 3:1 on white.
 */
export const SERIES_COLORS = ['5A8A12', '6A4CE2', 'D0641A', '257DE0', 'B88700', 'C43B6E'] as const;
export const seriesColor = (index: number): string =>
  SERIES_COLORS[index % SERIES_COLORS.length] ?? COLOR.accent;

/** On every computer with Office, so no font has to be in the file. */
export const OFFICE_FONT = 'Arial';

const line = '<a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>';
const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
const effect = '<a:effectStyle><a:effectLst/></a:effectStyle>';
const font = `<a:latin typeface="${OFFICE_FONT}"/><a:ea typeface=""/><a:cs typeface=""/>`;
const rgb = (name: string, color: string) => `<a:${name}><a:srgbClr val="${color}"/></a:${name}>`;

export const THEME = `${XML}<a:theme xmlns:a="${DRAWING}/main" name="AI Hub"><a:themeElements><a:clrScheme name="AI Hub">${rgb('dk1', COLOR.text)}${rgb('lt1', COLOR.white)}${rgb('dk2', COLOR.accent)}${rgb('lt2', COLOR.soft)}${SERIES_COLORS.map((color, index) => rgb(`accent${index + 1}`, color)).join('')}${rgb('hlink', COLOR.accent)}${rgb('folHlink', COLOR.muted)}</a:clrScheme><a:fontScheme name="AI Hub"><a:majorFont>${font}</a:majorFont><a:minorFont>${font}</a:minorFont></a:fontScheme><a:fmtScheme name="AI Hub"><a:fillStyleLst>${fill.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${line.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${effect.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fill.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
