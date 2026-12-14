import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import type { Priority, TaskStatus } from '@/types';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function getPriorityColor(priority: Priority): string {
  switch (priority) {
    case 'urgent': return 'bg-red-500/10 text-red-400 border-red-500/20';
    case 'high': return 'bg-orange-500/10 text-orange-400 border-orange-500/20';
    case 'medium': return 'bg-yellow-500/10 text-yellow-400 border-yellow-500/20';
    case 'low': return 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20';
    default: return 'bg-slate-500/10 text-slate-400 border-slate-500/20';
  }
}

export function getStatusColor(status: TaskStatus): string {
  switch (status) {
    case 'completed': return 'text-emerald-400';
    case 'in_progress': return 'text-blue-400';
    case 'archived': return 'text-slate-500';
    default: return 'text-slate-300';
  }
}

/**
 * The readable text of a rich-text note, for anywhere that is not the editor.
 *
 * Notes are stored as HTML because the editor is TipTap, so a card preview that
 * printed `note.content` showed the markup itself — `<p>SHM: T = 2&pi;…</p>` —
 * and a title written with an em dash displayed `&mdash;`. Both are the same
 * mistake: treating authored HTML as text.
 */
export function htmlToText(html: string | undefined | null): string {
  if (!html) return '';
  const box = document.createElement('div');
  // `textContent` is used rather than a regex so nothing is inserted: the string is
  // parsed as markup and only its text survives, which also decodes entities.
  box.innerHTML = html;
  box.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
  box.querySelectorAll('p,div,li,h1,h2,h3,h4,blockquote').forEach((el) => el.append('\n'));
  return (box.textContent ?? '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

export function formatDate(dateString?: string): string {
  if (!dateString) return '';
  const date = new Date(dateString);
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(date);
}
/**
 * The label for the modifier key on this machine.
 *
 * The SilentBoy screen showed "⌘N" — the Mac glyph — on a Windows app, so the one
 * shortcut hint in the interface named a key that does not exist on the keyboard in
 * front of the student. The handlers already accept either key; only the hint was wrong.
 */
export function modKeyLabel(): string {
  if (typeof navigator === 'undefined') return 'Ctrl';
  const platform = (navigator.platform || '') + ' ' + (navigator.userAgent || '');
  return /mac/i.test(platform) ? '⌘' : 'Ctrl';
}
