export const SESSION_IMAGE_PREFIX = 'codex-image:';

export function isSessionImageReference(source: string): boolean {
  return /^codex-image:[a-f0-9]{32}$/.test(source);
}

export function isPreviewableSessionImage(source: string): boolean {
  return /^(?:https?:\/\/|data:image\/)/i.test(source) || isSessionImageReference(source);
}
