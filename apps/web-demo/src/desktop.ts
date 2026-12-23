/**
 * The Windows app shows this same page, from files inside the program and always at this
 * address. See ADR-011.
 */
export const isDesktopApp = (): boolean => location.hostname === 'tauri.localhost';
