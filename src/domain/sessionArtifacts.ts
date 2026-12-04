export type SessionArtifactKind = 'file' | 'app' | 'link';

export type SessionArtifactRequest =
  | { operation: 'list' }
  | { operation: 'create'; kind: SessionArtifactKind; title: string; source: string }
  | { operation: 'create'; kind: 'file'; title: string; upload: { name: string; base64: string } }
  | { operation: 'revoke'; id: string };

export interface SessionArtifact {
  id: string;
  kind: SessionArtifactKind;
  title: string;
  url: string;
  /** Zero means the link remains active until revoked. */
  expiresAt: number;
}

export const SESSION_ARTIFACT_ACTION_TIMEOUT_MS = 20_000;
export const MAX_SESSION_ARTIFACT_FILE_BYTES = 8 * 1024 * 1024;
