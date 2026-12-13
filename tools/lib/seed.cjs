/**
 * One place for the data the probes seed, and the list of screens they can reach.
 *
 * The screenshot harness and the DOM harness both drove the app with their own
 * copy and both drifted: a screen added to one was invisible to the other. This is
 * the single source, so "is this screen reachable" has one answer.
 *
 * Every key here is the store's real persist name. A guessed key silently seeds
 * nothing, and the screenshot then "proves" the screen is empty — which is a lie
 * about the product, so the keys are checked against `src/stores/*.ts`.
 */

/** Screens that can be reached by clicking the sidebar, plus Focus Mode. */
const VIEWS = {
  // The greeting is a time of day, so the streak line is what only this screen has.
  dashboard: { nav: 'Overview', ready: 'days in a row' },
  list: { nav: 'List View', ready: 'From classes' },
  kanban: { nav: 'Kanban', ready: 'Kanban' },
  matrix: { nav: 'Matrix', ready: 'Matrix' },
  planner: { nav: 'Planner', ready: 'Subject balance' },
  classes: { nav: 'Classes', ready: 'Reading engine' },
  boosters: { nav: 'Boosters', ready: 'Boosters' },
  notes: { nav: 'Notes', ready: 'Notes' },
  diary: { nav: 'Diary', ready: 'Diary' },
  tags: { nav: 'Tags', ready: 'New tag' },
  silentboy: { nav: 'SilentBoy', ready: 'SilentBoy' },
  automation: { nav: 'Automation', ready: 'Automation' },
  settings: { nav: 'Settings', ready: 'Tuition channels' },
  focus: { focus: true, ready: 'Study Time' },
};

/** localStorage keys the stores persist under, with plausible content. */
const SEED = {
  'thetodo-planner-storage': {
    state: {
      commitments: [
        { id: 'a', label: 'Sleep', startTime: '02:00', endTime: '08:00', days: [0, 1, 2, 3, 4, 5, 6] },
        { id: 'b', label: 'Physics Theory Class', startTime: '15:00', endTime: '19:00', days: [4], subject: 'AL Physics' },
        { id: 'c', label: 'Applied Paper Class', startTime: '20:30', endTime: '22:30', days: [4], subject: 'Combined Maths' },
        { id: 'd', label: 'Revision Class', startTime: '09:00', endTime: '11:00', days: [0], subject: 'AL Physics' },
      ],
      reminders: [
        { id: 'r1', subject: 'AL Physics', time: '19:30', message: 'Twenty minutes on the tute questions', lastFiredDate: null },
      ],
      enabledSubjects: ['Combined Maths', 'AL Physics', 'AL Chemistry', 'General English'],
      weakSubjects: ['AL Physics'],
      studyRatio: 0.8,
      onboarded: true,
    },
    version: 0,
  },

  'thetodo-automation-jobs': {
    state: {
      jobs: [
        { id: 'j1', title: 'Rebuild the reading engine', executor: 'cmd',
          scriptPath: 'D:/PROJECTS/TheToDo/TheToDo/build.cmd', command: 'cmd',
          args: '/c knock --topic=_photon', createdAt: '2026-12-01T09:00:00.000Z' },
        { id: 'j2', title: 'Back up the class database', executor: 'powershell',
          scriptPath: 'C:/Users/Yum!Ya/Scripts/backup.ps1', command: 'powershell',
          args: '-Compress -Keep 7', createdAt: '2026-12-05T09:00:00.000Z' },
      ],
    },
    version: 0,
  },

  'thetodo-task-storage': {
    state: {
      tasks: [
        { id: 't1', title: '2027 Physics Paper 02 — Attempt the paper', status: 'todo', priority: 'high',
          category: 'AL Physics', tags: ['class', 'paper'], origin: 'class',
          relatedClass: '2027 Physics Paper 02', autoSource: 'physics|paper|2027 physics paper 02|full',
          dueDate: '2026-12-16', completedSubtasks: 0, totalSubtasks: 0,
          createdAt: '2026-12-10T10:00:00.000Z', updatedAt: '2026-12-10T10:00:00.000Z',
          description: 'Attempt all questions under time.\n\nhttps://zoom.us/j/1' },
        { id: 't2', title: 'Revise oscillations notes', status: 'todo', priority: 'medium',
          category: 'AL Physics', tags: ['own'], origin: 'manual',
          completedSubtasks: 0, totalSubtasks: 0,
          createdAt: '2026-12-11T10:00:00.000Z', updatedAt: '2026-12-11T10:00:00.000Z' },
        { id: 't3', title: 'Finish tute 12 questions 22-30', status: 'in_progress', priority: 'urgent',
          category: 'Combined Maths', tags: ['tute'], origin: 'manual',
          completedSubtasks: 1, totalSubtasks: 3, createdAt: '2026-12-12T10:00:00.000Z', updatedAt: '2026-12-12T10:00:00.000Z',
          subtasks: [
            { id: 's1', title: 'Q22', isCompleted: true },
            { id: 's2', title: 'Q27', isCompleted: false },
            { id: 's3', title: 'Q30', isCompleted: false },
          ] },
        { id: 't4', title: 'Watch the theory recording on sound intensity', status: 'todo', priority: 'medium',
          category: 'AL Physics', tags: ['class'], origin: 'class',
          relatedClass: 'Physics Theory', autoSource: 'physics|theory|physics theory|normal',
          completedSubtasks: 0, totalSubtasks: 0,
          createdAt: '2026-12-09T10:00:00.000Z', updatedAt: '2026-12-09T10:00:00.000Z',
          description: 'https://youtu.be/dQw4w9WgXcQ' },
        { id: 't5', title: 'Past paper 2024 — timed attempt', status: 'completed', priority: 'high',
          category: 'Combined Maths', tags: ['paper'], origin: 'manual',
          completedSubtasks: 0, totalSubtasks: 0,
          createdAt: '2026-12-05T10:00:00.000Z', updatedAt: '2026-12-06T10:00:00.000Z' },
      ],
      scope: 'all',
      groupByDue: true,
    },
    version: 0,
  },

  // The key is the store's persist name, not a guess: seeding `thetodo-note-storage`
  // silently did nothing and every screenshot then "proved" that Notes was empty.
  'thetodo-notes': {
    state: {
      notes: [
        { id: 'n1', title: 'Oscillations formula sheet',
          content: '<p>SHM: T = 2&pi;&radic;(m/k)</p><p>v = &omega;&radic;(A&sup2; &minus; x&sup2;)</p>',
          folder: 'Physics', tags: ['formula'],
          createdAt: '2026-11-02T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z' },
        { id: 'n2', title: 'Tute 12 questions I keep missing',
          content: '<p>Q27 integration, Q30 projectiles.</p>',
          folder: 'Physics', tags: ['tute'],
          createdAt: '2026-11-09T10:00:00.000Z', updatedAt: '2026-12-02T10:00:00.000Z' },
        { id: 'n3', title: 'Combined Maths &mdash; integration by parts',
          content: '<p>&int;u dv = uv &minus; &int;v du</p>',
          folder: 'Combined Maths', tags: ['formula'],
          createdAt: '2026-11-16T10:00:00.000Z', updatedAt: '2026-12-03T10:00:00.000Z' },
      ],
    },
    version: 0,
  },

  'thetodo-diary-storage': {
    state: {
      entries: [
        { id: 'd1', title: 'Friday', date: '2026-12-11',
          content: 'Two hours on oscillations. Still losing marks on the phase angle.',
          isLocked: false, mood: 'Reflective', fontStyle: 'serif',
          createdAt: '2026-12-11T21:00:00.000Z', updatedAt: '2026-12-11T21:00:00.000Z' },
        { id: 'd2', title: 'Thursday', date: '2026-12-10',
          content: 'Paper 02 took four hours. Ran out of time on the last question.',
          isLocked: false, mood: 'Silent', fontStyle: 'serif',
          createdAt: '2026-12-10T21:00:00.000Z', updatedAt: '2026-12-10T21:00:00.000Z' },
      ],
    },
    version: 0,
  },

  'thetodo-tag-storage': {
    state: {
      tags: [
        { name: 'revision', color: 'from-cyan-500 to-blue-500', createdAt: '2026-11-01T10:00:00.000Z' },
        { name: 'tute', color: 'from-violet-500 to-fuchsia-500', createdAt: '2026-11-02T10:00:00.000Z' },
        { name: 'paper', color: 'from-amber-500 to-orange-500', createdAt: '2026-11-03T10:00:00.000Z' },
        { name: 'weak', color: 'from-rose-500 to-red-500', createdAt: '2026-11-04T10:00:00.000Z' },
      ],
    },
    version: 0,
  },

  /**
   * Boosters, so the grid's three tile states are actually visible.
   *
   * The watched run stops at 38 while the highest watched is 42, which makes 39-42
   * "missed" — a state otherwise impossible to look at without watching forty
   * videos by hand, and therefore a state nobody had ever checked.
   */
  'thetodo-boosters-v2': {
    state: {
      series: [
        {
          id: 'speed',
          name: 'Speed Boosters',
          episodes: Array.from({ length: 140 }, (_, i) => ({
            num: i + 1,
            minutes: [30, 35, 40, 45, 50, 60][i % 6],
            watched: i < 38 || i >= 45,
          })),
        },
        {
          id: 'theory',
          name: 'Theory Boosters',
          episodes: Array.from({ length: 320 }, (_, i) => ({
            num: i + 1,
            minutes: [30, 35, 40, 45, 50, 60][i % 6],
            watched: i < 38,
          })),
        },
      ],
      pointer: {
        kind: 'theory',
        episode: 307,
        tute: 'Sound Intensity',
        questions: [22, 27, 30],
        questionCount: 3,
        postedAt: 1765000000000,
        headline: 'Physics theory questions assigned',
      },
    },
    version: 2,
  },

  /**
   * Study history, so the streak, the stars and the analytics panel are not all
   * zero in every screenshot.
   */
  'thetodo-focus-storage': {
    state: {
      studyAnalytics: {},
      dailyGoalMinutes: 120,
      goalOverrides: {},
      selectedSubject: 'AL Physics',
    },
    version: 2,
  },
};

/**
 * Study history is relative to *today*, so it is built at seed time rather than
 * written as fixed dates that would be stale by the time anyone looked.
 */
function withRelativeStudyDays(seed) {
  const analytics = {};
  const add = (daysAgo, subject, seconds) => {
    const d = new Date();
    d.setDate(d.getDate() - daysAgo);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    analytics[key] = analytics[key] ?? {};
    analytics[key][subject] = (analytics[key][subject] ?? 0) + seconds;
  };
  add(0, 'AL Physics', 3650);
  add(0, 'Combined Maths', 1820);
  add(1, 'AL Physics', 4200);
  add(1, 'AL Chemistry', 2400);
  add(2, 'Combined Maths', 3600);
  add(3, 'AL Physics', 2700);
  add(4, 'General English', 1500);
  add(5, 'AL Physics', 3900);
  return {
    ...seed,
    'thetodo-focus-storage': {
      ...seed['thetodo-focus-storage'],
      state: { ...seed['thetodo-focus-storage'].state, studyAnalytics: analytics },
    },
  };
}

const FULL_SEED = withRelativeStudyDays(SEED);

/** The page-side script that plants the seed above. */
const SEED_SCRIPT = Object.entries(FULL_SEED)
  .map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(JSON.stringify(v))});`)
  .join('\n');

module.exports = { VIEWS, SEED: FULL_SEED, SEED_SCRIPT };
