import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/**
 * Tags the student has created.
 *
 * The app already *uses* tags — tasks and notes carry them, and the channels
 * contribute their own — but nothing owned them. There was no way to make a new
 * one, and renaming or recolouring one meant editing every item it was on. So the
 * definition lives here and the usage stays where it was: this stores what a tag
 * *is*, the task and note stores record what is actually *tagged*.
 *
 * A tag with no usage is kept, because "Revision" is worth having before the first
 * thing carries it, and deleting it would only recreate it on the next use.
 */

export interface TagDefinition {
  /** Stored without the '#', lowercased — the form everything compares against. */
  name: string;
  /** Tailwind gradient pair, chosen from the palette. */
  color: string;
  createdAt: string;
}

interface TagState {
  tags: TagDefinition[];

  /** Create a tag, or return the existing one if that name is already taken. */
  addTag: (name: string, color?: string) => TagDefinition;
  /** Change how a tag looks. */
  recolour: (name: string, color: string) => void;
  /**
   * Rename a tag, and merge it into anything already using the new name.
   *
   * This only moves the *definition*. A tag is not a thing this store holds — it is
   * a string spread across tasks and notes — so the caller has to sweep those too,
   * and doing that here would mean this store knew about tasks and notes. Passing
   * a callback in was tried and read badly; the honest split is that the screen
   * owns the sweep because it is the thing that knows what is tagged.
   */
  renameTag: (from: string, to: string) => void;
  removeTag: (name: string) => void;
  /** The colour to use for a tag, whether or not it has been defined. */
  colorFor: (name: string) => string;
}

/**
 * The palette.
 *
 * Chosen so the five families stay distinguishable at small sizes and against the
 * dark background — which is where most of them are seen. A tag is a label, so
 * legibility of the text matters more than the colour being pretty.
 */
export const TAG_PALETTE = [
  'from-cyan-500 to-blue-600',
  'from-violet-500 to-purple-600',
  'from-emerald-500 to-teal-600',
  'from-amber-500 to-orange-600',
  'from-rose-500 to-red-600',
  'from-indigo-500 to-sky-600',
  'from-fuchsia-500 to-pink-600',
  'from-lime-500 to-green-600',
] as const;

/** Stable colour for an undefined tag, so the same name always looks the same. */
export function paletteFor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return TAG_PALETTE[hash % TAG_PALETTE.length];
}

/** Normalise anything typed into the tag box. */
export function normaliseTag(raw: string): string {
  return raw.trim().replace(/^#+/, '').replace(/\s+/g, '-').toLowerCase().slice(0, 32);
}

export const useTagStore = create<TagState>()(
  persist(
    (set, get) => ({
      tags: [],

      addTag: (name, color) => {
        const clean = normaliseTag(name);
        if (!clean) throw new Error('A tag needs a name.');
        const existing = get().tags.find((t) => t.name === clean);
        if (existing) return existing;

        const tag: TagDefinition = {
          name: clean,
          color: color ?? paletteFor(clean),
          createdAt: new Date().toISOString(),
        };
        set((state) => ({ tags: [...state.tags, tag] }));
        return tag;
      },

      recolour: (name, color) =>
        set((state) => {
          const clean = normaliseTag(name);
          // A tag being used but never defined still needs somewhere to store its
          // colour, so recolouring one creates it.
          if (!state.tags.some((t) => t.name === clean)) {
            return {
              tags: [
                ...state.tags,
                { name: clean, color, createdAt: new Date().toISOString() },
              ],
            };
          }
          return {
            tags: state.tags.map((t) => (t.name === clean ? { ...t, color } : t)),
          };
        }),

      /**
       * Move a tag's definition to a new name.
       *
       * If something already uses the new name, the two become one: that is what
       * merging means, and refusing would leave the student with two tags that look
       * identical. The caller sweeps the items separately — this store deliberately
       * does not know that tags live on tasks and notes.
       */
      renameTag: (from, to) => {
        const a = normaliseTag(from);
        const b = normaliseTag(to);
        if (!a || !b || a === b) return;

        set((state) => {
          const fromDef = state.tags.find((t) => t.name === a);
          const toDef = state.tags.find((t) => t.name === b);
          // Keep the destination's own colour if it already had one, since the
          // student may have chosen it deliberately.
          const merged: TagDefinition = {
            name: b,
            color: toDef?.color ?? fromDef?.color ?? paletteFor(b),
            createdAt: toDef?.createdAt ?? fromDef?.createdAt ?? new Date().toISOString(),
          };
          return {
            tags: [
              ...state.tags.filter((t) => t.name !== a && t.name !== b),
              merged,
            ],
          };
        });
      },

      removeTag: (name) =>
        set((state) => ({
          // The definition goes; anything still carrying the name keeps working,
          // because a tag's existence is really "something is tagged with it".
          tags: state.tags.filter((t) => t.name !== normaliseTag(name)),
        })),

      colorFor: (name) => {
        const clean = normaliseTag(name);
        return get().tags.find((t) => t.name === clean)?.color ?? paletteFor(clean);
      },
    }),
    { name: 'thetodo-tag-storage' }
  )
);

/** A tag's display name, with the hash the student expects to see. */
export function displayTag(name: string): string {
  return `#${normaliseTag(name)}`;
}
