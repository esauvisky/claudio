import type { Attachment } from '@claudio/protocol';
import { uploadFile } from './api.js';

const MAX_IMAGES = 5;
const MAX_FILES = 10;
export const LIMITS_NOTICE = `A message takes at most ${MAX_IMAGES} images and ${MAX_FILES} files.`;

// The image types Claude can see. Any other image goes with the message as a file.
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const isImage = (file: File): boolean => IMAGE_TYPES.includes(file.type);

export type Attached = { attachment: Attachment; label: string };

// What the owner was writing in a session, kept on this device until it is sent.
export type Draft = { text: string; attached: Attached[] };

const draftKey = (sessionId: string): string => `claudio.draft.${sessionId}`;

export function loadDraft(sessionId: string): Draft {
  const stored = localStorage.getItem(draftKey(sessionId));
  return stored === null ? { text: '', attached: [] } : (JSON.parse(stored) as Draft);
}

export function saveDraft(sessionId: string, draft: Draft): void {
  if (draft.text.length === 0 && draft.attached.length === 0) localStorage.removeItem(draftKey(sessionId));
  else localStorage.setItem(draftKey(sessionId), JSON.stringify(draft));
}

// What the message text calls an attachment, so the owner can point at it; the daemon labels the attachment with the same.
export function token(number: number, fileName: string | null): string {
  return fileName === null ? `[Image #${number}]` : `[File #${number}: ${fileName}]`;
}

export const lastNumber = (attachments: Attachment[]): number => Math.max(0, ...attachments.map((attachment) => attachment.number));

export function fits(attached: Attached[], files: File[]): boolean {
  const images = attached.filter((entry) => entry.attachment.kind === 'image').length + files.filter(isImage).length;
  return images <= MAX_IMAGES && attached.length + files.length - images <= MAX_FILES;
}

type Numbered = { file: File; number: number; label: string };

export function numberFiles(files: File[], last: number): Numbered[] {
  return files.map((file, index) => {
    const number = last + index + 1;
    return { file, number, label: token(number, isImage(file) ? null : file.name) };
  });
}

export async function uploadNumbered(sessionId: string, { file, number, label }: Numbered): Promise<Attached> {
  const { path, name, mediaType } = await uploadFile(sessionId, file);
  return { attachment: isImage(file) ? { kind: 'image', number, path, mediaType } : { kind: 'file', number, path, name }, label };
}

// Adds to the draft of a session whose composer is not on screen; the composer loads it when the session opens.
export async function addToDraft(sessionId: string, text: string, files: File[]): Promise<void> {
  const draft = loadDraft(sessionId);
  if (!fits(draft.attached, files)) throw new Error(LIMITS_NOTICE);
  const numbered = numberFiles(files, lastNumber(draft.attached.map((entry) => entry.attachment)));
  const attached = [...draft.attached];
  for (const entry of numbered) attached.push(await uploadNumbered(sessionId, entry));
  const parts = [draft.text.trimEnd(), numbered.map((entry) => entry.label).join(' '), text];
  saveDraft(sessionId, { text: `${parts.filter((part) => part.length > 0).join('\n')} `, attached });
}
