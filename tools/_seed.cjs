/**
 * One place for the data the probes seed, and the list of screens they can reach.
 *
 * tools/shots.cjs and tools/dom.cjs both drove the app with their own copy and
 * both drifted: a view added to one was invisible to the other. This is the
 * single source, so "is this screen reachable" has one answer.
 */

/** Screens that can be reached by clicking the sidebar, plus Focus Mode. */
const VIEWS = {
  dashboard: { nav: 'Overview', ready: 'Dashboard' },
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
      ],
      reminders: [],
      enabledSubjects: ['Combined Maths', 'AL Physics', 'AL Chemistry', 'General English'],
      weakSubjects: ['AL Physics'], studyRatio: 0.8, onboarded: true,
    },
    version: 0,
  },
  'thetodo-task-storage': {
    state: {
      tasks: [
        { id: 't1', title: 'Attempt Paper 02', status: 'todo', priority: 'high',
          category: 'AL Physics', tags: ['class', 'paper'], origin: 'class',
          relatedClass: '2027 Physics Paper 02', autoSource: 'physics|paper|2027 physics paper 02|full',
          dueDate: '2026-10-03', completedSubtasks: 0, totalSubtasks: 0,
          createdAt: '', updatedAt: '', description: 'Attempt all questions.' },
        { id: 't2', title: 'Revise oscillations notes', status: 'todo', priority: 'medium',
          category: 'AL Physics', tags: ['own'], origin: 'manual',
          completedSubtasks: 0, totalSubtasks: 0, createdAt: '', updatedAt: '' },
        { id: 't3', title: 'Finish tute 12 questions 22-30', status: 'in_progress', priority: 'urgent',
          category: 'Combined Maths', tags: ['tute'], origin: 'manual',
          completedSubtasks: 0, totalSubtasks: 0, createdAt: '', updatedAt: '' },
      ],
      scope: 'all', groupByDue: true,
    },
    version: 0,
  },
  'thetodo-note-storage': {
    state: {
      notes: [
        { id: 'n1', title: 'Oscillations formula sheet', content: '<p>SHM: T = 2&pi;&radic;(m/k)</p>',
          folder: 'Physics', tags: ['formula'], isPinned: true, createdAt: '', updatedAt: '' },
        { id: 'n2', title: 'Tute 12 questions I keep missing', content: '<p>Q27, Q30</p>',
          folder: 'Physics', tags: ['tute'], isPinned: false, createdAt: '', updatedAt: '' },
      ],
      selectedNoteId: null,
    },
    version: 0,
  },
};

/** The page-side script that plants the seed above. */
const SEED_SCRIPT = Object.entries(SEED)
  .map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(JSON.stringify(v))});`)
  .join('\n');

module.exports = { VIEWS, SEED, SEED_SCRIPT };
